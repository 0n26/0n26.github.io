// Контрол списка на странице тайтла (0N2-94): статус, прогресс серий,
// оценка и удаление. Живёт на странице рядом с информацией, не в плеере.
import { useEffect, useState } from 'preact/hooks';
import {
  LIST_STATUSES, LIST_STATUS_LABELS, clampEpisodes, deleteMyListEntry,
  fetchMyListEntry, isListStatus, normalizeScore, putMyListEntry,
  socialErrorMessage,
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
  ...Array.from({ length: 10 }, (_, i) => ({
    value: String(i + 1),
    label: `${i + 1} / 10`,
  })),
];

export function ListControl({ shikimoriId, episodesTotal }: {
  shikimoriId: number;
  episodesTotal?: number | null;
}) {
  const [entry, setEntry] = useState<ListEntry | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [episodesInput, setEpisodesInput] = useState('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setError('');
    fetchMyListEntry(shikimoriId)
      .then((data) => {
        if (cancelled) return;
        setEntry(data);
        setEpisodesInput(String(data?.episodes ?? 0));
      })
      .catch((e) => { if (!cancelled) setError(socialErrorMessage(e)); })
      .finally(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, [shikimoriId]);

  const save = async (patch: ListEntryPatch, success: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await putMyListEntry(shikimoriId, patch);
      // Backend мог вернуть пустой entry — тогда собираем из текущего и патча.
      const next: ListEntry = updated ?? {
        shikimoriId,
        status: patch.status ?? entry?.status ?? 'planned',
        episodes: patch.episodes ?? entry?.episodes ?? 0,
        score: patch.score !== undefined ? patch.score : entry?.score ?? null,
        createdAt: entry?.createdAt ?? null,
        updatedAt: entry?.updatedAt ?? null,
      };
      setEntry(next);
      setEpisodesInput(String(next.episodes));
      setNotice(success);
    } catch (e) {
      setError(socialErrorMessage(e));
      setEpisodesInput(String(entry?.episodes ?? 0));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await deleteMyListEntry(shikimoriId);
      setEntry(null);
      setEpisodesInput('0');
      setNotice('Удалено из списка.');
    } catch (e) {
      setError(socialErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const onStatus = (value: string) => {
    if (value === NOT_IN_LIST) {
      if (entry) void remove();
      return;
    }
    if (!isListStatus(value)) return;
    const status: ListStatus = value;
    void save(
      entry ? { status } : { status, episodes: clampEpisodes(episodesInput) },
      `Статус: ${LIST_STATUS_LABELS[status]}.`,
    );
  };

  const commitEpisodes = (raw: string) => {
    if (!entry) return;
    let episodes = clampEpisodes(raw);
    if (episodesTotal && episodesTotal > 0) episodes = Math.min(episodes, episodesTotal);
    setEpisodesInput(String(episodes));
    if (episodes !== entry.episodes) {
      void save({ episodes }, `Прогресс: ${episodes} сер.`);
    }
  };

  const stepEpisodes = (delta: number) => {
    if (!entry) return;
    commitEpisodes(String(entry.episodes + delta));
  };

  const onScore = (value: string) => {
    if (!entry) return;
    const score = value === NOT_IN_LIST ? null : normalizeScore(value);
    void save({ score }, score ? `Оценка: ${score}/10.` : 'Оценка убрана.');
  };

  return (
    <section id="my-list" tabIndex={-1} className="card list-control title-anchor"
      aria-labelledby="list-control-title" data-testid="list-control">
      <h2 id="list-control-title" className="card-title">Мой список</h2>
      {!loaded ? (
        // Резерв высоты готовой строки полей: ответ списка не сдвигает
        // плеер под карточкой.
        <p className="muted list-control-loading" role="status">Загружаем список…</p>
      ) : (
        <>
          <div className="list-control-row">
            <AppSelect
              label="Статус"
              items={statusItems}
              value={entry?.status ?? NOT_IN_LIST}
              onValueChange={onStatus}
              disabled={busy}
              testId="list-status-select"
            />
            {entry ? (
              <>
                <div className="field list-control-episodes">
                  <label className="field-label" htmlFor="list-episodes">
                    Просмотрено серий{episodesTotal ? ` из ${episodesTotal}` : ''}
                  </label>
                  <span className="episodes-stepper">
                    <button type="button" className="btn btn-ghost btn-small"
                      disabled={busy || entry.episodes <= 0}
                      aria-label="Уменьшить прогресс на одну серию"
                      onClick={() => stepEpisodes(-1)}>
                      −
                    </button>
                    <input
                      id="list-episodes"
                      className="input episodes-input"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={episodesTotal ?? undefined}
                      value={episodesInput}
                      disabled={busy}
                      onInput={(e) => setEpisodesInput((e.target as HTMLInputElement).value)}
                      onBlur={(e) => commitEpisodes((e.target as HTMLInputElement).value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          commitEpisodes((e.target as HTMLInputElement).value);
                        }
                      }}
                    />
                    <button type="button" className="btn btn-ghost btn-small"
                      disabled={busy || (episodesTotal !== null && episodesTotal !== undefined
                        && episodesTotal > 0 && entry.episodes >= episodesTotal)}
                      aria-label="Увеличить прогресс на одну серию"
                      onClick={() => stepEpisodes(1)}>
                      +
                    </button>
                  </span>
                </div>
                <AppSelect
                  label="Оценка"
                  items={scoreItems}
                  value={entry.score ? String(entry.score) : NOT_IN_LIST}
                  onValueChange={onScore}
                  disabled={busy}
                  testId="list-score-select"
                />
                <button type="button" className="btn btn-ghost btn-danger list-control-remove"
                  disabled={busy} onClick={() => void remove()}>
                  {busy ? 'Сохраняем…' : 'Удалить из списка'}
                </button>
              </>
            ) : (
              <p className="muted small list-control-hint">
                Выберите статус, чтобы добавить тайтл в свой список.
              </p>
            )}
          </div>
          {error ? <p className="alert" role="alert">{error}</p> : null}
          {notice && !error ? (
            <p className="muted small list-control-notice" role="status">{notice}</p>
          ) : null}
        </>
      )}
    </section>
  );
}
