// Оболочка админки: проверка роли, плотная навигация по видимым разделам
// с бейджами реальных проблем, отказ для member и редирект moderator из
// запрещённых разделов в очередь. Backend проверяет роль на каждой ручке
// повторно; здесь только UI-матрица. Бейджи публикует страница, уже
// загрузившая данные (app/admin-badges); оболочка при входе делает один
// лёгкий запрос счётчиков с дедупом, чтобы бейджи были до визита в раздел.
import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { getSession, me, type User } from '../app/api';
import {
  adminSection, canAccessAdminSection, normalizeRole, roleLabel,
  visibleAdminSections, type AdminSectionId,
} from '../app/admin';
import { navigate } from '../app/router';
import { adminBadges, refreshAdminBadges, subscribeAdminBadges } from '../app/admin-badges';
import type { AdminProblemBadges } from '../app/admin';
import { LoginRequired } from '../ui/States';

export function useCurrentUser(): { user: User | null; checking: boolean } {
  const [user, setUser] = useState<User | null>(() => getSession()?.user ?? null);
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    let cancelled = false;
    me()
      .then((fresh) => { if (!cancelled) setUser(fresh); })
      .catch(() => { /* офлайн: остаётся кэш сессии */ })
      .finally(() => { if (!cancelled) setChecking(false); });
    return () => { cancelled = true; };
  }, []);
  return { user, checking };
}

function useAdminBadges(): AdminProblemBadges {
  const [badges, setBadges] = useState<AdminProblemBadges>(() => adminBadges());
  useEffect(() => subscribeAdminBadges(setBadges), []);
  return badges;
}

interface Props {
  section: AdminSectionId;
  /** Контент; render-prop получает пользователя и монтируется только при доступе. */
  children: ComponentChildren | ((user: User) => ComponentChildren);
}

export function AdminShell({ section, children }: Props) {
  const { user, checking } = useCurrentUser();
  const badges = useAdminBadges();
  const meta = adminSection(section);
  const role = user ? normalizeRole(user.role) : null;
  const allowed = role !== null && canAccessAdminSection(role, section);
  // Moderator по прямому URL в запрещённый раздел уходит в очередь,
  // а не смотрит отказ: его рабочие разделы — очередь и люди.
  const moderatorForbidden = role === 'moderator' && !allowed;
  const redirectToQueue = !checking && moderatorForbidden;

  useEffect(() => {
    if (redirectToQueue) navigate('/admin/matching', { replace: true });
  }, [redirectToQueue]);

  useEffect(() => {
    if (allowed) void refreshAdminBadges();
  }, [allowed]);

  if (checking && !user) {
    return (
      <main className="container page">
        <h1 className="page-title">{meta.label}</h1>
        <p className="muted" role="status">Проверяем доступ…</p>
      </main>
    );
  }

  if (!user || !role) {
    return (
      <main className="container page">
        <h1 className="page-title">Админка</h1>
        <LoginRequired returnTo={meta.path} what="Админка" />
      </main>
    );
  }

  if (role === 'member') {
    return (
      <main className="container page">
        <h1 className="page-title">Админка</h1>
        <div className="empty-state tall" role="status" data-testid="admin-denied">
          <strong>Админка доступна команде AnHub.</strong>
          <span>Ваша роль — участник, разделы управления скрыты.</span>
          <a className="btn btn-primary" href="/">В каталог</a>
        </div>
      </main>
    );
  }

  const sections = visibleAdminSections(role);

  return (
    <main className="container page admin-page">
      <div className="admin-head">
        <h1 className="admin-title">{meta.label}</h1>
        <p className="muted admin-description">
          <span className="admin-description-role">Админка · {roleLabel(role)}</span>
          <span className="admin-description-text"> · {meta.description}</span>
        </p>
      </div>

      <nav className="admin-nav" aria-label="Разделы админки" data-testid="admin-nav">
        {sections.map((item) => {
          const badge = badges[item.id];
          return (
            <a
              key={item.id}
              href={item.path}
              className={item.id === section ? 'admin-nav-link active' : 'admin-nav-link'}
              aria-current={item.id === section ? 'page' : undefined}
              aria-label={badge ? `${item.label}: ${badge.label}` : undefined}
              data-testid={`admin-nav-${item.id}`}
            >
              <span>{item.label}</span>
              {badge ? (
                <span className="admin-nav-badge" aria-hidden="true"
                  data-testid={`admin-nav-badge-${item.id}`}>
                  {badge.count.toLocaleString('ru-RU')}
                </span>
              ) : null}
            </a>
          );
        })}
      </nav>

      {moderatorForbidden ? (
        <div className="empty-state tall" role="status" data-testid="admin-redirect">
          <strong>Этот раздел недоступен модератору.</strong>
          <span>Перенаправляем в очередь матчинга…</span>
          <a className="btn btn-primary" href="/admin/matching">Открыть очередь</a>
        </div>
      ) : !allowed ? (
        <div className="empty-state tall" role="status" data-testid="admin-denied">
          <strong>Раздел «{meta.label}» недоступен вашей роли.</strong>
          <span>
            {section === 'system'
              ? 'Системный раздел открыт только разработчику.'
              : 'Выберите доступный раздел в навигации выше.'}
          </span>
          <a className="btn btn-primary" href={sections[0]?.path ?? '/'}>К доступному разделу</a>
        </div>
      ) : (
        typeof children === 'function' ? children(user) : children
      )}
    </main>
  );
}
