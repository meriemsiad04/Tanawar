/** All settings come from environment variables (see .env.example). */
import path from "node:path";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");

export const config = {
  port: Number(process.env.PORT || 8000),
  databaseUrl: process.env.DATABASE_URL,
  corsOrigins: (process.env.CORS_ORIGIN || "http://localhost:5173").split(",").map((o) => o.trim()),
  uploadDir: path.resolve(process.env.UPLOAD_DIR || "./uploads"),
  googleClientId: process.env.GOOGLE_CLIENT_ID || null,
  appSecret: process.env.APP_SECRET || null,
  sessionDays: 30,
  // Where links in e-mails point (the frontend).
  appUrl: (process.env.APP_URL || "http://localhost:5173").replace(/\/+$/, ""),
  smtpUrl: process.env.SMTP_URL || null,
  mailFrom: process.env.MAIL_FROM || "TANAWAR <no-reply@tanawar.local>",
  production: process.env.NODE_ENV === "production",
};
