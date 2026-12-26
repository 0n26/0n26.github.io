import { memo } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  cardEpisodesLabel, titleName, visibleRating, type CanonicalTitle,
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

const REVEAL_EVENT = 'anhub:anime-card-reveal';
let cardSequence = 0;

/**
 * Единая карточка аниме (grill 2026-12-26): в покое только постер.
 * Hover мышью и клавиатурный фокус затемняют постер и показывают
 * минимум: название, рейтинг и серии. На touch первый тап показывает
 * информацию, второй открывает тайтл; открытие одной карточки прячет
 * информацию у остальных. Название, рейтинг и серии всегда в
 * aria-label ссылки, поэтому скринридеру hover не нужен. Контекст
 * места использования (время расписания, причина рекомендации,
 * прогресс профиля) живёт снаружи карточки.
 */
export function AnimePosterCard({
  href, name, posterUrl, rating = null, episodes = null,
  priority = false, className = '',
}: {
  href: string;
  name: string;
  posterUrl: string | null;
  rating?: number | null;
  episodes?: string | null;
  priority?: boolean;
  className?: string;
}) {
  const [revealed, setRevealed] = useState(false);
  const [suppressed, setSuppressed] = useState(false);
  const pointerType = useRef<string>('mouse');
  const uid = useRef(++cardSequence);
  useEffect(() => {
    const onReveal = (event: Event) => {
      if ((event as CustomEvent<number>).detail !== uid.current) {
        setRevealed(false);
      }
    };
    window.addEventListener(REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(REVEAL_EVENT, onReveal);
  }, []);
  const ariaLabel = [
    name,
    rating !== null ? `рейтинг ${rating.toFixed(2)}` : null,
    episodes,
  ].filter(Boolean).join(', ');
  return (
    <a
      className={`title-card${revealed ? ' is-revealed' : ''}${suppressed ? ' is-suppressed' : ''}${className ? ` ${className}` : ''}`}
      href={href}
      aria-label={ariaLabel}
      data-testid="anime-poster-card"
      onPointerDown={(event) => { pointerType.current = event.pointerType; }}
      onClick={(event) => {
        // Клавиатура (detail 0) и мышь открывают сразу. Touch и pen:
        // первый тап только показывает информацию.
        if (event.detail === 0 || pointerType.current === 'mouse') return;
        if (!revealed) {
          event.preventDefault();
          setSuppressed(false);
          setRevealed(true);
          window.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: uid.current }));
        }
      }}
      onMouseLeave={() => { setRevealed(false); setSuppressed(false); }}
      onBlur={() => { setRevealed(false); setSuppressed(false); }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setRevealed(false);
          setSuppressed(true);
        }
      }}
    >
      <span className="poster">
        <Poster url={posterUrl} name={name} priority={priority} decorative />
        <span className="title-card-overlay" aria-hidden="true">
          <span className="title-card-name">{name}</span>
          {rating !== null || episodes ? (
            <span className="title-card-meta">
              {rating !== null ? (
                <span className="title-card-rating">★ {rating.toFixed(2)}</span>
              ) : null}
              {rating !== null && episodes ? <span> · </span> : null}
              {episodes ? <span data-testid="title-card-episodes">{episodes}</span> : null}
            </span>
          ) : null}
        </span>
      </span>
    </a>
  );
}

/** Карточка канонического тайтла каталога и рекомендаций. Memo: подгрузка и смена фильтров не перерендеривают уже показанные карточки того же снимка. */
export const TitleCard = memo(function TitleCard({ title, priority = false }: { title: CanonicalTitle; priority?: boolean }) {
  return (
    <AnimePosterCard
      href={animePath(title.shikimoriId)}
      name={titleName(title.titles)}
      posterUrl={title.posterUrl}
      rating={visibleRating(title.rating)}
      episodes={cardEpisodesLabel(title)}
      priority={priority}
    />
  );
});
