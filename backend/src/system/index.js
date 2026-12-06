/**
 * The admin "System" area and the platform-wide rules: one router mounted at the top of /api (src/app.js).
 * Spec and backend notes: docs/system-admin.md ("Backend (built)").
 *
 *   every /api request   platformGuards  (maintenance mode, registration closed, session caps, Study With Me off)
 *   every /admin/*       adminRules      (operator role → permission; also protects src/admin and src/sessions/admin)
 *   /admin/changelog     read-only change log with filters
 *   /admin/operators     operators and invitations
 *   /admin/settings      platform settings
 *   /admin/logins        sign-ins and forced sign-out
 *   /operator-invitations  accept an invitation (public)
 *   /platform/status     maintenance and registration status (public)
 */
import { Router } from "express";
import { changelogRouter } from "./changelog.js";
import { platformGuards } from "./enforce.js";
import { invitationsRouter } from "./invitations.js";
import { loginsRouter } from "./logins.js";
import { operatorsRouter } from "./operators.js";
import { adminRules } from "./permissions.js";
import { platformRouter, settingsRouter } from "./settings.js";

export const systemRouter = Router();

systemRouter.use(platformGuards);
systemRouter.use("/admin", adminRules);
systemRouter.use("/admin/changelog", changelogRouter);
systemRouter.use("/admin/operators", operatorsRouter);
systemRouter.use("/admin/settings", settingsRouter);
systemRouter.use("/admin/logins", loginsRouter);
systemRouter.use("/operator-invitations", invitationsRouter);
systemRouter.use("/platform", platformRouter);
