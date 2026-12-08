/**
 * /sessions/:id/resources: the files and links shared in a session (table `resources`).
 *
 *   POST   /sessions/:id/resources                    multipart field "file", or JSON { url, name? }   → 201 the resource
 *   GET    /sessions/:id/resources/:resourceId/file   the file itself                                   → the download
 *   DELETE /sessions/:id/resources/:resourceId        host only                                         → 204
 *
 * Adding and downloading: the host and the participants (admins may download, to moderate).
 * Files are kept under UPLOAD_DIR with a random name, never in a public folder; their type comes from their first
 * bytes. The database checks the size limit and the number of resources per session (platform_settings).
 */
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { detectType } from "../auth/documents.js";
import { config } from "../config.js";
import { query, queryOne } from "../db.js";
import { hasPermission } from "../auth/middleware.js";
import { HttpError } from "../http.js";
import { findSession } from "./sessions.js";

// The largest "Maximum file size" an admin can choose (Admin > Settings); the setting itself is checked by the
// database (resources_before_insert: FILE_TOO_LARGE above platform_settings.max_upload_size_mb).
const MAX_BYTES = 50 * 1024 * 1024;
const ALLOWED = ["application/pdf", "image/png", "image/jpeg"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1, fields: 2, fieldSize: 2000 },
  defParamCharset: "utf8", // file names with accents ("Série d’exercices.pdf")
}).single("file");

const DB_ERRORS = {
  FILE_TOO_LARGE: [413, "This file is too large."],
  TOO_MANY_RESOURCES: [429, "This session already has the maximum number of resources."],
  NOT_A_PARTICIPANT: [403, "Join this session before sharing resources in it."],
};

const filePath = (storageKey) => path.join(config.uploadDir, storageKey);

/** What the frontend gets. A file's url is the API path to download it (it needs the Bearer token). */
export const publicResource = (r, sessionPublicId) => ({
  id: r.public_id,
  kind: r.kind,
  name: r.title,
  url: r.kind === "link" ? r.url : `/sessions/${sessionPublicId}/resources/${r.public_id}/file`,
});

/** The session's resources, as this viewer sees them (waiting or refused ones only to who shared them). */
export async function listResources(session, viewerId) {
  const { rows } = await query(
    `select public_id, kind, title, url from resources
      where session_id = $1 and (status = 'approved' or uploader_id = $2)
      order by created_at, id`,
    [session.id, viewerId],
  );
  return rows.map((r) => publicResource(r, session.public_id));
}

export const resourcesRouter = Router({ mergeParams: true });

/** Sets req.studySession and req.isHost. 404 unknown session. */
async function loadSession(req, res, next) {
  const session = UUID.test(req.params.id) ? await findSession(req.params.id, req.user.id) : null;
  if (!session) throw new HttpError(404, "SESSION_NOT_FOUND", "This session does not exist.");
  req.studySession = session;
  req.isHost = String(session.host_id) === String(req.user.id);
  next();
}

/** Host or participant of a session that is neither cancelled nor rejected. Checked before the upload is read. */
function assertMayShare(req, res, next) {
  if (!req.isHost && !req.studySession.is_member)
    throw new HttpError(403, "NOT_A_PARTICIPANT", DB_ERRORS.NOT_A_PARTICIPANT[1]);
  if (["cancelled", "rejected"].includes(req.studySession.status))
    throw new HttpError(409, "SESSION_NOT_OPEN", "This session is closed.");
  next();
}

const fieldError = (name, message) => new HttpError(422, "VALIDATION_ERROR", message, { fields: { [name]: message } });

function parseLink(body) {
  const url = typeof body?.url === "string" ? body.url.trim() : "";
  let valid = false;
  try {
    valid = ["http:", "https:"].includes(new URL(url).protocol) && /^https?:\/\//.test(url) && url.length <= 2000;
  } catch {
    /* not a URL */
  }
  if (!valid) throw fieldError("url", "Enter a valid link starting with https://");
  const name = (typeof body.name === "string" && body.name.trim()) || url;
  return { url, name: name.slice(0, 150) };
}

