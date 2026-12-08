import { query, queryOne } from "../db.js";

export async function listClassroomModules(profile) {
  const result = await query(
    `select m.name
     from department_modules dm
     join modules m on m.id = dm.module_id
     where dm.department_id = $1
       and dm.level = $2
       and m.is_active = true
     order by m.name`,
    [profile.department_id, profile.level],
  );

  return result.rows.map((row) => row.name);
}

export async function listClassrooms(profile, userId) {
  const result = await query(
    `select
       c.public_id,
       c.title,
       c.description,
       c.starts_at,
       c.ends_at,
       c.created_at,
       m.name as module,
       u.public_id as host_public_id,
       u.full_name as host_name,
       (select count(*)::int
          from classroom_members cm
         where cm.classroom_id = c.id) as participants_count,
       exists (
         select 1 from classroom_members cm
          where cm.classroom_id = c.id and cm.user_id = $2
       ) as is_member,
       (c.host_id = $2) as is_host,
       case
         when c.starts_at <= now() and c.ends_at > now() then 'live'
         else 'scheduled'
       end as status
     from classrooms c
     join modules m on m.id = c.module_id
     join users u on u.id = c.host_id
     where c.department_id = $1
       and c.cancelled_at is null
       and c.ends_at > now()
     order by
       case
         when c.starts_at <= now() and c.ends_at > now() then 0
         else 1
       end,
       c.starts_at asc`,
    [profile.department_id, userId],
  );

  return result.rows;
}

/**
 * Finds a Classroom only if it belongs to the viewer's department.
 * Ended Classrooms remain readable; cancelled ones are hidden.
 */
export async function findClassroom(publicId, profile, viewerId) {
  return queryOne(
    `select
       c.id,
       c.public_id,
       c.host_id,
       c.department_id,
       c.title,
       c.description,
       c.meeting_url,
       c.starts_at,
       c.ends_at,
       c.cancelled_at,
       c.created_at,
       c.level::text as level,
       m.name as module,
       h.public_id as host_public_id,
       h.full_name as host_name,
       (select count(*)::int
          from classroom_members cm
         where cm.classroom_id = c.id) as participants_count,
       exists (
         select 1 from classroom_members cm
          where cm.classroom_id = c.id and cm.user_id = $3
       ) as is_member,
       (c.host_id = $3) as is_host,
       case
         when c.ends_at <= now() then 'finished'
         when c.starts_at <= now() then 'live'
         else 'scheduled'
       end as status
     from classrooms c
     join modules m on m.id = c.module_id
     join users h on h.id = c.host_id
     where c.public_id = $1
       and c.department_id = $2
       and c.cancelled_at is null`,
    [publicId, profile.department_id, viewerId],
  );
}
