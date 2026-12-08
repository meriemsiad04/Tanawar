/**
 * The permission catalog: the single source of truth for what an operator can be allowed to do.
 * Every key guards real endpoints (see requirePermission in auth/middleware.js); the frontend reads this
 * catalog from GET /admin/operators/permissions instead of keeping its own copy.
 *
 * Operator management and the change log of operators are NOT assignable: only the super admin manages operators.
 */
export const PERMISSION_GROUPS = [
  {
    key: "dashboard", label: "Dashboard & analytics",
    permissions: [
      { key: "dashboard.view", label: "View the overview", description: "Admin home: key numbers, tasks and recent activity (GET /admin/overview, /counts)." },
      { key: "analytics.view", label: "View analytics", description: "The Analytics page (students, registrations, sessions, attendance, resources, engagement, feedback) and the Study With Me charts." },
      { key: "analytics.export", label: "Export analytics to CSV", description: "Download the Analytics data as CSV files.", requires: ["analytics.view"] },
      { key: "notifications.view", label: "Receive admin notifications", description: "The notification bell of the admin area." },
    ],
  },
  {
    key: "students", label: "Students & registrations",
    permissions: [
      { key: "registrations.review", label: "Verify registrations", description: "Open submitted documents, approve or reject registrations.", requires: ["students.view"] },
      { key: "students.view", label: "View students", description: "The student directory and profiles." },
      { key: "students.manage", label: "Manage student accounts", description: "Add, suspend, ban, reinstate and delete students.", requires: ["students.view"] },
    ],
  },
  {
    key: "sessions", label: "Sessions & resources",
    permissions: [
      { key: "sessions.view", label: "View sessions", description: "The session directory and details." },
      { key: "sessions.moderate", label: "Approve and moderate sessions", description: "Approve, reject, create, edit, cancel sessions and remove participants.", requires: ["sessions.view"] },
      { key: "resources.download", label: "Open session resources", description: "Download session files to moderate them." },
    ],
  },
  {
    key: "communication", label: "Announcements & feedback",
    permissions: [
      { key: "announcements.view", label: "View announcements", description: "The announcements list, drafts included." },
      { key: "announcements.manage", label: "Manage announcements", description: "Create, edit, publish, unpublish and delete announcements.", requires: ["announcements.view"] },
      { key: "feedback.view", label: "View feedback", description: "Read the feedback, suggestions and bug reports students send." },
      { key: "feedback.respond", label: "Respond to feedback", description: "Reply to students and update the status of a submission.", requires: ["feedback.view"] },
    ],
  },
  {
    key: "study", label: "Study With Me & reports",
    permissions: [
      { key: "study.view", label: "View study rooms", description: "Rooms, participants and activity." },
      { key: "study.moderate", label: "Moderate study rooms", description: "Close and reopen rooms, warn or remove participants, add notes.", requires: ["study.view"] },
      { key: "reports.handle", label: "Handle reports", description: "Read and resolve or dismiss study room reports.", requires: ["study.view"] },
    ],
  },
  {
    key: "academics", label: "Academic catalog",
    permissions: [{ key: "academics.manage", label: "Manage faculties, majors and modules", description: "The Modules page and the room list." }],
  },
  {
    key: "system", label: "System",
    permissions: [{ key: "changelog.view", label: "Read the change log", description: "The audit log of operator actions." }],
  },
];

export const ALL_PERMISSIONS = PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.key));
const REQUIRES = Object.fromEntries(PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => [p.key, p.requires ?? []])));

export const OPERATOR_ROLES = ["super_admin", "admin", "moderator"];
/** Roles the super admin can give. There is exactly one super admin. */
export const ASSIGNABLE_ROLES = ["admin", "moderator"];

/** What a role starts with in the invite form; the super admin can adjust it per person. */
export const ROLE_PRESETS = {
  admin: [...ALL_PERMISSIONS],
  moderator: [
    "dashboard.view", "notifications.view", "sessions.view", "sessions.moderate", "resources.download",
    "study.view", "study.moderate", "reports.handle",
  ],
};

/** Unknown keys are an error (null); a permission's prerequisites are added. Result is sorted and unique. */
export function normalizePermissions(list) {
  if (!Array.isArray(list) || list.some((k) => typeof k !== "string")) return null;
  if (list.some((k) => !ALL_PERMISSIONS.includes(k))) return null;
  const set = new Set(list);
  for (const key of list) for (const need of REQUIRES[key]) set.add(need);
  return ALL_PERMISSIONS.filter((k) => set.has(k));
}

export const roleLabel = { super_admin: "Super admin", admin: "Administrator", moderator: "Moderator" };
