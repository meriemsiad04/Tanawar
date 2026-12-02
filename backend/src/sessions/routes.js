/** /sessions/*  Contract: header of src/services/sessionsService.js and docs/session-management.md. */
import { Router } from "express";
import { queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requireVerified } from "../auth/middleware.js";
import { findSession, publicSession } from "./sessions.js";
import { validateNewSession } from "./validate.js";

export const sessionsRouter = Router();

// Every session route is for signed-in, approved students (and admins).
sessionsRouter.use(requireAuth, requireVerified);

/** POST /sessions: the signed-in student creates a session and becomes its host. */
sessionsRouter.post("/", async (req, res) => {
  const input = validateNewSession(req.body ?? {});

  // The form sends names; the table stores ids. Unknown names are field errors, like the other checks.
  const fields = {};
  const module = await queryOne(
    `select m.id from modules m join module_levels ml on ml.module_id = m.id
      where m.name = $1 and ml.level = $2 and m.is_active`,
    [input.module, input.level],
  );
  if (!module) fields.module = "This module is not taught at this level.";
  const location = input.location
    ? await queryOne(`select id from locations where name = $1 and is_active`, [input.location])
    : null;
  if (input.location && !location) fields.location = "Choose a location from the list.";
  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });

  let created;
  try {
    // status is not sent: the insert trigger sets it (instant => approved, scheduled => pending or approved).
    created = await queryOne(
      `insert into study_sessions
         (host_id, module_id, level, type, visibility, title, description, mode, meeting_url, location_id, starts_at, ends_at, seats)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       returning public_id`,
      [
        req.user.id, module.id, input.level, input.type, input.visibility, input.title, input.description,
        input.mode, input.meetingLink, location?.id ?? null, input.startsAt, input.endsAt, input.seats,
      ],
    );
  } catch (err) {
    // study_sessions_host_no_overlap_ex: the host already has a session at that time.
    if (err.code === "23P01")
      throw new HttpError(409, "SESSION_OVERLAP", "You already host a session at that time.");
    throw err;
  }

  const session = await findSession(created.public_id, req.user.id);
  res.status(201).json(publicSession(session, req.user.id));
});
