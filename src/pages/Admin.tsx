// Разделы админки AnHub: обзор, каталог (+ хранилище и скрытый каталог
// 18+), люди, система. Очередь матчинга — AdminMatching.tsx, оболочка и
// матрица ролей — AdminShell.tsx + app/admin.ts. Данные:
// /api/admin/overview|catalog|catalog/hidden|people|system|storage.
//
// Плотный dashboard без hero: сразу рабочее пространство. Отсутствующее
// поле backend (null) показывается прочерком и словами «нет данных»,
// настоящий 0 — нулём; недоступный блок отличается от пустого.
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { Role, User } from '../app/api';
import {
  HIDDEN_CATALOG_FILTERS,
  ROLES, adminErrorMessage, canChangeRoles, canManageHiddenCatalog, canManageInvites,
  canRebuildCatalog,
  fetchAdminCatalog, fetchAdminOverview, fetchAdminPeople, fetchAdminStorage,
  fetchAdminSystem, fetchHiddenCatalog, fetchVoiceRegistry, hiddenCatalogActions,
  hiddenCatalogStateLabel, hiddenCatalogTitle, normalizeRole, overviewHealth,
  overviewProblemBadges,
  personDisplayName, rebuildCatalog, roleLabel, setHiddenCatalogOverride,
  systemProblemBadges, updatePersonRole,
  type AdminCatalog, type AdminCloudflare, type AdminOverview, type AdminPeople,
  type AdminPerson, type AdminStorage, type AdminSystem,
  type AdminVoiceRegistryEntry, type Count, type HiddenCatalogFilter,
  type HiddenCatalogItem, type HiddenCatalogOverride, type HiddenCatalogPage,
} from '../app/admin';
import { publishAdminBadges } from '../app/admin-badges';
import {
  COMPLETENESS_LABELS,
  formatAge, formatBytes, formatCount, formatDateTime, formatPercent, percentOfLimit,
  providerLabel, successRate,
  type CatalogAnalytics,
} from '../app/analytics';
import { statusLabel, typeLabel } from '../app/catalog';
import { sourceLabel } from '../app/catalog-admin';
import { InvitesPanel } from '../ui/InvitesPanel';
import { ErrorState } from '../ui/States';
import { AppDialog } from '../ui/overlays/Dialog';
import { AdminShell } from './AdminShell';

// --- общие кусочки ---

function useLoader<T>(fetcher: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetcherRef.current());
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);
  return { data, setData, error, loading, reload };
}

type StatusLevel = 'ok' | 'warn' | 'error' | 'loading' | 'unknown';

/**
 * Строка состояния раздела: когда данные собраны, всё ли спокойно и
 * обновление. Ошибка обновления при живых данных не прячет данные.
 */
function StatusBar({ generatedAt, loading, error, hasData, level, levelText, onRefresh, testId }: {
  generatedAt: string | null;
  loading: boolean;
  error: unknown;
  hasData: boolean;
  level?: StatusLevel;
  levelText?: string;
  onRefresh: () => void;
  testId: string;
}) {
  const state: StatusLevel = error && hasData ? 'error'
    : loading && !hasData ? 'loading'
      : level ?? (hasData ? 'ok' : 'unknown');
  const text = error && hasData
    ? `Не удалось обновить: ${adminErrorMessage(error)} Показаны прежние данные.`
    : loading && hasData
      ? 'Обновляем…'
      : levelText ?? (hasData ? 'Данные актуальны' : 'Нет данных');
  return (
    <div className="admin-statusbar" data-testid={`${testId}-status`}>
      <p className="admin-status-text" role="status">
        <span className={`admin-status-dot admin-status-${state}`} aria-hidden="true" />
        <span>
          {generatedAt ? <>Обновлено {formatDateTime(generatedAt)} · </> : null}
          {text}
        </span>
      </p>
      <button type="button" className="btn btn-ghost admin-refresh" disabled={loading}
        data-testid={testId} onClick={onRefresh}>
        {loading ? 'Обновляем…' : 'Обновить'}
      </button>
    </div>
  );
}

