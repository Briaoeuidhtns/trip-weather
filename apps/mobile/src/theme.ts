import { useColorScheme } from 'react-native';

const light = {
  canvas: '#F4F7FB', surface: '#FFFFFF', inset: '#F8FAFD', track: '#F1F5F9',
  raised: '#EFF6FF', selected: '#E8F3FF', grid: '#E2E8F0', border: '#DFE7F1', fieldBorder: '#CBD5E1',
  text: '#0F1E2E', secondary: '#52677D', muted: '#64748B', accent: '#1D7FE2', rain: '#0369A1',
  infoText: '#1D4ED8', infoBorder: '#BFDBFE',
  success: '#F0FDF4', successText: '#166534', successBorder: '#BBF7D0', successBadge: '#DCFCE7',
  warning: '#FFFBEB', warningText: '#92400E', warningBorder: '#FDE68A',
  danger: '#FEF2F2', dangerText: '#991B1B', dangerBorder: '#FECACA',
};

const dark: typeof light = {
  canvas: '#0D1520', surface: '#162231', inset: '#101B29', track: '#101B29',
  raised: '#243548', selected: '#203C56', grid: '#32465B', border: '#32465B', fieldBorder: '#48637D',
  text: '#EDF4FC', secondary: '#B6C7DA', muted: '#9CB0C6', accent: '#80C0FF', rain: '#7DD3FC',
  infoText: '#80C0FF', infoBorder: '#416487',
  success: '#153729', successText: '#91E4BA', successBorder: '#32684D', successBadge: '#1D4432',
  warning: '#3A3020', warningText: '#F7CC84', warningBorder: '#746140',
  danger: '#3B252B', dangerText: '#FFB1B1', dangerBorder: '#74434B',
};

const dayTheme = { colors: light, isDark: false };
const nightTheme = { colors: dark, isDark: true };

export function useTheme() {
  return useColorScheme() === 'dark' ? nightTheme : dayTheme;
}

// Construct each sheet once, including when the OS switches appearance mid-trip.
export function createThemedStyles<T>(create: (colors: typeof light) => T) {
  const day = { ...dayTheme, styles: create(light) };
  const night = { ...nightTheme, styles: create(dark) };
  return function useStyles() {
    return useTheme().isDark ? night : day;
  };
}
