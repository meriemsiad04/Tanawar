/** Public profile of another student, respecting privacy settings. */
import { query, queryOne } from "../db.js";
import { HttpError } from "../http.js";

function canView(visibility, isFriend, isSelf) {
  return (
    isSelf ||
    visibility === "everyone" ||
    (visibility === "friends" && isFriend)
  );
}

export async function getStudentProfile(viewer, publicId) {
  const row = await queryOne(
    `select
       u.id as user_id,
       u.public_id,
       u.full_name,
       d.name as major,
       p.level,
       f.name as faculty,
       p.bio,
       p.avatar_key,
       coalesce(us.profile_visibility::text, 'everyone') as profile_visibility,
       coalesce(us.stats_visibility::text, 'friends') as stats_visibility,

       (
         select c.status::text
           from connections c
          where (
            c.requester_id = $2 and c.addressee_id = u.id
          ) or (
            c.requester_id = u.id and c.addressee_id = $2
          )
       ) as connection_status,

       (
         select round(avg(r.value)::numeric, 1)
           from student_ratings r
          where r.rated_id = u.id
       ) as rating,

       (
         select count(*)
           from student_ratings r
          where r.rated_id = u.id
       ) as rating_count,

       (
         select r.value
           from student_ratings r
          where r.rater_id = $2
            and r.rated_id = u.id
       ) as my_rating,

       (
         select count(*)
           from study_sessions ss
          where ss.host_id = u.id
            and ss.status in ('approved', 'completed')
       ) as sessions_given

     from users u
     left join user_profiles p on p.user_id = u.id
     left join departments d on d.id = p.department_id
     left join faculties f on f.id = d.faculty_id
     left join user_settings us on us.user_id = u.id
     where u.public_id::text = $1
       and u.role = 'student'
       and u.status = 'active'
       and u.verification_status = 'approved'
       and u.deleted_at is null
     limit 1`,
    [publicId, viewer.id],
  );

  if (!row) {
    throw new HttpError(404, "NOT_FOUND", "Student not found.");
  }

  const isSelf = String(row.user_id) === String(viewer.id);
  const isFriend = row.connection_status === "accepted";

  if (!canView(row.profile_visibility, isFriend, isSelf)) {
    throw new HttpError(404, "NOT_FOUND", "Student not found.");
  }

  const modulesResult = await query(
    `select m.name
       from user_strong_modules s
       join modules m on m.id = s.module_id
      where s.user_id = $1
      order by s.position`,
    [row.user_id],
  );

  const languagesResult = await query(
    `select language
       from user_spoken_languages
      where user_id = $1
      order by position`,
    [row.user_id],
  );

  const canViewStats = canView(row.stats_visibility, isFriend, isSelf);

  return {
    id: row.public_id,
    fullName: row.full_name,
    major: row.major ?? "",
    level: row.level ?? "",
    faculty: row.faculty ?? "",
    bio: row.bio ?? "",
    avatarUrl: row.avatar_key
      ? `/api/students/${row.public_id}/avatar`
      : null,
    verified: true,
    rating: canViewStats ? Number(row.rating ?? 0) : null,
    ratingCount: canViewStats ? Number(row.rating_count ?? 0) : 0,
    sessionsGiven: canViewStats ? Number(row.sessions_given ?? 0) : null,
    strongModules: modulesResult.rows.map((module) => module.name),
    spokenLanguages: languagesResult.rows.map((item) => item.language),
    interests: [],
    friendStatus:
      row.connection_status === "accepted"
        ? "friends"
        : row.connection_status === "pending"
          ? "pending"
          : "none",
    myRating: canViewStats && row.my_rating != null
      ? Number(row.my_rating)
      : null,
  };
}
