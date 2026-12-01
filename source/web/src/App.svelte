<script lang="ts">
  import { router } from "./lib/router.svelte";
  import Spectator from "./routes/Spectator.svelte";
  import Results from "./routes/Results.svelte";
  import Scorecard from "./routes/Scorecard.svelte";
  import Scorer from "./routes/Scorer.svelte";
  import Admin from "./admin/Admin.svelte";
  import NotFound from "./routes/NotFound.svelte";
  import Footer from "./lib/Footer.svelte";
  import SiteHeader from "./lib/SiteHeader.svelte";
  import Toaster from "./lib/ui/Toaster.svelte";
  import { refreshClub } from "./lib/club.svelte";

  $effect(() => {
    void refreshClub();
  });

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
  {#if router.path === "/"}
    <Spectator />
  {:else if router.path === "/results" || router.path.startsWith("/results/")}
    <Results />
  {:else if router.path.startsWith("/scorecard/")}
    <Scorecard />
  {:else if router.path === "/score"}
    <Scorer />
  {:else if router.path === "/admin" || router.path.startsWith("/admin/")}
    <Admin />
  {:else}
    <NotFound />
  {/if}
</div>

{#if router.path !== "/score"}<Footer />{/if}
