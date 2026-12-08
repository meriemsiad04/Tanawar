import { queryOne } from "../db.js";
import { HttpError } from "../http.js";

export async function getStudentProfile(userId) {
  const profile = await queryOne(
    `select
       p.user_id,
       p.department_id,
       p.level::text as level,
       d.name as department
     from user_profiles p
     join departments d on d.id = p.department_id
     where p.user_id = $1
       and d.is_active = true`,
    [userId],
  );

  if (!profile || !profile.department_id || !profile.level) {
    throw new HttpError(
      403,
      "PROFILE_REQUIRED",
      "Complete your academic profile before using Classrooms.",
    );
  }

  return profile;
}
