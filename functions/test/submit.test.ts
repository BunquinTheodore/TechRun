// submitApplication with the database, storage and rate limiter faked.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { submitApplication } from "../src/applications/callables";

const fake = vi.hoisted(() => ({ scopes: [] as string[], status: undefined as string | undefined, missing: false }));

vi.mock("../src/lib/rateLimit", async (original) => ({
  ...(await original<object>()),
  consumeRateLimit: async (_db: unknown, limit: { scope: string }) => (fake.scopes.push(limit.scope), true),
}));
vi.mock("../src/orders/access", () => ({ objectInfo: async () => (fake.missing ? null : { size: 1 }) }));
vi.mock("../src/firebase", () => {
  const ref = (path: string) => ({
    path,
    get: async () => {
      const data = path.startsWith("photographerApplications/") && fake.status ? { status: fake.status } : undefined;
      return { exists: Boolean(data), data: () => data };
    },
  });
  const tx = { get: async (r: ReturnType<typeof ref>) => r.get(), set: () => {} };
  return {
    auth: () => ({}),
    bucket: () => ({}),
    db: () => ({ collection: (name: string) => ({ doc: (id = "new") => ref(`${name}/${id}`) }), runTransaction: (run: (t: typeof tx) => unknown) => run(tx) }),
  };
});

const send = () =>
  submitApplication.run({
    data: { fullName: "Ana Reyes", displayName: "Studio 8", idType: "passport", links: ["instagram.com/ana"], sampleSlots: ["1"], gcashName: "ANA R.", gcashNumber: "09171234567", consent: true },
    auth: { uid: "lens", token: { email: "lens@example.com", email_verified: true } },
    rawRequest: { headers: {} },
  } as never);

describe("submitApplication and the shared hourly limit", () => {
  beforeEach(() => Object.assign(fake, { scopes: [], status: undefined, missing: false }));

  it("counts an application that is really sent", async () => {
    await send();
    expect(fake.scopes).toEqual(["applications:ip", "applications:global"]);
  });

  it("is not used up by calls that cannot send anything", async () => {
    for (const state of [{ status: "submitted" }, { status: undefined, missing: true }]) {
      Object.assign(fake, { scopes: [] }, state);
      await expect(send()).rejects.toEqual(expect.objectContaining({ code: "failed-precondition" }));
      expect(fake.scopes).toEqual(["applications:ip"]);
    }
  });
});
