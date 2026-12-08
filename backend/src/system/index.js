/**
 * Platform settings and the rules they switch on: one router mounted at the top of /api (src/app.js).
 * Operators, invitations, roles/permissions and the change log are in src/admin/ (operators.js, permissions.js,
 * changelog.js, audit.js); this folder only adds what those don't cover. Spec: docs/system-admin.md.
 *
 *   every /api request   platformGuards  (maintenance mode, registration closed, session caps, Study With Me off)
 *   /admin/settings      platform settings (read: any operator, change: super admin)
 *   /admin/logins        sign-ins and forced sign-out (students.manage; other operators' sign-ins: super admin)
 *   /platform/status     maintenance and registration status (public)
 */
import { Router } from "express";
import { platformGuards } from "./enforce.js";
import { loginsRouter } from "./logins.js";
import { platformRouter, settingsRouter } from "./settings.js";

export const systemRouter = Router();

systemRouter.use(platformGuards);
systemRouter.use("/admin/settings", settingsRouter);
systemRouter.use("/admin/logins", loginsRouter);
systemRouter.use("/platform", platformRouter);
