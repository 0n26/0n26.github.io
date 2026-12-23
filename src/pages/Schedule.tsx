// Расписание: только ближайшие 7 местных дней от начала сегодня, дни
// недели по локальному времени nextEpisodeAt. Сегодня и завтра открыты,
// остальные дни сворачиваются. Backend отдаёт дни по UTC, ответ
// нормализует и перегруппировывает клиент (src/app/schedule.ts).
import { useEffect, useRef, useState } from 'preact/hooks';
import { getSession } from '../app/api';
import { fetchSchedule, titleName, type ScheduleItem } from '../app/catalog';
import { animePath } from '../app/router';
import {
  episodeTimingLabel, formatScheduleDayDate, formatScheduleTime,
  formatScheduleWeekday, groupByLocalDay, isScheduleDayOpenByDefault,
  nextEpisodeLabel, nextUpcomingId, normalizeScheduleResponse,
  scheduleCountLabel, splitLongRunning,
} from '../app/schedule';
import { ErrorState, LoginRequired, isUnauthorized } from '../ui/States';
import { onDataWake } from '../app/data-events';
import { Poster, useTruncatedTitle } from '../ui/TitleCard';

// Приоритет загрузки только у первых постеров: остальные ленивые и не
// спорят за сеть с тем, что видно сразу.
const PRIORITY_POSTERS = 4;

function ScheduleCard({ item, now, upcomingId, priority }: {
  item: ScheduleItem; now: Date; upcomingId: number | null; priority: boolean;
}) {
  const name = titleName(item.titles);
  const at = new Date(item.nextEpisodeAt);
  const timing = episodeTimingLabel(item, now, upcomingId);
  const isNext = item.shikimoriId === upcomingId;
  const isPast = timing === 'вышла';
  const { nameRef, showFullTitle, measureName, dismissName } = useTruncatedTitle();
  return (
    <a
      className={`schedule-row${isNext ? ' is-next' : ''}${isPast ? ' is-past' : ''}`}
      href={animePath(item.shikimoriId)}
      onMouseEnter={measureName}
      onFocus={measureName}
      onKeyDown={dismissName}
    >
      <span className="schedule-poster">
        <Poster url={item.posterUrl} name={name} priority={priority} decorative />
      </span>
      <span className="schedule-main">
        <span
          className={`schedule-name-wrap${showFullTitle ? ' is-truncated' : ''}`}
          data-full-title={showFullTitle ? name : undefined}
        >
          <span ref={nameRef} className="schedule-name">{name}</span>
        </span>
        <span className="schedule-meta">
          <time dateTime={item.nextEpisodeAt}>{formatScheduleTime(at)}</time>
          {' · '}{nextEpisodeLabel(item)}
          {item.voices && item.voices.length > 0 ? (
            <>
              {' · '}
              <span aria-label={`Озвучки: ${item.voices.map((v) => v.name).join(', ')}`}>
                {item.voices[0].name}
                {item.voices.length > 1 ? ` +${item.voices.length - 1}` : ''}
              </span>
            </>
          ) : null}
        </span>
        <span className="schedule-timing">{timing}</span>
      </span>
    </a>
  );
}

function ScheduleGrid({ items, now, upcomingId, priorityIds }: {
  items: ScheduleItem[]; now: Date; upcomingId: number | null;
  priorityIds: ReadonlySet<number>;
}) {
  return (
    <ul className="schedule-list">
      {items.map((item) => (
        <li key={item.shikimoriId} className="schedule-item">
          <ScheduleCard
            item={item}
            now={now}
            upcomingId={upcomingId}
            priority={priorityIds.has(item.shikimoriId)}
          />
        </li>
      ))}
    </ul>
  );
}

