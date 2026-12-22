import { memo } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  cardEpisodesLabel, cardVoices, loadVoiceDictionary, statusLabel,
  subscribeVoiceDictionary, titleAltName, titleName, typeLabel,
  visibleRating, voiceDictionarySnapshot, type CanonicalTitle,
} from '../app/catalog';
import { animePath } from '../app/router';

export function Poster({ url, name, className = 'poster-img', priority = false, decorative = false }: {
  url: string | null; name: string; className?: string; priority?: boolean;
  // Декоративный постер рядом с названием: пустой alt, скринридер не
  // повторяет название карточки второй раз.
  decorative?: boolean;
}) {
  // Битый постер (404, мёртвый хост) не оставляет пустую рамку с иконкой
  // браузера: та же заглушка с первой буквой, что и при отсутствии URL.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (url && failedUrl !== url) {
    return (
      <img
        className={className}
        src={url}
        alt={decorative ? '' : `Постер: ${name}`}
        width={400}
        height={600}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailedUrl(url)}
      />
    );
  }
  return (
    <span className={`${className} poster-fallback`} aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/**
 * Полное название обрезанной карточки подсказкой при наведении и фокусе,
 * общий паттерн каталога и расписания. Подсказка только когда название
 * реально не влезло, иначе дублировала бы видимый текст. Обрезанность
 * меряется в момент наведения/фокуса: сотни карточек не вешают каждая
 * свой resize-слушатель и не читают layout при смене ширины окна.
 * Escape прячет подсказку до следующего наведения или фокуса.
 */
export function useTruncatedTitle() {
  const nameRef = useRef<HTMLSpanElement>(null);
  const [truncated, setTruncated] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const measureName = () => {
    const el = nameRef.current;
    if (el) setTruncated(el.scrollHeight > el.clientHeight + 1);
    setDismissed(false);
  };
  const dismissName = (event: KeyboardEvent) => {
    if (event.key === 'Escape') setDismissed(true);
  };
  return { nameRef, showFullTitle: truncated && !dismissed, measureName, dismissName };
}

/** Карточка канонического тайтла: постер, названия, год/тип/рейтинг, озвучки. Источники не показываются. Memo: подгрузка и смена фильтров не перерендеривают уже показанные карточки того же снимка. Высота карточек в ряду равна: название, альтернативное имя, мета и бейджи резервируют свои строки в CSS. */
export const TitleCard = memo(function TitleCard({ title, priority = false }: { title: CanonicalTitle; priority?: boolean }) {
  const name = titleName(title.titles);
  const alt = titleAltName(title.titles);
  const meta = [
    title.year ? String(title.year) : null,
    typeLabel(title.type),
    statusLabel(title.status),
  ].filter(Boolean).join(' · ');
  // Материализованный агрегат плеера по реестру озвучек; словарь
  // подгружается один раз, до него — родные студии релизов тем же
  // агрегатом. Источники и провайдеры скрыты.
  const [, setDictionaryVersion] = useState(0);
  useEffect(() => {
    if (!title.voiceKeys?.length || voiceDictionarySnapshot()) return undefined;
    const unsubscribe = subscribeVoiceDictionary(
      () => setDictionaryVersion((version) => version + 1),
    );
    void loadVoiceDictionary();
    return unsubscribe;
  }, [title.voiceKeys]);
  const dubs = cardVoices(title, voiceDictionarySnapshot());
  const rating = visibleRating(title.rating);
  // Серии первым бейджем: дубли одного названия различимы по году, типу
  // и сериям без открытия, озвучки не вытесняют эту подпись за край.
  const episodes = cardEpisodesLabel(title);
  const { nameRef, showFullTitle, measureName, dismissName } = useTruncatedTitle();
  return (
    <a
      className="title-card"
      href={animePath(title.shikimoriId)}
      onMouseEnter={measureName}
      onFocus={measureName}
      onKeyDown={dismissName}
    >
      <span className="poster">
        <Poster url={title.posterUrl} name={name} priority={priority} />
        {rating !== null ? (
          <span className="rating-badge" aria-label={`Рейтинг ${rating.toFixed(2)}`}>
            ★ {rating.toFixed(2)}
          </span>
        ) : null}
      </span>
      <span
        className={`title-card-name-wrap${showFullTitle ? ' is-truncated' : ''}`}
        data-full-title={showFullTitle ? name : undefined}
      >
        <span ref={nameRef} className="title-card-name">{name}</span>
      </span>
      <span className="title-card-alt" title={alt ?? undefined}>{alt}</span>
      <span className="title-card-meta" title={meta || undefined}>{meta}</span>
      <span className="badge-row">
        {episodes ? (
          <span className="badge badge-episodes" data-testid="title-card-episodes">
            {episodes}
          </span>
        ) : null}
        {dubs.slice(0, 1).map((dub) => (
          <span key={dub.id} className="badge badge-dub"
            aria-label={`Озвучки: ${dubs.map((v) => v.name).join(', ')}`}>
            {dub.name}
          </span>
        ))}
        {dubs.length > 1 ? (
          <span className="badge badge-dub" aria-hidden="true">+{dubs.length - 1}</span>
        ) : null}
      </span>
    </a>
  );
});
