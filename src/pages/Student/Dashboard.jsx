import { useState } from "react";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import UpcomingRow from "../../Components/sharedC/UpcomingRow.jsx";
import JoinRequestCard from "../../Components/sharedC/JoinRequestCard.jsx";
import RecommendedSessionCard from "../../Components/sharedC/RecommendedSessionCard.jsx";
import SessionStatusBadge from "../../Components/sharedC/SessionStatusBadge.jsx";
import CreateSessionModal from "../../Components/sharedC/CreateSessionModal.jsx";
import LeaveSessionDialog from "../../Components/sharedC/LeaveSessionDialog.jsx";
import OwnerActions from "../../Components/sharedC/OwnerActions.jsx";
import OwnerSessionDialogs from "../../Components/sharedC/OwnerSessionDialogs.jsx";
import ModuleCard from "../../Components/sharedC/ModuleCard.jsx";
import SuggestedStudentCard from "../../Components/sharedC/SuggestedStudentCard.jsx";
import StudyWithMePanel from "../../Components/sharedC/StudyWithMePanel.jsx";
<<<<<<< HEAD
import AnnouncementsFeed from "../../Components/sharedC/AnnouncementsFeed.jsx";
=======
import AnnouncementsBoard from "../../Components/sharedC/AnnouncementsBoard.jsx";
>>>>>>> d4dd051 (language switcher fixes)
import {
  answerJoinRequest,
  canManage,
  classroomPath,
  createSession,
  listJoinRequests,
  listSessions,
  publicationOf,
  recommendSessions,
  sessionPlace,
  sessionState,
} from "../../services/sessionsService.js";
import { useAsync } from "../../hooks/useAsync.js";
import { useLiveQuery } from "../../hooks/useLiveQuery.js";
import { useSessionActions } from "../../hooks/useSessionActions.js";
import { friendRequestError, getModules, getSuggestedStudents, sendFriendRequest } from "../../services/studentsService.js";

function greeting(date = new Date()) {
  const h = date.getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function Panel({ title, action, className = "", children }) {
  return (
    <section className={`rounded-[20px] border border-line bg-surface p-[22px] ${className}`}>
      <div className="flex items-center justify-between pb-2">
        <h2 className="text-lg font-extrabold leading-6 text-fg">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const Eyebrow = ({ children }) => (
  <p className="text-xs font-extrabold uppercase leading-4 tracking-[0.14em] text-fg-3">{children}</p>
);

const ViewAll = () => (
  <a href="/app/sessions" className="text-sm font-bold leading-5 text-accent-ink hover:underline">
    View all ›
  </a>
);

const SeeAll = ({ href }) => (
  <a href={href} className="text-sm font-bold leading-5 text-primary-text hover:underline">
    See all
  </a>
);

const SectionHead = ({ title, href }) => (
  <div className="flex items-center justify-between">
    <h2 className="text-lg font-extrabold leading-6 text-fg">{title}</h2>
    <SeeAll href={href} />
  </div>
);

const Note = ({ children }) => <p className="rounded-[18px] border border-line bg-surface p-5 text-[13px] leading-[19px] text-fg-2">{children}</p>;

const MODULES_SHOWN = 4;
const STUDENTS_SHOWN = 4;

async function loadDashboardPeople() {
  const modules = await getModules().catch(() => null);
  const students = await getSuggestedStudents(modules ?? []);
  return { modules, students };
}

/** "Your modules" + "Suggested students" (ranked by shared modules, then major/level/rating). */
function ModulesAndStudents() {
  // Modules load first; suggestions are ranked against them, but still load if modules fail.
  const { status, data } = useAsync(loadDashboardPeople);
  const modules = { status, data: data?.modules ?? [] };
  const students = { status, data: data?.students ?? [] };
  const [friend, setFriend] = useState({}); // id → "sending" | "sent"
  const [friendError, setFriendError] = useState("");

  const addFriend = async ({ id }) => {
    setFriendError("");
    setFriend((f) => ({ ...f, [id]: "sending" }));
    try {
      await sendFriendRequest(id);
      setFriend((f) => ({ ...f, [id]: "sent" }));
    } catch (err) {
      setFriend((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== id)));
      setFriendError(friendRequestError(err));
    }
  };

  return (
    <>
      <section className="flex flex-col gap-3.5">
        <SectionHead title="Your modules" href="/app/modules" />
        {status === "loading" ? (
          <Note>Loading your modules…</Note>
        ) : status === "error" || !data.modules ? (
          <Note>Your modules aren’t available right now.</Note>
        ) : modules.data.length ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 2xl:grid-cols-4">
            {modules.data.slice(0, MODULES_SHOWN).map((m) => (
              <ModuleCard key={m.code} module={m} />
            ))}
          </div>
        ) : (
          <Note>You have no modules yet. Add your strong modules in your profile.</Note>
        )}
      </section>

      <section className="flex flex-col gap-3.5">
        <SectionHead title="Suggested students" href="/app/students" />
        {friendError && (
          <p role="alert" className="text-[13px] font-bold text-live">
            {friendError}
          </p>
        )}
        {students.status === "ready" && students.data.length ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {students.data.slice(0, STUDENTS_SHOWN).map((s) => (
              <SuggestedStudentCard key={s.id} student={s} status={friend[s.id]} onAdd={addFriend} />
            ))}
          </div>
        ) : (
          <Note>
            {students.status === "error"
              ? "Suggestions aren’t available right now."
              : students.status === "loading"
                ? "Finding students for you…"
                : "No suggestions yet. Check back once more students join your modules."}
          </Note>
        )}
      </section>
    </>
  );
}

