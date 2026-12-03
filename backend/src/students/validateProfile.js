/** Validation of the profile form (PUT /students/me/profile): the same rules as the frontend form, plus the database limits. */
import { HttpError } from "../http.js";

export const LEVELS = ["L1", "L2", "L3", "M1", "M2", "ING1", "ING2", "ING3", "ING4", "ING5"];
export const PROFILE_LIMITS = { name: 80, bio: 300, strongModules: 8, age: { min: 15, max: 80 } };

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const text = (value) => (typeof value === "string" ? value : "");

/** Today minus `years`, as "YYYY-MM-DD" (UTC). */
function yearsAgo(years) {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
}

/** A real calendar date written "YYYY-MM-DD" ("2001-02-31" is refused). */
function isRealDate(value) {
  if (!DATE_PATTERN.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * Returns the cleaned values { fullName, major, level, birthdate, bio, strongModules },
 * or throws 422 { fields }. Whether the major and the modules exist is checked later, against the database.
 */
export function validateProfileInput(body) {
  const input = body && typeof body === "object" ? body : {};
  const fields = {};

  const fullName = text(input.fullName).trim().replace(/\s+/g, " ");
  if (!fullName) fields.fullName = "Enter your full name.";
  else if (fullName.length < 2 || fullName.length > PROFILE_LIMITS.name) fields.fullName = `Use 2 to ${PROFILE_LIMITS.name} characters.`;

  const major = text(input.major).trim();
  if (!major) fields.major = "Choose your major.";

  const level = text(input.level);
  if (!level) fields.level = "Choose your study level.";
  else if (!LEVELS.includes(level)) fields.level = "Choose a valid study level.";

  let birthdate = null;
  if (input.birthdate) {
    birthdate = text(input.birthdate);
    const { min, max } = PROFILE_LIMITS.age;
    if (!isRealDate(birthdate) || birthdate > yearsAgo(min) || birthdate < yearsAgo(max)) fields.birthdate = "Enter a valid birthdate.";
  }

  const bio = text(input.bio).trim();
  if ([...bio].length > PROFILE_LIMITS.bio) fields.bio = `At most ${PROFILE_LIMITS.bio} characters.`;

  let strongModules = [];
  if (input.strongModules !== undefined && !Array.isArray(input.strongModules)) fields.strongModules = "Send a list of module names.";
  else if (Array.isArray(input.strongModules)) {
    strongModules = [...new Set(input.strongModules.map((m) => text(m).trim()).filter(Boolean))];
    if (strongModules.length > PROFILE_LIMITS.strongModules) fields.strongModules = `Pick at most ${PROFILE_LIMITS.strongModules} modules.`;
  }

  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });
  return { fullName, major, level, birthdate, bio: bio || null, strongModules };
}
