/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/renderer/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#0b0d12',
        panel: '#11141b',
        panel2: '#161a23',
        panel3: '#1c212c',
        line: '#242a38',
        ink: '#e7e9ef',
        mute: '#8a92a6',
        dim: '#5d6578',
        accent: 'rgb(var(--accent) / <alpha-value>)',
        ok: '#34d399',
        warn: '#fbbf24',
        bad: '#f87171',
      },
      fontFamily: {
        sans: ['"Segoe UI Variable Text"', '"Segoe UI"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"Cascadia Mono"', 'Consolas', 'ui-monospace', 'monospace'],
      },
      boxShadow: { glow: '0 0 0 1px rgb(var(--accent) / 0.35), 0 8px 30px -8px rgb(var(--accent) / 0.45)' },
      keyframes: {
        in: { from: { opacity: 0, transform: 'translateY(4px)' }, to: { opacity: 1, transform: 'none' } },
        pulsering: { '0%': { boxShadow: '0 0 0 0 rgba(248,113,113,.55)' }, '100%': { boxShadow: '0 0 0 14px rgba(248,113,113,0)' } },
      },
      animation: { in: 'in .18s ease-out', pulsering: 'pulsering 1.4s ease-out infinite' },
    },
  },
  plugins: [],
};
