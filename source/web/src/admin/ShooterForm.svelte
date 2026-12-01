<script lang="ts">
  import { untrack } from "svelte";
  import type { components } from "../lib/api/schema";
  import { normalizeFirstName, normalizeLastName } from "../lib/names";
  import Button from "../lib/ui/Button.svelte";
  import Field from "../lib/ui/Field.svelte";
  import Input from "../lib/ui/Input.svelte";
  import NameFields from "./NameFields.svelte";

  type ShooterInput = components["schemas"]["ShooterInput"];

  let {
    initial,
    submitLabel = "Save shooter",
    ariaLabel = "Manual shooter entry",
    busy = false,
    onsubmit,
    oncancel,
  }: {
    initial?: ShooterInput;
    submitLabel?: string;
    ariaLabel?: string;
    busy?: boolean;
    onsubmit: (body: ShooterInput) => void | Promise<void>;
    oncancel?: () => void;
  } = $props();

  let form = $state<ShooterInput>(
    untrack(() => ({
      last_name: initial?.last_name ?? "",
      first_name: initial?.first_name ?? "",
      country: initial?.country ?? "",
      club: initial?.club ?? "",
      waid: initial?.waid ?? "",
    })),
  );

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    await onsubmit({
      ...form,
      first_name: normalizeFirstName(form.first_name),
      last_name: normalizeLastName(form.last_name),
    });
  }
</script>

<form class="flex flex-col gap-3" onsubmit={submit} aria-label={ariaLabel}>
  <div class="grid gap-3 sm:grid-cols-2">
    <NameFields bind:first={form.first_name} bind:last={form.last_name} />
  </div>
  <div class="grid gap-3 sm:grid-cols-[6rem_minmax(0,1fr)]">
    <Field label="Country">
      <Input
        name="country"
        autocomplete="country"
        autocapitalize="characters"
        spellcheck={false}
        bind:value={form.country}
        maxlength={3}
        required
      />
    </Field>
    <Field label="Club">
      <Input
        name="club"
        autocomplete="organization"
        bind:value={form.club}
        maxlength={128}
        required
      />
    </Field>
  </div>
  <Field label="WAID (blank for new shooter)">
    <Input
      name="waid"
      inputmode="numeric"
      autocomplete="off"
      spellcheck={false}
      bind:value={form.waid}
      maxlength={32}
    />
  </Field>
  <div class="flex flex-wrap gap-2 pt-1">
    <Button type="submit" {busy}>{submitLabel}</Button>
    {#if oncancel}
      <Button variant="secondary" onclick={oncancel}>Cancel</Button>
    {/if}
  </div>
</form>
