/**
 * Admin: resources shared in sessions (files and links). Review the ones waiting for approval (when Admin > Settings >
 * "Review resources before publishing" is on), and take down anything inappropriate.
 *
 *   GET    /admin/resources?status=pending|approved|rejected&kind=file|link&reported=true&q=&page=&pageSize=
 *          → { items: [Resource], total, page, pageSize, counts: { pending, approved, rejected } }      sessions.view
 *          Resource = { id, title, description, kind, mimeType, sizeBytes, url (link) | downloadPath (file), status,
 *                       rejectionReason, createdAt, reviewedAt, reviewedBy, openReports,
 *                       uploader: { id, fullName, matricule }, session: { id, title } | null, module }
 *   POST   /admin/resources/:id/approve           → 204   pending only                               sessions.moderate
 *   POST   /admin/resources/:id/reject { reason } → 204   pending only (the uploader sees the reason)  sessions.moderate
 *   DELETE /admin/resources/:id { reason }        → 204   removes it and its file for good           sessions.moderate
 * 409 INVALID_TRANSITION when it isn't pending anymore. Every decision is in the change log.
 * Files are downloaded with the session route (GET /sessions/:id/resources/:rid/file, permission resources.download).
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import { config } from "../config.js";
import { query, queryOne, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requirePermission } from "../auth/middleware.js";
import { text } from "../auth/validate.js";
import { audit } from "../admin/audit.js";

export const adminResourcesRouter = Router();
const view = [requireAuth, requirePermission("sessions.view", "resources.download")];
const moderate = [requireAuth, requirePermission("sessions.moderate")];

const STATUSES = ["pending", "approved", "rejected"];
const KINDS = ["file", "link"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FROM = `
  from resources x
  join users u on u.id = x.uploader_id
  join modules m on m.id = x.module_id
  left join study_sessions s on s.id = x.session_id
  left join users rv on rv.id = x.reviewed_by`;

const COLUMNS = `x.*, u.public_id as uploader_public_id, u.full_name as uploader_name, u.matricule as uploader_matricule,
  m.name as module_name, s.public_id as session_public_id, s.title as session_title, rv.full_name as reviewer_name,
  (select count(*)::int from reports r where r.resource_id = x.id and r.status = 'open') as open_reports`;

const shape = (r) => ({
  id: r.public_id,
  title: r.title,
  description: r.description,
  kind: r.kind,
  mimeType: r.mime_type,
  sizeBytes: r.size_bytes == null ? null : Number(r.size_bytes),
  url: r.kind === "link" ? r.url : null,
  downloadPath: r.kind === "file" && r.session_public_id ? `/sessions/${r.session_public_id}/resources/${r.public_id}/file` : null,
  status: r.status,
  rejectionReason: r.rejection_reason,
  createdAt: r.created_at.toISOString(),
  reviewedAt: r.reviewed_at?.toISOString() ?? null,
  reviewedBy: r.reviewer_name,
  openReports: r.open_reports,
  uploader: { id: r.uploader_public_id, fullName: r.uploader_name, matricule: r.uploader_matricule },
  session: r.session_public_id ? { id: r.session_public_id, title: r.session_title } : null,
  module: r.module_name,
});

adminResourcesRouter.get("/", view, async (req, res) => {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll("?", `$${params.length}`));
  };
  const pick = (name, allowed) => {
    const v = text(req.query[name]);
    if (v && !allowed.includes(v)) throw new HttpError(400, "BAD_REQUEST", `Unknown value for "${name}".`);
    return v;
  };
  const kind = pick("kind", KINDS);
  if (kind) add("x.kind::text = ?", kind);
  if (pick("reported", ["true"])) where.push("exists (select 1 from reports r where r.resource_id = x.id and r.status = 'open')");
  const q = text(req.query.q).trim().slice(0, 100);
  if (q) add("(x.title ilike ? or u.full_name ilike ? or u.matricule ilike ? or m.name ilike ? or s.title ilike ?)", `%${q.replace(/[\\%_]/g, "\\$&")}%`);
  const countsWhere = where.length ? `where ${where.join(" and ")}` : "";
  const countsParams = [...params];
  const status = pick("status", STATUSES);
  if (status) add("x.status::text = ?", status);

  const positive = (v, fallback) => (/^[1-9]\d{0,5}$/.test(text(v)) ? Number(v) : fallback);
  const page = positive(req.query.page, 1);
  const pageSize = Math.min(positive(req.query.pageSize, 20), 100);
  const sql = where.length ? `where ${where.join(" and ")}` : "";
  const [rows, total, counts] = await Promise.all([
    query(
      `select ${COLUMNS} ${FROM} ${sql} order by (x.status = 'pending') desc, x.created_at desc, x.id desc
        limit $${params.length + 1} offset $${params.length + 2}`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    queryOne(`select count(*)::int as n ${FROM} ${sql}`, params),
    query(`select x.status::text as status, count(*)::int as n ${FROM} ${countsWhere} group by 1`, countsParams),
  ]);
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const c of counts.rows) byStatus[c.status] = c.n;
  res.json({ items: rows.rows.map(shape), total: total.n, page, pageSize, counts: byStatus });
});

/** Locks the resource of the URL inside `db`'s transaction. 404 if it doesn't exist. */
async function lock(db, id) {
  const row = UUID.test(id) ? (await db.query(`select ${COLUMNS} ${FROM} where x.public_id = $1 for update of x`, [id])).rows[0] : null;
  if (!row) throw new HttpError(404, "RESOURCE_NOT_FOUND", "This resource does not exist.");
  return row;
}
const target = (r) => ({ type: "resource", id: r.public_id, label: r.title });
const readReason = (req, min) => {
  const reason = text(req.body?.reason).trim();
  if (reason.length < min || reason.length > 500) {
    throw new HttpError(422, "REASON_REQUIRED", `Give a reason of ${min} to 500 characters.`, { fields: { reason: `${min} to 500 characters.` } });
  }
  return reason;
};

