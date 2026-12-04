/** Saving the profile of the signed-in student (PUT /students/me/profile). */
import { pool, query } from "../db.js";
import { HttpError } from "../http.js";
import { getMyProfile } from "./profile.js";
import { validateProfileInput } from "./validateProfile.js";
import { decodeAvatar } from "./avatar.js";
import { removeAvatar, storeAvatar } from "./avatarStorage.js";

/**
 * Saves the profile and its photo in one database transaction.
 * A newly stored photo is removed if the transaction fails.
 * The previous photo is removed only after the transaction commits.
 */
export async function saveMyProfile(user, body) {
  const input = validateProfileInput(body);

  // Find the major and modules in the database catalog.
  const dept = await query(
    "select id from departments where name = $1 and is_active order by id limit 1",
    [input.major],
  );
  const { rows: found } = await query(
    "select id, name from modules where name = any($1::text[]) and is_active",
    [input.strongModules],
  );

  const idByName = new Map(found.map((m) => [m.name, m.id]));
  const unknown = input.strongModules.filter((name) => !idByName.has(name));
  const fields = {};

  if (!dept.rows[0]) fields.major = "Choose a major from the list.";
  if (unknown.length) fields.strongModules = `Unknown module: ${unknown.join(", ")}.`;

  if (Object.keys(fields).length) {
    throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });
  }

  const moduleIds = input.strongModules.map((name) => idByName.get(name));
  const hasAvatar = body && Object.hasOwn(body, "avatarUrl") && body.avatarUrl !== undefined;

  const client = await pool.connect();
  let newAvatarKey = null;
  let oldAvatarKeyToRemove = null;

  try {
    await client.query("begin");

    // Lock the user row so two profile updates cannot change the photo simultaneously.
    const account = await client.query(
      "select public_id from users where id = $1 for update",
      [user.id],
    );

    if (!account.rows[0]) {
      throw new HttpError(404, "NOT_FOUND", "Student not found.");
    }

    const publicId = account.rows[0].public_id;

    // Read and lock the existing profile photo.
    const profile = await client.query(
      "select avatar_key from user_profiles where user_id = $1 for update",
      [user.id],
    );

    const oldAvatarKey = profile.rows[0]?.avatar_key ?? null;
    let nextAvatarKey = oldAvatarKey;

    // If avatarUrl is omitted, keep the existing photo.
    if (hasAvatar) {
      const requestedAvatar = body.avatarUrl;

      if (requestedAvatar === null) {
        // null means the student wants to remove the photo.
        nextAvatarKey = null;
      } else if (typeof requestedAvatar === "string" && requestedAvatar.startsWith("data:")) {
        // A Data URL means a new photo.
        const decoded = decodeAvatar(requestedAvatar);
        newAvatarKey = await storeAvatar(decoded);
        nextAvatarKey = newAvatarKey;
      } else if (
        typeof requestedAvatar === "string" &&
        requestedAvatar === `/api/students/${publicId}/avatar` &&
        oldAvatarKey
      ) {
        // The exact current URL means the student is keeping the existing photo.
        nextAvatarKey = oldAvatarKey;
      } else {
        throw new HttpError(
          422,
          "VALIDATION_ERROR",
          "Some fields need your attention.",
          { fields: { avatarUrl: "Choose a valid profile picture." } },
        );
      }
    }

    await client.query(
      "update users set full_name = $2 where id = $1",
      [user.id, input.fullName],
    );

    await client.query(
      `insert into user_profiles
         (user_id, department_id, level, birthdate, bio, avatar_key)
       values ($1, $2, $3::study_level, $4, $5, $6)
       on conflict (user_id) do update
          set department_id = excluded.department_id,
              level = excluded.level,
              birthdate = excluded.birthdate,
              bio = excluded.bio,
              avatar_key = excluded.avatar_key`,
      [user.id, dept.rows[0].id, input.level, input.birthdate, input.bio, nextAvatarKey],
    );

    await client.query(
      "delete from user_strong_modules where user_id = $1",
      [user.id],
    );

    if (moduleIds.length) {
      await client.query(
        `insert into user_strong_modules (user_id, position, module_id)
         select $1::bigint, t.position, t.module_id
           from unnest($2::bigint[]) with ordinality as t(module_id, position)`,
        [user.id, moduleIds],
      );
    }

    await client.query("commit");

    // Do not delete the previous photo until the database transaction succeeds.
    if (oldAvatarKey && oldAvatarKey !== nextAvatarKey) {
      oldAvatarKeyToRemove = oldAvatarKey;
    }
  } catch (err) {
    await client.query("rollback").catch(() => {});

    // Remove the new file if the database transaction failed.
    if (newAvatarKey) {
      await removeAvatar(newAvatarKey).catch(() => {});
    }

    throw err;
  } finally {
    client.release();
  }

  // The database now points to the new photo (or no photo).
  // A cleanup failure must not make a successful profile update appear to fail.
  if (oldAvatarKeyToRemove) {
    await removeAvatar(oldAvatarKeyToRemove).catch(() => {});
  }

  return getMyProfile(user);
}
