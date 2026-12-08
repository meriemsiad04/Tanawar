/**
 * Announcements and feedback: the only place the frontend talks to those endpoints (backend/src/admin/announcements.js,
 * backend/src/admin/feedback.js; ids are public UUIDs).
 *
 * Admin (permissions announcements.view / .manage, feedback.view / .respond):
 *   GET    /admin/announcements?q=&state=draft|live|expired|unpublished&category=&priority=&page=&pageSize=
 *          → { items: [Announcement], total, page, pageSize, counts: { draft, live, expired, unpublished },
 *              facets: { faculties: [{ id, name }], levels } }
 *   POST   /admin/announcements { title, body, category, priority, audience: { facultyId|null, levels[] }, expiresAt|null,
 *                                 publish? } → Announcement
 *   PATCH  /admin/announcements/:id { same fields, any subset } → Announcement
 *   POST   /admin/announcements/:id/publish | /unpublish → Announcement      DELETE /admin/announcements/:id → 204
 *   GET    /admin/feedback?q=&type=feedback|suggestion|bug&status=new|in_progress|resolved|closed&period=&page=
 *          → { items: [Feedback], total, page, pageSize, counts: { new, in_progress, resolved, closed } }
 *   GET    /admin/feedback/:id → Feedback + responses [{ id, message, authorName, createdAt }]
 *   PATCH  /admin/feedback/:id { status } · POST /admin/feedback/:id/responses { message, status? } → Feedback detail
 * Student (approved):
 *   GET  /announcements → [{ id, title, body, category, priority, publishedAt, expiresAt }]   urgent first, then newest
 *   POST /feedback { type, subject, message } → 201 (5 per day)
 *   GET  /feedback/mine → [{ id, type, subject, message, status, createdAt, responses: [{ message, createdAt }] }]
 *
 * Without VITE_API_URL these fail with ApiError NOT_CONFIGURED: nothing is faked.
 */
import { apiRequest } from "./apiClient.js";
import { getSession } from "./authService.js";

const call = (path, options = {}) => apiRequest(path, { ...options, token: getSession()?.token });
const qs = (params) => new URLSearchParams(Object.entries(params).filter(([, v]) => v !== "" && v != null)).toString();
const id = (value) => encodeURIComponent(value);

export const ANNOUNCEMENT_CATEGORIES = [
  { value: "general", label: "General" },
  { value: "academic", label: "Academic" },
  { value: "event", label: "Event" },
  { value: "maintenance", label: "Maintenance" },
  { value: "resources", label: "Resources" },
];
export const ANNOUNCEMENT_PRIORITIES = [
  { value: "normal", label: "Normal" },
  { value: "important", label: "Important" },
  { value: "urgent", label: "Urgent" },
];
export const ANNOUNCEMENT_STATES = {
  draft: { label: "Draft", tone: "bg-surface-2 text-fg-2" },
  live: { label: "Live", tone: "bg-success-soft text-success-ink" },
  expired: { label: "Expired", tone: "bg-warn-soft text-warn" },
  unpublished: { label: "Unpublished", tone: "bg-danger-soft text-live" },
};
export const FEEDBACK_TYPES = [
  { value: "feedback", label: "Feedback", icon: "message" },
  { value: "suggestion", label: "Suggestion", icon: "lightbulb" },
  { value: "bug", label: "Bug report", icon: "bug" },
];
export const FEEDBACK_STATUSES = {
  new: { label: "New", tone: "bg-primary-soft text-primary-text" },
  in_progress: { label: "In progress", tone: "bg-warn-soft text-warn" },
  resolved: { label: "Resolved", tone: "bg-success-soft text-success-ink" },
  closed: { label: "Closed", tone: "bg-surface-2 text-fg-2" },
};
export const labelOf = (list, value) => list.find((o) => o.value === value)?.label ?? value;

/* ───────────── admin: announcements ───────────── */

export const listAnnouncements = (filters = {}) => call(`/admin/announcements?${qs(filters)}`);
export const createAnnouncement = (values) => call("/admin/announcements", { method: "POST", body: values });
export const updateAnnouncement = (announcementId, values) =>
  call(`/admin/announcements/${id(announcementId)}`, { method: "PATCH", body: values });
export const publishAnnouncement = (announcementId) => call(`/admin/announcements/${id(announcementId)}/publish`, { method: "POST" });
export const unpublishAnnouncement = (announcementId) => call(`/admin/announcements/${id(announcementId)}/unpublish`, { method: "POST" });
export const deleteAnnouncement = (announcementId) => call(`/admin/announcements/${id(announcementId)}`, { method: "DELETE" });

/* ───────────── admin: feedback ───────────── */

export const listFeedback = (filters = {}) => call(`/admin/feedback?${qs(filters)}`);
export const getFeedback = (feedbackId) => call(`/admin/feedback/${id(feedbackId)}`);
export const setFeedbackStatus = (feedbackId, status) => call(`/admin/feedback/${id(feedbackId)}`, { method: "PATCH", body: { status } });
export const replyToFeedback = (feedbackId, message, status) =>
  call(`/admin/feedback/${id(feedbackId)}/responses`, { method: "POST", body: { message, ...(status && { status }) } });

/* ───────────── students ───────────── */

export const myAnnouncements = () => call("/announcements");
export const sendFeedback = ({ type, subject, message }) => call("/feedback", { method: "POST", body: { type, subject, message } });
export const myFeedback = () => call("/feedback/mine");
