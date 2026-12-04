/**
 * The fields a student fills in on "Create session" (src/Components/sharedC/CreateSessionModal.jsx).
 * Same limits as the form and as the study_sessions constraints in db/migrations/001_schema.sql.
 */
import { HttpError } from "../http.js";
import { text } from "../auth/validate.js";

export const SESSION_TYPES = ["instant", "scheduled"];
export const SESSION_MODES = ["online", "onsite"];
export const SESSION_VISIBILITIES = ["public", "private"];
export const STUDY_LEVELS = ["L1", "L2", "L3", "M1", "M2", "ING1", "ING2", "ING3", "ING4", "ING5"];
export const SESSION_LIMITS = {
  title: { min: 3, max: 100 },
  description: { min: 1, max: 500 },
  seats: { min: 1, max: 200 }, // participants, the host is not counted
  duration: { min: 15, max: 480 }, // minutes
  meetingLink: 500,
};
// The form has no duration field for scheduled sessions yet, so they get this one.
export const DEFAULT_SCHEDULED_DURATION = 60;

const clean = (value) => text(value).trim().replace(/\s+/g, " ");

function isHttpUrl(value) {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

const isIntBetween = (n, { min, max }) => Number.isInteger(n) && n >= min && n <= max;

// One rule per field, shared by "create" and "edit". Each returns the error message, or null when the value is fine.
const titleError = (title) =>
  title.length < SESSION_LIMITS.title.min || title.length > SESSION_LIMITS.title.max
    ? `Use ${SESSION_LIMITS.title.min} to ${SESSION_LIMITS.title.max} characters.`
    : null;
const descriptionError = (description) =>
  description.length < SESSION_LIMITS.description.min || description.length > SESSION_LIMITS.description.max
    ? `Add a short description (${SESSION_LIMITS.description.max} characters at most).`
    : null;
const seatsError = (seats) =>
  isIntBetween(seats, SESSION_LIMITS.seats) ? null : `Between ${SESSION_LIMITS.seats.min} and ${SESSION_LIMITS.seats.max} seats.`;
const durationError = (minutes) =>
  isIntBetween(minutes, SESSION_LIMITS.duration)
    ? null
    : `Between ${SESSION_LIMITS.duration.min} and ${SESSION_LIMITS.duration.max} minutes.`;
const meetingLinkError = (link) =>
  isHttpUrl(link) && link.length <= SESSION_LIMITS.meetingLink ? null : "Enter a valid link starting with https://";
const visibilityError = (visibility) => (SESSION_VISIBILITIES.includes(visibility) ? null : "Choose public or private.");

/** A future start time from the form, or the message to show. */
function parseStart(value, now) {
  const startsAt = new Date(text(value));
  if (Number.isNaN(startsAt.getTime())) return { error: "Pick a date and time." };
  if (startsAt <= now) return { error: "Choose a time in the future." };
  return { startsAt };
}

const failIfAny = (fields) => {
  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });
};

/** Sets fields[name] when check() returned a message. */
const check = (fields, name, message) => {
  if (message) fields[name] = message;
};

/**
 * Returns the cleaned session, or throws 422 { fields } (one message per wrong field).
 * Module and location are still names here: the route turns them into ids.
 * The status is never read from the body: the database decides it (instant => approved, scheduled => pending
 * or approved depending on platform_settings.require_session_approval).
 */
