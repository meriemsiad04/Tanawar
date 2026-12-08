/**
 * Data behind the student's Activity page that had no endpoint yet (contracts: src/services/profileService.js and
 * src/services/resourcesService.js in the frontend). Read-only, from the existing tables.
 *
 *   GET /students/me/rating → { average, count, reviews: [{ id, rating, comment, author, createdAt }] }
 *       The ratings other students gave this student (table student_ratings), newest first.
 *   GET /resources → [{ id, title, kind: "pdf" | "image" | "link", module, author: { id, name }, url, sharedAt,
 *                       session: { id, title } | null }]
 *       Resources the student shared (any approved or waiting one) plus approved ones from sessions they host or
 *       joined. A file's url is the API path to download it; `author.id` is the uploader's public id.
 */
import { Router } from "express";
import { requireAuth, requireVerified } from "../auth/middleware.js";
import { query } from "../db.js";

export const activityRouter = Router();

activityRouter.get("/students/me/rating", requireAuth, requireVerified, async (req, res) => {
  const { rows } = await query(
    `select u.public_id, r.value, r.comment, r.created_at, u.full_name as author
       from student_ratings r
       join users u on u.id = r.rater_id
      where r.rated_id = $1
      order by r.created_at desc`,
    [req.user.id],
  );
  const count = rows.length;
  const average = count ? Math.round((rows.reduce((n, r) => n + r.value, 0) / count) * 10) / 10 : 0;
  res.json({
    average,
    count,
    reviews: rows.map((r) => ({
      id: r.public_id,
      rating: r.value,
      comment: r.comment ?? "",
      author: r.author,
      authorId: r.public_id,
      createdAt: r.created_at.toISOString(),
    })),
  });
});

activityRouter.get("/resources", requireAuth, requireVerified, async (req, res) => {
  const { rows } = await query(
    `select r.public_id, r.title, r.kind, r.mime_type, r.url, r.created_at,
            m.name as module, up.public_id as author_id, up.full_name as author_name,
            s.public_id as session_id, s.title as session_title
       from resources r
       join modules m on m.id = r.module_id
       join users up on up.id = r.uploader_id
       left join study_sessions s on s.id = r.session_id
      where (r.uploader_id = $1 and r.status <> 'rejected')
         or (r.status = 'approved' and s.id is not null
             and (s.host_id = $1 or exists (select 1 from session_members sm where sm.session_id = s.id and sm.user_id = $1)))
      order by r.created_at desc, r.id desc`,
    [req.user.id],
  );
  res.json(
    rows.map((r) => ({
      id: r.public_id,
      title: r.title,
      kind: r.kind === "link" ? "link" : r.mime_type?.startsWith("image/") ? "image" : "pdf",
      module: r.module,
      author: { id: r.author_id, name: r.author_name },
      url: r.kind === "link" ? r.url : `/sessions/${r.session_id}/resources/${r.public_id}/file`,
      sharedAt: r.created_at.toISOString(),
      session: r.session_id ? { id: r.session_id, title: r.session_title } : null,
    })),
  );
});
