<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import {
    Wa1500ImportWorkflow,
    type Shooter,
    type Wa1500Client,
    type Wa1500Mode,
    type Wa1500Shooter,
  } from "../lib/wa1500Import.svelte";
  import Badge from "../lib/ui/Badge.svelte";
  import Button from "../lib/ui/Button.svelte";
  import Dialog from "../lib/ui/Dialog.svelte";
  import ErrorState from "../lib/ui/ErrorState.svelte";
  import Field from "../lib/ui/Field.svelte";
  import Input from "../lib/ui/Input.svelte";
  import LoadingState from "../lib/ui/LoadingState.svelte";
  import { cn } from "../lib/ui/utils";
  import ShooterForm from "./ShooterForm.svelte";

  let {
    query = "",
    initialMode = "wa1500",
    multi = false,
    onsaved,
    onclose,
    client,
  }: {
    query?: string;
    initialMode?: Wa1500Mode;
    multi?: boolean;
    onsaved: (shooter: Shooter) => void;
    onclose?: () => void;
    client?: Wa1500Client;
  } = $props();

  const uid = $props.id();
  const wa1500TabId = `${uid}-tab-wa1500`;
  const manualTabId = `${uid}-tab-manual`;

  const workflow = new Wa1500ImportWorkflow(
    untrack(() => ({
      query,
      initialMode,
      multi,
      onSaved: onsaved,
      onClose: close,
      client,
    })),
  );

  function close() {
    workflow.reset({ query, mode: initialMode });
    onclose?.();
  }

  let wa1500TabEl = $state<HTMLButtonElement | null>(null);
  let manualTabEl = $state<HTMLButtonElement | null>(null);

  const hitName = (h: Wa1500Shooter) => `${h.first_name} ${h.last_name}`;

  const initialFocus = $derived(
    untrack(() => initialMode) === "manual" ? 'input[name="first_name"]' : 'input[name="query"]',
  );

  onMount(() => {
    void workflow.init();
  });

  async function onTabKeydown(e: KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") {
      return;
    }
    e.preventDefault();
    const next: Wa1500Mode =
      e.key === "Home"
        ? "wa1500"
        : e.key === "End"
          ? "manual"
          : workflow.mode === "wa1500"
            ? "manual"
            : "wa1500";
    workflow.switchMode(next);
    await tick();
    (next === "wa1500" ? wa1500TabEl : manualTabEl)?.focus();
  }

  function search(e: SubmitEvent) {
    e.preventDefault();
    void workflow.search();
  }

  const tabClass =
    "relative min-h-11 shrink-0 cursor-pointer border-0 bg-transparent px-3 py-2 text-base text-muted outline-offset-2 hover:text-fg focus-visible:outline-3 focus-visible:outline-focus aria-selected:text-fg aria-selected:after:absolute aria-selected:after:inset-x-0 aria-selected:after:bottom-0 aria-selected:after:border-b-3 aria-selected:after:border-brand aria-selected:after:content-['']";
</script>

<Dialog
  title={workflow.title}
  autofocus={initialFocus}
  class="w-[min(40rem,calc(100vw-1.5rem))]"
  onclose={close}
