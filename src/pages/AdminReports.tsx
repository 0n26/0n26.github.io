// Админка: очередь жалоб на отзывы и комментарии (moderator+).
// Видимость раздела — матрица в app/admin.ts, backend проверяет роль повторно.
import { useState, useEffect, useId } from 'preact/hooks';
import { animePath } from '../app/router';
import {
  communityErrorMessage, fetchReports, formatFullDate, formatRelativeTime,
  resolveReport, type Report, type ReportAction,
} from '../app/community';
import { AdminShell } from './AdminShell';
import { ActorLink, CommunityError, CommunitySkeleton } from '../ui/Community';

const TARGET_LABELS: Record<string, string> = {
  review: 'Отзыв',
  comment: 'Комментарий',
};

function ReportCard({ report, onResolved }: {
  report: Report;
  onResolved: (id: string) => void;
}) {
  const [busy, setBusy] = useState<ReportAction | null>(null);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const targetLabel = TARGET_LABELS[report.targetType] ?? 'Контент';

  const resolve = async (action: ReportAction) => {
    setBusy(action);
    setError('');
    try {
      await resolveReport(report.id, action);
      onResolved(report.id);
    } catch (e) {
      setError(communityErrorMessage(e));
      setBusy(null);
    }
  };

  return (
    <li className="community-card report-card" data-testid="report-card">
      <div className="community-card-head">
        <span className="badge">{targetLabel}</span>
        {report.openCount > 1 ? (
          <span className="badge report-open-count">Жалоб: {report.openCount}</span>
        ) : null}
        {report.status !== 'open' ? (
          <span className="badge">
            {report.status === 'dismissed' ? 'Отклонена'
              : report.status === 'resolved' ? 'Закрыта' : report.status}
          </span>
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
        ) : null}
      </div>
      {report.targetBody ? (
        <blockquote className="report-target">
          {report.targetAuthor ? (
            <ActorLink actor={report.targetAuthor} size={32} />
          ) : null}
          <p className="community-body">{report.targetBody}</p>
        </blockquote>
      ) : (
        <p className="muted small">
          Текст цели backend не прислал (id: {report.targetId || '—'}).
        </p>
      )}
      <p className="report-reason">
        <strong>Причина:</strong> {report.reason || 'не указана'}
      </p>
      {report.reporter ? (
        <p className="muted small report-reporter">
          Пожаловался(ась): <ActorLink actor={report.reporter} size={24} />
        </p>
      ) : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      {report.status === 'open' ? (
      <div className="community-card-actions">
        <button
          type="button" className="btn btn-ghost btn-small"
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
              type="button" className="btn btn-ghost btn-small btn-danger"
              disabled={busy !== null}
              aria-label={`Подтвердить удаление: ${targetLabel.toLowerCase()}`}
              onClick={() => void resolve('delete')}
            >
              {busy === 'delete' ? 'Удаляем…' : 'Да, удалить'}
            </button>
            <button
              type="button" className="btn btn-ghost btn-small"
              disabled={busy !== null}
              onClick={() => setConfirmDelete(false)}
            >
              Отмена
            </button>
          </>
        ) : (
          <button
            type="button" className="btn btn-ghost btn-small btn-danger"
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
] as const;

function ReportsQueue() {
  const [items, setItems] = useState<Report[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [status, setStatus] = useState<string>('open');
  const statusName = useId();

  const load = async (forStatus = status) => {
    setError(null);
    try {
      setItems(await fetchReports(forStatus));
    } catch (e) {
      setError(e);
    }
  };

  useEffect(() => {
    setItems(null);
    void load(status);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  return (
    <>
      <fieldset className="community-recommend review-sort">
        <legend className="field-label">Статус жалоб</legend>
        <div className="community-recommend-options">
          {REPORT_STATUSES.map((option) => (
            <label
              key={option.value}
              className={status === option.value
                ? 'community-recommend-option is-active'
                : 'community-recommend-option'}
            >
              <input
                type="radio" name={statusName} value={option.value}
                checked={status === option.value}
                onChange={() => setStatus(option.value)}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {notice ? <p className="muted" role="status">{notice}</p> : null}
      {error && !items ? (
        <CommunityError error={error} onRetry={() => void load()} />
      ) : !items ? (
        <CommunitySkeleton label="Загружаем очередь жалоб…" rows={3} />
      ) : items.length === 0 ? (
        <div className="empty-state tall" role="status" data-testid="reports-empty">
          <strong>{status === 'open' ? 'Открытых жалоб нет.' : 'Жалоб с этим статусом нет.'}</strong>
          <span>Отзывы и комментарии участников в порядке.</span>
        </div>
      ) : (
        <>
          <p className="muted" role="status">
            Жалоб в списке: {items.length}
          </p>
          <ul className="community-list">
            {items.map((report) => (
              <ReportCard
                key={report.id}
                report={report}
                onResolved={(id) => {
                  setItems((prev) => (prev ?? []).filter((item) => item.id !== id));
                  setNotice('Жалоба закрыта.');
                }}
              />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export function AdminReportsPage() {
  return (
    <AdminShell section="reports">
      {() => <ReportsQueue />}
    </AdminShell>
  );
}
