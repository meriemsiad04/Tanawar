
import { Router } from "express";
import { query, queryOne } from "../db.js";
import { HttpError } from "../http.js";
import {
  requireAuth,
  requireStudent,
  requireVerified,
} from "../auth/middleware.js";
import {
  validateNewClassroom,
  validateClassroomUpdate,
} from "./validate.js";
import { getStudentProfile } from "./profile.js";
import {
  listClassroomModules,
  listClassrooms,
  findClassroom,
} from "./data.js";
import {
  classroomResourcesRouter,
  listClassroomResources,
} from "./resources.js";

export const classroomsRouter = Router();

classroomsRouter.use(requireAuth, requireStudent, requireVerified);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = () =>
  new HttpError(404, "CLASSROOM_NOT_FOUND", "This classroom does not exist.");

async function accessibleClassroom(req) {
  const profile = await getStudentProfile(req.user.id);
  const classroom = UUID.test(req.params.id)
    ? await findClassroom(req.params.id, profile, req.user.id)
    : null;

  if (!classroom) throw notFound();

  return classroom;
}

function isHost(classroom, req) {
  return String(classroom.host_id) === String(req.user.id);
}

// GET /classrooms/modules
classroomsRouter.get("/modules", async (req, res) => {
  const profile = await getStudentProfile(req.user.id);
  const modules = await listClassroomModules(profile);

  res.json({ modules });
});

// GET /classrooms
classroomsRouter.get("/", async (req, res) => {
  const profile = await getStudentProfile(req.user.id);
  const classrooms = await listClassrooms(profile, req.user.id);

  res.json({ classrooms });
});

// POST /classrooms
classroomsRouter.post("/", async (req, res) => {
  const profile = await getStudentProfile(req.user.id);
  const input = validateNewClassroom(req.body ?? {});

  const module = await queryOne(
    `select m.id
     from department_modules dm
     join modules m on m.id = dm.module_id
     where dm.department_id = $1
       and dm.level = $2
       and m.is_active = true
       and lower(m.name) = lower($3)
     limit 1`,
    [profile.department_id, profile.level, input.module],
  );

  if (!module) {
    throw new HttpError(
      422,
      "INVALID_MODULE",
      "This module is not available in your field of study and level.",
      { fields: { module: "Choose a module from your academic program." } },
    );
  }

  const classroom = await queryOne(
    `insert into classrooms (
       host_id,
       department_id,
       module_id,
       level,
       title,
       description,
       meeting_url,
       starts_at,
       ends_at
     )
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     returning public_id, title, starts_at, ends_at`,
    [
      req.user.id,
      profile.department_id,
      module.id,
      profile.level,
      input.title,
      input.description,
      input.meetingLink,
      input.startsAt,
      input.endsAt,
    ],
  );

  res.status(201).json({ classroom });
});

// POST /classrooms/:id/join
classroomsRouter.post("/:id/join", async (req, res) => {
  const classroom = await accessibleClassroom(req);

  if (isHost(classroom, req)) {
    throw new HttpError(
      400,
      "HOST_CANNOT_JOIN",
      "You host this classroom and are already inside it.",
    );
  }

  if (classroom.status === "finished") {
    throw new HttpError(
      409,
      "CLASSROOM_NOT_OPEN",
      "This classroom has already finished.",
    );
  }

  if (classroom.is_member) {
    throw new HttpError(
      409,
      "ALREADY_JOINED",
      "You already joined this classroom.",
    );
  }

  const joined = await queryOne(
    `insert into classroom_members (classroom_id, user_id)
     values ($1, $2)
     on conflict (classroom_id, user_id) do nothing
     returning user_id`,
    [classroom.id, req.user.id],
  );

  if (!joined) {
    throw new HttpError(
      409,
      "ALREADY_JOINED",
      "You already joined this classroom.",
    );
  }

  res.status(204).end();
});

// POST /classrooms/:id/leave
classroomsRouter.post("/:id/leave", async (req, res) => {
  const classroom = await accessibleClassroom(req);

  if (isHost(classroom, req)) {
    throw new HttpError(
      400,
      "HOST_CANNOT_LEAVE",
      "The host cannot leave their own classroom.",
    );
  }

  if (classroom.status === "finished") {
    throw new HttpError(
      409,
      "CLASSROOM_NOT_OPEN",
      "You cannot leave a finished classroom.",
    );
  }

  await query(
    `delete from classroom_members
     where classroom_id = $1 and user_id = $2`,
    [classroom.id, req.user.id],
  );

  res.status(204).end();
});