function Stat({ label, value, hint, tone }: {
  label: string; value: string; hint?: string; tone?: 'warn' | 'bad';
}) {
  return (
    <div className="analytics-stat">
      <span className={`analytics-stat-value${tone ? ` analytics-${tone === 'bad' ? 'bad' : 'warn'}` : ''}`}>
        {value}
      </span>
      <span className="analytics-stat-label">{label}</span>
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

function Block({ title, hint, wide, action, children, testId }: {
  title: string;
  hint?: string;
  wide?: boolean;
  action?: ComponentChildren;
  children: ComponentChildren;
  testId: string;
}) {
  return (
    <section className={`card analytics-block${wide ? ' analytics-block-wide' : ''}`}
      data-testid={testId}>
      <div className="analytics-block-head">
        <div>
          <h2 className="card-title">{title}</h2>
          {hint ? <p className="hint analytics-block-hint">{hint}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Блок не ответил: это не «пусто» и не «ноль». */
function Unavailable({ what }: { what: string }) {
  return (
    <p className="muted" role="status">
      Блок «{what}» недоступен: сервис не ответил. Остальные данные актуальны.
    </p>
  );
}

/** Блока в ответе нет вовсе (старый backend или роль без доступа). */
function NoData({ what }: { what: string }) {
  return <p className="muted" role="status">Нет данных: {what}.</p>;
}

function Loading({ what }: { what: string }) {
  return (
    <div className="admin-loading" role="status" aria-busy="true">
      <p className="muted">Загружаем {what}…</p>
      <div className="admin-skeleton" aria-hidden="true">
        <span /><span /><span />
      </div>
    </div>
  );
}

function Boundaries({ unavailableBlocks, gaps, extra }: {
  unavailableBlocks: string[]; gaps: string[]; extra?: string[];
}) {
  const notes = [...gaps, ...(extra ?? [])];
  if (unavailableBlocks.length === 0 && notes.length === 0) return null;
  return (
    <Block title="Границы данных" testId="admin-gaps" wide>
      {unavailableBlocks.length > 0 ? (
        <p className="alert" role="status">
          Не ответили блоки: {unavailableBlocks.join(', ')}. Их цифры не показаны,
          а не заменены нулями.
        </p>
      ) : null}
      {notes.length > 0 ? (
        <ul className="analytics-list muted small">
          {notes.map((gap) => <li key={gap}>{gap}</li>)}
        </ul>
      ) : null}
    </Block>
  );
}

// --- таблицы: поиск и сортировка ---

type SortValue = string | number | null;

function useTableControls<T>(
  rows: readonly T[],
  searchText: (row: T) => string,
  getters: Record<string, (row: T) => SortValue>,
  initialKey: string,
  initialDir: 1 | -1 = 1,
) {
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState(initialKey);
  const [sortDir, setSortDir] = useState<1 | -1>(initialDir);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? rows.filter((row) => searchText(row).toLowerCase().includes(q))
      : [...rows];
    const get = getters[sortKey];
    if (!get) return filtered;
    return filtered.sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      // Нет данных всегда в конце, в обе стороны сортировки.
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      const cmp = typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : String(va).localeCompare(String(vb), 'ru');
      return cmp * sortDir;
    });
    // getters/searchText — литералы вызывающего, пересчёт по строкам и состоянию.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, query, sortKey, sortDir]);
  const toggle = useCallback((key: string) => {
    if (key === sortKey) setSortDir((dir) => (dir === 1 ? -1 : 1));
    else { setSortKey(key); setSortDir(1); }
  }, [sortKey]);
  return { query, setQuery, visible, sortKey, sortDir, toggle };
}

function TableSearch({ label, value, onInput, testId }: {
  label: string; value: string; onInput: (value: string) => void; testId: string;
}) {
  return (
    <label className="field admin-table-search">
      <span className="field-label">{label}</span>
      <input className="input" type="search" value={value} data-testid={testId}
        placeholder="Фильтр по названию"
        onInput={(e) => onInput((e.target as HTMLInputElement).value)} />
    </label>
  );
}

function SortTh({ label, sortKey, activeKey, dir, onToggle, numeric }: {
  label: string;
  sortKey: string;
  activeKey: string;
  dir: 1 | -1;
  onToggle: (key: string) => void;
  numeric?: boolean;
}) {
  const active = sortKey === activeKey;
  return (
    <th scope="col" className={numeric ? 'num' : undefined}
      aria-sort={active ? (dir === 1 ? 'ascending' : 'descending') : undefined}>
      <button type="button" className={`admin-sort-btn${active ? ' active' : ''}`}
        onClick={() => onToggle(sortKey)}
        aria-label={`Сортировать по столбцу «${label}»${active ? (dir === 1 ? ', сейчас по возрастанию' : ', сейчас по убыванию') : ''}`}>
        {label}
        <span aria-hidden="true">{active ? (dir === 1 ? ' ↑' : ' ↓') : ''}</span>
      </button>
    </th>
  );
}

function confidence(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : `${Math.round(value * 100)}%`;
}

function byRoleHint(byRole: Record<Role, Count>): string {
  return ROLES.map((role) => `${roleLabel(role).toLowerCase()}: ${formatCount(byRole[role])}`)
    .join(' · ');
}

// --- снимок и матчинг (общие для обзора и каталога) ---

const PHASE_MODE_LABELS: Record<string, string> = {
  enumeration: 'перечисление',
  head: 'голова',
  'head-skipped': 'голова без изменений',
};

const SHARD_DATASET_LABELS: Record<string, string> = {
  index: 'Снимок',
  meta: 'Метаданные',
  releases: 'Релизы',
  voicekeys: 'Карта озвучек',
};

/**
 * Цена последней фазы пересборки и наборы шардов: видно, что фаза
 * реально писала и есть ли предыдущее поколение для отката. Старый
 * backend блок не отдаёт, тогда честное «нет данных» вместо нулей.
 */
function PhaseAndShards({ catalog }: { catalog: CatalogAnalytics }) {
  const phase = catalog.snapshot.phase ?? null;
  const shards = catalog.snapshot.shards ?? [];
  if (!phase && shards.length === 0) {
    return (
      <p className="muted small" role="status" data-testid="admin-phase-shards-empty">
        Цена фазы и шарды: нет данных, backend блок ещё не отдаёт.
      </p>
    );
  }
  return (
    <div data-testid="admin-phase-shards">
      <h3 className="admin-subhead">Фаза пересборки и шарды</h3>
      {phase ? (
        <dl className="admin-defs">
          <div>
            <dt>Последняя фаза</dt>
            <dd>
              {PHASE_MODE_LABELS[phase.mode] ?? phase.mode}
              {' · '}{formatDateTime(phase.at)}
              {' · '}проверено {formatCount(phase.checked)},
              без изменений {formatCount(phase.unchanged)},
              изменилось {formatCount(phase.changed)}
            </dd>
          </div>
          <div>
            <dt>Работа фазы</dt>
            <dd>
              новых связок {formatCount(phase.newLinks)},
              перепроверено очереди {formatCount(phase.queueRechecked)},
              метаданных {formatCount(phase.metaFetched)},
              описаний в D1 {formatCount(phase.descriptions)}
            </dd>
          </div>
          <div>
            <dt>Цена фазы</dt>
            <dd>
              KV writes {formatCount(phase.kvWrites)}
              {' · '}подзапросов {formatCount(phase.subrequests)} из 50
            </dd>
          </div>
        </dl>
      ) : null}
      {shards.length > 0 ? (
        <div className="analytics-table-wrap" tabIndex={0} role="region"
          aria-label="Таблица: наборы шардов каталога. Прокручивается по горизонтали">
          <table className="analytics-table" data-testid="admin-shards-table">
            <caption className="sr-only">
              Наборы шардов каталога, legacy-зеркала и предыдущее поколение
            </caption>
            <thead>
              <tr>
                <th scope="col">Набор</th>
                <th scope="col" className="num">Шардов</th>
                <th scope="col" className="num">Записей</th>
                <th scope="col" className="num">Размер шардов</th>
                <th scope="col" className="num">Legacy-зеркало</th>
                <th scope="col">Предыдущее поколение</th>
              </tr>
            </thead>
            <tbody>
              {shards.map((row) => (
                <tr key={row.dataset}>
                  <td>{SHARD_DATASET_LABELS[row.dataset] ?? row.dataset}</td>
                  <td className="num">{formatCount(row.shards)}</td>
                  <td className="num">{formatCount(row.entries)}</td>
                  <td className="num">{formatBytes(row.bytes)}</td>
                  <td className="num">
                    {row.legacyBytes === null ? 'нет или устарело' : formatBytes(row.legacyBytes)}
                  </td>
                  <td>{row.previousGeneration ? 'есть, откат доступен' : 'ещё нет'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="muted small">
        Legacy-зеркала остаются, пока гейт стабильности шардов не пройден:
        все наборы шардированы, полный цикл без fallback и откат предыдущим
        поколением проверен.
      </p>
    </div>
  );
}

function SnapshotStats({ catalog }: { catalog: CatalogAnalytics }) {
  const snapshot = catalog.snapshot;
  if (!snapshot.present) {
    return <p className="muted" role="status">Снимка каталога ещё нет: каталог не собран.</p>;
  }
  const stats = snapshot.stats;
  return (
    <>
      <div className="analytics-stats">
        <Stat label="Карточек" value={formatCount(snapshot.titles)} />
        <Stat label="Релизов в снимке" value={formatCount(snapshot.releases)} />
        <Stat label="Версия снимка" value={String(snapshot.version ?? '—')} />
        <Stat label="Собран" value={formatAge(snapshot.ageSeconds)}
          hint={formatDateTime(snapshot.builtAt)} />
        <Stat label="Карточек без релизов" value={formatCount(snapshot.titlesWithoutReleases)} />
        <Stat label="Деградировавших источников"
          value={formatCount(snapshot.degraded.length)}
          tone={snapshot.degraded.length > 0 ? 'bad' : undefined}
          hint={snapshot.degraded.map(sourceLabel).join(', ') || undefined} />
      </div>
      <dl className="admin-defs">
        <div>
          <dt>Источники снимка</dt>
          <dd>{snapshot.sources.length > 0
            ? snapshot.sources.map(sourceLabel).join(', ')
            : 'нет данных'}</dd>
        </div>
        {stats ? (
          <>
            <div>
              <dt>Последняя фаза пересборки</dt>
              <dd>
                релизов {formatCount(stats.releases)}, связано {formatCount(stats.matched)},
                в очереди {formatCount(stats.queued)}, не связано {formatCount(stats.unmatched)}
              </dd>
            </div>
            <div>
              <dt>Уникальных тайтлов</dt>
              <dd>{formatCount(stats.uniqueTitles)}</dd>
            </div>
            <div>
              <dt>Без метаданных Shikimori</dt>
              <dd>{formatCount(stats.missingMeta)}</dd>
            </div>
            <div>
              <dt>Backlog матчинга</dt>
              <dd>
                {formatCount(stats.backlog)}
                {stats.backlogSource ? ` · ${sourceLabel(stats.backlogSource)}` : ''}
              </dd>
            </div>
          </>
        ) : (
          <div>
            <dt>Статистика фазы пересборки</dt>
            <dd>нет данных</dd>
          </div>
        )}
        <div>
          <dt>По статусам</dt>
          <dd>{snapshot.byStatus.length > 0
            ? snapshot.byStatus
              .map((r) => `${statusLabel(r.key) ?? r.key} — ${formatCount(r.count)}`).join(' · ')
            : 'нет данных'}</dd>
        </div>
        <div>
          <dt>По типам</dt>
          <dd>{snapshot.byType.length > 0
            ? snapshot.byType
              .map((r) => `${typeLabel(r.key) ?? r.key} — ${formatCount(r.count)}`).join(' · ')
            : 'нет данных'}</dd>
        </div>
      </dl>
      <PhaseAndShards catalog={catalog} />
    </>
  );
}

function MatchingSummary({ catalog }: { catalog: CatalogAnalytics }) {
  const { queue, links, quality } = catalog.matching;
  return (
    <>
      <div className="analytics-stats">
        <Stat label="Ожидают проверки" value={formatCount(queue.pending)}
          tone={(queue.pending ?? 0) > 0 ? 'warn' : undefined}
          hint={`всего в очереди ${formatCount(queue.total)}`} />
        <Stat label="Решено в связку" value={formatCount(queue.resolved)} />
        <Stat label="Отклонено" value={formatCount(queue.rejected)} />
        <Stat label="Связок всего" value={formatCount(links.total)}
          hint={`авто ${formatCount(links.auto)} · вручную ${formatCount(links.manual)}`} />
        <Stat label="Тайтлов со связками" value={formatCount(links.distinctTitles)} />
        <Stat label="Средняя уверенность" value={confidence(links.avgConfidence)} />
        {quality ? (
          <>
            <Stat label="Связано из известных релизов" value={formatPercent(quality.linkedPercent)}
              hint={`известных ${formatCount(quality.knownReleases)} · ожидают ${formatPercent(quality.pendingPercent)}`} />
            <Stat label="Авто / вручную"
              value={`${formatPercent(quality.autoPercent)} / ${formatPercent(quality.manualPercent)}`} />
            <Stat label="Низкая уверенность авто" value={formatCount(quality.lowConfidence)}
              hint={`${formatPercent(quality.lowConfidencePercent)} авто-связок ниже 92%`} />
            <Stat label="Очередь решена в связку"
              value={formatPercent(quality.queueResolutionPercent)}
              hint="из решённых записей очереди" />
            <Stat label="Карточек с релизами"
              value={formatPercent(quality.titlesWithReleasesPercent)} />
            <Stat label="Старейшая запись очереди"
              value={quality.oldestPendingAt ? formatDateTime(quality.oldestPendingAt) : '—'}
              hint={`старше 7 дней: ${formatCount(quality.pendingOlderThan7Days)} · старше 30 дней: ${formatCount(quality.pendingOlderThan30Days)}`} />
          </>
        ) : null}
      </div>
      {quality && quality.confidenceBuckets.length > 0 ? (
        <p className="muted small" data-testid="admin-matching-quality">
          Уверенность связок: {quality.confidenceBuckets
            .map((b) => `${b.key} — ${formatCount(b.count)}`).join(' · ')}
        </p>
      ) : null}
      <p className="admin-block-link">
        <a className="btn btn-ghost" href="/admin/matching">Открыть очередь матчинга</a>
      </p>
    </>
  );
}

// --- обзор ---


function cloudflareReason(reason: string | null): string {
  switch (reason) {
    case 'not_configured': return 'токен аналитики ещё не установлен в сервисе телеметрии';
    case 'unauthorized': return 'токен аналитики отклонён Cloudflare';
    case 'rate_limited': return 'Cloudflare ограничил частоту запросов аналитики';
    default: return 'Cloudflare Analytics сейчас недоступна';
  }
}

const QUOTA_LABELS: Record<string, string> = {
  workersRequests: 'Workers запросы',
  kvReads: 'KV чтения',
  kvWrites: 'KV записи',
  kvDeletes: 'KV удаления',
  kvLists: 'KV списки',
  d1RowsRead: 'D1 строки чтения',
  d1RowsWritten: 'D1 строки записи',
};

function BurnDown({ data }: { data: AdminCloudflare }) {
  const burn = data.burnDown;
  if (!burn || burn.quotas.length === 0) return null;
  const worst = burn.quotas.some((q) => q.alertLevel === 'critical')
    ? 'critical'
    : burn.quotas.some((q) => q.alertLevel === 'warning') ? 'warning' : null;
  return (
    <>
      <h3 className="admin-subhead">
        Дневные квоты аккаунта (сутки UTC{burn.day ? `, ${burn.day}` : ''})
      </h3>
      {worst ? (
        <p className="alert" role="status" data-testid="admin-quota-alert">
          {worst === 'critical'
            ? 'Квота по текущему темпу исчерпается сегодня: проверьте строки с прогнозом выше 85%.'
            : 'Темп расхода квоты выше комфортного: прогноз на конец суток выше 70% по части квот.'}
        </p>
      ) : null}
      <div className="analytics-table-wrap" tabIndex={0} role="region"
        aria-label="Таблица: дневные квоты Cloudflare. Прокручивается по горизонтали">
        <table className="analytics-table" data-testid="admin-quota-burndown">
          <caption className="sr-only">Burn-down дневных квот Cloudflare</caption>
          <thead>
            <tr>
              <th scope="col">Квота</th>
              <th scope="col" className="num">Использовано</th>
              <th scope="col" className="num">Лимит</th>
              <th scope="col" className="num">Процент</th>
              <th scope="col" className="num">Прогноз к концу суток</th>
            </tr>
          </thead>
          <tbody>
            {burn.quotas.map((quota) => (
              <tr key={quota.key}>
                <td>{QUOTA_LABELS[quota.key] ?? quota.key}</td>
                <td className="num">{formatCount(quota.used)}</td>
                <td className="num">{formatCount(quota.limit)}</td>
                <td className="num">
                  {quota.percent != null ? formatPercent(quota.percent) : '—'}
                </td>
                <td className="num">
                  {quota.projected != null
                    ? `${formatCount(quota.projected)} (${quota.projectedPercent != null ? formatPercent(quota.projectedPercent) : '—'})`
                    : 'рано для прогноза'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">
        Прогноз линейный от начала суток UTC; пороги внимания — 50, 70 и 85%
        фактического или прогнозного расхода.
      </p>
    </>
  );
}

function CloudflareSummary({ data }: { data: AdminCloudflare | null }) {
  if (!data) return <NoData what="блок Cloudflare в ответе отсутствует" />;
  if (!data.available || !data.summary) {
    return (
      <p className="alert" role="status" data-testid="admin-cloudflare-unavailable">
        Реальные данные Cloudflare недоступны: {cloudflareReason(data.reason)}.
        Цифры не заменяются нулями.
      </p>
    );
  }
  const summary = data.summary;
  return (
    <>
      <div className="analytics-stats" data-testid="admin-cloudflare-summary">
        <Stat label="Workers AnHub за 24 часа"
          value={formatCount(summary.workersRequests)}
          hint={`ошибок ${formatCount(summary.workersErrors)} · подзапросов ${formatCount(summary.workersSubrequests)}`} />
        <Stat label="Workers всего по аккаунту"
          value={formatCount(summary.accountWorkersRequests)}
          hint="итог квоты, включая воркеры вне AnHub" />
        <Stat label="Cron-запусков AnHub"
          value={formatCount(summary.workersScheduled)}
          hint={`с ошибкой ${formatCount(summary.workersScheduledErrors)}`} />
        <Stat label="KV сегодня (UTC)"
          value={`${formatCount(summary.kvReads)} чтений`}
          hint={`записей ${formatCount(summary.kvWrites)} · удалений ${formatCount(summary.kvDeletes)} · списков ${formatCount(summary.kvLists)}`} />
        <Stat label="D1 сегодня (UTC)"
          value={`${formatCount(summary.d1RowsRead)} строк чтения`}
          hint={`строк записи ${formatCount(summary.d1RowsWritten)} · запросов ${formatCount(summary.d1ReadQueries)}/${formatCount(summary.d1WriteQueries)}`} />
        <Stat label="Обновлено"
          value={formatDateTime(data.generatedAt)}
          hint={data.stale ? 'показаны последние успешные данные, Cloudflare сейчас не отвечает' : 'кэш телеметрии до 5 минут'} />
      </div>
      <BurnDown data={data} />
      {data.unavailableBlocks.length > 0 ? (
        <p className="hint">Не ответили части Cloudflare: {data.unavailableBlocks.join(', ')}.</p>
      ) : null}
    </>
  );
}

function formatCpuUs(value: Count): string {
  if (value === null) return '—';
  return `${(value / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} мс`;
}

function CloudflareFull({ data }: { data: AdminCloudflare | null }) {
  if (!data?.available || !data.summary) return <CloudflareSummary data={data} />;
  return (
    <>
      <CloudflareSummary data={data} />
      <h3 className="admin-subhead">Воркеры AnHub</h3>
      <div className="analytics-table-wrap" tabIndex={0} role="region"
        aria-label="Таблица: Воркеры AnHub в Cloudflare. Прокручивается по горизонтали">
        <table className="analytics-table">
          <caption className="sr-only">Воркеры AnHub в Cloudflare за 24 часа</caption>
          <thead>
            <tr>
              <th scope="col">Воркер</th>
              <th scope="col" className="num">Запросы</th>
              <th scope="col" className="num">Ошибки</th>
              <th scope="col" className="num">Подзапросы</th>
              <th scope="col" className="num">CPU p50</th>
              <th scope="col" className="num">CPU p99</th>
              <th scope="col" className="num">Cron</th>
              <th scope="col">Расписания</th>
              <th scope="col">Изменён</th>
            </tr>
          </thead>
          <tbody>
            {data.workers.map((worker) => (
              <tr key={worker.name}>
                <td>{worker.name}</td>
                <td className="num">{formatCount(worker.requests)}</td>
                <td className="num">{formatCount(worker.errors)}</td>
                <td className="num">{formatCount(worker.subrequests)}</td>
                <td className="num">{formatCpuUs(worker.cpuP50Us)}</td>
                <td className="num">{formatCpuUs(worker.cpuP99Us)}</td>
                <td className="num">
                  {formatCount(worker.scheduled)}
                  {(worker.scheduledErrors ?? 0) > 0
                    ? ` (${formatCount(worker.scheduledErrors)} с ошибкой)` : ''}
                </td>
                <td>{worker.schedules.length ? worker.schedules.join(', ') : '—'}</td>
                <td>{formatDateTime(worker.modifiedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3 className="admin-subhead">KV, D1 и Pages</h3>
      <div className="analytics-table-wrap" tabIndex={0} role="region"
        aria-label="Таблица: KV, D1 и Pages в Cloudflare. Прокручивается по горизонтали">
        <table className="analytics-table">
          <caption className="sr-only">KV, D1 и Pages в Cloudflare</caption>
          <thead>
            <tr>
              <th scope="col">Ресурс</th>
              <th scope="col">Использование</th>
              <th scope="col">Состояние</th>
            </tr>
          </thead>
          <tbody>
            {data.kv.map((row) => (
              <tr key={row.title}>
                <td>KV {row.title}</td>
                <td>
                  чтений {formatCount(row.reads)} · записей {formatCount(row.writes)}
                  {' · '}удалений {formatCount(row.deletes)} · списков {formatCount(row.lists)}
                </td>
                <td>{row.storedBytes === null ? 'размер из аналитики не отдаётся' : formatBytes(row.storedBytes)}</td>
              </tr>
            ))}
            {data.d1.map((row) => (
              <tr key={row.name}>
                <td>D1 {row.name}</td>
                <td>
                  строк чтения {formatCount(row.rowsRead)} · записи {formatCount(row.rowsWritten)}
                  {' · '}запросов {formatCount(row.readQueries)}/{formatCount(row.writeQueries)}
                </td>
                <td>
                  {formatBytes(row.sizeBytes)}
                  {row.tables !== null ? ` · таблиц ${formatCount(row.tables)}` : ''}
                </td>
              </tr>
            ))}
            {data.pages.map((row) => (
              <tr key={row.name}>
                <td>Pages {row.name}</td>
                <td>запросы Functions аналитика аккаунта не отдаёт</td>
                <td>
                  ветка {row.productionBranch ?? '—'} · деплой{' '}
                  {formatDateTime(row.latestDeploymentAt)}
                  {row.latestDeploymentStatus ? ` · ${row.latestDeploymentStatus}` : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint">
        Токен аналитики read-only и живёт только в сервисе телеметрии.
        {data.tokenExpiresAt
          ? ` Срок токена: ${formatDateTime(data.tokenExpiresAt)}.`
          : ' Срок токена в конфигурации не указан.'}
      </p>
      {data.gaps.some((gap) => !gap.includes('R2')) ? (
        <ul className="analytics-list muted small">
          {data.gaps.filter((gap) => !gap.includes('R2')).map((gap) => <li key={gap}>{gap}</li>)}
        </ul>
      ) : null}
    </>
  );
}

function OverviewContent() {
  const { data, error, loading, reload } = useLoader<AdminOverview>(fetchAdminOverview);
  useEffect(() => {
    if (data) {
      publishAdminBadges(overviewProblemBadges(data),
        ['overview', 'catalog', 'matching', 'reports']);
    }
  }, [data]);
  const health = data ? overviewHealth(data) : null;
  return (
    <>
      <StatusBar
        generatedAt={data?.generatedAt ?? null}
        loading={loading}
        error={error}
        hasData={data !== null}
        level={health
          ? (health.level === 'ok' ? 'ok' : health.level === 'unknown' ? 'unknown' : 'warn')
          : undefined}
        levelText={health ? health.label : undefined}
        onRefresh={() => void reload()}
        testId="admin-overview-refresh"
      />
      {error && !data ? (
        <ErrorState error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <Loading what="обзор" />
      ) : (
        <OverviewBody data={data} />
      )}
    </>
  );
}

function SessionsStats({ data }: { data: AdminOverview }) {
  if (data.sessions) {
    return (
      <div className="analytics-stats">
        <Stat label="Активных сессий" value={formatCount(data.sessions.active)}
          hint={`всего ${formatCount(data.sessions.total)} · истекло ${formatCount(data.sessions.expired)}`} />
        <Stat label="Людей с активной сессией"
          value={formatCount(data.sessions.usersWithActiveSessions)} />
        <Stat label="Сессий истекает за 7 дней"
          value={formatCount(data.sessions.expiringWithin7Days)} />
      </div>
    );
  }
  if (data.viewerRole === 'admin') {
    return <NoData what="сессии видит только разработчик, администратору блок не отдаётся" />;
  }
  if (data.unavailableBlocks.includes('sessions')) return <Unavailable what="Сессии" />;
  return <NoData what="блок сессий в ответе отсутствует" />;
}

function OverviewBody({ data }: { data: AdminOverview }) {
  const health = overviewHealth(data);
  const catalog = data.catalog;
  const unavailable = (block: string) => data.unavailableBlocks.includes(block);
  return (
    <div className="analytics-grid">
      <section className={`card analytics-block analytics-block-wide admin-health admin-health-${health.level}`}
        data-testid="admin-health">
        <div className="admin-health-main">
          <span className="admin-health-dot" aria-hidden="true" />
          <div>
            <h2 className="card-title">{health.label}</h2>
            <ul className="analytics-list muted small">
              {health.reasons.map((reason) => <li key={reason}>{reason}</li>)}
            </ul>
          </div>
        </div>
        <div className="admin-health-links">
          <a className="btn btn-ghost" href="/admin/catalog">Каталог</a>
          <a className="btn btn-ghost" href="/admin/matching">Очередь</a>
          <a className="btn btn-ghost" href="/admin/reports">Жалобы</a>
          <a className="btn btn-ghost" href="/admin/people">Люди</a>
        </div>
      </section>

      <Block title="Состояние каталога" testId="admin-overview-stats" wide>
        <div className="analytics-stats">
          {catalog?.completeness ? (
            <Stat label="Полнота каталога"
              value={COMPLETENESS_LABELS[catalog.completeness.verdict]}
              hint={`полный цикл: ${formatCount(catalog.completeness.sourcesFullCycleDone)} из ${formatCount(catalog.completeness.sourcesActive)} источников`} />
          ) : (
            <Stat label="Полнота каталога" value="—" hint="нет данных проверки полноты" />
          )}
          <Stat label="Озвучек"
            value={catalog ? formatCount(catalog.voices.distinct) : '—'}
            hint={catalog
              ? `релизов с озвучкой ${formatCount(catalog.voices.releasesWithVoice)}`
              : undefined} />
          {catalog?.sourcesSummary ? (
            <Stat label="Активных источников" value={formatCount(catalog.sourcesSummary.total)}
              hint={[
                catalog.sourcesSummary.degraded.length > 0
                  ? `деградация: ${catalog.sourcesSummary.degraded.map(sourceLabel).join(', ')}`
                  : 'без деградаций',
                ...(catalog.sourcesSummary.disabled.length > 0
                  ? [`отключено: ${catalog.sourcesSummary.disabled.map(sourceLabel).join(', ')}`]
                  : []),
              ].join(' · ')} />
          ) : (
            <Stat label="Активных источников" value="—" hint="нет данных" />
          )}
        </div>
      </Block>

      <Block title="Снимок каталога" testId="admin-overview-snapshot">
        {!catalog
          ? (unavailable('catalog') ? <Unavailable what="Каталог" /> : <NoData what="блок каталога отсутствует" />)
          : <SnapshotStats catalog={catalog} />}
      </Block>

      <Block title="Матчинг" testId="admin-overview-matching">
        {!catalog
          ? (unavailable('catalog') ? <Unavailable what="Каталог" /> : <NoData what="блок каталога отсутствует" />)
          : <MatchingSummary catalog={catalog} />}
      </Block>

      <Block title="Сообщество" testId="admin-overview-social"
        hint="Жалобы, отзывы, комментарии и лента суммарно, без текстов и людей.">
        {!data.social
          ? (unavailable('social') ? <Unavailable what="Сообщество" /> : <NoData what="агрегаты сообщества отсутствуют" />)
          : (
            <>
              <div className="analytics-stats">
                {data.social.reports ? (
                  <>
                    <Stat label="Жалоб открыто" value={formatCount(data.social.reports.open)}
                      tone={(data.social.reports.open ?? 0) > 0 ? 'warn' : undefined}
                      hint={`всего ${formatCount(data.social.reports.total)} · целей ${formatCount(data.social.reports.targetsWithOpen)}`} />
                    <Stat label="Жалоб решено удалением"
                      value={formatCount(data.social.reports.resolved)} />
                    <Stat label="Жалоб отклонено"
                      value={formatCount(data.social.reports.dismissed)} />
                  </>
                ) : (
                  <Stat label="Жалобы" value="—" hint="нет данных" />
                )}
                <Stat label="Отзывов" value={formatCount(data.social.reviews)} />
                <Stat label="Комментариев" value={formatCount(data.social.comments)}
                  hint={`ответов к отзывам ${formatCount(data.social.reviewReplies)}`} />
                <Stat label="Событий ленты" value={formatCount(data.social.feedEvents)}
                  hint={`лайков ${formatCount(data.social.feedLikes)}`} />
              </div>
              <p className="admin-block-link">
                <a className="btn btn-ghost" href="/admin/reports">Открыть жалобы</a>
              </p>
            </>
          )}
      </Block>

      <Block title="Экономика" testId="admin-overview-economy"
        hint="Обороты и счётчики суммарно, без кошельков отдельных людей.">
        {!data.economy
          ? (unavailable('economy') ? <Unavailable what="Экономика" /> : <NoData what="агрегаты экономики отсутствуют" />)
          : (
            <div className="analytics-stats">
              <Stat label="Кошельков" value={formatCount(data.economy.wallets)}
                hint={`баланс суммарно ${formatCount(data.economy.balanceTotal)}`} />
              <Stat label="Заработано / потрачено"
                value={`${formatCount(data.economy.earnedTotal)} / ${formatCount(data.economy.spentTotal)}`} />
              <Stat label="Записей леджера" value={formatCount(data.economy.ledgerEntries)} />
              <Stat label="Предметов в инвентарях"
                value={formatCount(data.economy.inventoryItems)}
                hint={`карточек ${formatCount(data.economy.cards)}`} />
              <Stat label="Лотов на рынке"
                value={formatCount(data.economy.marketActive)}
                hint={`продано ${formatCount(data.economy.marketSold)}`} />
              <Stat label="Товаров в магазине"
                value={formatCount(data.economy.shopItemsActive)} />
              <Stat label="Ожидающих эффектов"
                value={formatCount(data.economy.pendingEffects)} />
            </div>
          )}
      </Block>

      <Block title="Прогресс" testId="admin-overview-progress"
        hint="XP и достижения суммарно по всем участникам.">
        {!data.progress
          ? (unavailable('progress') ? <Unavailable what="Прогресс" /> : <NoData what="агрегаты прогресса отсутствуют" />)
          : (
            <div className="analytics-stats">
              <Stat label="XP суммарно" value={formatCount(data.progress.xpTotal)}
                hint={`начислений ${formatCount(data.progress.xpEntries)}`} />
              <Stat label="Людей с XP" value={formatCount(data.progress.usersWithXp)} />
              <Stat label="Достижений выдано"
                value={formatCount(data.progress.achievements)}
                hint={`людей с достижениями ${formatCount(data.progress.usersWithAchievements)}`} />
              <Stat label="Слотов витрины" value={formatCount(data.progress.showcaseSlots)}
                hint={`куплено грантов ${formatCount(data.progress.purchasedSlotGrants)}`} />
            </div>
          )}
      </Block>

      <Block title="Люди, приглашения, сессии" testId="admin-overview-people">
        <div className="analytics-stats">
          {data.users ? (
            <>
              <Stat label="Всего людей" value={formatCount(data.users.total)}
                hint={byRoleHint(data.users.byRole)} />
              <Stat label="С привязкой Shikimori"
                value={formatCount(data.users.shikimoriLinked)} />
            </>
          ) : (
            <Stat label="Люди" value="—"
              hint={unavailable('users') ? 'блок не ответил' : 'нет данных'} />
          )}
          {data.invites ? (
            <>
              <Stat label="Приглашений всего" value={formatCount(data.invites.total)}
                hint={`активно ${formatCount(data.invites.active)} · использовано ${formatCount(data.invites.used)} · ${byRoleHint(data.invites.byRole)}`} />
              <Stat label="Приглашений отозвано / просрочено"
                value={`${formatCount(data.invites.revoked)} / ${formatCount(data.invites.expired)}`} />
            </>
          ) : (
            <Stat label="Приглашения" value="—"
              hint={unavailable('invites') ? 'блок не ответил' : 'нет данных'} />
          )}
        </div>
        <h3 className="admin-subhead">Сессии</h3>
        <SessionsStats data={data} />
        <p className="admin-block-link">
          <a className="btn btn-ghost" href="/admin/people">Открыть раздел «Люди»</a>
        </p>
      </Block>

      <Block title="Cloudflare" testId="admin-overview-cloudflare" wide
        hint="Реальные запросы воркеров за 24 часа и операции KV/D1 за текущие сутки UTC.">
        <CloudflareSummary data={data.cloudflare} />
      </Block>

      <Boundaries unavailableBlocks={data.unavailableBlocks} gaps={data.gaps} />
    </div>
  );
}

export function AdminOverviewPage() {
  return (
    <AdminShell section="overview">
      {() => <OverviewContent />}
    </AdminShell>
  );
}

// --- каталог ---

/**
 * Проверка полноты: вердикт backend и сверка цифр, из которых он
 * складывается. Старый backend блок не отдаёт: честная подпись вместо
 * выдуманного вердикта.
 */
function CompletenessBlock({ catalog }: { catalog: CatalogAnalytics }) {
  const completeness = catalog.completeness;
  const table = useTableControls(
    completeness?.perSource ?? [],
    (row) => sourceLabel(row.source),
    {
      source: (r) => sourceLabel(r.source),
      releases: (r) => r.releases,
      titles: (r) => r.titles,
      seen: (r) => r.seen,
      coverage: (r) => r.coveragePercent,
      links: (r) => r.links,
      pending: (r) => r.queuePending,
    },
    'source',
  );
  if (!completeness) {
    return <NoData what="проверка полноты недоступна, backend этот блок не отдаёт" />;
  }
  const verdictClass = completeness.verdict === 'complete'
    ? 'analytics-ok'
    : completeness.verdict === 'degraded' || completeness.verdict === 'no-snapshot'
      ? 'analytics-bad'
      : 'analytics-warn';
  return (
    <>
      <p>
        <strong className={verdictClass}>{COMPLETENESS_LABELS[completeness.verdict]}</strong>
        {' · '}полный цикл завершён у {formatCount(completeness.sourcesFullCycleDone)}
        {' из '}{formatCount(completeness.sourcesActive)} активных источников
        {completeness.enumerating.length > 0
          ? ` · ещё перечисляются: ${completeness.enumerating.map(sourceLabel).join(', ')}`
          : ''}
        {completeness.degraded.length > 0
          ? ` · деградация: ${completeness.degraded.map(sourceLabel).join(', ')}`
          : ''}
        {completeness.disabled.length > 0
          ? ` · отключено: ${completeness.disabled.map(sourceLabel).join(', ')}`
          : ''}
        .
      </p>
      <div className="analytics-stats">
        <Stat label="Карточек" value={formatCount(completeness.cards)} />
        <Stat label="Релизов в снимке" value={formatCount(completeness.releases)} />
        <Stat label="Уникальных связанных тайтлов"
          value={formatCount(completeness.uniqueTitles)} />
        <Stat label="Разрыв метаданных"
          value={formatCount(completeness.metadataGap)}
          hint={`известных отсутствующих: ${formatCount(completeness.missingMeta)}`} />
        <Stat label="Связано релизов" value={formatCount(completeness.matched)}
          hint={`не связано: ${formatCount(completeness.unmatched)}`} />
        <Stat label="Backlog матчинга" value={formatCount(completeness.backlog)} />
        <Stat label="Ожидают в очереди" value={formatCount(completeness.queuePending)}
          tone={(completeness.queuePending ?? 0) > 0 ? 'warn' : undefined} />
        <Stat label="Карточек без релизов"
          value={formatCount(completeness.titlesWithoutReleases)} />
      </div>
      {completeness.perSource.length > 0 ? (
        <>
          <TableSearch label="Поиск по источникам полноты" value={table.query}
            onInput={table.setQuery} testId="admin-completeness-search" />
          {table.visible.length === 0 ? (
            <p className="muted" role="status">Источников по фильтру нет.</p>
          ) : (
            <div className="analytics-table-wrap" tabIndex={0} role="region"
              aria-label="Таблица: Полнота каталога по источникам. Прокручивается по горизонтали">
              <table className="analytics-table">
                <caption className="sr-only">Полнота каталога по источникам</caption>
                <thead>
                  <tr>
                    <SortTh label="Источник" sortKey="source" activeKey={table.sortKey}
                      dir={table.sortDir} onToggle={table.toggle} />
                    <SortTh label="Релизов" sortKey="releases" numeric
                      activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                    <SortTh label="Карточек" sortKey="titles" numeric
                      activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                    <SortTh label="Видено в цикле" sortKey="seen" numeric
                      activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                    <th scope="col" className="num">Всего у источника</th>
                    <SortTh label="Покрытие" sortKey="coverage" numeric
                      activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                    <th scope="col">Полный цикл</th>
                    <SortTh label="Связок" sortKey="links" numeric
                      activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                    <SortTh label="Ожидают" sortKey="pending" numeric
                      activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                  </tr>
                </thead>
                <tbody>
                  {table.visible.map((row) => (
                    <tr key={row.source}>
                      <td>{sourceLabel(row.source)}</td>
                      <td className="num">{formatCount(row.releases)}</td>
                      <td className="num">{formatCount(row.titles)}</td>
                      <td className="num">{formatCount(row.seen)}</td>
                      <td className="num">{formatCount(row.total)}</td>
                      <td className="num">{formatPercent(row.coveragePercent)}</td>
                      <td>
                        {row.disabled
                          ? <span className="muted">отключён</span>
                          : row.degraded
                            ? <span className="analytics-bad">деградация</span>
                            : row.fullCycleDone
                              ? <span className="analytics-ok">
                                завершён{row.cycle !== null ? ` · цикл ${row.cycle}` : ''}
                              </span>
                              : `идёт${row.cycle !== null ? ` · цикл ${row.cycle}` : ''}`}
                      </td>
                      <td className="num">{formatCount(row.links)}</td>
                      <td className="num">{formatCount(row.queuePending)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <p className="muted" role="status">Строк по источникам в блоке полноты нет.</p>
      )}
    </>
  );
}

function SourcesBlock({ catalog }: { catalog: CatalogAnalytics }) {
  const table = useTableControls(
    catalog.sources,
    (row) => sourceLabel(row.source),
    {
      source: (r) => sourceLabel(r.source),
      releases: (r) => r.releases,
      titles: (r) => r.titles,
      voices: (r) => r.voices,
      updated: (r) => r.rebuild?.updatedAt ?? null,
    },
    'source',
  );
  if (catalog.sources.length === 0) {
    return <p className="muted" role="status">Источников в снимке нет.</p>;
  }
  return (
    <>
      <TableSearch label="Поиск по источникам" value={table.query}
        onInput={table.setQuery} testId="admin-sources-search" />
      {table.visible.length === 0 ? (
        <p className="muted" role="status">Источников по фильтру нет.</p>
      ) : (
        <div className="analytics-table-wrap" tabIndex={0} role="region"
          aria-label="Таблица: Источники снимка каталога. Прокручивается по горизонтали">
          <table className="analytics-table">
            <caption className="sr-only">Источники снимка каталога</caption>
            <thead>
              <tr>
                <SortTh label="Источник" sortKey="source" activeKey={table.sortKey}
                  dir={table.sortDir} onToggle={table.toggle} />
                <SortTh label="Релизов" sortKey="releases" numeric
                  activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                <SortTh label="Карточек" sortKey="titles" numeric
                  activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                <SortTh label="Озвучек" sortKey="voices" numeric
                  activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                <th scope="col">Состояние</th>
                <SortTh label="Пересборка" sortKey="updated" activeKey={table.sortKey}
                  dir={table.sortDir} onToggle={table.toggle} />
              </tr>
            </thead>
            <tbody>
              {table.visible.map((row) => (
                <tr key={row.source}>
                  <td>{sourceLabel(row.source)}</td>
                  <td className="num">{formatCount(row.releases)}</td>
                  <td className="num">{formatCount(row.titles)}</td>
                  <td className="num">{formatCount(row.voices)}</td>
                  <td>
                    {row.disabled
                      ? <span className="muted">отключён</span>
                      : row.degraded
                        ? <span className="analytics-bad">деградация</span>
                        : row.inSnapshot
                          ? <span className="analytics-ok">в снимке</span>
                          : 'нет в снимке'}
                    {row.lastError ? (
                      <span className="hint analytics-error-text">
                        {row.lastError.message} · {formatDateTime(row.lastError.at)}
                      </span>
                    ) : null}
                  </td>
                  <td className="admin-cell-lines">
                    {row.rebuild ? (
                      <>
                        <span>
                          {row.rebuild.exhausted
                            ? `полный цикл ${formatCount(row.rebuild.cycle)} завершён`
                            : `цикл ${formatCount(row.rebuild.cycle)} идёт`}
                          {` · видено ${formatCount(row.rebuild.seen)}`}
                          {row.rebuild.total !== null
                            ? ` из ${formatCount(row.rebuild.total)}` : ''}
                          {` · курсор ${formatCount(row.rebuild.cursor)}`}
                        </span>
                        <span className="hint">
                          обновлено {formatDateTime(row.rebuild.updatedAt)}
                        </span>
                        <span className="hint">
                          цикл завершён {formatDateTime(row.rebuild.cycleCompletedAt)}
                        </span>
                        <span className="hint">
                          дельта проверена {formatDateTime(row.rebuild.deltaCheckedAt)}
                        </span>
                        <span className="hint">
                          полный цикл нужен {formatDateTime(row.rebuild.fullCycleDueAt)}
                        </span>
                      </>
                    ) : (
                      <span className="muted">
                        {row.disabled ? 'пересборка отключена' : 'нет данных пересборки'}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const VOICE_SOURCES = [
  'aniliberty', 'animevost', 'animelib', 'yummy', 'kodik', 'cdnvideohub',
] as const;

function VoiceRegistryTable({ items, caption }: {
  items: AdminVoiceRegistryEntry[]; caption: string;
}) {
  return (
    <div className="analytics-table-wrap" tabIndex={0} role="region"
      aria-label={`Таблица: ${caption}. Прокручивается по горизонтали`}>
      <table className="analytics-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Студия</th>
            <th scope="col">Дорожка</th>
            <th scope="col" className="num">Тайтлов</th>
            <th scope="col" className="num">Играбельно</th>
            <th scope="col" className="num">Серий</th>
            <th scope="col">Источники</th>
            <th scope="col">Алиасы и ID</th>
          </tr>
        </thead>
        <tbody>
          {items.map((voice) => (
            <tr key={voice.key} data-testid="admin-voice-row">
              <td>
                {voice.studio}
                {voice.ambiguous ? (
                  <span className="admin-self-label">неоднозначно</span>
                ) : null}
                {voice.degraded ? (
                  <span className="admin-self-label">degraded</span>
                ) : null}
              </td>
              <td>{voice.trackType === 'subs' ? 'Субтитры' : 'Дубляж'}</td>
              <td className="num">{formatCount(voice.titles)}</td>
              <td className="num">{formatCount(voice.playableTitles)}</td>
              <td className="num">{formatCount(voice.episodes)}</td>
              <td>{voice.sources.map(sourceLabel).join(', ') || '—'}</td>
              <td className="muted small">
                {[...voice.aliases, ...voice.externalIds].join(', ') || '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Реестр озвучек: все реальные студии и дорожки материализованного
 * агрегата плеера, поиск и пагинация backend. Покрытие честное: пока
 * фазовый цикл не обошёл каталог, счётчики — по проверенной части.
 */
function VoicesBlock({ catalog }: { catalog: CatalogAnalytics }) {
  const pageSize = 50;
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [trackType, setTrackType] = useState('all');
  const [source, setSource] = useState('all');
  const [ambiguousOnly, setAmbiguousOnly] = useState(false);
  const [offset, setOffset] = useState(0);
  const [ambiguousOffset, setAmbiguousOffset] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const { data, error, loading, reload } = useLoader(useCallback(
    () => fetchVoiceRegistry({
      query: debouncedQuery, trackType, source,
      ambiguous: ambiguousOnly, limit: pageSize, offset,
      ambiguousLimit: pageSize, ambiguousOffset,
    }),
    [debouncedQuery, trackType, source, ambiguousOnly, offset, ambiguousOffset],
  ));
  // useLoader грузит один раз при монтировании; смена фильтра/страницы —
  // явная перезагрузка тем же путём, что кнопка обновления раздела.
  const firstLoad = useRef(true);
  useEffect(() => {
    if (firstLoad.current) { firstLoad.current = false; return; }
    void reload();
  }, [debouncedQuery, trackType, source, ambiguousOnly, offset, ambiguousOffset, reload]);

  const summary = data?.summary ?? catalog.voices.registry ?? null;
  const filtersActive = Boolean(debouncedQuery) || trackType !== 'all'
    || source !== 'all' || ambiguousOnly;
  const total = data?.total ?? null;
  const from = total && total > 0 ? offset + 1 : 0;
  const to = total ? Math.min(offset + pageSize, total) : 0;

  return (
    <>
      <div className="analytics-stats">
        <Stat label="Студий" value={formatCount(summary?.studios ?? null)} />
        <Stat label="Дорожек" value={formatCount(summary?.tracks ?? catalog.voices.distinct)}
          hint={summary
            ? `дубляж ${formatCount(summary.dubTracks)} · субтитры ${formatCount(summary.subsTracks)}`
            : undefined} />
        <Stat label="Покрытие каталога"
          value={summary?.coveragePercent != null
            ? formatPercent(summary.coveragePercent) : '—'}
          hint={summary
            ? `проверено ${formatCount(summary.checkedTitles)} из ${formatCount(summary.titlesTotal)} тайтлов`
            : 'реестр ещё не отдаётся этим backend'} />
        <Stat label="Перечислено / играбельно"
          value={summary
            ? `${formatCount(summary.listedTitleVoices)} / ${formatCount(summary.playableTitleVoices)}`
            : '—'}
          hint="дорожек по тайтлам; играбельно — есть носитель потока" />
        <Stat label="Серий покрыто" value={formatCount(summary?.episodes ?? null)} />
        <Stat label="Неоднозначных" value={formatCount(summary?.ambiguous ?? null)}
          tone={summary && (summary.ambiguous ?? 0) > 0 ? 'warn' : undefined}
          hint="ручная очередь, без авто-слияния" />
        {summary?.budget ? (
          <>
            <Stat label="Предохранитель реестра"
              value={summary.budget.mode === 'paused'
                ? 'Пауза до следующих суток UTC'
                : summary.budget.mode === 'slowed' ? 'Замедлен бюджетом' : 'Обычный темп'}
              tone={summary.budget.mode === 'paused' ? 'warn' : undefined}
              hint={[
                `тайтлов сегодня ${formatCount(summary.budget.titlesToday)}`,
                summary.budget.unchangedTitlesToday != null
                  ? `неизменных ${formatCount(summary.budget.unchangedTitlesToday)}` : null,
                `цена тайтла ~${formatCount(summary.budget.avgRowsWrittenPerTitle)} строк записи`
                  + (summary.budget.avgRowsReadPerTitle != null
                    ? ` и ~${formatCount(summary.budget.avgRowsReadPerTitle)} чтения` : ''),
                summary.budget.batchCeiling != null
                  ? `батч до ${formatCount(summary.budget.batchCeiling)}` : null,
              ].filter(Boolean).join(' · ')} />
            <Stat label="Бюджет D1 реестра сегодня"
              value={`${formatCount(summary.budget.rowsWrittenUsed)} / ${formatCount(summary.budget.rowsWrittenLimit)}`}
              hint={`строк записи; чтения ${formatCount(summary.budget.rowsReadUsed)} / ${formatCount(summary.budget.rowsReadLimit)}`} />
          </>
        ) : null}
      </div>
      {summary?.budget?.mode === 'paused' ? (
        <p className="alert" role="status" data-testid="admin-voices-budget-paused">
          Дневной бюджет реестра исчерпан: материализация на паузе
          {summary.budget.pausedUntil
            ? ` до ${formatDateTime(summary.budget.pausedUntil)} (UTC)` : ''}.
          Каталог и плеер работают как раньше, озвучки отдаются без записи наблюдения.
        </p>
      ) : summary?.budget?.projectedExhaustionAt ? (
        <p className="muted small" role="status" data-testid="admin-voices-budget-projection">
          По текущему темпу бюджет реестра исчерпается около{' '}
          {formatDateTime(summary.budget.projectedExhaustionAt)} (UTC), дальше фаза
          встанет на паузу до следующих суток.
        </p>
      ) : null}
      {summary?.degraded ? (
        <p className="alert" role="status" data-testid="admin-voices-degraded">
          Часть проверок деградировала: недоступный источник мог не перечислить
          свои дорожки. Деградировавших тайтлов: {formatCount(summary.degradedTitles)}.
          {summary.lastCheckedAt
            ? ` Последняя проверка: ${formatDateTime(summary.lastCheckedAt)}.`
            : ''}
        </p>
      ) : summary && summary.coveragePercent != null && summary.coveragePercent < 100 ? (
        <p className="muted small" role="status" data-testid="admin-voices-coverage">
          Реестр материализуется фазами тем же агрегатом, что плеер: счётчики
          выше — по проверенной части каталога, покрытие растёт по мере цикла.
        </p>
      ) : null}

      <div className="toolbar admin-people-toolbar">
        <label className="field grow">
          <span className="field-label">Поиск по реестру</span>
          <input className="input" type="search" value={query}
            placeholder="Студия, алиас, источник, тип или стабильный ID"
            data-testid="admin-voices-search"
            onInput={(e) => {
              setQuery((e.target as HTMLInputElement).value);
              setOffset(0);
            }} />
        </label>
        <label className="field">
          <span className="field-label">Дорожка</span>
          <select className="input admin-native-select" value={trackType}
            data-testid="admin-voices-track-filter"
            onChange={(e) => {
              setTrackType((e.target as HTMLSelectElement).value);
              setOffset(0);
            }}>
            <option value="all">Все дорожки</option>
            <option value="dub">Дубляж</option>
            <option value="subs">Субтитры</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">Источник</span>
          <select className="input admin-native-select" value={source}
            data-testid="admin-voices-source-filter"
            onChange={(e) => {
              setSource((e.target as HTMLSelectElement).value);
              setOffset(0);
            }}>
            <option value="all">Все источники</option>
            {VOICE_SOURCES.map((item) => (
              <option key={item} value={item}>{sourceLabel(item)}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Неоднозначные</span>
          <select className="input admin-native-select"
            value={ambiguousOnly ? 'only' : 'all'}
            data-testid="admin-voices-ambiguous-filter"
            onChange={(e) => {
              setAmbiguousOnly((e.target as HTMLSelectElement).value === 'only');
              setOffset(0);
            }}>
            <option value="all">Все записи</option>
            <option value="only">Только очередь</option>
          </select>
        </label>
      </div>

      <p className="muted small admin-shown" role="status" data-testid="admin-voices-shown">
        {loading && !data
          ? 'Загружаем реестр…'
          : total === null
            ? 'Нет данных реестра'
            : total === 0
              ? 'Показано 0'
              : `Показано ${from}–${to} из ${formatCount(total)}`}
        {filtersActive ? ' по фильтру' : ''}
        {loading && data ? ' · обновляем…' : ''}
      </p>

      {error && !data ? (
        <ErrorState error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <p className="muted" role="status">Загружаем реестр озвучек…</p>
      ) : data.items.length === 0 ? (
        <div className="empty-state" role="status" data-testid="admin-voices-empty">
          <strong>
            {filtersActive ? 'Ничего не нашлось.' : 'Реестр пока пуст.'}
          </strong>
          <span>
            {filtersActive
              ? 'Измените поиск или фильтры.'
              : 'Материализация ещё не проверила тайтлы каталога.'}
          </span>
          {filtersActive ? (
            <button type="button" className="btn btn-ghost"
              onClick={() => {
                setQuery(''); setTrackType('all'); setSource('all');
                setAmbiguousOnly(false); setOffset(0);
              }}>
              Сбросить фильтры
            </button>
          ) : null}
        </div>
      ) : (
        <VoiceRegistryTable items={data.items} caption="Реестр озвучек" />
      )}

      {total !== null && total > pageSize ? (
        <nav className="admin-pagination" aria-label="Страницы реестра озвучек">
          <button type="button" className="btn btn-ghost"
            disabled={offset === 0 || loading}
            data-testid="admin-voices-prev"
            onClick={() => setOffset(Math.max(0, offset - pageSize))}>
            Назад
          </button>
          <span className="muted small">
            Страница {data?.page ?? Math.floor(offset / pageSize) + 1} из {data?.totalPages ?? Math.ceil(total / pageSize)}
          </span>
          <button type="button" className="btn btn-ghost"
            disabled={offset + pageSize >= total || loading}
            data-testid="admin-voices-next"
            onClick={() => setOffset(offset + pageSize)}>
            Вперёд
          </button>
        </nav>
      ) : null}

      {data && (data.ambiguousTotal ?? 0) > 0 && !ambiguousOnly ? (
        <>
          <h3 className="admin-subhead">Ручная очередь неоднозначных имён</h3>
          <p className="muted small">
            Одно имя получило несколько стабильных ID одного источника:
            записи не сливаются автоматически и ждут ручного решения.
            {' '}Показано {data.ambiguousItems.length === 0
              ? '0'
              : `${ambiguousOffset + 1}–${ambiguousOffset + data.ambiguousItems.length}`}
            {' '}из {formatCount(data.ambiguousTotal)}.
          </p>
          <VoiceRegistryTable items={data.ambiguousItems}
            caption="Неоднозначные озвучки" />
          {(data.ambiguousTotal ?? 0) > pageSize ? (
            <nav className="admin-pagination" aria-label="Страницы неоднозначных озвучек">
              <button type="button" className="btn btn-ghost"
                disabled={ambiguousOffset === 0 || loading}
                data-testid="admin-voices-ambiguous-prev"
                onClick={() => setAmbiguousOffset(
                  Math.max(0, ambiguousOffset - pageSize))}>
                Назад
              </button>
              <span className="muted small">
                Страница {Math.floor(ambiguousOffset / pageSize) + 1} из{' '}
                {Math.max(1, Math.ceil((data.ambiguousTotal ?? 0) / pageSize))}
              </span>
              <button type="button" className="btn btn-ghost"
                disabled={ambiguousOffset + pageSize >= (data.ambiguousTotal ?? 0)
                  || loading}
                data-testid="admin-voices-ambiguous-next"
                onClick={() => setAmbiguousOffset(ambiguousOffset + pageSize)}>
                Вперёд
              </button>
            </nav>
          ) : null}
        </>
      ) : null}
    </>
  );
}

interface MatchingSourceRow {
  source: string;
  queueTotal: Count; queuePending: Count; queueResolved: Count; queueRejected: Count;
  linksTotal: Count; linksAuto: Count; linksManual: Count; linksTitles: Count;
  avgConfidence: number | null; linkedPercent: number | null; lowConfidence: Count;
}

function MatchingSourcesTable({ catalog }: { catalog: CatalogAnalytics }) {
  const rows = useMemo<MatchingSourceRow[]>(() => {
    const sources = new Set<string>([
      ...catalog.sources.map((r) => r.source),
      ...catalog.matching.queue.bySource.map((r) => r.source),
      ...catalog.matching.links.bySource.map((r) => r.source),
    ]);
    return [...sources].map((source) => {
      const queue = catalog.matching.queue.bySource.find((q) => q.source === source);
      const links = catalog.matching.links.bySource.find((l) => l.source === source);
      return {
        source,
        queueTotal: queue?.total ?? null,
        queuePending: queue?.pending ?? null,
        queueResolved: queue?.resolved ?? null,
        queueRejected: queue?.rejected ?? null,
        linksTotal: links?.total ?? null,
        linksAuto: links?.auto ?? null,
        linksManual: links?.manual ?? null,
        linksTitles: links?.titles ?? null,
        avgConfidence: links?.avgConfidence ?? null,
        linkedPercent: links?.linkedPercent ?? null,
        lowConfidence: links?.lowConfidence ?? null,
      };
    });
  }, [catalog]);
  const table = useTableControls(
    rows,
    (row) => sourceLabel(row.source),
    {
      source: (r) => sourceLabel(r.source),
      pending: (r) => r.queuePending,
      resolved: (r) => r.queueResolved,
      rejected: (r) => r.queueRejected,
      links: (r) => r.linksTotal,
      confidence: (r) => r.avgConfidence,
      linked: (r) => r.linkedPercent,
    },
    'source',
  );
  if (rows.length === 0) {
    return <p className="muted" role="status">Строк матчинга по источникам нет.</p>;
  }
  return (
    <>
      <TableSearch label="Поиск по источникам матчинга" value={table.query}
        onInput={table.setQuery} testId="admin-matching-sources-search" />
      {table.visible.length === 0 ? (
        <p className="muted" role="status">Источников по фильтру нет.</p>
      ) : (
        <div className="analytics-table-wrap" tabIndex={0} role="region"
          aria-label="Таблица: Матчинг по источникам. Прокручивается по горизонтали">
          <table className="analytics-table">
            <caption className="sr-only">Матчинг по источникам</caption>
            <thead>
              <tr>
                <SortTh label="Источник" sortKey="source" activeKey={table.sortKey}
                  dir={table.sortDir} onToggle={table.toggle} />
                <th scope="col" className="num">В очереди</th>
                <SortTh label="Ожидают" sortKey="pending" numeric
                  activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                <SortTh label="Решено" sortKey="resolved" numeric
                  activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                <SortTh label="Отклонено" sortKey="rejected" numeric
                  activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                <SortTh label="Связок" sortKey="links" numeric
                  activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                <th scope="col" className="num">Авто</th>
                <th scope="col" className="num">Вручную</th>
                <th scope="col" className="num">Тайтлов</th>
                <SortTh label="Средняя уверенность" sortKey="confidence" numeric
                  activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                <SortTh label="Связано" sortKey="linked" numeric
                  activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                <th scope="col" className="num">Низкая уверенность</th>
              </tr>
            </thead>
            <tbody>
              {table.visible.map((row) => (
                <tr key={row.source}>
                  <td>{sourceLabel(row.source)}</td>
                  <td className="num">{formatCount(row.queueTotal)}</td>
                  <td className="num">{formatCount(row.queuePending)}</td>
                  <td className="num">{formatCount(row.queueResolved)}</td>
                  <td className="num">{formatCount(row.queueRejected)}</td>
                  <td className="num">{formatCount(row.linksTotal)}</td>
                  <td className="num">{formatCount(row.linksAuto)}</td>
                  <td className="num">{formatCount(row.linksManual)}</td>
                  <td className="num">{formatCount(row.linksTitles)}</td>
                  <td className="num">{confidence(row.avgConfidence)}</td>
                  <td className="num">{formatPercent(row.linkedPercent)}</td>
                  <td className="num">{formatCount(row.lowConfidence)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint">
        Прочерк значит, что строки источника в очереди или связках нет, а не ноль.
      </p>
    </>
  );
}

// --- хранилище каталога (developer/admin); Cloudflare и R2 здесь не показываются ---

function LimitRow({ name, limit, usage }: {
  name: string; limit: string; usage?: string;
}) {
  return (
    <tr>
      <td>{name}</td>
      <td className="num">{limit}</td>
      <td>{usage ?? 'изнутри не видно'}</td>
    </tr>
  );
}

function StorageBody({ data }: { data: AdminStorage }) {
  const groups = useTableControls(
    data.kv.groups,
    (group) => group.prefix,
    {
      prefix: (g) => g.prefix,
      keys: (g) => g.keys,
      bytes: (g) => g.knownBytes,
      unknown: (g) => g.unknownSizeKeys,
    },
    'bytes', -1,
  );
  const snapshotKeys = useTableControls(
    data.kv.snapshotKeys,
    (row) => row.key,
    { key: (r) => r.key, bytes: (r) => r.bytes },
    'bytes', -1,
  );
  const kv = data.kv;
  const d1 = data.d1;
  return (
    <>
      <div className="analytics-stats">
        <Stat
          label="KV: ключей в namespace каталога"
          value={kv.truncated ? `≥ ${formatCount(kv.keys)}` : formatCount(kv.keys)}
          tone={kv.truncated ? 'warn' : undefined}
          hint={kv.truncated === true
            ? 'список ключей обрезан лимитом страниц: ключей не меньше показанного, группы и суммы неполные'
            : kv.truncated === null
              ? 'полнота списка ключей неизвестна: флаг truncated не отдан'
              : 'список ключей полный'}
        />
        <Stat
          label="KV: известные размеры ключей"
          value={formatBytes(kv.knownBytes)}
          hint={[
            percentOfLimit(kv.knownBytes, kv.limits.storageBytes),
            kv.unknownSizeKeys !== null && kv.unknownSizeKeys > 0
              ? `размер неизвестен у ${formatCount(kv.unknownSizeKeys)} ключей`
              : kv.unknownSizeKeys === 0
                ? 'размеры известны у всех ключей'
                : 'число ключей без размера неизвестно',
          ].filter(Boolean).join(' · ')}
        />
        <Stat
          label="D1 anhub-identity"
          value={formatBytes(d1.sizeBytes)}
          hint={[
            percentOfLimit(d1.sizeBytes, d1.limits.databaseBytes),
            d1.sizeBytes === null ? 'размер базы не отдан' : null,
          ].filter(Boolean).join(' · ') || undefined}
        />
      </div>

      <h3 className="admin-subhead">KV по группам ключей</h3>
      {data.kv.groups.length === 0 ? (
        <p className="muted" role="status">Групп ключей в ответе нет.</p>
      ) : (
        <>
          <TableSearch label="Поиск по группам KV" value={groups.query}
            onInput={groups.setQuery} testId="admin-storage-groups-search" />
          {groups.visible.length === 0 ? (
            <p className="muted" role="status">Групп по фильтру нет.</p>
          ) : (
            <div className="analytics-table-wrap" tabIndex={0} role="region"
              aria-label="Таблица: KV по группам ключей. Прокручивается по горизонтали">
              <table className="analytics-table">
                <caption className="sr-only">KV по группам ключей</caption>
                <thead>
                  <tr>
                    <SortTh label="Префикс" sortKey="prefix" activeKey={groups.sortKey}
                      dir={groups.sortDir} onToggle={groups.toggle} />
                    <SortTh label="Ключей" sortKey="keys" numeric
                      activeKey={groups.sortKey} dir={groups.sortDir} onToggle={groups.toggle} />
                    <SortTh label="Известный размер" sortKey="bytes" numeric
                      activeKey={groups.sortKey} dir={groups.sortDir} onToggle={groups.toggle} />
                    <SortTh label="Без размера" sortKey="unknown" numeric
                      activeKey={groups.sortKey} dir={groups.sortDir} onToggle={groups.toggle} />
                  </tr>
                </thead>
                <tbody>
                  {groups.visible.map((group) => (
                    <tr key={group.prefix}>
                      <td>{group.prefix}</td>
                      <td className="num">{formatCount(group.keys)}</td>
                      <td className="num">{formatBytes(group.knownBytes)}</td>
                      <td className="num">{formatCount(group.unknownSizeKeys)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <h3 className="admin-subhead">Крупные ключи снимка</h3>
      {data.kv.snapshotKeys.length === 0 ? (
        <p className="muted" role="status">Поимённых ключей снимка в ответе нет.</p>
      ) : (
        <>
          <TableSearch label="Поиск по ключам снимка" value={snapshotKeys.query}
            onInput={snapshotKeys.setQuery} testId="admin-storage-keys-search" />
          {snapshotKeys.visible.length === 0 ? (
            <p className="muted" role="status">Ключей по фильтру нет.</p>
          ) : (
            <div className="analytics-table-wrap" tabIndex={0} role="region"
              aria-label="Таблица: Крупные ключи снимка. Прокручивается по горизонтали">
              <table className="analytics-table">
                <caption className="sr-only">Крупные ключи снимка</caption>
                <thead>
                  <tr>
                    <SortTh label="Ключ KV" sortKey="key" activeKey={snapshotKeys.sortKey}
                      dir={snapshotKeys.sortDir} onToggle={snapshotKeys.toggle} />
                    <SortTh label="Размер значения" sortKey="bytes" numeric
                      activeKey={snapshotKeys.sortKey} dir={snapshotKeys.sortDir}
                      onToggle={snapshotKeys.toggle} />
                    <th scope="col" className="num">Доля лимита значения</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshotKeys.visible.map((row) => (
                    <tr key={row.key}>
                      <td>{row.key}</td>
                      <td className="num">
                        {row.bytes === null ? 'неизвестен изнутри' : formatBytes(row.bytes)}
                      </td>
                      <td className="num">
                        {percentOfLimit(row.bytes, kv.limits.valueBytes) ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <h3 className="admin-subhead">Строки D1</h3>
      <div className="analytics-stats">
        <Stat label="Связок матчинга" value={formatCount(d1.rows.matchLinks)} />
        <Stat label="Записей очереди матчинга" value={formatCount(d1.rows.matchQueue)} />
        <Stat label="Описаний тайтлов" value={formatCount(d1.rows.titleDescriptions)} />
        <Stat label="Описаний с текстом" value={formatCount(d1.rows.descriptionsWithText)} />
      </div>

      <h3 className="admin-subhead">Лимиты free-плана</h3>
      <p className="hint">
        Лимиты — справочные границы плана. Использование показано там, где
        его видно изнутри; где цифры нет, честно указан прочерк, а не ноль.
        Операции и запросы Cloudflare — в обзоре и системе.
      </p>
      <div className="analytics-table-wrap" tabIndex={0} role="region"
        aria-label="Таблица: Лимиты бесплатного плана. Прокручивается по горизонтали">
        <table className="analytics-table">
          <caption className="sr-only">Лимиты бесплатного плана</caption>
          <thead>
            <tr>
              <th scope="col">Лимит</th>
              <th scope="col" className="num">Граница</th>
              <th scope="col">Использование</th>
            </tr>
          </thead>
          <tbody>
            <LimitRow name="KV: хранение"
              limit={formatBytes(kv.limits.storageBytes)}
              usage={percentOfLimit(kv.knownBytes, kv.limits.storageBytes)
                ? `${formatBytes(kv.knownBytes)} известных размеров · ${percentOfLimit(kv.knownBytes, kv.limits.storageBytes)}`
                : undefined} />
            <LimitRow name="KV: размер значения" limit={formatBytes(kv.limits.valueBytes)}
              usage="по ключам снимка выше" />
            <LimitRow name="KV: чтения в день" limit={formatCount(kv.limits.readsPerDay)} />
            <LimitRow name="KV: записи в день" limit={formatCount(kv.limits.writesPerDay)} />
            <LimitRow name="KV: удаления в день" limit={formatCount(kv.limits.deletesPerDay)} />
            <LimitRow name="KV: списки в день" limit={formatCount(kv.limits.listsPerDay)} />
            <LimitRow name="D1: размер базы" limit={formatBytes(d1.limits.databaseBytes)}
              usage={d1.sizeBytes !== null
                ? `${formatBytes(d1.sizeBytes)} · ${percentOfLimit(d1.sizeBytes, d1.limits.databaseBytes) ?? 'доля неизвестна'}`
                : undefined} />
            <LimitRow name="D1: размер по аккаунту" limit={formatBytes(d1.limits.accountBytes)} />
            <LimitRow name="D1: строк чтения в день"
              limit={formatCount(d1.limits.rowsReadPerDay)} />
            <LimitRow name="D1: строк записи в день"
              limit={formatCount(d1.limits.rowsWrittenPerDay)} />
            <LimitRow name="Workers: запросы в день"
              limit={formatCount(data.workers.limits.requestsPerDay)} />
            <LimitRow name="Workers: CPU на запрос, мс"
              limit={formatCount(data.workers.limits.cpuMsPerRequest)} />
          </tbody>
        </table>
      </div>

      {data.gaps.some((gap) => !gap.includes('R2')) ? (
        <>
          <h3 className="admin-subhead">Границы данных хранилища</h3>
          <ul className="analytics-list muted small">
            {data.gaps.filter((gap) => !gap.includes('R2')).map((gap) => <li key={gap}>{gap}</li>)}
          </ul>
        </>
      ) : null}
    </>
  );
}

function StorageBlock() {
  const { data, error, loading, reload } = useLoader<AdminStorage>(fetchAdminStorage);
  return (
    <Block title="Хранилище каталога" testId="admin-catalog-storage" wide
      hint="Размеры и группы ключей каталога и базы изнутри; аналитика Cloudflare — в обзоре и системе.">
      <StatusBar
        generatedAt={data?.generatedAt ?? null}
        loading={loading}
        error={error}
        hasData={data !== null}
        level={data?.kv.truncated ? 'warn' : undefined}
        levelText={data?.kv.truncated
          ? 'Список ключей KV обрезан: суммы неполные'
          : data ? 'Данные хранилища актуальны' : undefined}
        onRefresh={() => void reload()}
        testId="admin-storage-refresh"
      />
      {error && !data ? (
        <ErrorState error={error} returnTo="/admin/catalog"
          onRetry={() => void reload()} />
      ) : !data ? (
        <Loading what="хранилище" />
      ) : (
        <StorageBody data={data} />
      )}
    </Block>
  );
}

const HIDDEN_PAGE_SIZE = 20;

function hiddenRuleText(rule: HiddenCatalogPage['rule']): string {
  const parts: string[] = [];
  if (rule.genres.length > 0) parts.push(`жанр ${rule.genres.join(' / ')}`);
  if (rule.ageRatings.length > 0) {
    const ratings = rule.ageRatings.map((r) => (r.toLowerCase() === 'rx' ? 'Rx' : r));
    parts.push(`возрастной рейтинг ${ratings.join(' / ')}`);
  }
  return parts.length > 0
    ? `Правило скрытия: ${parts.join(', ')}. Ручное решение перекрывает правило.`
    : 'Правило скрытия backend не отдал. Ручное решение перекрывает правило.';
}

function HiddenCatalogRow({ item, busy, onAction }: {
  item: HiddenCatalogItem;
  busy: boolean;
  onAction: (item: HiddenCatalogItem, override: HiddenCatalogOverride | null) => void;
}) {
  const title = hiddenCatalogTitle(item);
  const meta = [
    item.year ? String(item.year) : null,
    typeLabel(item.type),
    item.ageRating ? `рейтинг ${item.ageRating.toLowerCase() === 'rx' ? 'Rx' : item.ageRating}` : null,
    item.rating !== null ? `оценка ${item.rating.toLocaleString('ru-RU')}` : null,
  ].filter(Boolean).join(' · ');
  return (
    <li className="admin-hidden-row" data-testid={`admin-hidden-row-${item.shikimoriId}`}>
      {item.posterUrl ? (
        <img className="admin-hidden-poster" src={item.posterUrl} alt=""
          width={48} height={68} loading="lazy" referrerPolicy="no-referrer" />
      ) : (
        <span className="admin-hidden-poster admin-hidden-poster-empty" aria-hidden="true" />
      )}
      <div className="admin-hidden-main">
        <p className="admin-hidden-title">{title}</p>
        {meta ? <p className="hint">{meta}</p> : null}
        {item.genres.length > 0 ? (
          <p className="hint">{item.genres.join(', ')}</p>
        ) : null}
        <p className={`admin-hidden-state${item.hidden ? ' is-hidden' : ''}`}>
          {hiddenCatalogStateLabel(item)}
          {item.override ? ` · ручной override: ${item.override}` : ''}
        </p>
      </div>
      <div className="admin-hidden-actions">
        {hiddenCatalogActions(item).map((action) => (
          <button key={action.label} type="button"
            className="btn btn-ghost"
            disabled={busy}
            data-testid={`admin-hidden-${action.override ?? 'reset'}-${item.shikimoriId}`}
            aria-label={`${action.label}: ${title}`}
            onClick={() => onAction(item, action.override)}>
            {busy ? 'Сохраняем…' : action.label}
          </button>
        ))}
      </div>
    </li>
  );
}

/**
 * Скрытый каталог 18+: счётчики, правило, список скрытых по умолчанию,
 * поиск по всему каталогу для ручного скрытия и override на строку.
 * Виден только ролям админки каталога; ошибка загрузки честно отличается
 * от пустого списка и повторяется кнопкой.
 */
function HiddenCatalogBlock({ user }: { user: User }) {
  const [data, setData] = useState<HiddenCatalogPage | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<HiddenCatalogFilter>('hidden');
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async (
    nextPage: number, nextQuery: string, nextFilter: HiddenCatalogFilter,
  ) => {
    const request = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const result = await fetchHiddenCatalog({
        q: nextQuery, page: nextPage, pageSize: HIDDEN_PAGE_SIZE, filter: nextFilter,
      });
      if (requestRef.current !== request) return;
      // Страница уехала за конец после действия или фильтра: возвращаемся
      // на последнюю существующую, а не показываем пустоту.
      const lastPage = Math.max(1, Math.ceil(result.total / HIDDEN_PAGE_SIZE));
      if (result.total > 0 && nextPage > lastPage) {
        setPage(lastPage);
        return;
      }
      setData(result);
    } catch (e) {
      if (requestRef.current === request) setError(e);
    } finally {
      if (requestRef.current === request) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(
      () => { void load(page, query, filter); }, query ? 300 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [load, page, query, filter]);

  const reload = useCallback(
    () => load(page, query, filter), [load, page, query, filter],
  );

  if (!canManageHiddenCatalog(user.role)) return null;

  const applyOverride = async (
    item: HiddenCatalogItem, override: HiddenCatalogOverride | null,
  ) => {
    setBusyId(item.shikimoriId);
    setNotice(null);
    setActionError(null);
    try {
      const result = await setHiddenCatalogOverride(item.shikimoriId, override);
      const title = hiddenCatalogTitle(item);
      const what = override === 'hide'
        ? `«${title}» скрыт вручную.`
        : override === 'show'
          ? `«${title}» показан вручную.`
          : `«${title}» возвращён под правило скрытия.`;
      const when = result.applied === 'next_rebuild'
        ? ' Применится при следующей пересборке каталога.'
        : result.applied === 'immediate'
          ? ' Применено сразу.'
          : '';
      setNotice(what + when);
      await reload();
    } catch (e) {
      setActionError(adminErrorMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  const counters = data?.counters;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / HIDDEN_PAGE_SIZE)) : 1;
  const from = data && data.items.length ? (page - 1) * HIDDEN_PAGE_SIZE + 1 : 0;
  const to = data ? (page - 1) * HIDDEN_PAGE_SIZE + data.items.length : 0;

  return (
    <Block title="Скрытый каталог 18+" testId="admin-hidden-catalog" wide
      hint="Тайтлы, которые участники не видят в каталоге, и ручные решения поверх правила.">
      {notice ? (
        <p className="alert admin-notice" role="status" data-testid="admin-hidden-notice">
          {notice}
        </p>
      ) : null}
      {actionError ? <p className="alert" role="alert">{actionError}</p> : null}
      {error && data ? (
        <p className="alert" role="alert">
          Не удалось обновить список: {adminErrorMessage(error)} Показаны прежние данные.{' '}
          <button type="button" className="btn btn-ghost" onClick={() => void reload()}>
            Повторить
          </button>
        </p>
      ) : null}

      {error && !data ? (
        <div data-testid="admin-hidden-error">
          <ErrorState error={error} returnTo="/admin/catalog"
            onRetry={() => void reload()} />
        </div>
      ) : !data ? (
        <Loading what="скрытый каталог" />
      ) : (
        <>
          <div className="analytics-stats">
            <Stat label="Всего тайтлов" value={formatCount(counters?.totalTitles)} />
            <Stat label="Скрыто" value={formatCount(counters?.hidden)} />
            <Stat label="По жанру" value={formatCount(counters?.byGenre)} />
            <Stat label="По рейтингу Rx" value={formatCount(counters?.byAgeRating)} />
            <Stat label="Скрыто вручную" value={formatCount(counters?.manualHide)} />
            <Stat label="Показано вручную" value={formatCount(counters?.manualShow)} />
          </div>
          <p className="hint" data-testid="admin-hidden-rule">{hiddenRuleText(data.rule)}</p>

          <div className="toolbar admin-hidden-toolbar">
            <label className="field grow">
              <span className="field-label">Поиск по названию</span>
              <input className="input" type="search" value={query}
                placeholder="Название тайтла, включая обычные"
                data-testid="admin-hidden-search"
                onInput={(e) => {
                  const value = (e.target as HTMLInputElement).value;
                  setQuery(value);
                  setPage(1);
                  // Поиск ищет и обычные тайтлы для ручного скрытия:
                  // из списка скрытых по умолчанию переходим на все.
                  if (value.trim() && filter === 'hidden') setFilter('all');
                }} />
            </label>
            <label className="field">
              <span className="field-label">Фильтр</span>
              <select className="input admin-native-select" value={filter}
                data-testid="admin-hidden-filter"
                onChange={(e) => {
                  setFilter((e.target as HTMLSelectElement).value as HiddenCatalogFilter);
                  setPage(1);
                }}>
                {HIDDEN_CATALOG_FILTERS.map((option) => (
                  <option key={option.id} value={option.id}>{option.label}</option>
                ))}
              </select>
            </label>
          </div>

          <p className="admin-shown" role="status">
            {loading
              ? 'Загружаем…'
              : data.total === 0
                ? 'Ничего не нашлось по этому поиску и фильтру.'
                : `Показано ${from}–${to} из ${formatCount(data.total)}`}
          </p>

          {data.items.length === 0 ? (
            <p className="muted" role="status" data-testid="admin-hidden-empty">
              {query.trim() || filter !== 'hidden'
                ? 'По этому поиску и фильтру тайтлов нет. Измените запрос или фильтр.'
                : 'Скрытых тайтлов нет: правило сейчас ничего не скрывает.'}
            </p>
          ) : (
            <ul className="admin-hidden-list">
              {data.items.map((item) => (
                <HiddenCatalogRow key={item.shikimoriId} item={item}
                  busy={busyId === item.shikimoriId}
                  onAction={(row, override) => void applyOverride(row, override)} />
              ))}
            </ul>
          )}

          <nav className="admin-pagination" aria-label="Страницы скрытого каталога">
            <button type="button" className="btn btn-ghost"
              disabled={page <= 1 || loading}
              data-testid="admin-hidden-prev"
              onClick={() => setPage(Math.max(1, page - 1))}>
              Назад
            </button>
            <span className="muted small">Страница {page} из {totalPages}</span>
            <button type="button" className="btn btn-ghost"
              disabled={page >= totalPages || loading}
              data-testid="admin-hidden-next"
              onClick={() => setPage(page + 1)}>
              Вперёд
            </button>
          </nav>
        </>
      )}
    </Block>
  );
}

function CatalogContent({ user }: { user: User }) {
  const { data, error, loading, reload } = useLoader<AdminCatalog>(fetchAdminCatalog);
  const [confirmRebuild, setConfirmRebuild] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const mayRebuild = canRebuildCatalog(user.role);

  const doRebuild = async () => {
    setRebuilding(true);
    setNotice(null);
    setActionError(null);
    try {
      const result = await rebuildCatalog();
      setNotice(result.message ?? 'Пересборка каталога запущена. Обновите раздел через минуту.');
      setConfirmRebuild(false);
      await reload();
    } catch (e) {
      setActionError(adminErrorMessage(e));
      setConfirmRebuild(false);
    } finally {
      setRebuilding(false);
    }
  };

  const catalog = data?.catalog ?? null;
  const degraded = catalog?.snapshot.degraded.length ?? 0;

  return (
    <>
      <StatusBar
        generatedAt={data?.generatedAt ?? null}
        loading={loading}
        error={error}
        hasData={data !== null}
        level={data && !catalog ? 'error' : degraded > 0 ? 'warn' : undefined}
        levelText={data && !catalog
          ? 'Блок каталога недоступен'
          : degraded > 0
            ? `Деградировавших источников: ${degraded}`
            : data ? 'Данные каталога актуальны' : undefined}
        onRefresh={() => void reload()}
        testId="admin-catalog-refresh"
      />
      {mayRebuild ? (
        <div className="admin-action-row">
          <button type="button" className="btn btn-primary" disabled={rebuilding}
            data-testid="admin-catalog-rebuild" onClick={() => setConfirmRebuild(true)}>
            {rebuilding ? 'Пересобираем…' : 'Пересобрать каталог'}
          </button>
        </div>
      ) : null}
      {notice ? <p className="alert admin-notice" role="status">{notice}</p> : null}
      {actionError ? <p className="alert" role="alert">{actionError}</p> : null}

      {error && !data ? (
        <ErrorState error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <Loading what="каталог" />
      ) : !catalog ? (
        <>
          <Unavailable what="Каталог" />
          <StorageBlock />
          <Boundaries unavailableBlocks={data.unavailableBlocks} gaps={data.gaps} />
        </>
      ) : (
        <div className="analytics-grid">
          <Block title="Снимок каталога" testId="admin-catalog-snapshot">
            <SnapshotStats catalog={catalog} />
            {!mayRebuild ? (
              <p className="hint">Пересборку снимка запускает только разработчик.</p>
            ) : null}
          </Block>

          <Block title="Озвучки" testId="admin-catalog-voices">
            <VoicesBlock catalog={catalog} />
          </Block>

          <Block title="Проверка полноты" testId="admin-catalog-completeness" wide>
            <CompletenessBlock catalog={catalog} />
          </Block>

          <Block title="Источники и релизы" testId="admin-catalog-sources" wide
            hint="Времена пересборки: обновление прогресса, завершение цикла, проверка дельты и срок полного цикла.">
            <SourcesBlock catalog={catalog} />
          </Block>

          <Block title="Матчинг: очередь и связки" testId="admin-catalog-matching" wide>
            <MatchingSummary catalog={catalog} />
            <h3 className="admin-subhead">По источникам</h3>
            <MatchingSourcesTable catalog={catalog} />
          </Block>

          <StorageBlock />

          <Boundaries unavailableBlocks={data.unavailableBlocks} gaps={data.gaps} />
        </div>
      )}

      <HiddenCatalogBlock user={user} />

      <AppDialog
        open={confirmRebuild}
        onOpenChange={(open) => { if (!open) setConfirmRebuild(false); }}
        title="Пересобрать каталог?"
        testId="rebuild-dialog"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmRebuild(false)}>
              Отмена
            </button>
            <button type="button" className="btn btn-primary" data-testid="rebuild-confirm"
              disabled={rebuilding} onClick={() => void doRebuild()}>
              Пересобрать
            </button>
          </>
        )}
      >
        Источники будут опрошены заново и снимок каталога обновится.
        Текущий снимок продолжит отдаваться участникам до конца пересборки.
      </AppDialog>
    </>
  );
}

export function AdminCatalogPage() {
  return (
    <AdminShell section="catalog">
      {(user) => <CatalogContent user={user} />}
    </AdminShell>
  );
}
// --- люди ---

function PersonAvatar({ person }: { person: AdminPerson }) {
  if (person.avatarUrl) {
    return (
      <img className="avatar" src={person.avatarUrl} alt="" width={40} height={40}
        referrerPolicy="no-referrer" />
    );
  }
  return (
    <span className="avatar avatar-fallback admin-person-avatar" aria-hidden="true">
      {personDisplayName(person).slice(0, 1).toUpperCase()}
    </span>
  );
}

function PeopleContent({ user }: { user: User }) {
  const [data, setData] = useState<AdminPeople | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const [pendingRole, setPendingRole] = useState<{ person: AdminPerson; role: Role } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const requestRef = useRef(0);
  const mayChangeRoles = canChangeRoles(user.role);
  const mayManageInvites = canManageInvites(user.role);
  const invitesUnavailable = data?.unavailableBlocks.includes('invites') ?? false;
  const pageSize = 30;

  const load = useCallback(async (nextOffset: number, nextQuery: string, nextRole: string) => {
    const request = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const page = await fetchAdminPeople({
        limit: pageSize, offset: nextOffset, query: nextQuery, role: nextRole,
      });
      if (requestRef.current !== request) return;
      // Страница уехала за конец после смены роли/фильтра: честно
      // возвращаемся на последнюю существующую, а не показываем пустоту.
      if (page.users.length === 0 && page.filteredTotal > 0 && nextOffset >= page.filteredTotal) {
        const last = Math.floor((page.filteredTotal - 1) / pageSize) * pageSize;
        setOffset(last);
        return;
      }
      setData(page);
    } catch (e) {
      if (requestRef.current === request) setError(e);
    } finally {
      if (requestRef.current === request) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(offset, query, roleFilter); }, query ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [load, offset, query, roleFilter]);

  const reload = useCallback(() => load(offset, query, roleFilter), [load, offset, query, roleFilter]);

  const applyRole = async () => {
    if (!pendingRole || !data) return;
    const { person, role } = pendingRole;
    const developers = data.counts.byRole.developer;
    if (person.role === 'developer' && role !== 'developer' && developers <= 1) {
      setActionError('Нельзя убрать последнего разработчика AnHub.');
      setPendingRole(null);
      return;
    }
    setBusyId(person.id);
    setNotice(null);
    setActionError(null);
    try {
      const updated = await updatePersonRole(person.id, role);
      const nextRole = updated?.role ?? role;
      setData((prev) => (prev ? {
        ...prev,
        users: prev.users.map((u) => (u.id === person.id
          ? { ...u, ...(updated ?? {}), role: nextRole }
          : u)),
        counts: {
          ...prev.counts,
          byRole: {
            ...prev.counts.byRole,
            [person.role]: Math.max(0, prev.counts.byRole[person.role] - 1),
            [nextRole]: prev.counts.byRole[nextRole] + 1,
          },
        },
      } : prev));
      setNotice(`Роль ${personDisplayName(person)}: ${roleLabel(role)}.`);
      setPendingRole(null);
    } catch (e) {
      setActionError(adminErrorMessage(e));
      setPendingRole(null);
    } finally {
      setBusyId(null);
    }
  };

  const filtersActive = query.trim() !== '' || roleFilter !== 'all';
  const from = data && data.users.length ? offset + 1 : 0;
  const to = data ? offset + data.users.length : 0;

  return (
    <>
      <StatusBar
        generatedAt={data?.generatedAt ?? null}
        loading={loading}
        error={error}
        hasData={data !== null}
        level={invitesUnavailable ? 'warn' : undefined}
        levelText={invitesUnavailable
          ? 'Блок приглашений не ответил; участники актуальны'
          : mayChangeRoles
            ? 'Роли меняет разработчик; свою роль и последнего разработчика убрать нельзя'
            : mayManageInvites
              ? 'Роли меняет только разработчик. Приглашения доступны ниже'
              : 'Модератор видит участников; роли и приглашения ему недоступны'}
        onRefresh={() => void reload()}
        testId="admin-people-refresh"
      />
      {notice ? <p className="alert admin-notice" role="status">{notice}</p> : null}
      {actionError ? <p className="alert" role="alert">{actionError}</p> : null}

      {error && !data ? (
        <ErrorState error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <Loading what="участников" />
      ) : (
        <div className="analytics-grid admin-people-grid">
          <Block title="Участники" testId="admin-people" wide={!mayManageInvites}>
            <div className="analytics-stats">
              <Stat label="Всего людей" value={formatCount(data.counts.total)} />
              {ROLES.map((role) => (
                <Stat key={role} label={roleLabel(role)}
                  value={formatCount(data.counts.byRole[role])} />
              ))}
              <Stat label="С привязкой Shikimori"
                value={formatCount(data.counts.shikimoriLinked)} />
            </div>

            <div className="toolbar admin-people-toolbar">
              <label className="field grow">
                <span className="field-label">Поиск</span>
                <input className="input" type="search" value={query}
                  placeholder="Имя, статус, username или Shikimori"
                  data-testid="admin-people-search"
                  onInput={(e) => {
                    setQuery((e.target as HTMLInputElement).value);
                    setOffset(0);
                  }} />
              </label>
              <label className="field">
                <span className="field-label">Роль</span>
                <select className="input admin-native-select" value={roleFilter}
                  data-testid="admin-people-role-filter"
                  onChange={(e) => {
                    setRoleFilter((e.target as HTMLSelectElement).value);
                    setOffset(0);
                  }}>
                  <option value="all">Все роли</option>
                  {ROLES.map((role) => (
                    <option key={role} value={role}>{roleLabel(role)}</option>
                  ))}
                </select>
              </label>
            </div>

            <p className="muted small admin-shown" role="status" data-testid="admin-people-shown">
              {data.filteredTotal === 0
                ? 'Показано 0'
                : `Показано ${from}–${to} из ${formatCount(data.filteredTotal)}`}
              {filtersActive ? ' по фильтру' : ''}
              {loading ? ' · обновляем…' : ''}
            </p>

            {data.users.length === 0 ? (
              <div className="empty-state" role="status" data-testid="admin-people-empty">
                <strong>{data.counts.total === 0 ? 'Участников пока нет.' : 'Никого не нашлось.'}</strong>
                <span>
                  {data.counts.total === 0
                    ? 'Список пуст: всего 0.'
                    : 'Измените поиск или фильтр роли.'}
                </span>
                {filtersActive ? (
                  <button type="button" className="btn btn-ghost"
                    onClick={() => { setQuery(''); setRoleFilter('all'); setOffset(0); }}>
                    Сбросить фильтры
                  </button>
                ) : null}
              </div>
            ) : (
              <ul className="admin-people-list">
                {data.users.map((person) => {
                  const isSelf = person.id === user.id;
                  const displayName = personDisplayName(person);
                  const lastDeveloper = person.role === 'developer'
                    && data.counts.byRole.developer <= 1;
                  return (
                    <li key={person.id} className="admin-person-row" data-testid="admin-person">
                      <PersonAvatar person={person} />
                      <span className="admin-person-main">
                        <strong className="admin-person-name">
                          {displayName}
                          {isSelf ? <span className="admin-self-label">вы</span> : null}
                        </strong>
                        {person.displayName && person.displayName !== person.username ? (
                          <span className="muted small">@{person.username}</span>
                        ) : null}
                        {person.statusLine ? (
                          <span className="admin-person-status">{person.statusLine}</span>
                        ) : null}
                        <span className="muted small">
                          {person.shikimori
                            ? `Shikimori: ${person.shikimori.username}`
                            : 'Shikimori не привязан'}
                          {person.createdAt
                            ? ` · с ${formatDateTime(person.createdAt)}`
                            : ' · дата регистрации: нет данных'}
                        </span>
                        {isSelf && mayChangeRoles ? (
                          <span className="muted small">Свою роль изменить нельзя.</span>
                        ) : lastDeveloper && mayChangeRoles ? (
                          <span className="muted small">Последний разработчик: понизить нельзя.</span>
                        ) : null}
                      </span>
                      {mayChangeRoles && !isSelf ? (
                        <label className="admin-person-role">
                          <span className="field-label">Роль: {displayName}</span>
                          <select className="input admin-native-select" value={person.role}
                            disabled={busyId === person.id}
                            data-testid={`admin-person-role-${person.id}`}
                            onChange={(e) => {
                              const role = normalizeRole((e.target as HTMLSelectElement).value);
                              if (person.role === 'developer' && role !== 'developer'
                                && data.counts.byRole.developer <= 1) {
                                setActionError('Нельзя убрать последнего разработчика AnHub.');
                                (e.target as HTMLSelectElement).value = person.role;
                                return;
                              }
                              if (role !== person.role) setPendingRole({ person, role });
                            }}>
                            {ROLES.map((role) => (
                              <option key={role} value={role}>{roleLabel(role)}</option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <span className={`admin-role-label admin-role-${person.role}`}>
                          {roleLabel(person.role)}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {data.filteredTotal > pageSize ? (
              <nav className="admin-pagination" aria-label="Страницы участников">
                <button type="button" className="btn btn-ghost" disabled={offset === 0 || loading}
                  data-testid="admin-people-prev"
                  onClick={() => setOffset(Math.max(0, offset - pageSize))}>
                  Назад
                </button>
                <span className="muted small">
                  Страница {Math.floor(offset / pageSize) + 1} из {Math.ceil(data.filteredTotal / pageSize)}
                </span>
                <button type="button" className="btn btn-ghost"
                  disabled={offset + pageSize >= data.filteredTotal || loading}
                  data-testid="admin-people-next"
                  onClick={() => setOffset(offset + pageSize)}>
                  Вперёд
                </button>
              </nav>
            ) : null}
          </Block>

          {mayManageInvites ? (
            <InvitesPanel
              userRole={normalizeRole(user.role)}
              initialInvites={data.invites ?? []}
              total={data.invitesTotal}
              truncated={data.invitesTruncated}
              unavailable={invitesUnavailable}
              onRetry={() => void reload()}
              className="card analytics-block"
              people={data.users}
            />
          ) : (
            <Block title="Приглашения" testId="admin-people-invites-hidden">
              <p className="muted" role="status">
                Приглашения модератору не показываются: список недоступен этой роли,
                а не пуст.
              </p>
            </Block>
          )}
          {data.unavailableBlocks.filter((block) => block !== 'invites').length > 0 ? (
            <Block title="Границы данных" testId="admin-people-gaps" wide>
              <p className="alert" role="status">
                Не ответили блоки: {data.unavailableBlocks
                  .filter((block) => block !== 'invites').join(', ')}.
                Их данные не показаны, а не заменены нулями.
              </p>
            </Block>
          ) : null}
        </div>
      )}

      <AppDialog
        open={pendingRole !== null}
        onOpenChange={(open) => { if (!open) setPendingRole(null); }}
        title="Изменить роль?"
        testId="role-dialog"
        footer={(
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setPendingRole(null)}>
              Отмена
            </button>
            <button type="button" className="btn btn-primary" data-testid="role-confirm"
              disabled={busyId !== null} onClick={() => void applyRole()}>
              Изменить
            </button>
          </>
        )}
      >
        {pendingRole
          ? `${personDisplayName(pendingRole.person)}: ${roleLabel(pendingRole.person.role)} → ${roleLabel(pendingRole.role)}. Доступы в админке изменятся сразу.`
          : ''}
      </AppDialog>
    </>
  );
}

export function AdminPeoplePage() {
  return (
    <AdminShell section="people">
      {(user) => <PeopleContent user={user} />}
    </AdminShell>
  );
}


// --- система (только developer) ---

function ProvidersBlock({ data }: { data: AdminSystem }) {
  const table = useTableControls(
    data.providers,
    (row) => providerLabel(row.provider),
    {
      provider: (r) => providerLabel(r.provider),
      attempts: (r) => r.attempts,
      successes: (r) => r.successes,
      failures: (r) => r.failures,
      rate: (r) => successRate(r),
      cache: (r) => r.cacheHits,
      since: (r) => r.countingSince,
    },
    'provider',
  );
  if (data.providers.length === 0) {
    return data.unavailableBlocks.includes('catalog')
      ? <Unavailable what="Провайдеры потока" />
      : <p className="muted" role="status">Счётчиков провайдеров пока нет: звенья потока ещё не срабатывали после включения учёта.</p>;
  }
  return (
    <>
      <TableSearch label="Поиск по провайдерам" value={table.query}
        onInput={table.setQuery} testId="admin-providers-search" />
      {table.visible.length === 0 ? (
        <p className="muted" role="status">Провайдеров по фильтру нет.</p>
      ) : (
        <div className="analytics-table-wrap" tabIndex={0} role="region"
          aria-label="Таблица: Провайдеры потока. Прокручивается по горизонтали">
          <table className="analytics-table">
            <caption className="sr-only">Провайдеры потока</caption>
            <thead>
              <tr>
                <SortTh label="Звено" sortKey="provider" activeKey={table.sortKey}
                  dir={table.sortDir} onToggle={table.toggle} />
                <SortTh label="Попыток" sortKey="attempts" numeric
                  activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                <SortTh label="Успехов" sortKey="successes" numeric
                  activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                <SortTh label="Отказов" sortKey="failures" numeric
                  activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                <SortTh label="Успешность" sortKey="rate" numeric
                  activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                <SortTh label="Попаданий в кэш" sortKey="cache" numeric
                  activeKey={table.sortKey} dir={table.sortDir} onToggle={table.toggle} />
                <SortTh label="Учёт с" sortKey="since" activeKey={table.sortKey}
                  dir={table.sortDir} onToggle={table.toggle} />
                <th scope="col">Последний успех</th>
                <th scope="col">Последний отказ</th>
              </tr>
            </thead>
            <tbody>
              {table.visible.map((row) => {
                const rate = successRate(row);
                return (
                  <tr key={row.provider}>
                    <td>{providerLabel(row.provider)}</td>
                    <td className="num">{formatCount(row.attempts)}</td>
                    <td className="num">{formatCount(row.successes)}</td>
                    <td className="num">{formatCount(row.failures)}</td>
                    <td className="num">{rate === null ? '—' : `${rate}%`}</td>
                    <td className="num">{formatCount(row.cacheHits)}</td>
                    <td>{row.countingSince
                      ? formatDateTime(row.countingSince)
                      : 'нет данных'}</td>
                    <td>{formatDateTime(row.lastSuccessAt)}</td>
                    <td>
                      {formatDateTime(row.lastFailureAt)}
                      {row.lastCode ? <span className="hint"> · {row.lastCode}</span> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint">
        Счётчики каждого звена ведутся с его времени «Учёт с». Настоящий ноль
        попыток означает «ещё не срабатывало», прочерк — что поле не отдано.
      </p>
    </>
  );
}

function SystemContent() {
  const { data, error, loading, reload } = useLoader<AdminSystem>(fetchAdminSystem);
  useEffect(() => {
    if (data) publishAdminBadges(systemProblemBadges(data), ['system']);
  }, [data]);
  return (
    <>
      <StatusBar
        generatedAt={data?.generatedAt ?? null}
        loading={loading}
        error={error}
        hasData={data !== null}
        level={data && data.errors.length > 0 ? 'warn'
          : data && data.unavailableBlocks.length > 0 ? 'warn' : undefined}
        levelText={data && data.errors.length > 0
          ? `Последних ошибок источников: ${data.errors.length}`
          : data && data.unavailableBlocks.length > 0
            ? `Не ответили блоки: ${data.unavailableBlocks.join(', ')}`
            : data ? 'Данные системы актуальны' : undefined}
        onRefresh={() => void reload()}
        testId="admin-system-refresh"
      />
      {error && !data ? (
        <ErrorState error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <Loading what="систему" />
      ) : (
        <SystemBody data={data} />
      )}
    </>
  );
}

function SystemBody({ data }: { data: AdminSystem }) {
  const catalog = data.catalog;
  return (
    <div className="analytics-grid">
      <Block title="Провайдеры потока" testId="admin-system-providers" wide
        hint="Счётчики звеньев выдачи потока с момента включения учёта каждого звена.">
        <ProvidersBlock data={data} />
      </Block>

      <Block title="Ошибки источников" testId="admin-system-errors">
        {data.errors.length === 0 ? (
          data.unavailableBlocks.includes('catalog')
            ? <Unavailable what="Ошибки источников" />
            : <p className="muted" role="status">Последних ошибок пересборки нет.</p>
        ) : (
          <ul className="analytics-list">
            {data.errors.map((errorRow) => (
              <li key={errorRow.source}>
                <strong>{sourceLabel(errorRow.source)}</strong>
                <span className="muted small"> · {formatDateTime(errorRow.at)}</span>
                <span className="analytics-error-text">{errorRow.message}</span>
              </li>
            ))}
          </ul>
        )}
        {catalog && (catalog.sourcesSummary?.degraded.length ?? 0) > 0 ? (
          <p className="alert" role="status">
            Деградировавшие источники:{' '}
            {(catalog.sourcesSummary?.degraded ?? []).map(sourceLabel).join(', ')}.
          </p>
        ) : null}
        {catalog && catalog.sources.length > 0 ? (
          <>
            <h3 className="admin-subhead">Состояние источников</h3>
            <ul className="analytics-list muted small">
              {catalog.sources.map((row) => (
                <li key={row.source}>
                  <strong>{sourceLabel(row.source)}</strong>
                  {' · '}
                  {row.disabled
                    ? <span className="muted">отключён</span>
                    : row.degraded
                      ? <span className="analytics-bad">деградация</span>
                      : <span className="analytics-ok">в норме</span>}
                  {row.lastError
                    ? <span className="analytics-error-text">
                      {row.lastError.message} · {formatDateTime(row.lastError.at)}
                    </span>
                    : null}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </Block>

      <Block title="Сессии" testId="admin-system-sessions"
        hint="Системные данные: раздел и блок видит только разработчик.">
        {data.sessions ? (
          <div className="analytics-stats">
            <Stat label="Активных сессий" value={formatCount(data.sessions.active)}
              hint={`всего ${formatCount(data.sessions.total)} · истекло ${formatCount(data.sessions.expired)}`} />
            <Stat label="Людей с активной сессией"
              value={formatCount(data.sessions.usersWithActiveSessions)} />
            <Stat label="Сессий истекает за 7 дней"
              value={formatCount(data.sessions.expiringWithin7Days)} />
          </div>
        ) : data.unavailableBlocks.includes('sessions') ? (
          <Unavailable what="Сессии" />
        ) : (
          <NoData what="блок сессий в ответе отсутствует" />
        )}
      </Block>

      <Block title="Cloudflare" testId="admin-system-cloudflare" wide
        hint="Полная таблица только для разработчика: воркеры AnHub, KV, D1 и Pages.">
        <CloudflareFull data={data.cloudflare} />
      </Block>

      {catalog?.hasSnapshot ? (
        <Block title="Снимок каталога" testId="admin-system-snapshot" wide>
          <SnapshotStats catalog={catalog} />
        </Block>
      ) : null}

      <Boundaries
        unavailableBlocks={data.unavailableBlocks}
        gaps={data.gaps}
        extra={[
          'Телеметрия Cloudflare показывает только воркеры AnHub и аккаунтный итог квоты; чужие воркеры аккаунта в таблицу не попадают.',
          'Здесь только агрегаты и счётчики, без персональных данных и секретов.',
        ]}
      />
    </div>
  );
}

export function AdminSystemPage() {
  return (
    <AdminShell section="system">
      {() => <SystemContent />}
    </AdminShell>
  );
}
