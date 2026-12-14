import { ActionIcon, Alert, Button, Group, NativeSelect, Paper, Popover, Stack, Text } from '@mantine/core';
import { I18nProvider } from '@videojs/react';
import { Video, VideoPlayer, VideoSkin } from '@videojs/react/video';
import { HlsJsVideo } from '@videojs/react/media/hlsjs-video';
import { useMemo } from 'react';
import { usePlayerMedia } from './usePlayerMedia';
import classes from './Player.module.css';

import '@videojs/react/i18n/locales/ru/register';
import '@videojs/react/video/skin.css';

type PlayerProps = {
  episodeKey: string;
  streams: readonly { quality: number; url: string }[];
  poster?: string;
};

export function Player({ episodeKey, streams, poster }: PlayerProps) {
  const media = usePlayerMedia(episodeKey, streams);
  const currentSource = media.stream;
  const qualityOptions = useMemo(() => media.options.map(({ value, label }) => ({ value, label })), [media.options]);

  if (!currentSource) return <Alert color="yellow">Нет доступных видеопотоков.</Alert>;

  const isHls = !currentSource.url.split(/[?#]/, 1)[0].toLowerCase().endsWith('.mp4');
  const Media = isHls ? HlsJsVideo : Video;

  return (
    <Paper className={classes.player} withBorder radius="lg" role="region" aria-label="Видеоплеер">
      <VideoPlayer key={`${currentSource.url}:${media.attempt}`} poster={poster}>
        <I18nProvider locale="ru">
          <VideoSkin className={classes.skin}>
            <Media
              ref={media.videoRef}
              key={`${currentSource.url}:${media.attempt}`}
              src={currentSource.url}
              className={classes.video}
              crossOrigin="anonymous"
              preload="metadata"
              playsInline
            />
            {media.enhanced && !media.mediaError && (
              <canvas ref={media.canvasRef} className={classes.canvas} aria-hidden="true" hidden />
            )}
            {media.mediaError && (
              <div className={classes.error}>
                <Text role="alert" size="sm">{media.mediaError}</Text>
                <Group gap={6} justify="center">
                  <Button size="sm" onClick={media.retry}>Повторить</Button>
                  {media.canRetry480 && (
                    <Button size="sm" variant="default" onClick={() => media.changeQuality('480')}>
                      Попробовать 480p
                    </Button>
                  )}
                </Group>
              </div>
            )}
            <Popover position="top-end" width={232} withinPortal={false} trapFocus returnFocus shadow="md">
              <Popover.Target>
                <ActionIcon className={classes.extraSettings} variant="default" radius="xl"
                  aria-label="Дополнительные настройки" title="Дополнительные настройки">
                  <span aria-hidden="true">⋯</span>
                </ActionIcon>
              </Popover.Target>
              <Popover.Dropdown className={classes.settingsPanel} aria-label="Дополнительные настройки">
                <Stack gap={8}>
                  <NativeSelect className={classes.setting} size="sm" label="Качество" aria-label="Качество видео"
                    data={qualityOptions} value={currentSource.value}
                    disabled={qualityOptions.length < 2}
                    onChange={(event) => media.changeQuality(event.currentTarget.value)} />
                  <Button size="sm" variant={media.enhanced ? 'light' : 'default'}
                    aria-label="Улучшение Anime4K" aria-pressed={media.enhanced}
                    disabled={!!media.mediaError} onClick={media.toggleEnhancement}>
                    Anime4K
                  </Button>
                </Stack>
              </Popover.Dropdown>
            </Popover>
          </VideoSkin>
        </I18nProvider>
      </VideoPlayer>
      {(media.playNotice || media.enhancementNotice) && (
        <Stack gap={2} p="xs" role="status">
          {media.playNotice && <Text size="sm">{media.playNotice}</Text>}
          {media.enhancementNotice && <Text size="sm">{media.enhancementNotice}</Text>}
        </Stack>
      )}
    </Paper>
  );
}
