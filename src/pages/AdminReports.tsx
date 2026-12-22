// Админка: очередь жалоб на отзывы, комментарии и ответы к отзывам
// (moderator+). Курсорная пагинация backend (nextCursor), обновление с
// первой страницы, поиск/тип/сортировка — внутри уже загруженного и честно
// подписаны. Самомодерация запрещена backend: действия на свой контент
// не предлагаются. Видимость раздела — матрица в app/admin.ts.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { formatDateTime } from '../app/analytics';
import { animePath } from '../app/router';
import {
  communityErrorMessage, fetchReportsPage, formatFullDate, formatRelativeTime,
  mergeReportsPage, reportIsOwn, reportResolutionLabel, reportStatusLabel,
  reportTargetLabel, resolveReport, type Report, type ReportAction,
} from '../app/community';
import { AppSelect } from '../ui/overlays/Select';
import { AdminShell } from './AdminShell';
import {
  ActorLink, CommunityError, CommunitySkeleton, SpoilerBody,
} from '../ui/Community';

const PAGE_SIZE = 20;

function ReportCard({ report, viewerId, onResolved }: {
  report: Report;
  viewerId: string;
  onResolved: (report: Report, action: ReportAction) => void;
}) {
  const [busy, setBusy] = useState<ReportAction | null>(null);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const targetLabel = reportTargetLabel(report.targetType);
  const own = reportIsOwn(report, viewerId);
  const resolution = reportResolutionLabel(report.resolution);

  const resolve = async (action: ReportAction) => {
    setBusy(action);
    setError('');
    try {
      const updated = await resolveReport(report.id, action);
      onResolved(updated ?? {
        ...report,
        status: action === 'dismiss' ? 'dismissed' : 'resolved',
        resolution: action === 'dismiss' ? 'dismissed' : 'deleted_by_moderator',
        resolvedAt: new Date().toISOString(),
      }, action);
    } catch (e) {
      setError(communityErrorMessage(e));
      setBusy(null);
    }
  };

  return (
    <li className="community-card report-card" data-testid="report-card"
      aria-labelledby={`report-title-${report.id}`}>
      <div className="community-card-head report-head">
        <h2 className="report-target-label" id={`report-title-${report.id}`}>
          Жалоба: {targetLabel.toLowerCase()}
          {report.titleName ? ` · ${report.titleName}` : ''}
        </h2>
        <span className={`report-status report-status-${report.status}`}>
          {reportStatusLabel(report.status)}
        </span>
        {report.openCount !== null && report.openCount > 1 ? (
          <span className="report-open-count">
            Открытых жалоб на цель: {report.openCount}
          </span>
        ) : report.openCount === null ? (
          <span className="muted small">Открытых жалоб на цель: нет данных</span>
        ) : null}
        {report.titleId !== null ? (
          <a className="feed-title-link" href={animePath(report.titleId)}>
            {report.titleName ?? `Аниме #${report.titleId}`}
          </a>
        ) : report.titleName ? (
          <strong>{report.titleName}</strong>
        ) : null}
        {report.createdAt ? (
          <time
            className="muted small"
            dateTime={report.createdAt}
            title={formatFullDate(report.createdAt)}
          >
            {formatRelativeTime(report.createdAt)}
          </time>
        ) : (
          <span className="muted small">Дата жалобы: нет данных</span>
        )}
      </div>

      <dl className="report-meta">
        <div>
          <dt>Цель</dt>
          <dd>
            {targetLabel} · {report.targetId || 'нет данных'}
            {report.targetReviewId ? ` · отзыв ${report.targetReviewId}` : ''}
          </dd>
        </div>
        {report.targetSpoiler !== null ? (
          <div>
            <dt>Спойлер</dt>
            <dd>{report.targetSpoiler ? 'помечен автором' : 'не помечен'}</dd>
          </div>
        ) : null}
        {report.targetRecommended !== null ? (
          <div>
            <dt>Вердикт отзыва</dt>
            <dd>{report.targetRecommended ? 'рекомендует' : 'не рекомендует'}</dd>
          </div>
        ) : null}
        {report.targetCreatedAt ? (
          <div>
            <dt>Контент создан</dt>
            <dd>{formatDateTime(report.targetCreatedAt)}</dd>
          </div>
        ) : null}
        {resolution || report.resolvedAt ? (
          <div>
            <dt>Исход</dt>
            <dd>
              {resolution ?? 'нет данных'}
              {report.resolvedAt ? ` · ${formatDateTime(report.resolvedAt)}` : ''}
            </dd>
          </div>
        ) : null}
      </dl>

      {report.targetBody ? (
        <blockquote className="report-target">
          {report.targetAuthor ? (
            <ActorLink actor={report.targetAuthor} size={32} />
          ) : null}
          <SpoilerBody
            body={report.targetBody}
            spoiler={report.targetSpoiler === true}
            label={`${targetLabel.toLowerCase()} по жалобе`}
          />
        </blockquote>
      ) : (
        <p className="muted small" role="status">
          Снимка цели нет: контент уже удалён или backend его не прислал
          (id: {report.targetId || 'нет данных'}).
        </p>
      )}
      <p className="report-reason">
        <strong>Причина:</strong> {report.reason || 'не указана'}
      </p>
      {report.reporter ? (
        <p className="muted small report-reporter">
          Пожаловался(ась): <ActorLink actor={report.reporter} size={24} />
        </p>
      ) : (
        <p className="muted small">Автор жалобы: нет данных.</p>
      )}
      {error ? <p className="error" role="alert">{error}</p> : null}

      {report.status === 'open' && own ? (
        <p className="muted small report-own-note" role="status" data-testid="report-own">
          Это ваш контент: жалобу закроет другой модератор, самомодерация запрещена.
        </p>
      ) : report.status === 'open' ? (
        <div className="community-card-actions">
          <button
            type="button" className="btn btn-ghost"
            disabled={busy !== null}
            aria-label={`Отклонить жалобу на ${targetLabel.toLowerCase()}`}
            onClick={() => void resolve('dismiss')}
          >
            {busy === 'dismiss' ? 'Отклоняем…' : 'Отклонить жалобу'}
          </button>
          {confirmDelete ? (
            <>
              <span className="small">Удалить контент и закрыть жалобу?</span>
              <button
                type="button" className="btn btn-ghost btn-danger"
                disabled={busy !== null}
                aria-label={`Подтвердить удаление: ${targetLabel.toLowerCase()}`}
                onClick={() => void resolve('delete')}
              >
                {busy === 'delete' ? 'Удаляем…' : 'Да, удалить'}
              </button>
              <button
                type="button" className="btn btn-ghost"
                disabled={busy !== null}
                onClick={() => setConfirmDelete(false)}
              >
                Отмена
              </button>
            </>
          ) : (
            <button
              type="button" className="btn btn-ghost btn-danger"
              disabled={busy !== null}
              aria-label={`Удалить контент по жалобе: ${targetLabel.toLowerCase()}`}
              onClick={() => setConfirmDelete(true)}
            >
              Удалить контент
            </button>
          )}
        </div>
      ) : null}
    </li>
  );
}

