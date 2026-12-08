/** Small helpers shared by the list endpoints of the announcements, feedback and analytics modules. */
import { HttpError } from "../http.js";
import { text } from "../auth/validate.js";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_PAGE_SIZE = 100;

export const positive = (value, fallback) => {
  const n = Number.parseInt(text(value), 10);
  return n > 0 && n < 1_000_000 ? n : fallback;
};

/** An optional query parameter that must be one of `allowed` ("" when absent). */
export function oneOf(req, name, allowed) {
  const value = text(req.query[name]);
  if (value && !allowed.includes(value)) throw new HttpError(400, "BAD_REQUEST", `Unknown value for "${name}".`);
  return value;
}

/** The search text, matched literally: % and _ are not wildcards. Null when empty. */
export function likePattern(value) {
  const q = text(value).trim().slice(0, 100);
  return q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null;
}

/** An :id route parameter that must be a UUID (anything else is simply "not found"). */
export function uuidParam(req, what = "Item") {
  const id = text(req.params.id);
  if (!UUID.test(id)) throw new HttpError(404, "NOT_FOUND", `${what} not found.`);
  return id.toLowerCase();
}

export const invalid = (fields) => new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });

/** Builds a `where` clause with numbered parameters: add("x ilike ?", value). */
export function whereBuilder() {
  const where = [];
  const params = [];
  return {
    params,
    add(sql, value) {
      params.push(value);
      where.push(sql.replaceAll("?", `$${params.length}`));
    },
    sql: () => (where.length ? `where ${where.join(" and ")}` : ""),
  };
}
