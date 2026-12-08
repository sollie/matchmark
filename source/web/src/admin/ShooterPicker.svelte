<script lang="ts">
  import { onDestroy, untrack } from "svelte";

  import { api } from "../lib/api/client";
  import type { components } from "../lib/api/schema";

  import Badge from "../lib/ui/Badge.svelte";
  import Field from "../lib/ui/Field.svelte";
  import Input from "../lib/ui/Input.svelte";

  type Shooter = components["schemas"]["Shooter"];

  let {
    label = "Shooter",
    exclude = [],
    excludeLabel,
    required = false,
    error = "",
    initial = null,
    onselect,
    onadd,
  }: {
    label?: string;
    exclude?: number[];
    excludeLabel?: string;
    required?: boolean;
    error?: string;
    initial?: Shooter | null;
    onselect: (shooter: Shooter | null) => void;
    onadd?: (query: string) => void;
  } = $props();

  const uid = $props.id();
  const listId = `${uid}-list`;
  const optionId = (i: number) => `${uid}-opt-${i}`;

  let text = $state(untrack(() => (initial ? `${initial.first_name} ${initial.last_name}` : "")));
  let results = $state<Shooter[]>([]);
  let open = $state(false);
  let loading = $state(false);
  let searched = $state(false);
  let active = $state(-1);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sequence = 0;
  let container: HTMLDivElement | undefined;

  const trimmed = $derived(text.trim());
  const nonExcluded = $derived(results.filter((s) => !exclude.includes(s.id)));
  const visible = $derived(nonExcluded.filter((s) => !s.archived));
  const entered = $derived(
    excludeLabel && trimmed ? results.filter((s) => exclude.includes(s.id) && !s.archived) : [],
  );
  const archived = $derived(nonExcluded.filter((s) => s.archived));
  const shownCount = $derived(visible.length + entered.length + archived.length);
  const optionCount = $derived(visible.length + (onadd ? 1 : 0));
  const addLabel = $derived(
    trimmed ? `Search WA1500 for “${trimmed}”…` : "Import from WA1500 or add manually…",
  );

  async function search(q: string) {
    const current = ++sequence;
    loading = true;
    const term = q.trim();
    const result = await api.GET("/api/shooters", {
      params: {
        query: {
          q: term || undefined,
          include_archived: term ? true : undefined,
          limit: Math.min(20 + exclude.length, 100),
        },
      },
    });
    if (current !== sequence) return;
    loading = false;
    results = result.data?.shooters ?? [];
    searched = true;
    active = visible.length > 0 ? 0 : -1;
  }

  onDestroy(() => {
    clearTimeout(timer);
    sequence++;
  });

  function oninput() {
    sequence++;
    results = [];
    searched = false;
    loading = true;
    onselect(null);
    open = true;
    active = -1;
    clearTimeout(timer);
    timer = setTimeout(() => search(text), 250);
  }

  function onfocus() {
    open = true;
    if (!searched) search(text);
  }

  function choose(s: Shooter) {
    clearTimeout(timer);
    sequence++;
    loading = false;
    text = `${s.first_name} ${s.last_name}`;
    open = false;
    onselect(s);
  }

  function add() {
    open = false;
    onadd?.(text.trim());
  }

  function activate(i: number) {
    if (i < visible.length) choose(visible[i]);
    else add();
  }

  function listHandlers(list: HTMLElement) {
    const keepFocus = (e: MouseEvent) => e.preventDefault();
    const pick = (e: MouseEvent) => {
      const option = (e.target as Element).closest<HTMLElement>("[data-index]");
      if (option) activate(Number(option.dataset.index));
    };
    list.addEventListener("mousedown", keepFocus);
    list.addEventListener("click", pick);
    return () => {
      list.removeEventListener("mousedown", keepFocus);
      list.removeEventListener("click", pick);
    };
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        open = true;
        if (!searched) search(text);
        return;
      }
      if (optionCount === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      active = (active + step + optionCount) % optionCount;
    } else if (e.key === "Enter" && open && active >= 0 && active < optionCount) {
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      activate(active);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      open = false;
    }
  }

  function onblur(e: FocusEvent) {
    const next = e.relatedTarget as Node | null;
    if (!next || !container?.contains(next)) open = false;
  }
</script>

<div class="relative" bind:this={container}>
  <Field {label} {error}>
    <Input
      type="text"
      name="shooter"
      role="combobox"
      autocomplete="off"
      spellcheck={false}
      aria-expanded={open}
      aria-controls={listId}
      aria-autocomplete="list"
      aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
      {required}
      aria-invalid={error ? true : undefined}
      bind:value={text}
      {oninput}
      {onfocus}
      {onkeydown}
      {onblur}
    />
  </Field>
  <ul
    id={listId}
    role="listbox"
    aria-label={label}
    aria-busy={loading}
    hidden={!open}
    {@attach listHandlers}
    class="absolute inset-x-0 z-10 m-0 max-h-64 list-none overflow-y-auto overscroll-contain rounded-md border border-border bg-surface p-0 text-fg shadow-overlay"
  >
    {#each visible as s, i (s.id)}
      <li
        id={optionId(i)}
        role="option"
        aria-selected={i === active}
        class="cursor-pointer px-3 py-2 aria-selected:bg-brand-tint"
        data-index={i}
      >
        {s.first_name}
        {s.last_name} · {s.waid || "no WAID"} · {s.club} · {s.country}
      </li>
    {/each}
    {#each entered as s (s.id)}
      <li role="option" aria-selected="false" aria-disabled="true" class="px-3 py-2 text-muted">
        {s.first_name}
        {s.last_name} · {s.waid || "no WAID"} · {s.club} · {s.country}
        <Badge>{excludeLabel}</Badge>
      </li>
    {/each}
    {#each archived as s (s.id)}
      <li role="option" aria-selected="false" aria-disabled="true" class="px-3 py-2 text-muted">
        {s.first_name}
        {s.last_name} · {s.waid || "no WAID"} · {s.club} · {s.country}
        <Badge>Archived</Badge>
      </li>
    {/each}
    {#if searched && !loading && shownCount === 0}
      <li class="px-3 py-2 text-muted" role="presentation">No match</li>
    {/if}
    {#if onadd}
      <li
        id={optionId(visible.length)}
        role="option"
        aria-selected={active === visible.length}
        class="cursor-pointer border-t border-border px-3 py-2 font-semibold aria-selected:bg-brand-tint"
        data-index={visible.length}
      >
        {addLabel}
      </li>
    {/if}
  </ul>
</div>
