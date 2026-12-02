/** One connection pool for the whole API. Always pass values as parameters ($1, $2), never inside the SQL string. */
import pg from "pg";
import { config } from "./config.js";

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

export const query = (text, params) => pool.query(text, params);

/** First row, or null. */
export const queryOne = async (text, params) => (await pool.query(text, params)).rows[0] ?? null;
