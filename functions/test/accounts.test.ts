import type { Auth, UserRecord } from "firebase-admin/auth";
import { describe, expect, it } from "vitest";
import { keepOnlyOwnerSignIn, unprovenProviders } from "../src/lib/accounts";
import { requireCurrentAdmin } from "../src/lib/authz";

const provider = (providerId: string, email?: string) => ({ providerId, email }) as UserRecord["providerData"][number];
const account = (emailVerified: boolean, ...providerData: UserRecord["providerData"]) => ({ uid: "u1", email: "lens@example.com", emailVerified, providerData });

function recorder() {
  const calls: unknown[][] = [];
  const auth = {
    updateUser: async (...args: unknown[]) => void calls.push(["update", ...args]),
    revokeRefreshTokens: async (...args: unknown[]) => void calls.push(["revoke", ...args]),
  };
  return { calls, auth: auth as unknown as Auth };
}

describe("sign in methods of an account that gets a role", () => {
  it("counts Google with the same address as proven, once the address is verified", () => {
    expect(unprovenProviders(account(true, provider("google.com", "Lens@Example.com"), provider("password", "lens@example.com")))).toEqual([]);
    expect(unprovenProviders(account(false, provider("google.com", "lens@example.com")))).toEqual(["google.com"]);
  });

  it("removes linked logins of another address, and phone numbers", () => {
    expect(unprovenProviders(account(true, provider("google.com", "other@example.com"), provider("phone")))).toEqual(["google.com", "phone"]);
  });

  it("replaces the password and ends every session, for verified and unverified accounts", async () => {
    for (const verified of [true, false]) {
      const { calls, auth } = recorder();
      expect(await keepOnlyOwnerSignIn(auth, account(verified, provider("password", "lens@example.com"), provider("google.com", "other@example.com")))).toBe(true);
      expect(calls).toEqual([
        ["update", "u1", { password: expect.stringMatching(/^[\w-]{43}$/), providersToUnlink: ["google.com"] }],
        ["revoke", "u1"],
      ]);
    }
  });

  it("does not sign out somebody who only uses Google with this address", async () => {
    const { calls, auth } = recorder();
    expect(await keepOnlyOwnerSignIn(auth, account(true, provider("google.com", "lens@example.com")))).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe("requireCurrentAdmin", () => {
  const SIGNED_IN = 1_800_000_000;
  const request = (token: object = {}) =>
    ({ auth: { uid: "a1", token: { admin: true, email_verified: true, auth_time: SIGNED_IN, ...token } } }) as unknown as Parameters<typeof requireCurrentAdmin>[0];
  const record = { disabled: false, emailVerified: true, customClaims: { admin: true }, tokensValidAfterTime: new Date((SIGNED_IN - 60) * 1000).toUTCString() };
  const withUser = (user: object | null) => ({
    getUser: async () => {
      if (!user) throw Object.assign(new Error("none"), { code: "auth/user-not-found" });
      return user as UserRecord;
    },
  });

  it("accepts a current admin", async () => {
    expect((await requireCurrentAdmin(request(), withUser(record))).uid).toBe("a1");
  });

  it("refuses an admin who was removed, disabled, signed out everywhere or deleted", async () => {
    const gone = [
      { ...record, customClaims: {} },
      { ...record, customClaims: undefined },
      { ...record, disabled: true },
      { ...record, emailVerified: false },
      { ...record, tokensValidAfterTime: new Date((SIGNED_IN + 5) * 1000).toUTCString() },
      null,
    ];
    for (const user of gone) await expect(requireCurrentAdmin(request(), withUser(user))).rejects.toThrow("Admin access is required.");
  });

  it("refuses callers without the claim before looking anything up", async () => {
    const never = { getUser: async () => { throw new Error("looked up"); } };
    await expect(requireCurrentAdmin(request({ admin: undefined }), never)).rejects.toThrow("Admin access is required.");
    await expect(requireCurrentAdmin(request({ email_verified: false }), never)).rejects.toThrow("Admin access is required.");
    await expect(requireCurrentAdmin({ auth: undefined }, never)).rejects.toThrow("Sign in first.");
  });

  it("does not hide a lookup that failed for another reason", async () => {
    await expect(requireCurrentAdmin(request(), { getUser: async () => { throw new Error("network"); } })).rejects.toThrow("network");
  });
});