>
  {#if workflow.pendingConflict}
    {@const current = workflow.pendingConflict}
    <div class="flex flex-col gap-3">
      <p class="m-0">
        {hitName(current.hit)} matches existing shooters. Update one of them with the WA1500 data, or
        create a new shooter.
      </p>
      {#if workflow.error}<ErrorState title={workflow.error} />{/if}
      <ul class="m-0 flex list-none flex-col gap-2 p-0">
        {#each current.candidates as c (c.id)}
          <li>
            <Button
              variant="secondary"
              class="h-auto w-full justify-start py-2 text-left whitespace-normal"
              disabled={workflow.busy}
              onclick={() => workflow.resolveConflictWithUpdate(c.id)}
            >
              Update {c.first_name}
              {c.last_name} · {c.waid || "no WAID"} · {c.club} · {c.country}
            </Button>
          </li>
        {/each}
      </ul>
      <div class="flex flex-wrap gap-2">
        <Button disabled={workflow.busy} onclick={() => workflow.resolveConflictWithCreate()}>
          Create new shooter
        </Button>
        <Button variant="secondary" onclick={() => workflow.cancelConflict()}>
          Back to results
        </Button>
      </div>
    </div>
  {:else if workflow.archivedMatch}
    <div class="flex flex-col gap-3">
      <div
        class="flex flex-col gap-3 rounded-lg border border-warning-fg bg-warning-bg p-4 text-warning-fg"
        role="alert"
      >
        <p class="m-0">
          {hitName(workflow.archivedMatch.hit)} matched an archived shooter ({workflow.archivedMatch
            .shooter.first_name}
          {workflow.archivedMatch.shooter.last_name}). Unarchive the shooter to import.
        </p>
      </div>
      {#if workflow.error}<ErrorState title={workflow.error} />{/if}
      <div class="flex flex-wrap gap-2">
        <Button disabled={workflow.busy} onclick={() => workflow.unarchiveAndImport()}>
          Unarchive
        </Button>
        <Button variant="secondary" onclick={() => workflow.cancelArchived()}>
          Back to results
        </Button>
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
          aria-selected={workflow.mode === "wa1500"}
          tabindex={workflow.mode === "wa1500" ? 0 : -1}
          class={cn(tabClass)}
          onclick={() => workflow.switchMode("wa1500")}
          onkeydown={onTabKeydown}
        >
          WA1500 register
        </button>
        <button
          bind:this={manualTabEl}
          type="button"
          id={manualTabId}
          role="tab"
          aria-selected={workflow.mode === "manual"}
          tabindex={workflow.mode === "manual" ? 0 : -1}
          class={cn(tabClass)}
          onclick={() => workflow.switchMode("manual")}
          onkeydown={onTabKeydown}
        >
          Manual entry
        </button>
      </div>

      {#if workflow.error}<ErrorState title={workflow.error} />{/if}

      {#if workflow.mode === "wa1500"}
        <div role="tabpanel" aria-labelledby={wa1500TabId} class="flex flex-col gap-4">
          <form class="flex flex-wrap items-end gap-3" onsubmit={search}>
            <Field label="Search WA1500" class="min-w-56 flex-1">
              <Input
                type="text"
                name="query"
                autocomplete="off"
                spellcheck={false}
                bind:value={workflow.query}
                maxlength={100}
                placeholder="Name, club or WAID…"
              />
            </Field>
            <Button type="submit" busy={workflow.searching} disabled={!workflow.query.trim()}>
              Search
            </Button>
          </form>

          {#if workflow.searching}
            <LoadingState label="Searching WA1500" />
          {:else if workflow.searched && workflow.hits.length === 0 && !workflow.error}
            <p class="m-0 text-muted" role="status">No WA1500 results</p>
          {/if}

          {#if workflow.hits.length > 0}
            <ul
              class="m-0 flex max-h-[50dvh] list-none flex-col gap-2 overflow-y-auto overscroll-contain p-0"
              aria-label="WA1500 results"
            >
              {#each workflow.hits as h (h.waid)}
                {@const importedAction = workflow.importedWaids[h.waid]}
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
                      disabled={workflow.busy}
                      aria-label={`${actionLabel} ${hitName(h)}`}
                      onclick={() => workflow.importHit(h)}
                    >
                      {actionLabel}
                    </Button>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}

          {#if multi && workflow.confirmingBulk}
            <div
              class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-alt px-3 py-2 text-sm"
            >
              <span>
                Import all {workflow.pendingHits.length} shooters?{workflow.pendingHasExisting
                  ? " Existing WAIDs will be updated."
                  : ""}
              </span>
              <div class="flex gap-2">
                <Button size="sm" onclick={() => workflow.confirmBulkImport()}>
                  Confirm import
                </Button>
                <Button size="sm" variant="secondary" onclick={() => workflow.cancelBulkImport()}>
                  Cancel
                </Button>
              </div>
            </div>
          {/if}

          {#if workflow.bulkProgress}
            <p class="m-0 text-sm text-muted" role="status">
              Importing {workflow.bulkProgress.done} of {workflow.bulkProgress.total}…
            </p>
          {:else if workflow.bulkSummary}
            <p class="m-0 text-sm text-muted" role="status">{workflow.bulkSummary}</p>
          {/if}

          {#if multi && onclose}
            <div class="flex items-center justify-between gap-2 border-t border-border pt-3">
              {#if workflow.pendingHits.length > 1 && !workflow.confirmingBulk}
                <Button
                  variant="secondary"
                  disabled={workflow.busy}
                  onclick={() => workflow.requestBulkImport()}
                >
                  Import all ({workflow.pendingHits.length})
                </Button>
              {:else}
                <span></span>
              {/if}
              <Button variant="secondary" disabled={workflow.busy} onclick={close}>Done</Button>
            </div>
          {/if}
        </div>
      {:else}
        <div role="tabpanel" aria-labelledby={manualTabId}>
          <ShooterForm
            ariaLabel="Manual shooter entry"
            submitLabel="Save shooter"
            busy={workflow.busy}
            onsubmit={(body) => workflow.saveManual(body)}
            oncancel={onclose ? close : undefined}
          />
        </div>
      {/if}
    </div>
  {/if}
</Dialog>