// GET /classrooms/:id/participants — host only
classroomsRouter.get("/:id/participants", async (req, res) => {
  const classroom = await accessibleClassroom(req);

  if (!isHost(classroom, req)) {
    throw new HttpError(
      403,
      "NOT_CLASSROOM_HOST",
      "Only the classroom host can view its participant list.",
    );
  }

  const { rows } = await query(
    `select
       u.public_id,
       u.full_name,
       d.name as major,
       p.level,
       cm.joined_at
     from classroom_members cm
     join users u on u.id = cm.user_id
     left join user_profiles p on p.user_id = u.id
     left join departments d on d.id = p.department_id
     where cm.classroom_id = $1
     order by cm.joined_at`,
    [classroom.id],
  );

  res.json(rows.map((r) => ({
    id: r.public_id,
    name: r.full_name,
    major: r.major,
    level: r.level,
    joinedAt: r.joined_at.toISOString(),
  })));
});

// DELETE /classrooms/:id/participants/:userId — host only
classroomsRouter.delete("/:id/participants/:userId", async (req, res) => {
  const classroom = await accessibleClassroom(req);

  if (!isHost(classroom, req)) {
    throw new HttpError(
      403,
      "NOT_CLASSROOM_HOST",
      "Only the classroom host can remove participants.",
    );
  }

  if (classroom.status === "finished") {
    throw new HttpError(
      409,
      "CLASSROOM_NOT_OPEN",
      "Participants cannot be removed from a finished classroom.",
    );
  }

  const removed = UUID.test(req.params.userId)
    ? await queryOne(
        `delete from classroom_members cm
         using users u
         where cm.classroom_id = $1
           and cm.user_id = u.id
           and u.public_id = $2
         returning cm.user_id`,
        [classroom.id, req.params.userId],
      )
    : null;

  if (!removed) {
    throw new HttpError(
      404,
      "PARTICIPANT_NOT_FOUND",
      "This participant was not found in the classroom.",
    );
  }

  res.status(204).end();
});

// DELETE /classrooms/:id — host only, cancel classroom
classroomsRouter.delete("/:id", async (req, res) => {
  const classroom = await accessibleClassroom(req);

  if (!isHost(classroom, req)) {
    throw new HttpError(
      403,
      "NOT_CLASSROOM_HOST",
      "Only the classroom host can cancel this classroom.",
    );
  }

  if (classroom.status === "finished") {
    throw new HttpError(
      409,
      "CLASSROOM_NOT_OPEN",
      "A finished classroom cannot be cancelled.",
    );
  }

  const cancelled = await queryOne(
    `update classrooms
     set cancelled_at = now()
     where id = $1
       and cancelled_at is null
       and ends_at > now()
     returning public_id`,
    [classroom.id],
  );

  if (!cancelled) {
    throw new HttpError(
      409,
      "CLASSROOM_NOT_CANCELLABLE",
      "This classroom can no longer be cancelled.",
    );
  }

  res.status(204).end();
});


// PATCH /classrooms/:id — host only, scheduled classrooms only
classroomsRouter.patch("/:id", async (req, res) => {
  const classroom = await accessibleClassroom(req);

  if (!isHost(classroom, req)) {
    throw new HttpError(
      403,
      "NOT_CLASSROOM_HOST",
      "Only the classroom host can edit this classroom.",
    );
  }

  if (classroom.status !== "scheduled") {
    throw new HttpError(
      409,
      "CLASSROOM_NOT_EDITABLE",
      "Only scheduled classrooms can be edited.",
    );
  }

  const input = validateClassroomUpdate(req.body ?? {});

  const updated = await queryOne(
    `update classrooms
     set title = $1,
         description = $2,
         meeting_url = $3
     where id = $4
       and starts_at > now()
       and ends_at > now()
       and cancelled_at is null
     returning public_id, title, description`,
    [
      input.title,
      input.description,
      input.meetingLink,
      classroom.id,
    ],
  );

  if (!updated) {
    throw new HttpError(
      409,
      "CLASSROOM_NOT_EDITABLE",
      "This classroom can no longer be edited.",
    );
  }

  res.json({
    classroom: {
      id: updated.public_id,
      title: updated.title,
      description: updated.description,
    },
  });
});

// GET /classrooms/:id
classroomsRouter.get("/:id", async (req, res) => {
  const classroom = await accessibleClassroom(req);
  const host = isHost(classroom, req);
  const canEnter = host || classroom.is_member;

  res.json({
    id: classroom.public_id,
    title: classroom.title,
    description: classroom.description,
    module: classroom.module,
    level: classroom.level,
    host: {
      id: classroom.host_public_id,
      name: classroom.host_name,
    },
    startsAt: classroom.starts_at.toISOString(),
    endsAt: classroom.ends_at.toISOString(),
    durationMin: Math.round(
      (classroom.ends_at - classroom.starts_at) / 60_000,
    ),
    status: classroom.status,
    participantsCount: classroom.participants_count,
    isHost: host,
    isMember: classroom.is_member,
    meetingLink:
      canEnter && (classroom.status === "live" || host)
        ? classroom.meeting_url
        : null,
    resources: await listClassroomResources(classroom),
  });
});

// Classroom resources
classroomsRouter.use("/:id/resources", classroomResourcesRouter);
