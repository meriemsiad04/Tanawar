import { DEMO_MODE } from "../config/demo.js";
import { ApiError, apiRequest } from "./apiClient.js";
import { DEMO_ACCOUNT, getSession } from "./authService.js";
import { calculateRelevanceScore } from "../utils/search/calculateRelevanceScore.js";

/**
 * Sessions list, classroom, join/leave, join requests and recommendations.
 *
 * Expected backend contract (Bearer token; adjust here when the API is built):
 *   GET  /sessions            → [{ id, title, description, module, level, startsAt (ISO), durationMin, seats, joined (participants so far),
 *                                  mode: "online" | "onsite", meetingLink, location, visibility: "public" | "private",
 *                                  host: { id, name, rating, verified }, myStatus: "none" | "joined" | "pending" | "host",
 *                                  type: "instant" | "scheduled", status: "pending" | "approved" | "rejected" | "cancelled",
 *                                  removed: boolean, statusReason }]
 *                               (myStatus = the signed-in student's relation to the session.
 *                                Moderation (docs/session-management.md): approved sessions are listed to everyone; pending,
 *                                rejected and removed ones only to their host; cancelled ones to the host and participants.)
 *   GET  /sessions/for-you    → the open sessions (approved, not over) except the student's own, ranked for them:
 *                               list item fields + reasons[] + score (same signals as recommendSessions, plus
 *                               "Shares your modules": the host has a module in common with the student).
 *   POST /sessions            body: the CreateSessionModal session without its resources → the created session (same
 *                               shape as a list item). The resources are then added one by one (below).
 *                               Instant sessions are published at once (status "approved"); scheduled ones are created
 *                               "pending" and only listed to others once an admin approves them.
 *   GET  /sessions/:id        → { id, type: "instant" | "scheduled", title, module, startsAt (ISO), durationMin, seats, joined (participants so far),
 *                                 mode: "online" | "onsite", meetingLink, location, host: { name },
 *                                 resources: [{ id, kind: "file" | "link", name, url }] }
 *                               (only returned to students who joined the session)
 *   POST /sessions/:id/resources (multipart, field "file", or JSON { url, name }) → 201 { id, kind, name, url }
 *                               (the host and any student who joined may attach; 403 otherwise)
 *   GET  /sessions/:id/resources/:resourceId/file → the file. A file resource's url is this path: it needs the token,
 *                               so it is fetched and saved (downloadResource), not used as a plain link.
 *   PATCH  /sessions/:id      body: POST /sessions fields except type and resources → the updated session (list item shape)
 *                               (host only, upcoming or running sessions. startsAt can't change once the session started,
 *                                seats can't drop below `joined`. Editing the title, description, module, level, time or
 *                                place of an approved scheduled session that hasn't started sends it back to "pending".)
 *   DELETE /sessions/:id      → 204 (host only, upcoming or running. No hard delete: the session becomes "cancelled",
 *                               participants are notified and it is no longer listed to the host.)
 *   DELETE /sessions/:id/resources/:resourceId → 204 (host only)
 *   GET    /sessions/:id/participants → [{ id, name, major, level, joinedAt }] (host only, first to join first)
 *   DELETE /sessions/:id/participants/:userId → 204 (host only, upcoming or running sessions; the student loses their seat)
 *                             GET /sessions/:id also answers the host, with the list item fields and myStatus "host".
 *   POST /sessions/:id/join   → 204
 *   POST /sessions/:id/leave  → 204
 *   POST /sessions/:id/join-requests → 204 (private sessions: the host then approves or declines)
 *   DELETE /sessions/:id/join-requests → 204 (the student cancels their pending request)
 *   GET  /sessions/join-requests     → [{ id, sessionId, sessionTitle, student: { id, fullName, major, level, avatarUrl } }]
 *                               (pending requests on sessions the signed-in student hosts)
 *   POST /join-requests/:id/approve  → 204
 *   POST /join-requests/:id/decline  → 204
 * Filtering and ranking happen here (filterSessions, recommendSessions) so the API only has to return the list.
 */
