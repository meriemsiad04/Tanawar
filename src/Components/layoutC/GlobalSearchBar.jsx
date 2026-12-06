import { useEffect, useId, useMemo, useRef, useState } from "react";
import Icon from "../uiC/Icon.jsx";
import SearchResultCard from "../sharedC/SearchResultCard.jsx";
import { useDebouncedValue } from "../../hooks/useDebouncedValue.js";
import { collectSearchItems } from "../../services/searchService.js";
import { searchByName } from "../../utils/search/searchByName.js";

const MAX_RESULTS = 8;
const MAX_QUERY = 100;
const PLACEHOLDERS = { student: "Search sessions, modules, students", admin: "Search sessions and students" };

const openPage = (href) => window.location.assign(href);

/**
 * GlobalSearchBar: the app-bar search. Type a name, get ordered result cards.
 *
 * `role`       "student" | "admin": decides what can be found (see collectSearchItems).
 * `loadItems`  data source, replaceable so the component can be checked without the API.
 * `navigate`   (href) => void, replaceable for the same reason. Default: full page load.
 *
 * The data is loaded once, the first time the box gets focus. Typing is debounced,
 * results are ranked by relevance and limited to MAX_RESULTS.
 */
export default function GlobalSearchBar({ role, loadItems = collectSearchItems, navigate = openPage, className = "" }) {
  const listId = useId();
  const rootRef = useRef(null);
  const loadStarted = useRef(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);

  const debounced = useDebouncedValue(query, 300);
  const text = query.trim();
  const settled = text === debounced.trim(); // false while the user is still typing

  const results = useMemo(
    () => searchByName(items, debounced, { getName: (item) => item.names, limit: MAX_RESULTS }),
    [items, debounced]
  );
  const active = activeIndex < results.length ? activeIndex : -1;
  const showPanel = open && text !== "";
  const showResults = showPanel && settled && !loading && results.length > 0;

  /** Loads the searchable items once. A failure just means "no results", never a crash. */
  const loadOnce = () => {
    if (loadStarted.current) return;
    loadStarted.current = true;
    setLoading(true);
    Promise.resolve()
      .then(() => loadItems(role))
      .then((list) => setItems(Array.isArray(list) ? list : []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  };

  // A click anywhere outside the search closes the panel.
  useEffect(() => {
    if (!open) return undefined;
    const closeOnOutsideClick = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [open]);

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      setOpen(false);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!results.length) return;
      e.preventDefault();
      setOpen(true);
      const step = e.key === "ArrowDown" ? 1 : -1;
      if (active === -1) setActiveIndex(step === 1 ? 0 : results.length - 1);
      else setActiveIndex((active + step + results.length) % results.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      // Open the highlighted card, else the best one. Ignore stale results while the user is still typing.
      const target = settled ? (results[active] ?? results[0]) : null;
      if (target) navigate(target.href);
      else if (role === "student" && text) navigate(`/app/sessions?q=${encodeURIComponent(text)}`);
    }
  };

  return (
    <div ref={rootRef} role="search" className={`relative w-full min-w-0 max-w-[520px] ${className}`}>
      <label className="flex h-11 items-center gap-2.5 rounded-xl bg-surface-2 px-3.5 text-fg-3 focus-within:ring-2 focus-within:ring-primary/40">
        <Icon name="search" size="sm" />
        <input
          type="search"
          role="combobox"
          aria-label="Search"
          aria-autocomplete="list"
          aria-expanded={showResults}
          aria-controls={showResults ? listId : undefined}
          aria-activedescendant={showResults && active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          maxLength={MAX_QUERY}
          placeholder={PLACEHOLDERS[role] ?? PLACEHOLDERS.student}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(-1);
            setOpen(true);
          }}
          onFocus={() => {
            loadOnce();
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          className="w-full bg-transparent text-[15px] leading-[23px] text-fg outline-none placeholder:text-fg-3"
        />
      </label>

      {showPanel && (
        <div className="absolute left-0 right-0 top-[calc(100%+8px)] z-40 max-h-[70vh] overflow-y-auto rounded-[20px] border border-line bg-surface p-3 shadow-pop">
          {showResults ? (
            <div id={listId} role="listbox" aria-label="Search results" className="flex flex-col gap-2">
              {results.map((result, index) => (
                <div key={result.key} id={`${listId}-${index}`} role="option" aria-selected={index === active}>
                  <SearchResultCard result={result} active={index === active} onNavigate={() => setOpen(false)} />
                </div>
              ))}
            </div>
          ) : (
            <p role="status" className="px-2 py-3 text-sm leading-5 text-fg-2">
              {!settled || loading ? "Searching…" : `No results for “${text}”.`}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
