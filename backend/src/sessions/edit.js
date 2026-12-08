/**
 * Creating and editing a session, shared by the host (routes.js) and the admin (admin.js): the same validation, the
 * same table rules. Only who may do it differs, and the callers check that.
 */
import { queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { validateSessionEdit } from "./validate.js";

const closedError = () => new HttpError(409, "SESSION_IS_CLOSED", "This session is over or cancelled, so it can't be changed.");
const overlapError = (mine) =>
  new HttpError(409, "SESSION_OVERLAP", mine ? "You already host a session at that time." : "The host already hosts a session at that time.");

/** Cancelled, rejected, completed or already ended sessions cannot be changed any more. */
export function assertNotClosed(session, now = new Date()) {
  if (!["pending", "approved"].includes(session.status) || session.ends_at <= now) throw closedError();
}

/** Module and location names from the form → their ids. Unknown names are 422 field errors. */
export async function resolveReferences(input) {
  const fields = {};
  const module = await queryOne(
    `select m.id from modules m join module_levels ml on ml.module_id = m.id
      where m.name = $1 and ml.level = $2 and m.is_active`,
    [input.module, input.level],
  );
  if (!module) fields.module = "This module is not taught at this level.";
  const location = input.location ? await queryOne(`select id from locations where name = $1 and is_active`, [input.location]) : null;
  if (input.location && !location) fields.location = "Choose a location from the list.";
  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });
  return { moduleId: module.id, locationId: location?.id ?? null };
}

/** The insert shared by "create a session" (host) and "create a session" (admin). → the new public id. */
export async function insertSession(hostId, input, { moduleId, locationId }) {
  try {
    // status is not sent: the insert trigger sets it (instant => approved, scheduled => pending or approved).
    return await queryOne(
      `insert into study_sessions
         (host_id, module_id, level, type, visibility, title, description, mode, meeting_url, location_id, starts_at, ends_at, seats)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       returning id, public_id`,
      [
        hostId, moduleId, input.level, input.type, input.visibility, input.title, input.description,
        input.mode, input.meetingLink, locationId, input.startsAt, input.endsAt, input.seats,
      ],
    );
  } catch (err) {
    // study_sessions_host_no_overlap_ex: the host already has a session at that time.
    if (err.code === "23P01") throw overlapError(true);
    throw err;
  }
}

/**
 * Validates `body` against `session` (a row with `joined`, `mode`, `meeting_url`, `location_name`…) and saves the
 * changes. Only the fields sent change. `mine`: the host is the one editing (only changes the wording of the overlap error).
 */
export async function saveSessionEdit(session, body, { mine = true } = {}) {
  assertNotClosed(session);
  const changes = validateSessionEdit(body ?? {}, session);

  const fields = {};
  let locationId;
  if (changes.location) {
    locationId = (await queryOne(`select id from locations where name = $1 and is_active`, [changes.location]))?.id;
    if (!locationId) fields.location = "Choose a location from the list.";
  }
  // The database also refuses this (SEATS_BELOW_PARTICIPANTS), but a field message is clearer for the form.
  if (changes.seats !== undefined && changes.seats < session.joined)
    fields.seats = `${session.joined} students already joined: remove some participants first.`;
  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });

  // A public session has no join requests: answer the pending ones before opening it to everyone.
  if (changes.visibility === "public" && session.visibility === "private") {
    const pending = await queryOne(`select 1 from join_requests where session_id = $1 and status = 'pending' limit 1`, [session.id]);
    if (pending)
      throw new HttpError(409, "PENDING_JOIN_REQUESTS", "Accept or decline the pending join requests before making this session public.");
  }

  // Table column for each change (meetingLink -> meeting_url, location name -> location_id).
  const columns = {
    title: changes.title,
    description: changes.description,
    seats: changes.seats,
    visibility: changes.visibility,
    mode: changes.mode,
    meeting_url: changes.meetingLink,
    location_id: changes.location === undefined ? undefined : changes.location === null ? null : locationId,
    starts_at: changes.startsAt,
    ends_at: changes.endsAt,
  };
  const set = Object.entries(columns).filter(([, value]) => value !== undefined);
  if (!set.length) return;
  let updated;
  try {
    // host_id and status are checked again here, in case the session was cancelled in the meantime.
    updated = await queryOne(
      `update study_sessions set ${set.map(([column], i) => `${column} = $${i + 3}`).join(", ")}
        where id = $1 and host_id = $2 and status in ('pending', 'approved')
       returning id`,
      [session.id, session.host_id, ...set.map(([, value]) => value)],
    );
  } catch (err) {
    if (err.code === "23P01") throw overlapError(mine);
    throw err;
  }
  if (!updated) throw closedError();
}
