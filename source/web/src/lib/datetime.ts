const pad = (n: number) => String(n).padStart(2, "0");

const clockOptions: Intl.DateTimeFormatOptions = {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
};

const defaultClockFormat = new Intl.DateTimeFormat(undefined, clockOptions);

export const localDate = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const clockTime = (d: Date, locales?: Intl.LocalesArgument) =>
  locales === undefined
    ? defaultClockFormat.format(d)
    : new Intl.DateTimeFormat(locales, clockOptions).format(d);
