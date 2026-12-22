// Интерфейс плеера, собранный из компонентов Video.js React (@videojs/react
// 10.10) и стилей его скина (skin.css, классы media-*/video-*): Controls,
// кнопки, TimeSlider, VolumePopover, Tooltip, Menu с подменю и radio-группами
// качества/скорости/аудиодорожек/субтитров самого плеера. Пакетный VideoSkin
// не принимает дополнительные контролы, поэтому скин собран здесь из тех же
// публичных компонентов (путь «build your own skin» из документации), а
// просмотровые меню AnHub (озвучка, серии, качество потоков, Anime4K) живут
// в том же контрольном баре внутри Container: fullscreen, popup-группа и
// автоскрытие контролов у них общие с плеером. Кастомные компоненты читают
// состояние только через usePlayer из пресета video.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import {
  AirPlayButton, AudioTrackRadioGroup, BufferingIndicator, CaptionsButton,
  CaptionsRadioGroup, CastButton, Controls, FullscreenButton, Menu,
  MuteButton, PiPButton, PlayButton, PlaybackRateRadioGroup,
  QualityRadioGroup, SeekButton, Time, TimeSlider, Tooltip, VolumePopover,
  VolumeSlider,
} from '@videojs/react';
import { usePlayer } from '@videojs/react/video';
import {
  AirPlayEnterIcon, AirPlayExitIcon, CaptionsOffIcon, CaptionsOnIcon,
  CastEnterIcon, CastExitIcon, CheckIcon, ChevronIcon, FullscreenEnterIcon,
  FullscreenExitIcon, GearIcon, PauseIcon, PipEnterIcon, PipExitIcon,
  PlayIcon, QualityIcon, RestartIcon, SeekIcon, SpeechIcon, SpeedIcon,
  SpinnerIcon, SwitchesIcon, VolumeHighIcon, VolumeLowIcon, VolumeOffIcon,
} from '@videojs/react/icons';
import type { Stream, Voice, VoiceEpisode } from '../../app/catalog';
import { isNeutralVoiceName } from './voice-label';
import { streamLabel } from './streams';
import { scrollTopToReveal } from './menu-scroll';

/**
 * При открытии меню озвучек/серий прокрутить список к текущему пункту:
 * длинный список иначе открывается сверху, и выбранная озвучка или
 * серия из середины в fullscreen не видна. Меню монтируется после
 * клика/клавиши, поэтому две попытки — сразу после кадра и после
 * анимации открытия; видимый пункт прокрутку не трогает.
 */
function revealCheckedItem(contentSelector: string): void {
  const reveal = () => {
    const content = document.querySelector<HTMLElement>(contentSelector);
    const checked = content?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!content || !checked) return;
    const contentRect = content.getBoundingClientRect();
    const itemRect = checked.getBoundingClientRect();
    content.scrollTop = scrollTopToReveal({
      scrollTop: content.scrollTop,
      clientHeight: content.clientHeight,
      itemTop: content.scrollTop + itemRect.top - contentRect.top,
      itemHeight: itemRect.height,
      scrollHeight: content.scrollHeight,
    });
  };
  requestAnimationFrame(() => requestAnimationFrame(reveal));
  window.setTimeout(reveal, 280);
}

function revealOnOpen(contentSelector: string) {
  return (open: boolean) => {
    if (open) revealCheckedItem(contentSelector);
  };
}

export interface PlayerControlsProps {
  voices: Voice[];
  voiceId: string | null;
  voiceName: string | null;
  episode: number;
  episodes: VoiceEpisode[] | null;
  streams: Stream[];
  stream: Stream | null;
  enhanced: boolean;
  /** Автопропуск опенинга/эндинга (та же настройка, что в профиле). */
  autoSkip: boolean;
  /** Автопереход к следующей серии (та же настройка, что в профиле). */
  autoNextEpisode: boolean;
  /** PiP сейчас открыт (Document PiP с Anime4K или обычный фолбэк). */
  pipActive: boolean;
  /**
   * Свой путь PiP при включённом Anime4K (Document PiP с канвасом или
   * честный откат с подсказкой); null — нативная кнопка Video.js.
   */
  onPip: (() => void) | null;
  onVoice: (voiceId: string) => void;
  onEpisode: (episode: number) => void;
  onQuality: (url: string) => void;
  onEnhanced: (enhanced: boolean) => void;
  onAutoSkip: (autoSkip: boolean) => void;
  onAutoNextEpisode: (autoNextEpisode: boolean) => void;
  onPrevEpisode: (() => void) | null;
  onNextEpisode: (() => void) | null;
}

