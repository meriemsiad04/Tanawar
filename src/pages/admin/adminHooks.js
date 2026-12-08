/** Hooks and helpers shared by the admin list pages (see adminUi.jsx for the components). */
import { useEffect, useState } from "react";
import { getSession } from "../../services/authService.js";

/** UX only (the server checks every permission): hides what the operator can't do. Super admin: "*". */
export function can(permission) {
  const granted = getSession()?.user?.permissions;
  if (!Array.isArray(granted)) return true; // dev demo: no permission list
  return granted.includes("*") || granted.includes(permission);
}


/** The tab in the URL hash (#feedback), kept in sync with back / forward. */
export function useHashTab(keys, fallback) {
  const read = () => {
    const h = window.location.hash.slice(1);
    return keys.includes(h) ? h : fallback;
  };
  const [tab, setTab] = useState(read);
  useEffect(() => {
    const onHash = () => setTab(read());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const select = (key) => {
    window.history.replaceState(null, "", `#${key}`);
    setTab(key);
  };
  return [tab, select];
}


/**
 * Loads one page of a list whenever `params` change (and on `reload()`); the previous data stays visible while the
 * next page loads. `load(params)` must return the API's { items, total, page, pageSize, … }.
 */
export function useAdminList(load, params) {
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState({ key: null, data: null, error: null });
  const key = JSON.stringify([params, tick]);
  useEffect(() => {
    let active = true;
    const [p] = JSON.parse(key);
    load(p).then(
      (data) => active && setResult({ key, data, error: null }),
      (error) => active && setResult((r) => ({ key, data: r.data, error })),
    );
    return () => {
      active = false;
    };
  }, [key, load]);
  return {
    data: result.data,
    error: result.key === key ? result.error : null,
    loading: result.key !== key,
    reload: () => setTick((t) => t + 1),
  };
}


export function useDebounced(value, ms = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}


export const fmtWhen = (iso) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
