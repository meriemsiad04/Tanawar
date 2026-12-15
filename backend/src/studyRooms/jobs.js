/**
 * Study With Me background jobs, using expire_stale_sittings() and archive_idle_study_rooms() from 002_functions.sql.
 * Correctness never waits for them: every endpoint reads sittings through study_sittings_effective (90 s rule) and
 * lists rooms with the 24 h rule. The jobs store what the reads already show, so the tables stay true for admins,
 * analytics and any other client. Both updates only touch rows that still match, so an overlapping run is harmless.
 */
import { query } from "../db.js";

const EXPIRE_EVERY_MS = 30_000; // docs: "a job every 30 s closes sittings with no heartbeat for 90 s"
const ARCHIVE_EVERY_MS = 60 * 60_000; // rooms are archived after 24 h, so hourly is plenty

/** Stores timeout (left_at = last heartbeat) on every sitting silent for 90 s. Returns how many changed. */
export async function expireStaleSittings() {
  const { rows } = await query("select expire_stale_sittings() as done");
  return rows[0].done;
}

/** Sets archived_at on every room nobody has studied in for 24 h. Returns how many changed. */
export async function archiveIdleStudyRooms() {
  const { rows } = await query("select archive_idle_study_rooms() as done");
  return rows[0].done;
}

/** Runs both jobs once now, then on their intervals while the server is up. A failed run is logged and retried next time. */
export function startStudyRoomJobs() {
  const every = (name, job, ms) => {
    const run = () => job().catch((err) => console.error(`${name} failed:`, err.message));
    run();
    return setInterval(run, ms).unref(); // unref: the jobs never keep the process alive on their own
  };
  return [
    every("expire_stale_sittings", expireStaleSittings, EXPIRE_EVERY_MS),
    every("archive_idle_study_rooms", archiveIdleStudyRooms, ARCHIVE_EVERY_MS),
  ];
}