const MY_SESSIONS_SHOWN = 4;
const UPCOMING_SHOWN = 5;
const RECOMMENDED_SHOWN = 3;
const REFRESH_MS = 60_000;

const hhmm = (d) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const isToday = (iso) => new Date(iso).toDateString() === new Date().toDateString();
const whenLabel = (iso) => {
  const d = new Date(iso);
  return `${isToday(iso) ? "Today" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} · ${hhmm(d)}`;
};
const endOf = (s) => new Date(new Date(s.startsAt).getTime() + (s.durationMin || 60) * 60000);
const placeOf = (s) => (s.mode === "online" ? "Online" : s.location);
const initialsOf = (n = "") => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
const enterClassroom = ({ id }) => window.location.assign(classroomPath(id));

// Join requests and modules are extras: the page still works if one of them can't be loaded.
async function loadDashboardSessions() {
  const [sessions, requests, modules] = await Promise.all([
    listSessions(),
    listJoinRequests().catch(() => null),
    getModules().catch(() => []),
  ]);
  return { sessions, requests, modules };
}

/** Where a hosted session stands, for its badge. */
function hostedBadge(s) {
  const publication = publicationOf(s);
  if (publication === "pending") return ["warn", "Awaiting approval"];
  if (publication === "rejected") return ["neutral", "Not approved"];
  if (publication !== "published") return ["neutral", "Cancelled"];
  const state = sessionState(s);
  if (state === "live") return ["live", "Live now"];
  return state === "scheduled" ? ["clay", "Scheduled"] : ["neutral", "Ended"];
}

/**
 * Right column, under "Create session": the sessions this user hosts.
 * Order: running now, then upcoming (soonest first), then ended ones (latest first).
 */
