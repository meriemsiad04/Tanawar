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
  if (title.length < SESSION_LIMITS.title.min || title.length > SESSION_LIMITS.title.max)
    fields.title = `Use ${SESSION_LIMITS.title.min} to ${SESSION_LIMITS.title.max} characters.`;

  const description = text(body.description).trim();
  if (description.length < SESSION_LIMITS.description.min || description.length > SESSION_LIMITS.description.max)
    fields.description = `Add a short description (${SESSION_LIMITS.description.max} characters at most).`;

  const level = body.level;
  if (!STUDY_LEVELS.includes(level)) fields.level = "Choose a level.";

  const module = clean(body.module);
  if (!module) fields.module = "Choose a module.";

  const seats = Number(body.seats);
  if (!isIntBetween(seats, SESSION_LIMITS.seats))
    fields.seats = `Between ${SESSION_LIMITS.seats.min} and ${SESSION_LIMITS.seats.max} seats.`;

  // The form sends "duration"; the API returns "durationMin". Accept both.
  const rawDuration = body.durationMin ?? body.duration;
  const durationMin = rawDuration == null && type === "scheduled" ? DEFAULT_SCHEDULED_DURATION : Number(rawDuration);
  if (!isIntBetween(durationMin, SESSION_LIMITS.duration))
    fields.duration = `Between ${SESSION_LIMITS.duration.min} and ${SESSION_LIMITS.duration.max} minutes.`;

  // Instant sessions start now (the database sets the exact time). Scheduled ones need a future start.
  let startsAt = now;
  if (type === "scheduled") {
    startsAt = new Date(text(body.startsAt));
    if (Number.isNaN(startsAt.getTime())) fields.startsAt = "Pick a date and time.";
    else if (startsAt <= now) fields.startsAt = "Choose a time in the future.";
  }

  const mode = body.mode;
  let meetingLink = null;
  let location = null;
  if (mode === "online") {
    meetingLink = text(body.meetingLink).trim();
    if (!isHttpUrl(meetingLink) || meetingLink.length > SESSION_LIMITS.meetingLink)
      fields.meetingLink = "Enter a valid link starting with https://";
  } else if (mode === "onsite") {
    location = clean(body.location);
    if (!location) fields.location = "Choose a location.";
  } else {
    fields.mode = "Choose online or on-site.";
  }

  const visibility = body.visibility ?? "public";
  if (!SESSION_VISIBILITIES.includes(visibility)) fields.visibility = "Choose public or private.";

  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });

  const endsAt = new Date(startsAt.getTime() + durationMin * 60_000);
  return { type, title, description, level, module, seats, durationMin, startsAt, endsAt, mode, meetingLink, location, visibility };
}
