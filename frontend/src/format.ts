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
/** "10:42 AM" today, "Tue, Jan 5 at 10:42 AM" before that. */
export const moment = (iso: string) =>
  dayFormat.format(new Date(iso)) === dayFormat.format(Date.now())
    ? clock(iso)
    : `${day(iso)} at ${clock(iso)}`
export const day = (iso: string) => dayFormat.format(new Date(iso))

/** Today's date in Chicago as YYYY-MM-DD. */
export const chicagoToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(Date.now())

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

/** Money arrives as an exact decimal string and is only ever formatted, never added up here. */
export const money = (amount: string) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(
    amount as `${number}`,
  )

export function addDays(isoDate: string, days: number) {
  const date = new Date(`${isoDate}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** 0 = Monday, matching the server. */
export const weekdayOf = (isoDate: string) => (new Date(`${isoDate}T00:00:00Z`).getUTCDay() + 6) % 7

export const weekStart = (isoDate: string, starts: 'monday' | 'sunday') =>
  addDays(isoDate, starts === 'monday' ? -weekdayOf(isoDate) : -((weekdayOf(isoDate) + 1) % 7))

export const monthStart = (isoDate: string) => `${isoDate.slice(0, 7)}-01`
export const daysInMonth = (isoDate: string) =>
  new Date(Date.UTC(Number(isoDate.slice(0, 4)), Number(isoDate.slice(5, 7)), 0)).getUTCDate()
export const monthLabel = (isoDate: string) =>
  new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  })

/** "+$20.00", "−$4.50" or "no change". The sign comes from the server's own number. */
export const moneyChange = (amount: string) =>
  Number(amount) === 0
    ? 'no change'
    : amount.startsWith('-')
      ? `−${money(amount.slice(1))}`
      : `+${money(amount)}`
export const durationChange = (minutes: number) =>
  minutes === 0 ? 'no change' : `${minutes < 0 ? '−' : '+'}${duration(Math.abs(minutes))}`

/** Minutes after midnight as a short clock time: 540 is "9 AM", 570 is "9:30 AM". */
export function minuteLabel(minute: number) {
  const hour = Math.floor(minute / 60) % 24
  const rest = minute % 60
  return `${hour % 12 || 12}${rest ? `:${String(rest).padStart(2, '0')}` : ''} ${hour < 12 ? 'AM' : 'PM'}`
}

/** Counted between the clock times as shown, which leave out the seconds. */
export const minutesBetween = (start: string, end: string) =>
  Math.floor(Date.parse(end) / 60_000) - Math.floor(Date.parse(start) / 60_000)

/** "16:30:00" as "4:30 PM". For clock times that are not tied to an instant. */
export const clockText = (time: string) => {
  const [hour = 0, minute = 0] = time.split(':').map(Number)
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`
}
