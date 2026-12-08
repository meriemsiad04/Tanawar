
/**
 * Validation for the Classroom creation form.
 * Classrooms are always online and have no visibility or approval option.
 */
import { HttpError } from "../http.js";
import { text } from "../auth/validate.js";

export const CLASSROOM_LIMITS = {
  title: { min: 3, max: 100 },
  description: 500,
  duration: { min: 15, max: 480 },
  meetingLink: 500,
};

const clean = (value) => text(value).trim().replace(/\s+/g, " ");

function isValidMeetingLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function parseStart(value, now) {
  const startsAt = new Date(text(value));

  if (Number.isNaN(startsAt.getTime())) {
    return { error: "Pick a valid date and time." };
  }

  if (startsAt <= now) {
    return { error: "Choose a time in the future, or select Start now." };
  }

  return { startsAt };
}

const failIfAny = (fields) => {
  if (Object.keys(fields).length) {
    throw new HttpError(
      422,
      "VALIDATION_ERROR",
      "Some fields need your attention.",
      { fields },
    );
  }
};

const durationError = (minutes) => {
  const { min, max } = CLASSROOM_LIMITS.duration;

  return Number.isInteger(minutes) && minutes >= min && minutes <= max
    ? null
    : `Duration must be between ${min} and ${max} minutes.`;
};

/**
 * Returns validated Classroom creation values.
 *
 * Expected body:
 * {
 *   title,
 *   module,
 *   description?,
 *   startNow,
 *   startsAt?,       // required when startNow is false
 *   duration,
 *   meetingLink
 * }
 */
export function validateNewClassroom(body = {}, now = new Date()) {
  const fields = {};

  const title = clean(body.title);
  if (
    title.length < CLASSROOM_LIMITS.title.min ||
    title.length > CLASSROOM_LIMITS.title.max
  ) {
    fields.title = "Use 3 to 100 characters.";
  }

  const description = text(body.description).trim();
  if (description.length > CLASSROOM_LIMITS.description) {
    fields.description = "Use 500 characters at most.";
  }

  const module = clean(body.module);
  if (!module) {
    fields.module = "Choose a module.";
  }

  const durationMin = Number(body.duration);
  const durationProblem = durationError(durationMin);
  if (durationProblem) {
    fields.duration = durationProblem;
  }

  const meetingLink = text(body.meetingLink).trim();
  if (
    !isValidMeetingLink(meetingLink) ||
    meetingLink.length > CLASSROOM_LIMITS.meetingLink
  ) {
    fields.meetingLink = "Enter a valid meeting link starting with https://";
  }

  let startsAt = now;

  if (body.startNow === true) {
    startsAt = now;
  } else if (body.startNow === false) {
    const start = parseStart(body.startsAt, now);

    if (start.error) {
      fields.startsAt = start.error;
    } else {
      startsAt = start.startsAt;
    }
  } else {
    fields.startNow = "Choose Start now or schedule a date and time.";
  }

  failIfAny(fields);

  const endsAt = new Date(
    startsAt.getTime() + durationMin * 60_000,
  );

  return {
    title,
    description: description || null,
    module,
    startsAt,
    endsAt,
    durationMin,
    meetingLink,
  };
}


/**
 * Validates editable Classroom fields.
 * Module and schedule are intentionally immutable.
 */
export function validateClassroomUpdate(body = {}) {
  const fields = {};

  const title = clean(body.title);
  if (
    title.length < CLASSROOM_LIMITS.title.min ||
    title.length > CLASSROOM_LIMITS.title.max
  ) {
    fields.title = "Use 3 to 100 characters.";
  }

  const description = text(body.description).trim();
  if (description.length > CLASSROOM_LIMITS.description) {
    fields.description = "Use 500 characters at most.";
  }

  const meetingLink = text(body.meetingLink).trim();
  if (
    !isValidMeetingLink(meetingLink) ||
    meetingLink.length > CLASSROOM_LIMITS.meetingLink
  ) {
    fields.meetingLink = "Enter a valid meeting link starting with https://";
  }

  failIfAny(fields);

  return {
    title,
    description: description || null,
    meetingLink,
  };
}
