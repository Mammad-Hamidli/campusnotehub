import type { Config } from 'tailwindcss';

/**
 * campusnotehub design system — "ballpoint and highlighter".
 *
 * The product is students' notes, so the interface is a clean sheet: white
 * paper, chalk-grey tiles, blue-black ink, a ballpoint blue for everything
 * you can act on, and a highlighter that marks whatever is selected.
 *
 * Every colour is a CSS variable defined in globals.css, so light and dark are
 * one token swap rather than a `dark:` prefix on every element. Components
 * reference roles (`bg-surface`, `text-fg-muted`) and never raw palette steps.
 *
 * Rules that keep it minimal:
 *
 *  1. One meaning per hue. Ballpoint (`accent`) = interactive, highlighter
 *     (`mark`) = selected / you are here, green = verified, amber = action
 *     needed, red = destructive. Logo orange (`brand`) belongs to the mark.
 *  2. Fill, not outline. Tiles are chalk on paper with no border and no
 *     shadow; shadows are only for layers that float (menus, popovers).
 *  3. Radius follows size: pill controls, 12px fields, 20px tiles.
 *  4. Nothing moves on its own except the landing page's one highlighter
 *     sweep. Motion otherwise only answers what the user did.
 */
export default {
  darkMode: ['class', '[data-theme="dark"]'],
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // --- surfaces -----------------------------------------------------
        canvas: 'rgb(var(--canvas) / <alpha-value>)',
        surface: {
          DEFAULT: 'rgb(var(--surface) / <alpha-value>)',
          muted: 'rgb(var(--surface-muted) / <alpha-value>)',
          inset: 'rgb(var(--surface-inset) / <alpha-value>)',
        },
        // --- text ---------------------------------------------------------
        fg: {
          DEFAULT: 'rgb(var(--fg) / <alpha-value>)',
          muted: 'rgb(var(--fg-muted) / <alpha-value>)',
          subtle: 'rgb(var(--fg-subtle) / <alpha-value>)',
        },
        // --- lines --------------------------------------------------------
        edge: {
          DEFAULT: 'rgb(var(--edge) / <alpha-value>)',
          strong: 'rgb(var(--edge-strong) / <alpha-value>)',
        },
        // --- blue: every interactive affordance ---------------------------
        accent: {
          DEFAULT: 'rgb(var(--accent) / <alpha-value>)',
          hover: 'rgb(var(--accent-hover) / <alpha-value>)',
          soft: 'rgb(var(--accent-soft) / <alpha-value>)',
          fg: 'rgb(var(--accent-fg) / <alpha-value>)',
        },
        /**
         * Orange: the logo's own colour.
         *
         * Separate from `accent` because it means something different. Accent
         * says "you can act on this"; brand says "this is campusnotehub" - the
         * mark, and the few places the product should feel warm. Giving it a
         * status meaning as well is how a palette starts to lie.
         */
        brand: {
          DEFAULT: 'rgb(var(--brand) / <alpha-value>)',
          hover: 'rgb(var(--brand-hover) / <alpha-value>)',
          soft: 'rgb(var(--brand-soft) / <alpha-value>)',
          fg: 'rgb(var(--brand-fg) / <alpha-value>)',
        },
        /**
         * Highlighter: "this is the one selected" - the active tab, the chosen
         * filter, selected text. Never a status and never decoration; text on
         * it is always `mark-fg` (ink), in both themes.
         */
        mark: {
          DEFAULT: 'rgb(var(--mark) / <alpha-value>)',
          fg: 'rgb(var(--mark-fg) / <alpha-value>)',
        },
        // --- semantic status ----------------------------------------------
        verified: {
          DEFAULT: 'rgb(var(--verified) / <alpha-value>)',
          soft: 'rgb(var(--verified-soft) / <alpha-value>)',
          fg: 'rgb(var(--verified-fg) / <alpha-value>)',
        },
        warn: {
          DEFAULT: 'rgb(var(--warn) / <alpha-value>)',
          soft: 'rgb(var(--warn-soft) / <alpha-value>)',
          fg: 'rgb(var(--warn-fg) / <alpha-value>)',
        },
        danger: {
          DEFAULT: 'rgb(var(--danger) / <alpha-value>)',
          soft: 'rgb(var(--danger-soft) / <alpha-value>)',
          fg: 'rgb(var(--danger-fg) / <alpha-value>)',
        },
      },

      fontFamily: {
        // Onest: one family for everything. Drawn for Cyrillic and Latin
        // together, so RU and AZ (ə, ğ, ı, ş) set as evenly as English.
        sans: ['var(--font-onest)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },

      /**
       * A 1.2 ratio from a 14px body, with tracking tightening as size grows.
       * `display` is the landing headline only; it tops out at 4.25rem because
       * the Russian headline runs ~80 characters and must still balance onto
       * three lines.
       */
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '1rem', letterSpacing: '0.005em' }],
        xs: ['0.75rem', { lineHeight: '1.125rem' }],
        sm: ['0.8125rem', { lineHeight: '1.25rem' }],
        base: ['0.875rem', { lineHeight: '1.5rem' }],
        md: ['0.9375rem', { lineHeight: '1.5rem' }],
        lg: ['1.0625rem', { lineHeight: '1.625rem', letterSpacing: '-0.01em' }],
        xl: ['1.3125rem', { lineHeight: '1.75rem', letterSpacing: '-0.02em' }],
        '2xl': ['1.625rem', { lineHeight: '2rem', letterSpacing: '-0.025em' }],
        '3xl': ['2rem', { lineHeight: '2.375rem', letterSpacing: '-0.03em' }],
        '4xl': ['2.5rem', { lineHeight: '2.75rem', letterSpacing: '-0.035em' }],
        display: ['clamp(2.25rem, 5.4vw, 4.25rem)', { lineHeight: '1.02', letterSpacing: '-0.042em' }],
      },

      /** Radius follows size: fields 12px, tiles 20px, big panels 28px. */
      borderRadius: {
        DEFAULT: '0.5rem',
        md: '0.5rem',
        lg: '0.75rem',
        xl: '1rem',
        '2xl': '1.25rem',
        '3xl': '1.75rem',
      },

      /**
       * Floating layers only. A crisp 1px contact line plus one long, faint
       * fall-off reads as "lifted" without the generic soft blur.
       */
      boxShadow: {
        raised: '0 0 0 1px rgb(var(--shadow) / 0.05), 0 6px 16px -8px rgb(var(--shadow) / 0.18)',
        overlay: '0 0 0 1px rgb(var(--shadow) / 0.06), 0 24px 48px -16px rgb(var(--shadow) / 0.28)',
        focus: '0 0 0 3px rgb(var(--accent) / 0.28)',
      },

      maxWidth: {
        prose: '42rem',
        feed: '35rem',
        shell: '76rem',
      },

      transitionTimingFunction: {
        out: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },

      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        rise: {
          from: { opacity: '0', transform: 'translateY(6px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'scale-in': {
          from: { opacity: '0', transform: 'scale(0.97)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        marquee: { from: { transform: 'translateX(0)' }, to: { transform: 'translateX(-50%)' } },
        shimmer: { to: { transform: 'translateX(100%)' } },
      },
      animation: {
        'fade-in': 'fade-in 200ms ease-out both',
        rise: 'rise 300ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'scale-in': 'scale-in 140ms cubic-bezier(0.22, 1, 0.36, 1) both',
        marquee: 'marquee 48s linear infinite',
        shimmer: 'shimmer 1.6s infinite',
        // The verified ring on avatars turns slowly (Tailwind's own `spin`).
        'spin-slow': 'spin 8s linear infinite',
      },
    },
  },
  plugins: [],
} satisfies Config;
