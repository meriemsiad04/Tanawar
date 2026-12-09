/**
 * Creates the first operator account, the super admin, on a NEW database (production has no seed.sql):
 *   ADMIN_MATRICULE=100000000001 ADMIN_NAME="Administrateur TANAWAR" ADMIN_EMAIL=admin@example.com \
 *   ADMIN_PASSWORD='a long password' DATABASE_URL=... node scripts/create-admin.js
 * Refuses to run if a super admin already exists. Sign in with the matricule and the password; change it in Settings.
 */
import bcrypt from "bcryptjs";
import { pool, transaction } from "../src/db.js";
import { passwordProblem } from "../src/auth/validate.js";

const { ADMIN_MATRICULE: matricule, ADMIN_NAME: name, ADMIN_EMAIL: email, ADMIN_PASSWORD: password } = process.env;
try {
  if (!/^\d{8,14}$/.test(matricule ?? "")) throw new Error("ADMIN_MATRICULE: 8 to 14 digits.");
  if (!name || name.trim().split(/\s+/).length < 2) throw new Error("ADMIN_NAME: a first and last name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email ?? "")) throw new Error("ADMIN_EMAIL: a valid e-mail address.");
  const problem = passwordProblem(password ?? "");
  if (problem) throw new Error(`ADMIN_PASSWORD: ${problem}`);
  const hash = await bcrypt.hash(password, 12);
  await transaction(async (db) => {
    if ((await db.query("select 1 from operators where role = 'super_admin'")).rowCount) throw new Error("There is already a super admin. Nothing changed.");
    const { id } = (
      await db.query(
        `insert into users (email, full_name, matricule, password_hash, role, verification_status, email_verified_at)
         values ($1, $2, $3, $4, 'admin', 'approved', now()) returning id`,
        [email.trim().toLowerCase(), name.trim(), matricule, hash],
      )
    ).rows[0];
    await db.query("insert into user_settings (user_id) values ($1)", [id]);
    await db.query("insert into operators (user_id, role, status, activated_at) values ($1, 'super_admin', 'active', now())", [id]);
  });
  console.log(`${name.trim()} is the super admin. Sign in with matricule ${matricule}.`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
