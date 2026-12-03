/** Profile pictures on disk. Like the verification documents: outside any public folder, under a random name. */
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";

/** Saves a decoded picture ({ buffer, ext } from decodeAvatar) and returns its storage key (kept in user_profiles.avatar_key). */
export async function storeAvatar({ buffer, ext }) {
  const key = `avatars/${randomUUID()}.${ext}`;
  const target = path.join(config.uploadDir, key);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, buffer, { mode: 0o600, flag: "wx" });
  return key;
}

/** Deletes a stored picture. Does nothing when there is none, and refuses any key that is not under avatars/. */
export async function removeAvatar(key) {
  if (typeof key !== "string" || !key.startsWith("avatars/") || key.includes("..")) return;
  await rm(path.join(config.uploadDir, key), { force: true });
}
