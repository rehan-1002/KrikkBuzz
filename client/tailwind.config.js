/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          indigo: '#050C9C',
          cobalt: '#3572EF',
          cyan: '#3ABEF9',
          ice: '#A7E6FF',
        },
        surface: {
          canvas: '#F0F7FC',
          card: '#FAFDFF',
          border: '#D5ECFB',
        },
        ink: {
          primary: '#0D1330',
          muted: '#4A5A7A',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
    },
  },
  plugins: [],
};
