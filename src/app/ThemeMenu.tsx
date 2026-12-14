import { Button, Menu, useMantineColorScheme } from '@mantine/core';
import styles from './App.module.css';
import { seasons, useSeasonTheme } from './seasonalTheme';
import type { Season } from './seasonalTheme';

const seasonLabels: Record<Season, string> = {
  winter: 'Зима',
  spring: 'Весна',
  summer: 'Лето',
  autumn: 'Осень',
};

export function ThemeMenu() {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const { season, preference, holiday, setPreference } = useSeasonTheme();
  const currentLabel = holiday ? 'Новогодняя' : seasonLabels[season];

  return (
    <Menu position="bottom-end" returnFocus>
      <Menu.Target>
        <Button variant="default" className={styles.themeButton} aria-label={`Настройки темы. Сейчас: ${currentLabel}`}>
          <span className={styles.themeButtonLabel}>Тема</span>
          <span className={styles.seasonIndicator} aria-hidden="true">{currentLabel}</span>
        </Button>
      </Menu.Target>
      <Menu.Dropdown className={styles.themeDropdown} aria-label="Настройки темы">
        <Menu.Label>Цветовая схема</Menu.Label>
        <Menu.RadioGroup value={colorScheme}>
          <Menu.RadioItem value="dark" onChange={() => setColorScheme('dark')}>Тёмная</Menu.RadioItem>
          <Menu.RadioItem value="light" onChange={() => setColorScheme('light')}>Светлая</Menu.RadioItem>
          <Menu.RadioItem value="auto" onChange={() => setColorScheme('auto')}>Системная</Menu.RadioItem>
        </Menu.RadioGroup>
        <Menu.Divider />
        <Menu.Label>Сезон оформления</Menu.Label>
        <Menu.RadioGroup value={preference}>
          <Menu.RadioItem value="auto" onChange={() => setPreference('auto')}>
            По календарю · сейчас {seasonLabels[season].toLowerCase()}
          </Menu.RadioItem>
          {seasons.map((value) => (
            <Menu.RadioItem key={value} value={value}
              onChange={() => setPreference(value)}>
              {seasonLabels[value]}
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
      </Menu.Dropdown>
    </Menu>
  );
}
