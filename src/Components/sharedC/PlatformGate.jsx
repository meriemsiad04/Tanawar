import Logo from "../uiC/Logo.jsx";
import Button from "../uiC/Button.jsx";
import Icon from "../uiC/Icon.jsx";
import { usePlatformStatus } from "../../hooks/usePlatformStatus.js";

/**
 * Maintenance mode (Admin > Settings): replaces the student area with the admins' message until it ends.
 * Operators keep working (the server lets them through too). The status is re-read every minute, so the app comes
 * back by itself. Props: active (false = never block, e.g. for admins), onLogout, children.
 */
export default function PlatformGate({ active = true, onLogout, children }) {
  const status = usePlatformStatus({ refreshMs: 60_000 });
  if (!active || !status.maintenanceMode) return children;
  return <MaintenanceScreen message={status.maintenanceMessage} supportEmail={status.supportEmail} onLogout={onLogout} />;
}

export function MaintenanceScreen({ message, supportEmail, onLogout }) {
  return (
    <div className="flex min-h-screen flex-col bg-bg">
      <header className="flex items-center justify-between px-5 py-4 sm:px-8">
        <Logo imgClassName="h-7" />
        {onLogout && (
          <Button size="s" variant="outline" onClick={onLogout}>
            Sign out
          </Button>
        )}
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pt-10">
        <section className="flex w-full max-w-[480px] flex-col items-center gap-4 rounded-[20px] border border-line bg-surface p-6 text-center sm:p-8">
          <span className="inline-flex size-12 items-center justify-center rounded-full bg-surface-2 text-primary-text">
            <Icon name="wrench" size="lg" />
          </span>
          <h1 className="text-2xl font-extrabold text-fg">We'll be right back</h1>
          <p role="status" className="whitespace-pre-line text-sm leading-6 text-fg-2">
            {message || "TANAWAR is under maintenance for a short while."}
          </p>
          <p className="text-[13px] leading-[18px] text-fg-3">This page refreshes by itself when we're back.</p>
          {supportEmail && (
            <a href={`mailto:${supportEmail}`} className="text-[13px] font-bold text-primary-text hover:underline">
              Contact {supportEmail}
            </a>
          )}
        </section>
      </main>
    </div>
  );
}
