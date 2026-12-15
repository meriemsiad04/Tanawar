import Logo from "../uiC/Logo.jsx";

/** Coloured top bar for signed-in screens outside the app shell (profile setup, verification, e-mail confirmation). */
export default function StandaloneHeader({ children }) {
  return (
    <header className="border-b-4 border-highlight bg-gradient-to-r from-ink to-ink-2">
      <div className="flex min-h-[72px] items-center justify-between gap-3 px-5 py-3 sm:px-8">
        <Logo variant="onDark" imgClassName="h-8" />
        {children}
      </div>
    </header>
  );
}
