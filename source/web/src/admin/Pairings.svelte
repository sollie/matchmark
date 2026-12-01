<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Check from "@lucide/svelte/icons/check";
  import Copy from "@lucide/svelte/icons/copy";
  import { api } from "../lib/api/client";
  import { failure } from "../lib/api/util";
  import { Command } from "../lib/command.svelte";
  import { pairingUrl, qrSvg } from "../lib/pairing";
  import type { components } from "../lib/api/schema";
  import Badge from "../lib/ui/Badge.svelte";
  import Button from "../lib/ui/Button.svelte";
  import ConfirmDialog from "../lib/ui/ConfirmDialog.svelte";
  import EmptyState from "../lib/ui/EmptyState.svelte";
  import ErrorState from "../lib/ui/ErrorState.svelte";
  import Field from "../lib/ui/Field.svelte";
  import Input from "../lib/ui/Input.svelte";
  import NativeSelect from "../lib/ui/NativeSelect.svelte";
  import Table from "../lib/ui/Table.svelte";
  import { cn } from "../lib/ui/utils";

  type Pairing = components["schemas"]["Pairing"];
  type EntryWithSegments = components["schemas"]["EntryWithSegments"];

  let {
    matchId,
    entries,
    finished,
    draft = false,
  }: {
    matchId: number;
    entries: EntryWithSegments[];
    finished: boolean;
    draft?: boolean;
  } = $props();

  let pairings = $state<Pairing[]>([]);
  let lane = $state<number | null>(null);
  let issued = $state<{ lane: number; url: string; svg: string } | null>(null);
  let pairing = $state(false);
  let pendingRevoke = $state<Pairing | null>(null);
  let copyState = $state<"idle" | "copied" | "failed">("idle");
  let copyStatus = $state("");
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  let lastAnnouncement = "";
  const command = new Command(load);

  const active = $derived(pairings.filter((p) => !p.revoked).length);

  const lanes = $derived(
    [...new Set(entries.filter((e) => !e.withdrawn).map((e) => e.lane))].sort((a, b) => a - b),
  );

  async function load() {
    const result = await api.GET("/api/matches/{matchID}/pairings", {
      params: { path: { matchID: matchId } },
    });
    if (result.data) pairings = result.data.pairings;
    else command.fail(failure(result));
  }

  function resetCopy() {
    clearTimeout(copyTimer);
    copyTimer = undefined;
    copyState = "idle";
    copyStatus = "";
  }

  function announceCopy(ok: boolean) {
    let message = ok
      ? "Pairing link copied."
      : "Copy failed. Select the link and copy it manually.";
    if (message === lastAnnouncement) message += "\u00A0";
    lastAnnouncement = message;
    copyState = ok ? "copied" : "failed";
    copyStatus = message;
    if (ok) {
      copyTimer = setTimeout(() => {
        copyState = "idle";
        copyStatus = "";
        copyTimer = undefined;
      }, 2500);
    }
  }

  async function copyPairingUrl() {
    if (!issued) return;
    resetCopy();
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(issued.url);
      announceCopy(true);
    } catch {
      announceCopy(false);
    }
  }

  onMount(load);
  onDestroy(resetCopy);

  async function pair(e: SubmitEvent) {
    e.preventDefault();
    if (pairing || lane === null) return;
    pairing = true;
    try {
      await command.run(
        api.POST("/api/matches/{matchID}/pairings", {
          params: { path: { matchID: matchId } },
          body: { lane },
        }),
        undefined,
        async (data) => {
          const url = pairingUrl(data.token);
          resetCopy();
          issued = { lane: data.lane, url, svg: qrSvg(url) };
          await load();
        },
      );
    } finally {
      pairing = false;
    }
  }

  async function revoke(p: Pairing) {
    await command.run(
      api.DELETE("/api/matches/{matchID}/pairings/{pairingID}", {
        params: { path: { matchID: matchId, pairingID: p.id } },
      }),
    );
  }
</script>