// Скелетон той же геометрии, что и расписание: заголовки двух открытых
// дней и карточки фиксированной высоты, загрузка не сдвигает страницу.
function ScheduleSkeleton({ now }: { now: Date }) {
  return (
    <div aria-busy="true">
      <span className="sr-only" role="status">Загружаем расписание…</span>
      {[0, 1].map((offset) => {
        const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
        return (
          <section key={offset} className="schedule-day" aria-hidden="true">
            <h2 className="section-title schedule-day-title">
              <span className="schedule-day-toggle is-skeleton">
                <span className="schedule-day-name">
                  {offset === 0 ? 'Сегодня' : 'Завтра'}
                  <span className="schedule-day-date">{formatScheduleDayDate(date)}</span>
                </span>
              </span>
            </h2>
            <ul className="schedule-list">
              {[0, 1, 2].map((slot) => (
                <li key={slot} className="schedule-item">
                  <span className="schedule-row schedule-skeleton-card">
                    <span className="schedule-poster schedule-skeleton-block" />
                    <span className="schedule-main">
                      <span className="schedule-skeleton-line is-name" />
                      <span className="schedule-skeleton-line is-meta" />
                      <span className="schedule-skeleton-line is-timing" />
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function SchedulePage() {
  const [items, setItems] = useState<ScheduleItem[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [now, setNow] = useState(() => new Date());
  const [openDays, setOpenDays] = useState<ReadonlySet<number>>(
    () => new Set([0, 1].filter(isScheduleDayOpenByDefault)),
  );
  const hasSession = Boolean(getSession());
  // Токен запроса: повторная загрузка не даёт старому ответу перезаписать
  // новый, гонка повторов не воскрешает устаревшее расписание.
  const requestToken = useRef(0);

  const load = async () => {
    const token = ++requestToken.current;
    setError(null);
    try {
      const data = await fetchSchedule();
      if (requestToken.current !== token) return;
      setItems(normalizeScheduleResponse(data));
      setNow(new Date());
    } catch (e) {
      if (requestToken.current === token) setError(e);
    }
  };

  useEffect(() => {
    if (hasSession) void load();
    return () => { requestToken.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSession]);

  // Возврат на вкладку или сети тихо перечитывает расписание без refresh.
  useEffect(() => {
    if (!hasSession) return;
    return onDataWake(() => void load(), 120_000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSession]);

  // «Вышла» и «через N мин» не устаревают на открытой странице.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  if (!hasSession || isUnauthorized(error)) {
    return (
      <main className="container page">
        <h1 className="page-title">Расписание</h1>
        <LoginRequired returnTo="/schedule" what="Расписание" />
      </main>
    );
  }

  const groups = items ? groupByLocalDay(items, now) : null;
  const visibleItems = groups ? [...groups.values()].flat() : [];
  const upcomingId = nextUpcomingId(visibleItems, now);
  // Неделя начинается с сегодняшнего дня: ближайшее первым.
  const days = Array.from({ length: 7 }, (_, offset) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const weekday = ((date.getDay() + 6) % 7) + 1;
    return { offset, date, items: groups?.get(weekday) ?? [] };
  });
  const priorityIds = new Set(
    days.filter((day) => isScheduleDayOpenByDefault(day.offset))
      .flatMap((day) => day.items)
      .slice(0, PRIORITY_POSTERS)
      .map((item) => item.shikimoriId),
  );

  const toggleDay = (offset: number) => {
    setOpenDays((current) => {
      const next = new Set(current);
      if (next.has(offset)) next.delete(offset);
      else next.add(offset);
      return next;
    });
  };

  return (
    <main className="container page">
      <h1 className="page-title">Расписание</h1>
      <p className="muted">Следующие серии по вашему местному времени.</p>

      {error && !items ? (
        <ErrorState error={error} onRetry={() => void load()} />
      ) : !groups ? (
        <ScheduleSkeleton now={now} />
      ) : visibleItems.length === 0 ? (
        <div className="empty-state tall" role="status">
          <strong>Расписание пока пустое.</strong>
          <span>Здесь появятся онгоинги с датой следующей серии.</span>
          <a className="btn btn-primary" href="/">В каталог</a>
        </div>
      ) : (
        days.map(({ offset, date, items: dayItems }) => {
          const open = openDays.has(offset);
          const { regular, longRunning } = splitLongRunning(dayItems);
          const dayLabel = offset === 0
            ? 'Сегодня'
            : offset === 1 ? 'Завтра' : formatScheduleWeekday(date);
          return (
            <section key={offset} className="schedule-day">
              <h2 className="section-title schedule-day-title">
                <button
                  type="button"
                  className="schedule-day-toggle"
                  aria-expanded={open}
                  aria-controls={`schedule-day-panel-${offset}`}
                  onClick={() => toggleDay(offset)}
                >
                  <span className="schedule-day-name">
                    {dayLabel}
                    <span className="schedule-day-date">{formatScheduleDayDate(date)}</span>
                  </span>
                  <span className="schedule-day-count">
                    {scheduleCountLabel(dayItems.length)}
                  </span>
                  <span className="schedule-day-chevron" aria-hidden="true" />
                </button>
              </h2>
              <div id={`schedule-day-panel-${offset}`} hidden={!open}>
                  {dayItems.length === 0 ? (
                    <p className="schedule-day-empty">Новых серий не ожидается.</p>
                  ) : (
                    <>
                      {regular.length > 0 ? (
                        <ScheduleGrid
                          items={regular}
                          now={now}
                          upcomingId={upcomingId}
                          priorityIds={priorityIds}
                        />
                      ) : null}
                      {longRunning.length > 0 ? (
                        <>
                          {regular.length > 0 ? (
                            <h3 className="schedule-long-title">Длинные сериалы</h3>
                          ) : null}
                          <ScheduleGrid
                            items={longRunning}
                            now={now}
                            upcomingId={upcomingId}
                            priorityIds={priorityIds}
                          />
                        </>
                      ) : null}
                    </>
                  )}
              </div>
            </section>
          );
        })
      )}
    </main>
  );
}
