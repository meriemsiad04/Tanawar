import logoV from "../../assets/logo/logoV.svg";
import logoOnDark from "../../assets/logo/Logo2.svg";
import { useI18n } from "../../hooks/useI18n.js";

const COLUMNS = [
  {
    title: "public.footer.platform",
    links: [
      { label: "public.nav.howItWorks", href: "#how" },
      { label: "public.nav.features", href: "#features" },
      { label: "public.nav.languages", href: "#languages" },
    ],
  },
  {
    title: "public.footer.account",
    links: [
      { label: "public.footer.createAccount", href: "#" },
      { label: "public.footer.signIn", action: "signIn" },
      { label: "public.footer.forgotPassword", href: "#" },
    ],
  },
  {
    title: "public.footer.support",
    links: [
      { label: "public.footer.helpCenter", href: "#" },
      { label: "public.footer.reportProblem", href: "#" },
      { label: "public.footer.contact", href: "#" },
    ],
  },
];

export default function Footer({ onSignIn }) {
  const { t } = useI18n();
  const actions = { signIn: onSignIn };

  return (
    <footer className="flex flex-col pt-[88px]">
      <div className="border-t border-line">
      <div className="mx-auto flex w-full max-w-[1440px] flex-col justify-between gap-10 px-6 py-10 md:flex-row lg:px-16">
        <div className="flex flex-col items-start gap-3">
          {/* logoV has a navy wordmark: swap to the on-dark lockup (navbar) in night mode */}
          <img src={logoV} alt="TANAWAR" className="h-9 w-auto dark:hidden" />
          <img src={logoOnDark} alt="TANAWAR" className="hidden h-9 w-auto dark:block" />
          <p className="max-w-[300px] text-[13px] leading-[19px] text-fg-2">
            {t("public.footer.tagline")}
          </p>
        </div>

        <div className="grid grid-cols-3 gap-x-6 gap-y-8 sm:gap-x-12 xl:gap-x-16">
          {COLUMNS.map(({ title, links }) => (
            <div key={title} className="flex flex-col items-start gap-2.5">
              <p className="text-sm font-bold leading-5 text-fg">{t(title)}</p>
              {links.map(({ label, href, action }) =>
                action ? (
                  <button
                    key={label}
                    type="button"
                    onClick={actions[action]}
                    aria-haspopup="dialog"
                    className="cursor-pointer text-[13px] leading-[19px] text-fg-2 transition-colors hover:text-primary-text"
                  >
                    {t(label)}
                  </button>
                ) : (
                  <a
                    key={label}
                    href={href}
                    className="text-[13px] leading-[19px] text-fg-2 transition-colors hover:text-primary-text"
                  >
                    {t(label)}
                  </a>
                )
              )}
            </div>
          ))}
        </div>
      </div>
      </div>

      <div className="mx-auto flex w-full max-w-[1440px] flex-col justify-between gap-2 px-6 pb-8 text-fg-3 sm:flex-row lg:px-16">
        <p className="text-[13px] leading-[19px]">{t("public.footer.copyright")}</p>
        <p className="text-xs font-bold leading-4">{t("public.footer.developedBy")}</p>
      </div>
    </footer>
  );
}