function MySessionsPanel({ sessions, onEdit, onDelete }) {
  const rank = (s) => ({ live: 0, scheduled: 1, ended: 2 })[sessionState(s)];
  const sorted = [...sessions].sort(
    (a, b) => rank(a) - rank(b) || (rank(a) === 2 ? new Date(b.startsAt) - new Date(a.startsAt) : new Date(a.startsAt) - new Date(b.startsAt))
  );

  return (
    <Panel title="Your sessions" action={sessions.length > MY_SESSIONS_SHOWN ? <ViewAll /> : null} className="flex flex-col gap-1">
      {sorted.length ? (
        <ul className="flex flex-col">
          {sorted.slice(0, MY_SESSIONS_SHOWN).map((s) => {
            const [tone, label] = hostedBadge(s);
            const published = publicationOf(s) === "published";
            const live = published && sessionState(s) === "live";
            const online = s.mode === "online";
            return (
              <li key={s.id} className="flex flex-col gap-2 border-b border-line py-3 last:border-b-0 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <SessionStatusBadge tone={tone}>{label}</SessionStatusBadge>
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-fg-3">
                    <Icon name={s.visibility === "private" ? "lock" : "globe"} size="sm" className="!size-3.5" />
                    {s.visibility === "private" ? "Private" : "Public"}
                  </span>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="line-clamp-2 text-sm font-bold leading-5 text-fg">{s.title}</p>
                  <p className="text-[13px] leading-[19px] text-fg-2">
                    {whenLabel(s.startsAt)} · {placeOf(s)}
                  </p>
                  {live && (
                    <p className="text-[13px] leading-[19px] text-fg-2">
                      {s.joined} / {s.seats} joined
                    </p>
                  )}
                  {s.statusReason && publicationOf(s) === "rejected" && (
                    <p className="text-[13px] leading-[19px] text-fg-2">Reason: {s.statusReason}</p>
                  )}
                </div>
                {live && (
                  <Button size="s" onClick={() => enterClassroom(s)}>
                    Enter classroom
                  </Button>
                )}
                {canManage(s) && <OwnerActions session={s} onEdit={onEdit} onDelete={onDelete} />}
                {!live && published && online && s.meetingLink && sessionState(s) === "scheduled" && (
                  <a href={s.meetingLink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[13px] font-bold text-primary-text hover:underline">
                    Meeting link <Icon name="external" size="sm" className="!size-3.5" />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-[13px] leading-[19px] text-fg-2">Sessions you create will appear here, so you can get back to them quickly.</p>
      )}
    </Panel>
  );
}

/** The dark card: a published session running right now (the student's own or joined ones first). */
function HappeningNow({ session: s, busy, onJoin }) {
  const mine = s && (s.myStatus === "host" || s.myStatus === "joined");
  const left = s ? Math.max(0, s.seats - s.joined) : 0;
  return (
    <section className="flex flex-col gap-3.5 rounded-[22px] bg-ink p-6 short:gap-3 short:p-5">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-2 text-xs font-extrabold uppercase leading-4 tracking-[0.14em] text-on-dark-2">
          <Icon name="clock" size="sm" className="size-4" /> Happening now
        </p>
        {s && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-highlight/[.18] px-2.5 py-[5px] text-xs font-bold leading-4 text-highlight">
            <Icon name={s.mode === "online" ? "video" : "pin"} size="sm" className="size-3.5" /> {s.mode === "online" ? "Online" : "On-site"}
          </span>
        )}
      </div>
      {s ? (
        <>
          <p className="text-[clamp(34px,2.92vw,42px)] font-extrabold leading-[1.1] tracking-[-0.01em] text-white">
            {hhmm(new Date(s.startsAt))} – {hhmm(endOf(s))}
          </p>
          <div className="flex flex-col gap-0.5">
            <p className="text-[17px] font-bold leading-6 text-white">{s.title}</p>
            <p className="text-[13px] leading-[19px] text-on-dark-2">
              {s.myStatus === "host" ? "Hosted by you" : `with ${s.host.name}`} · {s.module}
              {s.mode === "onsite" ? ` · ${s.location}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3.5">
            {mine ? (
              <Button variant="amber" size="m" onClick={() => enterClassroom(s)}>
                Enter classroom <span aria-hidden="true">→</span>
              </Button>
            ) : s.myStatus === "pending" ? (
              <Button variant="amber" size="m" disabled>
                Request pending
              </Button>
            ) : (
              <Button variant="amber" size="m" disabled={busy || left === 0} onClick={() => onJoin(s)}>
                {left === 0 ? "Full" : s.visibility === "private" ? "Request to join" : "Join session"}
              </Button>
            )}
            <span className="text-[13px] leading-[19px] text-on-dark-2">
              {left} seat{left === 1 ? "" : "s"} left
            </span>
          </div>
        </>
      ) : (
        <p className="text-[15px] leading-[23px] text-on-dark-2">No session is running right now.</p>
      )}
    </section>
  );
}

/** One row of "Your upcoming sessions": a session the student hosts, joined or asked to join. */
function upcomingRow(s, { enter, leave, cancelRequest, edit }) {
  const live = publicationOf(s) === "published" && sessionState(s) === "live";
  const [status, statusTone] =
    publicationOf(s) === "pending"
      ? ["Pending approval", "warn"]
      : s.myStatus === "pending"
        ? ["Request pending", "warn"]
        : live
          ? ["Live now", "live"]
          : [s.myStatus === "host" ? "Hosting" : "Joined", "joined"];
  const [actionLabel, onAction] =
    s.myStatus === "pending"
      ? ["Cancel request", () => cancelRequest(s)]
      : live
        ? ["Enter classroom", () => enter(s)]
        : s.myStatus === "host"
          ? ["Manage", () => edit(s)]
          : ["Leave", () => leave(s)];
  return {
    day: isToday(s.startsAt) ? "TODAY" : new Date(s.startsAt).toLocaleDateString("en-GB", { weekday: "short" }).toUpperCase(),
    time: hhmm(new Date(s.startsAt)),
    today: isToday(s.startsAt),
    title: s.title,
    meta: `${s.module} · ${placeOf(s)}`,
    status,
    statusTone,
    actionLabel,
    actionVariant: live && s.myStatus !== "pending" ? "primary" : "outline",
    onAction,
  };
}

/** A recommended session in the shape RecommendedSessionCard expects. */
function recommendationCard(s) {
  const full = s.seats - s.joined <= 0;
  const live = sessionState(s) === "live";
  return {
    id: s.id,
    module: `${s.module} · ${s.level}`,
    status: full ? "Full" : live ? "Live now" : "Scheduled",
    statusTone: full ? "neutral" : live ? "live" : "clay",
    reason: s.reasons[0] ?? "Open to join",
    title: s.title,
    host: { initials: initialsOf(s.host.name), name: s.host.name, rating: s.host.rating, className: "bg-primary" },
    when: `${whenLabel(s.startsAt)} · ${s.durationMin} min`,
    where: sessionPlace(s),
    whereIcon: s.mode === "online" ? "video" : "pin",
    booked: s.joined,
    capacity: s.seats,
    access: s.visibility === "private" ? "Private" : "Public",
  };
}

export default function Dashboard({ user = { name: "Meriem" } }) {
  // Sessions, join requests and modules, kept fresh while the page is open.
  const { status, data, refresh } = useLiveQuery(loadDashboardSessions, REFRESH_MS);
  const actions = useSessionActions();
  const { apply } = actions;
  const [createOpen, setCreateOpen] = useState(false);
  const [created, setCreated] = useState(null);
  const [answered, setAnswered] = useState([]); // join request ids answered on this page
  const [requestError, setRequestError] = useState("");

  const loaded = data?.sessions ?? [];
  const sessions = apply(loaded);
  const byStart = (a, b) => new Date(a.startsAt) - new Date(b.startsAt);
  const current = sessions.filter((s) => sessionState(s) !== "ended" && ["published", "pending"].includes(publicationOf(s)));
  const hosted = sessions.filter((s) => s.myStatus === "host");
  const upcoming = current.filter((s) => s.myStatus !== "none").sort(byStart);
  const live = current.filter((s) => publicationOf(s) === "published" && sessionState(s) === "live").sort(byStart);
  const happening = live.find((s) => s.myStatus === "host" || s.myStatus === "joined") ?? live[0];
  // Picked from what was loaded (so a card doesn't vanish when joined from here), shown with this page's changes.
  const recommended = apply(
    recommendSessions(
      loaded.filter((s) => (s.myStatus === "none" || s.myStatus === "pending") && sessionState(s) !== "ended"),
      { modules: (data?.modules ?? []).map((m) => m.name), level: user.level }
    ).slice(0, RECOMMENDED_SHOWN)
  );
  const requests = (data?.requests ?? []).filter((r) => !answered.includes(r.id));
  const todayCount = upcoming.filter((s) => isToday(s.startsAt)).length;
  const find = ({ id }) => sessions.find((s) => s.id === id);

  const answer = async (card, decision) => {
    setRequestError("");
    try {
      await answerJoinRequest(card, decision);
      setAnswered((ids) => [...ids, card.id]);
      refresh();
    } catch (err) {
      setRequestError(err?.message || `Couldn’t ${decision} the request. Please try again.`);
    }
  };

  // POST /sessions. A failure is thrown back to the form, which shows it and stays open.
  const addCreated = async (session) => {
    const item = await createSession(session);
    setCreated(item);
    setCreateOpen(false);
    refresh();
  };

  const rowActions = { enter: enterClassroom, leave: actions.askLeave, cancelRequest: actions.cancelRequest, edit: actions.askEdit };
  const loadingText = status === "error" ? "Sessions aren’t available right now." : status === "loading" ? "Loading your sessions…" : "";

  return (
    <>
      {createOpen && <CreateSessionModal user={user} onClose={() => setCreateOpen(false)} onCreate={addCreated} />}

      <OwnerSessionDialogs user={user} {...actions.owner} />

      <LeaveSessionDialog
        session={actions.leaving}
        busy={actions.busyId === actions.leaving?.id}
        onConfirm={actions.confirmLeave}
        onCancel={actions.cancelLeave}
      />

      <AnnouncementsFeed />

      {/* Two columns from lg (≥1024px). Row 1: greeting | "Create session" (bottom-aligned with the greeting).
          Row 2: main column | the user's sessions, so both columns start at the same height.
          On phones: greeting, Create session, your sessions, then the rest. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_240px] lg:items-start xl:grid-cols-[minmax(0,1fr)_300px] 2xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-1.5 lg:col-start-1 lg:row-start-1">
          <h1 className="font-serif text-[clamp(26px,2.1vw,30px)] font-bold leading-[1.27] tracking-[-0.005em] text-fg">
            {greeting()}, {user.name}
          </h1>
          <p className="text-[15px] leading-[23px] text-fg-2">
            {loadingText ||
              `You have ${todayCount} session${todayCount === 1 ? "" : "s"} today and ${requests.length} join request${requests.length === 1 ? "" : "s"} to review.`}
          </p>
        </div>

        <Button variant="amber" size="m" onClick={() => setCreateOpen(true)} className="w-full lg:col-start-2 lg:row-start-1 lg:self-end">
          <Icon name="plus" size="sm" /> Create session
        </Button>

        {/* Right column */}
        <aside aria-label="Your sessions" className="flex min-w-0 flex-col gap-6 lg:col-start-2 lg:row-start-2">
          <MySessionsPanel sessions={hosted} onEdit={actions.askEdit} onDelete={actions.askDelete} />
          <Panel title="Needs your attention" className="flex flex-col gap-2.5">
            <div className="flex flex-col gap-2.5">
              <Eyebrow>Join requests</Eyebrow>
              {requestError && <p role="alert" className="text-[13px] font-bold text-live">{requestError}</p>}
              {data && !data.requests ? (
                <p className="text-[13px] leading-[19px] text-fg-2">Join requests aren’t available right now.</p>
              ) : requests.length ? (
                requests.map((r) => (
                  <JoinRequestCard
                    key={r.id}
                    request={{
                      ...r,
                      name: r.student.fullName,
                      initials: initialsOf(r.student.fullName),
                      level: r.student.level,
                      session: r.sessionTitle,
                      avatarClassName: "bg-primary",
                    }}
                    onApprove={(card) => answer(card, "approve")}
                    onDeny={(card) => answer(card, "decline")}
                  />
                ))
              ) : (
                <p className="text-[13px] leading-[19px] text-fg-2">No pending requests. You’re all caught up.</p>
              )}
            </div>
          </Panel>
        </aside>

        {/* Main column */}
        <div className="flex min-w-0 flex-col gap-6 lg:col-start-1 lg:row-start-2">
          {actions.error && <p role="alert" className="text-[13px] font-bold text-live">{actions.error}</p>}
          {actions.notice && <p role="status" className="text-[13px] font-bold text-fg">{actions.notice}</p>}
          {created && (
            <div role="status" className="flex items-center gap-3 rounded-[14px] border border-line bg-primary-soft px-4 py-3 text-sm text-fg">
              <Icon name="check" className="text-primary" />
              <span className="flex-1">
                <b>{created.title}</b> was created
                {created.status === "pending"
                  ? " and will be published once an admin approves it."
                  : created.type === "scheduled"
                    ? " and is now live on the platform."
                    : " and is now running."}
              </span>
              <button type="button" onClick={() => setCreated(null)} aria-label="Dismiss" className="cursor-pointer text-fg-3 hover:text-fg">
                <Icon name="close" size="sm" />
              </button>
            </div>
          )}
          {created?.resourceErrors?.length > 0 && (
            <p role="alert" className="text-[13px] font-bold text-live">
              {created.resourceErrors.join(" ")}
            </p>
          )}

          <AnnouncementsBoard />

          <HappeningNow session={happening} busy={actions.busyId === happening?.id} onJoin={actions.onAction} />

          <Panel title="Your upcoming sessions" action={<ViewAll />} className="flex flex-col gap-1.5">
            {upcoming.length ? (
              <div>
                {upcoming.slice(0, UPCOMING_SHOWN).map((s) => (
                  <UpcomingRow key={s.id} {...upcomingRow(s, rowActions)} />
                ))}
              </div>
            ) : (
              <p className="text-[13px] leading-[19px] text-fg-2">{loadingText || "Nothing planned yet. Join or create a session."}</p>
            )}
          </Panel>

          <StudyWithMePanel />
        </div>
      </div>

      {/* Recommended */}
      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="text-lg font-extrabold leading-6 text-fg">Recommended for you</h2>
            <p className="text-[13px] leading-[19px] text-fg-2">Based on your modules, your level and the seats left.</p>
          </div>
          <ViewAll />
        </div>
        {recommended.length ? (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {recommended.map((s) => (
              <RecommendedSessionCard
                key={s.id}
                session={recommendationCard(s)}
                joined={s.myStatus === "joined"}
                requested={s.myStatus === "pending"}
                onAction={(card) => actions.onAction(find(card))}
                onEnter={enterClassroom}
                onLeave={(card) => actions.askLeave(find(card))}
              />
            ))}
          </div>
        ) : (
          <Note>{loadingText || "No sessions to recommend yet."}</Note>
        )}
      </section>

      <ModulesAndStudents />
    </>
  );
}
