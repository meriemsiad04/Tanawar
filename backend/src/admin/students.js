/**
 * /admin/students: the directory behind the admin Students page, one student's profile, and the account
 * actions (add, suspend, ban, reinstate, delete).
 * Contract: docs/student-management.md.
 */
import bcrypt from "bcryptjs";
import { Router } from "express";
import { query, queryOne, transaction } from "../db.js";
import { HttpError } from "../http.js";
import { requireAuth, requirePermission } from "../auth/middleware.js";
import { newPassword } from "../auth/password.js";
import { text, validateNewStudent } from "../auth/validate.js";
import { deleteStudent } from "../students/account.js";

export const adminStudentsRouter = Router();
// Any right over students lets an admin read the directory; each action then needs its own.
const canView = [requireAuth, requirePermission("registrations", "add_students", "accounts", "delete_students")];

const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The three tabs, one per verification status. */
const TABS = ["pending", "rejected", "approved"];

/** A self-deactivated account is still "active" for admin purposes. */
const ACCOUNT = "case when u.status in ('suspended', 'banned') then u.status::text else 'active' end";
const ACCOUNTS = ["active", "suspended", "banned"];

/** Every student with their latest submission (none for accounts imported from the class list). */
const FROM = `from users u
  left join user_profiles p on p.user_id = u.id
  left join departments d on d.id = p.department_id
  left join faculties f on f.id = d.faculty_id
  left join lateral (
    select * from verification_submissions s where s.user_id = u.id order by s.submitted_at desc, s.id desc limit 1
  ) v on true
 where u.role = 'student' and u.deleted_at is null`;

const COLUMNS = `u.public_id as id, u.full_name as "fullName", u.email, u.matricule,
  f.name as faculty, d.name as department, p.level::text as level,
  u.verification_status as "verificationStatus", ${ACCOUNT} as "accountStatus", u.created_at as "registeredAt"`;

const SORTS = { name: "lower(u.full_name)", registeredAt: "u.created_at" };

const badRequest = (name) => new HttpError(400, "BAD_REQUEST", `Unknown value for "${name}".`);

/** An optional query parameter that must be one of `allowed`. */
function oneOf(req, name, allowed) {
  const value = text(req.query[name]);
  if (value && !allowed.includes(value)) throw badRequest(name);
  return value;
}

const positive = (value, fallback) => {
  const n = Number.parseInt(text(value), 10);
  return n > 0 && n < 1_000_000 ? n : fallback;
};

adminStudentsRouter.get("/", canView, async (req, res) => {
  const params = [];
  const where = [];
  const filter = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll("?", `$${params.length}`));
  };

  const q = text(req.query.q).trim().slice(0, 100);
  // The search text is matched literally: % and _ are not wildcards.
  if (q) filter("(u.full_name ilike ? or u.email ilike ? or u.matricule like ?)", `%${q.replace(/[\\%_]/g, "\\$&")}%`);
  const tab = oneOf(req, "verification", TABS);
  if (tab) filter("u.verification_status::text = ?", tab);
  const status = oneOf(req, "status", ACCOUNTS);
  if (status) filter(`${ACCOUNT} = ?`, status);
  if (text(req.query.faculty)) filter("f.name = ?", text(req.query.faculty));
  if (text(req.query.department)) filter("d.name = ?", text(req.query.department));
  if (text(req.query.level)) filter("p.level::text = ?", text(req.query.level));

  const sort = SORTS[oneOf(req, "sort", Object.keys(SORTS)) || "registeredAt"];
  const order = oneOf(req, "order", ["asc", "desc"]) || "desc";
  const page = positive(req.query.page, 1);
  const pageSize = Math.min(positive(req.query.pageSize, PAGE_SIZE), MAX_PAGE_SIZE);
  const matching = `${FROM} ${where.map((w) => `and ${w}`).join(" ")}`;

  const [rows, total, counts, facets] = await Promise.all([
    // `sort` and `order` come from the fixed lists above.
    query(
      `select ${COLUMNS} ${matching} order by ${sort} ${order}, lower(u.full_name), u.id
        limit $${params.length + 1} offset $${params.length + 2}`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    queryOne(`select count(*)::int as n ${matching}`, params),
    // The tab badges count everyone: search and filters don't change them.
    query(`select u.verification_status::text as tab, count(*)::int as n ${FROM} group by 1`),
    queryOne(
      `select coalesce(array_agg(distinct f.name) filter (where f.name is not null), '{}') as faculties,
              coalesce(array_agg(distinct d.name) filter (where d.name is not null), '{}') as departments,
              coalesce(array_agg(distinct p.level::text) filter (where p.level is not null), '{}') as levels
         ${FROM}`,
    ),
  ]);

  res.json({
    items: rows.rows,
    total: total.n,
    page,
    pageSize,
    counts: { ...Object.fromEntries(TABS.map((t) => [t, 0])), ...Object.fromEntries(counts.rows.map((c) => [c.tab, c.n])) },
    facets,
  });
});