const token = () => getSession()?.token;
const isDemo = () => Boolean(DEMO_MODE) && token() === "demo-token";
const call = (path, opts) => apiRequest(path, { token: token(), ...opts });
const sid = (id) => encodeURIComponent(id);

export const classroomPath = (id) => `/app/classroom/${sid(id)}`;

/**
 * Where a session stands with moderation, for the student views: "published" (approved: open to everyone),
 * "pending" (scheduled, waiting for an admin), "rejected", "cancelled" or "removed" (by a moderator).
 * A session without a status (older API responses) counts as published.
 */
export function publicationOf(s) {
  if (s.removed) return "removed";
  return ["pending", "rejected", "cancelled"].includes(s.status) ? s.status : "published";
}
export const isPublished = (s) => publicationOf(s) === "published";

export async function listSessions() {
  if (isDemo()) return demoSessions();
  return call("/sessions");
}

/**
 * "For you": the open sessions ranked by the server (GET /sessions/for-you), which also knows the hosts' modules
 * ("Shares your modules"). The dev demo has no server, so it ranks here with recommendSessions instead.
 * `modules` are module names and `friends` student ids, used by the demo only.
 */
export async function getForYouSessions({ modules = [], level = "", friends = [] } = {}) {
  if (isDemo()) return recommendSessions(demoSessions(), { modules, level, friends });
  return call("/sessions/for-you");
}

/**
 * Publishes a session from CreateSessionModal, then adds its resources. Returns it as a list item (myStatus "host").
 * The session exists once the first call succeeds, so a resource that fails is not thrown (retrying the form would
 * create the session twice): it is reported in `resourceErrors` (one sentence each) for the page to show.
 */
export async function createSession(session) {
  if (isDemo()) return demoCreate(session);
  const { resources = [], ...fields } = session;
  const created = await call("/sessions", { method: "POST", body: fields });
  const resourceErrors = [];
  for (const r of resources) {
    try {
      await addResource(created.id, r);
    } catch (err) {
      resourceErrors.push(`“${r.name}” wasn’t added: ${err?.message || "upload failed."}`);
    }
  }
  return { ...created, resourceErrors };
}

/** One resource of the create form ({ kind: "file", file } or { kind: "link", name, url }) → the stored resource. */
export function addResource(id, { kind, name, url, file }) {
  const path = `/sessions/${sid(id)}/resources`;
  if (kind === "link") return call(path, { method: "POST", body: { url, name } });
  const body = new FormData();
  body.append("file", file);
  return call(path, { method: "POST", body });
}

/**
 * Keeps the sessions matching every active filter. Empty values mean "All".
 * `query` finds sessions by name: partial, accent-insensitive and typo-tolerant (see calculateRelevanceScore),
 * best match first. It also matches the description, module and host name as plain text (case-insensitive).
 */
export function filterSessions(list, { query = "", module = "", level = "", mode = "", visibility = "", state = "", availableOnly = false } = {}, now = Date.now()) {
  const q = query.trim().toLowerCase();
  const nameScore = new Map(list.map((s) => [s, q ? calculateRelevanceScore(s.title, query) : 0]));
  const matches = list.filter(
    (s) =>
      (!q || nameScore.get(s) > 0 || [s.description, s.module, s.host?.name].some((t) => t?.toLowerCase().includes(q))) &&
      (!module || s.module === module) &&
      (!level || s.level === level) &&
      (!mode || s.mode === mode) &&
      (!visibility || s.visibility === visibility) &&
      (!state || sessionState(s, now) === state) &&
      (!availableOnly || s.seats - s.joined > 0)
  );
  // With a query, the best name matches come first; the others keep their order (the sort is stable).
  return q ? matches.sort((a, b) => nameScore.get(b) - nameScore.get(a)) : matches;
}

/**
 * Where a session is in time: "live" (started, not finished), "scheduled" (starts later) or "ended".
 * Derived from startsAt + durationMin so the list, the filter and the card badge always agree.
 * A session without a duration counts as live for 60 minutes.
 */
