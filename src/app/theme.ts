import { createTheme, type CSSVariablesResolver } from '@mantine/core';
import type { Season } from './seasonalTheme';

const baseColors = {
  dark: ['#f5eff9', '#e5dced', '#bcb0c8', '#a092ae', '#786984', '#302939', '#211c2a', '#14141a', '#111015', '#0a090d'],
  amber: ['#fff6e0', '#ffebc2', '#ffdf99', '#ffda8b', '#ffd27c', '#f5b64e', '#cd8d2d', '#a96816', '#865100', '#613805'],
} as const;

const seasonalColors: Record<Season, [string, string, string, string, string, string, string, string, string, string]> = {
  winter: ['#effaff', '#d6f2fc', '#b1e4f6', '#8bd5ef', '#61c3e2', '#36a9d0', '#248bb2', '#1b6d8d', '#15556f', '#0f3f54'],
  spring: ['#effdf4', '#d9f9e6', '#b8f1d0', '#8ee5b2', '#62d18d', '#3bb96e', '#2d9959', '#267b49', '#205f3c', '#17452d'],
  summer: ['#fff2ed', '#ffe1d5', '#ffc3ad', '#ffa383', '#ff835d', '#ee6746', '#cf4e37', '#a83d30', '#80302a', '#5b2422'],
  autumn: ['#fff8e9', '#ffedca', '#f9d99d', '#efc16e', '#e4a746', '#ce8930', '#ae6d27', '#8c5422', '#6b411f', '#4b301a'],
};

export function themeForSeason(season: Season) {
  return createTheme({
    colors: { ...baseColors, season: seasonalColors[season] },
    primaryColor: 'season',
    primaryShade: { light: 8, dark: 4 },
    autoContrast: true,
    defaultRadius: 'md',
  });
}

export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: {
    '--mantine-color-body': '#faf8f5',
    '--mantine-color-text': '#211c2a',
    '--mantine-color-default-border': 'var(--mantine-color-gray-6)',
    '--mantine-color-yellow-light-color': '#763900',
    '--mantine-color-dimmed': 'var(--mantine-color-gray-7)',
    '--mantine-color-placeholder': 'var(--mantine-color-gray-7)',
  },
  dark: {},
});
