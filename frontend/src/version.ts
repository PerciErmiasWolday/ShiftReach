import { version } from '../package.json'

export const VERSION = version

/** Where reports go: an email address or a web form. Set by whoever runs this copy. */
export const FEEDBACK_TO = (import.meta.env.VITE_FEEDBACK_TO as string | undefined)?.trim() ?? ''