export function sessionState({ startsAt, durationMin }, now = Date.now()) {
  const start = new Date(startsAt).getTime();
  if (now < start) return "scheduled";
  return now < start + (durationMin || 60) * 60000 ? "live" : "ended";
}

/** Part of the day a session starts in: "morning" (< 12h), "afternoon" (12–17h) or "evening" (≥ 17h). */
export const dayPart = (iso) => {
  const h = new Date(iso).getHours();
  return h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
};

/**
 * "For you": sessions the student doesn't host, each with the reasons it matches, best matches first.
 * Signals: one of the student's modules (strongest), same level, hosted by a friend, seats left.
 * `modules` are module names, `friends` are student ids.
 */
export function recommendSessions(list, { modules = [], level = "", friends = [] } = {}) {
  const mine = new Set(modules.map((m) => m.toLowerCase()));
  const friendIds = new Set(friends);
  return list
    .filter((s) => s.myStatus !== "host" && isPublished(s))
    .map((s) => {
      const signals = [
        [mine.has(s.module?.toLowerCase()), "Your module", 3],
        [Boolean(level) && s.level === level, `Level ${level}`, 2],
        [Boolean(s.host?.id) && friendIds.has(s.host.id), "From a friend", 2],
        [s.seats - s.joined > 0, "Spots available", 1],
      ].filter(([match]) => match);
      return { ...s, reasons: signals.map(([, label]) => label), score: signals.reduce((n, [, , w]) => n + w, 0) };
    })
    .sort((a, b) => b.score - a.score || new Date(a.startsAt) - new Date(b.startsAt));
}

/** Where the session happens: the platform name for online sessions (from the meeting link), else the room. */
export function sessionPlace({ mode, meetingLink, location }) {
  if (mode !== "online") return location ?? "";
  let host = "";
  try {
    host = new URL(meetingLink).hostname;
  } catch {
    /* no or invalid link */
  }
  if (host.includes("meet.google")) return "Google Meet";
  if (host.includes("discord")) return "Discord";
  if (host.includes("zoom")) return "Zoom";
  if (host.includes("teams")) return "Microsoft Teams";
  return "Online classroom";
}

export async function getClassroom(id) {
  if (isDemo()) {
    const demo = DEMO_CLASSROOMS[id]?.() ?? demoSessionClassroom(id);
    if (!demo) throw new Error("Session not found.");
    return demo;
  }
  return call(`/sessions/${sid(id)}`);
}

/** The host can edit or delete a session while it is upcoming or running (not once ended, rejected, cancelled or removed). */
export const canManage = (s, now = Date.now()) =>
  s.myStatus === "host" && ["published", "pending"].includes(publicationOf(s)) && sessionState(s, now) !== "ended";

// What an admin reviewed: changing any of these needs a new approval.
const REVIEWED_FIELDS = ["title", "description", "module", "level", "startsAt", "mode", "meetingLink", "location"];
const sameValue = (key, a, b) => (key === "startsAt" ? new Date(a).getTime() === new Date(b).getTime() : (a ?? "") === (b ?? ""));

/** True when saving `changes` sends an approved, not yet started, scheduled session back to the approval queue. */
export const needsReview = (session, changes) =>
  session.type === "scheduled" &&
  session.status === "approved" &&
  sessionState(session) === "scheduled" &&
  REVIEWED_FIELDS.some((key) => !sameValue(key, session[key], changes[key]));

/** Host edit. `changes` has the CreateSessionModal shape. Returns the updated session. */
export async function updateSession(session, changes) {
  if (isDemo()) return demoUpdate(session, changes);
  const body = { ...changes, type: undefined, resources: undefined };
  return { ...session, ...(await call(`/sessions/${sid(session.id)}`, { method: "PATCH", body })) };
}

/** Host delete. */
export async function deleteSession(id) {
  if (isDemo()) return demoDelete(id);
  await call(`/sessions/${sid(id)}`, { method: "DELETE" });
}

/** Host removes a resource from their session. */
export async function deleteResource(id, resourceId) {
  if (isDemo()) return;
  await call(`/sessions/${sid(id)}/resources/${sid(resourceId)}`, { method: "DELETE" });
}

