// Страница тайтла /anime/<shikimori-id>: информация Shikimori и один
// встроенный плеер. Всё просмотровое (озвучка, серии, качество, скорость,
// Anime4K) — внутри плеера; выбора релиза/источника на странице нет,
// источник и провайдер в UI не показываются. Плеер — ленивый чанк.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';
import { ApiError, getSession } from '../app/api';
import {
  dedupeVoices, descriptionParagraphs, episodesLabel, fetchTitle, statusLabel, titleAltName,
  titleName, typeLabel, visibleRating, type CanonicalTitle, type Voice,
} from '../app/catalog';
import { ErrorState, LoginRequired, isUnauthorized } from '../ui/States';
import { Poster } from '../ui/TitleCard';
import { TitleDescriptionCard } from '../ui/TitleIntro';
import { ListControl } from '../ui/ListControl';
import {
  LIST_PROGRESS_EVENT, LIST_STATUS_LABELS, fetchMyListEntry, type ListEntry,
} from '../app/list-entry';
import { WATCH_POSITION_EVENT, formatTime, readWatchPosition } from '../app/positions';
import {
  currentConnection, shouldPreloadPlayerChunk,
} from '../ui/player/buffering';

interface CommunityProps { shikimoriId: number }
type TitleTab = 'description' | 'characters' | 'reviews' | 'comments';
interface CharactersProps { shikimoriId: number }

interface PlayerProps {
  shikimoriId: number;
  title: string;
  posterUrl: string | null;
  voices: Voice[];
  episodesTotal?: number | null;
  screenshots?: string[];
}

