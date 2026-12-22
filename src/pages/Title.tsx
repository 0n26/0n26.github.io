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
  currentConnection, shouldPreloadPlayerChunk,
} from '../ui/player/buffering';

interface CommunityProps { shikimoriId: number }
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
  const [Community, setCommunity] = useState<ComponentType<CommunityProps> | null>(null);
  const [QuickLinks, setQuickLinks] = useState<ComponentType<CommunityProps> | null>(null);
  const [communityError, setCommunityError] = useState(false);
  const [Characters, setCharacters] = useState<ComponentType<CharactersProps> | null>(null);
  const [charactersError, setCharactersError] = useState(false);
  const hasSession = Boolean(getSession());

  const loadTitle = async () => {
    setError(null);
    try {
      const data = await fetchTitle(shikimoriId);
      setTitle(data);
      document.title = `${titleName(data.titles)} — AnHub`;
    } catch (e) {
      setError(e);
    }
  };

  useEffect(() => {
    if (hasSession) void loadTitle();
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
    if (!title || Community) return;
    let cancelled = false;
    import('../ui/TitleCommunity')
      .then((mod) => {
        if (cancelled) return;
        setCommunity(() => mod.TitleCommunity);
        setQuickLinks(() => mod.TitleQuickLinks);
      })
      .catch(() => { if (!cancelled) setCommunityError(true); });
    return () => { cancelled = true; };
  }, [title, Community]);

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
      ? Community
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
  }, [title, Community, shikimoriId]);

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
          <h2 id="player-title" className="section-title">Смотреть</h2>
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
  const meta = [
    title.year ? String(title.year) : null,
    typeLabel(title.type),
    statusLabel(title.status),
    episodesLabel(title, voices),
  ].filter(Boolean);
  // Описание — plain text от backend; пустое блок не рендерит вовсе.
  const description = descriptionParagraphs(title.description);

  return (
    <main className="container page title-page">
      <p className="small"><a className="back-link" href="/">← Каталог</a></p>
      {/* Шапка ведёт к просмотру: крупный постер рядом с названием и
          компактной метой, жанры и действия отдельной строкой, плеер
          сразу следом в DOM. Описание и список ниже плеера, персонажи
          и обсуждение сохраняют прежний порядок и якоря. */}
      <div className="title-head">
        <span className="poster title-poster">
          {/* Постер — главный визуал первого экрана: eager с высоким
              приоритетом, а не lazy как карточки каталога. */}
          <Poster url={title.posterUrl} name={name} priority />
          {rating !== null ? (
            <span className="rating-badge">★ {rating.toFixed(2)}</span>
          ) : null}
        </span>
        <div className="title-main">
          <h1 className="page-title title-name">{name}</h1>
          {alt ? <p className="title-alt">{alt}</p> : null}
          {meta.length ? <p className="title-meta">{meta.join(' · ')}</p> : null}
          {title.nextEpisodeAt ? (
            <p className="title-next-episode">
              Следующая серия:{' '}
              {new Intl.DateTimeFormat('ru-RU', {
                day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
              }).format(new Date(title.nextEpisodeAt))}
            </p>
          ) : null}
        </div>
        {title.genres.length ? (
          <p className="badge-row title-genres">
            {title.genres.map((genre) => (
              <a key={genre} className="badge badge-link" href={`/?genre=${encodeURIComponent(genre)}`}>
                {genre}
              </a>
            ))}
          </p>
        ) : null}
        <div className="title-actions">
          <a className="btn btn-primary title-watch-cta" href="#player">
            <span aria-hidden="true">▶</span>
            {hasVoices ? 'Смотреть' : 'Озвучек пока нет'}
          </a>
          <a className="btn btn-ghost title-list-cta" href="#my-list">
            Мой список
          </a>
          {/* Ссылка на Shikimori живёт в заголовке описания; без
              описания блока нет, и ссылка остаётся в шапке. */}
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

      <section
        id="player"
        tabIndex={-1}
        aria-labelledby="player-title"
        className="title-section title-player-section"
      >
        <h2 id="player-title" className="section-title">Смотреть</h2>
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

      <div className={`title-intro${description.length ? '' : ' title-intro-no-description'}`}>
        {description.length ? (
          <TitleDescriptionCard
            key={shikimoriId}
            shikimoriId={shikimoriId}
            paragraphs={description}
          />
        ) : null}
        {QuickLinks ? (
          <QuickLinks key={`quick-${shikimoriId}`} shikimoriId={shikimoriId} />
        ) : communityError ? (
          <div className="title-quick-wrap">
            <nav className="title-quick" aria-label="Быстрые переходы по странице">
              <a className="title-quick-link" href="#reviews">
                <span className="title-quick-text">
                  <span className="title-quick-label">Отзывы</span>
                  <span className="title-quick-hint">оценки участников</span>
                </span>
                <span className="title-quick-count" aria-hidden="true">—</span>
              </a>
              <a className="title-quick-link" href="#comments">
                <span className="title-quick-text">
                  <span className="title-quick-label">Комментарии</span>
                  <span className="title-quick-hint">обсуждение тайтла</span>
                </span>
                <span className="title-quick-count" aria-hidden="true">—</span>
              </a>
            </nav>
          </div>
        ) : (
          <div className="title-quick-wrap" aria-hidden="true">
            <div className="title-quick">
              <div className="title-quick-link title-skeleton-quick" />
              <div className="title-quick-link title-skeleton-quick" />
            </div>
          </div>
        )}
      </div>

      <ListControl shikimoriId={shikimoriId} episodesTotal={title.episodes} />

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

      {Community ? (
        <Community shikimoriId={shikimoriId} />
      ) : communityError ? (
        <>
          <section id="reviews" aria-labelledby="reviews-title" className="title-section title-anchor">
            <h2 id="reviews-title" className="section-title">Отзывы участников</h2>
            <div className="empty-state" role="alert">
              <strong>Отзывы и комментарии не загрузились.</strong>
              <span>Обновите страницу и попробуйте ещё раз.</span>
            </div>
          </section>
          <section id="comments" aria-labelledby="comments-title" className="title-section title-anchor">
            <h2 id="comments-title" className="section-title">Комментарии</h2>
            <p className="muted">Комментарии не загрузились. Обновите страницу и попробуйте ещё раз.</p>
          </section>
        </>
      ) : (
        <>
          <section id="reviews" aria-labelledby="reviews-title" className="title-section title-anchor" aria-busy="true">
            <h2 id="reviews-title" className="section-title">Отзывы участников</h2>
            <p className="muted" role="status">Загружаем отзывы и комментарии…</p>
          </section>
          <section id="comments" aria-labelledby="comments-title" className="title-section title-anchor" aria-busy="true">
            <h2 id="comments-title" className="section-title">Комментарии</h2>
            <p className="muted" role="status">Загружаем комментарии…</p>
          </section>
        </>
      )}
    </main>
  );
}
