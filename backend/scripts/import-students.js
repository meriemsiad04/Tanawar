/**
 * Creates already-approved student accounts from a faculty class list.
 *
 *   npm run import-students -- --check    read the files and report, without touching the database
 *   npm run import-students               create the accounts (needs DATABASE_URL in .env)
 *
 * Input, both in backend/private/ (git-ignored: it holds personal data):
 *   students.csv   the class list (columns Matricule, Nom, Prénom)
 *   emails.csv     matricule,name,email — created on the first run for you to fill in
 * Output:
 *   backend/private/passwords-<time>.csv   one random initial password per new account
 *
 * Safe to run again: existing matricules are left untouched (their password is not changed),
 * and students without an e-mail are skipped until one is added.
 */
import { randomInt } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "private");
const STUDENTS = path.join(DIR, "students.csv");
const EMAILS = path.join(DIR, "emails.csv");
const MATRICULE = /^\d{8,14}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Rows of cells. Accepts "," or ";" (Excel in French uses ";"). The lists have no quoted fields. */
function readCsv(file) {
  const lines = readFileSync(file, "utf8").replace(/^﻿/, "").split(/\r?\n/);
  const header = lines.find((l) => /matricule/i.test(l)) ?? "";
  const separator = header.split(";").length > header.split(",").length ? ";" : ",";
  return lines.map((line) => line.split(separator).map((cell) => cell.trim()));
}

// "ABD EL HAFIDH" → "Abd El Hafidh", "M'HAMED" → "M'Hamed"
const titleCase = (value) =>
  value.replace(/\s+/g, " ").trim().toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (m, before, letter) => before + letter.toUpperCase());

function readStudents() {
  const rows = readCsv(STUDENTS);
  const start = rows.findIndex((r) => r.includes("Matricule"));
  if (start === -1) throw new Error("students.csv has no 'Matricule' column.");
  const [iMatricule, iLast, iFirst] = ["Matricule", "Nom", "Prénom"].map((name) => rows[start].indexOf(name));
  if (iLast === -1 || iFirst === -1) throw new Error("students.csv needs 'Nom' and 'Prénom' columns (is it saved as UTF-8?).");

  const students = [];
  const problems = [];
  const seen = new Set();
  rows.slice(start + 1).forEach((row, index) => {
    const matricule = row[iMatricule] ?? "";
    if (!matricule) return; // sub-header and empty lines
    const fullName = titleCase(`${row[iFirst] ?? ""} ${row[iLast] ?? ""}`);
    const line = start + index + 2;
    if (!MATRICULE.test(matricule)) problems.push(`line ${line}: invalid matricule`);
    else if (seen.has(matricule)) problems.push(`line ${line}: duplicate matricule ${matricule}`);
    else if (!row[iFirst] || !row[iLast] || fullName.length > 80) problems.push(`line ${line}: invalid name`);
    else students.push({ matricule, fullName });
    seen.add(matricule);
  });
  return { students, problems };
}

/** matricule → e-mail, from the file the user fills in. */
function readEmails() {
  const emails = new Map();
  const problems = [];
  const used = new Set();
  for (const row of readCsv(EMAILS)) {
    const [matricule] = row;
    const email = (row.at(-1) ?? "").toLowerCase();
    if (!MATRICULE.test(matricule) || row.length < 2 || !email) continue;
    if (!EMAIL.test(email) || email.length > 254) problems.push(`${matricule}: invalid e-mail`);
    else if (used.has(email)) problems.push(`${matricule}: e-mail already given to another student`);
    else emails.set(matricule, email);
    used.add(email);
  }
  return { emails, problems };
}

/** 12 characters without look-alikes (0/O, 1/l/I), always with a letter and a digit (the API's rule). */
function newPassword() {
  const alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (;;) {
    const password = Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join("");
    if (/[A-Za-z]/.test(password) && /\d/.test(password)) return password;
  }
}

async function createAccounts(students) {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
  const { default: bcrypt } = await import("bcryptjs");
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();

  let passwordFile = null;
  try {
    const taken = await client.query(
      "select matricule, email from users where deleted_at is null and (matricule = any($1) or email = any($2))",
      [students.map((s) => s.matricule), students.map((s) => s.email)],
    );
    const matricules = new Set(taken.rows.map((r) => r.matricule));
    const emails = new Set(taken.rows.map((r) => r.email));
    const existing = students.filter((s) => matricules.has(s.matricule));
    const conflicts = students.filter((s) => !matricules.has(s.matricule) && emails.has(s.email));
    const fresh = students.filter((s) => !matricules.has(s.matricule) && !emails.has(s.email));

    // Hash before the transaction: it is slow, and the app role has short transaction timeouts.
    for (const s of fresh) {
      s.password = newPassword();
      s.hash = await bcrypt.hash(s.password, 12); // same cost as the API
    }

    if (fresh.length) {
      await client.query("begin");
      for (const s of fresh) {
        // Approved straight away: the class list is the proof, so there is no document to review.
        const { rows } = await client.query(
          `insert into users (email, full_name, matricule, password_hash, verification_status)
           values ($1, $2, $3, $4, 'approved') returning id`,
          [s.email, s.fullName, s.matricule, s.hash],
        );
        await client.query("insert into user_settings (user_id) values ($1)", [rows[0].id]);
      }
      // Written before the commit, so accounts can never exist with passwords nobody has.
      passwordFile = path.join(DIR, `passwords-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`);
      const lines = fresh.map((s) => `${s.matricule},${s.fullName},${s.email},${s.password}`);
      writeFileSync(passwordFile, "﻿" + ["matricule,name,email,password", ...lines].join("\n") + "\n", { flag: "wx" });
      await client.query("commit");
    }

    console.log(`Created: ${fresh.length}. Already existed: ${existing.length}.`);
    for (const s of conflicts) console.log(`Skipped ${s.matricule}: that e-mail belongs to another account.`);
    if (passwordFile) console.log(`Initial passwords: ${passwordFile}`);
  } catch (err) {
    if (passwordFile) rmSync(passwordFile, { force: true });
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

if (!existsSync(STUDENTS)) throw new Error(`Put the class list at ${STUDENTS}`);
const { students, problems } = readStudents();

if (!existsSync(EMAILS)) {
  const lines = students.map((s) => `${s.matricule},${s.fullName},`);
  writeFileSync(EMAILS, "﻿" + ["matricule,name,email", ...lines].join("\n") + "\n", { flag: "wx" });
  console.log(`Created ${EMAILS}: fill in the email column.`);
}
const { emails, problems: emailProblems } = readEmails();
const ready = students.filter((s) => emails.has(s.matricule)).map((s) => ({ ...s, email: emails.get(s.matricule) }));

console.log(`Class list: ${students.length} students. With an e-mail: ${ready.length}. Missing: ${students.length - ready.length}.`);
const allProblems = [...problems, ...emailProblems];
if (allProblems.length) {
  console.error(`Fix these first:\n  ${allProblems.join("\n  ")}`);
  process.exitCode = 1;
} else if (!process.argv.includes("--check") && ready.length) {
  await createAccounts(ready);
}
