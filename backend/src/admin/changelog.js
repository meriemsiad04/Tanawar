/**
 * GET /admin/changelog: the audit log, newest first. Read-only: nothing in the API updates or deletes an entry.
 * Contract: docs/system-admin.md.
 */
import { Router } from "express";
import { query, queryOne } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requirePermission } from "../auth/middleware.js";
import { text } from "../auth/validate.js";

export const adminChangelogRouter = Router();

const CATEGORIES = ["students", "sessions", "operators", "settings", "announcements", "feedback", "analytics"];
const PERIODS = ["1", "7", "30", "90"];
const MAX_PAGE_SIZE = 100;
const positive = (value, fallback) => {
  const n = Number.parseInt(text(value), 10);
  return n > 0 && n < 1_000_000 ? n : fallback;
};

adminChangelogRouter.get("/", requireAuth, requirePermission("changelog.view"), async (req, res) => {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll("?", `$${params.length}`));
  };
  const q = text(req.query.q).trim().slice(0, 100);
  if (q) {
    add(
      `(l.actor_name ilike ? or l.target_label ilike ? or l.reason ilike ?
        or exists (select 1 from jsonb_array_elements(coalesce(l.changes, '[]')) c where c->>'label' ilike ?))`,
      `%${q.replace(/[\\%_]/g, "\\$&")}%`,
    );
  }
  const category = text(req.query.category);
  if (category) {
    if (!CATEGORIES.includes(category)) throw new HttpError(400, "BAD_REQUEST", 'Unknown value for "category".');
    add("l.category = ?", category);
  }
  const period = text(req.query.period);
  if (period) {
    if (!PERIODS.includes(period)) throw new HttpError(400, "BAD_REQUEST", 'Unknown value for "period".');
    add("l.at >= now() - make_interval(days => ?::int)", period);
  }
  const actor = text(req.query.actor);
  if (actor) add("l.actor_id = (select id from users where public_id::text = ?)", actor);

  const page = positive(req.query.page, 1);
  const pageSize = Math.min(positive(req.query.pageSize, 25), MAX_PAGE_SIZE);
  const sql = where.length ? `where ${where.join(" and ")}` : "";
  const [rows, total, actors] = await Promise.all([
    query(
      `select l.id::text as id, l.at, l.action, l.category, l.reason, l.changes,
              l.actor_name as "actorName", a.public_id as "actorId",
              l.target_type as "targetType", l.target_id as "targetId", l.target_label as "targetLabel"
         from admin_audit_log l left join users a on a.id = l.actor_id
         ${sql} order by l.at desc, l.id desc limit $${params.length + 1} offset $${params.length + 2}`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    queryOne(`select count(*)::int as n from admin_audit_log l ${sql}`, params),
    query(`select distinct a.public_id as id, a.full_name as name from admin_audit_log l join users a on a.id = l.actor_id order by 2`),
  ]);
  res.json({
    items: rows.rows.map((r) => ({
      id: r.id,
      at: r.at,
      actor: { id: r.actorId, name: r.actorName },
      action: r.action,
      category: r.category,
      target: r.targetLabel ? { type: r.targetType, id: r.targetId, label: r.targetLabel } : null,
      reason: r.reason,
      changes: r.changes,
    })),
    total: total.n,
    page,
    pageSize,
    facets: { actors: actors.rows },
  });
});
