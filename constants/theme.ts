import { Platform } from 'react-native';
import { LIGHT_COLORS, DARK_COLORS } from '../context/ThemeContext';

export const PALETTE = LIGHT_COLORS;

export type Palette = typeof PALETTE;
export type PaletteColor = keyof typeof PALETTE;

export const NEUMORPHIC_SHADOWS = {
  raised: Platform.select({
    web: {
      boxShadow: '0px 2px 6px rgba(0, 0, 0, 0.08)',
    },
    default: {
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.08,
      shadowRadius: 6,
      elevation: 3,
    },
  }),
  soft: Platform.select({
    web: {
      boxShadow: '0px 1px 4px rgba(0, 0, 0, 0.05)',
    },
    default: {
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.05,
      shadowRadius: 4,
      elevation: 1,
    },
  }),
} as const;

export const chipStyle = {
  activeChip: {
    backgroundColor: '#FB7185',
    borderRadius: 20,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#FB7185',
  },
  activeText: {
    color: '#FFFFFF',
    fontWeight: 'bold' as const,
  },
};

export const Fonts = {
  mono: 'monospace',
  sans: 'System',
  rounded: 'System',
};

export const Colors = {
  light: {
    text: LIGHT_COLORS.textPrimary,
    background: LIGHT_COLORS.background,
    tint: LIGHT_COLORS.primary,
    icon: LIGHT_COLORS.textSecondary,
    tabIconDefault: LIGHT_COLORS.textSecondary,
    tabIconSelected: LIGHT_COLORS.primary,
    card: LIGHT_COLORS.cardBackground,
    border: LIGHT_COLORS.border,
  },
  dark: {
    text: DARK_COLORS.textPrimary,
    background: DARK_COLORS.background,
    tint: DARK_COLORS.primary,
    icon: DARK_COLORS.textSecondary,
    tabIconDefault: DARK_COLORS.textSecondary,
    tabIconSelected: DARK_COLORS.primary,
    card: DARK_COLORS.cardBackground,
    border: DARK_COLORS.border,
  },
};
