<script lang="ts">
  import { onDestroy } from "svelte";
  import { api } from "../lib/api/client";
  import { failure } from "../lib/api/util";
  import { queryParams, router, updateQuery } from "../lib/router.svelte";
  import type { components } from "../lib/api/schema";
  import Wa1500Import from "./Wa1500Import.svelte";
  import ShooterForm from "./ShooterForm.svelte";
  import ShooterMerge from "./ShooterMerge.svelte";
  import Badge from "../lib/ui/Badge.svelte";
  import Button from "../lib/ui/Button.svelte";
  import ConfirmDialog from "../lib/ui/ConfirmDialog.svelte";
  import Dialog from "../lib/ui/Dialog.svelte";
  import ErrorState from "../lib/ui/ErrorState.svelte";
  import Field from "../lib/ui/Field.svelte";
  import Input from "../lib/ui/Input.svelte";
  import Table from "../lib/ui/Table.svelte";
  import ClassChips from "../lib/ClassChips.svelte";

  type Shooter = components["schemas"]["Shooter"];
  type ShooterListItem = components["schemas"]["ShooterListItem"];
  type ShooterMatch = components["schemas"]["ShooterDetail"]["matches"][number];
  type ShooterInput = components["schemas"]["ShooterInput"];

  let shooters = $state<ShooterListItem[]>([]);
  let expanded = $state<number | null>(null);
  let matches = $state<ShooterMatch[]>([]);
  let editing = $state<ShooterListItem | null>(null);
  let editError = $state("");
  let saving = $state(false);
  let error = $state("");
  let query = $state("");
  let importDialog = $state<{ mode: "wa1500" | "manual"; query: string } | null>(null);
  let notice = $state("");
  let merging = $state<ShooterListItem | null>(null);
  let blocked = $state<{ shooter: ShooterListItem; matches: ShooterMatch[] } | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let loadId = 0;

  async function load(raw = query) {
    const id = ++loadId;
    const q = raw.trim();
    const result = await api.GET("/api/shooters", {
      params: { query: q ? { q, limit: 100, include_archived: true } : {} },
    });
    if (id !== loadId) return;
    if (result.data) shooters = result.data.shooters;
    else error = failure(result);
  }

  function commitSearch() {
    const q = query.trim();
    const before = router.search;
    updateQuery({ q: q || null }, { push: true });
    if (router.search === before) {
      void load(q);
    }
  }

  function onenter(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return;
    clearTimeout(timer);
    commitSearch();
  }

  function onsearch() {
    clearTimeout(timer);
    timer = setTimeout(commitSearch, 250);
  }

  function openImport(mode: "wa1500" | "manual", initialQuery = "") {
    importDialog = { mode, query: initialQuery };
  }

  async function imported(s: Shooter) {
    notice = `Saved ${s.first_name} ${s.last_name}.`;
    await load(query);
  }

  async function merged(target: Shooter) {
    const source = merging;
    merging = null;
    notice = `Merged ${source?.first_name} ${source?.last_name} into ${target.first_name} ${target.last_name}.`;
    expanded = null;
    await load();
  }

  $effect(() => {
    const q = queryParams().get("q") ?? "";
    clearTimeout(timer);
    query = q;
    void load(q);
  });

  onDestroy(() => clearTimeout(timer));

  async function saveEdit(body: ShooterInput) {
    if (!editing || saving) return;
    editError = "";
    saving = true;
    try {
      const result = await api.PUT("/api/shooters/{shooterID}", {
        params: { path: { shooterID: editing.id } },
        body,
      });
      if (!result.response.ok) {
        editError = failure(result);
        return;
      }
      editing = null;
      await load();
    } finally {
      saving = false;
    }
  }

  async function fetchMatches(s: ShooterListItem) {
    const result = await api.GET("/api/shooters/{shooterID}", {
      params: { path: { shooterID: s.id } },
    });
    if (!result.data) {
      error = failure(result);
      return null;
    }
    return result.data.matches;
  }

  async function toggleMatches(s: ShooterListItem) {
    if (expanded === s.id) {
      expanded = null;
      return;
    }
    const loaded = await fetchMatches(s);
    if (!loaded) return;
    matches = loaded;
    expanded = s.id;
  }

  async function explainBlocked(s: ShooterListItem) {
    const loaded = await fetchMatches(s);
    if (loaded) blocked = { shooter: s, matches: loaded };
  }

  const entriesLabel = (n: number) => `Entered in ${n} ${n === 1 ? "match" : "matches"}`;

  function startEdit(s: ShooterListItem) {
    editError = "";
    editing = s;
  }

  function cancelEdit() {
    editing = null;
    editError = "";
  }

  async function setArchived(s: ShooterListItem, archive: boolean) {
    error = "";
    const result = await (archive
      ? api.POST("/api/shooters/{shooterID}/archive", { params: { path: { shooterID: s.id } } })
      : api.POST("/api/shooters/{shooterID}/unarchive", { params: { path: { shooterID: s.id } } }));
    if (!result.response.ok) error = failure(result);
    await load();
  }

  let pendingDelete = $state<ShooterListItem | null>(null);

  async function remove(s: ShooterListItem) {
    pendingDelete = null;
    error = "";
    const result = await api.DELETE("/api/shooters/{shooterID}", {
      params: { path: { shooterID: s.id } },
    });
    if (!result.response.ok) error = failure(result);
    await load();
  }
