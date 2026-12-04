import { DEMO_MODE } from "../config/demo.js";
import { apiRequest, isApiConfigured } from "./apiClient.js";
import { getSession } from "./authService.js";
import { DEMO_REGISTRY } from "./demoRegistry.js";
import { DEMO_SESSION_ADMIN } from "./sessionsService.js";

/**
 * Admin bell: new students to verify and new sessions.
 *
 * Expected backend contract (Bearer token, admin role only):
 *   GET /admin/notifications → [{ id, type, actor, subject, at (ISO) }]   newest first, max 30
 *   type: "registration" | "resubmission"  (actor = student)
 *         "sessionRequest" (waiting for approval) | "session" (published)  (actor = host, subject = title)
 *   `id` must stay the same between calls: it is how read state is remembered.
 * Read state and the sound setting are per admin, kept in this browser (hooks/useAdminNotifications.js).
 */
const MAX_ITEMS = 30;
const demoActive = () => DEMO_MODE && !isApiConfigured() && Boolean(DEMO_REGISTRY);

export async function getAdminNotifications() {
  const list = demoActive() ? demoNotifications() : await apiRequest("/admin/notifications", { token: getSession()?.token });
  return Array.isArray(list) ? list : [];
}

/* Dev stand-in: built from the in-browser registrations and the demo student's own new sessions. */
function demoNotifications() {
  const students = DEMO_REGISTRY.overview()
    .events.filter((e) => e.type === "registration" || e.type === "resubmission")
    .map(({ id, type, actor, at }) => ({ id, type, actor, subject: null, at }));
  const sessions = (DEMO_SESSION_ADMIN?.list() ?? [])
    .filter((s) => s.createdAt && !s.removed && ["pending", "approved"].includes(s.status))
    .map((s) => ({ id: `ses-${s.id}`, type: s.status === "pending" ? "sessionRequest" : "session", actor: s.host.name, subject: s.title, at: s.createdAt }));
  return [...students, ...sessions].sort((a, b) => b.at.localeCompare(a.at)).slice(0, MAX_ITEMS);
}