function ButtonTooltip({ label, children }: { label?: string; children: ComponentChildren }) {
  return (
    <Tooltip.Root side="top">
      <Tooltip.Trigger render={children as never} />
      <Tooltip.Popup className="media-tooltip">
        {label ?? <Tooltip.Label />}
        {!label ? <Tooltip.Shortcut className="media-tooltip-shortcut" /> : null}
      </Tooltip.Popup>
    </Tooltip.Root>
  );
}

function RadioItem(props: {
  value: string;
  disabled?: boolean;
  children: ComponentChildren;
  [key: string]: unknown;
}) {
  const { children, value, disabled, ...rest } = props;
  return (
    <Menu.RadioItem
      className="media-menu-radio-item"
      value={value}
      disabled={disabled}
      {...(rest as Record<string, never>)}
    >
      {children}
      <Menu.ItemIndicator forceMount className="media-menu-item-indicator">
        <CheckIcon className="media-menu-radio-item-icon" />
      </Menu.ItemIndicator>
    </Menu.RadioItem>
  );
}

function Chevron({ back = false }: { back?: boolean }) {
  return (
    <ChevronIcon
      className={back ? 'media-menu-back-chevron' : 'media-menu-forward-chevron'}
      aria-hidden="true"
    />
  );
}

function BackItem({ label }: { label: string }) {
  return (
    <Menu.Item className="media-menu-back-item">
      <Chevron back />
      {label}
    </Menu.Item>
  );
}

/** Подменю настроек на radio-группе самого Video.js (скорость, рендишены…). */
function OptionsSubmenu({
  label, icon, testId, root: Root, options: Options, value: Value,
}: {
  label: string;
  icon: ComponentChildren;
  testId?: string;
  // Части radio-групп Video.js с одинаковой формой Root/Options/Value.
  root: never;
  options: never;
  value: never;
}) {
  const RootC = Root as (p: { children: ComponentChildren }) => ComponentChildren;
  const OptionsC = Options as (p: Record<string, unknown>) => ComponentChildren;
  const ValueC = Value as (p: { className: string }) => ComponentChildren;
  return (
    <Menu.Root>
      <RootC>
        <Menu.Trigger className="media-menu-trigger-item" data-testid={testId}>
          {icon}
          {label}
          <span className="media-menu-hint">
            <ValueC className="media-menu-hint-label" />
            <Chevron />
          </span>
        </Menu.Trigger>
        <Menu.Content className="media-menu-content">
          <BackItem label={label} />
          <Menu.Separator className="media-menu-separator" />
          <OptionsC
            className="media-menu-radio-group"
            renderItem={(props: Record<string, unknown>, item: { label: string; tier?: string; badge?: string }) => (
              <RadioItem {...(props as { value: string })} key={String(props.value)}>
                <span>
                  {item.label}
                  {item.tier ? <sup className="media-menu-tier">{item.tier}</sup> : null}
                </span>
                {item.badge ? <span className="media-menu-badge">{item.badge}</span> : null}
              </RadioItem>
            )}
          />
        </Menu.Content>
      </RootC>
    </Menu.Root>
  );
}

function VoiceMenu({ voices, voiceId, voiceName, onVoice }: Pick<
  PlayerControlsProps, 'voices' | 'voiceId' | 'voiceName' | 'onVoice'
>) {
  return (
    <Menu.Root side="top" align="start" onOpenChange={revealOnOpen('.player-voice-menu')}>
      <Menu.Trigger
        className="media-button player-menu-button player-voice-button"
        data-testid="voice-menu-trigger"
        title={voiceName && !isNeutralVoiceName(voiceName)
          ? `Озвучка: ${voiceName}` : voiceName ?? 'Озвучка'}
        aria-label={voiceName
          ? `${isNeutralVoiceName(voiceName) ? voiceName : `Озвучка: ${voiceName}`}, выбрать`
          : 'Озвучка: не выбрана, выбрать'}
      >
        <SpeechIcon className="media-button-icon" aria-hidden="true" />
        <span className="player-menu-button-label player-voice-label">{voiceName ?? 'Озвучка'}</span>
      </Menu.Trigger>
      <Menu.Popup className="media-popup media-popup-surface media-menu-popup player-menu-popup player-voice-popup">
        <Menu.Content className="media-menu-content player-voice-menu">
          <Menu.RadioGroup
            className="media-menu-radio-group"
            value={voiceId ?? ''}
            onValueChange={onVoice}
            aria-label="Озвучка"
          >
            {voices.map((voice) => (
              <RadioItem key={voice.id} value={voice.id} title={voice.name}>
                <span className="player-voice-name">
                  {voice.name}
                  {voice.episodeCount > 0 ? (
                    <span className="media-menu-hint-label"> · {voice.episodeCount} сер.</span>
                  ) : null}
                </span>
              </RadioItem>
            ))}
          </Menu.RadioGroup>
        </Menu.Content>
      </Menu.Popup>
    </Menu.Root>
  );
}

