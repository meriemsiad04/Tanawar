import { useMemo, useState } from "react";
import Button from "../../Components/uiC/Button.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import KpiCard from "../../Components/sharedC/KpiCard.jsx";
import UpcomingRow from "../../Components/sharedC/UpcomingRow.jsx";
import JoinRequestCard from "../../Components/sharedC/JoinRequestCard.jsx";
import RecommendedSessionCard from "../../Components/sharedC/RecommendedSessionCard.jsx";
import SessionStatusBadge from "../../Components/sharedC/SessionStatusBadge.jsx";
import CreateSessionModal from "../../Components/sharedC/CreateSessionModal.jsx";
import OwnerActions from "../../Components/sharedC/OwnerActions.jsx";
import OwnerSessionDialogs from "../../Components/sharedC/OwnerSessionDialogs.jsx";
import ModuleCard from "../../Components/sharedC/ModuleCard.jsx";
import SuggestedStudentCard from "../../Components/sharedC/SuggestedStudentCard.jsx";
import StudyWithMePanel from "../../Components/sharedC/StudyWithMePanel.jsx";
import LeaveSessionDialog from "../../Components/sharedC/LeaveSessionDialog.jsx";
import { answerJoinRequest, createSession, listJoinRequests, listSessions, publicationOf, recommendSessions, sessionPlace, sessionState } from "../../services/sessionsService.js";
import { getSession } from "../../services/authService.js";
import { useAsync } from "../../hooks/useAsync.js";
import { useSessionActions } from "../../hooks/useSessionActions.js";
import { getModules, getSuggestedStudents, sendFriendRequest } from "../../services/studentsService.js";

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
    } catch {
      setFriend((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== id)));
      setFriendError("Couldn’t send the friend request. Please try again.");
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
const hhmm = (d) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const whenLabel = (iso) => {
  const d = new Date(iso);
  const today = d.toDateString() === new Date().toDateString();
  return `${today ? "Today" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} · ${hhmm(d)}`;
};

/**
 * Right column, under "Create session": the sessions this user created.
 * Order: the one running now, then scheduled ones (soonest first), then ended ones (latest first).
 */
const initialsOf = (name = "") => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

/** A session from GET /sessions, in the shape RecommendedSessionCard draws. */
function toCard(s) {
  const live = sessionState(s) === "live";
  return {
    id: s.id,
    module: `${s.module} · ${s.level}`,
    status: live ? "Live now" : "Scheduled",
    statusTone: live ? "live" : "clay",
    reason: s.reasons.includes("Your module") ? "Matches your module" : "Taught at your level",
    title: s.title,
    host: { initials: initialsOf(s.host?.name), name: s.host?.name ?? "", rating: s.host?.rating ?? "new", className: "bg-accent" },
    when: `${whenLabel(s.startsAt)} · ${s.durationMin} min`,
    where: sessionPlace(s),
    whereIcon: s.mode === "online" ? "video" : "pin",
    booked: s.joined,
    capacity: s.seats,
    access: s.visibility === "private" ? "Private" : "Public",
  };
}

/**
 * "Recommended for you": up to 3 upcoming sessions from other students in a module the student studies
 * (one of their modules, or a module taught at their level). Join / request / leave call the API.
 */
function RecommendedSessions({ status, sessions, modules, reload, actions }) {
  const level = getSession()?.user?.level ?? "";
  const picks = useMemo(
    () =>
      recommendSessions(sessions, { modules: modules.map((m) => m.name), level })
        .filter((s) => sessionState(s) !== "ended" && (s.reasons.includes("Your module") || s.reasons.includes(`Level ${level}`)))
        .slice(0, 3),
    [sessions, modules, level]
  );

  if (status === "loading") return <Note>Finding sessions for you…</Note>;
  if (status === "error")
    return (
      <Note>
        Recommendations aren’t available right now.{" "}
        <button type="button" onClick={reload} className="cursor-pointer font-bold text-primary-text underline">
          Try again
        </button>
      </Note>
    );
  if (!picks.length) return <Note>No upcoming sessions in your modules yet. Host one, or browse every session from the Sessions page.</Note>;
  return (
    <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
      {picks.map((s) => (
        <RecommendedSessionCard
          key={s.id}
          session={toCard(s)}
          joined={s.myStatus === "joined"}
          requested={s.myStatus === "pending"}
          onAction={() => actions.onAction(s)}
          onEnter={() => actions.enter(s)}
          onLeave={() => actions.askLeave(s)}
        />
      ))}
    </div>
  );
}

