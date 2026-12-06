/** Small helpers shared by the admin "System" endpoints (src/system/). */
import { HttpError } from "../http.js";
import { text } from "../auth/validate.js";

export { text };

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const REASON_MIN = 10;
export const REASON_MAX = 500;

export const badRequest = (name) => new HttpError(400, "BAD_REQUEST", `Unknown value for "${name}".`);

/** An optional query parameter that must be one of `allowed` ("" when absent). */
export function oneOf(req, name, allowed) {
  const value = text(req.query[name]).trim();
  if (value && !allowed.includes(value)) throw badRequest(name);
  return value;
}

/** `?page=` / `?pageSize=` → { page, pageSize, offset }. */
export function paging(req, defaultSize, maxSize = 100) {
  const positive = (value, fallback) => {
    const n = Number.parseInt(text(value), 10);
    return n > 0 && n < 1_000_000 ? n : fallback;
  };
  const page = positive(req.query.page, 1);
  const pageSize = Math.min(positive(req.query.pageSize, defaultSize), maxSize);
  return { page, pageSize, offset: (page - 1) * pageSize };
}

/** A search text for ILIKE, matched literally (% and _ are not wildcards). */
export const likePattern = (q) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

/** Builds a WHERE clause with numbered parameters. `sql` uses "?" for the value. */
export function whereBuilder() {
  const params = [];
  const parts = [];
  return {
    params,
    add(sql, ...values) {
      let i = 0;
      parts.push(sql.replaceAll("?", () => `$${params.push(values[i++])}`));
    },
    sql: () => (parts.length ? `where ${parts.join(" and ")}` : ""),
  };
}

export const cleanName = (value) => text(value).trim().replace(/\s+/g, " ");

/** Same password rule as sign-up (src/auth/validate.js). */
export function passwordProblem(password) {
  if (password.length < 8) return "Use at least 8 characters.";
  if (Buffer.byteLength(password) > 72) return "Use at most 72 characters.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Use at least one letter and one number.";
  return null;
}

/** A required reason of REASON_MIN..REASON_MAX characters, or 422 REASON_REQUIRED. */
export function requiredReason(body) {
  const reason = text(body?.reason).trim();
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
    throw new HttpError(422, "REASON_REQUIRED", `Give a reason of ${REASON_MIN} to ${REASON_MAX} characters.`, {
      fields: { reason: `${REASON_MIN} to ${REASON_MAX} characters.` },
    });
  }
  return reason;
}

export const iso = (date) => (date ? new Date(date).toISOString() : null);
