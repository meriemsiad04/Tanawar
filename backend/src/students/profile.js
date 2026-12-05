/** Student profile: reading the profile of the signed-in student. */
import { query, queryOne } from "../db.js";

/** The URL the frontend puts in <img src>. Null when the student has no photo. */
const avatarUrlOf = (publicId, avatarKey) => (avatarKey ? `/api/students/${publicId}/avatar` : null);

/**
 * The profile of the signed-in student.
 * Includes spokenLanguages and strongModules.
 */
export async function getMyProfile(user) {
  const row = await queryOne(
    `select u.full_name, u.public_id,
            to_char(u.created_at at time zone 'UTC', 'YYYY-MM-DD') as member_since,
            d.name as major, p.level, p.bio, p.avatar_key,
            to_char(p.birthdate, 'YYYY-MM-DD') as birthdate
       from users u
       left join user_profiles p on p.user_id = u.id
       left join departments d on d.id = p.department_id
      where u.id = $1`,
    [user.id],
  );

  const { rows: modules } = await query(
    `select m.name
       from user_strong_modules s
       join modules m on m.id = s.module_id
      where s.user_id = $1
      order by s.position`,
    [user.id],
  );

  const { rows: languages } = await query(
    `select language
       from user_spoken_languages
      where user_id = $1
      order by position`,
    [user.id],
  );

  return {
    fullName: row.full_name,
    major: row.major ?? "",
    level: row.level ?? "",
    avatarUrl: avatarUrlOf(row.public_id, row.avatar_key),
    birthdate: row.birthdate ?? "",
    bio: row.bio ?? "",
    strongModules: modules.map((m) => m.name),
    spokenLanguages: languages.map((item) => item.language),
    memberSince: row.member_since,
  };
}
