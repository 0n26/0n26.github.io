// Очередь матчинга (0N2-75, минимальная админка): спорные релизы с
// кандидатами Shikimori, resolve/reject в один клик. Только role=admin
// из /api/me; member видит отказ, backend дополнительно отвечает 403.
import { useEffect, useState } from 'preact/hooks';
import { ApiError, getSession, me, type User } from '../app/api';
import {
  fetchMatchQueue, rejectMatch, resolveMatch, sourceLabel, titleName, typeLabel,
  type MatchQueueItem,
} from '../app/catalog';
import { AppSelect } from '../ui/overlays/Select';
import { ErrorState, LoginRequired } from '../ui/States';
import { Poster } from '../ui/TitleCard';

const statusItems = [
  { value: 'pending', label: 'Ожидают проверки' },
  { value: 'resolved', label: 'Связаны вручную' },
  { value: 'rejected', label: 'Отклонены' },
];

export function AdminMatchingPage() {
  const [user, setUser] = useState<User | null>(() => getSession()?.user ?? null);
  const [checking, setChecking] = useState(true);
  const [status, setStatus] = useState('pending');
  const [items, setItems] = useState<MatchQueueItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    me()
      .then((fresh) => setUser(fresh))
      .catch(() => { /* кэш сессии уже в user */ })
      .finally(() => setChecking(false));
  }, []);

  const isAdmin = user?.role === 'admin';

  const load = async () => {
    setError(null);
    setItems(null);
    try {
      const page = await fetchMatchQueue(status, 50, 0);
      setItems(page.items);
      setTotal(page.total);
    } catch (e) {
      setError(e);
    }
  };

  useEffect(() => {
    if (isAdmin) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, status]);

  if (checking && !user) {
    return (
      <main className="container page">
        <h1 className="page-title">Очередь матчинга</h1>
        <p className="muted" role="status">Проверяем доступ…</p>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="container page">
        <h1 className="page-title">Очередь матчинга</h1>
        <LoginRequired returnTo="/admin/matching" what="Админка" />
      </main>
    );
  }

  if (!isAdmin) {
    return (
      <main className="container page">
        <h1 className="page-title">Очередь матчинга</h1>
        <div className="empty-state tall" role="status" data-testid="admin-denied">
          <strong>Доступ только для администраторов.</strong>
          <span>Очередь ручной проверки матчинга скрыта от участников.</span>
          <a className="btn btn-primary" href="/">В каталог</a>
        </div>
      </main>
    );
  }

  const act = async (item: MatchQueueItem, action: () => Promise<unknown>, done: string) => {
    const key = `${item.source}:${item.sourceId}`;
    setBusyKey(key);
    setNotice(null);
    try {
      await action();
      setItems((prev) => (prev ?? []).filter((i) => `${i.source}:${i.sourceId}` !== key));
      setTotal((prev) => Math.max(0, prev - 1));
      setNotice(done);
    } catch (e) {
      setNotice(e instanceof ApiError ? e.message : 'Действие не удалось. Попробуйте ещё раз.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <main className="container page">
      <h1 className="page-title">Очередь матчинга</h1>
      <p className="muted">
        Релизы источников, которые матчер не связал с Shikimori сам. Свяжите с нужным
        кандидатом — карточка сразу появится в каталоге — или отклоните релиз.
      </p>

      <div className="toolbar">
        <AppSelect label="Статус" items={statusItems} value={status}
          onValueChange={setStatus} testId="match-status-select" />
      </div>
      {notice ? <p className="alert" role="status">{notice}</p> : null}

      {error ? (
        <ErrorState error={error} onRetry={() => void load()} />
      ) : items === null ? (
        <p className="muted" role="status">Загружаем очередь…</p>
      ) : items.length === 0 ? (
        <div className="empty-state tall" role="status" data-testid="match-empty">
          <strong>Очередь пустая.</strong>
          <span>Спорных релизов с этим статусом нет.</span>
        </div>
      ) : (
        <>
          <p className="muted small" role="status">Всего: {total}, показано: {items.length}</p>
          <ul className="match-list">
            {items.map((item) => {
              const key = `${item.source}:${item.sourceId}`;
              const busy = busyKey === key;
              const releaseName = titleName(item.release?.titles);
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
                    </div>
                    {status === 'pending' ? (
                      <button type="button" className="btn btn-ghost btn-danger" disabled={busy}
                        data-testid="match-reject"
                        onClick={() => void act(item,
                          () => rejectMatch(item.source, item.sourceId),
                          `Релиз «${releaseName}» отклонён.`)}>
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
                              onClick={() => void act(item,
                                () => resolveMatch(item.source, item.sourceId, candidate.shikimoriId),
                                `«${releaseName}» связан с Shikimori ${candidate.shikimoriId}.`)}>
                              Связать
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </main>
  );
}
