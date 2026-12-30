// Pure checks for the photographer application (photographers/index.html). firestore.rules repeats the limits;
// these exist so people see problems before they send.

/** A Philippine mobile number as 09XXXXXXXXX, or null. */
export function localMobile(value) {
  const digits = String(value).trim().replace(/[\s\-.()]/g, "");
  return /^(09|\+?639)\d{9}$/.test(digits) ? `0${digits.slice(-10)}` : null;
}

export const isPhMobile = (value) => localMobile(value) !== null;

/** Absolute http(s) address, or null. A missing scheme becomes https. */
export function fullLink(value) {
  if (/\s/.test(value)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
    const ok = /^https?:$/.test(url.protocol) && !url.username && !url.password && url.hostname.includes(".") && url.href.length <= 300;
    return ok ? url.href : null;
  } catch { return null; }
}

export const isLink = (value) => fullLink(value) !== null;

/** Problems by field name, in page order. */
export function validate(values) {
  const errors = {};
  if (!/^[\p{L}\p{M}][\p{L}\p{M} .,'’-]*$/u.test(values.fullName) || /\.[\p{L}\p{M}]/u.test(values.fullName)) errors.fullName = "Enter your full name, letters only.";
  if (!values.displayName) errors.displayName = "Enter the name you want to be credited as.";
  const badLink = values.links.find((link) => !isLink(link));
  if (badLink) errors.links = `"${badLink}" is not a web address.`;
  else if (!values.links.length) errors.links = "Add at least one portfolio link.";
  if (values.gcashName.length < 2) errors.gcashName = "Enter your GCash account name.";
  if (!isPhMobile(values.gcashNumber)) errors.gcashNumber = "Enter a PH mobile number, for example 0917 123 4567.";
  if (!values.consent) errors.consent = "Accept the privacy notice to apply.";
  return errors;
}
