// Расписание: только ближайшие 7 местных дней от начала сегодня, дни
// недели по локальному времени nextEpisodeAt, сегодня подсвечен.
// Backend отдаёт дни по UTC, перегруппировываем и режем окно сами.
import { useEffect, useState } from 'preact/hooks';
import { getSession } from '../app/api';
import {
  fetchSchedule, titleName, visibleDubLabels, type ScheduleItem,
} from '../app/catalog';
import { animePath } from '../app/router';
import { groupByLocalDay, nextEpisodeLabel } from '../app/schedule';
import { ErrorState, LoginRequired, isUnauthorized } from '../ui/States';
import { Poster } from '../ui/TitleCard';

const DAY_NAMES = 'Понедельник Вторник Среда Четверг Пятница Суббота Воскресенье'.split(' ');


export function SchedulePage() {
  const [items, setItems] = useState<ScheduleItem[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const hasSession = Boolean(getSession());
  const now = new Date();
  const today = ((now.getDay() + 6) % 7) + 1;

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

  const groups = items ? groupByLocalDay(items, now) : null;
  // Неделя начинается с сегодняшнего дня: ближайшее первым.
  const dayOrder = Array.from({ length: 7 }, (_, i) => ((today - 1 + i) % 7) + 1);

  return (
    <main className="container page">
      <h1 className="page-title">Расписание</h1>
      <p className="muted">Следующие серии по вашему местному времени.</p>

      {error && !items ? (
        <ErrorState error={error} onRetry={() => void load()} />
      ) : !groups ? (
        <p className="muted" role="status">Загружаем расписание…</p>
      ) : groups.size === 0 ? (
        <div className="empty-state tall" role="status">
          <strong>Расписание пока пустое.</strong>
          <span>Здесь появятся онгоинги с датой следующей серии.</span>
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
                    return (
                      <li key={item.shikimoriId}>
                        <a className="schedule-row" href={animePath(item.shikimoriId)}>
                          <span className="schedule-poster">
                            <Poster url={item.posterUrl} name={name} />
                          </span>
                          <span className="schedule-main">
                            <span className="schedule-name">{name}</span>
                            <span className="muted small">
                              {nextEpisodeLabel(item)}
                              {' · '}{new Intl.DateTimeFormat('ru-RU', {
                                day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
                              }).format(new Date(item.nextEpisodeAt))}
                            </span>
                            <span className="badge-row">
                              {visibleDubLabels(item.releases).slice(0, 2).map((dub) => (
                                <span key={dub} className="badge badge-dub">{dub}</span>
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
