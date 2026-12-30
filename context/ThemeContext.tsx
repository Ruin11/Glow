import React, { createContext, useContext, useState } from 'react';
import { useColorScheme } from 'react-native';

export type ThemeMode = 'light' | 'dark';

export interface ThemeColors {
  background: string;
  cardBackground: string;
  border: string;
  divider: string;
  primary: string;
  primaryDark: string;
  primarySoft: string;
  success: string;
  successSoft: string;
  textPrimary: string;
  textSecondary: string;
  warning: string;
  error: string;
  info: string;
  white: string;
  black: string;
  overlay: string;
  disabled: string;
}

export const LIGHT_COLORS: ThemeColors = {
  background: '#FAFAFA',
  cardBackground: '#FFFFFF',
  border: '#E4E4E7',
  divider: '#F4F4F5',
  primary: '#FB7185',        // Soft Coral / Aesthetic Pink
  primaryDark: '#E11D48',
  primarySoft: 'rgba(251, 113, 133, 0.12)',
  success: '#0D9488',        // Mint Green / Teal
  successSoft: 'rgba(13, 148, 136, 0.12)',
  textPrimary: '#18181B',
  textSecondary: '#71717A',
  warning: '#F59E0B',
  error: '#EF4444',
  info: '#0EA5E9',
  white: '#FFFFFF',
  black: '#000000',
  overlay: 'rgba(0, 0, 0, 0.5)',
  disabled: '#D4D4D8',
};

export const DARK_COLORS: ThemeColors = {
  background: '#09090B',
  cardBackground: '#18181B',
  border: '#27272A',
  divider: '#27272A',
  primary: '#FB7185',        // Soft Coral
  primaryDark: '#F43F5E',
  primarySoft: 'rgba(251, 113, 133, 0.2)',
  success: '#14B8A6',        // Mint Teal
  successSoft: 'rgba(20, 184, 166, 0.2)',
  textPrimary: '#FAFAFA',
  textSecondary: '#A1A1AA',
  warning: '#F59E0B',
  error: '#F87171',
  info: '#38BDF8',
  white: '#FFFFFF',
  black: '#000000',
  overlay: 'rgba(0, 0, 0, 0.8)',
  disabled: '#3F3F46',
};

interface ThemeContextData {
  theme: ThemeMode;
  isDark: boolean;
  colors: ThemeColors;
  toggleTheme: () => void;
  setTheme: (theme: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextData>({
  theme: 'light',
  isDark: false,
  colors: LIGHT_COLORS,
  toggleTheme: () => {},
  setTheme: () => {},
});

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const systemColorScheme = useColorScheme();
  const [theme, setThemeState] = useState<ThemeMode>('light');

  const isDark = theme === 'dark';
  const colors = isDark ? DARK_COLORS : LIGHT_COLORS;

  const toggleTheme = () => {
    setThemeState((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  const setTheme = (newTheme: ThemeMode) => {
    setThemeState(newTheme);
  };

  return (
    <ThemeContext.Provider value={{ theme, isDark, colors, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
