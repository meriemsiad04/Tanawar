import { useState } from "react";
import Button from "../uiC/Button.jsx";
import Icon from "../uiC/Icon.jsx";
import AdminDialog from "./AdminDialog.jsx";
import { REPORT_REASONS, reportContent } from "../../services/reportsService.js";

const NOUNS = { student: "student", session: "session", resource: "resource" };

/**
 * "Report" pop-up for students: why (one reason) and optional details, sent to the moderation team (Admin > Reports).
 * `target`: { type: "student" | "session" | "resource", id, label }. Mount it only while open.
 */
export default function ReportDialog({ target, onClose }) {
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [state, setState] = useState("form"); // form | sending | sent
  const [error, setError] = useState("");

  const submit = async () => {
    if (!reason) return setError("Choose a reason.");
    if (reason === "other" && details.trim().length < 10) return setError("Tell us what happened (10 characters at least).");
    setState("sending");
    setError("");
    try {
      await reportContent({ targetType: target.type, targetId: target.id, reason, details: details.trim() || undefined });
      setState("sent");
    } catch (err) {
      setError(
        err?.code === "ALREADY_REPORTED"
          ? "You already reported this. The team will look at it."
          : err?.code === "NOT_CONFIGURED"
            ? "Reporting needs the server (VITE_API_URL is not set in this build)."
            : err?.message || "We couldn't send your report. Please try again.",
      );
      setState("form");
    }
  };

  return (
    <AdminDialog
      title={state === "sent" ? "Thanks for telling us" : `Report this ${NOUNS[target.type] ?? "content"}`}
      subtitle={state === "sent" ? null : target.label}
      onClose={onClose}
      busy={state === "sending"}
      width="max-w-[480px]"
      footer={
        state === "sent" ? (
          <Button size="s" onClick={onClose}>
            Close
          </Button>
        ) : (
          <>
            <Button size="s" variant="outline" onClick={onClose} disabled={state === "sending"}>
              Cancel
            </Button>
            <Button size="s" variant="danger" onClick={submit} disabled={state === "sending"}>
              <Icon name="flag" size="sm" /> {state === "sending" ? "Sending…" : "Send report"}
            </Button>
          </>
        )
      }
    >
      {state === "sent" ? (
        <p role="status" className="text-sm leading-6 text-fg-2">
          The TANAWAR team will review your report. The person you reported is not told who sent it.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[13px] font-bold text-fg">What's wrong?</legend>
            {REPORT_REASONS.map((r) => (
              <label
                key={r.value}
                className={`flex cursor-pointer items-center gap-2.5 rounded-[12px] border px-3 py-2.5 text-sm ${
                  reason === r.value ? "border-primary bg-primary-soft text-fg" : "border-line text-fg-2 hover:border-line-strong"
                }`}
              >
                <input type="radio" name="report-reason" value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} className="accent-primary" />
                {r.label}
              </label>
            ))}
          </fieldset>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-bold text-fg">
              Details {reason !== "other" && <span className="font-normal text-fg-3">(optional)</span>}
            </span>
            <textarea
              rows={3}
              maxLength={2000}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="What happened? Links or examples help the team."
              className="resize-y rounded-[10px] border border-line-strong bg-surface p-3 text-sm leading-5 text-fg outline-none focus-visible:ring-4 focus-visible:ring-primary/30"
            />
          </label>
          {error && (
            <p role="alert" className="text-[13px] font-semibold text-live">
              {error}
            </p>
          )}
        </div>
      )}
    </AdminDialog>
  );
}
