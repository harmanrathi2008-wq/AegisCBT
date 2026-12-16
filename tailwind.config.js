/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        background: '#090B10',
        foreground: '#F8FAFC',
        obsidian: {
          DEFAULT: '#090B10',
          surface: '#10131A',
          elevated: '#161B26',
        },
        primary: {
          DEFAULT: '#FFFFFF',
          foreground: '#090B10',
        },
        secondary: {
          DEFAULT: '#10131A',
          foreground: '#F8FAFC',
        },
        accent: {
          DEFAULT: '#3B82F6',
          cyan: '#38BDF8',
          foreground: '#FFFFFF',
        },
        destructive: {
          DEFAULT: '#EF4444',
          foreground: '#FFFFFF',
        },
        success: {
          DEFAULT: '#10B981',
          foreground: '#FFFFFF',
        },
        card: '#10131A',
        border: 'rgba(255, 255, 255, 0.08)',
        'muted-foreground': '#94A3B8',
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      animation: {
        'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'glow': 'glow 2s ease-in-out infinite alternate',
      },
      keyframes: {
        glow: {
          '0%': { textShadow: '0 0 5px #00D4FF' },
          '100%': { textShadow: '0 0 20px #00D4FF, 0 0 30px #D4AF37' },
        },
      },
    },
  },
  plugins: [],
}
