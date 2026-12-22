import { memo } from 'preact/compat';
import { useRef, useState } from 'preact/hooks';
import {
  cardEpisodesLabel, statusLabel, titleAltName, titleName, typeLabel,
  visibleDubLabels, visibleRating, type CanonicalTitle,
} from '../app/catalog';
import { animePath } from '../app/router';

export function Poster({ url, name, className = 'poster-img', priority = false }: {
  url: string | null; name: string; className?: string; priority?: boolean;
}) {
  // Битый постер (404, мёртвый хост) не оставляет пустую рамку с иконкой
  // браузера: та же заглушка с первой буквой, что и при отсутствии URL.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (url && failedUrl !== url) {
    return (
      <img
        className={className}
        src={url}
        alt={`Постер: ${name}`}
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

/** Карточка канонического тайтла: постер, названия, год/тип/рейтинг, озвучки. Источники не показываются. Memo: подгрузка и смена фильтров не перерендеривают уже показанные карточки того же снимка. Высота карточек в ряду равна: название, альтернативное имя, мета и бейджи резервируют свои строки в CSS. */
export const TitleCard = memo(function TitleCard({ title, priority = false }: { title: CanonicalTitle; priority?: boolean }) {
  const name = titleName(title.titles);
  const alt = titleAltName(title.titles);
  const meta = [
    title.year ? String(title.year) : null,
    typeLabel(title.type),
    statusLabel(title.status),
  ].filter(Boolean).join(' · ');
  // Озвучка, названная внутренним именем, бейджем не показывается:
  // фильтрация общая с расписанием (visibleDubLabels).
  const dubs = visibleDubLabels(title.releases);
  const rating = visibleRating(title.rating);
  // Серии первым бейджем: дубли одного названия различимы по году, типу
  // и сериям без открытия, озвучки не вытесняют эту подпись за край.
  const episodes = cardEpisodesLabel(title);
  // Название обрезано двумя строками; полное показывается подсказкой при
  // наведении и фокусе с клавиатуры, но только когда оно реально не
  // влезло, иначе подсказка дублировала бы видимый текст. Обрезанность
  // меряется в момент наведения/фокуса: сотни карточек не вешают каждая
  // свой resize-слушатель и не читают layout при смене ширины окна.
  const nameRef = useRef<HTMLSpanElement>(null);
  const [nameTruncated, setNameTruncated] = useState(false);
  const measureName = () => {
    const el = nameRef.current;
    if (el) setNameTruncated(el.scrollHeight > el.clientHeight + 1);
  };
  return (
    <a
      className="title-card"
      href={animePath(title.shikimoriId)}
      onMouseEnter={measureName}
      onFocus={measureName}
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
        className={`title-card-name-wrap${nameTruncated ? ' is-truncated' : ''}`}
        data-full-title={nameTruncated ? name : undefined}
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
        {dubs.slice(0, episodes ? 1 : 2).map((dub) => (
          <span key={dub} className="badge badge-dub">{dub}</span>
        ))}
      </span>
    </a>
  );
});
