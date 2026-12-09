/**
 * Where uploaded files live (verification documents, avatars, session resources), by storage key such as
 * "verification/<uuid>.pdf". Two back ends, chosen with FILE_STORAGE:
 *   disk      (default)  files under UPLOAD_DIR: local development and servers with a persistent disk
 *   database             the stored_files table (migration 010): hosts without a persistent disk (Render free tier)
 * Keys come from the code (a folder + a random UUID), never from a request; they are still checked here.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { query, queryOne } from "./db.js";

const KEY = /^(verification|avatars|resources)\/[A-Za-z0-9._-]+$/;
const inDatabase = process.env.FILE_STORAGE === "database";
const check = (key) => {
  if (typeof key !== "string" || !KEY.test(key) || key.includes("..")) throw new Error(`Invalid storage key: ${key}`);
  return key;
};
const onDisk = (key) => path.join(config.uploadDir, check(key));

/** Saves a new file. Fails if the key already exists (keys are random: it never should). */
export async function putFile(key, buffer) {
  if (inDatabase) {
    await query("insert into stored_files (key, data, size_bytes) values ($1, $2, $3)", [check(key), buffer, buffer.length]);
    return;
  }
  await mkdir(path.dirname(onDisk(key)), { recursive: true });
  await writeFile(onDisk(key), buffer, { mode: 0o600, flag: "wx" });
}

/** The file's bytes, or null if there is none. */
export async function getFile(key) {
  if (!key) return null;
  if (inDatabase) return (await queryOne("select data from stored_files where key = $1", [check(key)]))?.data ?? null;
  try {
    return await readFile(onDisk(key));
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

/** Deletes a file; nothing happens if it is already gone. */
export async function removeFile(key) {
  if (!key) return;
  if (inDatabase) await query("delete from stored_files where key = $1", [check(key)]);
  else await rm(onDisk(key), { force: true });
}