async function storeFile(file) {
  const type = file.size ? detectType(file.buffer) : null;
  if (!type || !ALLOWED.includes(type.mimeType)) throw new HttpError(415, "UNSUPPORTED_FILE", "Upload a PDF, PNG or JPG file.");
  const storageKey = `resources/${randomUUID()}.${type.ext}`;
  await mkdir(path.dirname(filePath(storageKey)), { recursive: true });
  await writeFile(filePath(storageKey), file.buffer, { mode: 0o600, flag: "wx" });
  const name = path.basename(file.originalname).trim().slice(0, 150) || `resource.${type.ext}`;
  return { storageKey, mimeType: type.mimeType, size: file.size, name };
}

resourcesRouter.post("/", loadSession, assertMayShare, upload, async (req, res) => {
  const file = req.file ? await storeFile(req.file) : null;
  const link = file ? null : parseLink(req.body);
  let row;
  try {
    row = await queryOne(
      `insert into resources (uploader_id, module_id, session_id, kind, title, storage_key, mime_type, size_bytes, url)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       returning public_id, kind, title, url`,
      [
        req.user.id, req.studySession.module_id, req.studySession.id, file ? "file" : "link", (file ?? link).name,
        file?.storageKey ?? null, file?.mimeType ?? null, file?.size ?? null, link?.url ?? null,
      ],
    );
  } catch (err) {
    if (file) await rm(filePath(file.storageKey), { force: true }); // not recorded, so don't keep it
    const known = String(err.code).startsWith("TW") && DB_ERRORS[err.message];
    if (known) throw new HttpError(known[0], err.message, known[1]);
    throw err;
  }
  res.status(201).json(publicResource(row, req.studySession.public_id));
});

const findResource = async (req) => {
  const row = UUID.test(req.params.resourceId)
    ? await queryOne(`select * from resources where public_id = $1 and session_id = $2`, [req.params.resourceId, req.studySession.id])
    : null;
  if (!row) throw new HttpError(404, "RESOURCE_NOT_FOUND", "This resource does not exist.");
  return row;
};

resourcesRouter.get("/:resourceId/file", loadSession, async (req, res, next) => {
  const admin = req.user.role === "admin";
  if (admin && !hasPermission(req.user, "resources.download")) throw new HttpError(403, "FORBIDDEN", "You don't have permission to do this.");
  if (!admin) {
    if (!req.isHost && !req.studySession.is_member)
      throw new HttpError(403, "NOT_A_PARTICIPANT", "Join this session to open its resources.");
    if (["cancelled", "rejected"].includes(req.studySession.status))
      throw new HttpError(409, "SESSION_NOT_OPEN", "This session is closed.");
  }
  const resource = await findResource(req);
  const visible = admin || resource.status === "approved" || String(resource.uploader_id) === String(req.user.id);
  if (resource.kind !== "file" || !visible) throw new HttpError(404, "RESOURCE_NOT_FOUND", "This resource does not exist.");
  res.set("X-Content-Type-Options", "nosniff");
  res.download(filePath(resource.storage_key), resource.title, { dotfiles: "allow" }, (err) => {
    if (err && !res.headersSent) next(new HttpError(404, "RESOURCE_NOT_FOUND", "This file is no longer available."));
  });
});

resourcesRouter.delete("/:resourceId", loadSession, async (req, res) => {
  if (!req.isHost) throw new HttpError(403, "NOT_SESSION_HOST", "Only the host of this session can do this.");
  const { status, ends_at: endsAt } = req.studySession;
  if (!["pending", "approved"].includes(status) || endsAt <= new Date())
    throw new HttpError(409, "SESSION_IS_CLOSED", "This session is over or cancelled, so it can't be changed.");
  const resource = await findResource(req);
  await query(`delete from resources where id = $1`, [resource.id]);
  if (resource.storage_key) await rm(filePath(resource.storage_key), { force: true });
  res.status(204).end();
});
