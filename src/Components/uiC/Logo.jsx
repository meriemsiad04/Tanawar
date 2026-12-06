import logoOnDark from "../../assets/logo/Logo2.svg";
import logoOnLight from "../../assets/logo/logoV.svg";

/**
 * TANAWAR logo lockup (mark + wordmark).
 * variant "onDark" → for ink backgrounds (white wordmark).
 * variant "default" → for theme backgrounds: dark wordmark by day, white wordmark in night mode.
 */
export default function Logo({ variant = "default", className = "", imgClassName = "h-9" }) {
  const onDark = variant === "onDark";
  return (
    <span className={`inline-flex items-center ${className}`}>
      {!onDark && <img src={logoOnLight} alt="TANAWAR" className={`${imgClassName} w-auto dark:hidden`} />}
      <img src={logoOnDark} alt="TANAWAR" className={`${imgClassName} w-auto ${onDark ? "" : "hidden dark:block"}`} />
    </span>
  );
}
