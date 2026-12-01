<script module lang="ts">
  export let stubMountCount = 0;
  export function resetStubMountCount() {
    stubMountCount = 0;
  }
</script>

<script lang="ts">
  import { router } from "../lib/router.svelte";

  stubMountCount += 1;
</script>

<main id="main-content" tabindex="-1" data-testid="stub-route">
  stub:{router.path}:{stubMountCount}
</main>
