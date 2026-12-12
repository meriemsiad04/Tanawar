# Analytics

Page `/admin/analytics` (`src/pages/admin/AnalyticsP.jsx`, `pages/admin/analytics/parts.jsx`), client `src/services/adminAnalyticsService.js`,
backend `backend/src/admin/analytics.js`, test `backend/test/analytics.test.js`. No tables of its own: every response is queried from the live tables
in one read-only transaction; the page refreshes itself every 60 s. Days are Africa/Algiers.

Permissions: `analytics.view` (page + `GET /admin/analytics`; also guards the Study With Me analytics) and `analytics.export` (⇒ view, CSV).

`GET /admin/analytics?from=YYYY-MM-DD&to=YYYY-MM-DD` (default last 30 days; max 366; not in the future; 422 `{ fields }`)
→ `{ range { from, to, days, granularity day|week|month, previous }, snapshot, metrics { key: { value, previous } }, series[], breakdowns }`.
Granularity: ≤62 days daily, ≤200 weekly (Monday), else monthly. The previous period is the same length right before.

Definitions: registrations = student accounts created; sessions held / attendance = completed sessions (or approved and over) by start date and the members who joined
(same rule as the profile heatmap); study hours = Study With Me sittings by start day; active students = distinct students who joined a session, studied, hosted or shared a resource;
sessions created / resources shared (not rejected) / feedback by creation date.

`GET /admin/analytics/export?dataset=overview|breakdowns|sessions|feedback&from=&to=` → CSV (UTF-8 BOM, CRLF, cells starting with `= + - @` are prefixed with `'`).
Exports contain no names, matricules or message text, and each one is audit-logged (`analytics_exported`, category `analytics`).
