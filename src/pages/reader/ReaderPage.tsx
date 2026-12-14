import { Alert, Button, Group, Image, Loader, NativeSelect, Stack, Text, Title } from '@mantine/core';
import { useCallback, useEffect, useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { catalog } from '../../catalog';
import { useRequest } from '../../hooks/useRequest';
import { readProgressKey, readerHref, titleHref } from '../../routes/titleLinks';
import type { ChapterEntry } from '../../sources/source';
import styles from './ReaderPage.module.css';

function neighborHref(sourceKey: string, alias: string, chapter: ChapterEntry | undefined, branchId: string | null): string | undefined {
  if (!chapter) return undefined;
  const branch = chapter.branches.find((item) => item.id === branchId) ?? chapter.branches[0];
  return readerHref(sourceKey, alias, { volume: chapter.volume, number: chapter.number, branchId: branch?.id ?? null });
}

export function ReaderPage() {
  const { source: sourceKey, alias } = useParams<'source' | 'alias'>();
  const [params, setParams] = useSearchParams();
  const source = sourceKey ? catalog.getTitleAccess(sourceKey) : undefined;
  const volume = params.get('volume') ?? '';
  const number = params.get('number') ?? '';
  const branchId = params.get('branch');

  const loadTitle = useCallback(
    (signal: AbortSignal) => (sourceKey && alias && source ? source.getTitle(alias, signal) : Promise.resolve(null)),
    [source, sourceKey, alias],
  );
  const loadChapters = useCallback(
    (signal: AbortSignal) => (source?.getChapters && alias ? source.getChapters(alias, signal) : Promise.resolve([])),
    [source, alias],
  );
  const loadChapter = useCallback(
    (signal: AbortSignal) => (source?.getChapter && alias && volume && number
      ? source.getChapter(alias, { volume, number, branchId }, signal)
      : Promise.resolve(null)),
    [source, alias, volume, number, branchId],
  );

  const titleRequest = useRequest(source?.getTitle ? loadTitle : null);
  const chaptersRequest = useRequest(source?.getChapters ? loadChapters : null);
  const chapterRequest = useRequest(source?.getChapter && volume && number ? loadChapter : null);

  const chapters = useMemo(
    () => (chaptersRequest.status === 'ready' ? chaptersRequest.data : []),
    [chaptersRequest],
  );
  const currentIndex = chapters.findIndex((chapter) => chapter.volume === volume && chapter.number === number);
  const current = currentIndex >= 0 ? chapters[currentIndex] : undefined;

  useEffect(() => {
    if (volume || number || chaptersRequest.status !== 'ready' || chapters.length === 0) return;
    const first = chapters[0];
    const next = new URLSearchParams({ volume: first.volume, number: first.number });
    if (first.branches[0]?.id) next.set('branch', first.branches[0].id);
    setParams(next, { replace: true });
  }, [volume, number, chapters, chaptersRequest.status, setParams]);

  useEffect(() => {
    if (!sourceKey || !alias || chapterRequest.status !== 'ready' || !chapterRequest.data) return;
    try {
      localStorage.setItem(readProgressKey(sourceKey, alias), JSON.stringify({
        volume: chapterRequest.data.volume,
        number: chapterRequest.data.number,
        branchId: chapterRequest.data.branchId,
      }));
    } catch {
      // Progress persistence is best-effort.
    }
  }, [sourceKey, alias, chapterRequest]);

  if (!sourceKey || !alias || !source?.getChapter) {
    return <Alert color="red" title="Источник не найден">Проверьте ссылку или выберите тайтл в каталоге.</Alert>;
  }

  const title = titleRequest.status === 'ready' ? titleRequest.data : null;
  const kindLabel = source.kind === 'ranobe' ? 'Ранобэ' : 'Манга';
  const content = chapterRequest.status === 'ready' ? chapterRequest.data : null;
  const heading = content?.name
    ? `Том ${content.volume} · Глава ${content.number} — ${content.name}`
    : `Том ${volume} · Глава ${number}`;

  return (
    <Stack gap="lg" className={styles.page}>
      <Group justify="space-between" align="baseline" gap="sm">
        <div>
          <Title order={1} size="h2">{title?.name ?? 'Чтение'}</Title>
          <Text c="dimmed">{source.name} · {kindLabel}{volume || number ? ` · ${heading}` : ''}</Text>
        </div>
        <Button component={Link} to={titleHref(sourceKey, alias)} variant="light" size="sm">К тайтлу</Button>
      </Group>

      {chapters.length > 1 && current && (
        <Group justify="space-between" gap="sm" wrap="wrap">
          <Button component={Link} to={neighborHref(sourceKey, alias, chapters[currentIndex - 1], branchId) ?? titleHref(sourceKey, alias)}
            variant="default" disabled={currentIndex <= 0}>← Предыдущая</Button>
          <Button component={Link} to={neighborHref(sourceKey, alias, chapters[currentIndex + 1], branchId) ?? titleHref(sourceKey, alias)}
            variant="default" disabled={currentIndex < 0 || currentIndex >= chapters.length - 1}>Следующая →</Button>
        </Group>
      )}

      {current && current.branches.length > 1 && (
        <NativeSelect
          aria-label="Перевод главы"
          label="Перевод"
          value={branchId ?? current.branches[0].id ?? ''}
          data={current.branches.map((branch, index) => ({
            value: branch.id ?? '',
            label: branch.label || `Перевод ${index + 1}`,
          }))}
          onChange={(event) => {
            const next = new URLSearchParams(params);
            const value = event.currentTarget.value;
            if (value) next.set('branch', value); else next.delete('branch');
            setParams(next);
          }}
        />
      )}

      {chapterRequest.status === 'loading' && (
        <Group role="status" gap="xs"><Loader size="xs" aria-hidden /> <Text>Загружаем главу…</Text></Group>
      )}
      {chapterRequest.status === 'error' && (
        <Alert role="alert" color="red" title="Не удалось загрузить главу">Проверьте подключение и обновите страницу.</Alert>
      )}
      {chapterRequest.status === 'ready' && !content && (
        <Alert color="gray" title="Глава не найдена">Возможно, перевод был удалён или ссылка устарела.</Alert>
      )}
      {content && content.blocks.length === 0 && (
        <Alert color="yellow" title="Глава недоступна">Источник не предоставил содержимое этой главы.</Alert>
      )}
      {content && (
        <Stack gap="md" className={styles.content}>
          {content.blocks.map((block, index) => block.type === 'image' ? (
            <Image key={index} src={block.url} alt={`Страница ${index + 1}`} loading="lazy" decoding="async" radius="sm" maw={780} mx="auto" w="100%"
              width={block.width} height={block.height} />
          ) : (
            <Text key={index} size="lg" lh={1.75} className={styles.text}>{block.text}</Text>
          ))}
        </Stack>
      )}

      {chapters.length > 1 && current && (
        <Group justify="space-between" gap="sm" wrap="wrap">
          <Button component={Link} to={neighborHref(sourceKey, alias, chapters[currentIndex - 1], branchId) ?? titleHref(sourceKey, alias)}
            variant="default" disabled={currentIndex <= 0}>← Предыдущая</Button>
          <Button component={Link} to={titleHref(sourceKey, alias)} variant="subtle">Содержание</Button>
          <Button component={Link} to={neighborHref(sourceKey, alias, chapters[currentIndex + 1], branchId) ?? titleHref(sourceKey, alias)}
            variant="default" disabled={currentIndex < 0 || currentIndex >= chapters.length - 1}>Следующая →</Button>
        </Group>
      )}
    </Stack>
  );
}