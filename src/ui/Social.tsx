// Общие соц-компоненты (0N2-94): карточка участника, кнопки дружбы,
// списки/активность/статистика профиля. Экраны страниц сюда не импортируются.
import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { normalizeRole, roleLabel } from '../app/admin';
import { animePath, memberPath } from '../app/router';
import {
  LIST_STATUSES, LIST_STATUS_LABELS, closedSectionText, displayNameOf,
  episodesLabel, fetchCatalogTitleMap, formatActivity, formatMeanScore,
  formatSocialDate, groupListsByStatus, socialErrorMessage,
  type ActivityItem, type CatalogTitleRef, type FriendAction,
  type Friendship, type ListEntry, type MemberCard, type ProfileStats,
  type Visibility,
} from '../app/social';
import { Poster } from './TitleCard';

export function MemberAvatar({ person, size = 48 }: {
  person: { avatarUrl: string | null; displayName?: string | null; username: string };
  size?: number;
}) {
  const name = displayNameOf(person);
  if (person.avatarUrl) {
    return (
      <img className="avatar" src={person.avatarUrl} alt="" width={size} height={size}
        style={{ width: size, height: size }} referrerPolicy="no-referrer" />
    );
  }
  return (
    <span className="avatar avatar-fallback" aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.max(14, Math.round(size * 0.42)) }}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function RoleBadge({ role }: { role: unknown }) {
  return (
    <span className={`badge admin-role-badge admin-role-${normalizeRole(role)}`}>
      {roleLabel(role)}
    </span>
  );
}

/**
 * Кнопки дружбы по состоянию: добавить / заявка отправлена+отмена /
 * принять+отклонить / друзья+удалить. Ошибку показывает рядом, состояние
 * после успеха обновляет родитель через onAction.
 */
