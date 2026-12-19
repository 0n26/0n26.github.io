// Расписание (0N2-18): дни недели по локальному времени nextEpisodeAt,
// сегодня подсвечен. Backend отдаёт дни по UTC — перегруппировываем сами.
import { useEffect, useState } from 'preact/hooks';
import { getSession } from '../app/api';
import {
  fetchSchedule, sourceLabel, titleName, type ScheduleItem,
} from '../app/catalog';
import { animePath } from '../app/router';
import { ErrorState, LoginRequired, isUnauthorized } from '../ui/States';
import { Poster } from '../ui/TitleCard';

const DAY_NAMES = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];

/** JS getDay: 0=воскресенье; приводим к 1=понедельник..7=воскресенье. */
function localDay(date: Date): number {
  return ((date.getDay() + 6) % 7) + 1;
}

export function groupByLocalDay(items: ScheduleItem[]): Map<number, ScheduleItem[]> {
  const groups = new Map<number, ScheduleItem[]>();
  for (const item of items) {
    const date = new Date(item.nextEpisodeAt);
    if (Number.isNaN(date.getTime())) continue;
    const day = localDay(date);
    const list = groups.get(day) ?? [];
    list.push(item);
    groups.set(day, list);
  }
  for (const list of groups.values()) {
    list.sort((a, b) => a.nextEpisodeAt.localeCompare(b.nextEpisodeAt));
  }
  return groups;
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

export function SchedulePage() {
  const [items, setItems] = useState<ScheduleItem[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const hasSession = Boolean(getSession());
  const today = localDay(new Date());

  const load = async () => {
    setError(null);
    try {
      const data = await fetchSchedule();
      setItems(data.days.flatMap((d) => d.items));
    } catch (e) {
      setError(e);
    }
  };

  useEffect(() => {
    if (hasSession) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSession]);

  if (!hasSession || isUnauthorized(error)) {
    return (
      <main className="container page">
        <h1 className="page-title">Расписание</h1>
        <LoginRequired returnTo="/schedule" what="Расписание" />
      </main>
    );
  }

  const groups = items ? groupByLocalDay(items) : null;
  // Неделя начинается с сегодняшнего дня: ближайшее — первым.
  const dayOrder = Array.from({ length: 7 }, (_, i) => ((today - 1 + i) % 7) + 1);

  return (
    <main className="container page">
      <h1 className="page-title">Расписание</h1>
      <p className="muted">Выход следующих серий по вашему местному времени.</p>

      {error && !items ? (
        <ErrorState error={error} onRetry={() => void load()} />
      ) : !groups ? (
        <p className="muted" role="status">Загружаем расписание…</p>
      ) : items && items.length === 0 ? (
        <div className="empty-state tall" role="status">
          <strong>Расписание пока пустое.</strong>
          <span>Здесь появятся онгоинги с известной датой следующей серии.</span>
          <a className="btn btn-primary" href="/">В каталог</a>
        </div>
      ) : (
        dayOrder.map((day) => {
          const dayItems = groups.get(day) ?? [];
          return (
            <section
              key={day}
              className={day === today ? 'schedule-day today' : 'schedule-day'}
              aria-labelledby={`schedule-day-${day}`}
            >
              <h2 id={`schedule-day-${day}`} className="section-title">
                {DAY_NAMES[day - 1]}
                {day === today ? <span className="badge badge-today">сегодня</span> : null}
              </h2>
              {dayItems.length === 0 ? (
                <p className="muted small">Новых серий не ожидается.</p>
              ) : (
                <ul className="schedule-list">
                  {dayItems.map((item) => {
                    const name = titleName(item.titles);
                    const next = item.episodesAired !== null ? item.episodesAired + 1 : null;
                    return (
                      <li key={item.shikimoriId}>
                        <a className="schedule-row" href={animePath(item.shikimoriId)}>
                          <span className="schedule-poster">
                            <Poster url={item.posterUrl} name={name} />
                          </span>
                          <span className="schedule-main">
                            <span className="schedule-name">{name}</span>
                            <span className="muted small">
                              {next ? `Серия ${next}` : 'Следующая серия'}
                              {item.episodes ? ` из ${item.episodes}` : ''}
                              {' · '}{formatWhen(item.nextEpisodeAt)}
                            </span>
                            <span className="badge-row">
                              {[...new Set(item.releases.map((r) => r.source))].map((s) => (
                                <span key={s} className="badge">{sourceLabel(s)}</span>
                              ))}
                            </span>
                          </span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })
      )}
    </main>
  );
}
