import { describe, expect, it } from "vitest";
import { addressBlock, clientIp } from "../src/lib/rateLimit";
import { inboxKey, requireEmail, requireId, requireIdArray, requireText } from "../src/lib/validate";
import { isPayablePhotographer, isSafeBuyerName } from "../src/orders/logic";

describe("clientIp", () => {
  it("uses the last X-Forwarded-For entry, the one Google's front end appended", () => {
    expect(clientIp("6.6.6.6, 203.0.113.9", undefined)).toBe("203.0.113.9");
  });

  it("ignores a spoofed first entry that changes on every call", () => {
    const a = clientIp("1.1.1.1, 203.0.113.9", undefined);
    const b = clientIp("2.2.2.2, 203.0.113.9", undefined);
    expect(a).toBe(b);
  });

  it("handles a single entry, repeated headers and blank parts", () => {
    expect(clientIp("203.0.113.9", undefined)).toBe("203.0.113.9");
    expect(clientIp(["6.6.6.6", "203.0.113.9"], undefined)).toBe("203.0.113.9");
    expect(clientIp("203.0.113.9, ", undefined)).toBe("203.0.113.9");
  });

  it("falls back to the socket address, then to empty", () => {
    expect(clientIp(undefined, "198.51.100.1")).toBe("198.51.100.1");
    expect(clientIp("", undefined)).toBe("");
  });
});

describe("isPayablePhotographer", () => {
  const ok = { gcashName: "Juan Dela Cruz", gcashNumber: "09171234567" };
  const on = { active: true };

  it("accepts an active photographer with GCash details", () => {
    expect(isPayablePhotographer(on, ok)).toBe(true);
  });

  it("refuses a revoked photographer even with GCash details", () => {
    expect(isPayablePhotographer({ active: false }, ok)).toBe(false);
    expect(isPayablePhotographer({}, ok)).toBe(false);
  });

  it("refuses missing GCash details or a missing profile", () => {
    expect(isPayablePhotographer(on, { ...ok, gcashName: null })).toBe(false);
    expect(isPayablePhotographer(on, { ...ok, gcashNumber: "" })).toBe(false);
    expect(isPayablePhotographer(on, undefined)).toBe(false);
    expect(isPayablePhotographer(undefined, ok)).toBe(false);
  });
});

describe("isSafeBuyerName", () => {
  it("accepts ordinary names", () => {
    for (const name of ["Juan Dela Cruz", "Ma. Theresa Santos", "José Rizal", "O'Brien, Jr.", "Mary-Ann Reyes", "Niño"]) {
      expect(isSafeBuyerName(name), name).toBe(true);
    }
  });

  it("refuses links, digits and markup", () => {
    for (const name of ["evil.com", "see https://x.co", "win at bit.ly/abc", "call 09171234567", "<b>hi</b>", "a@b", "-lead"]) {
      expect(isSafeBuyerName(name), name).toBe(false);
    }
  });
});

describe("addressBlock", () => {
  it("keeps IPv4 addresses whole, also when written as IPv6", () => {
    expect(addressBlock("203.0.113.9")).toBe("203.0.113.9");
    expect(addressBlock("::ffff:203.0.113.9")).toBe("203.0.113.9");
  });

  it("limits an IPv6 subscriber by network, whatever address they pick in it", () => {
    const block = addressBlock("2001:db8:1:2:aaaa:bbbb:cccc:dddd");
    expect(block).toBe("2001:db8:1:2::/64");
    expect(addressBlock("2001:db8:1:2::1")).toBe(block);
    expect(addressBlock("2001:0DB8:0001:0002::")).toBe(block);
    expect(clientIp("6.6.6.6, 2001:db8:1:2::77", undefined)).toBe(block);
    expect(addressBlock("2001:db8:1:3::1")).not.toBe(block);
    expect(addressBlock("::1")).toBe("0:0:0:0::/64");
  });

  it("leaves anything that is not an address alone", () => {
    for (const text of ["", "unknown", "1.2.3.4:5678"]) expect(addressBlock(text)).toBe(text);
  });
});

