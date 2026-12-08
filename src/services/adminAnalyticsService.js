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
