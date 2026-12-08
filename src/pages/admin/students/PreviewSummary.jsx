import Avatar from "../../../Components/uiC/Avatar.jsx";
import VerificationStatusBadge from "../../../Components/sharedC/VerificationStatusBadge.jsx";
import { initialsOf } from "./format.js";

/** Shown at once from the directory row while the full details load, so opening a student never starts with a blank "Loading…". */
export default function PreviewSummary({ student, label }) {
  const rows = [
    ["Email", student.email],
    ["Matricule", student.matricule],
    ["Faculty · Department", [student.faculty, student.department].filter(Boolean).join(" · ")],
    ["Level", student.level],
  ].filter(([, v]) => v);
  return (
    <div className="flex flex-col gap-5 p-5 sm:p-6">
      <div className="flex items-center gap-3">
        <Avatar initials={initialsOf(student.fullName)} src={student.avatarUrl} size={56} className="bg-accent-soft !text-accent-ink" />
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="truncate text-base font-extrabold text-fg">{student.fullName}</span>
          {student.verificationStatus && <VerificationStatusBadge status={student.verificationStatus} />}
        </div>
      </div>
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {rows.map(([k, v]) => (
          <div key={k} className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-xs font-semibold text-fg-3">{k}</dt>
            <dd className="truncate text-sm text-fg">{v}</dd>
          </div>
        ))}
      </dl>
      <p role="status" className="text-sm text-fg-2">{label}</p>
    </div>
  );
}
