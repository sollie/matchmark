<script lang="ts">
  import type { Snippet } from "svelte";
  import { cn } from "./utils";

  let {
    label,
    hint,
    error,
    group = false,
    class: className,
    children,
  }: {
    label: string;
    hint?: string;
    error?: string;
    group?: boolean;
    class?: string;
    children: Snippet;
  } = $props();
  const uid = $props.id();
  const errorId = `${uid}-error`;

  function linkError(node: HTMLElement) {
    const control =
      (node instanceof HTMLLabelElement ? node.control : null) ??
      node.querySelector('[data-date-field-input], input:not([type="hidden"]), select, textarea');
    if (!control) return;
    const ids = (control.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (error) ids.push(errorId);
    if (ids.length) control.setAttribute("aria-describedby", ids.join(" "));
    else control.removeAttribute("aria-describedby");
  }
</script>

<div class={cn("flex flex-col gap-1", className)}>
  {#if group}
    <div class="flex flex-col gap-1" {@attach linkError}>
      <span class="text-sm font-medium text-fg">{label}</span>
      {@render children()}
      {#if hint}<span class="text-sm text-muted">{hint}</span>{/if}
    </div>
  {:else}
    <label class="flex flex-col gap-1" {@attach linkError}>
      <span class="text-sm font-medium text-fg">{label}</span>
      {@render children()}
      {#if hint}<span class="text-sm text-muted">{hint}</span>{/if}
    </label>
  {/if}
  {#if error}<span id={errorId} class="text-sm text-danger-fg" role="alert">{error}</span>{/if}
</div>
