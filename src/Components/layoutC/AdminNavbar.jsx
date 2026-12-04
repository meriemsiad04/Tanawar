import { useEffect, useId, useRef, useState } from "react";
import logoMark from "../../assets/logo/logo.svg";
import Icon from "../uiC/Icon.jsx";
import Avatar from "../uiC/Avatar.jsx";
import ThemeToggle from "./ThemeToggle.jsx";
import LangSwitch from "./LangSwitch.jsx";
import GlobalSearchBar from "./GlobalSearchBar.jsx";

/**
 * Admin navigation. A group with `items` is a dropdown; one with `href` is a plain link.
 * Item keys match the nav key App.jsx gives each /admin route (see ADMIN_ROUTES there).
 */
const ADMIN_NAV = [
  { key: "dashboard", label: "Overview", icon: "dashboard", href: "/admin" },
  {
    label: "Community",
    icon: "users",
    items: [
      { key: "directory", label: "Students", icon: "users", href: "/admin/users" },
      { key: "students", label: "Verification Queue", icon: "userCheck", href: "/admin/registrations" },
      { key: "sessions", label: "Sessions", icon: "calendar", href: "/admin/sessions" },
      { key: "study", label: "Study With Me", icon: "lamp", href: "/admin/study" },
      { key: "resources", label: "Resources", icon: "books", href: "/admin/resources" },
      { key: "reports", label: "Reports & Moderation", icon: "flag", href: "/admin/reports" },
    ],
  },
  {
    label: "Platform",
    icon: "layers",
    items: [
      { key: "academic", label: "Academic Management", icon: "cap", href: "/admin/modules" },
      { key: "announcements", label: "Announcements & Feedback", icon: "megaphone", href: "/admin/announcements" },
      { key: "analytics", label: "Analytics", icon: "chartLine", href: "/admin/analytics" },
    ],
  },
  {
    label: "System",
    icon: "wrench",
    items: [
      { key: "changelog", label: "Change log", icon: "history", href: "/admin/changelog" },
      { key: "operators", label: "Operators", icon: "userCog", href: "/admin/operators" },
      { key: "settings", label: "Settings", icon: "gear", href: "/admin/settings" },
    ],
  },
];

const initialsOf = (name = "") =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40";
const ICON_BUTTON = `flex size-[38px] shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-fg-2 hover:bg-surface-2 hover:text-fg ${FOCUS}`;

const Count = ({ value }) =>
  value ? (
    <span aria-label={`${value} pending`} className="rounded-full bg-success px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums text-white">
      {value > 99 ? "99+" : value}
    </span>
  ) : null;

/** A link inside a dropdown or the small-screen menu. */
function MenuLink({ item, active, count }) {
  return (
    <a
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={`flex min-h-10 items-center gap-3 rounded px-3 py-2 text-sm font-semibold ${FOCUS} ${active ? "bg-primary-soft text-primary-text" : "text-fg hover:bg-surface-2"}`}
    >
      <Icon name={item.icon} size="sm" />
      <span className="min-w-0 flex-1">{item.label}</span>
      <Count value={count} />
    </a>
  );
}

/** Button + panel that closes on Escape, an outside click or when focus leaves it. */
function Disclosure({ trigger, triggerClassName, label, panelClassName, children, className = "" }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const closeOnOutsideClick = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [open]);

  return (
    <div
      ref={rootRef}
      className={`relative flex ${className}`}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button ref={buttonRef} type="button" aria-expanded={open} aria-controls={panelId} aria-label={label} onClick={() => setOpen((o) => !o)} className={triggerClassName}>
        {trigger(open)}
      </button>
      <div id={panelId} hidden={!open} className={`absolute top-full z-40 rounded-md border border-line bg-surface p-1.5 shadow-raised ${panelClassName}`}>
        {children}
      </div>
    </div>
  );
}

/** Top-level entry: icon + label, underlined when it holds the current page. */
const tabClass = (current) =>
  `relative flex h-full cursor-pointer items-center gap-2 whitespace-nowrap px-1 text-sm font-semibold transition-colors after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 ${FOCUS} ${
    current ? "text-primary-text after:bg-primary" : "text-fg hover:text-primary-text"
  }`;

/**
 * Admin app bar: logo, grouped navigation with dropdowns, then search, language, theme and account menu.
 * Below lg the groups move into one menu button. `active` is the item key; `counts` maps item keys to badge numbers.
 */
