import { useEffect, useState } from "react";
import AdminNavbar from "../Components/layoutC/AdminNavbar.jsx";
import { useAdminNotifications } from "../hooks/useAdminNotifications.js";
import { getAdminCounts } from "../services/adminDashboardService.js";
import { refreshSessionUser } from "../services/authService.js";

/**
 * Admin shell: sticky top navbar + centred content column.
 * Takes `children` for now (no router yet); swap to <Outlet /> when react-router is added.
 * Navbar badges (pending work) load here; if the counts can't be loaded the badges are simply not shown.
 * They reload when the notification bell receives something new, or when a page fires "tanawar:admin-counts".
 */
export default function AdminLayout({ active, user, onLogout, children }) {
  const notifications = useAdminNotifications(user.id ?? user.matricule);
  const { latestId } = notifications;
  const [data, setData] = useState(null);
  const [changes, setChanges] = useState(0);
  useEffect(() => {
    const onChange = () => setChanges((n) => n + 1);
    window.addEventListener("tanawar:admin-counts", onChange);
    return () => window.removeEventListener("tanawar:admin-counts", onChange);
  }, []);
  // Permissions can change while someone is signed in: re-read them (and reload once if they differ).
  useEffect(() => {
    const before = JSON.stringify(user.permissions ?? null);
    refreshSessionUser().then((u) => u && JSON.stringify(u.permissions ?? null) !== before && window.location.reload(), () => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let active = true;
    getAdminCounts().then((d) => active && setData(d), () => {});
    return () => {
      active = false;
    };
  }, [latestId, changes]);
  const counts = {
    directory: data?.pendingVerifications,
    sessions: data?.pendingSessionApprovals,
    reports: data?.unresolvedReports,
  };
  return (
    <div className="flex min-h-screen flex-col bg-bg">
      <AdminNavbar active={active} user={user} onLogout={onLogout} counts={counts} notifications={notifications} />
      <main className="mx-auto flex w-full max-w-[1280px] flex-col gap-5 px-4 pb-14 pt-6 short:pt-5 sm:px-6 xl:px-8">{children}</main>
    </div>
  );
}
