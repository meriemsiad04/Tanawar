# Academic management

Admins maintain everything students choose from when they study: **faculties**, **majors** (departments), **modules** (with the levels each is taught at), the **curriculum** (which major teaches which module at which level) and the **rooms** for on-site sessions. Students' forms read the same data, so a change made here shows up there.

Frontend: `/admin/modules` (`pages/admin/ModulesP.jsx`, tabs Faculties / Majors / Modules / Curriculum / Rooms, `#faculties`…) via `services/academicsService.js`; students read it through `hooks/useCatalog.js` (profile form, Settings → Learning, Create Session, Create Study Room, Explore and Study With Me filters).
Backend: `backend/src/admin/academics.js`. Database: tables from `001`/`003`, curriculum table and case-insensitive unique names in `003_catalog.sql`.

## API (Bearer token)

Admin only (401 without a session, 403 for students):

| Route | Result |
|---|---|
| `GET /admin/academics` | `{ levels, faculties, departments, modules, curriculum, locations }` with usage counts (majors, students, sessions, rooms, resources) |
| `POST /admin/academics/faculties` `{ code, name }` | 201 `{ id }` |
| `POST /admin/academics/departments` `{ facultyId, name }` | 201 `{ id }` |
| `POST /admin/academics/modules` `{ code, name, levels: [], departmentId }` | 201 `{ id }`. `levels` (years of study, at least one) and `departmentId` (the field / major) are both required; the module is also added to that major's curriculum at each chosen level |
| `POST /admin/academics/locations` `{ name, facultyId? }` | 201 `{ id }` |
| `PATCH /admin/academics/{kind}/:id` (any of the fields above + `isActive`) | 204 |
| `DELETE /admin/academics/{kind}/:id` | 204 |
| `PUT /admin/academics/curriculum` `{ departmentId, level, moduleIds }` | 204, replaces that major's modules at that level |

Errors: 422 `VALIDATION_ERROR` and 409 `ALREADY_EXISTS` carry `{ fields }`; 404 `NOT_FOUND`; 409 `IN_USE` says what uses it.

Any signed-in user: `GET /catalog` → `{ levels, faculties: [name], majors: [{ name, faculty }], modulesByLevel: { L1: [name] }, curriculum: { [major]: { [level]: [module] } }, locations: [name] }`, active entries only.

## Rules the server enforces

- Codes are upper-case `A-Z0-9_-`, 2–20 characters. Names are 2–120 (majors 2–200). Names are unique ignoring case (majors: per faculty).
- A module has at least one level. Removing a level removes the module from every curriculum at that level (foreign key). The curriculum only accepts modules taught at that level.
- **Delete only what is unused**: a faculty with majors or rooms, a major with students, a module used by sessions / study rooms / resources / a student's strong or favourite modules, a room used by sessions → 409 `IN_USE`. Deactivate (`isActive: false`) instead: inactive entries disappear from `/catalog` but stay on existing sessions and profiles. Deleting a major or module with no use also deletes its curriculum rows.
- Profile and session endpoints already validate names against these tables (`is_active`), so a hidden entry can't be picked by a crafted request.

## Dev stand-in

Without `VITE_API_URL`, dev builds keep the same data in localStorage (`tanawar.demoAcademics`, `services/demoAcademics.js`), seeded from `src/data`. A production build without the API shows the static lists in `src/data` to students.
