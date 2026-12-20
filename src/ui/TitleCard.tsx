import {
  SOURCE_LABELS, statusLabel, titleAltName, titleName, typeLabel,
  type CanonicalTitle,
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

/** Карточка канонического тайтла: постер, названия, год/тип/рейтинг, озвучки. Источники не показываются. */
export function TitleCard({ title, priority = false }: { title: CanonicalTitle; priority?: boolean }) {
  const name = titleName(title.titles);
  const alt = titleAltName(title.titles);
  const meta = [
    title.year ? String(title.year) : null,
    typeLabel(title.type),
    statusLabel(title.status),
  ].filter(Boolean).join(' · ');
  // Озвучка, названная именем источника, бейджем не показывается: откуда
  // данные, в каталоге не видно. Остальные озвучки остаются.
  const sourceNames = new Set(Object.values(SOURCE_LABELS).map((s) => s.toLowerCase()));
  const dubs = [...new Set(title.releases.map((r) => r.dubLabel).filter(Boolean))]
    .filter((dub) => !sourceNames.has((dub as string).trim().toLowerCase())) as string[];
  return (
    <a className="title-card" href={animePath(title.shikimoriId)}>
      <span className="poster">
        <Poster url={title.posterUrl} name={name} priority={priority} />
        {title.rating !== null ? (
          <span className="rating-badge" aria-label={`Рейтинг ${title.rating.toFixed(2)}`}>
            ★ {title.rating.toFixed(2)}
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
}
