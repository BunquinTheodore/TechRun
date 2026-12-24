// reviewApplication with the account and database faked, so it runs without the emulators.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reviewApplication } from "../src/applications/callables";

const SIGNED_IN = 1_800_000_000;
const fake = vi.hoisted(() => ({
  calls: [] as unknown[][],
  users: new Map<string, Record<string, unknown>>(),
  status: "submitted",
  failUpdate: false,
  profile: undefined as Record<string, unknown> | undefined,
}));

vi.mock("../src/firebase", () => {
  const snap = (data?: Record<string, unknown>) => ({ exists: Boolean(data), data: () => data, get: (field: string) => data?.[field] });
  const app = () => ({ displayName: "Studio 8", email: "lens@example.com", gcashName: "ANA R.", gcashNumber: "09171234567", status: fake.status });
  const ref = (path: string): Record<string, unknown> => ({
    path,
    get: async () => snap(path.startsWith("photographerApplications/") ? app() : path === "photographers/lens" ? fake.profile : undefined),
    collection: (name: string) => collection(`${path}/${name}`),
  });
  const collection = (name: string) => ({
    doc: (id = "new") => ref(`${name}/${id}`),
    where() { return this; },
    limit() { return this; },
    get: async () => ({ empty: true, size: 0, docs: [] }),
  });
  const tx = {
    get: async (r: { get: () => unknown }) => r.get(),
    set: (r: { path: string }) => void fake.calls.push(["set", r.path]),
    update: (r: { path: string }, data: { status: string }) => void fake.calls.push(["status", data.status]),
  };
  return {
    auth: () => ({
      getUser: async (uid: string) => fake.users.get(uid),
      updateUser: async (uid: string, change: object) => {
        if (fake.failUpdate) throw new Error("auth is down");
        fake.calls.push(["updateUser", uid, change]);
      },
      revokeRefreshTokens: async (uid: string) => void fake.calls.push(["revoke", uid]),
      setCustomUserClaims: async (uid: string, claims: object) => void fake.calls.push(["claims", uid, claims]),
    }),
    db: () => ({ collection, runTransaction: (run: (t: typeof tx) => unknown) => run(tx) }),
    bucket: () => ({ deleteFiles: async () => {} }),
  };
});


const request = (data: object, token: object = {}) =>
  ({ data, auth: { uid: "admin", token: { admin: true, email_verified: true, auth_time: SIGNED_IN, ...token } }, rawRequest: { headers: {} } }) as never;
const approve = () => reviewApplication.run(request({ uid: "lens", action: "approve" }));
const names = () => fake.calls.map((c) => c[0]);
const provider = (providerId: string, email: string) => ({ providerId, email });
const admin = { uid: "admin", disabled: false, emailVerified: true, customClaims: { admin: true }, tokensValidAfterTime: new Date((SIGNED_IN - 60) * 1000).toUTCString() };
const applicant = (...providerData: object[]) => ({ uid: "lens", email: "lens@example.com", emailVerified: true, providerData, customClaims: {} });

describe("reviewApplication", () => {
  beforeEach(() => {
    fake.calls = [];
    fake.status = "submitted";
    fake.failUpdate = false;
    fake.profile = undefined;
    fake.users = new Map<string, Record<string, unknown>>([["admin", admin], ["lens", applicant(provider("password", "lens@example.com"))]]);
  });

  it("replaces the password and ends sessions before it grants the role", async () => {
    await approve();
    expect(names().slice(0, 3)).toEqual(["updateUser", "revoke", "claims"]);
    expect(fake.calls[2]).toEqual(["claims", "lens", { photographer: true }]);
  });

  it("unlinks a login of another address on approval", async () => {
    fake.users.set("lens", applicant(provider("google.com", "other@example.com")));
    await approve();
    expect(fake.calls[0]).toEqual(["updateUser", "lens", expect.objectContaining({ providersToUnlink: ["google.com"] })]);
  });

  it("grants nothing when the account cannot be cleaned", async () => {
    fake.failUpdate = true;
    await expect(approve()).rejects.toThrow("auth is down");
    expect(fake.calls).toEqual([]);
  });

  it("refuses an admin who was removed, disabled or signed out everywhere", async () => {
    const gone = [
      { ...admin, customClaims: {} },
      { ...admin, disabled: true },
      { ...admin, tokensValidAfterTime: new Date((SIGNED_IN + 60) * 1000).toUTCString() },
    ];
    for (const record of gone) {
      fake.users.set("admin", record);
      await expect(approve()).rejects.toEqual(expect.objectContaining({ code: "permission-denied" }));
    }
    expect(fake.calls).toEqual([]);
  });

  it("does not approve over an existing profile, so a removed photographer stays removed", async () => {
    fake.profile = { name: "Lena Cruz", active: false };
    await expect(approve()).rejects.toEqual(expect.objectContaining({ code: "failed-precondition" }));
    expect(fake.calls).toEqual([]);
  });

  it("closes the application of somebody already invited, keeping their profile and account and saving their GCash details", async () => {
    fake.profile = { name: "Lena Cruz", active: true };
    await approve();
    expect(fake.calls.filter((c) => c[0] !== "set" || !String(c[1]).startsWith("mail/"))).toEqual([["set", "photographers/lens/private/gcash"], ["status", "approved"]]);
  });

  it("leaves sign in methods alone for request changes and reject", async () => {
    for (const action of ["request_changes", "reject"]) {
      await reviewApplication.run(request({ uid: "lens", action, note: "Blurry ID" }));
    }
    expect(names()).not.toContain("updateUser");
    expect(names()).not.toContain("revoke");
  });
});
