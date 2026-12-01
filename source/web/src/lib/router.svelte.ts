export const router = $state({
  path: window.location.pathname,
  search: window.location.search,
});

export type QueryUpdates = Record<string, string | number | null | undefined>;

export function queryParams(): URLSearchParams {
  return new URLSearchParams(router.search);
}

export function parsePositiveIntParam(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function syncLocation(): void {
  router.path = window.location.pathname;
  router.search = window.location.search;
}

export function navigate(path: string, replace = false): void {
  if (path === window.location.pathname + window.location.search + window.location.hash) {
    syncLocation();
    return;
  }
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  syncLocation();
}

export function updateQuery(updates: QueryUpdates, options: { push?: boolean } = {}): void {
  const params = new URLSearchParams(window.location.search);
  for (const [key, value] of Object.entries(updates)) {
    if (value === null || value === undefined || value === "") {
      params.delete(key);
    } else {
      params.set(key, String(value));
    }
  }
  const nextSearch = params.size > 0 ? `?${params.toString()}` : "";
  if (nextSearch === window.location.search) {
    syncLocation();
    return;
  }
  const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
  if (options.push) history.pushState(null, "", nextUrl);
  else history.replaceState(null, "", nextUrl);
  syncLocation();
}

export function matchRoute(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split("/").filter(Boolean);
  const s = path.split("/").filter(Boolean);
  if (p.length !== s.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(":")) params[p[i].slice(1)] = decodeURIComponent(s[i]);
    else if (p[i] !== s[i]) return null;
  }
  return params;
}

window.addEventListener("popstate", syncLocation);

document.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
    return;
  const a = (e.target as Element).closest("a");
  if (!a || a.target || a.hasAttribute("download")) return;
  const url = new URL(a.href, window.location.href);
  if (url.origin !== window.location.origin || url.pathname.startsWith("/api/")) return;
  if (
    url.hash &&
    url.pathname === window.location.pathname &&
    url.search === window.location.search
  )
    return;
  e.preventDefault();
  navigate(url.pathname + url.search + url.hash);
});
