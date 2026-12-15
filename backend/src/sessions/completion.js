/**
 * Marking finished sessions as completed in the database.
 * The API already SHOWS an approved session as "completed" once it has ended (displayStatus in sessions.js);
 * this job makes the stored status match, using complete_finished_sessions() from 002_functions.sql.
 */
import { query } from "../db.js";

const EVERY_MS = 5 * 60_000; // every 5 minutes

/** Stores status = completed on every approved session that has ended. Returns how many changed. */
export async function completeFinishedSessions() {
  const { rows } = await query("select complete_finished_sessions() as done");
  return rows[0].done;
}

/** Runs once now, then every 5 minutes while the server is up. A failed run is logged and retried next time. */
export function startCompletionJob() {
  const run = () => completeFinishedSessions().catch((err) => console.error("complete_finished_sessions failed:", err.message));
  run();
  return setInterval(run, EVERY_MS).unref();
}
