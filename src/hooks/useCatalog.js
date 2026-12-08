import { useEffect, useMemo, useState } from "react";
import { ACADEMICS_CHANGED, STATIC_CATALOG, loadCatalog } from "../services/academicsService.js";

/**
 * The majors, levels, modules and rooms students pick from, as the admin manages them (GET /catalog).
 * Starts with the shipped lists and swaps in the server's the moment they arrive, so forms are never empty.
 * Also returns the derived shapes the forms need: `majors` (names), `allModules` (sorted, deduped), `modulesFor(level, major?)`.
 */
export function useCatalog() {
  const [catalog, setCatalog] = useState(STATIC_CATALOG);
  useEffect(() => {
    let active = true;
    const load = () => loadCatalog().then((c) => active && setCatalog(c), () => {});
    load();
    window.addEventListener(ACADEMICS_CHANGED, load);
    return () => {
      active = false;
      window.removeEventListener(ACADEMICS_CHANGED, load);
    };
  }, []);
  return useMemo(() => {
    const allModules = [...new Set(Object.values(catalog.modulesByLevel).flat())].sort((a, b) => a.localeCompare(b, "fr"));
    return {
      ...catalog,
      majorNames: catalog.majors.map((m) => m.name),
      allModules,
      /** Every module the `major` teaches at any level (empty when it has no curriculum yet). */
      modulesOfMajor: (major) => [...new Set(Object.values(catalog.curriculum[major] ?? {}).flat())].sort((a, b) => a.localeCompare(b, "fr")),
      /** Modules taught at `level`. With a `major` that has a curriculum for that level, only that major's. */
      modulesFor: (level, major) => catalog.curriculum[major]?.[level] ?? catalog.modulesByLevel[level] ?? [],
    };
  }, [catalog]);
}
