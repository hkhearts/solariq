/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        emerald: {
          50: '#ECFDF6',
          100: '#D1FAE9',
          200: '#A7F3D6',
          300: '#6EE7BE',
          400: '#34D3A2',
          500: '#0FA97A',
          600: '#0B8A64',
          700: '#0A6E52',
          800: '#095741',
          900: '#064634',
          950: '#03291E',
        },
        signal: {
          50: '#EFF6FF',
          100: '#DBEAFE',
          200: '#BFDBFE',
          300: '#93C5FD',
          400: '#4C8DF6',
          500: '#1754CF',
          600: '#1448B2',
          700: '#123A90',
          800: '#133274',
          900: '#142D5C',
        },
        sky: {
          400: '#38BDF8',
          500: '#0EA5E9',
          800: '#0369A1',
        },
        ink: {
          DEFAULT: '#07110f',
          surface: '#0b1713',
          mist: '#0e1d18',
          text: '#edf6f1',
          muted: '#a5b8ae',
          faint: '#71857a',
        },
        line: '#20342c',
      },
      fontFamily: {
        heading: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        body: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        soft: '0 4px 20px -4px rgba(0, 0, 0, 0.35)',
        lift: '0 8px 30px -6px rgba(0, 0, 0, 0.45)',
        glow: '0 18px 50px -20px rgba(15, 169, 122, 0.35)',
      },
    },
  },
  plugins: [],
};
