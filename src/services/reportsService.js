/**
 * Reports (moderation). Students flag a student, a session or a resource; operators handle them in Admin > Reports.
 * Backend: backend/src/moderation/reports.js and backend/src/moderation/resources.js.
 *
 * Student:  POST /reports { targetType: student|session|resource, targetId, reason, details? } → 201 { id }
 * Admin:    GET  /admin/reports?status=&type=&q=&page= → { items, total, page, pageSize, counts: { open, resolved, dismissed } }
 *           POST /admin/reports/:id/resolve | /dismiss { note? } → 204
 *           GET  /admin/resources?status=pending|approved|rejected&kind=&reported=true&q=&page=
 *                → { items, total, page, pageSize, counts: { pending, approved, rejected } }
 *           POST /admin/resources/:id/approve · /reject { reason } · DELETE /admin/resources/:id { reason } → 204
 * Without VITE_API_URL these fail with ApiError NOT_CONFIGURED: nothing is faked.
 */
import { apiRequest } from "./apiClient.js";
import { getSession } from "./authService.js";

const call = (path, options = {}) => apiRequest(path, { ...options, token: getSession()?.token });
const qs = (params) => new URLSearchParams(Object.entries(params).filter(([, v]) => v !== "" && v != null)).toString();
const id = (value) => encodeURIComponent(value);

export const REPORT_REASONS = [
  { value: "spam", label: "Spam or advertising" },
  { value: "harassment", label: "Harassment or bullying" },
  { value: "inappropriate_content", label: "Inappropriate content" },
  { value: "cheating", label: "Cheating (exam answers…)" },
  { value: "other", label: "Something else" },
];
export const REPORT_STATUSES = {
  open: { label: "Open", tone: "bg-warn-soft text-warn" },
  resolved: { label: "Resolved", tone: "bg-success-soft text-success-ink" },
  dismissed: { label: "Dismissed", tone: "bg-surface-2 text-fg-2" },
};
export const RESOURCE_STATUSES = {
  pending: { label: "Waiting for review", tone: "bg-warn-soft text-warn" },
  approved: { label: "Published", tone: "bg-success-soft text-success-ink" },
  rejected: { label: "Rejected", tone: "bg-danger-soft text-live" },
};

/* student */
export const reportContent = ({ targetType, targetId, reason, details }) =>
  call("/reports", { method: "POST", body: { targetType, targetId, reason, details } });

/* admin: reports */
export const listReports = (filters = {}) => call(`/admin/reports?${qs(filters)}`);
export const decideReport = (reportId, decision, note = "") =>
  call(`/admin/reports/${id(reportId)}/${decision}`, { method: "POST", body: note.trim() ? { note: note.trim() } : {} });

/* admin: resources */
export const listAdminResources = (filters = {}) => call(`/admin/resources?${qs(filters)}`);
export const approveResource = (resourceId) => call(`/admin/resources/${id(resourceId)}/approve`, { method: "POST" });
export const rejectResource = (resourceId, reason) => call(`/admin/resources/${id(resourceId)}/reject`, { method: "POST", body: { reason } });
export const removeResource = (resourceId, reason) => call(`/admin/resources/${id(resourceId)}`, { method: "DELETE", body: { reason } });

/** Downloads a resource file with the operator's token (path from the API: /sessions/…/resources/…/file). */
export async function downloadResource(path, name) {
  const blob = await call(path, { responseType: "blob" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name || "resource";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
