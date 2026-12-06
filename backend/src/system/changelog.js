/**
 * GET /admin/changelog?q=&category=&actor=&period=1|7|30|90&page=&pageSize=
 *   → { items: [ChangeEntry], total, page, pageSize, facets: { actors: [{ id, name }] } }   newest first
 *
 * Read-only: entries are written by the actions themselves (view admin_change_log, 004_admin_system.sql).
 * There is deliberately no update or delete endpoint. Contract: docs/system-admin.md.
 */
import { Router } from "express";
import { query, queryOne } from "../db.js";
import { UUID, badRequest, iso, likePattern, oneOf, paging, text, whereBuilder } from "./common.js";

export const changelogRouter = Router();

export const CATEGORIES = ["students", "sessions", "operators", "settings"];
const PERIODS = ["1", "7", "30", "90"];
const PAGE_SIZE = 25;

const toEntry = (r) => ({
  id: r.id,
  at: iso(r.at),
  actor: { id: r.actor_public_id, name: r.actor_name },
  action: r.action,
  category: r.category,
  target: r.target_label ? { type: r.target_type, id: r.target_public_id, label: r.target_label } : null,
  reason: r.reason,
  changes: r.changes,
});

changelogRouter.get("/", async (req, res) => {
  const where = whereBuilder();

  const q = text(req.query.q).trim().slice(0, 100);
  if (q) {
    // Actor, target, reason, and the labels of changed settings ("Maintenance mode").
    where.add(
      `(c.actor_name ilike ? or c.target_label ilike ? or c.reason ilike ?
        or exists (select 1 from jsonb_array_elements(coalesce(c.changes, '[]')) e where e->>'label' ilike ?))`,
      ...Array(4).fill(likePattern(q)),
    );
  }
  const category = oneOf(req, "category", CATEGORIES);
  if (category) where.add("c.category = ?", category);
  const actor = text(req.query.actor).trim();
  if (actor) {
    if (!UUID.test(actor)) throw badRequest("actor");
    where.add("c.actor_public_id = ?", actor);
  }
  const period = oneOf(req, "period", PERIODS);
  if (period) where.add("c.at >= now() - make_interval(days => ?)", Number(period));

  const { page, pageSize, offset } = paging(req, PAGE_SIZE);
  const n = where.params.length;

  const [rows, total, actors] = await Promise.all([
    query(
      `select c.* from admin_change_log c ${where.sql()}
        order by c.at desc, c.id desc limit $${n + 1} offset $${n + 2}`,
      [...where.params, pageSize, offset],
    ),
    queryOne(`select count(*)::int as n from admin_change_log c ${where.sql()}`, where.params),
    // Everyone who ever appears in the log, for the "by" filter (not narrowed by the other filters).
    query(
      `select distinct on (actor_public_id) actor_public_id as id, actor_name as name
         from admin_change_log where actor_public_id is not null
        order by actor_public_id, at desc`,
    ),
  ]);

  res.json({
    items: rows.rows.map(toEntry),
    total: total.n,
    page,
    pageSize,
    facets: { actors: actors.rows.sort((a, b) => a.name.localeCompare(b.name)) },
  });
});
