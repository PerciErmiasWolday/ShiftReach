import type { Analysis, Commitment, Item, Kind, Plan } from './types'

/** Job colours. All are light enough for ink text, and a name is always shown beside them. */
export const JOB_COLORS: Record<string, string> = {
  blue: '#A5D2E6',
  yellow: '#FFC933',
  green: '#9ED9B0',
  coral: '#FFA98C',
  lilac: '#CDBDF0',
  sand: '#DCCBA6',
  pink: '#F7B1CB',
  steel: '#BCC8CF',
}

export const KIND_NAMES: Record<Kind, string> = {
  shift: 'Shift',
  class: 'Class',
  exam: 'Exam',
  appointment: 'Appointment',
  study: 'Study',
  personal: 'Personal',
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function describe(plan: Plan, c: Commitment | undefined) {
  const employer = plan.employers.find((e) => e.id === c?.employer_id)
  const role = employer?.roles.find((r) => r.id === c?.role_id)
  const place = c?.online ? 'Online' : plan.locations.find((l) => l.id === c?.location_id)?.name
  const status =
    c?.kind !== 'shift' || c.status === 'confirmed'
      ? null
      : c.status === 'optional'
        ? 'Optional'
        : 'Requested'
  return {
    employer,
    place,
    status,
    /** Role for a shift, kind for anything else. */
    detail: c ? (c.kind === 'shift' ? (role?.name ?? 'Shift') : KIND_NAMES[c.kind]) : '',
    color: employer ? (JOB_COLORS[employer.color] ?? '#BCC8CF') : '#FFFFFF',
  }
}

/**
 * The worst thing to say about an item, if any. A confirmed item is not marked for clashing with
 * a shift that is only optional: turning that shift down settles it.
 */
export function troubleWith(item: Item, { conflicts, items }: Analysis) {
  const firm = (key: string) => items.find((i) => i.key === key)?.firm ?? true
  const mine = conflicts.filter(
    (c) => c.keys.includes(item.key) && (!item.firm || c.keys.every(firm)),
  )
  if (mine.some((c) => c.severity === 'blocking')) return 'Clash'
  return mine.some((c) => c.severity === 'warning') ? 'Tight' : null
}

/** Clashes between things the user has already committed to. */
export const firmClashes = ({ conflicts, items }: Analysis) =>
  conflicts.filter(
    (c) =>
      c.severity === 'blocking' &&
      c.keys.every((key) => items.find((i) => i.key === key)?.firm ?? true),
  )

/** For required names: the server trims them, so spaces alone would count as empty. */
export const NOT_BLANK = { pattern: '.*\\S.*', title: 'A name' }
