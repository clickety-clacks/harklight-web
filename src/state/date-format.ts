// Four formats, keyed by the current locale, time zone and options. Refresh the
// environment when the page resumes so a system preference change takes effect.
const formats = new Map<string, Intl.DateTimeFormat>();
let environment: Intl.ResolvedDateTimeFormatOptions | undefined;
export function refreshDateFormats(): void {
  environment = undefined;
  formats.clear();
}
export function formatDate(date: Date, options: Intl.DateTimeFormatOptions): string {
  environment ??= new Intl.DateTimeFormat().resolvedOptions();
  const { locale, timeZone } = environment;
  const key = JSON.stringify([locale, timeZone, options]);
  let formatter = formats.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone });
    formats.set(key, formatter);
  }
  return formatter.format(date);
}
