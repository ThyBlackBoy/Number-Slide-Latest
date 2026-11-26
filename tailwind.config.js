/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        // Warm terracotta family the board already uses, named so screens stop
        // hardcoding hex values. Values are unchanged from the original palette.
        ink: {
          DEFAULT: '#3d2b1f',
          soft: '#4a3728',
          muted: '#6b5344',
          faint: '#8a6f5c',
        },
        cream: {
          DEFAULT: '#f6eee8',
          warm: '#fbe3d6',
          deep: '#e7ae9d',
        },
        brand: {
          DEFAULT: '#e08b62',
          deep: '#c96f45',
        },
        gold: {
          DEFAULT: '#f0b429',
          soft: '#ffe8a0',
        },
        tile: {
          empty: '#cdc1b4',
        },
        danger: {
          DEFAULT: '#c0392b',
        },
      },
      fontFamily: {
        sans: ['var(--font-sans)'],
        numeric: ['var(--font-numeric)', 'var(--font-sans)'],
      },
      // Three curves, used everywhere. Anything that moves picks one of these.
      transitionTimingFunction: {
        snap: 'cubic-bezier(0.2, 0.9, 0.25, 1)',
        settle: 'cubic-bezier(0.16, 0.84, 0.24, 1)',
        overshoot: 'cubic-bezier(0.34, 1.4, 0.64, 1)',
      },
      boxShadow: {
        tile: '0 2px 0 rgba(61, 43, 31, 0.14), 0 6px 12px rgba(61, 43, 31, 0.14)',
        tileLifted: '0 3px 0 rgba(61, 43, 31, 0.18), 0 12px 22px rgba(61, 43, 31, 0.18)',
        board: '0 24px 48px rgba(61, 43, 31, 0.18), 0 2px 0 rgba(255, 255, 255, 0.6) inset',
        panel: '0 20px 60px rgba(92, 67, 52, 0.07)',
      },
    },
  },
  plugins: [],
}