adminStudentsRouter.get("/:id", canView, async (req, res) => {
  const notFound = new HttpError(404, "STUDENT_NOT_FOUND", "Student not found.");
  if (!UUID.test(req.params.id)) throw notFound;
  const student = await queryOne(
    `select ${COLUMNS}, u.id as "internalId", u.auth_provider as "authProvider", u.status = 'deactivated' as deactivated
       ${FROM} and u.public_id = $1`,
    [req.params.id],
  );
  if (!student) throw notFound;
  const { internalId, ...summary } = student;

  const [submissions, stats, sanctions] = await Promise.all([
    query(
      `select s.id::text as id, s.document_type as "documentType", s.status, s.submitted_at as "submittedAt", s.reviewed_at as "reviewedAt", s.rejection_reason as "rejectionReason",
              r.full_name as "reviewedBy"
         from verification_submissions s left join users r on r.id = s.reviewed_by
        where s.user_id = $1 order by s.submitted_at desc, s.id desc`,
      [internalId],
    ),
    queryOne(
      `select (select count(*)::int from study_sessions where host_id = $1) as "sessionsCreated",
              (select count(*)::int from session_members where user_id = $1) as "sessionsJoined",
              (select count(*)::int from resources where uploader_id = $1) as "resourcesUploaded"`,
      [internalId],
    ),
    query(
      `select s.id::text as id, s.type, s.reason, s.created_at as at, a.full_name as by
         from user_sanctions s left join users a on a.id = s.issued_by
        where s.user_id = $1 order by s.created_at, s.id`,
      [internalId],
    ),
  ]);

  const latest = submissions.rows[0];
  const blocked = summary.accountStatus !== "active" ? sanctions.rows.at(-1) : null;
  const reviews = submissions.rows
    .filter((s) => s.reviewedAt)
    .map((s) => ({
      id: `review-${s.id}`,
      action: s.status === "approved" ? "verification_approved" : "verification_rejected",
      reason: s.rejectionReason,
      by: s.reviewedBy,
      at: s.reviewedAt,
    }));
  // Oldest first, so a "lift" knows whether it ended a ban or a suspension.
  const account = sanctions.rows.map((s, i) => ({
    id: `sanction-${s.id}`,
    action:
      s.type === "ban" ? "banned"
      : s.type === "suspension" ? "suspended"
      : s.type === "lift" ? (sanctions.rows[i - 1]?.type === "ban" ? "unbanned" : "reinstated")
      : s.type,
    reason: s.reason,
    by: s.by,
    at: s.at,
  }));
  res.json({
    ...summary,
    registrationId: latest?.id ?? null,
    verification: latest ? { ...latest, attempts: submissions.rows.length } : null,
    submissions: submissions.rows,
    accountStatusReason: blocked?.reason ?? null,
    accountStatusChangedAt: blocked?.at ?? null,
    accountStatusChangedBy: blocked?.by ?? null,
    // Reports and Study With Me have no API yet: null = "not available", never 0.
    stats: { ...stats, reportsAgainst: null, reportsFiled: null, study: null },
    moderation: [...reviews, ...account].sort((a, b) => b.at - a.at),
  });
});