describe("requireEmail", () => {
  it("accepts ordinary addresses, trimmed and lower cased", () => {
    expect(requireEmail(" Juan.Cruz+race@Mail.Example.com ")).toBe("juan.cruz+race@mail.example.com");
    for (const ok of ["o'brien@example.co", "a_b-c@sub.example.com.ph", "x@xn--fsq.com", "1@2.io"]) expect(requireEmail(ok)).toBe(ok);
  });

  it("refuses anything a mail program could read as another address or a list", () => {
    for (const bad of ["x<a@b.co>", "a,b@c.co", "a;b@c.co", '"a"@b.co', "a(b)@c.co", "a:b@c.co", "a\\b@c.co", "[a]@b.co", "a@b.co>", "a@b.co,c"]) {
      expect(() => requireEmail(bad), bad).toThrow();
    }
  });

  it("refuses line breaks, spaces, non ASCII, missing parts and oversized addresses", () => {
    const long = `${"a".repeat(65)}@example.com`;
    for (const bad of ["a@b.co\nBcc: c@d.co", "a b@c.co", "а@example.com", "a@例え.jp", "a@b", "@b.co", "a@", "a@@b.co", "a@-b.co", "a@b..co", long, null, 5, {}]) {
      expect(() => requireEmail(bad), String(bad)).toThrow();
    }
  });
});

describe("inboxKey", () => {
  it("gives one key to every spelling of the same inbox", () => {
    for (const same of ["juancruz@gmail.com", "juan.cruz@gmail.com", "j.u.a.n.cruz+1@gmail.com", "juancruz+tag@googlemail.com"]) {
      expect(inboxKey(same), same).toBe("juancruz@gmail.com");
    }
    expect(inboxKey("juan+a@example.com")).toBe("juan@example.com");
  });

  it("keeps different inboxes apart", () => {
    expect(inboxKey("juan.cruz@example.com")).toBe("juan.cruz@example.com");
    expect(inboxKey("juancruz@example.com")).not.toBe(inboxKey("juan.cruz@example.com"));
    expect(inboxKey("+tag@example.com")).toBe("+tag@example.com");
  });
});

describe("requireId", () => {
  it("accepts the ids this system makes", () => {
    for (const id of ["techrun-2027", "25fbafd2-4c61-4629-9665-c144a02eb414", "3j8mV7XaGSTi5cKhibmK", "_a_", "__a", "a__"]) {
      expect(requireId(id, "id")).toBe(id);
    }
  });

  it("refuses paths, other characters and the names Firestore reserves", () => {
    for (const id of ["", ".", "..", "a/b", "a b", "%00", "x".repeat(129), "__proto__", "__name__", "____", 5, null, {}]) {
      expect(() => requireId(id, "id")).toThrow("not a valid id");
    }
  });
});

describe("requireText", () => {
  it("drops half characters and invisible characters that reorder or hide text", () => {
    expect(requireText("Lena \u202eCruz\u202c", "name", 80)).toBe("Lena Cruz");
    expect(requireText("Le\u200bna\u0000 Cr\ufeffuz\ud83d", "name", 80)).toBe("Lena Cruz");
    expect(() => requireText("\u200b\u2066\ud83d", "name", 80)).toThrow("name is required");
  });

  it("keeps accents, other scripts, emoji and line breaks", () => {
    for (const text of ["Jos\u00e9 \u00d1u\u00f1ez", "\u674e\u5c0f\u9f99", "Bad photo.\n\tPay PHP 150", "\u{1f468}\u200d\u{1f469}\u200d\u{1f467} \u{1f44d}\u{1f3fd}"]) {
      expect(requireText(text, "reason", 300)).toBe(text);
    }
  });
});

describe("requireIdArray", () => {
  it("drops repeats and keeps the order", () => {
    expect(requireIdArray(["b", "a", "b"], "photoIds", 1, 2)).toEqual(["b", "a"]);
  });

  it("refuses an oversized list without reading it", () => {
    const list = Array(1_000_000).fill("a");
    Object.defineProperty(list, Symbol.iterator, { value: () => { throw new Error("read"); } });
    expect(() => requireIdArray(list, "photoIds", 1, 50)).toThrow(/between 1 and 50/);
  });
});
