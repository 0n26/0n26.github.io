import { memo } from 'preact/compat';
import {
  statusLabel, titleAltName, titleName, typeLabel, visibleDubLabels,
  visibleRating, type CanonicalTitle,
} from '../app/catalog';
import { animePath } from '../app/router';

export function Poster({ url, name, className = 'poster-img', priority = false }: {
  url: string | null; name: string; className?: string; priority?: boolean;
}) {
  if (url) {
    return (
      <img
        className={className}
        src={url}
        alt={`Постер: ${name}`}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        decoding="async"
        referrerPolicy="no-referrer"
      />
    );
  }
  return (
    <span className={`${className} poster-fallback`} aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Карточка канонического тайтла: постер, названия, год/тип/рейтинг, озвучки. Источники не показываются. Memo: подгрузка и смена фильтров не перерендеривают уже показанные карточки того же снимка. */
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
  return (
    <a className="title-card" href={animePath(title.shikimoriId)}>
      <span className="poster">
        <Poster url={title.posterUrl} name={name} priority={priority} />
        {rating !== null ? (
          <span className="rating-badge" aria-label={`Рейтинг ${rating.toFixed(2)}`}>
            ★ {rating.toFixed(2)}
          </span>
        ) : null}
      </span>
      <span className="title-card-name">{name}</span>
      {alt ? <span className="title-card-alt">{alt}</span> : null}
      {meta ? <span className="title-card-meta">{meta}</span> : null}
      {dubs.length > 0 ? (
        <span className="badge-row">
          {dubs.slice(0, 2).map((dub) => (
            <span key={dub} className="badge badge-dub">{dub}</span>
          ))}
        </span>
      ) : null}
    </a>
  );
});
