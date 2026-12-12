import { apiRequest } from "./apiClient.js";
import { getSession } from "./authService.js";

/**
 * Announcements. Spec + backend contract: docs/announcements-feedback.md. Everything is read from and written to the
 * API: nothing is stored or faked here (without VITE_API_URL the calls fail with NOT_CONFIGURED).
 *
 * Admin (Bearer token; announcements.view to read, announcements.manage to change):
 *   GET    /admin/announcements?q=&state=&category=&priority=&page=&pageSize=
 *          → { items: [Announcement], total, page, pageSize, counts: { draft, live, expired, unpublished },
 *              facets: { faculties: [{ id, name }], levels } }
 *   POST   /admin/announcements { title, body, category, priority, audience: { facultyId, levels }, expiresAt, publish? }
 *   PATCH  /admin/announcements/:id { …same fields, only the ones that change }
 *   POST   /admin/announcements/:id/publish · /unpublish · DELETE /admin/announcements/:id
 *   Announcement = { id, title, body, category, priority, state: "draft"|"live"|"expired"|"unpublished",
 *                    audience: { facultyId, faculty, levels }, publishedAt, expiresAt, createdAt, updatedAt, createdBy, reach }
 * Student: GET /announcements → [{ id, title, body, category, priority, publishedAt, expiresAt }]
 *   (published, not expired, for this student's faculty and level; urgent first, then newest)
 */

export const CATEGORIES = {
  general: { label: "General", icon: "megaphone" },
  academic: { label: "Academic", icon: "cap" },
  event: { label: "Event", icon: "calendar" },
  maintenance: { label: "Maintenance", icon: "wrench" },
  resources: { label: "Resources", icon: "books" },
};

export const PRIORITIES = {
  normal: { label: "Normal", className: "bg-surface-2 text-fg-2" },
  important: { label: "Important", className: "bg-warn-soft text-warn" },
  urgent: { label: "Urgent", className: "bg-danger-soft text-live" },
};

export const STATES = {
  draft: { label: "Draft", icon: "pencil", className: "bg-surface-2 text-fg-2" },
  live: { label: "Live", icon: "megaphone", className: "bg-success-soft text-success-ink" },
  expired: { label: "Expired", icon: "clock", className: "bg-warn-soft text-warn" },
  unpublished: { label: "Unpublished", icon: "eyeOff", className: "bg-primary-soft text-primary-text" },
};

export const LIMITS = { title: [3, 120], body: 2000 };

const token = () => getSession()?.token;
const call = (path, opts) => apiRequest(path, { token: token(), ...opts });
const qs = (params) => new URLSearchParams(Object.entries(params).filter(([, v]) => v !== "" && v != null));
const aid = (id) => encodeURIComponent(id);

/** The same rules as the server (which is the one that enforces them), for instant feedback in the form. */
export function validateAnnouncement({ title, body, expiresAt }) {
  const errors = {};
  const t = title.trim().replace(/\s+/g, " ");
  if (t.length < LIMITS.title[0] || t.length > LIMITS.title[1]) errors.title = `Use ${LIMITS.title[0]} to ${LIMITS.title[1]} characters.`;
  if (!body.trim() || body.trim().length > LIMITS.body) errors.body = `Write a message of up to ${LIMITS.body} characters.`;
  if (expiresAt && !(new Date(expiresAt).getTime() > Date.now() + 60_000)) errors.expiresAt = "The expiration must be in the future.";
  return errors;
}

export function listAnnouncements(filters = {}) {
  return call(`/admin/announcements?${qs({ pageSize: 20, ...filters })}`);
}
export const createAnnouncement = (body) => call("/admin/announcements", { method: "POST", body });
export const updateAnnouncement = (id, body) => call(`/admin/announcements/${aid(id)}`, { method: "PATCH", body });
export const publishAnnouncement = (id) => call(`/admin/announcements/${aid(id)}/publish`, { method: "POST" });
export const unpublishAnnouncement = (id) => call(`/admin/announcements/${aid(id)}/unpublish`, { method: "POST" });
export const deleteAnnouncement = (id) => call(`/admin/announcements/${aid(id)}`, { method: "DELETE" });

/** What the signed-in student may see now. */
export async function getMyAnnouncements() {
  const list = await call("/announcements");
  return Array.isArray(list) ? list : [];
}

/** "2026-12-08T14:30" (a datetime-local value) ↔ ISO. The field is in the browser's time zone. */
export const toInputValue = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const fromInputValue = (value) => (value ? new Date(value).toISOString() : null);

/** "All students", "INELEC · L3, M1" … */
export function audienceLabel({ faculty, levels }) {
  if (!faculty && !levels.length) return "All students";
  return [faculty ?? "All faculties", levels.length ? levels.join(", ") : "all levels"].join(" · ");
}
