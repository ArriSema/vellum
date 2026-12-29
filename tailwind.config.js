/** @type {import('tailwindcss').Config} */

/** A colour from the theme's CSS variables (see styles.css), so light and dark share one set of class names. */
const themed = (name) => `rgb(var(--vl-${name}) / <alpha-value>)`;

module.exports = {
  content: ['./src/**/*.{html,ts}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        canvas: themed('canvas'),
        surface: themed('surface'),
        ink: { DEFAULT: themed('ink'), soft: themed('ink-soft'), faint: themed('ink-faint') },
        line: themed('line'),
        accent: { DEFAULT: themed('accent'), soft: themed('accent-soft') },
        'on-accent': themed('on-accent'),
        danger: { DEFAULT: themed('danger'), soft: themed('danger-soft') },
        warn: { DEFAULT: themed('warn'), soft: themed('warn-soft') },
        ok: { DEFAULT: themed('ok'), soft: themed('ok-soft') }
      },
      fontFamily: {
        sans: ['Roboto', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'Roboto', 'system-ui', 'sans-serif'],
        content: ['"Public Sans"', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace']
      },
      boxShadow: {
        sm: 'var(--vl-shadow-1)',
        DEFAULT: 'var(--vl-shadow-1)',
        md: 'var(--vl-shadow-lift)',
        lg: 'var(--vl-shadow-menu)',
        xl: 'var(--vl-shadow-menu)',
        '2xl': 'var(--vl-shadow-8)',
        panel: 'var(--vl-shadow-panel)'
      },
      fontSize: { title: ['2rem', { lineHeight: '2.5rem', fontWeight: '650' }] },
      borderRadius: { DEFAULT: '0.375rem', md: '0.5rem', lg: '0.75rem', xl: '1rem', '2xl': '1.25rem', '3xl': '1.75rem' }
    }
  },
  plugins: []
};