export function TitlePage({ shikimoriId }: { shikimoriId: number }) {
  const [title, setTitle] = useState<CanonicalTitle | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [Player, setPlayer] = useState<ComponentType<PlayerProps> | null>(null);
  const [playerError, setPlayerError] = useState(false);
  const [playerAttempt, setPlayerAttempt] = useState(0);
  const [Reviews, setReviews] = useState<ComponentType<CommunityProps> | null>(null);
  const [Comments, setComments] = useState<ComponentType<CommunityProps> | null>(null);
  const [tab, setTab] = useState<TitleTab>(() => (
    location.hash === '#reviews' ? 'reviews'
      : location.hash === '#comments' ? 'comments'
        : location.hash === '#characters' ? 'characters' : 'description'
  ));
  const [counts, setCounts] = useState<{ reviews: number; comments: number } | null>(null);
  const [listEntry, setListEntry] = useState<ListEntry | null>(null);
  const [, setPositionTick] = useState(0);
  const [communityError, setCommunityError] = useState(false);
  const [Characters, setCharacters] = useState<ComponentType<CharactersProps> | null>(null);
  const [charactersError, setCharactersError] = useState(false);
  const hasSession = Boolean(getSession());
  const titleRequest = useRef(0);

  const loadTitle = async () => {
    const request = ++titleRequest.current;
    setError(null);
    try {
      const data = await fetchTitle(shikimoriId);
      if (request !== titleRequest.current) return;
      if (data.shikimoriId !== shikimoriId) throw new Error('title id mismatch');
      setTitle(data);
      document.title = `${titleName(data.titles)} — AnHub`;
    } catch (e) {
      if (request === titleRequest.current) setError(e);
    }
  };

  useEffect(() => {
    if (hasSession) void loadTitle();
    return () => { titleRequest.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shikimoriId, hasSession]);

  // Плеер — тяжёлый чанк Video.js (~286 КБ gzip). На обычном канале
  // качаем его параллельно с запросом тайтла: раньше импорт стартовал
  // только после ответа gateway, и старт видео ждал оба RTT подряд.
  // На слабом канале чанк не спорит за сеть с тайтлом и грузится после,
  // когда известно, что у тайтла есть озвучки.
  const voices = dedupeVoices(title?.voices);
  const hasVoices = voices.length > 0;
  useEffect(() => {
    if (!hasSession || Player) return;
    if (!hasVoices && !shouldPreloadPlayerChunk(currentConnection())) return;
    let cancelled = false;
    import('../ui/player/Player')
      .then((mod) => { if (!cancelled) setPlayer(() => mod.Player); })
      .catch(() => { if (!cancelled && hasVoices) setPlayerError(true); });
    return () => { cancelled = true; };
  }, [hasSession, hasVoices, Player, playerAttempt]);

  // Повтор после ошибки чанка: импорт запускается заново, страница и
  // позиция чтения не теряются; снова ошибка — кнопка остаётся на месте.
  const retryPlayerChunk = () => {
    setPlayerError(false);
    setPlayerAttempt((value) => value + 1);
  };

  // Отзывы, комментарии и быстрые переходы со счётчиками — отдельный
  // ленивый чанк: главный бандл не растёт, плеер и каталог от соцслоя не
  // зависят. До загрузки чанка быстрые переходы — скелетон плиток той же
  // геометрии, при ошибке чанка — ссылки без счётчиков.
  useEffect(() => {
    if (!title || Reviews) return;
    let cancelled = false;
    import('../ui/TitleCommunity')
      .then((mod) => {
        if (cancelled) return;
        setReviews(() => mod.TitleReviews);
        setComments(() => mod.TitleComments);
      })
      .catch(() => { if (!cancelled) setCommunityError(true); });
    return () => { cancelled = true; };
  }, [title, Reviews]);

  // Счётчики вкладок отзывов и комментариев: лёгкая сводка сообщества,
  // ошибка счётчиков вкладки не блокирует.
  useEffect(() => {
    if (!title) return;
    let cancelled = false;
    import('../app/community-summary')
      .then((mod) => mod.fetchCommunitySummary(shikimoriId))
      .then((summary) => {
        if (!cancelled && summary.titleId === shikimoriId) {
          setCounts({ reviews: summary.reviews.total, comments: summary.comments.total });
        }
      })
      .catch(() => { /* вкладки без счётчиков */ });
    return () => { cancelled = true; };
  }, [title, shikimoriId]);

  // Запись списка для кнопок шапки (статус и оценка как в концепте);
  // прогресс плеера обновляет её событием без перезагрузки.
  useEffect(() => {
    if (!hasSession) return;
    let cancelled = false;
    fetchMyListEntry(shikimoriId)
      .then((entry) => { if (!cancelled) setListEntry(entry); })
      .catch(() => { /* шапка покажет нейтральные кнопки */ });
    const onProgress = (event: Event) => {
      const detail = (event as CustomEvent<ListEntry>).detail;
      if (detail?.shikimoriId === shikimoriId) setListEntry(detail);
    };
    const onPosition = (event: Event) => {
      const detail = (event as CustomEvent<{ shikimoriId: number }>).detail;
      if (detail?.shikimoriId === shikimoriId) setPositionTick((v) => v + 1);
    };
    window.addEventListener(LIST_PROGRESS_EVENT, onProgress);
    window.addEventListener(WATCH_POSITION_EVENT, onPosition);
    return () => {
      cancelled = true;
      window.removeEventListener(LIST_PROGRESS_EVENT, onProgress);
      window.removeEventListener(WATCH_POSITION_EVENT, onPosition);
    };
  }, [hasSession, shikimoriId]);

  // Персонажи — отдельный ленивый чанк, запрос внутри стартует у вьюпорта:
  // страница и плеер от блока не зависят, ошибка блока страницу не роняет.
  useEffect(() => {
    if (!title || Characters) return;
    let cancelled = false;
    import('../ui/TitleCharacters')
      .then((mod) => { if (!cancelled) setCharacters(() => mod.TitleCharacters); })
      .catch(() => { if (!cancelled) setCharactersError(true); });
    return () => { cancelled = true; };
  }, [title, Characters]);

  // Прямые ссылки на разделы тайтла (#reviews/#comments — ленивый чанк
  // сообщества, #player/#my-list — кнопки шапки): разделы появляются
  // после ответа gateway, браузерный якорь при загрузке цель не находит.
  // Доводим прокрутку сами и повторяем несколько раз: блоки выше
  // догружаются и сдвигают раздел. Вмешательство пользователя отменяет
  // повторы. Клик по кнопке шапки сюда не попадает — тайтл к тому
  // моменту загружен и эффект не перезапускается.
  const followedHash = useRef<string | null>(null);
  useEffect(() => {
    const hash = location.hash;
    const key = hash + shikimoriId;
    // Один якорь доводим один раз: эффект перезапускается и по тайтлу, и
    // по чанку сообщества, второй проход дёргал бы уже ушедшего читателя.
    const ready = ['#reviews', '#comments'].includes(hash)
      ? Reviews
      : ['#player', '#my-list'].includes(hash) && title;
    if (!ready || followedHash.current === key) return;
    followedHash.current = key;
    const scroll = () => {
      if (location.hash === hash) {
        document.getElementById(hash.slice(1))?.scrollIntoView();
      }
    };
    scroll();
    const timers = [300, 800, 1500].map((ms) => setTimeout(scroll, ms));
    const cancel = () => timers.forEach(clearTimeout);
    const events = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;
    events.forEach((event) => addEventListener(event, cancel, { passive: true }));
    return () => {
      cancel();
      events.forEach((event) => removeEventListener(event, cancel));
    };
  }, [title, Reviews, shikimoriId]);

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
        <h1 className="page-title">Аниме</h1>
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
    // Скелетон повторяет геометрию готовой страницы (шапка, плеер,
    // описание с быстрыми переходами, список), чтобы ответ gateway не
    // сдвигал уже видимый контент и подвал: высоты резерва — в styles.css.
    return (
      <main className="container page title-page" aria-busy="true">
        <p className="small"><a className="back-link" href="/">← Каталог</a></p>
        <h1 className="sr-only">Аниме</h1>
        <p className="sr-only" role="status">Загружаем тайтл…</p>
        <div className="title-head" aria-hidden="true">
          <div className="poster title-poster skeleton-poster" />
          <div className="title-main title-skeleton-main">
            <div className="skeleton-line title-skeleton-name" />
            <div className="skeleton-line short" />
            <div className="skeleton-line title-skeleton-meta" />
          </div>
          <div className="title-skeleton-badges">
            <span /><span /><span /><span />
          </div>
          <div className="title-skeleton-actions">
            <span /><span />
          </div>
        </div>
        <section aria-labelledby="player-title" className="title-section title-player-section">
          <h2 id="player-title" className="section-title title-player-heading">Смотреть онлайн</h2>
          <div className="player-block" aria-hidden="true">
            <div className="player-frame title-skeleton-player" />
          </div>
        </section>
        <div className="title-intro" aria-hidden="true">
          <div className="title-description-card title-skeleton-description">
            <div className="skeleton-line title-skeleton-heading" />
            <div className="skeleton-line" />
            <div className="skeleton-line" />
            <div className="skeleton-line" />
            <div className="skeleton-line" />
            <div className="skeleton-line short" />
          </div>
          <div className="title-quick-wrap">
            <div className="title-quick">
              <div className="title-quick-link title-skeleton-quick" />
              <div className="title-quick-link title-skeleton-quick" />
            </div>
          </div>
        </div>
        <div className="card list-control title-skeleton-list" aria-hidden="true">
          <div className="skeleton-line title-skeleton-heading" />
          <div className="skeleton-line title-skeleton-list-row" />
        </div>
      </main>
    );
  }

  const name = titleName(title.titles);
  const rating = visibleRating(title.rating);
  const alt = titleAltName(title.titles);
  const episodesTotal = title.episodes && title.episodes > 0 ? title.episodes : null;
  const meta = [
    title.year ? String(title.year) : null,
    typeLabel(title.type),
    statusLabel(title.status),
    episodesTotal ? `${episodesTotal} серий` : episodesLabel(title, voices),
  ].filter(Boolean);
  const description = descriptionParagraphs(title.description);
  const position = readWatchPosition(shikimoriId);
  const continueLabel = position && position.seconds >= 5
    ? `Продолжить серию ${position.episode} · ${formatTime(position.seconds)}`
    : position
      ? `Продолжить серию ${position.episode}`
      : 'Смотреть серию 1';
  const statusLabelText = listEntry
    ? `✓ ${LIST_STATUS_LABELS[listEntry.status]}${episodesTotal ? ` · ${listEntry.episodes}/${episodesTotal}` : ''}`
    : 'Мой список';
  const tabs: { id: TitleTab; label: string }[] = [
    { id: 'description', label: 'Описание' },
    { id: 'characters', label: 'Персонажи' },
    { id: 'reviews', label: `Отзывы (${counts?.reviews ?? '—'})` },
    { id: 'comments', label: `Комментарии (${counts?.comments ?? '—'})` },
  ];
  const openTab = (next: TitleTab) => {
    setTab(next);
    const hash = next === 'description' ? '' : `#${next}`;
    history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
  };

  return (
    <main className="container page title-page">
      {/* Шапка по концепту владельца: обложка слева, название и мета,
          жанры строкой, кнопки продолжить/статус/оценка из реальных
          позиции просмотра и записи списка. */}
      <div className="title-head">
        <span className="poster title-poster">
          <Poster url={title.posterUrl} name={name} priority />
        </span>
        <div className="title-main">
          <h1 className="page-title title-name">{name}</h1>
          {alt ? <p className="title-alt">{alt}</p> : null}
          <p className="title-meta">
            {rating !== null ? <span className="title-rating">★ {rating.toFixed(2)}</span> : null}
            {meta.length ? <span>{rating !== null ? ' · ' : ''}{meta.join(' · ')}</span> : null}
          </p>
          {title.nextEpisodeAt ? (
            <p className="title-next-episode">
              Следующая серия:{' '}
              {new Intl.DateTimeFormat('ru-RU', {
                day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
              }).format(new Date(title.nextEpisodeAt))}
            </p>
          ) : null}
          {title.genres.length ? (
            <p className="title-genres">
              {title.genres.map((genre, i) => (
                <span key={genre}>
                  {i > 0 ? <span className="title-genre-sep" aria-hidden="true"> · </span> : null}
                  <a className="title-genre-link" href={`/?genre=${encodeURIComponent(genre)}`}>
                    {genre}
                  </a>
                </span>
              ))}
            </p>
          ) : null}
          <div className="title-actions">
            <a className="btn btn-primary title-watch-cta" href="#player">
              <span aria-hidden="true">▶</span>
              {hasVoices ? continueLabel : 'Озвучек пока нет'}
            </a>
            <a className="btn btn-ghost title-list-cta" href="#my-list"
              onClick={() => setTab('description')}>
              {statusLabelText}
            </a>
            <a className="btn btn-ghost title-score-cta" href="#my-list"
              onClick={() => setTab('description')}>
              {listEntry?.score ? `★ ${listEntry.score}/10` : '☆ Оценить'}
            </a>
            {!description.length ? (
              <a
                className="back-link title-source-link"
                href={`https://shikimori.one/animes/${shikimoriId}`}
                target="_blank"
                rel="noreferrer"
              >
                Открыть на Shikimori ↗
              </a>
            ) : null}
          </div>
        </div>
      </div>

      <section
        id="player"
        tabIndex={-1}
        aria-labelledby="player-title"
        className="title-section title-player-section"
      >
        <h2 id="player-title" className="section-title title-player-heading">Смотреть онлайн</h2>
        {!hasVoices ? (
          <div className="empty-state" role="status" data-testid="no-voices">
            <strong>Озвучек пока нет.</strong>
            <span>Для этого тайтла ещё не подключена ни одна озвучка.</span>
          </div>
        ) : playerError ? (
          <div className="empty-state" role="alert">
            <strong>Плеер не загрузился.</strong>
            <span>Проверьте соединение и попробуйте ещё раз.</span>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="player-chunk-retry"
              onClick={retryPlayerChunk}
            >
              Повторить
            </button>
          </div>
        ) : Player ? (
          <Player
            shikimoriId={shikimoriId}
            title={name}
            posterUrl={title.posterUrl}
            voices={voices}
            episodesTotal={title.status === 'released' ? title.episodes : null}
            screenshots={title.screenshots}
          />
        ) : (
          <div className="player-block" role="status">
            <div className="player-frame player-loading">
              <p className="muted">Загружаем плеер…</p>
            </div>
          </div>
        )}
      </section>

      <div className="title-tabs" role="tablist" aria-label="Разделы страницы тайтла">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`title-tab-${item.id}`}
            aria-selected={tab === item.id}
            aria-controls={`title-panel-${item.id}`}
            className={tab === item.id ? 'title-tab active' : 'title-tab'}
            onClick={() => openTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'description' ? (
        <div role="tabpanel" id="title-panel-description" aria-labelledby="title-tab-description"
          className="title-cards">
          {description.length ? (
            <TitleDescriptionCard
              key={shikimoriId}
              shikimoriId={shikimoriId}
              paragraphs={description}
            />
          ) : (
            <section className="title-description-card" aria-labelledby="title-description-title">
              <div className="title-description-head">
                <h2 id="title-description-title" className="title-description-heading">Об аниме</h2>
                <a className="title-description-source"
                  href={`https://shikimori.one/animes/${shikimoriId}`}
                  target="_blank" rel="noreferrer"
                  aria-label="Открыть на Shikimori (новая вкладка)">
                  Shikimori ↗
                </a>
              </div>
              <p className="muted">Описания пока нет.</p>
            </section>
          )}
          <ListControl shikimoriId={shikimoriId} episodesTotal={title.episodes} />
        </div>
      ) : null}

      {tab === 'characters' ? (
        <div role="tabpanel" id="title-panel-characters" aria-labelledby="title-tab-characters">
          {Characters ? (
            <Characters key={shikimoriId} shikimoriId={shikimoriId} />
          ) : charactersError ? (
            <section aria-labelledby="characters-title" className="title-section">
              <h2 id="characters-title" className="section-title">Персонажи</h2>
              <p className="muted character-quiet">Персонажи не загрузились. Обновите страницу и попробуйте ещё раз.</p>
            </section>
          ) : (
            <section aria-labelledby="characters-title" className="title-section" aria-busy="true">
              <h2 id="characters-title" className="section-title">Персонажи</h2>
              <p className="sr-only" role="status">Загружаем персонажей…</p>
              <div className="character-grid" aria-hidden="true">
                {Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className="character-card character-skeleton">
                    <span className="poster character-poster skeleton-poster" />
                    <span className="skeleton-line" />
                    <span className="skeleton-line short" />
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : null}

      {tab === 'reviews' ? (
        <div role="tabpanel" id="title-panel-reviews" aria-labelledby="title-tab-reviews">
          {Reviews ? (
            <Reviews key={`reviews-${shikimoriId}`} shikimoriId={shikimoriId} />
          ) : communityError ? (
            <section id="reviews" aria-labelledby="reviews-title" className="title-section title-anchor">
              <h2 id="reviews-title" className="section-title">Отзывы участников</h2>
              <div className="empty-state" role="alert">
                <strong>Отзывы и комментарии не загрузились.</strong>
                <span>Обновите страницу и попробуйте ещё раз.</span>
              </div>
            </section>
          ) : (
            <section id="reviews" aria-labelledby="reviews-title" className="title-section title-anchor" aria-busy="true">
              <h2 id="reviews-title" className="section-title">Отзывы участников</h2>
              <p className="muted" role="status">Загружаем отзывы…</p>
            </section>
          )}
        </div>
      ) : null}

      {tab === 'comments' ? (
        <div role="tabpanel" id="title-panel-comments" aria-labelledby="title-tab-comments">
          {Comments ? (
            <Comments key={`comments-${shikimoriId}`} shikimoriId={shikimoriId} />
          ) : communityError ? (
            <section id="comments" aria-labelledby="comments-title" className="title-section title-anchor">
              <h2 id="comments-title" className="section-title">Комментарии</h2>
              <p className="muted">Комментарии не загрузились. Обновите страницу и попробуйте ещё раз.</p>
            </section>
          ) : (
            <section id="comments" aria-labelledby="comments-title" className="title-section title-anchor" aria-busy="true">
              <h2 id="comments-title" className="section-title">Комментарии</h2>
              <p className="muted" role="status">Загружаем комментарии…</p>
            </section>
          )}
        </div>
      ) : null}
    </main>
  );
}
