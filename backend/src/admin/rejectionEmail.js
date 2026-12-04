/** Tells a student their registration was rejected, with the admin's reason and how to fix it. */
import { config } from "../config.js";
import { mailer } from "../mail.js";

// Don't keep the admin waiting on a slow mail server: after this, it carries on in the background.
const WAIT_MS = 8000;

/**
 * `student` is { fullName, email }. Never throws.
 * Returns "sent" | "queued" (still sending) | "failed" | "not_configured" (SMTP_URL empty).
 */
export async function sendRejectionEmail(student, { reason }) {
  const configured = mailer.configured;
  const sending = mailer
    .send({
      to: student.email,
      subject: "TANAWAR: your registration was rejected",
      text: [
        `Hello ${student.fullName},`,
        "Your TANAWAR account has been rejected.",
        `Reason given by the administrator:\n${reason}`,
        `Sign in to correct your information and send your document again:\n${config.appUrl}/`,
        "The TANAWAR team",
      ].join("\n\n"),
    })
    .then(
      () => (configured ? "sent" : "not_configured"),
      (err) => {
        console.error("Rejection e-mail not sent:", err.message);
        return configured ? "failed" : "not_configured";
      },
    );
  let timer;
  const timeout = new Promise((resolve) => (timer = setTimeout(resolve, WAIT_MS, "queued")));
  const status = await Promise.race([sending, timeout]);
  clearTimeout(timer);
  return status;
}