function EpisodesMenu({ episode, episodes, onEpisode }: Pick<
  PlayerControlsProps, 'episode' | 'episodes' | 'onEpisode'
>) {
  return (
    <Menu.Root side="top" align="start" onOpenChange={revealOnOpen('.player-episode-menu')}>
      <Menu.Trigger
        className="media-button player-menu-button player-episodes-button"
        data-testid="episodes-menu-trigger"
        aria-label={`Серия ${episode}${episodes ? ` из ${episodes.length}` : ''}, выбрать`}
        disabled={!episodes || episodes.length === 0}
      >
        <span className="player-menu-button-label">
          {episodes ? <>Серия {episode}<span className="player-episodes-count"> из {episodes.length}</span></> : `Серия ${episode}`}
        </span>
      </Menu.Trigger>
      <Menu.Popup className="media-popup media-popup-surface media-menu-popup player-menu-popup">
        <Menu.Content className="media-menu-content player-episode-menu">
          <Menu.RadioGroup
            className="media-menu-radio-group player-episode-grid"
            value={String(episode)}
            onValueChange={(value) => onEpisode(Number(value))}
            aria-label="Серии"
          >
            {(episodes ?? []).map((item) => (
              <Menu.RadioItem
                key={item.number}
                value={String(item.number)}
                className="media-menu-radio-item player-episode-item"
                title={item.title ?? undefined}
                aria-label={`Серия ${item.number}${item.title ? `: ${item.title}` : ''}`}
              >
                {item.number}
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
        </Menu.Content>
      </Menu.Popup>
    </Menu.Root>
  );
}

function SettingsToggle({ testId, checked, onCheckedChange, children }: {
  testId: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  children: ComponentChildren;
}) {
  return (
    <Menu.CheckboxItem
      className="media-menu-checkbox-item player-settings-toggle"
      data-testid={testId}
      checked={checked}
      onCheckedChange={onCheckedChange}
    >
      <span>{children}</span>
      <Menu.ItemIndicator forceMount className="media-menu-checkbox-item-indicator">
        <CheckIcon className="media-menu-checkbox-item-icon" />
      </Menu.ItemIndicator>
    </Menu.CheckboxItem>
  );
}

/**
 * Настройки: качество потоков AnHub (отдельные URL, не рендишены HLS),
 * рендишены/аудиодорожки/субтитры/скорость самого Video.js, Anime4K и
 * просмотровые переключатели профиля (автопропуск, автопереход): менять
 * их можно прямо в плеере, значение то же, что в профиле. На узком
 * экране сюда же переезжают действия верхнего ряда (серии, PiP, трансляция,
 * звук): верхний ряд там не помещается рядом с заголовком. Пункты
 * верхнего ряда рендерятся только в узкой раскладке, а не прячутся
 * display:none: меню Video.js ведёт стрелки по всем зарегистрированным
 * пунктам, и скрытые CSS пункты давали несколько «мёртвых» нажатий
 * ArrowDown на широком экране (фокус будто застревал на последнем
 * видимом пункте). Подменю Video.js сами скрываются, когда опций у
 * медиа нет.
 */

/**
 * Узкая раскладка плеера — тот же порог, что container query скина
 * (width < 56rem по ширине .player-skin, в fullscreen это ширина
 * экрана). Начальное значение — по окну, дальше ResizeObserver скина
 * поправляет на точную ширину контейнера.
 */
function useNarrowPlayer(): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 928,
  );
  useEffect(() => {
    const trigger = document.querySelector('[data-testid="settings-menu-trigger"]');
    const skin = trigger?.closest('.player-skin');
    if (!skin) return;
    const update = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setNarrow(skin.getBoundingClientRect().width < 56 * rem);
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(skin);
    return () => observer.disconnect();
  }, []);
  return narrow;
}

function SettingsMenu(props: PlayerControlsProps) {
  const {
    streams, stream, enhanced, autoSkip, autoNextEpisode,
    onQuality, onEnhanced, onAutoSkip, onAutoNextEpisode,
    onPrevEpisode, onNextEpisode, onPip, pipActive,
  } = props;
  const narrow = useNarrowPlayer();
  return (
    <Menu.Root side="top" align="end">
      <ButtonTooltip label="Настройки">
        <Menu.Trigger
          render={<button type="button" className="media-button" />}
          className="media-settings-menu-trigger"
          data-testid="settings-menu-trigger"
          aria-label="Настройки"
        >
          <GearIcon
            className="media-button-icon-base media-settings-menu-trigger-icon"
            aria-hidden="true"
          />
          <span className="media-settings-menu-trigger-label">Настройки</span>
        </Menu.Trigger>
      </ButtonTooltip>
      <Menu.Popup keepMounted className="media-popup media-popup-surface media-menu-popup media-menu-resizable-popup player-menu-popup">
        <Menu.Content className="media-menu-content">
          {streams.length > 1 ? (
            <Menu.Root>
              <Menu.Trigger className="media-menu-trigger-item" data-testid="quality-menu-trigger">
                <QualityIcon className="media-menu-trigger-item-icon" aria-hidden="true" />
                Качество
                <span className="media-menu-hint">
                  <span className="media-menu-hint-label">
                    {stream ? streamLabel(stream) : ''}
                  </span>
                  <Chevron />
                </span>
              </Menu.Trigger>
              <Menu.Content className="media-menu-content">
                <BackItem label="Качество" />
                <Menu.Separator className="media-menu-separator" />
                <Menu.RadioGroup
                  className="media-menu-radio-group"
                  value={stream?.url ?? ''}
                  onValueChange={onQuality}
                  aria-label="Качество"
                >
                  {streams.map((item) => (
                    <RadioItem key={item.url} value={item.url}>
                      <span>{streamLabel(item)}</span>
                    </RadioItem>
                  ))}
                </Menu.RadioGroup>
              </Menu.Content>
            </Menu.Root>
          ) : null}
          <OptionsSubmenu
            label="Качество видео"
            icon={<SwitchesIcon className="media-menu-trigger-item-icon" aria-hidden="true" />}
            root={QualityRadioGroup.Root as never}
            options={QualityRadioGroup.Options as never}
            value={QualityRadioGroup.Value as never}
          />
          <OptionsSubmenu
            label="Скорость"
            testId="speed-menu-trigger"
            icon={<SpeedIcon className="media-menu-trigger-item-icon" aria-hidden="true" />}
            root={PlaybackRateRadioGroup.Root as never}
            options={PlaybackRateRadioGroup.Options as never}
            value={PlaybackRateRadioGroup.Value as never}
          />
          <OptionsSubmenu
            label="Аудиодорожка"
            icon={<SpeechIcon className="media-menu-trigger-item-icon" aria-hidden="true" />}
            root={AudioTrackRadioGroup.Root as never}
            options={AudioTrackRadioGroup.Options as never}
            value={AudioTrackRadioGroup.Value as never}
          />
          <OptionsSubmenu
            label="Субтитры"
            icon={<CaptionsOffIcon className="media-menu-trigger-item-icon" aria-hidden="true" />}
            root={CaptionsRadioGroup.Root as never}
            options={CaptionsRadioGroup.Options as never}
            value={CaptionsRadioGroup.Value as never}
          />
          <Menu.Separator className="media-menu-separator" />
          <SettingsToggle testId="anime4k-toggle" checked={enhanced} onCheckedChange={onEnhanced}>
            Anime4K
          </SettingsToggle>
          <SettingsToggle testId="autoskip-toggle" checked={autoSkip} onCheckedChange={onAutoSkip}>
            Автопропуск опенинга и эндинга
          </SettingsToggle>
          <SettingsToggle
            testId="autonext-toggle"
            checked={autoNextEpisode}
            onCheckedChange={onAutoNextEpisode}
          >
            Автопереход к следующей серии
          </SettingsToggle>
          {narrow ? (
            <>
            <Menu.Separator className="media-menu-separator player-menu-mobile-only" />
            <Menu.Item
              className="media-menu-item player-menu-mobile-only"
              data-testid="episode-prev-menu"
              disabled={!onPrevEpisode}
              onSelect={() => onPrevEpisode?.()}
            >
              <SeekIcon
                className="media-menu-item-icon player-episode-nav-prev"
                aria-hidden="true"
              />
              Предыдущая серия
            </Menu.Item>
            <Menu.Item
              className="media-menu-item player-menu-mobile-only"
              data-testid="episode-next-menu"
              disabled={!onNextEpisode}
              onSelect={() => onNextEpisode?.()}
            >
              <SeekIcon className="media-menu-item-icon" aria-hidden="true" />
              Следующая серия
            </Menu.Item>
            <MuteButton
              role="menuitemcheckbox"
              className="media-menu-item player-menu-mobile-only"
              data-testid="mute-menu-toggle"
            >
              <VolumeOffIcon className="media-menu-item-icon" aria-hidden="true" />
              Без звука
              <Menu.ItemIndicator forceMount className="media-menu-checkbox-item-indicator">
                <CheckIcon className="media-menu-checkbox-item-icon" />
              </Menu.ItemIndicator>
            </MuteButton>
            {onPip ? (
              <Menu.Item
                role="menuitemcheckbox"
                aria-checked={pipActive}
                className="media-menu-item player-menu-mobile-only"
                data-testid="player-pip-menu"
                onSelect={onPip}
              >
                <PipEnterIcon className="media-menu-item-icon" aria-hidden="true" />
                Картинка в картинке
                {pipActive ? (
                  <Menu.ItemIndicator forceMount className="media-menu-checkbox-item-indicator">
                    <CheckIcon className="media-menu-checkbox-item-icon" />
                  </Menu.ItemIndicator>
                ) : null}
              </Menu.Item>
            ) : (
              <PiPButton
                role="menuitemcheckbox"
                className="media-menu-item player-menu-mobile-only"
                data-testid="player-pip-menu"
              >
                <PipEnterIcon className="media-menu-item-icon" aria-hidden="true" />
                Картинка в картинке
                <Menu.ItemIndicator forceMount className="media-menu-checkbox-item-indicator">
                  <CheckIcon className="media-menu-checkbox-item-icon" />
                </Menu.ItemIndicator>
              </PiPButton>
            )}
            <CastButton
              role="menuitemcheckbox"
              className="media-menu-item player-menu-mobile-only"
            >
              <CastEnterIcon className="media-menu-item-icon" aria-hidden="true" />
              Трансляция
              <Menu.ItemIndicator forceMount className="media-menu-checkbox-item-indicator">
                <CheckIcon className="media-menu-checkbox-item-icon" />
              </Menu.ItemIndicator>
            </CastButton>
            <AirPlayButton
              role="menuitemcheckbox"
              className="media-menu-item player-menu-mobile-only"
            >
              <AirPlayEnterIcon className="media-menu-item-icon" aria-hidden="true" />
              AirPlay
              <Menu.ItemIndicator forceMount className="media-menu-checkbox-item-indicator">
                <CheckIcon className="media-menu-checkbox-item-icon" />
              </Menu.ItemIndicator>
            </AirPlayButton>
            </>
          ) : null}
        </Menu.Content>
      </Menu.Popup>
    </Menu.Root>
  );
}

/** Предыдущая/следующая серия: кастомные кнопки поверх store плеера. */
function EpisodeNavButtons({ onPrevEpisode, onNextEpisode }: Pick<
  PlayerControlsProps, 'onPrevEpisode' | 'onNextEpisode'
>) {
  // Подписка на store: кнопки живут в плеере и гаснут вместе с контролами.
  usePlayer((state) => state.controlsVisible);
  return (
    <>
      <ButtonTooltip label="Предыдущая серия">
        <button
          type="button"
          className="media-button player-episode-nav"
          aria-label="Предыдущая серия"
          data-testid="episode-prev"
          disabled={!onPrevEpisode}
          onClick={() => onPrevEpisode?.()}
        >
          <SeekIcon className="media-button-icon player-episode-nav-prev" aria-hidden="true" />
        </button>
      </ButtonTooltip>
      <ButtonTooltip label="Следующая серия">
        <button
          type="button"
          className="media-button player-episode-nav"
          aria-label="Следующая серия"
          data-testid="episode-next"
          disabled={!onNextEpisode}
          onClick={() => onNextEpisode?.()}
        >
          <SeekIcon className="media-button-icon" aria-hidden="true" />
        </button>
      </ButtonTooltip>
    </>
  );
}

function PlayPauseButton({ className, iconClassName }: { className?: string; iconClassName?: string }) {
  const icon = `media-button-icon ${iconClassName ?? ''}`;
  return (
    <PlayButton className={`media-button media-play-button ${className ?? ''}`}>
      <RestartIcon className={`${icon} media-play-button-restart-icon`} aria-hidden="true" />
      <PlayIcon className={`${icon} media-play-button-play-icon`} aria-hidden="true" />
      <PauseIcon className={`${icon} media-play-button-pause-icon`} aria-hidden="true" />
    </PlayButton>
  );
}

function SeekStepButton({ seconds, className }: { seconds: number; className?: string }) {
  return (
    <SeekButton seconds={seconds} className={`media-button media-seek-button ${className ?? ''}`}>
      <span className="media-seek-button-content">
        <SeekIcon
          className={seconds < 0
            ? 'media-button-icon media-seek-button-backward-icon'
            : 'media-button-icon'}
          aria-hidden="true"
        />
        <span className={seconds < 0
          ? 'media-seek-button-label media-seek-button-backward-label'
          : 'media-seek-button-label media-seek-button-forward-label'}
        >
          {Math.abs(seconds)}
        </span>
      </span>
    </SeekButton>
  );
}

function VolumeControl() {
  return (
    <VolumePopover.Root side="top">
      <ButtonTooltip>
        <VolumePopover.Trigger
          render={(
            <MuteButton className="media-button media-mute-button video-controls-volume-button">
              <VolumeHighIcon className="media-button-icon media-mute-button-high-icon" aria-hidden="true" />
              <VolumeLowIcon className="media-button-icon media-mute-button-low-icon" aria-hidden="true" />
              <VolumeOffIcon className="media-button-icon media-mute-button-off-icon" aria-hidden="true" />
            </MuteButton>
          ) as never}
        />
      </ButtonTooltip>
      <VolumePopover.Popup className="media-popup media-popup-surface media-volume-popover">
        <VolumeSlider.Root className="media-slider media-volume-slider" orientation="vertical">
          <VolumeSlider.Track className="media-slider-track">
            <VolumeSlider.Fill className="media-slider-fill" />
          </VolumeSlider.Track>
          <VolumeSlider.Thumb className="media-slider-thumb media-volume-slider-thumb" />
        </VolumeSlider.Root>
      </VolumePopover.Popup>
    </VolumePopover.Root>
  );
}

function PlayerTimeSlider() {
  return (
    <TimeSlider.Root className="media-slider media-time-slider video-controls-time-slider">
      <TimeSlider.Chapters
        className="media-time-slider-chapters"
        renderChapter={(chapterProps) => (
          <TimeSlider.Track
            {...(chapterProps as Record<string, never>)}
            className="media-slider-track media-time-slider-chapter-track"
          >
            <TimeSlider.Buffer className="media-slider-buffer media-time-slider-chapter-layer" />
            <TimeSlider.Fill className="media-slider-fill media-time-slider-chapter-layer" />
          </TimeSlider.Track>
        )}
      />
      <TimeSlider.Thumb className="media-slider-thumb media-time-slider-thumb" />
      <TimeSlider.Preview className="media-slider-preview">
        <div className="media-slider-preview-content media-time-slider-preview-content">
          <TimeSlider.ChapterTitle className="media-time-slider-chapter-title" />
          <TimeSlider.Value className="media-time-slider-value" type="pointer" />
        </div>
      </TimeSlider.Preview>
    </TimeSlider.Root>
  );
}

export function PlayerControls(props: PlayerControlsProps) {
  return (
    <Controls.Root>
      <BufferingIndicator delay={300} className="video-controls-center-buffering">
        <Controls.Group className="video-controls-center">
          <SeekStepButton seconds={-10} className="video-controls-center-button video-controls-center-seek" />
          <PlayPauseButton
            className="video-controls-center-button video-controls-center-play"
            iconClassName="video-controls-center-play-icon"
          />
          <SeekStepButton seconds={10} className="video-controls-center-button video-controls-center-seek" />
        </Controls.Group>
        <SpinnerIcon className="media-buffering-indicator-spinner-icon" aria-hidden="true" />
      </BufferingIndicator>
      <Controls.Backdrop className="video-controls-backdrop" />
      <Controls.Content className="video-controls video-controls-content">
        <Tooltip.Provider>
          <Controls.Group className="video-controls-primary video-controls-compact-primary">
            <ButtonTooltip>
              <PlayPauseButton className="player-play-button" />
            </ButtonTooltip>
            <VolumeControl />
            <Controls.Group className="video-time-slider-group player-time-group">
              <Time.Value
                className="media-time-value video-controls-current-time-value"
                type="current"
              />
              <PlayerTimeSlider />
              <Time.Value
                className="media-time-toggle video-controls-remaining-time-value"
                type="remaining"
                toggle
              />
            </Controls.Group>
            <VoiceMenu {...props} />
            <EpisodesMenu {...props} />
            <ButtonTooltip>
              <CaptionsButton className="media-button media-captions-button video-controls-captions-button">
                <CaptionsOnIcon className="media-button-icon media-captions-button-on-icon" aria-hidden="true" />
                <CaptionsOffIcon className="media-button-icon media-captions-button-off-icon" aria-hidden="true" />
              </CaptionsButton>
            </ButtonTooltip>
            <SettingsMenu {...props} />
            {/* Узкий экран: верхний ряд скрыт, полный экран живёт в нижнем
                ряду рядом с настройками. На широком экране кнопка скрыта,
                там работает кнопка верхнего ряда: в DOM обе, в Tab и на
                экране только одна по breakpoint контейнера плеера. */}
            <ButtonTooltip>
              <FullscreenButton
                className="media-button media-fullscreen-button player-fullscreen-mobile"
                data-testid="player-fullscreen-mobile"
              >
                <FullscreenEnterIcon className="media-button-icon media-fullscreen-button-enter-icon" aria-hidden="true" />
                <FullscreenExitIcon className="media-button-icon media-fullscreen-button-exit-icon" aria-hidden="true" />
              </FullscreenButton>
            </ButtonTooltip>
          </Controls.Group>
          <Controls.Group className="video-controls-secondary video-controls-top-controls">
            <EpisodeNavButtons {...props} />
            <ButtonTooltip>
              <CastButton className="media-button media-cast-button">
                <CastEnterIcon className="media-button-icon media-cast-button-enter-icon" aria-hidden="true" />
                <CastExitIcon className="media-button-icon media-cast-button-exit-icon" aria-hidden="true" />
              </CastButton>
            </ButtonTooltip>
            <ButtonTooltip>
              <AirPlayButton className="media-button media-airplay-button">
                <AirPlayEnterIcon className="media-button-icon media-airplay-button-enter-icon" aria-hidden="true" />
                <AirPlayExitIcon className="media-button-icon media-airplay-button-exit-icon" aria-hidden="true" />
              </AirPlayButton>
            </ButtonTooltip>
            {props.onPip ? (
              <ButtonTooltip label={props.pipActive
                ? 'Закрыть картинку в картинке (I)'
                : 'Картинка в картинке (I)'}
              >
                <button
                  type="button"
                  className="media-button media-pip-button"
                  data-testid="player-pip"
                  aria-label={props.pipActive
                    ? 'Закрыть картинку в картинке'
                    : 'Картинка в картинке'}
                  aria-pressed={props.pipActive}
                  onClick={props.onPip}
                >
                  {props.pipActive ? (
                    <PipExitIcon className="media-button-icon" aria-hidden="true" />
                  ) : (
                    <PipEnterIcon className="media-button-icon" aria-hidden="true" />
                  )}
                </button>
              </ButtonTooltip>
            ) : (
              <ButtonTooltip>
                <PiPButton className="media-button media-pip-button">
                  <PipEnterIcon className="media-button-icon media-pip-button-enter-icon" aria-hidden="true" />
                  <PipExitIcon className="media-button-icon media-pip-button-exit-icon" aria-hidden="true" />
                </PiPButton>
              </ButtonTooltip>
            )}
            <ButtonTooltip>
              <FullscreenButton className="media-button media-fullscreen-button" data-testid="player-fullscreen">
                <FullscreenEnterIcon className="media-button-icon media-fullscreen-button-enter-icon" aria-hidden="true" />
                <FullscreenExitIcon className="media-button-icon media-fullscreen-button-exit-icon" aria-hidden="true" />
              </FullscreenButton>
            </ButtonTooltip>
          </Controls.Group>
        </Tooltip.Provider>
      </Controls.Content>
    </Controls.Root>
  );
}
