// Pure checks for the photographer application (photographers/index.html). The server repeats every check in
// functions/src/applications/logic.ts; these exist so people see problems before their photos upload.

export const MAX_BYTES = 10 * 1024 * 1024; // matches storage.rules
export const MAX_SAMPLES = 6; // functions/src/types.ts SAMPLE_SLOTS
/** Must match functions/src/types.ts ID_TYPES. */
export const ID_TYPES = {
  national_id: "PhilSys National ID", drivers_license: "Driver's license", passport: "Passport", umid: "UMID",
  prc: "PRC ID", postal: "Postal ID", other: "Other government ID",
};

/** True when a token refresh failed because the session was ended, not because the connection dropped. */
export function sessionEnded(err) {
  return ["auth/user-token-expired", "auth/invalid-user-token"].includes(err?.code);
}

/** Problem with one image file, or null. */
export function fileProblem(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return `${file.name} is not a JPG, PNG or WEBP image.`;
  if (file.size === 0) return `${file.name} is empty.`;
  if (file.size > MAX_BYTES) return `${file.name} is larger than 10 MB.`;
  return null;
}

export function isPhMobile(value) {
  return /^(09|\+?639)\d{9}$/.test(String(value).trim().replace(/[\s\-.()]/g, ""));
}

export function isLink(value) {
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password && url.hostname.includes(".") && !/\s/.test(value) && value.length <= 300;
  } catch { return false; }
}

/**
 * Problems by field name, in page order. `files` = { id, selfie, samples } newly chosen files; `kept` = the same
 * shape for files the server already has from an earlier send (id and selfie booleans, samples a count).
 */
export function validate(values, files, kept) {
  const errors = {};
  if (!/^[\p{L}\p{M}][\p{L}\p{M} .,'’-]*$/u.test(values.fullName) || /\.[\p{L}\p{M}]/u.test(values.fullName)) errors.fullName = "Enter your full name as shown on your ID, letters only.";
  if (!values.displayName) errors.displayName = "Enter the name to show on your photos.";
  if (!values.idType) errors.idType = "Choose which ID you are uploading.";
  if (files.id ? fileProblem(files.id) : !kept.id) errors.id = files.id ? fileProblem(files.id) : "Add a photo of your ID.";
  if (files.selfie ? fileProblem(files.selfie) : !kept.selfie) errors.selfie = files.selfie ? fileProblem(files.selfie) : "Add a selfie holding your ID.";
  const badLink = values.links.find((link) => !isLink(link));
  if (badLink) errors.links = `"${badLink}" is not a web address.`;
  else if (!values.links.length && !files.samples.length && !kept.samples) errors.links = "Add at least one portfolio link or one sample photo.";
  const badSample = files.samples.map(fileProblem).find(Boolean);
  if (files.samples.length > MAX_SAMPLES) errors.samples = `Choose at most ${MAX_SAMPLES} sample photos.`;
  else if (badSample) errors.samples = badSample;
  if (values.gcashName.length < 2) errors.gcashName = "Enter your GCash account name.";
  if (!isPhMobile(values.gcashNumber)) errors.gcashNumber = "Enter a PH mobile number, for example 0917 123 4567.";
  if (!values.consent) errors.consent = "Accept the privacy notice to apply.";
  return errors;
}
