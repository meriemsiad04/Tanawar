/**
 * Sign-in sessions. The client gets a random token; the database keeps only its SHA-256 hash
 * (table refresh_tokens, one row per signed-in device). Because every request looks the row up,
 * signing out or banning someone takes effect immediately.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { config } from "../config.js";
import { query } from "../db.js";

export const hashToken = (token) => createHash("sha256").update(token).digest("hex");

function describeDevice(userAgent = "") {
  const device = /iPad|Tablet/i.test(userAgent) ? "tablet" : /Mobi|iPhone|Android/i.test(userAgent) ? "phone" : "desktop";
  const first = (list) => list.find(([pattern]) => pattern.test(userAgent))?.[1] ?? null;
  const browser = first([[/Edg\//, "Edge"], [/OPR\//, "Opera"], [/Firefox\//, "Firefox"], [/Chrome\//, "Chrome"], [/Safari\//, "Safari"]]);
  const os = first([[/Android/, "Android"], [/iPhone|iPad/, "iOS"], [/Windows/, "Windows"], [/Mac OS X/, "macOS"], [/Linux/, "Linux"]]);
  return { device, browser, os };
}

export async function createSession(userId, req) {
  const token = randomBytes(32).toString("base64url");
  const { device, browser, os } = describeDevice(req.get("user-agent"));
  await query(
    `insert into refresh_tokens (user_id, family_id, token_hash, device, browser, os, ip_address, expires_at)
     values ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(days => $8))`,
    [userId, randomUUID(), hashToken(token), device, browser, os, req.ip, config.sessionDays],
  );
  return token;
}
