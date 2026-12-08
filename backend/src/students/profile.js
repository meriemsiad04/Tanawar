/**
 * GET /students/me/profile: the signed-in student's profile (404 PROFILE_NOT_FOUND before the first-login setup).
 * PUT /students/me/profile: first-login profile setup and profile editing.
 * Contract: header of src/services/profileService.js (frontend):
 *   body { fullName, major, level, birthdate, bio, strongModules[], spokenLanguages[]?, avatarUrl }
 *   → { fullName, major, level, avatarUrl, birthdate, bio, strongModules[], spokenLanguages[], memberSince }
 *   422 VALIDATION_ERROR { fields: { name: message } }
 *
 * major is a department name and strongModules are module names (tables departments, modules).
 * avatarUrl is a data URL (new picture, or the one the server sent back), null (remove) or absent (keep).
 * The picture is stored as a file under UPLOAD_DIR (user_profiles.avatar_key) and returned as a data URL.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import { detectType } from "../auth/documents.js";
import { requireAuth, requireVerified } from "../auth/middleware.js";
import { text } from "../auth/validate.js";
import { config } from "../config.js";
import { pool } from "../db.js";
import { HttpError } from "../http.js";

// Same values as the study_level enum and the frontend's LEVELS.
const LEVELS = ["L1", "L2", "L3", "M1", "M2", "ING1", "ING2", "ING3", "ING4", "ING5"];
const MAX_AVATAR_BYTES = 200 * 1024; // the form sends a 256 px square, far smaller than this
const AVATAR_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_LANGUAGES = 8;

/**
 * Spoken languages live in user_spoken_languages (migration 008). Until that migration is applied, profiles keep
 * working without them instead of failing: checked once, then remembered when the table exists.
 */
let languagesTable = false;
async function hasLanguagesTable(db) {
  if (!languagesTable) {
    languagesTable = (await db.query("select to_regclass('user_spoken_languages') is not null as ok")).rows[0].ok;
  }
  return languagesTable;
}

export const profileRouter = Router();

const invalid = (fields) => new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });

/** Years before today, as YYYY-MM-DD (the database checks the age against its own UTC date). */
function yearsAgo(years) {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
}

function birthdateProblem(value) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  // The round trip refuses days that don't exist, such as 2004-02-31.
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return "Enter a valid birthdate.";
  if (value > yearsAgo(15) || value < yearsAgo(80)) return "You must be between 15 and 80 years old.";
  return null;
}

/** `data:image/...;base64,...` → { buffer, ext }, or null if it isn't a picture we accept. */
function decodeAvatar(value) {
  const base64 = typeof value === "string" && /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)?.[1];
  if (!base64) return null;
  const buffer = Buffer.from(base64, "base64");
  const type = detectType(buffer); // the first bytes decide, not the declared type
  if (!type || !AVATAR_TYPES.includes(type.mimeType) || buffer.length > MAX_AVATAR_BYTES) return null;
  return { buffer, ext: type.ext };
}

