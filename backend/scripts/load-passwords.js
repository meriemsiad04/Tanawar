/**
 * Creates already-approved student accounts from a passwords CSV (matricule,name,email,password),
 * keeping the passwords in that file instead of generating new ones.
 *
 *   npm run load-passwords -- --check            validate the file, without touching the database
 *   npm run load-passwords                       create the accounts (needs DATABASE_URL in .env)
 *   npm run load-passwords -- path/to/file.csv   use another file (default: newest private/passwords-*.csv)
 *
 * Safe to run again: existing matricules/e-mails are skipped (their password is not changed).
 * The file holds plain passwords: keep it in backend/private/ (git-ignored).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "private");
const MATRICULE = /^\d{8,14}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const arg = process.argv.slice(2).find((a) => !a.startsWith("--"));
const file =
  arg ??
  path.join(DIR, readdirSync(DIR).filter((f) => /^passwords-.*\.csv$/.test(f)).sort().at(-1) ?? "");
if (!existsSync(file) || !file.endsWith(".csv")) throw new Error("No passwords CSV found (put it in backend/private/).");

const rows = readFileSync(file, "utf8").replace(/^﻿/, "").split(/\r?\n/).filter(Boolean).slice(1);
const students = [];
const problems = [];
const seenM = new Set();
const seenE = new Set();
rows.forEach((line, i) => {
  // name never contains a comma here; the password is everything after the third comma.
  const [matricule, fullName, email, ...rest] = line.split(",");
  const password = rest.join(",");
  const at = `line ${i + 2}`;
  if (!MATRICULE.test(matricule)) problems.push(`${at}: invalid matricule`);
  else if (seenM.has(matricule)) problems.push(`${at}: duplicate matricule ${matricule}`);
  else if (!fullName || fullName.length > 80) problems.push(`${at}: invalid name`);
  else if (!EMAIL.test(email) || seenE.has(email.toLowerCase())) problems.push(`${at}: invalid or duplicate e-mail`);
  else if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d|[A-Za-z]/.test(password)) problems.push(`${at}: password too weak for the API`);
  else students.push({ matricule, fullName, email: email.toLowerCase(), password });
  seenM.add(matricule);
  seenE.add(email.toLowerCase());
});

console.log(`${path.basename(file)}: ${students.length} valid students.`);
if (problems.length) {
  console.error(`Fix these first:\n  ${problems.join("\n  ")}`);
  process.exitCode = 1;
} else if (!process.argv.includes("--check")) {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set in backend/.env.");
  const { default: bcrypt } = await import("bcryptjs");
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const taken = await client.query(
      "select matricule, email from users where deleted_at is null and (matricule = any($1) or email = any($2))",
      [students.map((s) => s.matricule), students.map((s) => s.email)],
    );
    const tm = new Set(taken.rows.map((r) => r.matricule));
    const te = new Set(taken.rows.map((r) => r.email));
    const fresh = students.filter((s) => !tm.has(s.matricule) && !te.has(s.email));
    for (const s of fresh) s.hash = await bcrypt.hash(s.password, 12); // same cost as the API
    await client.query("begin");
    for (const s of fresh) {
      const { rows } = await client.query(
        `insert into users (email, full_name, matricule, password_hash, verification_status)
         values ($1, $2, $3, $4, 'approved') returning id`,
        [s.email, s.fullName, s.matricule, s.hash],
      );
      await client.query("insert into user_settings (user_id) values ($1)", [rows[0].id]);
    }
    await client.query("commit");
    console.log(`Created: ${fresh.length}. Skipped (already exist): ${students.length - fresh.length}.`);
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}
