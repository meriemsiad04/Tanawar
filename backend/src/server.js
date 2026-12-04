import { app } from "./app.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { startStudyRoomJobs } from "./studyRooms/jobs.js";

// Fail at startup, not on the first request, if the database settings are wrong.
await pool.query("select 1 from users limit 1");

// Study With Me: store expired sittings (every 30 s) and archive idle rooms (hourly).
startStudyRoomJobs();

app.listen(config.port, () => console.log(`TANAWAR API on http://localhost:${config.port}/api`));
