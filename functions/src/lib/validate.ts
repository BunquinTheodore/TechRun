// Input validation for callables. Every callable payload is untrusted, whatever its TypeScript type says.
import { HttpsError } from "firebase-functions/v2/https";
import { BIB_PATTERN } from "../config";

/** Firestore document ids and Storage file stems used by this system. Firestore reserves names like __this__. */
export const ID_PATTERN = /^(?!__.*__$)[A-Za-z0-9_-]{1,128}$/;

/** What browsers accept in <input type="email"> (HTML standard), plus at least one dot in the domain. */
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const EMAIL_PATTERN = new RegExp(`^[a-z0-9.!#$%&'*+/=?^_\`{|}~-]{1,64}@${LABEL}(?:\\.${LABEL})+$`);
const MAX_EMAIL_LENGTH = 254;

export function invalid(message: string): never {
  throw new HttpsError("invalid-argument", message);
}

/** Lower cased, trimmed email; throws invalid-argument when it does not look like an address. */
export function requireEmail(value: unknown, field = "email"): string {
  if (typeof value !== "string") invalid(`${field} is required`);
  const email = value.trim().toLowerCase();
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) invalid(`${field} is not a valid email address`);
  return email;
}

export function isValidEmail(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const email = value.trim().toLowerCase();
  return email.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(email);
}

export function requireId(value: unknown, field: string): string {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) invalid(`${field} is not a valid id`);
  return value;
}

/** One key per inbox, for limits only (never send to it): drops a "+tag", and the dots Gmail ignores. */
export function inboxKey(email: string): string {
  const at = email.lastIndexOf("@");
  const domain = email.slice(at + 1).replace(/^googlemail\.com$/, "gmail.com");
  const mailbox = email.slice(0, at);
  const base = mailbox.replace(/(?!^)\+.*$/, "");
  return `${domain === "gmail.com" ? base.replace(/\./g, "") : base}@${domain}`;
}

/** Array of ids, de-duplicated, order kept; length must fall in [min, max]. */
export function requireIdArray(value: unknown, field: string, min: number, max: number): string[] {
  if (!Array.isArray(value)) invalid(`${field} must be an array`);
  // Checked before reading the entries, so an oversized list costs nothing. Repeats are allowed, within reason.
  if (value.length > max * 4) invalid(`${field} must contain between ${min} and ${max} entries`);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const id = requireId(item, `${field} entry`);
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  if (out.length < min || out.length > max) invalid(`${field} must contain between ${min} and ${max} entries`);
  return out;
}

/** Half characters, and invisible ones that reorder or hide text. Line breaks, tabs and emoji joiners stay. */
const HIDDEN_CHARS = /[\p{Cs}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/gu;

/** Trimmed text without hidden characters; throws invalid-argument when it is missing or too long. */
export function requireText(value: unknown, field: string, maxLength: number, { allowEmpty = false } = {}): string {
  if (typeof value !== "string") invalid(`${field} is required`);
  const text = value.replace(HIDDEN_CHARS, "").trim();
  if (!allowEmpty && text.length === 0) invalid(`${field} is required`);
  if (text.length > maxLength) invalid(`${field} is longer than ${maxLength} characters`);
  return text;
}

/** Normalises a typed or OCR bib (trims, drops a leading #, inner spaces); null when it does not match BIB_PATTERN. */
export function normalizeBib(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const bib = String(value).trim().replace(/^#/, "").replace(/\s+/g, "");
  return BIB_PATTERN.test(bib) ? bib : null;
}
