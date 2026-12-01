<script lang="ts">
  import { DatePicker } from "bits-ui";
  import { parseDate, type DateValue } from "@internationalized/date";
  import Calendar from "@lucide/svelte/icons/calendar";
  import ChevronLeft from "@lucide/svelte/icons/chevron-left";
  import ChevronRight from "@lucide/svelte/icons/chevron-right";
  import { cn } from "./utils";
  import { controlClass } from "./control";

  let {
    value = $bindable(""),
    name,
    disabled = false,
    invalid = false,
    "aria-invalid": ariaInvalid,
    id,
    label,
    class: className,
    min,
    max,
  }: {
    value?: string;
    name?: string;
    disabled?: boolean;
    invalid?: boolean;
    "aria-invalid"?: boolean | "true" | "false";
    id?: string;
    label?: string;
    class?: string;
    min?: string;
    max?: string;
  } = $props();

  function parseIsoDate(raw: string): DateValue | undefined {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
    try {
      return parseDate(raw);
    } catch {
      return undefined;
    }
  }

  const parsedValue = $derived(parseIsoDate(value));
  const minValue = $derived(min ? parseIsoDate(min) : undefined);
  const maxValue = $derived(max ? parseIsoDate(max) : undefined);
  const isInvalid = $derived(invalid || ariaInvalid === true || ariaInvalid === "true");
</script>

<DatePicker.Root
  bind:value={
    () => parsedValue,
    (next) => {
      value = next ? next.toString() : "";
    }
  }
  locale="en-SE"
  weekStartsOn={1}
  weekdayFormat="short"
  {disabled}
  {minValue}
  {maxValue}
  calendarLabel={label}
>
  <DatePicker.Input
    {id}
    {name}
    aria-label={label}
    aria-invalid={isInvalid ? "true" : undefined}
    class={cn(
      controlClass,
      "inline-flex items-center justify-between gap-1 pr-1.5 pl-3 select-none focus-within:outline-3 focus-within:outline-focus aria-invalid:border-danger data-disabled:cursor-not-allowed data-disabled:opacity-50 data-invalid:border-danger",
      className,
    )}
  >
    {#snippet children({ segments })}
      <div class="flex min-w-0 items-center tabular-nums">
        {#each segments as { part, value: segmentValue }, index (`${part}-${index}`)}
          {#if part === "literal"}
            <DatePicker.Segment {part} class="px-px text-muted">{segmentValue}</DatePicker.Segment>
          {:else}
            <DatePicker.Segment
              {part}
              class="rounded-sm px-0.5 text-fg outline-none focus:bg-brand-tint focus:text-fg aria-[valuetext=Empty]:text-muted"
            >
              {segmentValue}
            </DatePicker.Segment>
          {/if}
        {/each}
      </div>
      <DatePicker.Trigger
        {disabled}
        aria-label={label ? `Open ${label} calendar` : "Open calendar"}
        class="inline-flex size-8 shrink-0 items-center justify-center rounded-sm text-muted transition-colors hover:bg-surface-alt hover:text-fg focus-visible:outline-3 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Calendar class="size-4" aria-hidden="true" />
      </DatePicker.Trigger>
    {/snippet}
  </DatePicker.Input>
  <DatePicker.Portal>
    <DatePicker.Content
      sideOffset={4}
      class="z-60 overscroll-contain rounded-lg border border-border bg-surface p-3 text-fg shadow-overlay motion-safe:animate-[fade-in_0.12s_ease-out]"
    >
      <DatePicker.Calendar class="w-full">
        {#snippet children({ months, weekdays })}
          <DatePicker.Header class="mb-2 flex items-center justify-between gap-2">
            <DatePicker.PrevButton
              aria-label="Previous month"
              class="inline-flex size-9 items-center justify-center rounded-md text-fg transition-colors hover:bg-surface-alt focus-visible:outline-3 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft class="size-4" aria-hidden="true" />
            </DatePicker.PrevButton>
            <DatePicker.Heading class="text-base font-semibold text-fg" />
            <DatePicker.NextButton
              aria-label="Next month"
              class="inline-flex size-9 items-center justify-center rounded-md text-fg transition-colors hover:bg-surface-alt focus-visible:outline-3 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronRight class="size-4" aria-hidden="true" />
            </DatePicker.NextButton>
          </DatePicker.Header>
          {#each months as month (month.value.toString())}
            <DatePicker.Grid class="w-full border-collapse select-none">
              <DatePicker.GridHead>
                <DatePicker.GridRow class="mb-1 flex w-full justify-between">
                  {#each weekdays as day, index (`${day}-${index}`)}
                    <DatePicker.HeadCell class="w-9 text-center text-sm font-medium text-muted">
                      {day}
                    </DatePicker.HeadCell>
                  {/each}
                </DatePicker.GridRow>
              </DatePicker.GridHead>
              <DatePicker.GridBody>
                {#each month.weeks as weekDates, weekIndex (weekIndex)}
                  <DatePicker.GridRow class="flex w-full justify-between">
                    {#each weekDates as date (date.toString())}
                      <DatePicker.Cell {date} month={month.value} class="p-0 text-center">
                        <DatePicker.Day
                          class="inline-flex size-9 cursor-pointer items-center justify-center rounded-md text-sm font-normal text-fg transition-colors hover:bg-brand-tint focus-visible:outline-3 focus-visible:outline-focus data-disabled:cursor-not-allowed data-disabled:opacity-40 data-outside-month:pointer-events-none data-outside-month:text-muted/50 data-selected:bg-brand data-selected:font-semibold data-selected:text-on-brand data-today:font-semibold data-today:underline data-unavailable:line-through data-unavailable:opacity-40"
                        />
                      </DatePicker.Cell>
                    {/each}
                  </DatePicker.GridRow>
                {/each}
              </DatePicker.GridBody>
            </DatePicker.Grid>
          {/each}
        {/snippet}
      </DatePicker.Calendar>
    </DatePicker.Content>
  </DatePicker.Portal>
</DatePicker.Root>
