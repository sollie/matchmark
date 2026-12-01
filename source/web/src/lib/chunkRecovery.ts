export const CHUNK_RELOAD_KEY = "matchmark:chunk-reload";

export function tryChunkReload(reload: () => void): boolean {
  try {
    if (window.sessionStorage.getItem(CHUNK_RELOAD_KEY)) {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, "1");
  } catch {
    return false;
  }
  reload();
  return true;
}

export function clearChunkReloadGuard(): void {
  try {
    window.sessionStorage.removeItem(CHUNK_RELOAD_KEY);
  } catch {
    return;
  }
}
