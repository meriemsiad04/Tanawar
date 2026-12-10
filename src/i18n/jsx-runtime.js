// JSX runtime used by the whole app (vite.config.js → jsxImportSource): React's own, with text translated
// on the way in (see ./translate.js).
import { Fragment, jsx as reactJsx, jsxs as reactJsxs } from "react/jsx-runtime";
import { translateProps } from "./translate.js";

export { Fragment };
export const jsx = (type, props, key) => reactJsx(type, translateProps(type, props), key);
// A sentence made of several pieces can come back as one translated string, which is no longer "static children".
export const jsxs = (type, props, key) => {
  const next = translateProps(type, props);
  return Array.isArray(next.children) ? reactJsxs(type, next, key) : reactJsx(type, next, key);
};
