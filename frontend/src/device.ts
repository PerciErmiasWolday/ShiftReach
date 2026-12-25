/** Small notes kept on this device beside the schedule. Everything here starts with "shiftrun.". */
const PREFIX = 'shiftrun.'

/** Null when there is no note, it is damaged, or the browser does not allow storage. */
export function readNote<T>(name: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(PREFIX + name) ?? 'null') as T | null
  } catch {
    return null
  }
}
/** Losing one of these is harmless, so a full or blocked storage is not worth a message. */
export function writeNote(name: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(PREFIX + name)
    else localStorage.setItem(PREFIX + name, JSON.stringify(value))
  } catch {
    /* See above. */
  }
}
export function forgetEverything() {
  try {
    for (const key of Object.keys(localStorage))
      if (key.startsWith(PREFIX)) localStorage.removeItem(key)
  } catch {
    /* Nothing was stored. */
  }
}

/** False on plain http, where others on the network can read what is sent. */
export const isPrivateConnection = () => window.isSecureContext !== false

/** Leave for another site. */
export const goTo = (url: string) => window.location.assign(url)

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text) // missing on plain http
    return true
  } catch {
    return false
  }
}
