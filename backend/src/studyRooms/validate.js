/**
 * The fields of "Open a study room" (src/Components/sharedC/CreateStudyRoomModal.jsx).
 * Same limits and messages as validateStudyRoom() in src/services/studyRoomsService.js,
 * and as the study_rooms constraints in db/migrations/001_schema.sql.
 */
import { HttpError } from "../http.js";
import { text } from "../auth/validate.js";

export const STUDY_ROOM_LIMITS = { title: { min: 3, max: 60 }, description: 140 };

// Characters, not UTF-16 units: an emoji counts as 1, like PostgreSQL's length() in the table constraints.
const length = (s) => [...s].length;

/**
 * Returns { title, module, description } trimmed, or throws 422 VALIDATION_ERROR { fields } (one message per wrong field).
 * The module is still a name here: the route turns it into an id. Times and the creator never come from the body.
 */
export function validateNewStudyRoom(body = {}) {
  const title = text(body.title).trim();
  const module = text(body.module).trim();
  const description = text(body.description).trim(); // optional: missing = ""
  const { title: limits, description: maxDescription } = STUDY_ROOM_LIMITS;

  const fields = {};
  if (length(title) < limits.min) fields.title = `Give the room a name (at least ${limits.min} characters).`;
  else if (length(title) > limits.max) fields.title = `Keep it under ${limits.max} characters.`;
  if (!module) fields.module = "Choose what this room is for.";
  if (length(description) > maxDescription) fields.description = `Keep it under ${maxDescription} characters.`;

  if (Object.keys(fields).length) throw new HttpError(422, "VALIDATION_ERROR", "Some fields need your attention.", { fields });
  return { title, module, description };
}
