// Страница тайтла /anime/<shikimori-id> (0N2-19): метаданные, релизы/
// озвучки, серии, плеер (ленивый чанк), «продолжить» из локальных позиций.
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';
import { ApiError, getSession } from '../app/api';
import {
  fetchEpisodes, fetchTitle, sourceLabel, statusLabel, titleAltName, titleName,
  typeLabel, type CanonicalTitle, type Episode, type Release,
} from '../app/catalog';
import { formatTime, latestForTitle } from '../app/positions';
import { ErrorState, LoginRequired, isUnauthorized } from '../ui/States';
import { Poster } from '../ui/TitleCard';
import type { PlayerPositionRef } from '../ui/player/Player';

interface PlayerProps {
  episode: Episode;
  positionRef: PlayerPositionRef;
  autoPlay: boolean;
  dubHint?: string | null;
  onEnded?: () => void;
}

function releaseKey(release: Release): string {
  return `${release.source}:${release.sourceId}`;
}

function stripHtml(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\[.*?\]/g, '')
    .trim();
}

export function TitlePage({ shikimoriId }: { shikimoriId: number }) {
  const [title, setTitle] = useState<CanonicalTitle | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [release, setRelease] = useState<Release | null>(null);
  const [episodes, setEpisodes] = useState<Episode[] | null>(null);
  const [episodesError, setEpisodesError] = useState<unknown>(null);
  const [episodeNumber, setEpisodeNumber] = useState<number | null>(null);
  const [autoPlay, setAutoPlay] = useState(false);
  const [Player, setPlayer] = useState<ComponentType<PlayerProps> | null>(null);
  const [playerError, setPlayerError] = useState(false);
  const hasSession = Boolean(getSession());
  const continuePosition = useMemo(() => latestForTitle(shikimoriId), [shikimoriId]);

  const loadTitle = async () => {
    setError(null);
    try {
      const data = await fetchTitle(shikimoriId);
      setTitle(data);
      document.title = `${titleName(data.titles)} — AnHub`;
      const params = new URLSearchParams(window.location.search);
      const wanted = data.releases.find(
        (r) => r.source === params.get('source') && r.sourceId === params.get('sourceId'),
      );
      setRelease(wanted ?? data.releases[0] ?? null);
      const ep = Number(params.get('ep'));
      if (Number.isSafeInteger(ep) && ep > 0) setEpisodeNumber(ep);
    } catch (e) {
      setError(e);
    }
  };

  useEffect(() => {
    if (hasSession) void loadTitle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shikimoriId, hasSession]);

  useEffect(() => {
    if (!release) return;
    let cancelled = false;
    setEpisodes(null);
    setEpisodesError(null);
    fetchEpisodes(shikimoriId, release.source, release.sourceId)
      .then((data) => {
        if (cancelled) return;
        const sorted = [...data.episodes].sort((a, b) => a.number - b.number);
        setEpisodes(sorted);
        setEpisodeNumber((prev) => (
          prev !== null && sorted.some((e) => e.number === prev) ? prev : null
        ));
      })
      .catch((e) => { if (!cancelled) setEpisodesError(e); });
    return () => { cancelled = true; };
  }, [shikimoriId, release]);

  // Плеер — тяжёлый чанк Video.js: грузим только когда выбрана серия.
  useEffect(() => {
    if (episodeNumber === null || Player) return;
    let cancelled = false;
    import('../ui/player/Player')
      .then((mod) => { if (!cancelled) setPlayer(() => mod.Player); })
      .catch(() => { if (!cancelled) setPlayerError(true); });
    return () => { cancelled = true; };
  }, [episodeNumber, Player]);

  if (!hasSession || isUnauthorized(error)) {
    return (
      <main className="container page">
        <h1 className="page-title">Аниме</h1>
        <LoginRequired returnTo={`/anime/${shikimoriId}`} what="Страница тайтла" />
      </main>
    );
  }

  if (error && !title) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <main className="container page">
        {notFound ? (
          <div className="empty-state tall" role="status">
            <strong>Такого тайтла в каталоге AnHub нет.</strong>
            <span>Он мог ещё не сматчиться с источниками или адрес неверный.</span>
            <a className="btn btn-primary" href="/">В каталог</a>
          </div>
        ) : (
          <ErrorState error={error} onRetry={() => void loadTitle()} />
        )}
      </main>
    );
  }

  if (!title) {
    return (
      <main className="container page">
        <p className="muted" role="status">Загружаем тайтл…</p>
        <div className="title-head" aria-hidden="true">
          <div className="poster title-poster skeleton-poster" />
          <div className="title-main">
            <div className="skeleton-line" />
            <div className="skeleton-line short" />
          </div>
        </div>
      </main>
    );
  }

  const name = titleName(title.titles);
  const alt = titleAltName(title.titles);
  const meta = [
    title.year ? String(title.year) : null,
    typeLabel(title.type),
    statusLabel(title.status),
    title.episodes
      ? `Серий: ${title.episodesAired ?? '—'} из ${title.episodes}`
      : title.episodesAired ? `Вышло серий: ${title.episodesAired}` : null,
  ].filter(Boolean);
  const episode = episodes?.find((e) => e.number === episodeNumber) ?? null;
  const nextEpisode = episode && episodes
    ? episodes.find((e) => e.number > episode.number) ?? null
    : null;

  const chooseEpisode = (number: number, play = true) => {
    setAutoPlay(play);
    setEpisodeNumber(number);
    const params = new URLSearchParams(window.location.search);
    if (release) {
      params.set('source', release.source);
      params.set('sourceId', release.sourceId);
    }
    params.set('ep', String(number));
    window.history.replaceState(null, '', `/anime/${shikimoriId}?${params.toString()}`);
  };

  const continueWatching = () => {
    if (!continuePosition) return;
    const target = title.releases.find(
      (r) => r.source === continuePosition.source && r.sourceId === continuePosition.sourceId,
    );
    if (target && release && releaseKey(target) !== releaseKey(release)) {
      setRelease(target);
    }
    setAutoPlay(true);
    setEpisodeNumber(continuePosition.episode);
  };

  return (
    <main className="container page">
      <p className="small"><a href="/">← Каталог</a></p>
      <div className="title-head">
        <span className="poster title-poster">
          <Poster url={title.posterUrl} name={name} />
          {title.rating !== null ? (
            <span className="rating-badge">★ {title.rating.toFixed(2)}</span>
          ) : null}
        </span>
        <div className="title-main">
          <h1 className="page-title">{name}</h1>
          {alt ? <p className="muted">{alt}</p> : null}
          {meta.length ? <p className="title-meta">{meta.join(' · ')}</p> : null}
          {title.nextEpisodeAt ? (
            <p className="muted small">
              Следующая серия:{' '}
              {new Intl.DateTimeFormat('ru-RU', {
                day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
              }).format(new Date(title.nextEpisodeAt))}
            </p>
          ) : null}
          {title.genres.length ? (
            <p className="badge-row">
              {title.genres.map((genre) => (
                <a key={genre} className="badge badge-link" href={`/?genre=${encodeURIComponent(genre)}`}>
                  {genre}
                </a>
              ))}
            </p>
          ) : null}
          {title.description ? (
            <p className="title-description">{stripHtml(title.description)}</p>
          ) : null}
          <p className="small">
            <a href={`https://shikimori.one/animes/${shikimoriId}`} target="_blank" rel="noreferrer">
              Открыть на Shikimori ↗
            </a>
          </p>
          {continuePosition ? (
            <button type="button" className="btn btn-primary" data-testid="continue-button"
              onClick={continueWatching}>
              Продолжить: серия {continuePosition.episode} с {formatTime(continuePosition.time)}
            </button>
          ) : null}
        </div>
      </div>

      <section aria-labelledby="releases-title" className="title-section">
        <h2 id="releases-title" className="section-title">Источник и озвучка</h2>
        {title.releases.length === 0 ? (
          <div className="empty-state" role="status">
            <strong>Релизов пока нет.</strong>
            <span>Ни один источник ещё не подключён к этому тайтлу.</span>
          </div>
        ) : (
          <div className="chip-row" role="group" aria-label="Выбор релиза">
            {title.releases.map((item) => {
              const active = release !== null && releaseKey(item) === releaseKey(release);
              return (
                <button
                  key={releaseKey(item)}
                  type="button"
                  className={active ? 'chip active' : 'chip'}
                  aria-pressed={active}
                  data-testid="release-chip"
                  onClick={() => { setRelease(item); setEpisodeNumber(null); setAutoPlay(false); }}
                >
                  {sourceLabel(item.source)}
                  {item.dubLabel && item.dubLabel !== sourceLabel(item.source) ? ` · ${item.dubLabel}` : ''}
                  {item.episodesTotal ? ` · ${item.episodesTotal} сер.` : ''}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {release ? (
        <section aria-labelledby="episodes-title" className="title-section">
          <h2 id="episodes-title" className="section-title">Серии</h2>
          {episodesError ? (
            <ErrorState
              error={episodesError}
              onRetry={() => {
                const current = release;
                setRelease(null);
                window.setTimeout(() => setRelease(current), 0);
              }}
            />
          ) : episodes === null ? (
            <p className="muted" role="status">Загружаем серии из {sourceLabel(release.source)}…</p>
          ) : episodes.length === 0 ? (
            <div className="empty-state" role="status">
              <strong>Серий в этом релизе пока нет.</strong>
              <span>Попробуйте другой источник или озвучку выше.</span>
            </div>
          ) : (
            <div className="episode-grid" role="group" aria-label="Выбор серии">
              {episodes.map((item) => (
                <button
                  key={item.number}
                  type="button"
                  className={item.number === episodeNumber ? 'episode-btn active' : 'episode-btn'}
                  aria-pressed={item.number === episodeNumber}
                  aria-label={`Серия ${item.number}${item.title ? `: ${item.title}` : ''}`}
                  title={item.title ?? undefined}
                  data-testid="episode-button"
                  onClick={() => chooseEpisode(item.number)}
                >
                  {item.number}
                </button>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {episode && release ? (
        <section aria-labelledby="player-title" className="title-section">
          <h2 id="player-title" className="section-title">
            Серия {episode.number}
            {episode.title ? <span className="muted"> · {episode.title}</span> : null}
          </h2>
          {playerError ? (
            <div className="empty-state" role="alert">
              <strong>Плеер не загрузился.</strong>
              <span>Обновите страницу и попробуйте ещё раз.</span>
            </div>
          ) : Player ? (
            <Player
              episode={episode}
              autoPlay={autoPlay}
              dubHint={release.dubLabel}
              positionRef={{
                shikimoriId,
                source: release.source,
                sourceId: release.sourceId,
                title: name,
                posterUrl: title.posterUrl,
              }}
              onEnded={() => {
                if (nextEpisode) chooseEpisode(nextEpisode.number);
              }}
            />
          ) : (
            <p className="muted" role="status">Загружаем плеер…</p>
          )}
          <div className="episode-nav">
            <button type="button" className="btn btn-ghost"
              disabled={!episodes?.some((e) => e.number < episode.number)}
              onClick={() => {
                const prev = [...(episodes ?? [])].reverse().find((e) => e.number < episode.number);
                if (prev) chooseEpisode(prev.number);
              }}>
              ← Предыдущая серия
            </button>
            <button type="button" className="btn btn-ghost" disabled={!nextEpisode}
              onClick={() => { if (nextEpisode) chooseEpisode(nextEpisode.number); }}>
              Следующая серия →
            </button>
          </div>
        </section>
      ) : null}
    </main>
  );
}
