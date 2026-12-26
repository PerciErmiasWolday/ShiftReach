import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** The online demo: the same pages, with the backend in the browser. See docs/demo.md. */
export default defineConfig({
  mode: 'demo',
  plugins: [react()],
  resolve: {
    // The one place that talks to a server is replaced, so the demo has no way to ask for one.
    alias: [{ find: /^\.\/transport$/, replacement: file('./src/demo/transport.ts') }],
  },
  // Nothing from .env files or the environment gets in: the demo has no sign-ins or keys.
  envDir: false,
  envPrefix: 'DEMO_USES_NO_SETTINGS_',
  define: {
    'import.meta.env.VITE_FEEDBACK_TO': JSON.stringify(
      'https://github.com/PerciErmiasWolday/ShiftReach/issues',
    ),
  },
  worker: { format: 'es' },
  build: { assetsInlineLimit: 0, outDir: file('../demo/dist'), emptyOutDir: true },
})
