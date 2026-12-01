<script lang="ts">
  import { api } from "../lib/api/client";
  import { failure } from "../lib/api/util";
  import { router, updateQuery } from "../lib/router.svelte";
  import Button from "../lib/ui/Button.svelte";
  import ErrorState from "../lib/ui/ErrorState.svelte";
  import Field from "../lib/ui/Field.svelte";
  import Input from "../lib/ui/Input.svelte";
  import Table from "../lib/ui/Table.svelte";
  import type { components } from "../lib/api/schema";

  type Entry = components["schemas"]["AuditEntry"];

  const pageSize = 25;

  let entries = $state<Entry[]>([]);
  let total = $state(0);
  let page = $state(1);
  let user = $state("");
  let action = $state("");
  let from = $state("");
  let to = $state("");
  let error = $state("");
  let loading = $state(false);
  let loadId = 0;

  const pages = $derived(Math.max(1, Math.ceil(total / pageSize)));

  function parsePage(raw: string | null): number {
    if (!raw || !/^\d+$/.test(raw)) return 1;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n >= 1 ? n : 1;
  }

  function readQuery(search: string) {
    const params = new URLSearchParams(search);
    return {
      page: parsePage(params.get("page")),
      user: params.get("user") ?? "",
      action: params.get("action") ?? "",
      from: params.get("from") ?? "",
      to: params.get("to") ?? "",
    };
  }

  async function load(filters: {
    page: number;
    user: string;
    action: string;
    from: string;
    to: string;
  }) {
    const id = ++loadId;
    error = "";
    loading = true;
    try {
      const result = await api.GET("/api/audit-log", {
        params: {
          query: {
            page: filters.page,
            page_size: pageSize,
            user: filters.user.trim() || undefined,
            action: filters.action.trim() || undefined,
            from: filters.from || undefined,
            to: filters.to || undefined,
          },
        },
      });
      if (id !== loadId) return;
      if (result.data) {
        entries = result.data.entries;
        total = result.data.total;
      } else {
        error = failure(result);
      }
    } finally {
      if (id === loadId) loading = false;
    }
  }

  $effect(() => {
    const next = readQuery(router.search);
    page = next.page;
    user = next.user;
    action = next.action;
    from = next.from;
    to = next.to;
    void load(next);
  });

  function search(e: SubmitEvent) {
    e.preventDefault();
    const nextUser = user.trim();
    const nextAction = action.trim();
    const before = router.search;
    updateQuery(
      {
        page: null,
        user: nextUser || null,
        action: nextAction || null,
        from: from || null,
        to: to || null,
      },
      { push: true },
    );
    if (router.search === before) {
      void load({ page: 1, user: nextUser, action: nextAction, from, to });
    }
  }

  function go(next: number) {
    updateQuery({ page: next > 1 ? next : null }, { push: true });
  }
</script>

<div class="flex flex-col gap-4">
  <h1 class="m-0 text-xl">Audit log</h1>
  {#if error}<ErrorState title={error} />{/if}

  <form
    class="grid gap-4 rounded-xl border border-border bg-surface p-4 shadow-card sm:grid-cols-2 lg:grid-cols-[1fr_1fr_10rem_10rem_auto] lg:items-end"
    onsubmit={search}
    aria-label="Audit log filter"
  >
    <Field label="User">
      <Input
        name="user"
        bind:value={user}
        autocomplete="off"
        autocorrect="off"
        autocapitalize="none"
        spellcheck={false}
      />
    </Field>
    <Field label="Action">
      <Input
        name="action"
        bind:value={action}
        placeholder="e.g. segment.lock…"
        autocomplete="off"
        autocorrect="off"
        autocapitalize="none"
        spellcheck={false}
      />
    </Field>
    <Field label="From"><Input type="date" name="from" bind:value={from} /></Field>
    <Field label="To"><Input type="date" name="to" bind:value={to} /></Field>
    <Button type="submit" busy={loading}>Filter</Button>
  </form>
  <p class="m-0 text-sm text-muted">
    Entries are kept forever and cannot be edited or deleted. Dates are UTC.
  </p>

  <Table label="Audit log entries" tableLabel="Audit log">
    <thead>
      <tr><th>Time</th><th>User</th><th>Action</th><th>Target</th><th>Details</th><th>IP</th></tr>
    </thead>
    <tbody>
      {#each entries as e (e.id)}
        <tr>
          <td class="whitespace-nowrap">{new Date(e.time).toLocaleString()}</td>
          <td>{e.username}</td>
          <td class="font-mono text-sm">{e.action}</td>
          <td>{e.target}</td>
          <td>{e.details}</td>
          <td class="font-mono text-sm" translate="no">{e.ip}</td>
        </tr>
      {:else}
        <tr><td colspan="6" class="text-muted">No entries match.</td></tr>
      {/each}
    </tbody>
  </Table>

  <div class="flex flex-wrap items-center gap-3">
    <Button variant="secondary" disabled={page <= 1} onclick={() => go(page - 1)}>Previous</Button>
    <span>Page {page} of {pages} ({total} entries)</span>
    <Button variant="secondary" disabled={page >= pages} onclick={() => go(page + 1)}>Next</Button>
  </div>
</div>