/* ───────────── Adding a student by hand ───────────── */

const TAKEN = {
  users_matricule_uk: ["MATRICULE_TAKEN", "matricule", "This matricule is already registered."],
  users_email_uk: ["EMAIL_TAKEN", "email", "This email is already registered."],
};

/**
 * The account is verified at once (the admin vouches for the student, so there is no document). The random
 * first password is only in this answer: the database keeps its hash. A banned account still holds its
 * matricule and e-mail, so it can't be added again.
 */
adminStudentsRouter.post("/", requireAuth, requirePermission("add_students"), async (req, res) => {
  const { fullName, matricule, email } = validateNewStudent(req.body ?? {});
  const password = newPassword();
  const hash = await bcrypt.hash(password, 12); // same cost as sign-up; outside the transaction, it is slow
  let id;
  try {
    id = await transaction(async (db) => {
      const { rows } = await db.query(
        `insert into users (email, full_name, matricule, password_hash, verification_status)
         values ($1, $2, $3, $4, 'approved') returning id, public_id`,
        [email, fullName, matricule, hash],
      );
      await db.query("insert into user_settings (user_id) values ($1)", [rows[0].id]);
      return rows[0].public_id;
    });
  } catch (err) {
    const taken = TAKEN[err.constraint];
    if (!taken) throw err;
    const [code, field, message] = taken;
    throw new HttpError(409, code, message, { fields: { [field]: message } });
  }
  res.status(201).json({ id, password });
});

/* ───────────── Account actions ───────────── */

const REASON_MIN = 10;

/** A self-deactivated account counts as active here, like in the directory. */
const ACTIONS = {
  suspend: { from: ["active", "deactivated"], to: "suspended", sanction: "suspension" },
  ban: { from: ["active", "deactivated", "suspended"], to: "banned", sanction: "ban" },
  reinstate: { from: ["suspended", "banned"], to: "active", sanction: "lift" },
};

/** The student's internal id, or 404. Admins are never found here. */
async function studentId(publicId) {
  const found = UUID.test(publicId)
    && (await queryOne("select id from users where public_id = $1 and role = 'student' and deleted_at is null", [publicId]));
  if (!found) throw new HttpError(404, "STUDENT_NOT_FOUND", "Student not found.");
  return found.id;
}

for (const [name, action] of Object.entries(ACTIONS)) {
  // A blocked student's requests are refused from now on (assertNotBlocked), and their account keeps
  // its matricule and e-mail, so they can't register again.
  adminStudentsRouter.post(`/:id/${name}`, requireAuth, requirePermission("accounts"), async (req, res) => {
    let reason = text(req.body?.reason).trim().slice(0, 500);
    if (name !== "reinstate" && reason.length < REASON_MIN) {
      throw new HttpError(422, "REASON_REQUIRED", `Give a reason of at least ${REASON_MIN} characters.`);
    }
    if (reason.length < 3) reason = "Reinstated by an admin."; // optional, but the history needs a line
    const id = await studentId(req.params.id);
    await transaction(async (db) => {
      const changed = await db.query(
        "update users set status = $2::user_status where id = $1 and deleted_at is null and status::text = any($3)",
        [id, action.to, action.from],
      );
      if (!changed.rowCount) throw new HttpError(409, "INVALID_TRANSITION", "This account's status has changed. Refresh to see it.");
      await db.query(
        `insert into user_sanctions (user_id, issued_by, type, reason, ends_at)
         values ($1, $2, $3::sanction_type, $4, case when $3 = 'suspension' then 'infinity'::timestamptz end)`,
        [id, req.user.id, action.sanction, reason],
      );
    });
    res.status(204).end();
  });
}

adminStudentsRouter.delete("/:id", requireAuth, requirePermission("delete_students"), async (req, res) => {
  await deleteStudent(await studentId(req.params.id));
  res.status(204).end();
});