/** One row of "Your upcoming sessions", with the action that fits the student's place in the session. */
function upcomingRow(s, actions) {
  const d = new Date(s.startsAt);
  const today = d.toDateString() === new Date().toDateString();
  const row = {
    id: s.id,
    day: today ? "TODAY" : d.toLocaleDateString("en-GB", { weekday: "short" }).toUpperCase(),
    time: hhmm(d),
    today,
    title: s.title,
    meta: `${s.module} · ${sessionPlace(s)}`,
  };
  if (s.myStatus === "pending")
    return { ...row, status: "Request pending", statusTone: "warn", actionLabel: "Cancel request", onAction: () => actions.cancelRequest(s) };
  if (sessionState(s) === "live")
    return { ...row, status: "Live now", statusTone: "live", actionLabel: "Enter classroom", actionVariant: "primary", onAction: () => actions.enter(s) };
  if (s.myStatus === "host")
    return s.status === "pending"
      ? { ...row, status: "Waiting for approval", statusTone: "warn", actionLabel: "Edit", onAction: () => actions.askEdit(s) }
      : { ...row, status: "Hosting", statusTone: "joined", actionLabel: "Open", onAction: () => actions.enter(s) };
  return { ...row, status: "Joined", statusTone: "joined", actionLabel: "Leave", onAction: () => actions.askLeave(s) };
}

/** A join request from GET /sessions/join-requests, in the shape JoinRequestCard draws. */
const toRequestCard = (r) => ({
  ...r,
  initials: initialsOf(r.student.fullName),
  name: r.student.fullName,
  level: r.student.level ?? "",
  session: r.sessionTitle,
  avatarClassName: "bg-primary",
});

// Everything the dashboard shows comes from these calls; modules are optional (the level alone is enough).
async function loadDashboard() {
  const [sessions, modules, requests] = await Promise.all([listSessions(), getModules().catch(() => []), listJoinRequests().catch(() => [])]);
  return { sessions, modules, requests };
}