/** Host: the students in their session. */
export async function listParticipants(id) {
  if (isDemo()) return [];
  return call(`/sessions/${sid(id)}/participants`);
}

/** Host removes a student from their session. */
export async function removeParticipant(id, userId) {
  if (isDemo()) return;
  await call(`/sessions/${sid(id)}/participants/${sid(userId)}`, { method: "DELETE" });
}

export const MAX_UPLOAD_MB = 10;

/** Attach a file to a session the student joined. Returns the new resource. */
export async function uploadResource(id, file) {
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) throw new Error(`“${file.name}” is larger than ${MAX_UPLOAD_MB} MB.`);
  if (isDemo()) return { id: `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind: "file", name: file.name, url: URL.createObjectURL(file) };
  return addResource(id, { kind: "file", file });
}

/** True for a stored file, which only downloadResource can open (links and demo files are ordinary URLs). */
export const isProtectedFile = (r) => r.kind === "file" && Boolean(r.url?.startsWith("/"));

/** Fetches a stored file with the session token and saves it under its name. */
export async function downloadResource(r) {
  const blob = await call(r.url, { responseType: "blob" });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = r.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

export async function joinSession(id) {
  if (isDemo()) return demoPatch(id, (s) => ({ myStatus: "joined", joined: s.joined + 1 }));
  await call(`/sessions/${sid(id)}/join`, { method: "POST" });
}

export async function leaveSession(id) {
  if (isDemo()) return demoPatch(id, (s) => ({ myStatus: "none", joined: Math.max(0, s.joined - 1) }));
  await call(`/sessions/${sid(id)}/leave`, { method: "POST" });
}

export async function requestToJoin(id) {
  if (isDemo()) return demoPatch(id, () => ({ myStatus: "pending" }));
  await call(`/sessions/${sid(id)}/join-requests`, { method: "POST" });
}

export async function cancelJoinRequest(id) {
  if (isDemo()) return demoPatch(id, () => ({ myStatus: "none" }));
  await call(`/sessions/${sid(id)}/join-requests`, { method: "DELETE" });
}

export async function listJoinRequests() {
  if (isDemo()) return demoJoinRequests();
  return call("/sessions/join-requests");
}

/** Host decision on a join request: "approve" | "decline". */
export async function answerJoinRequest(request, decision) {
  if (isDemo()) return demoAnswer(request, decision);
  await call(`/join-requests/${sid(request.id)}/${decision}`, { method: "POST" });
}

/* Dev demo account only: sample sessions matching the dashboard placeholders. Dead code in production builds. */
const inHours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();
const DEMO_CLASSROOMS = DEMO_MODE
  ? {
      1: () => ({
        id: 1, type: "scheduled", title: "Ordonnancement des processus : exercices type examen", module: "Systèmes d’exploitation · L3",
        startsAt: inHours(20), durationMin: 90, seats: 15, joined: 7, mode: "onsite", location: "Bloc 2, Salle 7", host: { name: "Lina Ouali" },
        resources: [
          { id: "r1", kind: "link", name: "Cours : ordonnancement (Moodle)", url: "https://example.com/os-scheduling" },
          { id: "r2", kind: "file", name: "Série d’exercices.pdf", url: "https://example.com/serie.pdf" },
        ],
      }),
      2: () => ({
        id: 2, type: "scheduled", title: "Diagrammes UML : cas d’utilisation et séquence", module: "Génie logiciel · L3",
        startsAt: inHours(0.02), durationMin: 60, seats: 10, joined: 8, mode: "online", meetingLink: "https://meet.google.com/", host: { name: "Rania Saadi" }, resources: [],
      }),
      "live-sql": () => ({
        id: "live-sql", type: "instant", title: "Jointures SQL et normalisation", module: "Bases de données",
        startsAt: inHours(0), durationMin: 60, seats: 15, joined: 12, mode: "online", meetingLink: "https://meet.jit.si/tanawar-live-sql", host: { name: "Yacine Haddad" }, resources: [],
      }),
    }
  : {};

/* Dev demo account only: the Sessions pages list (one card per button state). Dead code in production builds. */
const at = (days, h, m = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};
const AMINE = { id: "s5", name: "Amine Khelifi", rating: 4.9, verified: true, className: "bg-primary" };
const DEMO_SESSIONS = DEMO_MODE
  ? [
      // Started 20 min ago: the "Happening now" session from the dashboard (its classroom demo is "live-sql").
      { id: "live-sql", title: "Jointures SQL et normalisation", description: "Live: jointures, formes normales et exercices corrigés.", module: "Databases", level: "L3", startsAt: new Date(Date.now() - 20 * 60000).toISOString(), durationMin: 60, seats: 15, joined: 12, mode: "online", meetingLink: "https://meet.jit.si/tanawar-live-sql", visibility: "public", host: { name: "Yacine Haddad", rating: 4.8, verified: true, className: "bg-ink-2" }, myStatus: "joined" },
      { id: "dp-bootcamp", title: "Dynamic Programming Bootcamp", description: "From memoization to tabulation: solve 6 classic exam problems together.", module: "Algorithms", level: "L2", startsAt: at(0, 18), durationMin: 90, seats: 20, joined: 14, mode: "online", meetingLink: "https://meet.google.com/", visibility: "public", host: AMINE, myStatus: "none" },
      { id: "sql-joins", title: "SQL Joins & Normalization", description: "Hands-on practice before the TD exam.", module: "Databases", level: "L3", startsAt: at(1, 14), durationMin: 60, seats: 12, joined: 12, mode: "onsite", location: "Library, Room B12", visibility: "public", host: AMINE, myStatus: "none" },
      { id: "react-hooks", title: "React Hooks Deep Dive", description: "useEffect, useMemo and custom hooks with a mini-project.", module: "Web Development", level: "L3", startsAt: at(2, 16, 30), durationMin: 120, seats: 15, joined: 6, mode: "online", meetingLink: "https://discord.gg/", visibility: "private", host: { id: "s1", name: "Sara Mebarki", rating: 4.8, verified: true, className: "bg-accent" }, myStatus: "none" },
      { id: "eigenvalues", title: "Eigenvalues Made Simple", description: "Geometric intuition + exam-style exercises.", module: "Linear Algebra", level: "L1", startsAt: at(3, 10), durationMin: 75, seats: 25, joined: 9, mode: "onsite", location: "Amphi C, Faculty of Sciences", visibility: "public", host: { id: "s6", name: "Lina Hamidi", rating: 4.7, verified: true, className: "bg-warn" }, myStatus: "joined" },
      { id: "fourier", title: "Fourier Transform Workshop", description: "MATLAB demos and solved series.", module: "Signal Processing", level: "M1", startsAt: at(4, 13), durationMin: 90, seats: 10, joined: 4, mode: "onsite", location: "FT Lab 3", visibility: "private", host: { id: "s3", name: "Karim Ouali", rating: 4.6, verified: true, className: "bg-ink-2" }, myStatus: "pending" },
      { id: "os-scheduling", title: "Process Scheduling Q&A", description: "Bring your questions on FCFS, SJF, Round-Robin.", module: "Operating Systems", level: "L3", startsAt: at(5, 17), durationMin: 45, seats: 30, joined: 11, mode: "online", meetingLink: "https://meet.google.com/", visibility: "public", host: AMINE, myStatus: "none" },
      { id: "graphs", title: "Graph Algorithms Study Group", description: "BFS, DFS and Dijkstra with paper-and-pen practice.", module: "Algorithms", level: "L2", startsAt: at(6, 15), durationMin: 60, seats: 8, joined: 3, mode: "onsite", location: "Library, Room A04", visibility: "public", host: { id: "s2", name: "Nour Saidi", rating: 4.4, verified: true, className: "bg-accent" }, myStatus: "none" },
      { id: "recursion", title: "Recursion for Beginners", description: "Base cases, the call stack and classic recursive exercises.", module: "Algorithms", level: "L1", startsAt: at(0, 18), durationMin: 90, seats: 10, joined: 5, mode: "online", meetingLink: "https://meet.google.com/", visibility: "private", host: { id: "me", name: "You", rating: 4.8, verified: true, className: "bg-primary" }, myStatus: "host" },
    ]
  : [];
const DEMO_REQUESTS = DEMO_MODE
  ? [
      { id: "jr1", sessionId: "recursion", sessionTitle: "Recursion for Beginners", student: { id: "s2", fullName: "Nour Saidi", major: "Computer Science", level: "L2" } },
      { id: "jr2", sessionId: "recursion", sessionTitle: "Recursion for Beginners", student: { id: "s1", fullName: "Sara Mebarki", major: "Computer Science", level: "L3" } },
    ]
  : [];

// The demo has no backend: what the student does (join, leave, request, create, answer requests) is kept in localStorage.
const DEMO_KEY = "tanawar.demoSessions";
const readDemo = () => {
  // moderation: session id → { status, statusReason, removed, reviewedAt, reviewedBy } (set from /admin/sessions);
  // log / notes: admin actions and internal notes, read by the admin session views only.
  // edits: session id → fields the host changed; deleted: ids of sessions their host deleted.
  const empty = { status: {}, created: [], answered: [], moderation: {}, log: [], notes: [], edits: {}, deleted: [] };
  try {
    return { ...empty, ...JSON.parse(localStorage.getItem(DEMO_KEY) ?? "{}") };
  } catch {
    return empty;
  }
};
const writeDemo = (store) => localStorage.setItem(DEMO_KEY, JSON.stringify(store));

// Every demo session with its moderation state; the sample sessions were published before the demo began.
const demoAll = (store = readDemo()) =>
  [...store.created, ...DEMO_SESSIONS].map((s) => ({ type: "scheduled", status: "approved", removed: false, statusReason: null, ...s, ...store.edits[s.id], ...store.moderation[s.id] }));

// What the server would list to the demo student: published sessions, plus their own pending / rejected / removed
// ones and cancelled ones they hosted or joined. Sessions the demo user hosts show their own name.
const demoSessions = () => {
  const store = readDemo();
  const me = getSession()?.user?.fullName;
  return demoAll(store)
    .filter((s) => !store.deleted.includes(s.id))
    .map((s) => {
      const live = { ...s, ...store.status[s.id] };
      return live.myStatus === "host" && me ? { ...live, host: { ...live.host, name: me } } : live;
    })
    .filter((s) => {
      const p = publicationOf(s);
      return p === "published" || s.myStatus === "host" || (p === "cancelled" && ["joined", "pending"].includes(s.myStatus));
    });
};

function demoPatch(id, patch) {
  const s = demoSessions().find((d) => d.id === id);
  if (!s) return;
  const store = readDemo();
  store.status[id] = { ...store.status[id], ...patch(s) };
  writeDemo(store);
}

function demoCreate(session) {
  const item = {
    id: `mine-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type: session.type,
    // Like the server: instant sessions go live at once, scheduled ones wait for an admin.
    status: session.type === "instant" ? "approved" : "pending",
    removed: false,
    statusReason: null,
    createdAt: new Date().toISOString(),
    title: session.title,
    description: session.description,
    module: session.module,
    level: session.level,
    startsAt: session.startsAt,
    durationMin: session.duration,
    seats: session.seats,
    joined: 0,
    mode: session.mode,
    meetingLink: session.meetingLink,
    location: session.location,
    visibility: session.visibility,
    host: { id: "me", name: getSession()?.user?.fullName ?? "You", rating: null, verified: true },
    myStatus: "host",
  };
  const store = readDemo();
  store.created = [item, ...store.created];
  writeDemo(store);
  return item;
}

