/** Sending e-mail. Without SMTP_URL (development) the message is printed in the terminal instead. */
import nodemailer from "nodemailer";
import { config } from "./config.js";

const transport = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null;

export const mailer = {
  /** false = SMTP_URL is empty: nothing really leaves the server. */
  configured: Boolean(transport),
  async send({ to, subject, text }) {
    if (transport) return transport.sendMail({ from: config.mailFrom, to, subject, text });
    // The text contains a secret link: never write it to production logs.
    if (config.production) throw new Error("SMTP_URL is not set: no e-mail was sent.");
    console.log(`\n--- E-mail (not sent, SMTP_URL is empty) ---\nTo: ${to}\nSubject: ${subject}\n\n${text}\n---\n`);
  },
};
