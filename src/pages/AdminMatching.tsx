// Очередь матчинга: спорные релизы с кандидатами Shikimori, resolve/reject,
// ручной ввод Shikimori ID и серверная пагинация по статусу. Источники видны
// только здесь, в админке. Решённые записи (resolved/rejected) действий не
// принимают: backend отвечает 409 already_decided, UI их не предлагает.
// Поиск/источник/сортировка работают внутри загруженной страницы — backend
// даёт только status + limit/offset, и экран честно подписывает область.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { adminErrorMessage } from '../app/admin';
import { formatDateTime } from '../app/analytics';
import {
  MATCH_STATUS_LABELS, fetchMatchQueue, matchItemDecided,
  matchQueuePagination, parseShikimoriIdInput, rejectMatch, resolveMatch,
  titleName, typeLabel,
  type MatchQueueItem, type MatchQueueStatus,
} from '../app/catalog';
import {
  filterMatchPage, seasonGlueLabel, sourceLabel, type MatchPageSort,
} from '../app/catalog-admin';
import { publishAdminBadges } from '../app/admin-badges';
import { AppSelect } from '../ui/overlays/Select';
import { ErrorState } from '../ui/States';
import { AdminShell } from './AdminShell';
import { Poster } from '../ui/TitleCard';

const PAGE_SIZE = 20;

const statusItems = [
  { value: 'pending', label: 'Ожидают проверки' },
  { value: 'resolved', label: 'Связаны вручную' },
  { value: 'rejected', label: 'Отклонены' },
];

const sortItems = [
  { value: 'updated-desc', label: 'Сначала недавно изменённые' },
  { value: 'created-asc', label: 'Сначала давние в очереди' },
  { value: 'confidence-asc', label: 'Сначала низкая уверенность' },
  { value: 'name', label: 'По названию' },
];

const itemKey = (item: MatchQueueItem) => `${item.source}:${item.sourceId}`;