<section class="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 shadow-card">
  <div class="flex flex-wrap items-baseline justify-between gap-2">
    <h2 class="m-0 text-lg">Scorer pairing</h2>
    <p class="m-0 text-sm text-muted">{active} active {active === 1 ? "device" : "devices"}</p>
  </div>
  {#if finished}
    <p class="m-0 text-muted">Match finished. Pairings are revoked.</p>
  {:else}
    <form class="flex flex-wrap items-end gap-3" onsubmit={pair}>
      <Field label="Lane" class="w-full sm:w-56">
        <NativeSelect name="lane" aria-label="Pairing lane" bind:value={lane} required>
          <option value={null} disabled>Select lane…</option>
          {#each lanes as l (l)}<option value={l}>Lane {l}</option>{/each}
        </NativeSelect>
      </Field>
      <Button type="submit" busy={pairing}>Create pairing link</Button>
    </form>
    {#if draft}
      <p class="m-0 text-muted">
        You can pair devices before the start. They show a waiting screen until the match is
        started. Re-check pairings if you change lanes.
      </p>
    {/if}
  {/if}
  {#if command.error}<ErrorState title={command.error} />{/if}

  {#if issued}
    <div class="flex flex-col gap-3 rounded-lg border border-border bg-surface-alt p-4">
      <h3 class="m-0 text-lg">Lane {issued.lane}</h3>
      <ol class="m-0 list-decimal pl-5 text-muted">
        <li>Open the camera on the scorer's device and scan the code, or copy the link below.</li>
        <li>The link is shown once and pairs the device with lane {issued.lane}.</li>
      </ol>
      <div
        class="size-48 self-start rounded-md bg-white p-2 [&_svg]:size-full"
        role="img"
        aria-label={`QR code pairing lane ${issued.lane}`}
      >
        {@html issued.svg}
      </div>
      <div class="flex flex-wrap items-end gap-2">
        <Field label="Pairing link" class="min-w-0 flex-1">
          <Input
            name="pairing_url"
            readonly
            spellcheck={false}
            translate="no"
            value={issued.url}
            onfocus={(e) => e.currentTarget.select()}
          />
        </Field>
        <Button variant="secondary" onclick={copyPairingUrl}>
          {#if copyState === "copied"}
            <Check class="size-4 shrink-0" aria-hidden="true" />
          {:else}
            <Copy class="size-4 shrink-0" aria-hidden="true" />
          {/if}
          Copy link
        </Button>
      </div>
      <p
        role="status"
        class={cn(
          "m-0 min-h-5 text-sm motion-safe:transition-opacity",
          copyStatus ? "opacity-100" : "opacity-0",
          copyState === "failed" ? "text-danger-fg" : "text-success-fg",
        )}
      >
        {copyStatus}
      </p>
      <div>
        <Button
          variant="secondary"
          onclick={() => {
            resetCopy();
            issued = null;
          }}
        >
          Hide
        </Button>
      </div>
    </div>
  {/if}

  {#if pairings.length === 0}
    <EmptyState title="No devices paired." heading="h3" />
  {:else}
    <Table label="Pairings">
      <thead>
        <tr><th>Lane</th><th>Status</th><th><span class="sr-only">Actions</span></th></tr>
      </thead>
      <tbody>
        {#each pairings as p (p.id)}
          <tr>
            <td>{p.lane}</td>
            <td>
              <Badge tone={p.revoked ? "neutral" : "success"}>
                {p.revoked ? "revoked" : "paired"}
              </Badge>
            </td>
            <td class="text-right">
              {#if !p.revoked}<Button
                  variant="danger"
                  size="sm"
                  onclick={() => (pendingRevoke = p)}
                >
                  Revoke
                </Button>{/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </Table>
  {/if}
</section>

{#if pendingRevoke}
  {@const target = pendingRevoke}
  <ConfirmDialog
    title={`Revoke pairing for lane ${target.lane}?`}
    description="The paired device will be disconnected immediately and will need a new pairing link to score."
    confirmLabel="Revoke"
    onconfirm={async () => {
      const pairing = target;
      pendingRevoke = null;
      await revoke(pairing);
    }}
    oncancel={() => (pendingRevoke = null)}
  />
{/if}
