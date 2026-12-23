// Контрол списка на странице тайтла: статус, прогресс серий от плеера, оценка и
// удаление. Правки оптимистичные и сохраняются фоном очередью: контролы
// не блокируются, быстрые нажатия сливаются в один следующий запрос,
// ошибка откатывает к последней серверной записи.
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  LIST_PROGRESS_EVENT, LIST_STATUSES, LIST_STATUS_LABELS, applyListPatch,
  deleteMyListEntry, fetchMyListEntry, isListStatus, mergeListPatch,
  normalizeScore, putMyListEntry, socialErrorMessage,
  type ListEntry, type ListEntryPatch, type ListStatus,
} from '../app/list-entry';
import { AppSelect } from './overlays/Select';

const NOT_IN_LIST = 'none';
const statusItems = [
  { value: NOT_IN_LIST, label: 'Не в списке' },
  ...LIST_STATUSES.map((status) => ({ value: status, label: LIST_STATUS_LABELS[status] })),
];
const scoreItems = [
  { value: NOT_IN_LIST, label: 'Без оценки' },
  ...Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: `${i + 1} / 10` })),
];

type Op = { id: number; kind: 'put'; patch: ListEntryPatch } | { id: number; kind: 'delete' };

export function ListControl({ shikimoriId, episodesTotal }: {
  shikimoriId: number;
  episodesTotal?: number | null;
}) {
  const [entry, setEntry] = useState<ListEntry | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState('');
  const entryRef = useRef<ListEntry | null>(null);
  const serverRef = useRef<ListEntry | null>(null);
  const opsRef = useRef<Op[]>([]);
  const runningRef = useRef(false);
  const aliveRef = useRef(true);
  const titleRef = useRef(shikimoriId);
  titleRef.current = shikimoriId;

  const show = (next: ListEntry | null) => {
    entryRef.current = next;
    setEntry(next);
  };

  useEffect(() => {
    aliveRef.current = true;
    let cancelled = false;
    setLoaded(false);
    setError('');
    fetchMyListEntry(shikimoriId)
      .then((data) => {
        if (cancelled) return;
        serverRef.current = data;
        show(data);
      })
      .catch((e) => { if (!cancelled) setError(socialErrorMessage(e)); })
      .finally(() => { if (!cancelled) setLoaded(true); });
    const onProgress = (event: Event) => {
      const detail = (event as CustomEvent<ListEntry>).detail;
      if (!detail || detail.shikimoriId !== shikimoriId) return;
      serverRef.current = detail;
      if (!opsRef.current.length) show(detail);
    };
    window.addEventListener(LIST_PROGRESS_EVENT, onProgress);
    return () => {
      cancelled = true;
      aliveRef.current = false;
      window.removeEventListener(LIST_PROGRESS_EVENT, onProgress);
    };
    // show стабильна по смыслу: пишет только refs и setState.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shikimoriId]);

  const pump = async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setSaveState('saving');
    while (opsRef.current.length) {
      const op = opsRef.current.shift()!;
      try {
        if (op.kind === 'delete') {
          await deleteMyListEntry(op.id);
          if (op.id === titleRef.current) serverRef.current = null;
        } else {
          const updated = await putMyListEntry(op.id, op.patch);
          if (op.id === titleRef.current) {
            serverRef.current = updated
              ?? applyListPatch(serverRef.current, op.patch, op.id);
          }
        }
      } catch (e) {
        // Дальнейшие правки этого тайтла строились на неподтверждённом
        // состоянии: его очередь сбрасывается, экран возвращается к
        // серверной записи. Правки другого тайтла не трогаем.
        opsRef.current = opsRef.current.filter((queued) => queued.id !== op.id);
        if (aliveRef.current && op.id === titleRef.current) {
          show(serverRef.current);
          setError(socialErrorMessage(e));
          setSaveState('idle');
        }
        if (!opsRef.current.length) {
          runningRef.current = false;
          if (aliveRef.current && op.id !== titleRef.current) setSaveState('idle');
          return;
        }
      }
    }
    runningRef.current = false;
    if (!aliveRef.current) return;
    // Сервер мог нормализовать значения: без ожидающих правок экран
    // синхронизируется с подтверждённой записью.
    if (JSON.stringify(entryRef.current) !== JSON.stringify(serverRef.current)) {
      show(serverRef.current);
    }
    setSaveState('saved');
  };

  const enqueue = (op: Op) => {
    setError('');
    const last = opsRef.current[opsRef.current.length - 1];
    if (op.kind === 'put' && last?.kind === 'put' && last.id === op.id) {
      last.patch = mergeListPatch(last.patch, op.patch);
    } else {
      opsRef.current.push(op);
    }
    void pump();
  };

  const save = (patch: ListEntryPatch) => {
    show(applyListPatch(entryRef.current, patch, shikimoriId));
    enqueue({ id: shikimoriId, kind: 'put', patch });
  };

  const remove = () => {
    show(null);
    enqueue({ id: shikimoriId, kind: 'delete' });
  };

  const onStatus = (value: string) => {
    if (value === NOT_IN_LIST) {
      if (entryRef.current) remove();
      return;
    }
    if (!isListStatus(value)) return;
    const status: ListStatus = value;
    save({ status });
  };


  const onScore = (value: string) => {
    if (!entryRef.current) return;
    save({ score: value === NOT_IN_LIST ? null : normalizeScore(value) });
  };

  return (
    <section id="my-list" tabIndex={-1} className="card list-control title-anchor"
      aria-labelledby="list-control-title" data-testid="list-control">
      <h2 id="list-control-title" className="card-title">Мой список</h2>
      {!loaded ? (
        <p className="muted list-control-loading" role="status">Загружаем список…</p>
      ) : (
        <>
          {entry ? (
            <div className="list-control-summary">
              <p className="list-control-status-line">
                {LIST_STATUS_LABELS[entry.status]}
                {episodesTotal ? ` · ${entry.episodes}/${episodesTotal}` : ''}
              </p>
              {episodesTotal ? (
                <div className="list-progress-bar" role="progressbar"
                  aria-valuemin={0} aria-valuemax={episodesTotal} aria-valuenow={entry.episodes}
                  aria-label={`Просмотрено ${entry.episodes} из ${episodesTotal} серий`}>
                  <span style={{ width: `${Math.min(100, (entry.episodes / episodesTotal) * 100)}%` }} />
                </div>
              ) : null}
              <p className="muted small list-control-score-line">
                {entry.score ? `Личная оценка · ${entry.score}/10` : 'Личная оценка не поставлена'}
              </p>
            </div>
          ) : null}
          <div className="list-control-row">
            <AppSelect
              label="Статус"
              items={statusItems}
              value={entry?.status ?? NOT_IN_LIST}
              onValueChange={onStatus}
              testId="list-status-select"
            />
            {entry ? (
              <>
                <div className="field list-control-episodes" data-testid="list-progress">
                  <span className="field-label">Просмотрено серий</span>
                  <strong className="list-progress-value">
                    {entry.episodes}{episodesTotal ? ` из ${episodesTotal}` : ''}
                  </strong>
                  <span className="muted small">Прогресс ставит плеер на 85% серии.</span>
                </div>
                <AppSelect
                  label="Оценка"
                  items={scoreItems}
                  value={entry.score ? String(entry.score) : NOT_IN_LIST}
                  onValueChange={onScore}
                  testId="list-score-select"
                />
                <button type="button" className="btn btn-ghost btn-danger list-control-remove"
                  onClick={remove}>
                  Удалить из списка
                </button>
              </>
            ) : (
              <p className="muted small list-control-hint">
                Выберите статус, чтобы добавить тайтл в свой список.
              </p>
            )}
          </div>
          {/* Строка состояния зарезервирована всегда: сохранение и его
              итог не сдвигают плеер и не дублируют значения полей. */}
          <p className="muted small list-control-notice" aria-hidden="true">
            {saveState === 'saving' ? 'Сохраняем…'
              : saveState === 'saved' ? 'Сохранено' : ' '}
          </p>
          <span className="sr-only" role="status">
            {saveState === 'saved' ? 'Изменения списка сохранены.' : ''}
          </span>
          {error ? <p className="alert" role="alert">{error}</p> : null}
        </>
      )}
    </section>
  );
}