</script>

<div class="flex flex-col gap-4">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <h1 class="m-0 text-xl">Shooters</h1>
    <div class="flex flex-wrap gap-2">
      <Button onclick={() => openImport("wa1500")}>Import from WA1500</Button>
      <Button variant="secondary" onclick={() => openImport("manual")}>Add shooter manually</Button>
    </div>
  </div>
  {#if error}<ErrorState title={error} />{/if}
  {#if notice}<p class="m-0 text-success-fg" role="status">{notice}</p>{/if}

  <Field label="Filter shooters" class="max-w-md">
    <Input
      type="search"
      name="q"
      enterkeyhint="search"
      autocomplete="off"
      spellcheck={false}
      bind:value={query}
      oninput={onsearch}
      onkeydown={onenter}
      placeholder="Filter by name or WAID…"
    />
  </Field>

  {#if merging}
    <ShooterMerge source={merging} onmerged={merged} oncancel={() => (merging = null)} />
  {/if}

  {#if blocked}
    {@const b = blocked}
    {@const finished = b.matches.filter((m) => m.status === "finished")}
    <Dialog
      title={`Can't delete ${b.shooter.first_name} ${b.shooter.last_name}`}
      onclose={() => (blocked = null)}
    >
      <div class="flex flex-col gap-3">
        <p class="m-0">
          {b.shooter.first_name}
          {b.shooter.last_name} is entered in these matches:
        </p>
        <ul class="m-0 list-disc pl-5">
          {#each b.matches as m (m.id)}
            <li>
              <a class="text-link" href={`/admin/matches/${m.id}`}>{m.name}</a>, {m.date}, {m.status}
            </li>
          {/each}
        </ul>
        {#if finished.length > 0}
          <p class="m-0">
            Entries in finished matches cannot be removed, so archive or merge this shooter instead.
          </p>
        {:else}
          <p class="m-0">
            Remove the entries from these matches first, or archive or merge this shooter instead.
          </p>
        {/if}
        <div class="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onclick={() => {
              const s = b.shooter;
              blocked = null;
              setArchived(s, !s.archived);
            }}
          >
            {b.shooter.archived ? "Unarchive" : "Archive"}
          </Button>
          <Button
            variant="secondary"
            onclick={() => {
              merging = b.shooter;
              blocked = null;
            }}
          >
            Merge into…
          </Button>
          <Button onclick={() => (blocked = null)}>Close</Button>
        </div>
      </div>
    </Dialog>
  {/if}

  {#if importDialog}
    <Wa1500Import
      query={importDialog.query}
      initialMode={importDialog.mode}
      multi
      onsaved={imported}
      onclose={() => (importDialog = null)}
    />
  {/if}

  {#if editing}
    {@const current = editing}
    <Dialog
      title={`Edit ${current.first_name} ${current.last_name}`}
      autofocus={'input[name="first_name"]'}
      onclose={cancelEdit}
    >
      <div class="flex flex-col gap-3">
        {#if editError}<ErrorState title={editError} />{/if}
        <ShooterForm
          ariaLabel="Edit shooter"
          initial={{
            last_name: current.last_name,
            first_name: current.first_name,
            country: current.country,
            club: current.club,
            waid: current.waid,
          }}
          submitLabel="Save"
          busy={saving}
          onsubmit={saveEdit}
          oncancel={cancelEdit}
        />
      </div>
    </Dialog>
  {/if}

  <Table label="Shooters list">
    <thead>
      <tr>
        <th scope="col">Name</th>
        <th scope="col">Country</th>
        <th scope="col">Club</th>
        <th scope="col">WAID</th>
        <th scope="col">Entries</th>
        <th scope="col"><span class="sr-only">Actions</span></th>
      </tr>
    </thead>
    <tbody>
      {#each shooters as s (s.id)}
        <tr class="[content-visibility:auto] [contain-intrinsic-size:auto_none_auto_4rem]">
          <td>
            <div class="flex flex-col items-start gap-1">
              <span class="font-semibold">
                {s.first_name}
                {s.last_name}
              </span>
              {#if s.archived}<Badge>Archived</Badge>{/if}
              <ClassChips classifications={s.classifications} />
            </div>
          </td>
          <td>{s.country}</td>
          <td>{s.club}</td>
          <td>{s.waid || "—"}</td>
          <td>
            {#if s.entry_count > 0}
              <Button
                variant="secondary"
                size="sm"
                aria-expanded={expanded === s.id}
                onclick={() => toggleMatches(s)}
              >
                {entriesLabel(s.entry_count)}
              </Button>
              {#if expanded === s.id}
                <ul class="m-0 mt-2 list-disc pl-5">
                  {#each matches as m (m.id)}
                    <li>
                      <a class="text-link" href={`/admin/matches/${m.id}`}>{m.name}</a>, {m.date}, {m.status}
                    </li>
                  {/each}
                </ul>
              {/if}
            {:else}
              <span class="text-muted">None</span>
            {/if}
          </td>
          <td>
            <div class="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onclick={() => startEdit(s)}>Edit</Button>
              {#if s.archived}
                <Button variant="secondary" size="sm" onclick={() => setArchived(s, false)}>
                  Unarchive
                </Button>
              {:else}
                <Button variant="secondary" size="sm" onclick={() => setArchived(s, true)}>
                  Archive
                </Button>
              {/if}
              <Button variant="secondary" size="sm" onclick={() => (merging = s)}>
                Merge into…
              </Button>
              <Button
                variant="danger"
                size="sm"
                aria-disabled={s.entry_count > 0 ? "true" : undefined}
                onclick={() => (s.entry_count > 0 ? explainBlocked(s) : (pendingDelete = s))}
              >
                Delete
              </Button>
            </div>
          </td>
        </tr>
      {:else}
        <tr>
          <td colspan="6" class="text-muted">
            {#if query.trim()}
              <div class="flex flex-wrap items-center gap-3">
                <span>No matching shooters.</span>
                <Button
                  size="sm"
                  variant="secondary"
                  onclick={() => openImport("wa1500", query.trim())}
                >
                  Search wa1500.org for “{query.trim()}”
                </Button>
              </div>
            {:else}
              No shooters yet.
            {/if}
          </td>
        </tr>
      {/each}
    </tbody>
  </Table>
</div>

{#if pendingDelete}
  {@const target = pendingDelete}
  <ConfirmDialog
    title={`Delete ${target.first_name} ${target.last_name}?`}
    description="This permanently removes the shooter."
    confirmLabel="Delete"
    onconfirm={() => remove(target)}
    oncancel={() => (pendingDelete = null)}
  />
{/if}
