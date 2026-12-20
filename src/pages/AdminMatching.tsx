// Очередь матчинга (0N2-75): спорные релизы с кандидатами Shikimori,
// resolve/reject в один клик, пагинация большой очереди и ручной ввод
// Shikimori ID (число или ссылка), когда кандидата нет или он неверный.
// Существование тайтла проверяет backend до записи постоянной связки.
// Раздел админки для developer/admin/moderator; оболочка и матрица ролей —
// AdminShell.tsx, backend отвечает 403 чужим.
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError } from '../app/api';
import {
  fetchMatchQueue, matchQueuePagination, parseShikimoriIdInput, rejectMatch,
  resolveMatch, seasonGlueLabel, sourceLabel, titleName, typeLabel,
  type MatchQueueItem,
} from '../app/catalog';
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

const itemKey = (item: MatchQueueItem) => `${item.source}:${item.sourceId}`;

function MatchingContent() {
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<MatchQueueItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [manualId, setManualId] = useState<Record<string, string>>({});
  const [manualError, setManualError] = useState<Record<string, string>>({});
  const listTopRef = useRef<HTMLDivElement>(null);
  const pagination = matchQueuePagination(total, page, PAGE_SIZE);

  const load = async (nextStatus: string, nextPage: number) => {
    setError(null);
    setLoading(true);
    try {
      const data = await fetchMatchQueue(nextStatus, PAGE_SIZE, (nextPage - 1) * PAGE_SIZE);
      // Страница опустела (последнюю запись решили или очередь ужали):
      // откатываемся на последнюю существующую, а не показываем пустоту.
      const clamped = matchQueuePagination(data.total, nextPage, PAGE_SIZE).page;
      if (clamped !== nextPage) {
        const last = await fetchMatchQueue(nextStatus, PAGE_SIZE, (clamped - 1) * PAGE_SIZE);
        setItems(last.items);
        setTotal(last.total);
        setPage(clamped);
        return;
      }
      setItems(data.items);
      setTotal(data.total);
      setPage(nextPage);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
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
    setItems(null);
    setPage(1);
    setStatus(next);
  };

  const goPage = (next: number) => {
    const clamped = matchQueuePagination(total, next, PAGE_SIZE).page;
    if (clamped === page || loading) return;
    setNotice(null);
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
    const key = itemKey(item);
    setBusyKey(key);
    setNotice(null);
    try {
      const done = await action();
      setManualError((prev) => ({ ...prev, [key]: '' }));
      await load(status, page);
      setNotice(done);
    } catch (e) {
      const message = e instanceof ApiError
        ? e.message
        : 'Действие не удалось. Попробуйте ещё раз.';
      if (onError) onError(message);
      else setNotice(message);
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

  const paginationNav = (place: string) => total > PAGE_SIZE ? (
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
  ) : null;

  return (
    <>
      <p className="muted">
        Свяжите релиз с нужным кандидатом или укажите Shikimori ID вручную —
        карточка сразу появится в каталоге — или отклоните релиз.
      </p>

      <div className="toolbar admin-matching-toolbar" ref={listTopRef}>
        <AppSelect label="Статус" items={statusItems} value={status}
          onValueChange={changeStatus} testId="match-status-select" />
        <button type="button" className="btn btn-ghost" data-testid="match-refresh"
          disabled={loading}
          onClick={() => void load(status, page)}>
          Обновить
        </button>
      </div>
      {notice ? <p className="alert" role="status">{notice}</p> : null}

      {error ? (
        <ErrorState error={error} onRetry={() => void load(status, page)} />
      ) : items === null ? (
        <p className="muted" role="status">Загружаем очередь…</p>
      ) : items.length === 0 ? (
        <div className="empty-state tall" role="status" data-testid="match-empty">
          <strong>Очередь пустая.</strong>
          <span>Спорных релизов с этим статусом нет.</span>
        </div>
      ) : (
        <div aria-busy={loading}>
          <p className="muted small" role="status" data-testid="match-total">
            Всего: {total}, показано {pagination.from}–{pagination.to}
            {pagination.totalPages > 1
              ? `, страница ${page} из ${pagination.totalPages}` : ''}
            {loading ? ' · обновляем…' : ''}
          </p>
          {paginationNav('top')}
          <ul className="match-list">
            {items.map((item) => {
              const key = itemKey(item);
              const busy = busyKey === key;
              const releaseName = titleName(item.release?.titles);
              const fieldError = manualError[key];
              const errorId = `match-manual-error-${key.replace(/[^\w-]/g, '-')}`;
              return (
                <li key={key} className="card match-card" data-testid="match-item">
                  <div className="match-head">
                    <span className="match-poster">
                      <Poster url={item.release?.posterUrl ?? null} name={releaseName} />
                    </span>
                    <div className="match-main">
                      <strong>{releaseName}</strong>
                      <span className="muted small">
                        {sourceLabel(item.source)} · {item.sourceId}
                        {item.release?.dubLabel ? ` · ${item.release.dubLabel}` : ''}
                        {item.release?.year ? ` · ${item.release.year}` : ''}
                        {item.release?.type ? ` · ${typeLabel(item.release.type)}` : ''}
                        {item.release?.episodesTotal ? ` · ${item.release.episodesTotal} сер.` : ''}
                      </span>
                      {seasonGlueLabel(item) ? (
                        <span className="badge badge-warn" data-testid="match-season-glue">
                          {seasonGlueLabel(item)}
                        </span>
                      ) : null}
                    </div>
                    {status === 'pending' ? (
                      <button type="button" className="btn btn-ghost btn-danger" disabled={busy}
                        data-testid="match-reject"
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
                            <strong>{candidate.russian || candidate.name || 'Без названия'}</strong>
                            <span className="muted small">
                              {candidate.name && candidate.russian ? `${candidate.name} · ` : ''}
                              Shikimori {candidate.shikimoriId}
                              {candidate.year ? ` · ${candidate.year}` : ''}
                              {candidate.type ? ` · ${typeLabel(candidate.type)}` : ''}
                              {candidate.episodes ? ` · ${candidate.episodes} сер.` : ''}
                              {` · уверенность ${Math.round(candidate.score * 100)}%`}
                            </span>
                          </span>
                          <a className="btn btn-ghost"
                            href={`https://shikimori.one/animes/${candidate.shikimoriId}`}
                            target="_blank" rel="noreferrer">
                            Shikimori ↗
                          </a>
                          {status === 'pending' ? (
                            <button type="button" className="btn btn-primary" disabled={busy}
                              data-testid="match-resolve"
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
                  {status === 'pending' ? (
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
                  ) : null}
                </li>
              );
            })}
          </ul>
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