function MatchingContent() {
  const [status, setStatus] = useState<MatchQueueStatus>('pending');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<MatchQueueItem[] | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [manualId, setManualId] = useState<Record<string, string>>({});
  const [manualError, setManualError] = useState<Record<string, string>>({});
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [sort, setSort] = useState<MatchPageSort>('updated-desc');
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  const listTopRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef(0);
  const pagination = total === null ? null : matchQueuePagination(total, page, PAGE_SIZE);

  const load = async (nextStatus: MatchQueueStatus, nextPage: number) => {
    const request = ++requestRef.current;
    setError(null);
    setLoading(true);
    try {
      const data = await fetchMatchQueue(
        nextStatus, PAGE_SIZE, (nextPage - 1) * PAGE_SIZE);
      if (request !== requestRef.current) return;
      // Страница опустела (последнюю запись решили): откатываемся на
      // последнюю существующую, а не показываем пустоту.
      if (data.total !== null) {
        const clamped = matchQueuePagination(data.total, nextPage, PAGE_SIZE).page;
        if (clamped !== nextPage) {
          const last = await fetchMatchQueue(
            nextStatus, PAGE_SIZE, (clamped - 1) * PAGE_SIZE);
          if (request !== requestRef.current) return;
          setItems(last.items);
          setTotal(last.total);
          setPage(clamped);
          setLoadedAt(new Date().toISOString());
          return;
        }
      }
      setItems(data.items);
      setTotal(data.total);
      setPage(nextPage);
      setLoadedAt(new Date().toISOString());
      if (nextStatus === 'pending' && data.total !== null) {
        publishAdminBadges(data.total > 0
          ? { matching: { count: data.total, label: `ожидают проверки: ${data.total}` } }
          : {}, ['matching']);
      }
    } catch (e) {
      if (request === requestRef.current) setError(e);
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    void load(status, page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, page]);

  const changeStatus = (next: string) => {
    setManualId({});
    setManualError({});
    setNotice(null);
    setActionError(null);
    setQuery('');
    setSourceFilter('all');
    setItems(null);
    setTotal(null);
    setPage(1);
    setStatus(next as MatchQueueStatus);
  };

  const goPage = (next: number) => {
    if (loading || total === null) return;
    const clamped = matchQueuePagination(total, next, PAGE_SIZE).page;
    if (clamped === page) return;
    setNotice(null);
    setActionError(null);
    setPage(clamped);
    listTopRef.current?.scrollIntoView({ block: 'start' });
  };

  // После решения запись уходит из статуса: перечитываем страницу, чтобы
  // подтянулась следующая запись и total был честным на большой очереди.
  const act = async (
    item: MatchQueueItem,
    action: () => Promise<string>,
    onError?: (message: string) => void,
  ) => {
    if (matchItemDecided(item)) {
      const message = `Запись уже решена (${MATCH_STATUS_LABELS[item.status].toLowerCase()}): `
        + 'повторное решение недоступно.';
      if (onError) onError(message);
      else setActionError(message);
      return;
    }
    const key = itemKey(item);
    setBusyKey(key);
    setNotice(null);
    setActionError(null);
    try {
      const done = await action();
      setManualError((prev) => ({ ...prev, [key]: '' }));
      await load(status, page);
      setNotice(done);
    } catch (e) {
      const message = adminErrorMessage(e);
      if (onError) onError(message);
      else setActionError(message);
      // 409 already_decided: запись решил кто-то ещё — список устарел.
      if ((e as { status?: unknown } | null)?.status === 409) {
        await load(status, page);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const manualResolve = (item: MatchQueueItem, releaseName: string) => {
    const key = itemKey(item);
    const id = parseShikimoriIdInput(manualId[key] ?? '');
    if (id === null) {
      setManualError((prev) => ({
        ...prev,
        [key]: 'Введите Shikimori ID числом, например 52991, или вставьте ссылку на тайтл Shikimori.',
      }));
      return;
    }
    setManualError((prev) => ({ ...prev, [key]: '' }));
    void act(item, async () => {
      const result = await resolveMatch(item.source, item.sourceId, id);
      const title = result.title?.russian || result.title?.name;
      return `«${releaseName}» связан с Shikimori ${id}${title ? ` («${title}»)` : ''}.`;
    }, (message) => setManualError((prev) => ({ ...prev, [key]: message })));
  };

  const sourcesOnPage = useMemo(
    () => [...new Set((items ?? []).map((item) => item.source))].sort(),
    [items],
  );
  const visible = useMemo(
    () => filterMatchPage(items ?? [], query, sourceFilter, sort),
    [items, query, sourceFilter, sort],
  );
  const pageFiltersActive = query.trim() !== '' || sourceFilter !== 'all';

  const paginationNav = (place: string) => (
    pagination !== null && total !== null && total > PAGE_SIZE ? (
      <nav className="match-pagination" aria-label="Страницы очереди матчинга"
        data-testid={`match-pagination-${place}`}>
        <button type="button" className="btn btn-ghost" disabled={loading || page <= 1}
          data-testid={`match-page-prev-${place}`} onClick={() => goPage(page - 1)}>
          ← Назад
        </button>
        {pagination.pages.map((p, i) => p === '…' ? (
          <span key={`gap-${i}`} className="muted" aria-hidden="true">…</span>
        ) : (
          <button key={p} type="button" disabled={loading}
            className={`btn ${p === page ? 'btn-primary' : 'btn-ghost'}`}
            aria-current={p === page ? 'page' : undefined}
            aria-label={`Страница ${p}`}
            data-testid={`match-page-${p}-${place}`}
            onClick={() => goPage(p)}>
            {p}
          </button>
        ))}
        <button type="button" className="btn btn-ghost"
          disabled={loading || page >= pagination.totalPages}
          data-testid={`match-page-next-${place}`} onClick={() => goPage(page + 1)}>
          Вперёд →
        </button>
      </nav>
    ) : null
  );

  return (
    <>
      <div className="admin-statusbar" data-testid="match-statusbar">
        <p className="admin-status-text" role="status">
          <span className={`admin-status-dot admin-status-${error && items ? 'error' : loading && !items ? 'loading' : 'ok'}`}
            aria-hidden="true" />
          <span>
            {loadedAt ? <>Обновлено {formatDateTime(loadedAt)} · </> : null}
            {error && items
              ? `Не удалось обновить: ${adminErrorMessage(error)} Показаны прежние данные.`
              : status === 'pending'
                ? 'Свяжите релиз с кандидатом или укажите Shikimori ID вручную, либо отклоните релиз.'
                : 'Решённые записи только для просмотра: повторное решение недоступно.'}
          </span>
        </p>
        <button type="button" className="btn btn-ghost admin-refresh" data-testid="match-refresh"
          disabled={loading}
          onClick={() => void load(status, page)}>
          {loading ? 'Обновляем…' : 'Обновить'}
        </button>
      </div>

      <div className="toolbar admin-matching-toolbar" ref={listTopRef}>
        <AppSelect label="Статус" items={statusItems} value={status}
          onValueChange={changeStatus} testId="match-status-select" />
        <label className="field grow">
          <span className="field-label">Поиск на странице</span>
          <input className="input" type="search" value={query}
            placeholder="Название, источник, ID или кандидат"
            data-testid="match-search"
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
        </label>
        <AppSelect
          label="Источник на странице"
          items={[
            { value: 'all', label: 'Все источники' },
            ...sourcesOnPage.map((source) => ({ value: source, label: sourceLabel(source) })),
          ]}
          value={sourceFilter}
          onValueChange={setSourceFilter}
          testId="match-source-filter"
        />
        <AppSelect label="Сортировка страницы" items={sortItems} value={sort}
          onValueChange={(v) => setSort(v as MatchPageSort)} testId="match-sort" />
      </div>
      {notice ? <p className="alert admin-notice" role="status">{notice}</p> : null}
      {actionError ? <p className="alert" role="alert">{actionError}</p> : null}

      {error && !items ? (
        <ErrorState error={error} onRetry={() => void load(status, page)} />
      ) : items === null ? (
        <div className="admin-loading" role="status" aria-busy="true">
          <p className="muted">Загружаем очередь…</p>
          <div className="admin-skeleton" aria-hidden="true"><span /><span /><span /></div>
        </div>
      ) : items.length === 0 ? (
        <div className="empty-state tall" role="status" data-testid="match-empty">
          <strong>
            {status === 'pending' ? 'Очередь пустая.' : 'Записей с этим статусом нет.'}
          </strong>
          <span>
            {total === 0
              ? 'Всего 0: спорных релизов с этим статусом нет.'
              : 'На этой странице записей нет.'}
          </span>
        </div>
      ) : (
        <div aria-busy={loading}>
          <p className="muted small admin-shown" role="status" data-testid="match-total">
            {pageFiltersActive
              ? `Показано ${visible.length} из ${items.length} на этой странице`
              : pagination && total !== null
                ? `Показано ${pagination.from}–${pagination.to} из ${total}`
                : `Показано ${items.length}; всего: нет данных`}
            {pagination && pagination.totalPages > 1
              ? ` · страница ${page} из ${pagination.totalPages}` : ''}
            {loading ? ' · обновляем…' : ''}
          </p>
          {paginationNav('top')}
          {visible.length === 0 ? (
            <div className="empty-state" role="status" data-testid="match-page-empty">
              <strong>На этой странице ничего не нашлось.</strong>
              <span>Поиск и фильтр источника действуют только внутри страницы.</span>
              <button type="button" className="btn btn-ghost"
                onClick={() => { setQuery(''); setSourceFilter('all'); }}>
                Сбросить фильтры страницы
              </button>
            </div>
          ) : (
            <ul className="match-list">
              {visible.map((item) => {
                const key = itemKey(item);
                const busy = busyKey === key;
                const decided = matchItemDecided(item);
                const releaseName = titleName(item.release?.titles);
                const fieldError = manualError[key];
                const errorId = `match-manual-error-${key.replace(/[^\w-]/g, '-')}`;
                return (
                  <li key={key} className="card match-card" data-testid="match-item"
                    aria-labelledby={`match-title-${key.replace(/[^\w-]/g, '-')}`}>
                    <div className="match-head">
                      <span className="match-poster">
                        <Poster url={item.release?.posterUrl ?? null} name={releaseName} />
                      </span>
                      <div className="match-main">
                        <h2 className="match-title"
                          id={`match-title-${key.replace(/[^\w-]/g, '-')}`}>
                          {releaseName}
                        </h2>
                        <span className="muted small">
                          {sourceLabel(item.source)} · {item.sourceId}
                          {item.release?.dubLabel ? ` · ${item.release.dubLabel}` : ''}
                          {item.release?.year ? ` · ${item.release.year}` : ''}
                          {item.release?.type ? ` · ${typeLabel(item.release.type)}` : ''}
                          {item.release?.episodesTotal
                            ? ` · ${item.release.episodesTotal} сер.` : ''}
                        </span>
                        <span className="muted small" data-testid="match-dates">
                          В очереди с {item.createdAt
                            ? formatDateTime(item.createdAt) : 'нет данных'}
                          {' · '}изменена {item.updatedAt
                            ? formatDateTime(item.updatedAt) : 'нет данных'}
                        </span>
                        {seasonGlueLabel(item) ? (
                          <span className="match-glue" data-testid="match-season-glue">
                            {seasonGlueLabel(item)}
                          </span>
                        ) : null}
                      </div>
                      <span className={`match-decision match-decision-${item.status}`}
                        data-testid="match-decision">
                        {MATCH_STATUS_LABELS[item.status]}
                      </span>
                      {!decided ? (
                        <button type="button" className="btn btn-ghost btn-danger" disabled={busy}
                          data-testid="match-reject"
                          aria-label={`Отклонить релиз «${releaseName}»`}
                          onClick={() => void act(item, async () => {
                            await rejectMatch(item.source, item.sourceId);
                            return `Релиз «${releaseName}» отклонён.`;
                          })}>
                          Отклонить
                        </button>
                      ) : null}
                    </div>
                    {item.candidates.length === 0 ? (
                      <p className="muted small">Кандидатов Shikimori матчер не нашёл.</p>
                    ) : (
                      <ul className="candidate-list">
                        {item.candidates.map((candidate) => (
                          <li key={candidate.shikimoriId} className="candidate-row">
                            <span className="candidate-main">
                              <h3 className="candidate-title">
                                {candidate.russian || candidate.name || 'Без названия'}
                              </h3>
                              <span className="muted small">
                                {candidate.name && candidate.russian
                                  ? `${candidate.name} · ` : ''}
                                Shikimori {candidate.shikimoriId}
                                {candidate.year ? ` · ${candidate.year}` : ''}
                                {candidate.type ? ` · ${typeLabel(candidate.type)}` : ''}
                                {candidate.episodes ? ` · ${candidate.episodes} сер.` : ''}
                                {` · уверенность ${Math.round(candidate.score * 100)}%`}
                              </span>
                            </span>
                            <a className="btn btn-ghost"
                              href={`https://shikimori.one/animes/${candidate.shikimoriId}`}
                              target="_blank" rel="noreferrer"
                              aria-label={`Открыть кандидата ${candidate.shikimoriId} на Shikimori`}>
                              Shikimori ↗
                            </a>
                            {!decided ? (
                              <button type="button" className="btn btn-primary" disabled={busy}
                                data-testid="match-resolve"
                                aria-label={`Связать «${releaseName}» с Shikimori ${candidate.shikimoriId}`}
                                onClick={() => void act(item, async () => {
                                  const result = await resolveMatch(
                                    item.source, item.sourceId, candidate.shikimoriId);
                                  const title = result.title?.russian || result.title?.name;
                                  return `«${releaseName}» связан с Shikimori ${candidate.shikimoriId}`
                                    + `${title ? ` («${title}»)` : ''}.`;
                                })}>
                                Связать
                              </button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                    {!decided ? (
                      <form className="match-manual" data-testid="match-manual-form"
                        onSubmit={(e) => { e.preventDefault(); manualResolve(item, releaseName); }}>
                        <label className="field match-manual-field">
                          <span className="field-label">Shikimori ID вручную</span>
                          <input className="input" type="text" inputMode="numeric"
                            autoComplete="off" spellcheck={false}
                            placeholder="Например, 52991 или ссылка Shikimori"
                            aria-label={`Shikimori ID для релиза «${releaseName}»`}
                            aria-invalid={fieldError ? true : undefined}
                            aria-describedby={fieldError ? errorId : undefined}
                            data-testid="match-manual-input"
                            disabled={busy}
                            value={manualId[key] ?? ''}
                            onInput={(e) => {
                              const value = (e.currentTarget as HTMLInputElement).value;
                              setManualId((prev) => ({ ...prev, [key]: value }));
                              if (manualError[key]) {
                                setManualError((prev) => ({ ...prev, [key]: '' }));
                              }
                            }} />
                        </label>
                        <button type="submit" className="btn btn-primary" disabled={busy}
                          data-testid="match-manual-resolve">
                          {busy ? 'Проверяем…' : 'Связать по ID'}
                        </button>
                        {fieldError ? (
                          <p className="error match-manual-error" role="alert" id={errorId}
                            data-testid="match-manual-error">
                            {fieldError}
                          </p>
                        ) : null}
                      </form>
                    ) : (
                      <p className="muted small match-decided-note" role="status">
                        Решение уже принято
                        {item.updatedAt ? ` ${formatDateTime(item.updatedAt)}` : ''}:
                        действий для этой записи нет.
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {paginationNav('bottom')}
        </div>
      )}
    </>
  );
}

export function AdminMatchingPage() {
  return (
    <AdminShell section="matching">
      {() => <MatchingContent />}
    </AdminShell>
  );
}