export function validateNewSession(body = {}, now = new Date()) {
  const fields = {};

  const type = body.type;
  if (!SESSION_TYPES.includes(type)) fields.type = "Choose instant or scheduled.";

  const title = clean(body.title);
  check(fields, "title", titleError(title));

  const description = text(body.description).trim();
  check(fields, "description", descriptionError(description));

  const level = body.level;
  if (!STUDY_LEVELS.includes(level)) fields.level = "Choose a level.";

  const module = clean(body.module);
  if (!module) fields.module = "Choose a module.";

  const seats = Number(body.seats);
  check(fields, "seats", seatsError(seats));

  // The form sends "duration"; the API returns "durationMin". Accept both.
  const rawDuration = body.durationMin ?? body.duration;
  const durationMin = rawDuration == null && type === "scheduled" ? DEFAULT_SCHEDULED_DURATION : Number(rawDuration);
  check(fields, "duration", durationError(durationMin));

  // Instant sessions start now (the database sets the exact time). Scheduled ones need a future start.
  let startsAt = now;
  if (type === "scheduled") {
    const start = parseStart(body.startsAt, now);
    check(fields, "startsAt", start.error);
    startsAt = start.startsAt;
  }

  const mode = body.mode;
  let meetingLink = null;
  let location = null;
  if (mode === "online") {
    meetingLink = text(body.meetingLink).trim();
    check(fields, "meetingLink", meetingLinkError(meetingLink));
  } else if (mode === "onsite") {
    location = clean(body.location);
    if (!location) fields.location = "Choose a location.";
  } else {
    fields.mode = "Choose online or on-site.";
  }

  const visibility = body.visibility ?? "public";
  check(fields, "visibility", visibilityError(visibility));

  failIfAny(fields);

  const endsAt = new Date(startsAt.getTime() + durationMin * 60_000);
  return { type, title, description, level, module, seats, durationMin, startsAt, endsAt, mode, meetingLink, location, visibility };
}

/**
 * The host edits a session (PATCH /sessions/:id). Only the fields present in the body change; the others keep their
 * value. `current` is the row from findSession(). Returns only what changes, for example { title, seats }, with
 * startsAt / endsAt as dates and location still a name. Throws 422 { fields } like validateNewSession.
 *
 * Can change: title, description, seats, visibility, mode + meetingLink / location, startsAt (scheduled sessions that
 * have not started yet) and duration. Type, module and level stay as they were created (they are ignored here).
 */
export function validateSessionEdit(body = {}, current, now = new Date()) {
  const fields = {};
  const changes = {};
  const has = (name) => body[name] !== undefined;

  if (has("title")) {
    changes.title = clean(body.title);
    check(fields, "title", titleError(changes.title));
  }
  if (has("description")) {
    changes.description = text(body.description).trim();
    check(fields, "description", descriptionError(changes.description));
  }
  if (has("seats")) {
    changes.seats = Number(body.seats);
    check(fields, "seats", seatsError(changes.seats));
  }
  if (has("visibility")) {
    changes.visibility = body.visibility;
    check(fields, "visibility", visibilityError(changes.visibility));
  }

  // Online needs a link, on-site needs a location, so these three are checked together.
  if (has("mode") || has("meetingLink") || has("location")) {
    const mode = has("mode") ? body.mode : current.mode;
    if (mode === "online") {
      const meetingLink = has("meetingLink") ? text(body.meetingLink).trim() : current.mode === "online" ? current.meeting_url : "";
      check(fields, "meetingLink", meetingLinkError(meetingLink));
      Object.assign(changes, { mode, meetingLink, location: null });
    } else if (mode === "onsite") {
      const location = has("location") ? clean(body.location) : current.mode === "onsite" ? current.location_name : "";
      if (!location) fields.location = "Choose a location.";
      Object.assign(changes, { mode, meetingLink: null, location });
    } else {
      fields.mode = "Choose online or on-site.";
    }
  }

  const rawDuration = body.durationMin ?? body.duration;
  if (has("startsAt") || rawDuration != null) {
    let startsAt = current.starts_at;
    // The edit form always sends startsAt. The same start (to the minute) means "not changed", so it is ignored,
    // also for instant or already started sessions whose start can't change.
    const sameStart = has("startsAt") && Math.abs(new Date(text(body.startsAt)).getTime() - current.starts_at.getTime()) < 60_000;
    if (has("startsAt") && !sameStart) {
      if (current.type !== "scheduled") fields.startsAt = "An instant session starts when it is created.";
      else if (now >= current.starts_at) fields.startsAt = "This session has already started.";
      else {
        const start = parseStart(body.startsAt, now);
        check(fields, "startsAt", start.error);
        startsAt = start.startsAt ?? startsAt;
      }
    }
    const durationMin = rawDuration == null ? Math.round((current.ends_at - current.starts_at) / 60_000) : Number(rawDuration);
    const error = durationError(durationMin);
    check(fields, "duration", error);
    const endsAt = new Date(startsAt.getTime() + durationMin * 60_000);
    if (!error && !fields.startsAt && endsAt <= now) fields.duration = "With this duration the session would already be over.";
    Object.assign(changes, { startsAt, endsAt });
  }

  failIfAny(fields);
  return changes;
}