const demoLogEntry = (sessionId, action) => ({
  id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  sessionId,
  action,
  reason: null,
  by: getSession()?.user?.fullName ?? "Host",
  at: new Date().toISOString(),
});

function demoUpdate(session, changes) {
  const { duration, ...patch } = changes;
  delete patch.type;
  delete patch.resources;
  patch.durationMin = duration ?? session.durationMin;
  const resubmit = needsReview(session, patch);
  const review = resubmit ? { status: "pending", statusReason: null, reviewedAt: null, reviewedBy: null } : {};
  const store = readDemo();
  store.edits[session.id] = { ...store.edits[session.id], ...patch };
  if (resubmit) {
    store.moderation[session.id] = { ...store.moderation[session.id], ...review };
    store.log = [...store.log, demoLogEntry(session.id, "submitted")];
  }
  writeDemo(store);
  return { ...session, ...patch, ...review };
}

function demoDelete(id) {
  const store = readDemo();
  store.deleted = [...store.deleted, id];
  store.moderation[id] = { ...store.moderation[id], status: "cancelled" };
  store.log = [...store.log, demoLogEntry(id, "cancelled_by_host")];
  writeDemo(store);
}

const demoJoinRequests = () => {
  const { answered, deleted } = readDemo();
  return DEMO_REQUESTS.filter((r) => !answered.includes(r.id) && !deleted.includes(r.sessionId));
};

