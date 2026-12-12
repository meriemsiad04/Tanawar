<<<<<<< HEAD
/**
 * Admin analytics (backend/src/admin/analytics.js; permissions analytics.view / analytics.export).
 *
 *   GET /admin/analytics?from=YYYY-MM-DD&to=YYYY-MM-DD   (default: the last 30 days; at most 366 days, not in the future)
 *     → { serverTime, range: { from, to, days, previous: { from, to }, granularity: day|week|month },
 *         snapshot: { totalStudents, verifiedStudents, pendingVerifications, upcomingSessions, studyingNow, openFeedback },
 *         metrics: { registrations, sessionsCreated, sessionsHeld, attendance, resources, studyHours, activeStudents,
 *                    feedback } each { value, previous },
 *         series: [{ date, registrations, sessionsHeld, attendance, resources, studyHours, activeStudents, feedback }],
 *         breakdowns: { registrationsByFaculty, registrationsByLevel, sessionsByStatus, resourcesByKind, feedbackByType,
 *                       feedbackByStatus: [{ label, value }], topModules: [{ code, name, sessions, attendance }] } }
 *   GET /admin/analytics/export?dataset=overview|breakdowns|sessions|feedback&from=&to= → a CSV file (logged)
 *
 * Without VITE_API_URL these fail with ApiError NOT_CONFIGURED: nothing is faked.
 */
import { apiRequest } from "./apiClient.js";
import { getSession } from "./authService.js";

const qs = (params) => new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();

export const getAnalytics = ({ from, to } = {}) => apiRequest(`/admin/analytics?${qs({ from, to })}`, { token: getSession()?.token });

/** Downloads one CSV dataset of the period (the browser saves it). */
export async function exportAnalytics(dataset, { from, to }) {
  const blob = await apiRequest(`/admin/analytics/export?${qs({ dataset, from, to })}`, { token: getSession()?.token, responseType: "blob" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `tanawar-${dataset}-${from}_${to}.csv`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const METRICS = [
  { key: "registrations", label: "Registrations", icon: "userPlus", series: true },
  { key: "activeStudents", label: "Active students", icon: "users", series: true },
  { key: "sessionsCreated", label: "Sessions created", icon: "calendarPlus" },
  { key: "sessionsHeld", label: "Sessions held", icon: "calendar", series: true },
  { key: "attendance", label: "Attendance", icon: "userCheck", series: true },
  { key: "studyHours", label: "Study hours", icon: "timer", series: true, decimals: 1 },
  { key: "resources", label: "Resources shared", icon: "books", series: true },
  { key: "feedback", label: "Feedback received", icon: "message", series: true },
];

export const BREAKDOWNS = [
  { key: "registrationsByFaculty", label: "Registrations by faculty" },
  { key: "registrationsByLevel", label: "Registrations by level" },
  { key: "sessionsByStatus", label: "Sessions created, by status" },
  { key: "resourcesByKind", label: "Resources, by kind" },
  { key: "feedbackByType", label: "Feedback, by type" },
  { key: "feedbackByStatus", label: "Feedback, by status" },
];

export const EXPORTS = [
  { value: "overview", label: "Overview (one row per day)" },
  { value: "breakdowns", label: "Breakdowns" },
  { value: "sessions", label: "Sessions held" },
  { value: "feedback", label: "Feedback (no names)" },
];
=======
import { apiRequest } from "./apiClient.js";
import { getSession } from "./authService.js";

/**
 * Admin analytics (/admin/analytics). Spec + backend contract: docs/analytics.md. Everything is computed by the server
 * from the database on every request; nothing is stored, cached or faked here.
 *
 *   GET /admin/analytics?from=YYYY-MM-DD&to=YYYY-MM-DD   (analytics.view; default: the last 30 days; at most 366 days)
 *     → { serverTime,
 *         range: { from, to, days, granularity: "day"|"week"|"month", previous: { from, to } },
 *         snapshot: { totalStudents, verifiedStudents, pendingVerifications, upcomingSessions, studyingNow, openFeedback },
 *         metrics: { [key]: { value, previous } }   keys: registrations, sessionsCreated, sessionsHeld, attendance,
 *                                                         resources, studyHours, activeStudents, feedback
 *         series: [{ date, registrations, sessionsHeld, attendance, resources, studyHours, activeStudents, feedback }],
 *         breakdowns: { registrationsByFaculty | registrationsByLevel | sessionsByStatus | resourcesByKind |
 *                       feedbackByType | feedbackByStatus: [{ label, value }], topModules: [{ code, name, sessions, attendance }] } }
 *   GET /admin/analytics/export?dataset=overview|breakdowns|sessions|feedback&from=&to=   (analytics.export) → CSV
 */

export const DAY = 86_400_000;
const pad = (n) => String(n).padStart(2, "0");
export const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
};

/** The date range presets. `days: null` is the custom range. */
export const PRESETS = [
  { value: "7", label: "7 days", days: 7 },
  { value: "30", label: "30 days", days: 30 },
  { value: "90", label: "90 days", days: 90 },
  { value: "365", label: "1 year", days: 365 },
  { value: "custom", label: "Custom", days: null },
];

/** [from, to] for "the last N days, today included", in the browser's calendar. */
export function presetRange(days, now = new Date()) {
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return { from: dayKey(new Date(to.getTime() - (days - 1) * DAY)), to: dayKey(to) };
}

export const MAX_DAYS = 366;

/** Client-side check of a custom range (the server enforces the same). */
export function rangeProblem({ from, to }) {
  if (!from || !to) return "Choose both dates.";
  if (from > to) return "The start date must be on or before the end date.";
  if (to > dayKey(new Date())) return "The end date can't be in the future.";
  const days = Math.round((parseDay(to) - parseDay(from)) / DAY) + 1;
  return days > MAX_DAYS ? `Choose at most ${MAX_DAYS} days.` : null;
}

export const DATASETS = [
  { value: "overview", label: "Overview by period", description: "Every metric, one row per day, week or month." },
  { value: "breakdowns", label: "Breakdowns", description: "Faculties, levels, statuses, kinds and top modules." },
  { value: "sessions", label: "Sessions held", description: "One row per session: module, level, seats, attendees." },
  { value: "feedback", label: "Feedback", description: "One row per submission (no names or message text)." },
];

const token = () => getSession()?.token;
const call = (path, opts) => apiRequest(path, { token: token(), ...opts });
const query = ({ from, to }) => new URLSearchParams({ from, to });

export const getAnalytics = (range, { signal } = {}) => call(`/admin/analytics?${query(range)}`, { signal });

/** Downloads the CSV the server builds for these dates. */
export async function exportAnalytics(dataset, range) {
  const blob = await call(`/admin/analytics/export?${new URLSearchParams({ dataset, from: range.from, to: range.to })}`, { responseType: "blob" });
  const href = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href, download: `tanawar-${dataset}-${range.from}_${range.to}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/** "+12%" / "−5%" / "New" / null (no change possible) between the previous and the current value. */
export function change({ value, previous }) {
  if (!previous) return value ? { text: "New", direction: "up" } : null;
  const pct = Math.round(((value - previous) / previous) * 100);
  if (!pct) return { text: "0%", direction: "flat" };
  return { text: `${pct > 0 ? "+" : "−"}${Math.abs(pct)}%`, direction: pct > 0 ? "up" : "down" };
}

export const fmtNum = (n) => (Number.isFinite(n) ? n.toLocaleString() : "—");
>>>>>>> d4dd051 (language switcher fixes)
