<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { api } from "../lib/api/client";
  import { failure } from "../lib/api/util";
  import type { components } from "../lib/api/schema";
  import Badge from "../lib/ui/Badge.svelte";
  import Button from "../lib/ui/Button.svelte";
  import Dialog from "../lib/ui/Dialog.svelte";
  import ErrorState from "../lib/ui/ErrorState.svelte";
  import Field from "../lib/ui/Field.svelte";
  import Input from "../lib/ui/Input.svelte";
  import LoadingState from "../lib/ui/LoadingState.svelte";
  import { cn } from "../lib/ui/utils";
  import ShooterForm from "./ShooterForm.svelte";

  type Shooter = components["schemas"]["Shooter"];
  type ShooterInput = components["schemas"]["ShooterInput"];
  type Hit = components["schemas"]["Wa1500Shooter"];
  type ImportExtra = { update_shooter_id?: number; create_new?: boolean };
  type Mode = "wa1500" | "manual";

  let {
    query = "",
    initialMode = "wa1500",
    multi = false,
    onsaved,
    onclose,
  }: {
    query?: string;
    initialMode?: Mode;
    multi?: boolean;
    onsaved: (shooter: Shooter) => void;
    onclose?: () => void;
  } = $props();

  const uid = $props.id();
  const wa1500TabId = `${uid}-tab-wa1500`;
  const manualTabId = `${uid}-tab-manual`;

  let mode = $state<Mode>(untrack(() => initialMode));
  let text = $state(untrack(() => query));
  let hits = $state<Hit[]>([]);
  let searched = $state(false);
  let searching = $state(false);
  let error = $state("");
  let pending = $state<{ hit: Hit; candidates: Shooter[] } | null>(null);
  let busy = $state(false);
  let archivedMatch = $state<{ hit: Hit; shooter: Shooter; extra: ImportExtra } | null>(null);
  let importedWaids = $state<Record<string, "created" | "updated">>({});
  let confirmingBulk = $state(false);
  let bulkProgress = $state<{ done: number; total: number } | null>(null);
  let bulkSummary = $state("");

  let wa1500TabEl = $state<HTMLButtonElement | null>(null);
  let manualTabEl = $state<HTMLButtonElement | null>(null);

  const hitName = (h: Hit) => `${h.first_name} ${h.last_name}`;
  const importBody = (h: Hit) => ({
    waid: h.waid,
    first_name: h.first_name,
    last_name: h.last_name,
    country: h.country,
    club: h.club,
  });
  const pendingHits = $derived(hits.filter((h) => !importedWaids[h.waid]));
  const pendingHasExisting = $derived(pendingHits.some((h) => h.exists));

  const dialogTitle = $derived(
    pending
      ? "Name already exists"
      : archivedMatch
        ? "Archived shooter"
        : mode === "manual"
          ? "Add shooter manually"
          : "Import from WA1500",
  );

  const initialFocus = $derived(
    untrack(() => initialMode) === "manual" ? 'input[name="first_name"]' : 'input[name="query"]',
  );

  onMount(() => {
    if (mode === "wa1500" && text.trim()) runSearch();
  });

  function switchMode(next: Mode) {
    mode = next;
    error = "";
    confirmingBulk = false;
    bulkSummary = "";
  }

  async function onTabKeydown(e: KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") {
      return;
    }
    e.preventDefault();
    const next: Mode =
      e.key === "Home"
        ? "wa1500"
        : e.key === "End"
          ? "manual"
          : mode === "wa1500"
            ? "manual"
            : "wa1500";
    switchMode(next);
    await tick();
    (next === "wa1500" ? wa1500TabEl : manualTabEl)?.focus();
  }

  function search(e: SubmitEvent) {
    e.preventDefault();
    runSearch();
  }

  async function runSearch() {
    const q = text.trim();
    if (!q) return;
    error = "";
    confirmingBulk = false;
    bulkSummary = "";
    searching = true;
    const result = await api.GET("/api/wa1500/search", { params: { query: { q } } });
    searching = false;
    searched = true;
    if (result.data) {
      hits = result.data.results;
      return;
    }
    hits = [];
    error = failure(result);
    if (result.response.status === 503) mode = "manual";
  }

  async function finish(id: number, importedHit?: { waid: string; action: "created" | "updated" }) {
    const result = await api.GET("/api/shooters/{shooterID}", {
      params: { path: { shooterID: id } },
    });
    if (!result.data) {
      error = failure(result);
      return;
    }
    if (importedHit && multi) {
      importedWaids = { ...importedWaids, [importedHit.waid]: importedHit.action };
      onsaved(result.data);
      return;
    }
    onsaved(result.data);
    onclose?.();
  }

  async function runImport(hit: Hit, extra: ImportExtra = {}) {
    error = "";
    archivedMatch = null;
    busy = true;
    const result = await api.POST("/api/shooters/import", {
      body: { ...importBody(hit), ...extra },
    });
    busy = false;
    if (result.response.status === 409 && result.error && "candidates" in result.error) {
      pending = { hit, candidates: result.error.candidates };
      return;
    }
    if (result.response.status === 409 && result.error && "shooter" in result.error) {
      pending = null;
      archivedMatch = { hit, shooter: result.error.shooter, extra };
      return;
    }
    if (!result.data) {
      pending = null;
      error = failure(result);
      return;
    }
    pending = null;
    await finish(result.data.id, { waid: hit.waid, action: result.data.action });
  }

  async function runImportAll() {
    const batch = [...pendingHits];
    if (batch.length === 0) return;
    confirmingBulk = false;
    error = "";
    bulkSummary = "";
    busy = true;
    bulkProgress = { done: 0, total: batch.length };
    let importedCount = 0;
    let skippedCount = 0;
    for (const h of batch) {
      const result = await api.POST("/api/shooters/import", { body: importBody(h) });
      if (result.data) {
        await finish(result.data.id, { waid: h.waid, action: result.data.action });
        importedCount++;
      } else {
        skippedCount++;
      }
      bulkProgress = { done: importedCount + skippedCount, total: batch.length };
    }
    busy = false;
    bulkProgress = null;
    bulkSummary =
      skippedCount > 0
        ? `Imported ${importedCount} of ${batch.length}. ${skippedCount} ${skippedCount === 1 ? "needs" : "need"} individual review.`
        : `Imported ${importedCount} ${importedCount === 1 ? "shooter" : "shooters"}.`;
  }

  async function unarchiveAndImport() {
    if (!archivedMatch) return;
    const { hit, shooter, extra } = archivedMatch;
    busy = true;
    const result = await api.POST("/api/shooters/{shooterID}/unarchive", {
      params: { path: { shooterID: shooter.id } },
    });
    busy = false;
    if (!result.response.ok) {
      error = failure(result);
      return;
    }
    await runImport(hit, extra);
  }

  async function saveManual(body: ShooterInput) {
    error = "";
    busy = true;
    const result = await api.POST("/api/shooters", { body });
    busy = false;
    if (!result.data) {
      error = failure(result);
      return;
    }
    await finish(result.data.id);
  }

  const tabClass =
    "relative min-h-11 shrink-0 cursor-pointer border-0 bg-transparent px-3 py-2 text-base text-muted outline-offset-2 hover:text-fg focus-visible:outline-3 focus-visible:outline-focus aria-selected:text-fg aria-selected:after:absolute aria-selected:after:inset-x-0 aria-selected:after:bottom-0 aria-selected:after:border-b-3 aria-selected:after:border-brand aria-selected:after:content-['']";
