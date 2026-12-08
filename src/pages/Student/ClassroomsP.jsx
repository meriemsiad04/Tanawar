
import { useCallback, useEffect, useMemo, useState } from "react";
import Button from "../../Components/uiC/Button.jsx";
import CreateClassroomModal from "../../Components/sharedC/CreateClassroomModal.jsx";
import {
  createClassroom,
  joinClassroom,
  listClassrooms,
} from "../../services/classroomsService.js";

const Note = ({ children }) => (
  <div className="flex flex-col items-start gap-3 rounded-[18px] border border-line bg-surface p-5 text-[13px] leading-[19px] text-fg-2">
    {children}
  </div>
);

function formatDate(value) {
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function normalize(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function ClassroomCard({ classroom, busy, onJoin, onEnter }) {
  const live = classroom.status === "live";
  const joined = classroom.is_member || classroom.is_host;

  return (
    <article className="flex flex-col gap-4 rounded-[18px] border border-line bg-surface p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex items-start justify-between gap-3">
        <span
          className={`rounded-full px-3 py-1 text-xs font-bold ${
            live
              ? "bg-live/10 text-live"
              : "bg-primary/10 text-primary-text"
          }`}
        >
          {live ? "Live now" : "Scheduled"}
        </span>

        <span className="text-xs text-fg-2">
          {classroom.participants_count} participant
          {classroom.participants_count === 1 ? "" : "s"}
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-2">
        <h2 className="text-lg font-bold leading-snug text-fg">
          {classroom.title}
        </h2>

        <p className="text-sm font-semibold text-primary-text">
          {classroom.module}
        </p>

        {classroom.description && (
          <p className="line-clamp-2 text-sm leading-5 text-fg-2">
            {classroom.description}
          </p>
        )}

        <div className="mt-2 flex flex-col gap-1 text-xs text-fg-2">
          <p>
            <span className="font-semibold text-fg">Host:</span>{" "}
            {classroom.host_name}
          </p>
          <p>
            <span className="font-semibold text-fg">Starts:</span>{" "}
            {formatDate(classroom.starts_at)}
          </p>
          <p>
            <span className="font-semibold text-fg">Ends:</span>{" "}
            {formatDate(classroom.ends_at)}
          </p>
        </div>
      </div>

      <Button
        size="m"
        block
        disabled={busy}
        onClick={() => (joined ? onEnter(classroom) : onJoin(classroom))}
      >
        {busy ? "Please wait..." : joined ? "Enter" : "Join"}
      </Button>
    </article>
  );
}

export default function ClassroomsP() {
  const [classrooms, setClassrooms] = useState([]);
  const [status, setStatus] = useState("loading");
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setStatus("loading");
    setError("");

    try {
      const items = await listClassrooms();

      setClassrooms(
        [...items].sort((a, b) => {
          const order = { live: 0, scheduled: 1 };

          return (
            (order[a.status] ?? 2) - (order[b.status] ?? 2) ||
            new Date(a.starts_at) - new Date(b.starts_at)
          );
        }),
      );

      setStatus("ready");
    } catch (err) {
      setError(err?.message || "Unable to load classrooms.");
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filteredClassrooms = useMemo(() => {
    const query = normalize(search);

    if (!query) return classrooms;

    return classrooms.filter((classroom) => {
      const searchableText = normalize(
        [
          classroom.title,
          classroom.description,
          classroom.module,
          classroom.host_name,
        ].join(" "),
      );

      return searchableText.includes(query);
    });
  }, [classrooms, search]);

  const enter = (classroom) => {
    window.location.href = `/app/classroom/${encodeURIComponent(classroom.public_id)}`;
  };

  const join = async (classroom) => {
    if (busyId) return;

    setBusyId(classroom.public_id);
    setError("");

    try {
      await joinClassroom(classroom.public_id);
      enter(classroom);
    } catch (err) {
      setError(err?.message || "Unable to join this classroom.");
      setBusyId(null);
      await load();
    }
  };

  const create = async (payload) => {
    if (creating) return;

    setCreating(true);
    setError("");

    try {
      const classroom = await createClassroom(payload);
      enter(classroom);
    } finally {
      setCreating(false);
    }
  };

  const liveCount = classrooms.filter(
    (room) => room.status === "live",
  ).length;

  return (
    <>
      <div className="flex flex-col gap-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex flex-col gap-1.5">
            <h1 className="font-serif text-[30px] font-bold leading-[38px] tracking-[-0.005em] text-fg">
              Classrooms
            </h1>

            <p className="text-[15px] leading-[23px] text-fg-2">
              {status === "ready"
                ? `${classrooms.length} classroom${classrooms.length === 1 ? "" : "s"} in your field${liveCount ? ` · ${liveCount} live now` : ""}.`
                : "Discover and join online study rooms in your field."}
            </p>
          </div>

          <Button
            variant="warning"
            size="m"
            onClick={() => setShowCreate(true)}
          >
            + Create classroom
          </Button>
        </div>

        {status === "ready" && classrooms.length > 0 && (
          <div className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-fg-3">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="h-5 w-5"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-4-4" />
              </svg>
            </span>

            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by title, module, description or host..."
              aria-label="Search classrooms"
              className="w-full rounded-xl border border-line bg-surface py-3 pl-12 pr-4 text-sm text-fg outline-none transition placeholder:text-fg-3 focus:border-primary"
            />
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-xl bg-live/10 p-3 text-sm font-semibold text-live"
          >
            {error}
          </p>
        )}

        {status === "loading" ? (
          <Note>Loading classrooms...</Note>
        ) : status === "error" ? (
          <Note>
            Classrooms are not available right now.
            <Button variant="outline" size="s" onClick={load}>
              Try again
            </Button>
          </Note>
        ) : classrooms.length ? (
          filteredClassrooms.length ? (
            <>
              {search.trim() && (
                <p className="text-sm text-fg-2">
                  {filteredClassrooms.length} result
                  {filteredClassrooms.length === 1 ? "" : "s"} found.
                </p>
              )}

              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
                {filteredClassrooms.map((classroom) => (
                  <ClassroomCard
                    key={classroom.public_id}
                    classroom={classroom}
                    busy={busyId === classroom.public_id}
                    onJoin={join}
                    onEnter={enter}
                  />
                ))}
              </div>
            </>
          ) : (
            <Note>
              <p className="font-semibold text-fg">
                No classrooms found.
              </p>
              <p>
                Try another title, module, description or host name.
              </p>
              <Button
                variant="outline"
                size="s"
                onClick={() => setSearch("")}
              >
                Clear search
              </Button>
            </Note>
          )
        ) : (
          <Note>
            <p className="font-semibold text-fg">
              No classrooms in your field yet.
            </p>
            <p>Be the first to create one and start studying together.</p>
            <Button
              variant="warning"
              size="s"
              onClick={() => setShowCreate(true)}
            >
              Create classroom
            </Button>
          </Note>
        )}
      </div>

      {showCreate && (
        <CreateClassroomModal
          onClose={() => setShowCreate(false)}
          onCreate={create}
        />
      )}
    </>
  );
}
