import Icon from "../uiC/Icon.jsx";
import Avatar from "../uiC/Avatar.jsx";
import ThemeToggle from "./ThemeToggle.jsx";
import LangSwitch from "./LangSwitch.jsx";
import NotificationBell from "./NotificationBell.jsx";
import GlobalSearchBar from "./GlobalSearchBar.jsx";
import { useI18n } from "../../hooks/useI18n.js";

/** Student app bar: global search (sessions, modules, students), language, notifications (bell + hover preview), user chip. */
export default function TopBar({ user }) {
  const { t } = useI18n();
  return (
    <header className="sticky top-0 z-30 flex h-[72px] shrink-0 items-center gap-3 border-b border-line bg-surface px-6 short:h-16 xl:px-8">
      <GlobalSearchBar role="student" />

      <div className="flex-1" />

      {/* Controls reuse the landing pills, tinted for the light bar. */}
      <div className="flex items-center gap-2 [&_button]:border-line [&_button]:text-fg [&_button:hover]:bg-surface-2">
        <LangSwitch />
        <ThemeToggle />
      </div>

      <NotificationBell />

      <a
        href="/app/profile"
        aria-label={t("student.bar.openProfile")}
        className="flex shrink-0 items-center gap-2.5 rounded-xl p-1 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <Avatar initials={user.initials} src={user.avatarUrl} size={40} />
        <div className="hidden flex-col xl:flex">
          <span className="flex items-center gap-[5px] whitespace-nowrap text-sm font-bold leading-5 text-fg">
            {user.name}
            <Icon name="check" size="sm" label={t("student.bar.verified")}className="size-[15px] text-primary" />
          </span>
          <span className="whitespace-nowrap text-[13px] leading-[19px] text-fg-2">{user.meta}</span>
        </div>
      </a>
    </header>
  );
}
