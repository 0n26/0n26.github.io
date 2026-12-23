import { useEffect, useMemo, useState } from 'preact/hooks';
import { apiRequest } from '../app/api';
import {
  ROADMAP, ROADMAP_SOURCE_LABEL, ROADMAP_STATUS_LABEL, areaLiveStatus,
  areaProgress, linearUrl, mergeRoadmapLive, roadmapProgress,
  type RoadmapArea, type RoadmapLive, type RoadmapStatus,
} from '../app/roadmap';

const STATUS_ORDER: RoadmapStatus[] = ['done', 'beta', 'active', 'planned', 'idea'];

function ProgressBar({ percent, label }: { percent: number; label: string }) {
  return (
    <div
      className="roadmap-progress"
      role="img"
      aria-label={`${label}: ${percent}%`}
    >
      <span style={{ width: `${percent}%` }} />
    </div>
  );
}

function AreaCard({ area, status, query, live }: {
  area: RoadmapArea;
  status: RoadmapStatus | 'all';
  query: string;
  live: RoadmapLive | null;
}) {
  const liveStatus = areaLiveStatus(area, live);
  const progress = areaProgress(area);
  const needle = query.trim().toLowerCase();
  const stages = area.stages
    .map((stage) => ({
      ...stage,
      tasks: stage.tasks.filter((task) =>
        (status === 'all' || task.status === status)
        && (!needle || `${task.title} ${task.note ?? ''}`.toLowerCase().includes(needle))),
    }))
    .filter((stage) => stage.tasks.length > 0);
  if (!stages.length) return null;
  return (
    <section className="card roadmap-area" aria-labelledby={`roadmap-${area.id}`}>
      <div className="roadmap-area-head">
        <h2 id={`roadmap-${area.id}`} className="card-title">
          {area.title}
          {liveStatus ? (
            <>
              {' '}
              <span className={`roadmap-badge roadmap-badge-${liveStatus}`}>
                {ROADMAP_STATUS_LABEL[liveStatus]}
              </span>
            </>
          ) : null}
        </h2>
        <span className="roadmap-percent">{progress.percent}%</span>
      </div>
      <p className="muted">{area.summary}</p>
      <ProgressBar percent={progress.percent} label={`Прогресс области ${area.title}`} />
      <p className="hint">
        Готово {progress.done} из {progress.total}
        {progress.beta ? `, в beta ${progress.beta}` : ''}
        {progress.active ? `, в работе ${progress.active}` : ''}
        {' · '}
        <a href={linearUrl(area.linear)} target="_blank" rel="noreferrer">
          {area.linear}
        </a>
      </p>
      {stages.map((stage) => (
        <div key={stage.title} className="roadmap-stage">
          <h3>{stage.title}</h3>
          <p className="hint">{stage.goal}</p>
          <ul className="roadmap-tasks">
            {stage.tasks.map((task) => (
              <li key={task.title} className="roadmap-task">
                <span className={`roadmap-badge roadmap-badge-${task.status}`}>
                  {ROADMAP_STATUS_LABEL[task.status]}
                </span>
                <span>
                  {task.title}
                  {task.note ? <span className="hint"> {task.note}</span> : null}
                  {task.linear ? (
                    <>
                      {' '}
                      <a href={linearUrl(task.linear)} target="_blank" rel="noreferrer">
                        {task.linear}
                      </a>
                    </>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <details className="roadmap-details">
        <summary>Решения и открытые вопросы</summary>
        <h3>Решения</h3>
        <ul>
          {area.decisions.map((decision) => <li key={decision}>{decision}</li>)}
        </ul>
        <h3>Открытые вопросы</h3>
        <ul>
          {area.openQuestions.map((question) => <li key={question}>{question}</li>)}
        </ul>
      </details>
    </section>
  );
}

export function RoadmapPage() {
  const [status, setStatus] = useState<RoadmapStatus | 'all'>('all');
  const [query, setQuery] = useState('');
  const [live, setLive] = useState<RoadmapLive | null>(null);
  useEffect(() => {
    let cancelled = false;
    const load = (attempt: number) => {
      apiRequest<RoadmapLive>('/api/roadmap', { timeoutMs: 8000 })
        .then((data) => {
          if (cancelled) return;
          setLive(data);
          // Холодный изолят backend может отдать fallback: один повтор
          // обычно попадает в прогретый кэш источника.
          if (data.source === 'fallback' && attempt < 2) {
            setTimeout(() => load(attempt + 1), 1500);
          }
        })
        .catch(() => { /* offline или backend недоступен: снимок ниже честный */ });
    };
    load(0);
    return () => { cancelled = true; };
  }, []);
  const data = useMemo(() => mergeRoadmapLive(ROADMAP, live), [live]);
  const total = useMemo(() => roadmapProgress(data), [data]);
  const visibleAreas = data.areas.filter((area) =>
    area.stages.some((stage) => stage.tasks.some((task) =>
      (status === 'all' || task.status === status)
      && (!query.trim()
        || `${task.title} ${task.note ?? ''}`.toLowerCase().includes(query.trim().toLowerCase())))));

  return (
    <main className="container page">
      <h1 className="display-title">Roadmap AnHub</h1>
      <p className="muted roadmap-lead">
        План всего проекта по областям: что готово, что проверяется в beta,
        что в работе и что дальше. Достижения здесь один раздел из десяти.
        Статусы и версии страница берёт сама из трекера и каналов релиза,
        прогресс пересчитывается автоматически.
      </p>
      <section className="card roadmap-summary" aria-label="Общий прогресс проекта">
        <div className="roadmap-area-head">
          <h2 className="card-title">Проект целиком</h2>
          <span className="roadmap-percent">{total.percent}%</span>
        </div>
        <ProgressBar percent={total.percent} label="Общий прогресс проекта" />
        <p className="hint">
          Задач {total.total}: готово {total.done}, в beta {total.beta},
          в работе {total.active}, запланировано {total.planned}, идей {total.idea}.
          Production {data.productionVersion}
          {live?.versions.beta ? `, beta ${live.versions.beta.version}` : ''}.
          {live
            ? ` Обновлено ${new Date(live.generatedAt).toLocaleString('ru-RU')}, ${ROADMAP_SOURCE_LABEL[live.source]}${live.stale ? ', данные могут устареть' : ''}.`
            : ` Снимок на ${ROADMAP.updatedAt}, живые статусы загружаются.`}
          {' '}Beta считается почти готовой, работа наполовину.
        </p>
        <div className="roadmap-filters" role="group" aria-label="Фильтр по статусу">
          <button
            type="button"
            className={status === 'all' ? 'btn btn-primary' : 'btn btn-ghost'}
            aria-pressed={status === 'all'}
            onClick={() => setStatus('all')}
          >
            Все
          </button>
          {STATUS_ORDER.map((item) => (
            <button
              key={item}
              type="button"
              className={status === item ? 'btn btn-primary' : 'btn btn-ghost'}
              aria-pressed={status === item}
              onClick={() => setStatus(item)}
            >
              {ROADMAP_STATUS_LABEL[item]} · {total[item]}
            </button>
          ))}
          <label className="roadmap-search">
            <span className="field-label">Поиск по задачам</span>
            <input
              className="input"
              type="search"
              value={query}
              placeholder="Например, озвучки"
              onInput={(event) => setQuery((event.target as HTMLInputElement).value)}
            />
          </label>
        </div>
      </section>
      {visibleAreas.length ? (
        <div className="roadmap-grid">
          {data.areas.map((area) => (
            <AreaCard key={area.id} area={area} status={status} query={query} live={live} />
          ))}
        </div>
      ) : (
        <div className="empty-state" role="status">
          <strong>Ничего не нашлось.</strong>
          <span>Попробуйте другой запрос или сбросьте фильтр статуса.</span>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => { setStatus('all'); setQuery(''); }}
          >
            Показать всё
          </button>
        </div>
      )}
      <p className="hint roadmap-foot">
        Как обновляется: статус задачи меняется в Linear, страница подхватывает
        его сама через backend с кэшем, версии берутся из каналов production
        и beta. Структура плана и решения живут в репозитории, офлайн
        показывается честный снимок.
      </p>
    </main>
  );
}