/** Returns the cleaned values, or throws 422 { fields }. */
export function validateProfile(body = {}) {
  const fields = {};

  const fullName = text(body.fullName).trim().replace(/\s+/g, " ");
  if (fullName.split(" ").length < 2 || fullName.length > 80 || fullName.includes("\0")) {
    fields.fullName = "Enter your first and last name (80 characters at most).";
  }

  const major = text(body.major).trim();
  if (!major || major.includes("\0")) fields.major = "Choose your major.";

  const level = body.level;
  if (!LEVELS.includes(level)) fields.level = "Choose your study level.";

  const birthdate = body.birthdate || null;
  if (birthdate !== null) {
    const problem = birthdateProblem(text(birthdate));
    if (problem) fields.birthdate = problem;
  }

  const rawBio = body.bio ?? "";
  const bio = text(rawBio).replace(/\r\n/g, "\n").trim();
  if (typeof rawBio !== "string" || [...bio].length > 300 || bio.includes("\0")) fields.bio = "Use at most 300 characters.";

  const modules = body.strongModules ?? [];
  const strongModules = Array.isArray(modules) ? [...new Set(modules)] : [];
  if (!Array.isArray(modules) || strongModules.some((m) => typeof m !== "string" || !m || m.includes("\0"))) {
    fields.strongModules = "Choose modules from the list.";
  } else if (strongModules.length > 8) {
    fields.strongModules = "Pick up to 8 modules.";
  }

  // Absent = keep the current languages (older clients don't send them).
  let spokenLanguages;
  if (body.spokenLanguages !== undefined) {
    const list = Array.isArray(body.spokenLanguages) ? body.spokenLanguages : null;
    const cleaned = list?.map((l) => (typeof l === "string" ? l.trim().replace(/\s+/g, " ") : ""));
    const unique = cleaned?.filter((l, i) => cleaned.findIndex((x) => x.toLowerCase() === l.toLowerCase()) === i);
    if (!unique || unique.some((l) => !l || l.length > 40 || l.includes("\0"))) {
      fields.spokenLanguages = "Each language is 1 to 40 characters.";
    } else if (unique.length > MAX_LANGUAGES) {
      fields.spokenLanguages = `Add up to ${MAX_LANGUAGES} languages.`;
    } else {
      spokenLanguages = unique;
    }
  }

  // undefined = keep the current picture, null = remove it.
  let avatar = body.avatarUrl === undefined ? undefined : null;
  if (body.avatarUrl) {
    avatar = decodeAvatar(body.avatarUrl);
    if (!avatar) fields.avatarUrl = "Use a PNG, JPG or WebP picture of 200 KB at most.";
  }

  if (Object.keys(fields).length) throw invalid(fields);
  return { fullName, major, level, birthdate, bio: bio || null, strongModules, spokenLanguages, avatar };
}

const avatarPath = (key) => path.join(config.uploadDir, key);
const removeAvatar = (key) => rm(avatarPath(key), { force: true });

