// Development build of ./jsx-runtime.js.
import { Fragment, jsxDEV as reactJsxDEV } from "react/jsx-dev-runtime";
import { translateProps } from "./translate.js";

export { Fragment };
export const jsxDEV = (type, props, key, isStatic, source, self) => {
  const next = translateProps(type, props);
  return reactJsxDEV(type, next, key, isStatic && Array.isArray(next.children), source, self);
};
