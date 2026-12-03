/** Saving the profile of the signed-in student (PUT /students/me/profile). */
import { pool, query } from "../db.js";
import { HttpError } from "../http.js";
import { getMyProfile } from "./profile.js";
import { validateProfileInput } from "./validateProfile.js";

/**
 * Validates the form, then saves name, major, level, birthdate, bio and strong modules in ONE transaction:
 * either everything is saved, or nothing is. Returns the saved profile (same shape as getMyProfile).
 * The photo (avatarUrl) is not handled here yet: the existing photo is left untouched.
 */
export async function saveMyProfile(user, body) {
  const input = validateProfileInput(body);

  // The major and the modules arrive by name: find them in the catalog, or answer 422 on that field.
  const dept = await query("select id from departments where name = $1 and is_active order by id limit 1", [input.major]);
  const { rows: found } = await query("select id, name from modules where name = any($1::text[]) and is_active", [input.strongModules]);
  const idByName = new Map(found.map((m) => [m.name, m.id]));
  const unknown = input.strongModules.filter((name) => !idByName.has(name));
  const fields = {};
  if (!dept.rows[0]) fields.major = "Choose a major from the list.";
  if (unknown.length) fields.strongModules = `Unknown module: ${unknown.join(", ")}.`;
  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });
  const moduleIds = input.strongModules.map((name) => idByName.get(name));

  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("update users set full_name = $2 where id = $1", [user.id, input.fullName]);
    await client.query(
      `insert into user_profiles (user_id, department_id, level, birthdate, bio)
       values ($1, $2, $3::study_level, $4, $5)
       on conflict (user_id) do update
          set department_id = excluded.department_id, level = excluded.level,
              birthdate = excluded.birthdate, bio = excluded.bio`,
      [user.id, dept.rows[0].id, input.level, input.birthdate, input.bio],
    );
    await client.query("delete from user_strong_modules where user_id = $1", [user.id]);
    if (moduleIds.length) {
      await client.query(
        `insert into user_strong_modules (user_id, position, module_id)
         select $1::bigint, t.position, t.module_id
           from unnest($2::bigint[]) with ordinality as t(module_id, position)`,
        [user.id, moduleIds],
      );
    }
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
  return getMyProfile(user);
}
