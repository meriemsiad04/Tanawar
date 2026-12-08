import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { detectType } from "../auth/documents.js";
import { config } from "../config.js";
import { query, queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { getStudentProfile } from "./profile.js";
import { findClassroom } from "./data.js";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED = ["application/pdf", "image/png", "image/jpeg"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_BYTES,
    files: 1,
    fields: 2,
    fieldSize: 2000,
  },
  defParamCharset: "utf8",
}).single("file");

const filePath = (storageKey) => path.join(config.uploadDir, storageKey);

export const publicClassroomResource = (resource, classroomPublicId) => ({
  id: resource.public_id,
  kind: resource.kind,
  name: resource.title,
  url:
    resource.kind === "link"
      ? resource.url
      : `/classrooms/${classroomPublicId}/resources/${resource.public_id}/file`,
});

export async function listClassroomResources(classroom) {
  const { rows } = await query(
    `select public_id, kind, title, url
       from classroom_resources
      where classroom_id = $1
      order by created_at, id`,
    [classroom.id],
  );

  return rows.map((resource) =>
    publicClassroomResource(resource, classroom.public_id),
  );
}

export const classroomResourcesRouter = Router({ mergeParams: true });

async function loadClassroom(req, res, next) {
  const profile = await getStudentProfile(req.user.id);

  const classroom = UUID.test(req.params.id)
    ? await findClassroom(req.params.id, profile, req.user.id)
    : null;

  if (!classroom) {
    throw new HttpError(
      404,
      "CLASSROOM_NOT_FOUND",
      "This classroom does not exist.",
    );
  }

  req.studyClassroom = classroom;
  req.isClassroomHost =
    String(classroom.host_id) === String(req.user.id);

  next();
}

function assertInside(req, res, next) {
  if (!req.isClassroomHost && !req.studyClassroom.is_member) {
    throw new HttpError(
      403,
      "NOT_A_CLASSROOM_MEMBER",
      "Join this classroom before accessing its resources.",
    );
  }

  next();
}

const fieldError = (name, message) =>
  new HttpError(422, "VALIDATION_ERROR", message, {
    fields: { [name]: message },
  });

function parseLink(body) {
  const url = typeof body?.url === "string" ? body.url.trim() : "";

  let valid = false;

  try {
    const parsed = new URL(url);
    valid =
      ["http:", "https:"].includes(parsed.protocol) &&
      /^https?:\/\//i.test(url) &&
      url.length <= 2000;
  } catch {
    // Invalid URL.
  }

  if (!valid) {
    throw fieldError("url", "Enter a valid link starting with https://");
  }

  const name =
    (typeof body.name === "string" && body.name.trim()) || url;

  return {
    url,
    name: name.slice(0, 150),
  };
}

async function storeFile(file) {
  const type = file.size ? detectType(file.buffer) : null;

  if (!type || !ALLOWED.includes(type.mimeType)) {
    throw new HttpError(
      415,
      "UNSUPPORTED_FILE",
      "Upload a PDF, PNG or JPG file.",
    );
  }

  const storageKey = `classrooms/${randomUUID()}.${type.ext}`;

  await mkdir(path.dirname(filePath(storageKey)), {
    recursive: true,
  });

  await writeFile(filePath(storageKey), file.buffer, {
    mode: 0o600,
    flag: "wx",
  });

  const name =
    path.basename(file.originalname).trim().slice(0, 150) ||
    `resource.${type.ext}`;

  return {
    storageKey,
    mimeType: type.mimeType,
    size: file.size,
    name,
  };
}

async function findResource(req) {
  const resource = UUID.test(req.params.resourceId)
    ? await queryOne(
        `select *
           from classroom_resources
          where public_id = $1
            and classroom_id = $2`,
        [req.params.resourceId, req.studyClassroom.id],
      )
    : null;

  if (!resource) {
    throw new HttpError(
      404,
      "RESOURCE_NOT_FOUND",
      "This resource does not exist.",
    );
  }

  return resource;
}

// Add a file or a link. Only the host and joined students can share.
classroomResourcesRouter.post(
  "/",
  loadClassroom,
  assertInside,
  upload,
  async (req, res) => {
    if (req.studyClassroom.status === "finished") {
      throw new HttpError(
        409,
        "CLASSROOM_FINISHED",
        "Resources cannot be added to a finished classroom.",
      );
    }

    const file = req.file ? await storeFile(req.file) : null;
    const link = file ? null : parseLink(req.body);

    let resource;

    try {
      resource = await queryOne(
        `insert into classroom_resources
          (classroom_id, uploader_id, kind, title,
           storage_key, mime_type, size_bytes, url)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         returning public_id, kind, title, url`,
        [
          req.studyClassroom.id,
          req.user.id,
          file ? "file" : "link",
          (file ?? link).name,
          file?.storageKey ?? null,
          file?.mimeType ?? null,
          file?.size ?? null,
          link?.url ?? null,
        ],
      );
    } catch (error) {
      if (file) {
        await rm(filePath(file.storageKey), { force: true });
      }
      throw error;
    }

    res
      .status(201)
      .json(
        publicClassroomResource(
          resource,
          req.studyClassroom.public_id,
        ),
      );
  },
);

// Download a file. Resources remain readable after the classroom ends.
classroomResourcesRouter.get(
  "/:resourceId/file",
  loadClassroom,
  assertInside,
  async (req, res, next) => {
    const resource = await findResource(req);

    if (resource.kind !== "file") {
      throw new HttpError(
        404,
        "RESOURCE_NOT_FOUND",
        "This file does not exist.",
      );
    }

    res.set("X-Content-Type-Options", "nosniff");

    res.download(
      filePath(resource.storage_key),
      resource.title,
      { dotfiles: "allow" },
      (error) => {
        if (error && !res.headersSent) {
          next(
            new HttpError(
              404,
              "RESOURCE_NOT_FOUND",
              "This file is no longer available.",
            ),
          );
        }
      },
    );
  },
);

// Only the host can delete a resource.
classroomResourcesRouter.delete(
  "/:resourceId",
  loadClassroom,
  async (req, res) => {
    if (!req.isClassroomHost) {
      throw new HttpError(
        403,
        "NOT_CLASSROOM_HOST",
        "Only the classroom host can delete resources.",
      );
    }

    const resource = await findResource(req);

    await query(
      `delete from classroom_resources where id = $1`,
      [resource.id],
    );

    if (resource.storage_key) {
      await rm(filePath(resource.storage_key), { force: true });
    }

    res.status(204).end();
  },
);
