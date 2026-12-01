export type Theme = "auto" | "light" | "dark";
export type ColorScheme = "light" | "dark";

const themeStorageKey = "matchmark-theme";

function parseTheme(value: string | null): Theme {
  return value === "light" || value === "dark" ? value : "auto";
}

function read(): Theme {
  try {
    return parseTheme(localStorage.getItem(themeStorageKey));
  } catch {
    return "auto";
  }
}

export const theme = $state<{ value: Theme }>({ value: read() });

const darkQuery =
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

export const systemScheme = $state<{ value: ColorScheme }>({
  value: darkQuery?.matches ? "dark" : "light",
});

function apply(next: Theme) {
  theme.value = next;
  if (next === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", next);
  document
    .querySelector('meta[name="color-scheme"]')
    ?.setAttribute("content", next === "auto" ? "light dark" : next);
}

export function setTheme(next: Theme) {
  apply(next);
  try {
    if (next === "auto") localStorage.removeItem(themeStorageKey);
    else localStorage.setItem(themeStorageKey, next);
  } catch {}
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== themeStorageKey) return;
    apply(parseTheme(event.newValue));
  });
}

darkQuery?.addEventListener("change", (event) => {
  systemScheme.value = event.matches ? "dark" : "light";
});
