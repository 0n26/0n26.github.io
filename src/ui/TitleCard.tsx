import {
  sourceLabel, statusLabel, titleAltName, titleName, titleSources, typeLabel,
  type CanonicalTitle,
} from '../app/catalog';
import { animePath } from '../app/router';

export function Poster({ url, name, className = 'poster-img' }: {
  url: string | null; name: string; className?: string;
}) {
  if (url) {
    return <img className={className} src={url} alt={`Постер: ${name}`} loading="lazy" referrerPolicy="no-referrer" />;
  }
  return (
    <span className={`${className} poster-fallback`} aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Карточка канонического тайтла: постер, названия, год/тип/рейтинг, источники. */
export function TitleCard({ title }: { title: CanonicalTitle }) {
  const name = titleName(title.titles);
  const alt = titleAltName(title.titles);
  const meta = [
    title.year ? String(title.year) : null,
    typeLabel(title.type),
    statusLabel(title.status),
  ].filter(Boolean).join(' · ');
  const sourceNames = new Set(titleSources(title).map((s) => sourceLabel(s)));
  const dubs = [...new Set(title.releases.map((r) => r.dubLabel).filter(Boolean))]
    .filter((dub) => !sourceNames.has(dub as string)) as string[];
  return (
    <a className="title-card" href={animePath(title.shikimoriId)}>
      <span className="poster">
        <Poster url={title.posterUrl} name={name} />
        {title.rating !== null ? (
          <span className="rating-badge" aria-label={`Рейтинг ${title.rating.toFixed(2)}`}>
            ★ {title.rating.toFixed(2)}
          </span>
        ) : null}
      </span>
      <span className="title-card-name">{name}</span>
      {alt ? <span className="title-card-alt">{alt}</span> : null}
      {meta ? <span className="title-card-meta">{meta}</span> : null}
      <span className="badge-row">
        {titleSources(title).map((source) => (
          <span key={source} className="badge">{sourceLabel(source)}</span>
        ))}
        {dubs.slice(0, 2).map((dub) => (
          <span key={dub} className="badge badge-dub">{dub}</span>
        ))}
      </span>
    </a>
  );
}
