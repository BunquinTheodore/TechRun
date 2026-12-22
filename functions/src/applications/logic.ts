// Pure helpers for photographer applications: input parsing and the review state machine.
import type { ApplicationAction, ApplicationStatus, SubmitApplicationRequest } from "../types";
import { ID_TYPES, SAMPLE_SLOTS } from "../types";
import { invalid, requireText } from "../lib/validate";
import { isSafeBuyerName, normalizePhMobile } from "../orders/logic";

export const MAX_LINKS = 3;
const MAX_URL_CHARS = 300;

/** Absolute http(s) URL, or null. A missing scheme becomes https, so "instagram.com/me" works. */
export function normalizeLink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text === "" || text.length > MAX_URL_CHARS || /\s/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || !url.hostname.includes(".")) return null;
  return url.href;
}

export interface ParsedApplication {
  fullName: string;
  displayName: string;
  idType: string;
  links: string[];
  sampleSlots: string[];
  gcashName: string;
  gcashNumber: string;
}

export function parseApplication(input: unknown): ParsedApplication {
  const data = (input ?? {}) as Partial<SubmitApplicationRequest>;
  const fullName = requireText(data.fullName, "Full name", 80);
  if (!isSafeBuyerName(fullName)) invalid("Enter your full name using letters only.");
  const displayName = requireText(data.displayName, "Credit name", 80);
  if (!(ID_TYPES as readonly unknown[]).includes(data.idType)) invalid("Choose which ID you uploaded.");

  if (!Array.isArray(data.links) || data.links.length > MAX_LINKS) invalid(`Add at most ${MAX_LINKS} portfolio links.`);
  const links = data.links.map((raw) => normalizeLink(raw) ?? invalid("A portfolio link is not a valid web address."));
  if (!Array.isArray(data.sampleSlots)) invalid("sampleSlots must be an array");
  const sampleSlots = [...new Set(data.sampleSlots)];
  if (sampleSlots.some((slot) => !(SAMPLE_SLOTS as readonly unknown[]).includes(slot))) invalid("Unknown sample photo.");
  if (links.length + sampleSlots.length === 0) invalid("Add a portfolio link or at least one sample photo.");

  const gcashName = requireText(data.gcashName, "GCash name", 80);
  if (gcashName.length < 2) invalid("GCash name is too short.");
  const gcashNumber = normalizePhMobile(data.gcashNumber);
  if (!gcashNumber) invalid("GCash number must be a PH mobile number, 09XXXXXXXXX or +639XXXXXXXXX.");
  if (data.consent !== true) invalid("Accept the privacy notice to apply.");
  return { fullName, displayName, idType: data.idType as string, links: [...new Set(links)], sampleSlots, gcashName, gcashNumber };
}

/** An application can be sent when there is none yet, or when the organisers asked for changes. Mirrored in storage.rules. */
export function canSubmit(status: ApplicationStatus | undefined): boolean {
  return status === undefined || status === "changes_requested";
}

export const STATUS_AFTER: Record<ApplicationAction, ApplicationStatus> = {
  approve: "approved",
  request_changes: "changes_requested",
  reject: "rejected",
};
