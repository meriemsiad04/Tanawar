import { apiRequest } from "./apiClient.js";
import { getSession } from "./authService.js";

/**
 * Feedback. Spec + backend contract: docs/announcements-feedback.md. Nothing is stored or faked here.
 *
 * Student (verified students only):
 *   POST /feedback { type, subject, message } → Feedback   (429 RATE_LIMITED after 5 in 24 hours, 422 { fields })
 *   GET  /feedback/mine → [{ id, type, subject, message, status, createdAt, updatedAt, responses: [{ message, createdAt }] }]
 * Admin (feedback.view to read, feedback.respond to reply and change the status):
 *   GET   /admin/feedback?q=&type=&status=&period=1|7|30|90&page=&pageSize=
 *         → { items: [{ id, type, subject, message, status, createdAt, updatedAt, responseCount,
 *                       author: { id, name, matricule, level, faculty } }], total, page, pageSize,
 *             counts: { new, in_progress, resolved, closed } }   (counts ignore the status filter)
 *   GET   /admin/feedback/:id → the same item + responses: [{ id, message, authorName, createdAt }]
 *   POST  /admin/feedback/:id/responses { message, status? } → the item (a "new" one becomes "in_progress")
 *   PATCH /admin/feedback/:id { status } → the item
 */

export const FEEDBACK_TYPES = {
  feedback: { label: "Feedback", icon: "message", hint: "Tell us what you think of TANAWAR." },
  suggestion: { label: "Suggestion", icon: "lightbulb", hint: "An idea to make it better." },
  bug: { label: "Bug report", icon: "bug", hint: "Something doesn't work as it should." },
};

export const FEEDBACK_STATUS = {
  new: { label: "New", icon: "inbox", className: "bg-primary-soft text-primary-text" },
  in_progress: { label: "In progress", icon: "clock", className: "bg-warn-soft text-warn" },
  resolved: { label: "Resolved", icon: "check", className: "bg-success-soft text-success-ink" },
  closed: { label: "Closed", icon: "ban", className: "bg-surface-2 text-fg-2" },
};

export const LIMITS = { subject: [3, 120], message: [10, 2000], perDay: 5 };

const token = () => getSession()?.token;
const call = (path, opts) => apiRequest(path, { token: token(), ...opts });
const qs = (params) => new URLSearchParams(Object.entries(params).filter(([, v]) => v !== "" && v != null));
const fid = (id) => encodeURIComponent(id);

export function validateFeedback({ type, subject, message }) {
  const errors = {};
  if (!FEEDBACK_TYPES[type]) errors.type = "Choose what you are sending.";
  const s = subject.trim().replace(/\s+/g, " ");
  if (s.length < LIMITS.subject[0] || s.length > LIMITS.subject[1]) errors.subject = `Use ${LIMITS.subject[0]} to ${LIMITS.subject[1]} characters.`;
  const m = message.trim().length;
  if (m < LIMITS.message[0] || m > LIMITS.message[1]) errors.message = `Use ${LIMITS.message[0]} to ${LIMITS.message[1]} characters.`;
  return errors;
}

export const sendFeedback = (values) =>
  call("/feedback", { method: "POST", body: { type: values.type, subject: values.subject, message: values.message } });

export async function getMyFeedback() {
  const list = await call("/feedback/mine");
  return Array.isArray(list) ? list : [];
}

export const listFeedback = (filters = {}) => call(`/admin/feedback?${qs({ pageSize: 20, ...filters })}`);
export const getFeedback = (id) => call(`/admin/feedback/${fid(id)}`);
export const replyToFeedback = (id, message, status) =>
  call(`/admin/feedback/${fid(id)}/responses`, { method: "POST", body: { message, ...(status && { status }) } });
export const setFeedbackStatus = (id, status) => call(`/admin/feedback/${fid(id)}`, { method: "PATCH", body: { status } });