export default function AdminNavbar({ active = "dashboard", user, onLogout, counts = {} }) {
  const [searching, setSearching] = useState(false);
  const searchRef = useRef(null);
  const searchButtonRef = useRef(null);

  useEffect(() => {
    if (searching) searchRef.current?.querySelector("input")?.focus();
  }, [searching]);

  const total = (items) => items.reduce((n, it) => n + (counts[it.key] ?? 0), 0);

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface shadow-[0_2px_16px_rgba(27,22,100,0.05)]">
      <div className="mx-auto flex h-[72px] w-full max-w-[1280px] items-center gap-3 px-4 short:h-16 sm:px-6 xl:px-8">
        <Disclosure
          className="lg:hidden"
          label="Admin menu"
          triggerClassName={ICON_BUTTON}
          trigger={(open) => <Icon name={open ? "close" : "menu"} />}
          panelClassName="left-0 mt-2 max-h-[calc(100vh-96px)] w-72 overflow-y-auto"
        >
          <nav aria-label="Admin navigation" className="flex flex-col gap-0.5">
            {ADMIN_NAV.map((entry) =>
              entry.items ? (
                <div key={entry.label} className="flex flex-col gap-0.5">
                  <p className="px-3 pb-1 pt-3 text-[11px] font-bold uppercase tracking-[0.14em] text-fg-3">{entry.label}</p>
                  {entry.items.map((item) => (
                    <MenuLink key={item.key} item={item} active={item.key === active} count={counts[item.key]} />
                  ))}
                </div>
              ) : (
                <MenuLink key={entry.key} item={entry} active={entry.key === active} />
              )
            )}
          </nav>
        </Disclosure>

        <a href="/admin" aria-label="TANAWAR admin home" className={`flex shrink-0 items-center gap-2 rounded ${FOCUS}`}>
          <img src={logoMark} alt="" className="h-8 w-auto" />
          <span className="hidden whitespace-nowrap text-lg font-extrabold tracking-wide text-primary-text sm:inline">
            TANAWAR<span className="text-success">·admin</span>
          </span>
        </a>

        <nav aria-label="Admin navigation" className="hidden h-full flex-1 items-stretch justify-center gap-6 lg:flex xl:gap-9">
          {ADMIN_NAV.map((entry) =>
            entry.items ? (
              <Disclosure
                key={entry.label}
                triggerClassName={tabClass(entry.items.some((it) => it.key === active))}
                trigger={(open) => (
                  <>
                    <Icon name={entry.icon} size="sm" />
                    {entry.label}
                    <Count value={total(entry.items)} />
                    <Icon name="chevronDown" size="sm" className={`!size-3.5 text-fg-3 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
                  </>
                )}
                panelClassName="left-0 mt-px w-64"
              >
                {entry.items.map((item) => (
                  <MenuLink key={item.key} item={item} active={item.key === active} count={counts[item.key]} />
                ))}
              </Disclosure>
            ) : (
              <a key={entry.key} href={entry.href} aria-current={entry.key === active ? "page" : undefined} className={tabClass(entry.key === active)}>
                <Icon name={entry.icon} size="sm" />
                {entry.label}
              </a>
            )
          )}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-1.5 [&_button]:border-line [&_button]:text-fg [&_button:hover]:bg-surface-2">
          <button
            ref={searchButtonRef}
            type="button"
            aria-label="Search"
            aria-expanded={searching}
            onClick={() => setSearching((s) => !s)}
            className={ICON_BUTTON}
          >
            <Icon name={searching ? "close" : "search"} />
          </button>
          <LangSwitch />
          <ThemeToggle />
          <Disclosure
            label={`Account menu for ${user?.fullName ?? "Admin"}`}
            triggerClassName={`cursor-pointer rounded-full ${FOCUS}`}
            trigger={() => <Avatar initials={initialsOf(user?.fullName)} size={38} />}
            panelClassName="right-0 mt-2 w-56"
          >
            <div className="border-b border-line px-3 pb-2 pt-1">
              <p className="truncate text-sm font-bold text-fg">{user?.fullName ?? "Admin"}</p>
              <p className="text-[13px] text-fg-2">Administrator</p>
            </div>
            <div className="flex flex-col gap-0.5 pt-1.5">
              <MenuLink item={{ label: "Settings", icon: "gear", href: "/admin/settings" }} />
              <button type="button" onClick={onLogout} className={`flex min-h-10 cursor-pointer items-center gap-3 rounded px-3 text-left text-sm font-semibold ${FOCUS}`}>
                <Icon name="logout" size="sm" />
                Log out
              </button>
            </div>
          </Disclosure>
        </div>
      </div>

      {searching && (
        <div
          ref={searchRef}
          className="border-t border-line px-4 py-3"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setSearching(false);
              searchButtonRef.current?.focus();
            }
          }}
        >
          <GlobalSearchBar role="admin" className="mx-auto" />
        </div>
      )}
    </header>
  );
}
