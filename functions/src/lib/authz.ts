// Custom claim checks for callables.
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
