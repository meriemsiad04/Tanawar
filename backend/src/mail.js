/** Sending e-mail. Without SMTP_URL (development) the message is printed in the terminal instead. */
import nodemailer from "nodemailer";
import { config } from "./config.js";

// Only a real smtp:// or smtps:// address: anything else (a typo, a placeholder) is ignored with a warning, so a bad
// setting can never stop the API from starting.
const smtpUrl = /^smtps?:\/\/\S+$/.test(config.smtpUrl ?? "") ? config.smtpUrl : null;
if (config.smtpUrl && !smtpUrl) console.warn("SMTP_URL is not an smtp:// or smtps:// address: e-mails are disabled.");
const transport = smtpUrl ? nodemailer.createTransport(smtpUrl) : null;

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
