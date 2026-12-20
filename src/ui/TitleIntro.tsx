// Блок под шапкой страницы тайтла: карточка «Описание» и быстрые переходы
// к отзывам/комментариям со счётчиками. Описание — plain text абзацами от
// backend; длинное сворачивается line-clamp (6 строк desktop, 5 mobile),
// кнопка появляется только когда текст реально не помещается: переполнение
// измеряется по scrollHeight свёрнутого блока и пересчитывается при смене
// ширины/шрифта, а не оценивается по длине строки. Счётчики грузятся
// отдельным лёгким запросом и плеер не блокируют; пока грузятся или если
// запрос упал, вместо числа скелетон/прочерк — ложный «0» не показываем.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  applyCommunitySummaryUpdate, COMMUNITY_SUMMARY_EVENT, fetchCommunitySummary,
  parseCommunitySummaryUpdate, type CommunitySummaryUpdate,
  type TitleCommunitySummary,
} from '../app/community-summary';

export function TitleDescriptionCard({
  shikimoriId, paragraphs,
}: {
  shikimoriId: number;
  paragraphs: string[];
}) {
  const [expanded, setExpanded] = useState(false);
  const [canToggle, setCanToggle] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const textKey = paragraphs.join('\n\n');

  // Смена тайтла/текста: заново свёрнуто, кнопка — по новому измерению.
  useEffect(() => {
    setExpanded(false);
    setCanToggle(false);
  }, [shikimoriId, textKey]);

  useLayoutEffect(() => {
    if (expanded) return;
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => {
      // Свёрнутый блок: scrollHeight — полная высота текста, clientHeight —
      // видимая часть после line-clamp. Разница больше пикселя — есть хвост.
      setCanToggle(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(measure)
      : null;
    observer?.observe(el);
    window.addEventListener('resize', measure);
    // Inter может догрузиться после первого измерения и поменять число строк.
    let fontsCancelled = false;
    document.fonts?.ready.then(() => { if (!fontsCancelled) measure(); }).catch(() => {});
    return () => {
      fontsCancelled = true;
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [expanded, shikimoriId, textKey]);

  if (!paragraphs.length) return null;

  const toggle = () => {
    const collapsing = expanded;
    setExpanded(!expanded);
    if (collapsing) {
      // После сворачивания на широкой ширине текст может помещаться целиком
      // и кнопка исчезнет из DOM — фокус не должен улететь в body.
      window.setTimeout(() => {
        if (!buttonRef.current) headingRef.current?.focus();
      }, 0);
    }
  };

  return (
    <section className="title-description-card" aria-labelledby="title-description-title">
      <div className="title-description-head">
        <h2 id="title-description-title" className="title-description-heading" ref={headingRef} tabIndex={-1}>
          Описание
        </h2>
        <a
          className="title-description-source"
          href={`https://shikimori.one/animes/${shikimoriId}`}
          target="_blank"
          rel="noreferrer"
          aria-label="Открыть на Shikimori (новая вкладка)"
        >
          Shikimori ↗
        </a>
      </div>
      <div
        id="title-description-body"
        data-testid="title-description"
        ref={bodyRef}
        className={`title-description-body${expanded ? '' : ' is-clamped'}`}
      >
        {paragraphs.map((paragraph, i) => (
          <p key={i} className="title-description">{paragraph}</p>
        ))}
      </div>
      {canToggle || expanded ? (
        <button
          type="button"
          ref={buttonRef}
          className="title-description-toggle"
          aria-expanded={expanded}
          aria-controls="title-description-body"
          onClick={toggle}
        >
          {expanded ? 'Свернуть описание' : 'Читать полностью'}
        </button>
      ) : null}
    </section>
  );
}

type SummaryState =
  | { status: 'loading' }
  | { status: 'ready'; summary: TitleCommunitySummary }
  | { status: 'error' };

const countFormat = new Intl.NumberFormat('ru-RU');

function QuickLink({
  href, label, hint, count, state,
}: {
  href: string;
  label: string;
  hint: string;
  count: number | null;
  state: SummaryState['status'];
}) {
  const ariaLabel = state === 'ready' && count !== null
    ? `${label}, всего: ${countFormat.format(count)}`
    : state === 'loading'
      ? `${label}, счётчик загружается`
      : `${label}, счётчик недоступен`;
  return (
    <a className="title-quick-link" href={href} aria-label={ariaLabel}>
      <span className="title-quick-text">
        <span className="title-quick-label">{label}</span>
        <span className="title-quick-hint">{hint}</span>
      </span>
      {state === 'loading' ? (
        <span className="title-quick-count is-skeleton" aria-hidden="true" />
      ) : (
        <span className="title-quick-count" aria-hidden="true">
          {state === 'ready' && count !== null ? countFormat.format(count) : '—'}
        </span>
      )}
    </a>
  );
}

export function TitleQuickLinks({ shikimoriId }: { shikimoriId: number }) {
  const [state, setState] = useState<SummaryState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // Сводка, опубликованная секциями отзывов/комментариев после создания
  // или удаления: применяется сразу и не затирается ответом запроса,
  // стартовавшего раньше этого обновления. Части (отзывы/комментарии)
  // копятся раздельно: обновление одного счётчика не теряет другой.
  const latestUpdate = useRef<{ update: CommunitySummaryUpdate; at: number } | null>(null);

  useEffect(() => {
    const onUpdate = (event: Event) => {
      const update = parseCommunitySummaryUpdate(
        (event as CustomEvent<unknown>).detail,
      );
      if (!update || update.titleId !== shikimoriId) return;
      const prevLatest = latestUpdate.current;
      latestUpdate.current = {
        update: { ...prevLatest?.update, ...update },
        at: Date.now(),
      };
      setState((prev) => (prev.status === 'ready'
        ? { status: 'ready', summary: applyCommunitySummaryUpdate(prev.summary, update) }
        : prev));
    };
    window.addEventListener(COMMUNITY_SUMMARY_EVENT, onUpdate);
    return () => window.removeEventListener(COMMUNITY_SUMMARY_EVENT, onUpdate);
  }, [shikimoriId]);

  useEffect(() => {
    let cancelled = false;
    const startedAt = Date.now();
    setState((prev) => (attempt > 0 && prev.status === 'ready' ? prev : { status: 'loading' }));
    fetchCommunitySummary(shikimoriId)
      .then((summary) => {
        // Ответ прежнего тайтла после смены страницы не применяем.
        if (cancelled || summary.titleId !== shikimoriId) return;
        const latest = latestUpdate.current;
        setState({
          status: 'ready',
          summary: latest && latest.at >= startedAt
            ? applyCommunitySummaryUpdate(summary, latest.update)
            : summary,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setState((prev) => (prev.status === 'ready' ? prev : { status: 'error' }));
        }
      });
    return () => { cancelled = true; };
  }, [shikimoriId, attempt]);

  const summary = state.status === 'ready' && state.summary.titleId === shikimoriId
    ? state.summary
    : null;
  const status = summary ? 'ready' : state.status === 'ready' ? 'loading' : state.status;

  return (
    <div className="title-quick-wrap">
      <nav className="title-quick" aria-label="Быстрые переходы по странице">
        <QuickLink
          href="#reviews"
          label="Отзывы"
          hint={summary && summary.reviews.total === 0 ? 'пока без отзывов' : 'оценки участников'}
          count={summary ? summary.reviews.total : null}
          state={status}
        />
        <QuickLink
          href="#comments"
          label="Комментарии"
          hint={summary && summary.comments.total === 0 ? 'пока без комментариев' : 'обсуждение тайтла'}
          count={summary ? summary.comments.total : null}
          state={status}
        />
      </nav>
      {status === 'error' ? (
        <p className="title-quick-error" role="status">
          <span>Счётчики не загрузились.</span>
          <button
            type="button"
            className="title-quick-retry"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Повторить
          </button>
        </p>
      ) : null}
      {status === 'loading' ? (
        <span className="sr-only" role="status">Загружаем счётчики отзывов и комментариев…</span>
      ) : null}
    </div>
  );
}
