// Custom claim checks for callables.
import type { Auth } from "firebase-admin/auth";
import { HttpsError, type CallableRequest } from "firebase-functions/v2/https";

export interface Caller {
  uid: string;
  isAdmin: boolean;
  isPhotographer: boolean;
}

export function callerOf(request: Pick<CallableRequest<unknown>, "auth">): Caller {
  const auth = request.auth;
  if (!auth) throw new HttpsError("unauthenticated", "Sign in first.");
  // Roles count only on a verified email (see getOrCreateUser in admin.ts).
  const verified = auth.token.email_verified === true;
  return {
    uid: auth.uid,
    isAdmin: verified && auth.token.admin === true,
    isPhotographer: verified && auth.token.photographer === true,
  };
}

export function requireAdmin(request: Pick<CallableRequest<unknown>, "auth">): Caller {
  const caller = callerOf(request);
  if (!caller.isAdmin) throw new HttpsError("permission-denied", "Admin access is required.");
  return caller;
}

/**
 * requireAdmin plus a look at the account itself. The claim stays in an ID token for up to an hour, so an admin who
 * was removed, disabled or signed out everywhere is refused here right away. Use it for everything admins change.
 */
export async function requireCurrentAdmin(request: Pick<CallableRequest<unknown>, "auth">, auth: Pick<Auth, "getUser">): Promise<Caller> {
  const caller = requireAdmin(request);
  const user = await auth.getUser(caller.uid).catch((err: { code?: string }) => {
    if (err.code === "auth/user-not-found") return null;
    throw err;
  });
  const sessionsEndedAt = user?.tokensValidAfterTime ? Date.parse(user.tokensValidAfterTime) / 1000 : 0;
  const signedInAt = Number(request.auth?.token.auth_time ?? 0);
  if (!user || user.disabled || !user.emailVerified || user.customClaims?.admin !== true || signedInAt < sessionsEndedAt) {
    throw new HttpsError("permission-denied", "Admin access is required.");
  }
  return caller;
}
