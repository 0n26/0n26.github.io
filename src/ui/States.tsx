// Общие состояния экранов этапа 3: нет сессии, загрузка, ошибка, пусто.
import { ApiError, friendlyError } from '../app/api';

/** Каталог закрытый: неавторизованному честно предлагаем вход с возвратом. */
export function LoginRequired({ returnTo, what = 'Каталог' }: { returnTo: string; what?: string }) {
  return (
    <div className="empty-state tall" role="status" data-testid="login-required">
      <strong>{what} доступен участникам AnHub.</strong>
      <span>Войдите через Discord — каталог, расписание и плеер откроются сразу после входа.</span>
      <a className="btn btn-primary" href={`/login?returnTo=${encodeURIComponent(returnTo)}`}>
        Войти через Discord
      </a>
      <span className="muted small">Нет аккаунта? <a href="/register">Регистрация по приглашению</a></span>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const isSource = error instanceof ApiError && error.code === 'source_error';
  return (
    <div className="empty-state tall" role="alert" data-testid="error-state">
      <strong>{isSource ? 'Источник временно недоступен.' : 'Не удалось загрузить.'}</strong>
      <span>{friendlyError(error)}</span>
      <button type="button" className="btn btn-primary" onClick={onRetry}>Повторить</button>
    </div>
  );
}

export function SkeletonGrid({ count = 12 }: { count?: number }) {
  return (
    <div className="poster-grid" aria-hidden="true" data-testid="skeleton-grid">
      {Array.from({ length: count }, (_, i) => (
        <div className="poster-card" key={i}>
          <div className="poster skeleton-poster" />
          <div className="skeleton-line" />
          <div className="skeleton-line short" />
        </div>
      ))}
    </div>
  );
}

export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}
