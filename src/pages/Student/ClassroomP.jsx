
import { useCallback, useEffect, useState } from "react";
import Avatar from "../../Components/uiC/Avatar.jsx";
import Icon from "../../Components/uiC/Icon.jsx";
import {
  getClassroom,
  updateClassroom,
  deleteClassroom,
  joinClassroom,
  leaveClassroom,
  getClassroomParticipants,
  removeClassroomParticipant,
  addClassroomFile,
  addClassroomLink,
  deleteClassroomResource,
  downloadClassroomResource,
} from "../../services/classroomsService.js";

const dateTime = (value) =>
  new Date(value).toLocaleString(undefined, {
    dateStyle: "long",
    timeStyle: "short",
  });

function useCountdown(target) {
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [target]);

  return Math.max(0, Math.ceil((new Date(target).getTime() - now) / 1000));
}

function Countdown({ seconds }) {
  const parts = [
    ["Days", Math.floor(seconds / 86400)],
    ["Hours", Math.floor((seconds % 86400) / 3600)],
    ["Minutes", Math.floor((seconds % 3600) / 60)],
    ["Seconds", seconds % 60],
  ];

  return (
    <div className="grid grid-cols-4 gap-2">
      {parts.map(([label, value]) => (
        <div key={label} className="rounded-xl bg-surface-2 p-3 text-center">
          <div className="text-2xl font-extrabold tabular-nums text-fg">
            {String(value).padStart(2, "0")}
          </div>
          <div className="text-xs font-bold text-fg-3">{label}</div>
        </div>
      ))}
    </div>
  );
}

