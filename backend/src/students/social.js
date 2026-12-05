/** Student connections: modules, suggestions and accepted friends. */
import { query } from "../db.js";
import { HttpError } from "../http.js";

const avatarUrlOf = (publicId, avatarKey) =>
  avatarKey ? `/api/students/${publicId}/avatar` : null;

export async function getMyModules(user) {
  const result = await query(
    `select m.code, m.name,
            count(ss.id) filter (where ss.status = 'approved')::int
              as "publishedSessions"
       from user_favorite_modules fm
       join modules m on m.id = fm.module_id
       left join study_sessions ss on ss.module_id = m.id
      where fm.user_id = $1
        and m.is_active = true
      group by m.id, m.code, m.name, fm.position
      order by fm.position`,
    [user.id],
  );

  return result.rows;
}

export async function getSuggestedStudents(user) {
  const result = await query(
    `select
       u.public_id,
       u.full_name,
       d.name as major,
       p.level,
       p.avatar_key,
       coalesce(us.profile_visibility::text, 'everyone') as profile_visibility,
       coalesce(
         array_agg(distinct m.code) filter (where m.code is not null),
         '{}'
       ) as modules,
       coalesce((
         select round(avg(r.value)::numeric, 1)
           from student_ratings r
          where r.rated_id = u.id
       ), 0) as rating
     from users u
     left join user_profiles p on p.user_id = u.id
     left join departments d on d.id = p.department_id
     left join user_settings us on us.user_id = u.id
     left join user_favorite_modules fm on fm.user_id = u.id
     left join modules m on m.id = fm.module_id and m.is_active = true
     where u.id <> $1
       and u.role = 'student'
       and u.status = 'active'
       and u.verification_status = 'approved'
       and u.deleted_at is null
       and coalesce(us.profile_visibility::text, 'everyone') = 'everyone'
       and not exists (
         select 1
           from connections c
          where (c.requester_id = $1 and c.addressee_id = u.id)
             or (c.requester_id = u.id and c.addressee_id = $1)
       )
     group by u.id, u.public_id, u.full_name, d.name, p.level,
              p.avatar_key, us.profile_visibility
     order by u.created_at desc
     limit 50`,
    [user.id],
  );

  return result.rows.map((row) => ({
    id: row.public_id,
    fullName: row.full_name,
    major: row.major ?? "",
    level: row.level ?? "",
    rating: Number(row.rating ?? 0),
    verified: true,
    avatarUrl: avatarUrlOf(row.public_id, row.avatar_key),
    modules: row.modules,
    friendStatus: "none",
  }));
}

export async function getMyFriends(user) {
  const result = await query(
    `select
       u.public_id,
       u.full_name,
       d.name as major,
       p.level,
       p.avatar_key,
       coalesce((
         select round(avg(r.value)::numeric, 1)
           from student_ratings r
          where r.rated_id = u.id
       ), 0) as rating
     from connections c
     join users u
       on u.id = case
         when c.requester_id = $1 then c.addressee_id
         else c.requester_id
       end
     left join user_profiles p on p.user_id = u.id
     left join departments d on d.id = p.department_id
     where (c.requester_id = $1 or c.addressee_id = $1)
       and c.status = 'accepted'
       and u.role = 'student'
       and u.status = 'active'
       and u.verification_status = 'approved'
       and u.deleted_at is null
     order by u.full_name`,
    [user.id],
  );

  return result.rows.map((row) => ({
    id: row.public_id,
    fullName: row.full_name,
    major: row.major ?? "",
    level: row.level ?? "",
    rating: Number(row.rating ?? 0),
    verified: true,
    avatarUrl: avatarUrlOf(row.public_id, row.avatar_key),
  }));
}

// Sends a connection request without creating duplicate relationships.
export async function sendFriendRequest(user, publicId) {
  const target = await query(
    `select id
       from users
      where public_id::text = $1
        and role = 'student'
        and status = 'active'
        and verification_status = 'approved'
        and deleted_at is null
      limit 1`,
    [publicId],
  );

  if (!target.rows[0]) {
    const { HttpError } = await import("../http.js");
    throw new HttpError(404, "NOT_FOUND", "Student not found.");
  }

  const inserted = await query(
    `insert into connections (requester_id, addressee_id)
     values ($1, $2)
     on conflict do nothing
     returning id`,
    [user.id, target.rows[0].id],
  );

  if (!inserted.rowCount) {
    const { HttpError } = await import("../http.js");
    throw new HttpError(
      409,
      "CONNECTION_EXISTS",
      "A connection request or relationship already exists.",
    );
  }
}
