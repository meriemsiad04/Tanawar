/**
 * Makes ONE existing account the super admin (the only one). Run once, after migration 005:
 *   npm run make-super-admin -- 31290314
 * The account must already exist (matricule). It becomes an operator with every permission and loses its student
 * role, so it signs in to the admin area. Refuses to run if a super admin already exists.
 */
import { pool, transaction } from "../src/db.js";

const matricule = process.argv[2];
if (!/^\d{8,14}$/.test(matricule ?? "")) {
  console.error("Usage: npm run make-super-admin -- <matricule>");
  process.exit(1);
}

try {
  const name = await transaction(async (db) => {
    const existing = (await db.query("select u.full_name from operators o join users u on u.id = o.user_id where o.role = 'super_admin'")).rows[0];
    if (existing) throw new Error(`There is already a super admin (${existing.full_name}). Nothing changed.`);
    const user = (await db.query("select id, full_name, role from users where matricule = $1 and deleted_at is null for update", [matricule])).rows[0];
    if (!user) throw new Error(`No account with matricule ${matricule}.`);
    await db.query("update users set role = 'admin', verification_status = 'approved' where id = $1", [user.id]);
    await db.query(
      `insert into operators (user_id, role, status, activated_at) values ($1, 'super_admin', 'active', now())
       on conflict (user_id) do update set role = 'super_admin', status = 'active', permissions = '{}'`,
      [user.id],
    );
    await db.query(
      `insert into admin_audit_log (actor_id, actor_name, action, category, target_type, target_id, target_label)
       values ($1, $2, 'operator_activated', 'operators', 'operator', $3, $2)`,
      [user.id, user.full_name, String(user.id)],
    );
    return user.full_name;
  });
  console.log(`${name} is now the super admin. Sign in with matricule ${matricule} and the same password as before.`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
