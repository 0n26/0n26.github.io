import { createSystem, defaultConfig } from '@chakra-ui/react';
import { dark, light, radii } from './tokens';

const semantic = (name: keyof typeof light) => ({
  value: { _light: light[name], _dark: dark[name] },
});

// Семантические токены Chakra: тема переключается классом .dark на <html>.
export const system = createSystem(defaultConfig, {
  theme: {
    tokens: {
      fonts: {
        body: { value: "'Inter Variable', Inter, system-ui, sans-serif" },
        heading: { value: "'Inter Variable', Inter, system-ui, sans-serif" },
        display: { value: "Unbounded, 'Inter Variable', sans-serif" },
      },
      radii: {
        sm: { value: radii.sm }, md: { value: radii.md },
        lg: { value: radii.lg }, pill: { value: radii.pill },
      },
    },
    semanticTokens: {
      colors: {
        bg: semantic('bg'),
        surface: semantic('surface'),
        surfaceMuted: semantic('surfaceMuted'),
        text: semantic('text'),
        textMuted: semantic('textMuted'),
        border: semantic('border'),
        accent: semantic('accent'),
        accentHover: semantic('accentHover'),
        onAccent: semantic('onAccent'),
        danger: semantic('danger'),
        success: semantic('success'),
        // Базовые имена Chakra поверх наших токенов.
        fg: semantic('text'),
        'fg.muted': semantic('textMuted'),
        'bg.panel': semantic('surface'),
        'bg.muted': semantic('surfaceMuted'),
        'border.muted': semantic('border'),
      },
    },
  },
});
