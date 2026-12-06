/** One connection pool for the whole API. Always pass values as parameters ($1, $2), never inside the SQL string. */
import pg from "pg";
import { config } from "./config.js";

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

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
