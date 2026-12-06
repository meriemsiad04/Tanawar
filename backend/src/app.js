/** The Express app, without listening (so tests can start it on any port). */
import cors from "cors";
import express from "express";
import { accountRouter } from "./account/routes.js";
import { authRouter } from "./auth/routes.js";
import { config } from "./config.js";
import { HttpError, errorHandler } from "./http.js";
import { joinRequestsRouter, sessionsRouter } from "./sessions/routes.js";
import { studentsRouter } from "./students/routes.js";

export const app = express();

app.disable("x-powered-by");
app.use(cors({ origin: config.corsOrigins }));
app.use(express.json({ limit: "20kb" }));

const api = express.Router();
api.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
api.use("/auth", authRouter);
api.use("/sessions", sessionsRouter);
api.use("/join-requests", joinRequestsRouter);
api.use(accountRouter); // full paths under /auth and /students
api.use("/students", studentsRouter);
app.use("/api", api);

app.use((req) => {
  throw new HttpError(404, "NOT_FOUND", `No route for ${req.method} ${req.path}`);
});
app.use(errorHandler);
