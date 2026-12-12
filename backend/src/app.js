/** The Express app, without listening (so tests can start it on any port). */
import cors from "cors";
import express from "express";
import { accountRouter as accountSecurityRouter } from "./account/routes.js";
import { adminAcademicsRouter, catalogRouter } from "./admin/academics.js";
import { adminAnalyticsRouter } from "./admin/analytics.js";
import { adminAnnouncementsRouter, studentAnnouncementsRouter } from "./admin/announcements.js";
import { adminChangelogRouter } from "./admin/changelog.js";
import { adminFeedbackRouter, studentFeedbackRouter } from "./admin/feedback.js";
import { adminOperatorsRouter, operatorInvitationsRouter } from "./admin/operators.js";
import { adminOverviewRouter } from "./admin/overview.js";
import { adminRegistrationsRouter } from "./admin/registrations.js";
import { adminStudentsRouter } from "./admin/students.js";
import { authRouter } from "./auth/routes.js";
import { passwordResetRouter } from "./auth/passwordReset.js";
import { adminReportsRouter, studentReportsRouter } from "./moderation/reports.js";
import { adminResourcesRouter } from "./moderation/resources.js";
import { config } from "./config.js";
import { HttpError, errorHandler } from "./http.js";
import { securityHeaders } from "./securityHeaders.js";
import { adminStudyRoomsRouter } from "./studyRooms/admin.js";
import { studyRoomsRouter } from "./studyRooms/routes.js";
import { adminSessionsRouter } from "./sessions/admin.js";
import { attendanceRouter } from "./sessions/attendance.js";
import { joinRequestsRouter, sessionsRouter } from "./sessions/routes.js";
import { activityRouter } from "./students/activity.js";
import { notificationsRouter } from "./students/notifications.js";
import { accountRouter } from "./students/account.js";
import { peopleRouter } from "./students/people.js";
import { profileRouter } from "./students/profile.js";
import { settingsRouter } from "./students/settings.js";
import { studentsRouter } from "./students/routes.js";
import { systemRouter } from "./system/index.js";
import { verificationRouter } from "./students/verification.js";

export const app = express();
// Behind a hosting proxy (Render, Railway, nginx…) set TRUST_PROXY to the number of proxies in front of the API (1 on
// Render), so rate limits and sign-in records see each visitor's own IP instead of the proxy's.
if (process.env.TRUST_PROXY) app.set("trust proxy", /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);

app.disable("x-powered-by");
app.use(securityHeaders(config.production));
app.use(cors({ origin: config.corsOrigins }));
// The profile carries the avatar as a data URL. Must come first: a body is only parsed once.
app.use("/api/students/me/profile", express.json({ limit: "300kb" }));
app.use(express.json({ limit: "20kb" }));

const api = express.Router();
api.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
// Platform settings and the rules they switch on, sign-ins, /platform/status (src/system/index.js). Keep it first.
api.use(systemRouter);
api.use("/auth", authRouter);
api.use("/auth", passwordResetRouter);
api.use("/study-rooms", studyRoomsRouter);
api.use("/sessions", sessionsRouter);
api.use("/admin/sessions", adminSessionsRouter);
api.use("/admin/study-rooms", adminStudyRoomsRouter);
api.use("/admin/academics", adminAcademicsRouter);
api.use("/catalog", catalogRouter);
api.use("/admin/students", adminStudentsRouter);
api.use("/admin/registrations", adminRegistrationsRouter);
api.use("/admin/operators", adminOperatorsRouter);
api.use("/admin/changelog", adminChangelogRouter);
api.use("/admin/announcements", adminAnnouncementsRouter);
api.use("/admin/feedback", adminFeedbackRouter);
api.use("/admin/analytics", adminAnalyticsRouter);
api.use("/announcements", studentAnnouncementsRouter);
api.use("/feedback", studentFeedbackRouter);
api.use("/operator-invitations", operatorInvitationsRouter);
api.use("/admin/reports", adminReportsRouter);
api.use("/admin/resources", adminResourcesRouter);
api.use("/reports", studentReportsRouter);
api.use("/admin", adminOverviewRouter);
api.use("/join-requests", joinRequestsRouter);
api.use("/notifications", notificationsRouter);
// Password, email, devices, export, deactivate (src/account/). Full paths under /auth and /students.
api.use(accountSecurityRouter);
api.use("/students", accountRouter);
api.use("/students", verificationRouter);
api.use("/students", attendanceRouter);
api.use("/students", profileRouter);
api.use("/students", settingsRouter);
// Suggestions, modules, friends and friend requests (students/routes.js), before peopleRouter's /students/:id routes.
// Its "approved student" check is on each of its routes, so people.js stays open to admins.
api.use("/students", studentsRouter);
api.use("/students", peopleRouter);
api.use("/", activityRouter);
app.use("/api", api);

app.use((req) => {
  throw new HttpError(404, "NOT_FOUND", `No route for ${req.method} ${req.path}`);
});
app.use(errorHandler);
