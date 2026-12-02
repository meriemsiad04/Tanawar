/** /students/*  Contract: header of src/services/profileService.js (frontend). */
import { Router } from "express";
import { requireAuth, requireVerified } from "../auth/middleware.js";
import { getMyProfile } from "./profile.js";

export const studentsRouter = Router();

studentsRouter.get("/me/profile", requireAuth, requireVerified, async (req, res) => {
  res.json(await getMyProfile(req.user));
});
