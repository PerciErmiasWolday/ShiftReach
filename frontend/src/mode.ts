/** True only in the online demo, built with vite.demo.config.ts. There the backend runs in the
 * browser, on a made-up transit network. In the full app everything behind this is left out. */
export const DEMO = import.meta.env.MODE === 'demo'