const REPORT_STATUSES = [
  { value: 'open', label: 'Открытые' },
  { value: 'resolved', label: 'Закрытые' },
  { value: 'dismissed', label: 'Отклонённые' },
  { value: 'all', label: 'Все' },
];

function ReportsQueue({ viewerId }: { viewerId: string }) {
  const [items, setItems] = useState<Report[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [moreError, setMoreError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [status, setStatus] = useState('open');
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [targetFilter, setTargetFilter] = useState('all');
  const [sort, setSort] = useState('new');
  const requestRef = useRef(0);

  const loadFirst = async (forStatus: string) => {
    const request = ++requestRef.current;
    setLoading(true);
    setError(null);
    setMoreError(null);
    try {
      const page = await fetchReportsPage(forStatus, null, PAGE_SIZE);
      if (request !== requestRef.current) return;
      setItems(page.items);
      setNextCursor(page.nextCursor);
      setLoadedAt(new Date().toISOString());
    } catch (e) {
      if (request === requestRef.current) setError(e);
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    setItems(null);
    setNextCursor(null);
    setQuery('');
    setTargetFilter('all');
    void loadFirst(status);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    const request = requestRef.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchReportsPage(status, nextCursor, PAGE_SIZE);
      if (request !== requestRef.current) return;
      setItems((prev) => mergeReportsPage(prev ?? [], page.items));
      setNextCursor(page.nextCursor);
      setLoadedAt(new Date().toISOString());
    } catch (e) {
      if (request === requestRef.current) setMoreError(e);
    } finally {
      if (request === requestRef.current) setLoadingMore(false);
    }
  };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = (items ?? []).filter((report) => {
      if (targetFilter !== 'all' && report.targetType !== targetFilter) return false;
      if (!q) return true;
      return [
        reportTargetLabel(report.targetType),
        report.reason,
        report.targetBody ?? '',
        report.targetAuthor?.displayName ?? '',
        report.reporter?.displayName ?? '',
        report.titleName ?? '',
        report.targetId,
        report.targetReviewId ?? '',
      ].some((value) => value.toLowerCase().includes(q));
    });
    return [...filtered].sort((a, b) => {
      if (sort === 'open-count') {
        return (b.openCount ?? -1) - (a.openCount ?? -1);
      }
      const va = a.createdAt ? Date.parse(a.createdAt) : NaN;
      const vb = b.createdAt ? Date.parse(b.createdAt) : NaN;
      if (!Number.isFinite(va) && !Number.isFinite(vb)) return 0;
      if (!Number.isFinite(va)) return 1;
      if (!Number.isFinite(vb)) return -1;
      return sort === 'old' ? va - vb : vb - va;
    });
  }, [items, query, targetFilter, sort]);
  const filtersActive = query.trim() !== '' || targetFilter !== 'all';

  return (
    <>
      <div className="admin-statusbar" data-testid="reports-statusbar">
        <p className="admin-status-text" role="status">
          <span className={`admin-status-dot admin-status-${error && items ? 'error' : loading && !items ? 'loading' : 'ok'}`}
            aria-hidden="true" />
          <span>
            {loadedAt ? <>Обновлено {formatDateTime(loadedAt)} · </> : null}
            {error && items
              ? `Не удалось обновить: ${communityErrorMessage(error)} Показаны прежние данные.`
              : 'Отклоните жалобу или удалите контент; свой контент закрывает другой модератор.'}
          </span>
        </p>
        <button type="button" className="btn btn-ghost admin-refresh"
          data-testid="reports-refresh" disabled={loading || loadingMore}
          onClick={() => void loadFirst(status)}>
          {loading ? 'Обновляем…' : 'Обновить'}
        </button>
      </div>

      <div className="toolbar admin-reports-toolbar">
        <AppSelect label="Статус жалоб" items={REPORT_STATUSES} value={status}
          onValueChange={setStatus} testId="reports-status-select" />
        <label className="field grow">
          <span className="field-label">Поиск в загруженных</span>
          <input className="input" type="search" value={query}
            placeholder="Причина, текст, автор или тайтл"
            data-testid="reports-search"
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
        </label>
        <AppSelect
          label="Тип цели в загруженных"
          items={[
            { value: 'all', label: 'Все типы' },
            { value: 'review', label: 'Отзывы' },
            { value: 'comment', label: 'Комментарии' },
            { value: 'review_reply', label: 'Ответы к отзывам' },
          ]}
          value={targetFilter}
          onValueChange={setTargetFilter}
          testId="reports-target-filter"
        />
        <AppSelect
          label="Сортировка загруженных"
          items={[
            { value: 'new', label: 'Сначала новые' },
            { value: 'old', label: 'Сначала давние' },
            { value: 'open-count', label: 'Сначала больше жалоб на цель' },
          ]}
          value={sort}
          onValueChange={setSort}
          testId="reports-sort"
        />
      </div>

      {notice ? <p className="alert admin-notice" role="status">{notice}</p> : null}
      {error && !items ? (
        <CommunityError error={error} onRetry={() => void loadFirst(status)} />
      ) : !items ? (
        <CommunitySkeleton label="Загружаем очередь жалоб…" rows={3} />
      ) : items.length === 0 ? (
        <div className="empty-state tall" role="status" data-testid="reports-empty">
          <strong>
            {status === 'open' ? 'Открытых жалоб нет.' : 'Жалоб с этим статусом нет.'}
          </strong>
          <span>Загружено 0, следующей страницы нет. Отзывы и комментарии в порядке.</span>
        </div>
      ) : (
        <>
          <p className="muted small admin-shown" role="status" data-testid="reports-shown">
            {filtersActive
              ? `Показано ${visible.length} из ${items.length} загруженных`
              : `Загружено жалоб: ${items.length}`}
            {nextCursor ? ' · есть ещё, нажмите «Показать ещё»' : ' · это все жалобы статуса'}
            {loading ? ' · обновляем…' : ''}
          </p>
          {visible.length === 0 ? (
            <div className="empty-state" role="status" data-testid="reports-filter-empty">
              <strong>В загруженных ничего не нашлось.</strong>
              <span>
                Поиск и тип цели действуют только внутри загруженных жалоб
                {nextCursor ? '; дальше могут быть ещё.' : '.'}
              </span>
              <button type="button" className="btn btn-ghost"
                onClick={() => { setQuery(''); setTargetFilter('all'); }}>
                Сбросить фильтры
              </button>
            </div>
          ) : (
            <ul className="community-list">
              {visible.map((report) => (
                <ReportCard
                  key={report.id}
                  report={report}
                  viewerId={viewerId}
                  onResolved={(updated, action) => {
                    setItems((prev) => {
                      const rows = prev ?? [];
                      // В открытых закрытая жалоба уходит; в остальных видах
                      // остаётся с новым статусом и исходом.
                      if (status === 'open') {
                        return rows.filter((item) => item.id !== updated.id);
                      }
                      return rows.map((item) => (item.id === updated.id ? updated : item));
                    });
                    setNotice(action === 'dismiss'
                      ? 'Жалоба отклонена.'
                      : 'Контент удалён, жалоба закрыта.');
                  }}
                />
              ))}
            </ul>
          )}
          {moreError ? (
            <div className="admin-unavailable" role="alert" data-testid="reports-more-error">
              <p>
                Не удалось загрузить ещё: {communityErrorMessage(moreError)}
                {' '}Уже загруженные жалобы на месте.
              </p>
              <button type="button" className="btn btn-ghost"
                onClick={() => void loadMore()}>
                Повторить
              </button>
            </div>
          ) : null}
          {nextCursor ? (
            <button type="button" className="btn btn-ghost btn-wide"
              data-testid="reports-more" disabled={loadingMore || loading}
              aria-label="Показать ещё жалобы"
              onClick={() => void loadMore()}>
              {loadingMore ? 'Загружаем…' : 'Показать ещё'}
            </button>
          ) : null}
        </>
      )}
    </>
  );
}

export function AdminReportsPage() {
  return (
    <AdminShell section="reports">
      {(user) => <ReportsQueue viewerId={user.id} />}
    </AdminShell>
  );
}
