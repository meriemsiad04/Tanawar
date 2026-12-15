/** The same rules as the frontend forms. The frontend checks are for comfort; these are the real ones. */
import { HttpError } from "../http.js";

export const MATRICULE_PATTERN = /^\d{8,14}$/;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DOCUMENT_TYPES = ["student_card", "enrollment_certificate"];

export const text = (value) => (typeof value === "string" ? value : "");

export function passwordProblem(password) {
  if (password.length < 8) return "Use at least 8 characters.";
  // bcrypt silently ignores everything after 72 bytes, so refuse longer ones.
  if (Buffer.byteLength(password) > 72) return "Use at most 72 characters.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Use at least one letter and one number.";
  return null;
}

export const cleanName = (value) => text(value).trim().replace(/\s+/g, " ");
export const nameProblem = (name) =>
  name.split(" ").length < 2 || name.length > 80 ? "Enter your first and last name (80 characters at most)." : null;

/** The cleaned values of a student an admin adds by hand, or throws 422 { fields }. */
export function validateNewStudent(body) {
  const fullName = cleanName(body.fullName);
  const matricule = text(body.matricule).trim();
  const email = text(body.email).trim().toLowerCase();
  const fields = {};
  if (nameProblem(fullName)) fields.fullName = "Enter the first and last name (80 characters at most).";
  if (!MATRICULE_PATTERN.test(matricule)) fields.matricule = "A matricule is 8 to 14 digits.";
  if (!EMAIL_PATTERN.test(email) || email.length > 254) fields.email = "Enter a valid email address.";
  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });
  return { fullName, matricule, email };
}

/** Returns the cleaned sign-up values, or throws 422 { fields }. `email`/`password` only for method "email". */
export function validateRegistration(body) {
  const fields = {};
  const method = body.method;
  if (method !== "email" && method !== "google") fields.method = "Choose how to sign up.";

  const fullName = cleanName(body.fullName);
  if (nameProblem(fullName)) fields.fullName = nameProblem(fullName);

  const matricule = text(body.matricule).trim();
  if (!MATRICULE_PATTERN.test(matricule)) fields.matricule = "A matricule is 8 to 14 digits.";

  const documentType = body.documentType;
  if (!DOCUMENT_TYPES.includes(documentType)) fields.documentType = "Choose the type of document.";

  let email = null;
  let password = null;
  if (method === "email") {
    email = text(body.email).trim().toLowerCase();
    if (!EMAIL_PATTERN.test(email) || email.length > 254) fields.email = "Enter a valid email address.";
    password = text(body.password);
    const problem = passwordProblem(password);
    if (problem) fields.password = problem;
  }

  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });
  return { method, fullName, matricule, documentType, email, password };
}