function demoAnswer(request, decision) {
  const store = readDemo();
  store.answered = [...store.answered, request.id];
  writeDemo(store);
  if (decision === "approve") demoPatch(request.sessionId, (s) => ({ joined: Math.min(s.seats, s.joined + 1) }));
}

// "Enter classroom" from the Sessions pages opens the matching demo session (published ones only, like the server).
const demoSessionClassroom = (id) => {
  const s = demoSessions().find((d) => d.id === id);
  return s && isPublished(s) ? { ...s, host: { name: s.host.name }, resources: [] } : null;
};

/**
 * Dev stand-in for the admin session endpoints (/admin/sessions…): the same sessions the demo student sees, read and
 * moderated in this browser's localStorage, so an admin action shows up on the student side after a reload.
 * It holds only what the demo really has: participant counts but no participant list, no resources and no reports,
 * which the admin views show as "Not available yet". adminSessionsService checks the transition rules before `act`.
 * Null in production builds unless VITE_DEMO_MODE is set.
 */
export const DEMO_SESSION_ADMIN = DEMO_MODE
  ? {
      list() {
        const store = readDemo();
        return demoAll(store).map((s) => {
          const live = { ...s, ...store.status[s.id] };
          const mine = live.myStatus === "host";
          const host = mine ? { id: "demo-student", name: DEMO_ACCOUNT?.user.fullName ?? live.host.name, matricule: DEMO_ACCOUNT?.user.matricule } : live.host;
          return { ...live, host, participantCount: live.joined ?? 0 };
        });
      },
      /** Pending join requests on one session (the host answers them; admins only see them). */
      joinRequests: (id) => demoJoinRequests().filter((r) => r.sessionId === id),
      history: (id) => readDemo().log.filter((e) => e.sessionId === id),
      /** Change log (adminSystemService): every admin action on any session, with the session it targeted. */
      auditLog() {
        const store = readDemo();
        const titles = new Map(demoAll(store).map((s) => [s.id, s.title]));
        return store.log.map((e) => ({ ...e, target: { type: "session", id: e.sessionId, label: titles.get(e.sessionId) ?? "Deleted session" } }));
      },
      notes: (id) => readDemo().notes.filter((n) => n.sessionId === id),
      /** Applies an admin action already validated by adminSessionsService. `patch`: the new moderation fields. */
      act(id, action, patch, { reason, by }) {
        const store = readDemo();
        if (!demoAll(store).some((s) => s.id === id)) throw new ApiError("Session not found.", { status: 404, code: "NOT_FOUND" });
        const at = new Date().toISOString();
        store.moderation[id] = { ...store.moderation[id], ...patch, reviewedAt: at, reviewedBy: by };
        store.log = [...store.log, { id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, sessionId: id, action, reason: reason || null, by, at }];
        writeDemo(store);
      },
      addNote(id, text, by) {
        const store = readDemo();
        const at = new Date().toISOString();
        store.notes = [...store.notes, { id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, sessionId: id, text, by, at }];
        store.log = [...store.log, { id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, sessionId: id, action: "note_added", reason: null, by, at }];
        writeDemo(store);
      },
    }
  : null;