export function FriendshipButtons({ friendship, name, onAction }: {
  friendship: Friendship;
  name: string;
  onAction: (action: FriendAction) => Promise<void>;
}) {
  const [busy, setBusy] = useState<FriendAction | null>(null);
  const [error, setError] = useState('');

  const run = async (action: FriendAction) => {
    setBusy(action);
    setError('');
    try {
      await onAction(action);
    } catch (e) {
      setError(socialErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <span className="friendship">
      <span className="friendship-actions">
        {friendship === 'self' ? (
          <span className="badge">Это вы</span>
        ) : friendship === 'none' ? (
          <button type="button" className="btn btn-primary btn-small" disabled={busy !== null}
            aria-label={`Добавить ${name} в друзья`} onClick={() => void run('send')}>
            {busy === 'send' ? 'Отправляем…' : 'Добавить в друзья'}
          </button>
        ) : friendship === 'outgoing' ? (
          <>
            <span className="badge friendship-badge">Заявка отправлена</span>
            <button type="button" className="btn btn-ghost btn-small" disabled={busy !== null}
              aria-label={`Отменить заявку ${name}`} onClick={() => void run('cancel')}>
              {busy === 'cancel' ? 'Отменяем…' : 'Отменить'}
            </button>
          </>
        ) : friendship === 'incoming' ? (
          <>
            <button type="button" className="btn btn-primary btn-small" disabled={busy !== null}
              aria-label={`Принять заявку ${name}`} onClick={() => void run('accept')}>
              {busy === 'accept' ? 'Принимаем…' : 'Принять'}
            </button>
            <button type="button" className="btn btn-ghost btn-small" disabled={busy !== null}
              aria-label={`Отклонить заявку ${name}`} onClick={() => void run('decline')}>
              {busy === 'decline' ? 'Отклоняем…' : 'Отклонить'}
            </button>
          </>
        ) : (
          <>
            <span className="badge friendship-badge friendship-badge-friends">Друзья</span>
            <button type="button" className="btn btn-ghost btn-small friendship-remove" disabled={busy !== null}
              aria-label={`Удалить ${name} из друзей`} onClick={() => void run('remove')}>
              {busy === 'remove' ? 'Удаляем…' : 'Удалить из друзей'}
            </button>
          </>
        )}
      </span>
      {error ? <span className="error friendship-error" role="alert">{error}</span> : null}
    </span>
  );
}

/** Строка участника: аватар, имя, username, роль, статус-строка, действия. */
export function MemberRow({ card, children }: {
  card: MemberCard;
  children?: ComponentChildren;
}) {
  const name = displayNameOf(card);
  return (
    <li className="member-row">
      <a className="member-main" href={card.friendship === 'self' ? '/profile' : memberPath(card.id)}>
        <MemberAvatar person={card} />
        <span className="member-text">
          <span className="member-name">{name}</span>
          <span className="muted small member-username">@{card.username}</span>
          {card.statusLine ? (
            <span className="muted small member-status">{card.statusLine}</span>
          ) : null}
        </span>
      </a>
      <RoleBadge role={card.role} />
      {children}
    </li>
  );
}

/** Названия и постеры тайтлов каталога по shikimoriId (для списков). */
export function useCatalogTitles(ids: readonly number[]): Map<number, CatalogTitleRef> {
  const [titles, setTitles] = useState<Map<number, CatalogTitleRef>>(new Map());
  const key = [...new Set(ids)].sort((a, b) => a - b).join(',');
  useEffect(() => {
    if (!key) {
      setTitles(new Map());
      return;
    }
    let cancelled = false;
    fetchCatalogTitleMap(key.split(',').map(Number))
      .then((map) => { if (!cancelled) setTitles(map); })
      .catch(() => { /* без каталога покажем «Аниме #id» */ });
    return () => { cancelled = true; };
  }, [key]);
  return titles;
}

function titleRef(
  titles: Map<number, CatalogTitleRef>,
  shikimoriId: number,
): CatalogTitleRef {
  return titles.get(shikimoriId) ?? { name: `Аниме #${shikimoriId}`, posterUrl: null };
}

/** Списки аниме, сгруппированные по статусам; тайтл — ссылка в каталог. */
export function ListsGrouped({ entries, titles }: {
  entries: readonly ListEntry[];
  titles: Map<number, CatalogTitleRef>;
}) {
  const groups = groupListsByStatus(entries);
  if (groups.length === 0) {
    return <p className="muted">Список пуст.</p>;
  }
  return (
    <div className="social-lists">
      {groups.map((group) => (
        <div key={group.status} className="social-list-group">
          <h3 className="social-list-title">
            {group.label} <span className="muted">· {group.items.length}</span>
          </h3>
          <ul className="social-title-list">
            {group.items.map((entry) => {
              const ref = titleRef(titles, entry.shikimoriId);
              const meta = [
                entry.episodes > 0 ? episodesLabel(entry.episodes) : null,
                entry.score !== null ? `оценка ${entry.score}/10` : null,
              ].filter(Boolean).join(' · ');
              return (
                <li key={entry.shikimoriId}>
                  <a className="social-title-row" href={animePath(entry.shikimoriId)}>
                    <span className="continue-poster">
                      <Poster url={ref.posterUrl} name={ref.name} />
                    </span>
                    <span className="continue-main">
                      <span className="continue-name">{ref.name}</span>
                      {meta ? <span className="muted small">{meta}</span> : null}
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function ActivityList({ items, titles, compact = false }: {
  items: readonly ActivityItem[];
  titles: Map<number, CatalogTitleRef>;
  /** Компактный вид для витрины: строки-разделители вместо карточек. */
  compact?: boolean;
}) {
  if (items.length === 0) {
    return <p className="muted">Активности пока нет.</p>;
  }
  return (
    <ul className={`social-activity-list${compact ? ' is-compact' : ''}`}>
      {items.map((item, index) => {
        const ref = titleRef(titles, item.shikimoriId);
        const date = formatSocialDate(item.at);
        return (
          <li key={`${item.shikimoriId}-${item.at ?? index}-${index}`} className="social-activity-row">
            <a className={`continue-poster${compact ? ' continue-poster-small' : ''}`} href={animePath(item.shikimoriId)}
              aria-label={ref.name}>
              <Poster url={ref.posterUrl} name={ref.name} />
            </a>
            <span className="continue-main">
              <a className="social-activity-name" href={animePath(item.shikimoriId)}>
                {ref.name}
              </a>
              <span className="muted small">
                {formatActivity(item)}{date ? ` · ${date}` : ''}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function StatsView({ stats }: { stats: ProfileStats }) {
  return (
    <div className="analytics-stats social-stats">
      <div className="analytics-stat">
        <span className="analytics-stat-value">{stats.total}</span>
        <span className="muted small">Тайтлов в списках</span>
      </div>
      <div className="analytics-stat">
        <span className="analytics-stat-value">{stats.episodesWatched}</span>
        <span className="muted small">Серий просмотрено</span>
      </div>
      <div className="analytics-stat">
        <span className="analytics-stat-value">{formatMeanScore(stats.meanScore)}</span>
        <span className="muted small">Средняя оценка</span>
      </div>
      <div className="analytics-stat">
        <span className="analytics-stat-value">{stats.friendsCount}</span>
        <span className="muted small">Друзей</span>
      </div>
      {LIST_STATUSES.map((status) => (
        <div key={status} className="analytics-stat">
          <span className="analytics-stat-value">{stats.byStatus[status]}</span>
          <span className="muted small">{LIST_STATUS_LABELS[status]}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Честная заглушка закрытого раздела: замок, причина и что можно сделать.
 * Данных нет и не показываем — только объяснение приватности.
 */
export function ClosedSection({ visibility }: { visibility: Visibility }) {
  return (
    <div className="social-closed" role="status">
      <span className="social-closed-lock" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none"
          stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
          strokeLinejoin="round">
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </svg>
      </span>
      <span className="social-closed-text">
        <strong>Раздел закрыт</strong>
        <span className="muted small">
          {closedSectionText(visibility)}
          {visibility === 'friends'
            ? ' Добавьте участника в друзья, чтобы увидеть раздел.'
            : ''}
        </span>
      </span>
    </div>
  );
}
