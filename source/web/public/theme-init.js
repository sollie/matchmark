(() => {
  try {
    const mode = localStorage.getItem("matchmark-theme");
    if (mode === "light" || mode === "dark") {
      document.documentElement.setAttribute("data-theme", mode);
      const meta = document.querySelector('meta[name="color-scheme"]');
      if (meta) meta.setAttribute("content", mode);
    }
  } catch {}
})();
