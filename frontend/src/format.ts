/** Everything is shown in the transit agency's time zone, wherever the reader's device is. */
const ZONE = 'America/Chicago'

const clockFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE,
  hour: 'numeric',
  minute: '2-digit',
})
const dayFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE,
  weekday: 'short',
  month: 'short',
  day: 'numeric',
})

export const clock = (iso: string) => clockFormat.format(new Date(iso))
export const day = (iso: string) => dayFormat.format(new Date(iso))

/** Today's date in Chicago as YYYY-MM-DD. */
export const chicagoToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format()

/** A plain calendar date (no time zone involved), optionally shifted by whole days. */
export function dateLabel(isoDate: string, addDays = 0, weekday: 'short' | 'long' = 'short') {
  const date = new Date(`${isoDate}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + addDays)
  return date.toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday,
    month: 'short',
    day: 'numeric',
  })
}

export function duration(minutes: number) {
  if (minutes < 60) return `${minutes} min`
  const rest = minutes % 60
  return rest ? `${Math.floor(minutes / 60)} hr ${rest} min` : `${minutes / 60} hr`
}