/** The stored picture's bytes, or null if there is none (or the file is gone). */
async function readAvatar(key) {
  if (!key) return null;
  try {
    return await readFile(avatarPath(key));
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

async function storeAvatar({ buffer, ext }) {
  const key = `avatars/${randomUUID()}.${ext}`;
  await mkdir(path.dirname(avatarPath(key)), { recursive: true });
  await writeFile(avatarPath(key), buffer, { mode: 0o600, flag: "wx" });
  return key;
}

/** A stored avatar as a data URL, or null. */
export async function readAvatarUrl(key) {
  const picture = await readAvatar(key);
  return picture && `data:${detectType(picture)?.mimeType};base64,${picture.toString("base64")}`;
}

/** The profile in the shape the frontend reads. `db` is the pool or a transaction's client. */
export async function readProfile(db, userId) {
  const { rows } = await db.query(
    `select u.full_name, d.name as major, p.level, p.avatar_key,
            to_char(p.birthdate, 'YYYY-MM-DD') as birthdate, p.bio,
            to_char(u.created_at, 'YYYY-MM-DD') as member_since,
            array(select m.name from user_strong_modules sm join modules m on m.id = sm.module_id
                   where sm.user_id = u.id order by sm.position) as strong_modules
       from users u
       join user_profiles p on p.user_id = u.id
       join departments d on d.id = p.department_id
      where u.id = $1`,
    [userId],
  );
  const row = rows[0];
  if (!row) return null;
  const languages = (await hasLanguagesTable(db))
    ? (await db.query("select language from user_spoken_languages where user_id = $1 order by position", [userId])).rows
    : [];
  const picture = await readAvatar(row.avatar_key);
  return {
    fullName: row.full_name,
    major: row.major,
    level: row.level,
    avatarUrl: picture && `data:${detectType(picture)?.mimeType};base64,${picture.toString("base64")}`,
    birthdate: row.birthdate,
    bio: row.bio ?? "",
    strongModules: row.strong_modules,
    spokenLanguages: languages.map((l) => l.language),
    memberSince: row.member_since,
  };
}

/** Creates or updates the profile in one transaction and returns it. */
export async function saveProfile(userId, values) {
  const client = await pool.connect();
  let newKey = null;
  let oldKey = null;
  let broken;
  try {
    await client.query("begin");
    // Users row first (the lock order of 002_functions.sql): two saves by the same student wait in line.
    await client.query("select 1 from users where id = $1 for no key update", [userId]);
    const current = (await client.query("select department_id, avatar_key from user_profiles where user_id = $1", [userId])).rows[0];

    // A retired department or module stays valid for a student who already has it.
    const department = (
      await client.query(
        `select id from departments
          where name = $1 and (is_active or id = $2)
          order by (id = $2) desc nulls last, id limit 1`,
        [values.major, current?.department_id ?? null],
      )
    ).rows[0];
    const modules = (
      await client.query(
        `select id, name from modules
          where name = any($1::text[])
            and (is_active or id in (select module_id from user_strong_modules where user_id = $2))`,
        [values.strongModules, userId],
      )
    ).rows;
    const moduleIds = values.strongModules.map((name) => modules.find((m) => m.name === name)?.id);

    const fields = {};
    if (!department) fields.major = "This major isn't available yet.";
    if (moduleIds.includes(undefined)) fields.strongModules = "Choose modules from the list.";
    if (Object.keys(fields).length) throw invalid(fields);

    let avatarKey = current?.avatar_key ?? null;
    if (values.avatar !== undefined) {
      const stored = await readAvatar(avatarKey);
      // The form sends the current picture back on every save: don't rewrite an unchanged one.
      if (!values.avatar || !stored?.equals(values.avatar.buffer)) {
        oldKey = avatarKey;
        if (values.avatar) newKey = await storeAvatar(values.avatar);
        avatarKey = newKey;
      }
    }

    await client.query("update users set full_name = $2 where id = $1", [userId, values.fullName]);
    await client.query(
      `insert into user_profiles (user_id, department_id, level, birthdate, bio, avatar_key)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (user_id) do update
         set department_id = excluded.department_id, level = excluded.level, birthdate = excluded.birthdate,
             bio = excluded.bio, avatar_key = excluded.avatar_key`,
      [userId, department.id, values.level, values.birthdate, values.bio, avatarKey],
    );
    await client.query("delete from user_strong_modules where user_id = $1", [userId]);
    await client.query(
      `insert into user_strong_modules (user_id, position, module_id)
       select $1, x.position, x.module_id from unnest($2::bigint[]) with ordinality as x(module_id, position)`,
      [userId, moduleIds],
    );
    if (values.spokenLanguages !== undefined && (await hasLanguagesTable(client))) {
      await client.query("delete from user_spoken_languages where user_id = $1", [userId]);
      await client.query(
        `insert into user_spoken_languages (user_id, position, language)
         select $1, x.position, x.language from unnest($2::text[]) with ordinality as x(language, position)`,
        [userId, values.spokenLanguages],
      );
    }
    const profile = await readProfile(client, userId);
    await client.query("commit");

    // Only after the commit; a file that can't be deleted must not fail a saved profile.
    if (oldKey) await removeAvatar(oldKey).catch(console.error);
    return profile;
  } catch (err) {
    await client.query("rollback").catch((e) => (broken = e));
    if (newKey) await removeAvatar(newKey).catch(console.error);
    throw err;
  } finally {
    client.release(broken);
  }
}

profileRouter.get("/me/profile", requireAuth, requireVerified, async (req, res) => {
  if (req.user.role !== "student") throw new HttpError(403, "STUDENTS_ONLY", "This is for students only.");
  const profile = await readProfile(pool, req.user.id);
  if (!profile) throw new HttpError(404, "PROFILE_NOT_FOUND", "Set up your profile first.");
  res.json(profile);
});

profileRouter.put("/me/profile", requireAuth, requireVerified, async (req, res) => {
  // Always the signed-in user: no id is read from the request.
  res.json(await saveProfile(req.user.id, validateProfile(req.body)));
});
