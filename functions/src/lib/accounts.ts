// Roles belong to the owner of an email address. Before an account gets one, only the sign in methods that prove the
// address itself are kept: an email link, or Google with that same address.
import { randomBytes } from "node:crypto";
import type { Auth, UserRecord } from "firebase-admin/auth";

type Account = Pick<UserRecord, "uid" | "email" | "emailVerified" | "providerData">;

/** Linked sign in methods that do not prove the account's own address. */
export function unprovenProviders(user: Omit<Account, "uid">): string[] {
  const own = user.email?.toLowerCase();
  return user.providerData
    .filter((p) => p.providerId !== "password" && !(user.emailVerified && own && p.email?.toLowerCase() === own))
    .map((p) => p.providerId);
}

/**
 * Leaves the owner of the address as the only one who can use the account: unlinks unproven sign in methods,
 * replaces any password (the site never asks for one) and ends every session. The owner signs in again by email
 * link or Google. An account that only uses Google with its own address is left alone. True when it changed anything.
 */
export async function keepOnlyOwnerSignIn(auth: Auth, user: Account): Promise<boolean> {
  const unproven = unprovenProviders(user);
  const onlyGoogle = user.emailVerified && user.providerData.length > 0 && user.providerData.every((p) => p.providerId === "google.com");
  if (onlyGoogle && unproven.length === 0) return false;
  await auth.updateUser(user.uid, {
    password: randomBytes(32).toString("base64url"),
    ...(unproven.length > 0 ? { providersToUnlink: unproven } : {}),
  });
  await auth.revokeRefreshTokens(user.uid);
  return true;
}
