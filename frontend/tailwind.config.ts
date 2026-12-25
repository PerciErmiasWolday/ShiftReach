import type { Config } from 'tailwindcss'

/** ShiftReach's design tokens. Tailwind's own palette is replaced, not extended. */
const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    colors: {
      transparent: 'transparent',
      current: 'currentColor',
      white: '#ffffff',
      ink: 'var(--ink)',
      soft: 'var(--soft)',
      rule: 'var(--rule)',
      sky: 'var(--sky)',
      'sky-pale': 'var(--sky-pale)',
      lamp: 'var(--lamp)',
      signal: 'var(--signal)',
    },
    fontFamily: { display: 'var(--font-display)', ui: 'var(--font-ui)' },
    fontWeight: { normal: '400', medium: '500', semibold: '600', bold: '700', black: '800' },
    borderRadius: { none: '0', full: '9999px' },
  },
  plugins: [],
}

export default config