function Resources({ classroom, refresh }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [link, setLink] = useState("");
  const [name, setName] = useState("");

  async function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) return;

    setBusy(true);
    setError("");

    try {
      await addClassroomFile(classroom.id, file);
      await refresh();
    } catch (err) {
      setError(err.message || "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function shareLink(event) {
    event.preventDefault();

    if (!link.trim()) return;

    setBusy(true);
    setError("");

    try {
      await addClassroomLink(classroom.id, {
        url: link.trim(),
        name: name.trim(),
      });

      setLink("");
      setName("");
      await refresh();
    } catch (err) {
      setError(err.message || "Could not share this link.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(resource) {
    if (!window.confirm("Delete this resource?")) return;

    try {
      await deleteClassroomResource(classroom.id, resource.id);
      await refresh();
    } catch (err) {
      setError(err.message || "Could not delete this resource.");
    }
  }

  async function openResource(event, resource) {
    if (resource.kind === "link") return;

    event.preventDefault();

    try {
      await downloadClassroomResource(resource);
    } catch (err) {
      setError(err.message || "Download failed.");
    }
  }

  return (
    <section className="flex flex-col gap-4 rounded-[20px] border border-line bg-surface p-5">
      <h2 className="text-lg font-extrabold text-fg">Resources</h2>

      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-line px-4 py-2 text-sm font-bold text-fg hover:bg-accent-soft">
          <Icon name="paperclip" size="sm" />
          {busy ? "Uploading..." : "Attach PDF / image"}

          <input
            type="file"
            accept=".pdf,.png,.jpg,.jpeg"
            className="hidden"
            disabled={busy || classroom.status === "finished"}
            onChange={upload}
          />
        </label>
      </div>

      <form onSubmit={shareLink} className="flex flex-col gap-2 sm:flex-row">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Link title (optional)"
          className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 py-2 text-sm text-fg"
          maxLength={150}
        />

        <input
          value={link}
          onChange={(event) => setLink(event.target.value)}
          placeholder="https://..."
          className="min-w-0 flex-[2] rounded-xl border border-line bg-surface px-3 py-2 text-sm text-fg"
          type="url"
          maxLength={2000}
          required
        />

        <button
          disabled={busy || classroom.status === "finished"}
          className="rounded-xl bg-primary px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          Share link
        </button>
      </form>

      {error && (
        <p role="alert" className="text-sm font-bold text-live">
          {error}
        </p>
      )}

      {classroom.resources?.length ? (
        <ul className="flex flex-col gap-2">
          {classroom.resources.map((resource) => (
            <li key={resource.id} className="flex items-center gap-2">
              <a
                href={resource.kind === "link" ? resource.url : "#"}
                onClick={(event) => openResource(event, resource)}
                target={resource.kind === "link" ? "_blank" : undefined}
                rel="noopener noreferrer"
                className="flex min-w-0 flex-1 items-center gap-3 rounded-xl bg-surface-2 px-3 py-3 text-sm font-bold text-fg hover:bg-accent-soft"
              >
                <Icon
                  name={resource.kind === "link" ? "link" : "file"}
                  size="sm"
                />
                <span className="truncate">{resource.name}</span>
              </a>

              {classroom.isHost && (
                <button
                  onClick={() => remove(resource)}
                  className="rounded-xl p-3 text-fg-3 hover:bg-danger-soft hover:text-live"
                  aria-label={`Delete ${resource.name}`}
                >
                  <Icon name="trash" size="sm" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-fg-2">No resources yet.</p>
      )}
    </section>
  );
}

function Participants({ classroom }) {
  const [people, setPeople] = useState([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const result = await getClassroomParticipants(classroom.id);
      setPeople(Array.isArray(result) ? result : result.participants ?? []);
    } catch (err) {
      setError(err.message || "Could not load participants.");
    }
  }, [classroom.id]);

  useEffect(() => {
    if (classroom.isHost) load();
  }, [classroom.isHost, load]);

  async function remove(person) {
    if (!window.confirm(`Remove ${person.name} from this classroom?`)) return;

    try {
      await removeClassroomParticipant(classroom.id, person.id);
      setPeople((current) =>
        current.filter((item) => item.id !== person.id),
      );
    } catch (err) {
      setError(err.message || "Could not remove participant.");
    }
  }

  if (!classroom.isHost) return null;

  return (
    <section className="rounded-[20px] border border-line bg-surface p-5">
      <h2 className="mb-3 text-lg font-extrabold text-fg">
        Participants ({people.length})
      </h2>

      {error && (
        <p role="alert" className="mb-2 text-sm text-live">
          {error}
        </p>
      )}

      {people.length ? (
        <ul className="flex flex-col gap-2">
          {people.map((person) => (
            <li
              key={person.id}
              className="flex items-center justify-between gap-3 rounded-xl bg-surface-2 p-3"
            >
              <div>
                <p className="font-bold text-fg">{person.name}</p>
                <p className="text-xs text-fg-3">
                  {person.major || ""} {person.level || ""}
                </p>
              </div>

              <button
                onClick={() => remove(person)}
                className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-live hover:bg-danger-soft"
                aria-label={`Remove ${person.name}`}
              >
                <Icon name="userX" size="sm" />
                <span>Remove</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-fg-2">
          No participants have joined yet.
        </p>
      )}
    </section>
  );
}

export default function ClassroomP({ sessionId }) {
  const [classroom, setClassroom] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [editing, setEditing] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [editForm, setEditForm] = useState({
    title: "",
    description: "",
    meetingLink: "",
  });

  const seconds = useCountdown(classroom?.startsAt ?? Date.now());

  const refresh = useCallback(async () => {
    const result = await getClassroom(sessionId);
    setClassroom(result.classroom ?? result);
  }, [sessionId]);

  useEffect(() => {
    let active = true;

    setLoading(true);

    getClassroom(sessionId)
      .then((result) => {
        if (active) setClassroom(result.classroom ?? result);
      })
      .catch((err) => {
        if (active) setError(err.message || "Could not load this classroom.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [sessionId]);

  useEffect(() => {
    if (seconds === 0 && classroom?.status === "scheduled") {
      refresh().catch((err) => setError(err.message));
    }
  }, [seconds, classroom?.status, refresh]);

  async function toggleMembership() {
    setActionBusy(true);
    setError("");

    try {
      if (classroom.isMember) {
        await leaveClassroom(classroom.id);
      } else {
        await joinClassroom(classroom.id);
      }

      await refresh();
    } catch (err) {
      setError(err.message || "Action failed.");
    } finally {
      setActionBusy(false);
    }
  }

  function startEditing() {
    setEditForm({
      title: classroom.title || "",
      description: classroom.description || "",
      meetingLink: classroom.meetingLink || "",
    });

    setError("");
    setEditing(true);
  }

  function cancelEditing() {
    setEditing(false);
    setError("");
  }

  function handleEditChange(event) {
    const { name, value } = event.target;

    setEditForm((current) => ({
      ...current,
      [name]: value,
    }));
  }

  async function saveClassroom(event) {
    event.preventDefault();

    setEditBusy(true);
    setError("");

    try {
      await updateClassroom(classroom.id, {
        title: editForm.title.trim(),
        description: editForm.description.trim(),
        meetingLink: editForm.meetingLink.trim(),
      });

      await refresh();
      setEditing(false);
    } catch (err) {
      setError(err.message || "Could not update this classroom.");
    } finally {
      setEditBusy(false);
    }
  }

  async function handleDeleteClassroom() {
    const confirmed = window.confirm(
      "Are you sure you want to cancel this classroom? This action cannot be undone.",
    );

    if (!confirmed) return;

    setDeleteBusy(true);
    setError("");

    try {
      await deleteClassroom(classroom.id);
      window.location.href = "/app/classrooms";
    } catch (err) {
      setError(err.message || "Could not cancel this classroom.");
      setDeleteBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="p-8 text-center text-fg-2">
        Loading classroom...
      </div>
    );
  }

  if (error && !classroom) {
    return (
      <div className="p-8 text-center text-live">
        {error}
      </div>
    );
  }

  if (!classroom) return null;

  const isFinished = classroom.status === "finished";
  const isLive = classroom.status === "live";
  const isScheduled = classroom.status === "scheduled";
  const canEnter = classroom.isHost || classroom.isMember;

  const meetingHost = (() => {
    try {
      return new URL(classroom.meetingLink).hostname;
    } catch {
      return "";
    }
  })();

  const isJitsi =
    meetingHost === "meet.jit.si" || meetingHost.endsWith(".jit.si");

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-6">
      <button
        onClick={() => {
          window.location.href = "/app/classrooms";
        }}
        className="flex w-fit items-center gap-2 text-sm font-bold text-fg-2 hover:text-fg"
      >
        <Icon name="arrow-left" size="sm" />
        Back to classrooms
      </button>

      <section className="rounded-[24px] border border-line bg-surface p-5 sm:p-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <span
            className={`rounded-full px-3 py-1 text-xs font-extrabold ${
              isFinished
                ? "bg-surface-2 text-fg-3"
                : isLive
                  ? "bg-live/10 text-live"
                  : "bg-primary/10 text-primary-text"
            }`}
          >
            {isFinished ? "Finished" : isLive ? "Live now" : "Scheduled"}
          </span>

          <span className="text-sm text-fg-3">
            {classroom.module} · Level {classroom.level}
          </span>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-extrabold text-fg sm:text-3xl">
              {classroom.title}
            </h1>

            <p className="mt-2 text-sm text-fg-2">
              {classroom.description || "Online study classroom"}
            </p>
          </div>

          {classroom.isHost && !isFinished && !editing && (
            <div className="flex flex-wrap gap-2">
              {isScheduled && (
                <button
                  onClick={startEditing}
                  className="inline-flex items-center gap-2 rounded-xl border border-line px-4 py-2 text-sm font-bold text-fg hover:bg-accent-soft"
                >
                  <Icon name="pencil" size="sm" />
                  Edit classroom
                </button>
              )}

              <button
                onClick={handleDeleteClassroom}
                disabled={deleteBusy}
                className="inline-flex items-center gap-2 rounded-xl border border-red-500/30 px-4 py-2 text-sm font-bold text-live hover:bg-danger-soft disabled:opacity-50"
              >
                <Icon name="trash" size="sm" />
                {deleteBusy ? "Cancelling..." : "Delete classroom"}
              </button>
            </div>
          )}
        </div>

        {editing && classroom.isHost && isScheduled && (
          <form
            onSubmit={saveClassroom}
            className="mt-5 flex flex-col gap-4 rounded-xl border border-line bg-surface-2 p-4"
          >
            <h2 className="text-lg font-extrabold text-fg">
              Edit classroom
            </h2>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="edit-classroom-title"
                className="text-sm font-bold text-fg"
              >
                Classroom title
              </label>

              <input
                id="edit-classroom-title"
                name="title"
                type="text"
                value={editForm.title}
                onChange={handleEditChange}
                minLength={3}
                maxLength={100}
                required
                className="w-full rounded-xl border border-line bg-surface px-3 py-3 text-sm text-fg outline-none focus:border-primary"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="edit-classroom-description"
                className="text-sm font-bold text-fg"
              >
                Description
              </label>

              <textarea
                id="edit-classroom-description"
                name="description"
                value={editForm.description}
                onChange={handleEditChange}
                maxLength={500}
                rows={3}
                className="w-full resize-y rounded-xl border border-line bg-surface px-3 py-3 text-sm text-fg outline-none focus:border-primary"
                placeholder="Describe your classroom..."
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="edit-classroom-link"
                className="text-sm font-bold text-fg"
              >
                Meeting link
              </label>

              <input
                id="edit-classroom-link"
                name="meetingLink"
                type="url"
                value={editForm.meetingLink}
                onChange={handleEditChange}
                maxLength={2000}
                required
                placeholder="https://..."
                className="w-full rounded-xl border border-line bg-surface px-3 py-3 text-sm text-fg outline-none focus:border-primary"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={editBusy}
                className="rounded-xl bg-primary px-5 py-3 text-sm font-bold text-white hover:opacity-90 disabled:opacity-50"
              >
                {editBusy ? "Saving..." : "Save changes"}
              </button>

              <button
                type="button"
                onClick={cancelEditing}
                disabled={editBusy}
                className="rounded-xl border border-line px-5 py-3 text-sm font-bold text-fg hover:bg-accent-soft disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="mt-5 flex items-center gap-3">
          <Avatar name={classroom.host?.name || "Host"} />

          <div>
            <p className="text-sm font-bold text-fg">
              {classroom.host?.name}
            </p>
            <p className="text-xs text-fg-3">Classroom host</p>
          </div>

          <span className="ml-auto text-sm font-bold text-fg-2">
            {classroom.participantsCount} participants
          </span>
        </div>

        <div className="mt-5 rounded-xl bg-surface-2 p-4 text-sm text-fg-2">
          <p>
            <strong>Starts:</strong> {dateTime(classroom.startsAt)}
          </p>
          <p className="mt-1">
            <strong>Ends:</strong> {dateTime(classroom.endsAt)}
          </p>
        </div>

        {!isFinished && !classroom.isHost && (
          <button
            disabled={actionBusy}
            onClick={toggleMembership}
            className="mt-5 rounded-xl border border-line px-5 py-3 text-sm font-bold text-fg hover:bg-accent-soft disabled:opacity-50"
          >
            {actionBusy
              ? "Please wait..."
              : classroom.isMember
                ? "Leave classroom"
                : "Join classroom"}
          </button>
        )}

        {isScheduled && classroom.isHost && classroom.meetingLink && (
          <div className="mt-5 rounded-xl border border-line bg-surface-2 p-4">
            <p className="mb-2 text-sm font-extrabold text-fg">
              Your meeting link
            </p>

            <a
              href={classroom.meetingLink}
              target="_blank"
              rel="noopener noreferrer"
              className="break-all text-sm font-semibold text-primary-text underline"
            >
              {classroom.meetingLink}
            </a>

            <p className="mt-2 text-xs text-fg-3">
              This link is visible only to you as the classroom host before
              the meeting starts.
            </p>
          </div>
        )}

        {!isFinished && !isLive && (
          <div className="mt-6">
            <h2 className="mb-3 text-center text-sm font-extrabold text-fg">
              Starts in
            </h2>

            <Countdown seconds={seconds} />
          </div>
        )}

        {isLive && canEnter && classroom.meetingLink && (
          <div className="mt-6 flex flex-col gap-3">
            {isJitsi ? (
              <iframe
                title="Classroom meeting"
                src={classroom.meetingLink}
                allow="camera; microphone; fullscreen; display-capture; autoplay"
                className="aspect-video w-full rounded-xl border border-line"
              />
            ) : (
              <a
                href={classroom.meetingLink}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-xl bg-primary px-5 py-3 text-center text-sm font-bold text-white hover:opacity-90"
              >
                Open meeting
              </a>
            )}
          </div>
        )}

        {isLive && !canEnter && (
          <p className="mt-5 text-sm text-fg-2">
            Join this classroom to access the meeting.
          </p>
        )}

        {isFinished && (
          <p className="mt-5 text-sm font-bold text-fg-2">
            This classroom has ended. Shared resources remain available.
          </p>
        )}
      </section>

      {error && (
        <p role="alert" className="text-sm font-bold text-live">
          {error}
        </p>
      )}

      <Participants classroom={classroom} />

      {(canEnter || isFinished) && (
        <Resources classroom={classroom} refresh={refresh} />
      )}
    </main>
  );
}
