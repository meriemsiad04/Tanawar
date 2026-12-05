/** /students/* Contract: header of src/services/profileService.js (frontend). */
import { Router } from "express";
import bcrypt from "bcryptjs";
import { rateLimit } from "express-rate-limit";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { requireAuth, requireVerified } from "../auth/middleware.js";
import { pool, queryOne } from "../db.js";
import { config } from "../config.js";
import { HttpError } from "../http.js";

import { getMyProfile } from "./profile.js";
import { removeAvatar } from "./avatarStorage.js";
import { removeDocument } from "../auth/documents.js";
import { getStudentProfile } from "./publicProfile.js";
import { saveMyProfile } from "./saveProfile.js";
import { getMySettings, saveMySettings } from "./settings.js";
import { exportMyData } from "./exportData.js";
import { getMyModules, getSuggestedStudents, getMyFriends, sendFriendRequest } from "./social.js";
import { getMyRating, rateStudent } from "./ratings.js";

export const studentsRouter = Router();

const exportRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 3,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `user:${req.user.id}`,
  handler: (_req, res) =>
    res.status(429).json({
      code: "RATE_LIMITED",
      message: "Too many data export requests. Please try again later.",
    }),
});

studentsRouter.get("/me/profile", requireAuth, requireVerified, async (req, res) => {
  res.json(await getMyProfile(req.user));
});

studentsRouter.put("/me/profile", requireAuth, requireVerified, async (req, res) => {
  res.json(await saveMyProfile(req.user, req.body));
});

// Current student's reviews and rating statistics.
studentsRouter.get("/me/rating", requireAuth, requireVerified, async (req, res) => {
  res.json(await getMyRating(req.user));
});

studentsRouter.get("/me/settings", requireAuth, requireVerified, async (req, res) => {
  res.json(await getMySettings(req.user));
});

studentsRouter.put("/me/settings", requireAuth, requireVerified, async (req, res) => {
  res.json(await saveMySettings(req.user, req.body));
});

studentsRouter.get(
  "/me/export",
  requireAuth,
  requireVerified,
  exportRateLimit,
  async (req, res) => {
    const data = await exportMyData(req.user);

    res.setHeader(
      "Content-Disposition",
      'attachment; filename="tanawar-data.json"',
    );
    res.type("application/json").send(JSON.stringify(data, null, 2));
  },
);

studentsRouter.delete("/me", requireAuth, async (req, res) => {
  const { currentPassword, confirm } = req.body ?? {};

  if (confirm !== "DELETE") {
    throw new HttpError(
      422,
      "VALIDATION_ERROR",
      "Type DELETE to confirm.",
      { fields: { confirm: "Type DELETE in capital letters." } },
    );
  }

  // Password accounts must prove they know their current password.
  if (req.user.password_hash) {
    if (typeof currentPassword !== "string" || !currentPassword) {
      throw new HttpError(
        422,
        "VALIDATION_ERROR",
        "Some fields need your attention.",
        { fields: { currentPassword: "Enter your current password." } },
      );
    }

    const matches = await bcrypt.compare(
      currentPassword,
      req.user.password_hash,
    );

    if (!matches) {
      throw new HttpError(
        401,
        "WRONG_PASSWORD",
        "Your current password is incorrect.",
      );
    }
  }

  const client = await pool.connect();
  let storageKeys = [];

  try {
    await client.query("BEGIN");

    // This table is not covered by ON DELETE CASCADE because users are anonymised.
    await client.query(
      "DELETE FROM user_spoken_languages WHERE user_id = $1",
      [req.user.id],
    );

    const result = await client.query(
      "SELECT delete_account($1) AS storage_key",
      [req.user.id],
    );

    storageKeys = result.rows
      .map((row) => row.storage_key)
      .filter((key) => typeof key === "string");

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  // Delete physical files only after the database transaction commits.
  const cleanup = storageKeys.map((key) => {
    if (key.startsWith("avatars/") && !key.includes("..")) {
      return removeAvatar(key);
    }

    if (key.startsWith("verification/") && !key.includes("..")) {
      return removeDocument(key);
    }

    return Promise.resolve();
  });

  const cleanupResults = await Promise.allSettled(cleanup);
  cleanupResults.forEach((result) => {
    if (result.status === "rejected") {
      console.error("Account deletion file cleanup failed:", result.reason);
    }
  });

  res.status(204).end();
});

studentsRouter.get("/:publicId", requireAuth, requireVerified, async (req, res) => {
  res.json(await getStudentProfile(req.user, req.params.publicId));
});

// Add or update the signed-in student's rating for another student.
studentsRouter.put("/:publicId/rating", requireAuth, requireVerified, async (req, res) => {
  res.json(await rateStudent(req.user, req.params.publicId, req.body));
});

studentsRouter.get("/me/modules", requireAuth, requireVerified, async (req, res) => {
  res.json(await getMyModules(req.user));
});

studentsRouter.get("/me/suggestions", requireAuth, requireVerified, async (req, res) => {
  res.json(await getSuggestedStudents(req.user));
});

studentsRouter.get("/me/friends", requireAuth, requireVerified, async (req, res) => {
  res.json(await getMyFriends(req.user));
});

studentsRouter.post("/:publicId/friend-requests", requireAuth, requireVerified, async (req, res) => {
  await sendFriendRequest(req.user, req.params.publicId);
  res.status(204).end();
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

