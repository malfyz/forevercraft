/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: '#0b0e14',
        panel: '#121722',
        line: '#1f2937',
        gold: '#f5b942',
        profit: '#10b981',
        loss: '#ef4444',
        mist: '#94a3b8',
      },
      fontFamily: {
        sans: ['"Segoe UI"', 'system-ui', 'sans-serif'],
        mono: ['"Cascadia Mono"', '"Cascadia Code"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        card: '0 0 0 1px #1f2937, 0 12px 40px rgba(0,0,0,.35)',
      },
    },
  },
  plugins: [],
};
