# Announcements & feedback

Page `/admin/announcements` (tabs `#announcements`, `#feedback`; `src/pages/admin/AnnouncementsP.jsx` + `pages/admin/announcements/`),
clients `src/services/announcementsService.js` and `feedbackService.js`, backend `backend/src/admin/announcements.js` and `feedback.js`,
migration `backend/db/migrations/006_announcements_feedback.sql`, tests `backend/test/announcements.test.js`, `feedback.test.js`.
Student side: dashboard panel `Components/sharedC/AnnouncementsBoard.jsx`, Help page form `pages/Student/FeedbackSection.jsx`.

## Permissions (catalog in `backend/src/admin/permissions.js`)

`announcements.view` / `announcements.manage` (⇒ view) and `feedback.view` / `feedback.respond` (⇒ view). The super admin has everything;
every other operator only what was assigned (existing operators are NOT migrated: grant the new keys on the Operators page).
The page opens with either view permission; each tab needs its own.

## Announcements

Fields: title (3-120), body (1-2000), category (general, academic, event, maintenance, resources), priority (normal, important, urgent),
audience (`facultyId` and/or `levels`; empty = every student; a student must match the faculty AND one of the levels), optional `expiresAt` (future).
State is derived: `draft`, `live` (published, not expired), `expired` (published, `expires_at` passed: nothing runs, the student query checks the time),
`unpublished`. Deleting is permanent. Every change is written to the audit log (category `announcements`).

- `GET /admin/announcements?q=&state=&category=&priority=&page=&pageSize=` → `{ items, total, page, pageSize, counts, facets: { faculties, levels } }` (`reach` = active students matched now)
- `POST /admin/announcements { …fields, publish? }` · `PATCH /:id` · `POST /:id/publish` · `POST /:id/unpublish` · `DELETE /:id`
  Errors: 422 `VALIDATION_ERROR { fields }`, 409 `INVALID_TRANSITION`, 404. Publishing an expired one needs a new expiry first.
- `GET /announcements` (verified students) → published, unexpired, for the student's faculty and level; urgent first, then newest; max 20.

## Feedback

Types: feedback, suggestion, bug. Status: new → in_progress → resolved / closed (any change allowed). A student may send 5 per 24 hours (429 `RATE_LIMITED`).
Replies are append-only (DB role can't update/delete); the student sees "TANAWAR team", never the operator's name. A reply to a "new" item moves it to in_progress.

- Student: `POST /feedback { type, subject (3-120), message (10-2000) }`, `GET /feedback/mine`
- Admin: `GET /admin/feedback?q=&type=&status=&period=&page=` (counts ignore the status filter), `GET /:id`, `POST /:id/responses { message, status? }`, `PATCH /:id { status }`
- Audit: `feedback_responded`, `feedback_status_changed` (category `feedback`).
