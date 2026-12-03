import { classroomPath, isPublished, listSessions } from "./sessionsService.js";
import { getFriends, getModules, getSuggestedStudents, studentPath } from "./studentsService.js";
import { listAdminSessions } from "./adminSessionsService.js";
import { listStudents } from "./adminStudentsService.js";

// The admin lists are paged by the API: the global search looks at the first 100 of each.
const ADMIN_PAGE = { page: 1, pageSize: 100 };

// Where the data comes from. Passed as a parameter so the function can be checked without the API.
const DEFAULT_LOADERS = {
  sessions: listSessions,
  modules: getModules,
  friends: getFriends,
  suggestions: getSuggestedStudents,
  adminSessions: () => listAdminSessions(ADMIN_PAGE),
  adminStudents: () => listStudents(ADMIN_PAGE),
};

const join = (...parts) => parts.filter(Boolean).join(" · ");

/** Runs one loader and always returns an array: a failing source must not break the whole search. */
async function attempt(load) {
  try {
    const result = await load();
    return Array.isArray(result) ? result : (result?.items ?? []);
  } catch {
    return [];
  }
}

/** The common shape of every searchable thing. `names` are the texts the search matches against. */
const item = (type, id, title, subtitle, href) => ({ key: `${type}:${id}`, type, title, subtitle, href, names: [title] });

/** Student area: published sessions, the student's modules, friends and suggested students. */
async function collectStudentItems(loaders) {
  const modules = await attempt(loaders.modules);
  const [sessions, friends, suggestions] = await Promise.all([
    attempt(loaders.sessions),
    attempt(loaders.friends),
    attempt(() => loaders.suggestions(modules)),
  ]);

  // A friend can also appear in the suggestions: keep one card per student.
  const students = new Map();
  for (const s of [...friends, ...suggestions]) {
    if (!students.has(s.id)) students.set(s.id, item("student", s.id, s.fullName, join(s.major, s.level), studentPath(s.id)));
  }

  return [
    // Pending, rejected, cancelled and removed sessions are never shown to students.
    ...sessions.filter(isPublished).map((s) => item("session", s.id, s.title, join(s.module, s.host?.name), classroomPath(s.id))),
    ...modules.map((m) => item("module", m.code, m.name, m.code, `/app/sessions?module=${encodeURIComponent(m.code)}`)),
    ...students.values(),
  ];
}

/** Admin area: every session and student, linking to the admin pages' deep links. */
async function collectAdminItems(loaders) {
  const [sessions, students] = await Promise.all([attempt(loaders.adminSessions), attempt(loaders.adminStudents)]);
  return [
    ...sessions.map((s) => item("session", s.id, s.title, join(s.module, s.status), `/admin/sessions?session=${encodeURIComponent(s.id)}`)),
    ...students.map((s) => item("student", s.id, s.fullName, join(s.matricule, s.level), `/admin/users?student=${encodeURIComponent(s.id)}`)),
  ];
}

/**
 * collectSearchItems: everything the global search can find for this role.
 * `role` is "student" or "admin" (anything else gets no results).
 * `loaders` lets a caller replace the data sources (used to check the function without the API).
 */
export async function collectSearchItems(role, loaders = DEFAULT_LOADERS) {
  if (role === "student") return collectStudentItems(loaders);
  if (role === "admin") return collectAdminItems(loaders);
  return [];
}

export default collectSearchItems;
