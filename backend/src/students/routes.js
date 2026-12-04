
/** /students/* Contract: header of src/services/profileService.js (frontend). */
import { Router } from "express";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { requireAuth, requireVerified } from "../auth/middleware.js";
import { queryOne } from "../db.js";
import { config } from "../config.js";
import { HttpError } from "../http.js";

import { getMyProfile } from "./profile.js";
import { saveMyProfile } from "./saveProfile.js";
import { getMySettings, saveMySettings } from "./settings.js";

export const studentsRouter = Router();

studentsRouter.get("/me/profile", requireAuth, requireVerified, async (req, res) => {
  res.json(await getMyProfile(req.user));
});

studentsRouter.put("/me/profile", requireAuth, requireVerified, async (req, res) => {
  res.json(await saveMyProfile(req.user, req.body));
});

studentsRouter.get("/me/settings", requireAuth, requireVerified, async (req, res) => {
  res.json(await getMySettings(req.user));
});

studentsRouter.put("/me/settings", requireAuth, requireVerified, async (req, res) => {
  res.json(await saveMySettings(req.user, req.body));
});
studentsRouter.get("/:publicId/avatar", requireAuth, requireVerified, async (req, res) => {
  const student = await queryOne(
    `select p.avatar_key
       from users u
       join user_profiles p on p.user_id = u.id
      where u.public_id = $1
        and u.role = 'student'
        and u.status = 'active'
        and u.verification_status = 'approved'
      limit 1`,
    [req.params.publicId],
  );

  if (!student?.avatar_key) {
    throw new HttpError(404, "NOT_FOUND", "Profile picture not found.");
  }

  const match = /^avatars\/[0-9a-f-]{36}\.(jpg|png|webp)$/.exec(student.avatar_key);

  if (!match) {
    throw new HttpError(404, "NOT_FOUND", "Profile picture not found.");
  }

  const filePath = path.resolve(config.uploadDir, student.avatar_key);

  try {
    const buffer = await readFile(filePath);

    const mimeTypes = {
      jpg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
    };

    res.set("X-Content-Type-Options", "nosniff");
    res.type(mimeTypes[match[1]]);
    res.send(buffer);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new HttpError(404, "NOT_FOUND", "Profile picture not found.");
    }
    throw error;
  }
});
