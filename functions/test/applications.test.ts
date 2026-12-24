import { describe, expect, it } from "vitest";
import { canSubmit, normalizeLink, parseApplication } from "../src/applications/logic";
import { photographersUrl } from "../src/config";
import { applicationDecisionMail } from "../src/orders/emails";
import { portfolioPath, verificationPath } from "../src/types";

const ok = {
  fullName: "Ana Reyes", displayName: "Studio 8", idType: "passport", links: ["instagram.com/ana"], sampleSlots: ["1", "2"],
  gcashName: "ANA R.", gcashNumber: "+63 917 123 4567", consent: true,
};

describe("normalizeLink", () => {
  it("adds https when the scheme is missing", () => {
    expect(normalizeLink(" instagram.com/ana ")).toBe("https://instagram.com/ana");
    expect(normalizeLink("http://ana.ph")).toBe("http://ana.ph/");
  });
  it("refuses anything that is not a plain web address", () => {
    for (const bad of ["", "ana", "javascript:alert(1)", "data:text/html,x", "https://a:b@evil.com", "a b.com", 5, `x.com/${"a".repeat(300)}`]) {
      expect(normalizeLink(bad), String(bad)).toBeNull();
    }
  });
});

describe("parseApplication", () => {
  it("normalises a valid application and drops unknown fields", () => {
    const parsed = parseApplication({ ...ok, sampleSlots: ["1", "1"], status: "approved" });
    expect(parsed).toEqual({
      fullName: "Ana Reyes", displayName: "Studio 8", idType: "passport", links: ["https://instagram.com/ana"], sampleSlots: ["1"],
      gcashName: "ANA R.", gcashNumber: "09171234567",
    });
  });
  it.each([
    ["link in the name", { fullName: "evil.com" }], ["no credit name", { displayName: " " }], ["unknown id", { idType: "library" }],
    ["bad link", { links: ["javascript:alert(1)"] }], ["too many links", { links: ["a.co", "b.co", "c.co", "d.co"] }],
    ["unknown slot", { sampleSlots: ["../x"] }], ["no portfolio", { links: [], sampleSlots: [] }],
    ["bad number", { gcashNumber: "12345" }], ["no consent", { consent: "yes" }],
  ])("refuses %s", (_name, change) => {
    expect(() => parseApplication({ ...ok, ...change })).toThrow();
  });
});

describe("application state and paths", () => {
  it("only a new application or requested changes can be sent", () => {
    expect(canSubmit(undefined)).toBe(true);
    expect(canSubmit("changes_requested")).toBe(true);
    for (const s of ["submitted", "approved", "rejected"] as const) expect(canSubmit(s)).toBe(false);
  });
  it("the delete prefix ends in a slash, so it cannot match another uid", () => {
    expect(verificationPath("ab", "")).toBe("verification/ab/");
    expect(portfolioPath("ab", "")).toBe("portfolio/ab/");
  });
  it("links to the subdomain when set, else the path on the main site", () => {
    expect(photographersUrl({ PHOTOGRAPHERS_URL: "https://photographers.example.com/" })).toBe("https://photographers.example.com/photographers/");
    expect(photographersUrl({ SITE_URL: "https://example.com" })).toBe("https://example.com/photographers/");
  });
  it("decision mail carries the note escaped", () => {
    const mail = applicationDecisionMail("a@b.co", { action: "request_changes", note: "ID is <blurry>", link: "https://x.co/photographers/" });
    expect(mail.message.html).toContain("ID is &lt;blurry&gt;");
  });
});

describe("approval email", () => {
  it("says they may need to sign in again", () => {
    const mail = applicationDecisionMail("a@b.co", { action: "approve", note: null, link: "https://x.co/photographers/" });
    expect(mail.message.html).toContain("sign in again");
  });
});
