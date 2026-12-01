<script lang="ts">
  import { router } from "../lib/router.svelte";
</script>

<main id="main-content" tabindex="-1" data-testid="alt-stub-route">
  alt:{router.path}
</main>