async function review(req, res, approve) {
  const reason = approve ? null : readReason(req, 3);
  await transaction(async (db) => {
    const r = await lock(db, req.params.id);
    if (r.status !== "pending") throw new HttpError(409, "INVALID_TRANSITION", `This resource is already ${r.status}.`);
    await db.query(
      `update resources set status = $2::review_status, reviewed_by = $3, reviewed_at = now(), rejection_reason = $4, updated_at = now()
        where id = $1`,
      [r.id, approve ? "approved" : "rejected", req.user.id, reason],
    );
    await audit(db, req.user, { action: approve ? "resource_approved" : "resource_rejected", category: "sessions", target: target(r), reason });
  });
  res.status(204).end();
}
adminResourcesRouter.post("/:id/approve", moderate, (req, res) => review(req, res, true));
adminResourcesRouter.post("/:id/reject", moderate, (req, res) => review(req, res, false));

adminResourcesRouter.delete("/:id", moderate, async (req, res) => {
  const reason = readReason(req, 10);
  const storageKey = await transaction(async (db) => {
    const r = await lock(db, req.params.id);
    // Reports about it are closed with it (they cascade): record that it was handled by removing it.
    await db.query(
      `update reports set status = 'resolved', handled_by = $2, handled_at = now(), resolution_note = 'The resource was removed.'
        where resource_id = $1 and status = 'open'`,
      [r.id, req.user.id],
    );
    await db.query("delete from resources where id = $1", [r.id]);
    await audit(db, req.user, { action: "resource_removed", category: "sessions", target: target(r), reason });
    return r.storage_key;
  });
  // After the commit: a file that can't be deleted must not undo the removal.
  if (storageKey && !storageKey.includes("..")) await rm(path.join(config.uploadDir, storageKey), { force: true }).catch(console.error);
  res.status(204).end();
});