</script>

<Dialog
  title={dialogTitle}
  autofocus={initialFocus}
  class="w-[min(40rem,calc(100vw-1.5rem))]"
  {onclose}
>
  {#if pending}
    {@const current = pending}
    <div class="flex flex-col gap-3">
      <p class="m-0">
        {hitName(current.hit)} matches existing shooters. Update one of them with the WA1500 data, or
        create a new shooter.
      </p>
      {#if error}<ErrorState title={error} />{/if}
      <ul class="m-0 flex list-none flex-col gap-2 p-0">
        {#each current.candidates as c (c.id)}
          <li>
            <Button
              variant="secondary"
              class="h-auto w-full justify-start py-2 text-left whitespace-normal"
              disabled={busy}
              onclick={() => runImport(current.hit, { update_shooter_id: c.id })}
            >
              Update {c.first_name}
              {c.last_name} · {c.waid || "no WAID"} · {c.club} · {c.country}
            </Button>
          </li>
        {/each}
      </ul>
      <div class="flex flex-wrap gap-2">
        <Button disabled={busy} onclick={() => runImport(current.hit, { create_new: true })}>
          Create new shooter
        </Button>
        <Button variant="secondary" onclick={() => (pending = null)}>Back to results</Button>
      </div>
    </div>
  {:else if archivedMatch}
    <div class="flex flex-col gap-3">
      <div
        class="flex flex-col gap-3 rounded-lg border border-warning-fg bg-warning-bg p-4 text-warning-fg"
        role="alert"
      >
        <p class="m-0">
          {hitName(archivedMatch.hit)} matched an archived shooter ({archivedMatch.shooter
            .first_name}
          {archivedMatch.shooter.last_name}). Unarchive the shooter to import.
        </p>
      </div>
      {#if error}<ErrorState title={error} />{/if}
      <div class="flex flex-wrap gap-2">
        <Button disabled={busy} onclick={unarchiveAndImport}>Unarchive</Button>
        <Button variant="secondary" onclick={() => (archivedMatch = null)}>Back to results</Button>
      </div>
    </div>
  {:else}
    <div class="flex flex-col gap-4">
      <div
        role="tablist"
        aria-label="Add shooter method"
        class="flex flex-nowrap gap-1 overflow-x-auto border-b border-border"
      >
        <button
          bind:this={wa1500TabEl}
          type="button"
          id={wa1500TabId}
          role="tab"
          aria-selected={mode === "wa1500"}
          tabindex={mode === "wa1500" ? 0 : -1}
          class={cn(tabClass)}
          onclick={() => switchMode("wa1500")}
          onkeydown={onTabKeydown}
        >
          WA1500 register
        </button>
        <button
          bind:this={manualTabEl}
          type="button"
          id={manualTabId}
          role="tab"
          aria-selected={mode === "manual"}
          tabindex={mode === "manual" ? 0 : -1}
          class={cn(tabClass)}
          onclick={() => switchMode("manual")}
          onkeydown={onTabKeydown}
        >
          Manual entry
        </button>
      </div>

      {#if error}<ErrorState title={error} />{/if}

      {#if mode === "wa1500"}
        <div role="tabpanel" aria-labelledby={wa1500TabId} class="flex flex-col gap-4">
          <form class="flex flex-wrap items-end gap-3" onsubmit={search}>
            <Field label="Search WA1500" class="min-w-56 flex-1">
              <Input
                type="text"
                name="query"
                autocomplete="off"
                spellcheck={false}
                bind:value={text}
                maxlength={100}
                placeholder="Name, club or WAID…"
              />
            </Field>
            <Button type="submit" busy={searching} disabled={!text.trim()}>Search</Button>
          </form>

          {#if searching}
            <LoadingState label="Searching WA1500" />
          {:else if searched && hits.length === 0 && !error}
            <p class="m-0 text-muted" role="status">No WA1500 results</p>
          {/if}

          {#if hits.length > 0}
            <ul
              class="m-0 flex max-h-[50dvh] list-none flex-col gap-2 overflow-y-auto overscroll-contain p-0"
              aria-label="WA1500 results"
            >
              {#each hits as h (h.waid)}
                {@const importedAction = importedWaids[h.waid]}
                {@const meta = [h.waid, h.club, h.country].filter(Boolean).join(" · ")}
                {@const actionLabel = h.exists ? "Re-import" : "Import"}
                <li
                  class="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2"
                >
                  <div class="min-w-0 flex-1">
                    <div class="font-medium text-fg">{hitName(h)}</div>
                    {#if meta}
                      <div class="text-sm text-muted">{meta}</div>
                    {/if}
                  </div>
                  {#if importedAction}
                    <Badge tone="success" class="shrink-0">
                      {importedAction === "updated" ? "Updated" : "Imported"}
                    </Badge>
                  {:else}
                    <Button
                      size="sm"
                      variant={h.exists ? "secondary" : "primary"}
                      class="shrink-0"
                      disabled={busy}
                      aria-label={`${actionLabel} ${hitName(h)}`}
                      onclick={() => runImport(h)}
                    >
                      {actionLabel}
                    </Button>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}

          {#if multi && confirmingBulk}
            <div
              class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-alt px-3 py-2 text-sm"
            >
              <span>
                Import all {pendingHits.length} shooters?{pendingHasExisting
                  ? " Existing WAIDs will be updated."
                  : ""}
              </span>
              <div class="flex gap-2">
                <Button size="sm" onclick={runImportAll}>Confirm import</Button>
                <Button size="sm" variant="secondary" onclick={() => (confirmingBulk = false)}>
                  Cancel
                </Button>
              </div>
            </div>
          {/if}

          {#if bulkProgress}
            <p class="m-0 text-sm text-muted" role="status">
              Importing {bulkProgress.done} of {bulkProgress.total}…
            </p>
          {:else if bulkSummary}
            <p class="m-0 text-sm text-muted" role="status">{bulkSummary}</p>
          {/if}

          {#if multi && onclose}
            <div class="flex items-center justify-between gap-2 border-t border-border pt-3">
              {#if pendingHits.length > 1 && !confirmingBulk}
                <Button variant="secondary" disabled={busy} onclick={() => (confirmingBulk = true)}>
                  Import all ({pendingHits.length})
                </Button>
              {:else}
                <span></span>
              {/if}
              <Button variant="secondary" disabled={busy} onclick={onclose}>Done</Button>
            </div>
          {/if}
        </div>
      {:else}
        <div role="tabpanel" aria-labelledby={manualTabId}>
          <ShooterForm
            ariaLabel="Manual shooter entry"
            submitLabel="Save shooter"
            {busy}
            onsubmit={saveManual}
            oncancel={onclose}
          />
        </div>
      {/if}
    </div>
  {/if}
</Dialog>
