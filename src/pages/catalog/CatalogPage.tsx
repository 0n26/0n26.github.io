import { ActionIcon, Badge, Group, NativeSelect, Stack, Text, TextInput, Title } from '@mantine/core';
import type { SubmitEvent } from 'react';
import { hasCatalogFilters } from '../../sources/source';
import { CatalogFilterControls } from './CatalogFilterControls';
import { CatalogResults } from './CatalogResults';
import { useCatalogSearch } from './useCatalogSearch';
import styles from './Catalog.module.css';
import { useSeasonTheme } from '../../app/seasonalTheme';
import { useEffect, useState } from 'react';

export function CatalogPage() {
  const search = useCatalogSearch();
  const { holiday } = useSeasonTheme();
  const [queryDraft, setQueryDraft] = useState(search.query);

  useEffect(() => {
    setQueryDraft(search.query);
  }, [search.query]);

  useEffect(() => {
    const nextQuery = queryDraft.trim();
    if (nextQuery === search.query) return undefined;
    const timeout = window.setTimeout(() => search.search(nextQuery, true), 300);
    return () => window.clearTimeout(timeout);
  }, [queryDraft, search.query, search.search]);

  function submitSearch(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextQuery = queryDraft.trim();
    setQueryDraft(nextQuery);
    search.search(nextQuery);
  }

  return (
    <Stack gap="xl">
      <header className={styles.intro}>
        <Group justify="space-between" align="center" gap="xs">
          <div>
            <Text className={styles.eyebrow}>ТВОЯ СЛЕДУЮЩАЯ ИСТОРИЯ</Text>
            <Title order={1}>Каталог</Title>
          </div>
          <Badge className={styles.seasonBadge} variant="light" size="lg">
            {holiday ? 'Новогодний выпуск' : 'Выбери настроение'}
          </Badge>
        </Group>
        <Text c="dimmed" maw={620}>
          {search.lib
            ? 'Тайтлы Lib.Social открываются здесь же: манга и ранобэ читаются в собственном ридере, аниме — на странице тайтла.'
            : 'Ищи любимое аниме, открывай новые миры и продолжай просмотр там, где остановился.'}
        </Text>
      </header>
      <div className={styles.searchRow}>
        <form role="search" aria-label="Поиск аниме" onSubmit={submitSearch} className={styles.search}>
          <TextInput type="search" name="q" aria-label="Название аниме" value={queryDraft}
            onChange={(event) => setQueryDraft(event.currentTarget.value)}
            placeholder="Название аниме" size="md" leftSectionWidth={44} leftSectionPointerEvents="auto"
            leftSection={<ActionIcon type="submit" size={44} variant="subtle" color="gray" aria-label="Найти">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <circle cx="10" cy="10" r="6.5" /><path d="m15 15 6 6" />
              </svg>
            </ActionIcon>}
          />
        </form>
        <NativeSelect
          aria-label="Источник каталога"
          value={search.lib}
          onChange={(event) => search.changeLibrary(event.currentTarget.value)}
          data={[
            { value: '', label: 'Общий каталог' },
            { value: 'animelib', label: 'AnimeLIB · аниме' },
            { value: 'mangalib', label: 'MangaLIB · манга' },
            { value: 'slashlib', label: 'SlashLIB · манга' },
            { value: 'ranobelib', label: 'RanobeLIB · ранобэ' },
            { value: 'hentailib', label: 'HentaiLIB · манга' },
          ]}
          styles={{ root: { minWidth: 190 } }}
        />
        {!search.lib && (
          <CatalogFilterControls key={search.filtersKey} filters={search.filters}
            request={search.references} apply={search.applyFilters} />
        )}
      </div>
      <CatalogResults query={search.query} filtered={hasCatalogFilters(search.filters)}
        request={search.results} changePage={search.changePage} sourceKey={search.lib || undefined} />
    </Stack>
  );
}
