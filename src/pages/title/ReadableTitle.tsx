import { Alert, Button, Group, Image, Loader, Stack, Text, Title } from '@mantine/core';
import { useCallback, useMemo } from 'react';
import { Link } from 'react-router';
import type { TitleAccess } from '../../catalog/catalog';
import { useRequest } from '../../hooks/useRequest';
import { readProgressKey, readerHref } from '../../routes/titleLinks';
import type { ChapterEntry } from '../../sources/source';
import { titleMetaRows } from './titleMeta';
import styles from './TitlePage.module.css';

export function chapterLabel(chapter: ChapterEntry): string {
  const head = chapter.numberSecondary && chapter.numberSecondary !== chapter.number
    ? `Том ${chapter.volume} · Глава ${chapter.number} (${chapter.numberSecondary})`
    : `Том ${chapter.volume} · Глава ${chapter.number}`;
  return chapter.name ? `${head} — ${chapter.name}` : head;
}

function storedProgress(sourceKey: string, alias: string): { volume: string; number: string; branchId: string | null } | undefined {
  try {
    const raw = localStorage.getItem(readProgressKey(sourceKey, alias));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { volume?: unknown; number?: unknown; branchId?: unknown };
    if (typeof parsed.volume !== 'string' || !parsed.volume || parsed.volume.length > 32
      || typeof parsed.number !== 'string' || !parsed.number || parsed.number.length > 32) return undefined;
    return {
      volume: parsed.volume,
      number: parsed.number,
      branchId: typeof parsed.branchId === 'string' && /^[a-z0-9-]+$/i.test(parsed.branchId) ? parsed.branchId : null,
    };
  } catch {
    return undefined;
  }
}

export function ReadableTitle({ source, sourceKey, alias }: { source: TitleAccess; sourceKey: string; alias: string }) {
  const loadTitle = useCallback((signal: AbortSignal) => source.getTitle(alias, signal), [source, alias]);
  const loadChapters = useCallback(
    (signal: AbortSignal) => (source.getChapters ? source.getChapters(alias, signal) : Promise.resolve([])),
    [source, alias],
  );
  const titleRequest = useRequest(loadTitle);
  const chaptersRequest = useRequest(source.getChapters ? loadChapters : null);
  const progress = useMemo(() => storedProgress(sourceKey, alias), [sourceKey, alias]);

  if (titleRequest.status === 'loading' || chaptersRequest.status === 'loading') {
    return <Group role="status" gap="xs"><Loader size="xs" aria-hidden /> <Text>Загружаем тайтл…</Text></Group>;
  }
  if (titleRequest.status === 'error' || chaptersRequest.status === 'error') {
    return <Alert role="alert" color="red" title="Не удалось загрузить тайтл">Проверьте подключение и обновите страницу.</Alert>;
  }
  const title = titleRequest.data;
  if (!title) {
    return <Alert color="gray" title="Тайтл не найден">Возможно, ссылка устарела.</Alert>;
  }
  const chapters = chaptersRequest.status === 'ready' ? chaptersRequest.data : [];
  const metaRows = titleMetaRows(title);
  const kindLabel = source.kind === 'ranobe' ? 'Ранобэ' : 'Манга';
  const continueChapter = progress
    ? chapters.find((chapter) => chapter.volume === progress.volume && chapter.number === progress.number)
    : undefined;
  const first = chapters[0];

  return (
    <Stack gap="lg">
      <Group gap="sm" align="baseline" className={styles.heading}>
        <Title order={1}>{title.name}</Title>
        <Text c="dimmed" size="lg">{source.name} · {kindLabel}</Text>
      </Group>
      <Group gap="sm">
        {continueChapter && (
          <Button component={Link} to={readerHref(sourceKey, alias, continueChapter)}>
            Продолжить · {chapterLabel(continueChapter)}
          </Button>
        )}
        {first && (
          <Button component={Link} variant={continueChapter ? 'default' : 'filled'} to={readerHref(sourceKey, alias, first)}>
            Читать с начала
          </Button>
        )}
      </Group>
      <details className={styles.about} open={chapters.length > 0 && chapters.length <= 60}>
        <summary>
          <strong>Главы</strong>
          <span>{chapters.length > 0 ? `${chapters.length} гл.` : 'нет данных'}</span>
        </summary>
        {chapters.length === 0 ? (
          <Text size="sm" c="dimmed" p="md">Источник не предоставил доступные главы для этого тайтла.</Text>
        ) : (
          <Stack gap={2} p="md">
            {chapters.map((chapter, index) => (
              <Button
                key={index}
                component={Link}
                to={readerHref(sourceKey, alias, chapter)}
                variant="subtle"
                justify="flex-start"
                styles={{ root: { height: 'auto', paddingBlock: 6, whiteSpace: 'normal', textAlign: 'left' } }}
              >
                {chapterLabel(chapter)}
                {chapter.branches.length > 1 && (
                  <Text span size="xs" c="dimmed"> · {chapter.branches.length} перевода</Text>
                )}
              </Button>
            ))}
          </Stack>
        )}
      </details>
      <details className={styles.about}>
        <summary>
          <strong>О тайтле</strong>
          <span>{source.name}{title.year && ` · ${title.year}`}</span>
        </summary>
        {metaRows.length > 0 && (
          <dl className={styles.meta}>
            {metaRows.map(({ label, value }) => (
              <div key={label} className={styles.metaRow}>
                <dt>{label}:</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className={styles.synopsis}>
          {title.poster && <Image src={title.poster} alt="" w={90} radius="sm" loading="lazy" />}
          <Stack gap="xs">
            {title.alternateName && <Text fw={600}>{title.alternateName}</Text>}
            <Text>{title.description ?? 'Источник не предоставил описание.'}</Text>
          </Stack>
        </div>
      </details>
    </Stack>
  );
}