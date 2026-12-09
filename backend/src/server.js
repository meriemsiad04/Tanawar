import { app } from "./app.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { startStudyRoomJobs } from "./studyRooms/jobs.js";
import { startCompletionJob } from "./sessions/completion.js";
import { startReminderJob } from "./sessions/reminders.js";

// Fail at startup, not on the first request, if the database settings are wrong.
await pool.query("select 1 from users limit 1");

// Study With Me: store expired sittings (every 30 s) and archive idle rooms (hourly).
startStudyRoomJobs();
// Sessions whose end time has passed are stored as completed (every 5 minutes).
startCompletionJob();
// Reminders: 30 minutes before a scheduled session starts, its host and participants are notified (every minute).
startReminderJob();

app.listen(config.port, () => console.log(`TANAWAR API on http://localhost:${config.port}/api`));
