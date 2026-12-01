<script lang="ts">
  import { onDestroy, type Component } from "svelte";
  import { router } from "./lib/router.svelte";
  import {
    defaultRouteLoaders,
    routeKind,
    type LazyRouteKind,
    type RouteLoaders,
  } from "./lib/routes";
  import { clearChunkReloadGuard, tryChunkReload } from "./lib/chunkRecovery";
  import NotFound from "./routes/NotFound.svelte";
  import Footer from "./lib/Footer.svelte";
  import SiteHeader from "./lib/SiteHeader.svelte";
  import Button from "./lib/ui/Button.svelte";
  import ErrorState from "./lib/ui/ErrorState.svelte";
  import LoadingState from "./lib/ui/LoadingState.svelte";
  import Toaster from "./lib/ui/Toaster.svelte";
  import { refreshClub } from "./lib/club.svelte";

  let {
    loaders = defaultRouteLoaders,
    reload = () => window.location.reload(),
  }: {
    loaders?: RouteLoaders;
    reload?: () => void;
  } = $props();

  const kind = $derived(routeKind(router.path));
  let resolved = $state<Partial<Record<LazyRouteKind, Component>>>({});
  let loadError = $state(false);
  const inFlight = new Map<LazyRouteKind, Promise<void>>();
  let alive = true;
  let reloading = false;

  function handleChunkFailure(target?: LazyRouteKind) {
    if (!alive || reloading) return;
    if (tryChunkReload(reload)) {
      reloading = true;
      return;
    }
    if (target === undefined || kind === target) {
      loadError = true;
    }
  }

  function onPreloadError(event: Event) {
    event.preventDefault();
    handleChunkFailure();
  }

  window.addEventListener("vite:preloadError", onPreloadError);

  onDestroy(() => {
    alive = false;
    window.removeEventListener("vite:preloadError", onPreloadError);
  });

  function loadRoute(target: LazyRouteKind) {
    if (resolved[target] || inFlight.has(target)) return;
    const task = loaders[target]()
      .then((mod) => {
        clearChunkReloadGuard();
        if (alive) {
          resolved[target] = mod.default;
          if (kind === target) loadError = false;
        }
      })
      .catch(() => {
        handleChunkFailure(target);
      })
      .finally(() => {
        inFlight.delete(target);
      });
    inFlight.set(target, task);
  }

  $effect(() => {
    void refreshClub();
  });

  $effect(() => {
    loadError = false;
    if (kind !== "not-found") {
      loadRoute(kind);
    }
  });

  const ActiveRoute = $derived(kind === "not-found" ? null : (resolved[kind] ?? null));

  function skipToMain(e: MouseEvent) {
    const main = document.querySelector<HTMLElement>("main");
    if (!main) return;
    e.preventDefault();
    if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
    main.focus();
  }
</script>

<a
  href="#main-content"
  onclick={skipToMain}
  class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-60 focus:rounded-md focus:border focus:border-border focus:bg-surface focus:px-4 focus:py-2 focus:font-semibold focus:text-fg focus:no-underline focus:shadow-overlay"
>
  Skip to main content
</a>
{#if router.path !== "/score"}<SiteHeader />{/if}
<Toaster />

<div class="flex-1">
  {#if kind === "not-found"}
    <NotFound />
  {:else if loadError}
    <main id="main-content" tabindex="-1" class="p-4">
      <ErrorState
        title="Page failed to load"
        message="Check your connection and reload to try again."
      >
        {#snippet action()}<Button onclick={() => reload()}>Reload</Button>{/snippet}
      </ErrorState>
    </main>
  {:else if ActiveRoute}
    <ActiveRoute />
  {:else}
    <main id="main-content" tabindex="-1" class="p-4"><LoadingState /></main>
  {/if}
</div>

{#if router.path !== "/score"}<Footer />{/if}
