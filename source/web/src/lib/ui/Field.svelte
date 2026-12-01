<script lang="ts">
  import type { Snippet } from "svelte";
  import { cn } from "./utils";

  let {
    label,
    hint,
    error,
    class: className,
    children,
  }: {
    label: string;
    hint?: string;
    error?: string;
    class?: string;
    children: Snippet;
  } = $props();
  const uid = $props.id();
  const errorId = `${uid}-error`;

  function linkError(node: HTMLLabelElement) {
    const control = node.control ?? node.querySelector("input, select, textarea");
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
  <label class="flex flex-col gap-1" {@attach linkError}>
    <span class="text-sm font-medium text-fg">{label}</span>
    {@render children()}
    {#if hint}<span class="text-sm text-muted">{hint}</span>{/if}
  </label>
  {#if error}<span id={errorId} class="text-sm text-danger-fg" role="alert">{error}</span>{/if}
</div>
