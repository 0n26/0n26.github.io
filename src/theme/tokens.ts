// Дизайн-токены AnHub (те же, что в Figma этапа 1).
export const light = {
  bg: '#FAFAF8', surface: '#FFFFFF', surfaceMuted: '#F1F1EC', text: '#17171C',
  textMuted: '#55555F', border: '#E3E3DC', accent: '#5B4BD6', accentHover: '#4A3BC2',
  onAccent: '#FFFFFF', danger: '#C92A2A', success: '#1E7A46',
} as const;
export const dark = {
  bg: '#101014', surface: '#17171D', surfaceMuted: '#1E1E26', text: '#F4F4F2',
  textMuted: '#A9A9B5', border: '#2B2B34', accent: '#9A8CFF', accentHover: '#B0A4FF',
  onAccent: '#17122B', danger: '#FF8787', success: '#69DB7C',
} as const;
export type TokenName = keyof typeof light;
export const radii = { sm: '8px', md: '12px', lg: '16px', pill: '999px' } as const;
export const containerMax = '1200px';
