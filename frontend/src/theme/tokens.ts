/**
 * IntelliCross Centralized Theme Tokens
 * =====================================
 * Edit colors, typography, spacing, and touch targets in ONE place here
 * (and matching CSS custom properties in src/index.css & tailwind.config.js).
 */

export const THEME_TOKENS = {
  brand: {
    name: 'IntelliCross',
    tagline: 'Emergency Vehicle Identification & Hospital Routing',
    prototypeDisclaimer: 'Prototype, not for real traffic control',
    demoModeBanner: 'Demo mode, not real detection',
  },
  fonts: {
    sans: "'Inter', 'Noto Sans Telugu', 'Noto Sans Devanagari', system-ui, -apple-system, sans-serif",
    mono: "'JetBrains Mono', 'Fira Code', monospace",
  },
  colors: {
    dark: {
      canvas: '#020617',
      surface: 'rgba(15, 23, 42, 0.65)',
      surfaceElevated: '#0f172a',
      border: 'rgba(51, 65, 85, 0.55)',
      textPrimary: '#f8fafc',
      textSecondary: '#cbd5e1',
      textMuted: '#94a3b8',
    },
    light: {
      canvas: '#f8fafc',
      surface: 'rgba(255, 255, 255, 0.92)',
      surfaceElevated: '#ffffff',
      border: 'rgba(148, 163, 184, 0.5)',
      textPrimary: '#0f172a',
      textSecondary: '#334155',
      textMuted: '#475569',
    },
    semantic: {
      primary: '#0ea5e9',
      safe: '#10b981',
      warning: '#f59e0b',
      emergency: '#ef4444',
      police: '#3b82f6',
      fire: '#f97316',
    },
  },
  spacing: {
    baseUnitPx: 8,
    minTouchTargetPx: 48,
    cardRadius: '1.5rem',
    buttonRadius: '0.875rem',
  },
  typography: {
    textSizeScale: {
      normal: '16px',
      large: '18px',
      xlarge: '20px',
    },
  },
} as const;

export type TextSizeOption = keyof typeof THEME_TOKENS.typography.textSizeScale;
