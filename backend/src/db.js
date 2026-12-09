/** One connection pool for the whole API. Always pass values as parameters ($1, $2), never inside the SQL string. */
import pg from "pg";
import { config } from "./config.js";

// Hosted databases (Supabase): DATABASE_CA_CERT holds the provider's CA certificate (PEM), so the connection is
// encrypted AND the server's identity is checked. Leave it out for a local database. Don't put sslmode in DATABASE_URL then.
const ca = process.env.DATABASE_CA_CERT?.replace(/\\n/g, "\n").trim();
export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: 10,
  ...(ca && { ssl: { ca, rejectUnauthorized: true } }),
});

// An idle connection can be closed by the server (PostgreSQL restarted, database recreated, admin command). Without a
// listener, pg turns that into an uncaught error and the whole API stops. The pool drops that connection and opens a new
// one on the next query, so logging is enough.
pool.on("error", (err) => console.error("Database connection lost (the pool will reconnect):", err.message));

export const query = (text, params) => pool.query(text, params);

/** Runs `work(client)` in one transaction: everything it does is kept, or nothing. */
export async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}

/** First row, or null. */
export const queryOne = async (text, params) => (await pool.query(text, params)).rows[0] ?? null;

/**
 * Runs fn(client) in ONE transaction on ONE connection: COMMIT if it resolves, ROLLBACK if it throws.
 * Inside it, now() is the same for every query (it is the transaction's start time), so a response built here has
 * a single serverTime and every duration in it is exact as of that time.
 * readOnly: true -> REPEATABLE READ READ ONLY: all queries see one consistent snapshot and none can write (GET routes).
 */
export async function withTransaction(fn, { readOnly = false } = {}) {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query(readOnly ? "begin isolation level repeatable read read only" : "begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    // If even the rollback fails, the connection is in an unknown state: destroy it instead of reusing it.
    await client.query("rollback").catch(() => (broken = true));
    throw err;
  } finally {
    client.release(broken);
  }
}
