/**
 * TANAWAR loading mark: the three arches of logo.svg, rising one after the other.
 * Styles (.tw-loader) live in index.html so the boot splash there can use them before the app loads.
 * The loader fades in after a short delay, so quick loads don't flash.
 * Use it for page and panel loads; buttons keep <Icon name="loader" />.
 */
export default function LogoLoader({ label = "Loading…", className = "" }) {
  return (
    <div role="status" className={`tw-loader ${className}`}>
      <svg viewBox="0 -10 51 72" width="51" height="72" aria-hidden="true">
        <path className="tw-a1" d="M2.4 61.2V25.44C0.87 22.89 0.04 19.98 0 17.01C-0.04 14.03 0.71 11.1 2.18 8.51C3.64 5.93 5.77 3.77 8.34 2.27C10.91 0.78 13.83 -0.01 16.8 -0.01C19.77 -0.01 22.69 0.78 25.26 2.27C27.83 3.77 29.96 5.93 31.42 8.51C32.89 11.1 33.64 14.03 33.6 17.01C33.56 19.98 32.73 22.89 31.2 25.44V61.2H2.4Z" />
        <path className="tw-a3" d="M19.2 61.2V25.44C17.67 22.89 16.84 19.98 16.8 17.01C16.76 14.03 17.51 11.1 18.98 8.51C20.44 5.93 22.57 3.77 25.14 2.27C27.71 0.78 30.63 -0.01 33.6 -0.01C36.57 -0.01 39.49 0.78 42.06 2.27C44.63 3.77 46.76 5.93 48.22 8.51C49.69 11.1 50.44 14.03 50.4 17.01C50.36 19.98 49.53 22.89 48 25.44V61.2H19.2Z" />
        <path className="tw-a2" d="M25.2 2.25C27.13 3.37 28.82 4.85 30.17 6.63C31.52 8.4 32.5 10.43 33.06 12.59C33.62 14.75 33.74 16.99 33.42 19.2C33.1 21.41 32.35 23.53 31.2 25.44V61.2H19.2V25.44C18.05 23.53 17.3 21.41 16.98 19.2C16.66 16.99 16.78 14.75 17.34 12.59C17.9 10.43 18.88 8.4 20.23 6.63C21.58 4.85 23.27 3.37 25.2 2.25Z" />
      </svg>
      <span>{label}</span>
    </div>
  );
}