function MySessionsPanel({ sessions, onEdit, onDelete }) {
  return (
    <Panel title="Your sessions" action={sessions.length > MY_SESSIONS_SHOWN ? <ViewAll /> : null} className="flex flex-col gap-1">
      {sessions.length ? (
        <ul className="flex flex-col">
          {sessions.slice(0, MY_SESSIONS_SHOWN).map((s) => {
            const live = sessionState(s) === "live";
            return (
              <li key={s.id} className="flex flex-col gap-2 border-b border-line py-3 last:border-b-0 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  {live ? (
                    <SessionStatusBadge tone="live">Live now</SessionStatusBadge>
                  ) : s.status === "pending" ? (
                    <SessionStatusBadge tone="warn">Waiting for approval</SessionStatusBadge>
                  ) : (
                    <SessionStatusBadge tone="clay">Scheduled</SessionStatusBadge>
                  )}
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-fg-3">
                    <Icon name={s.visibility === "private" ? "lock" : "globe"} size="sm" className="!size-3.5" />
                    {s.visibility === "private" ? "Private" : "Public"}
                  </span>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="line-clamp-2 text-sm font-bold leading-5 text-fg">{s.title}</p>
                  <p className="text-[13px] leading-[19px] text-fg-2">
                    {whenLabel(s.startsAt)} · {sessionPlace(s)}
                  </p>
                  <p className="text-[13px] leading-[19px] text-fg-2">
                    {s.joined} / {s.seats} joined
                  </p>
                </div>
                <OwnerActions session={s} onEdit={onEdit} onDelete={onDelete} />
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

export default function Dashboard({ user = { name: "Meriem" } }) {
  const [createOpen, setCreateOpen] = useState(false);
  const [created, setCreated] = useState(null);
  const [createError, setCreateError] = useState("");
  const [requestError, setRequestError] = useState("");
  const [answered, setAnswered] = useState([]); // join request ids approved or denied on this page
  const { status, data, reload } = useAsync(loadDashboard);
  const actions = useSessionActions({ onDeleted: reload });
  const { apply } = actions;

  // Upcoming = not ended, not cancelled / rejected, and the student hosts, joined or asked to join it. Soonest first.
  const sessions = useMemo(() => apply(data?.sessions ?? []), [apply, data]);
  const upcoming = useMemo(
    () =>
      sessions
        .filter((s) => ["host", "joined", "pending"].includes(s.myStatus) && ["published", "pending"].includes(publicationOf(s)) && sessionState(s) !== "ended")
        .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt)),
    [sessions]
  );
  const hosting = upcoming.filter((s) => s.myStatus === "host");
  const happening = upcoming.find((s) => s.myStatus !== "pending" && sessionState(s) === "live");
  const requests = (data?.requests ?? []).filter((r) => !answered.includes(r.id)).map(toRequestCard);
  const todayCount = upcoming.filter((s) => new Date(s.startsAt).toDateString() === new Date().toDateString()).length;

  const create = async (session) => {
    setCreateError("");
    try {
      await createSession(session);
      setCreated(session);
      reload();
    } catch (err) {
      setCreateError(err?.message || "Couldn’t publish the session. Please try again.");
    }
    setCreateOpen(false);
  };
  const answer = (decision) => async (req) => {
    setRequestError("");
    try {
      await answerJoinRequest(req, decision);
      setAnswered((ids) => [...ids, req.id]);
      if (decision === "approve") reload(); // the session's seat count changed
    } catch (err) {
      setRequestError(err?.message || "Couldn’t answer the request. Please try again.");
    }
  };

  return (
    <>
      {createOpen && <CreateSessionModal user={user} onClose={() => setCreateOpen(false)} onCreate={create} />}
      <OwnerSessionDialogs user={user} {...actions.owner} />
      <LeaveSessionDialog session={actions.leaving} busy={actions.busyId === actions.leaving?.id} onConfirm={actions.confirmLeave} onCancel={actions.cancelLeave} />

      {/* Two columns from lg (≥1024px). Row 1: greeting | "Create session" (bottom-aligned with the greeting).
          Row 2: main column | the user's sessions, so both columns start at the same height.
          On phones: greeting, Create session, your sessions, then the rest. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_240px] lg:items-start xl:grid-cols-[minmax(0,1fr)_300px] 2xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-1.5 lg:col-start-1 lg:row-start-1">
          <h1 className="font-serif text-[clamp(26px,2.1vw,30px)] font-bold leading-[1.27] tracking-[-0.005em] text-fg">
            {greeting()}, {user.name}
          </h1>
          <p className="text-[15px] leading-[23px] text-fg-2">
            You have {todayCount} session{todayCount === 1 ? "" : "s"} today and {requests.length} join request
            {requests.length === 1 ? "" : "s"} to review.
          </p>
        </div>

        <Button variant="amber" size="m" onClick={() => setCreateOpen(true)} className="w-full lg:col-start-2 lg:row-start-1 lg:self-end">
          <Icon name="plus" size="sm" /> Create session
        </Button>

        {/* Right column */}
        <aside aria-label="Your sessions" className="flex min-w-0 flex-col gap-6 lg:col-start-2 lg:row-start-2">
          <MySessionsPanel sessions={hosting} onEdit={actions.askEdit} onDelete={actions.askDelete} />
          <Panel title="Needs your attention" className="flex flex-col gap-2.5">
            <div className="flex flex-col gap-2.5">
              <Eyebrow>Join requests</Eyebrow>
              {requestError && <p role="alert" className="text-[13px] font-bold text-live">{requestError}</p>}
              {requests.length ? (
                requests.map((r) => <JoinRequestCard key={r.id} request={r} onApprove={answer("approve")} onDeny={answer("decline")} />)
              ) : (
                <p className="text-[13px] leading-[19px] text-fg-2">No pending requests. You’re all caught up.</p>
              )}
            </div>
          </Panel>
        </aside>

        {/* Main column */}
        <div className="flex min-w-0 flex-col gap-6 lg:col-start-1 lg:row-start-2">
          {(createError || actions.error) && (
            <p role="alert" className="text-[13px] font-bold text-live">
              {createError || actions.error}
            </p>
          )}
          {actions.notice && (
            <p role="status" className="text-[13px] font-bold text-fg">
              {actions.notice}
            </p>
          )}
          {created && (
            <div role="status" className="flex items-center gap-3 rounded-[14px] border border-line bg-primary-soft px-4 py-3 text-sm text-fg">
              <Icon name="check" className="text-primary" />
              <span className="flex-1">
                <b>{created.title}</b> was created
                {created.type === "scheduled" ? " and is now in your upcoming sessions." : " and is now running."}
              </span>
              <button type="button" onClick={() => setCreated(null)} aria-label="Dismiss" className="cursor-pointer text-fg-3 hover:text-fg">
                <Icon name="close" size="sm" />
              </button>
            </div>
          )}

          {/* Happening now: the first live session the student hosts or joined. */}
          {happening && (
            <section className="flex flex-col gap-3.5 rounded-[22px] bg-ink p-6 short:gap-3 short:p-5">
              <div className="flex items-center justify-between">
                <p className="flex items-center gap-2 text-xs font-extrabold uppercase leading-4 tracking-[0.14em] text-on-dark-2">
                  <Icon name="clock" size="sm" className="size-4" /> Happening now
                </p>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-highlight/[.18] px-2.5 py-[5px] text-xs font-bold leading-4 text-highlight">
                  <Icon name={happening.mode === "online" ? "video" : "pin"} size="sm" className="size-3.5" /> {happening.mode === "online" ? "Online" : happening.location}
                </span>
              </div>
              <p className="text-[clamp(34px,2.92vw,42px)] font-extrabold leading-[1.1] tracking-[-0.01em] text-white">
                {hhmm(new Date(happening.startsAt))} – {hhmm(new Date(new Date(happening.startsAt).getTime() + happening.durationMin * 60000))}
              </p>
              <div className="flex flex-col gap-0.5">
                <p className="text-[17px] font-bold leading-6 text-white">{happening.title}</p>
                <p className="text-[13px] leading-[19px] text-on-dark-2">
                  {happening.myStatus === "host" ? "You host it" : `with ${happening.host?.name}`} · {happening.module}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3.5">
                <Button variant="amber" size="m" onClick={() => actions.enter(happening)}>
                  Enter classroom <span aria-hidden="true">→</span>
                </Button>
                <span className="text-[13px] leading-[19px] text-on-dark-2">
                  {Math.max(0, happening.seats - happening.joined)} seats left
                </span>
              </div>
            </section>
          )}

          <Panel title="Your upcoming sessions" action={<ViewAll />} className="flex flex-col gap-1.5">
            {status === "loading" ? (
              <p className="py-3 text-[13px] leading-[19px] text-fg-2">Loading your sessions…</p>
            ) : status === "error" ? (
              <p className="py-3 text-[13px] leading-[19px] text-fg-2">
                Your sessions aren’t available right now.{" "}
                <button type="button" onClick={reload} className="cursor-pointer font-bold text-primary-text underline">
                  Try again
                </button>
              </p>
            ) : upcoming.length ? (
              <div>
                {upcoming.map((s) => {
                  const { id, ...row } = upcomingRow(s, actions);
                  return <UpcomingRow key={id} {...row} />;
                })}
              </div>
            ) : (
              <p className="py-3 text-[13px] leading-[19px] text-fg-2">Nothing planned yet. Join a session below, or create your own.</p>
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
            <p className="text-[13px] leading-[19px] text-fg-2">
              Upcoming sessions in the modules you study, from other students.
            </p>
          </div>
          <ViewAll />
        </div>
        <RecommendedSessions status={status} sessions={sessions} modules={data?.modules ?? []} reload={reload} actions={actions} />
      </section>

      <ModulesAndStudents />
    </>
  );
}
