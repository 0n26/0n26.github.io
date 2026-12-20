// Разделы админки AnHub: обзор, каталог, люди, система.
// Очередь матчинга — AdminMatching.tsx, оболочка и матрица ролей —
// AdminShell.tsx + app/admin.ts. Данные: /api/admin/overview|catalog|people|system.
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { Role, User } from '../app/api';
import {
  ROLES, adminErrorMessage, canChangeRoles, canManageInvites, canRebuildCatalog,
  fetchAdminCatalog, fetchAdminOverview, fetchAdminPeople, fetchAdminStorage,
  fetchAdminSystem,
  normalizeRole, overviewHealth, rebuildCatalog, roleLabel, updatePersonRole,
  type AdminCatalog, type AdminOverview, type AdminPeople, type AdminPerson,
  type AdminStorage, type AdminSystem,
} from '../app/admin';
import {
  COMPLETENESS_LABELS,
  formatAge, formatBytes, formatCount, formatDateTime, formatPercent, percentOfLimit,
  providerLabel, successRate,
  type CatalogAnalytics,
} from '../app/analytics';
import { sourceLabel, statusLabel, typeLabel } from '../app/catalog';
import { InvitesPanel } from '../ui/InvitesPanel';
import { ErrorState } from '../ui/States';
import { AppDialog } from '../ui/overlays/Dialog';
import { AppSelect } from '../ui/overlays/Select';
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

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="analytics-stat">
      <span className="analytics-stat-value">{value}</span>
      <span className="muted small">{label}</span>
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

function Block({ title, children, testId }: {
  title: string; children: ComponentChildren; testId: string;
}) {
  return (
    <section className="card analytics-block" data-testid={testId}>
      <h2 className="card-title">{title}</h2>
      {children}
    </section>
  );
}

function Unavailable({ what }: { what: string }) {
  return <p className="muted" role="status">Блок «{what}» временно недоступен: сервис не ответил.</p>;
}

function RefreshButton({ loading, onClick, testId }: {
  loading: boolean; onClick: () => void; testId: string;
}) {
  return (
    <button type="button" className="btn btn-ghost" disabled={loading}
      data-testid={testId} onClick={onClick}>
      {loading ? 'Обновляем…' : 'Обновить'}
    </button>
  );
}

function UpdatedAt({ value }: { value: string | null }) {
  return value ? <p className="muted small">Обновлено: {formatDateTime(value)}.</p> : null;
}

function Boundaries({ unavailableBlocks, gaps }: { unavailableBlocks: string[]; gaps: string[] }) {
  if (unavailableBlocks.length === 0 && gaps.length === 0) return null;
  return (
    <Block title="Границы данных" testId="admin-gaps">
      {unavailableBlocks.length > 0 ? (
        <p className="alert" role="status">
          Не ответили блоки: {unavailableBlocks.join(', ')}. Остальные данные актуальны.
        </p>
      ) : null}
      {gaps.length > 0 ? (
        <ul className="analytics-list muted small">
          {gaps.map((gap) => <li key={gap}>{gap}</li>)}
        </ul>
      ) : null}
    </Block>
  );
}

function SnapshotStats({ catalog }: { catalog: CatalogAnalytics }) {
  const snapshot = catalog.snapshot;
  if (!snapshot.present) {
    return (
      <p className="muted" role="status">
        Снимка каталога ещё нет: каталог не собран.
      </p>
    );
  }
  return (
    <>
      <div className="analytics-stats">
        <Stat label="Карточек" value={formatCount(snapshot.titles)} />
        <Stat label="Релизов в снимке" value={formatCount(snapshot.releases)} />
        <Stat label="Версия снимка" value={String(snapshot.version ?? '—')} />
        <Stat label="Собран" value={formatAge(snapshot.ageSeconds)}
          hint={formatDateTime(snapshot.builtAt)} />
        <Stat label="Карточек без релизов" value={formatCount(snapshot.titlesWithoutReleases)} />
        <Stat label="Деградировавших источников" value={formatCount(snapshot.degraded.length)}
          hint={snapshot.degraded.map(sourceLabel).join(', ') || undefined} />
      </div>
      {snapshot.stats ? (
        <p className="muted small">
          Последняя фаза: релизов {formatCount(snapshot.stats.releases)},
          связано {formatCount(snapshot.stats.matched)},
          в очереди {formatCount(snapshot.stats.queued)},
          не связано {formatCount(snapshot.stats.unmatched)}
          {snapshot.stats.uniqueTitles !== undefined
            ? `, уникальных тайтлов ${formatCount(snapshot.stats.uniqueTitles)}` : ''}
          {snapshot.stats.backlog
            ? `, backlog ${formatCount(snapshot.stats.backlog)} (${sourceLabel(snapshot.stats.backlogSource ?? '')})`
            : ''}.
        </p>
      ) : null}
      <p className="muted small">
        По статусам: {snapshot.byStatus.map((r) => `${statusLabel(r.key) ?? r.key} — ${formatCount(r.count)}`).join(' · ') || '—'}
        <br />
        По типам: {snapshot.byType.map((r) => `${typeLabel(r.key) ?? r.key} — ${formatCount(r.count)}`).join(' · ') || '—'}
      </p>
    </>
  );
}

/**
 * Проверка полноты: вердикт backend и сверка цифр, из которых он
 * складывается, — карточки/релизы по источникам, покрытие цикла
 * перечисления, разрыв метаданных. Старый backend блок не отдаёт:
 * тогда честная подпись вместо выдуманного вердикта.
 */
function CompletenessBlock({ catalog }: { catalog: CatalogAnalytics }) {
  const completeness = catalog.completeness;
  if (!completeness) {
    return (
      <p className="muted" role="status">
        Проверка полноты недоступна: backend ещё не отдаёт этот блок.
      </p>
    );
  }
  const verdictClass = completeness.verdict === 'complete'
    ? 'analytics-ok'
    : completeness.verdict === 'degraded' || completeness.verdict === 'no-snapshot'
      ? 'analytics-bad'
      : '';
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
          value={completeness.uniqueTitles === null ? '—' : formatCount(completeness.uniqueTitles)} />
        <Stat label="Разрыв метаданных"
          value={completeness.metadataGap === null ? '—' : formatCount(completeness.metadataGap)}
          hint={completeness.missingMeta === null
            ? undefined
            : `известных отсутствующих: ${formatCount(completeness.missingMeta)}`} />
        <Stat label="Связано релизов"
          value={completeness.matched === null ? '—' : formatCount(completeness.matched)}
          hint={completeness.unmatched === null
            ? undefined
            : `не связано: ${formatCount(completeness.unmatched)}`} />
        <Stat label="Backlog матчинга" value={formatCount(completeness.backlog)} />
        <Stat label="Ожидают в очереди" value={formatCount(completeness.queuePending)} />
        <Stat label="Карточек без релизов" value={formatCount(completeness.titlesWithoutReleases)} />
      </div>
      {completeness.perSource.length > 0 ? (
        <div className="analytics-table-wrap">
          <table className="analytics-table">
            <thead>
              <tr>
                <th scope="col">Источник</th><th scope="col">Релизов в снимке</th>
                <th scope="col">Карточек</th><th scope="col">Видено в цикле</th>
                <th scope="col">Всего у источника</th><th scope="col">Покрытие</th>
                <th scope="col">Полный цикл</th><th scope="col">Связок</th>
                <th scope="col">Ожидают</th>
              </tr>
            </thead>
            <tbody>
              {completeness.perSource.map((row) => (
                <tr key={row.source}>
                  <td>{sourceLabel(row.source)}</td>
                  <td>{formatCount(row.releases)}</td>
                  <td>{formatCount(row.titles)}</td>
                  <td>{row.seen === null ? '—' : formatCount(row.seen)}</td>
                  <td>{row.total === null ? '—' : formatCount(row.total)}</td>
                  <td>{row.coveragePercent === null ? '—' : `${row.coveragePercent}%`}</td>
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
                  <td>{formatCount(row.links)}</td>
                  <td>{formatCount(row.queuePending)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}

function MatchingSummary({ catalog }: { catalog: CatalogAnalytics }) {
  const { queue, links, quality } = catalog.matching;
  return (
    <>
      <div className="analytics-stats">
        <Stat label="Ожидают проверки" value={formatCount(queue.pending)} />
        <Stat label="Связано вручную (очередь)" value={formatCount(queue.resolved)} />
        <Stat label="Отклонено" value={formatCount(queue.rejected)} />
        <Stat label="Связок всего" value={formatCount(links.total)}
          hint={`авто ${formatCount(links.auto)} · вручную ${formatCount(links.manual)}`} />
        <Stat label="Тайтлов со связками" value={formatCount(links.distinctTitles)} />
        <Stat label="Средняя уверенность"
          value={links.avgConfidence === null ? '—' : `${Math.round(links.avgConfidence * 100)}%`} />
        {quality ? (
          <>
            <Stat label="Связано из известных релизов" value={formatPercent(quality.linkedPercent)}
              hint={`известных ${formatCount(quality.knownReleases)} · ожидают ${formatPercent(quality.pendingPercent)}`} />
            <Stat label="Авто / вручную"
              value={`${formatPercent(quality.autoPercent)} / ${formatPercent(quality.manualPercent)}`} />
            <Stat label="Низкая уверенность авто" value={formatCount(quality.lowConfidence)}
              hint={`${formatPercent(quality.lowConfidencePercent)} авто-связок ниже 92%`} />
            <Stat label="Очередь решена в связку" value={formatPercent(quality.queueResolutionPercent)}
              hint="из решённых записей очереди" />
            <Stat label="Карточек с релизами" value={formatPercent(quality.titlesWithReleasesPercent)} />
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
      <p>
        <a className="btn btn-ghost" href="/admin/matching">Открыть очередь матчинга</a>
      </p>
    </>
  );
}

// --- обзор ---

function OverviewContent() {
  const { data, error, loading, reload } = useLoader<AdminOverview>(fetchAdminOverview);
  return (
    <>
      <div className="admin-toolbar">
        <UpdatedAt value={data?.generatedAt ?? null} />
        <RefreshButton loading={loading} onClick={() => void reload()} testId="admin-overview-refresh" />
      </div>
      {error && data ? (
        <p className="alert" role="alert">Не удалось обновить: {adminErrorMessage(error)}</p>
      ) : null}
      {error && !data ? (
        <ErrorState error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <p className="muted" role="status">Загружаем обзор…</p>
      ) : (
        <OverviewBody data={data} />
      )}
    </>
  );
}

function OverviewBody({ data }: { data: AdminOverview }) {
  const health = overviewHealth(data);
  const catalog = data.catalog;
  const snapshot = catalog?.snapshot ?? null;
  return (
    <div className="analytics-grid">
      <section className={`card admin-health admin-health-${health.level}`} data-testid="admin-health">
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
          <a className="btn btn-ghost" href="/admin/people">Люди</a>
        </div>
      </section>

      <Block title="Ключевые цифры" testId="admin-overview-stats">
        <div className="analytics-stats">
          <Stat label="Карточек в каталоге"
            value={snapshot?.present ? formatCount(snapshot.titles) : '—'}
            hint={snapshot?.present ? `снимок v${snapshot.version ?? '—'} · ${formatAge(snapshot.ageSeconds)}` : 'снимка нет'} />
          <Stat label="Релизов"
            value={snapshot?.present ? formatCount(snapshot.releases) : '—'} />
          {catalog?.completeness ? (
            <Stat label="Полнота каталога"
              value={COMPLETENESS_LABELS[catalog.completeness.verdict]}
              hint={`полный цикл: ${formatCount(catalog.completeness.sourcesFullCycleDone)} из ${formatCount(catalog.completeness.sourcesActive)} источников`} />
          ) : null}
          <Stat label="Ожидают в очереди"
            value={catalog ? formatCount(catalog.matching.queue.pending) : '—'} />
          <Stat label="Озвучек"
            value={catalog ? formatCount(catalog.voices.distinct) : '—'} />
          {catalog?.sourcesSummary ? (
            <Stat label="Источников" value={formatCount(catalog.sourcesSummary.total)}
              hint={[
                catalog.sourcesSummary.degraded.length > 0
                  ? `деградация: ${catalog.sourcesSummary.degraded.map(sourceLabel).join(', ')}`
                  : 'без деградаций',
                ...(catalog.sourcesSummary.disabled.length > 0
                  ? [`отключено: ${catalog.sourcesSummary.disabled.map(sourceLabel).join(', ')}`]
                  : []),
              ].join(' · ')} />
          ) : null}
          {data.users ? (
            <Stat label="Людей" value={formatCount(data.users.total)}
              hint={[
                `разработчиков ${formatCount(data.users.byRole.developer)}`,
                `админов ${formatCount(data.users.byRole.admin)}`,
                `модераторов ${formatCount(data.users.byRole.moderator)}`,
                `участников ${formatCount(data.users.byRole.member)}`,
              ].join(' · ')} />
          ) : null}
          {data.sessions ? (
            <Stat label="Активных сессий" value={formatCount(data.sessions.active)}
              hint={`людей с сессией ${formatCount(data.sessions.usersWithActiveSessions)}`} />
          ) : null}
          {data.invites ? (
            <Stat label="Активных приглашений" value={formatCount(data.invites.active)}
              hint={`всего ${formatCount(data.invites.total)} · использовано ${formatCount(data.invites.used)}`} />
          ) : null}
          {data.users ? (
            <Stat label="С привязкой Shikimori" value={formatCount(data.users.shikimoriLinked)} />
          ) : null}
        </div>
      </Block>

      <Block title="Снимок каталога" testId="admin-overview-snapshot">
        {!catalog ? <Unavailable what="Каталог" /> : <SnapshotStats catalog={catalog} />}
      </Block>

      <Block title="Матчинг" testId="admin-overview-matching">
        {!catalog ? <Unavailable what="Каталог" /> : <MatchingSummary catalog={catalog} />}
      </Block>

      {(data.users || data.sessions || data.invites) ? (
        <Block title="Люди, сессии, приглашения" testId="admin-overview-people">
          <div className="analytics-stats">
            {data.sessions ? (
              <>
                <Stat label="Сессий всего" value={formatCount(data.sessions.total)}
                  hint={`истекло ${formatCount(data.sessions.expired)}`} />
                <Stat label="Сессий истекает за 7 дней"
                  value={formatCount(data.sessions.expiringWithin7Days)} />
              </>
            ) : null}
            {data.invites ? (
              <Stat label="Приглашений отозвано / просрочено"
                value={`${formatCount(data.invites.revoked)} / ${formatCount(data.invites.expired)}`} />
            ) : null}
          </div>
          <p><a className="btn btn-ghost" href="/admin/people">Открыть раздел «Люди»</a></p>
        </Block>
      ) : null}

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

// --- free-лимиты Cloudflare (developer/admin, /api/admin/storage) ---

function StorageBlock() {
  const { data, error, loading } = useLoader<AdminStorage>(fetchAdminStorage);
  return (
    <Block title="Хранилище и free-лимиты Cloudflare" testId="admin-catalog-storage">
      {error && !data ? (
        <p className="muted">Не удалось загрузить лимиты: {adminErrorMessage(error)}</p>
      ) : !data ? (
        <p className="muted" role="status">{loading ? 'Загружаем лимиты…' : 'Нет данных.'}</p>
      ) : (
        <>
          <div className="analytics-stats">
            <Stat
              label="KV: известные размеры ключей"
              value={formatBytes(data.kv.knownBytes)}
              hint={[percentOfLimit(data.kv.knownBytes, data.kv.limits.storageBytes),
                `${formatCount(data.kv.keys)} ключей`,
                data.kv.unknownSizeKeys ? `размер неизвестен у ${formatCount(data.kv.unknownSizeKeys)}` : null,
              ].filter(Boolean).join(' · ')}
            />
            <Stat
              label="D1 anhub-identity"
              value={formatBytes(data.d1.sizeBytes)}
              hint={[percentOfLimit(data.d1.sizeBytes, data.d1.limits.databaseBytes),
                `описаний ${formatCount(data.d1.rows.titleDescriptions)}`,
                `связок ${formatCount(data.d1.rows.matchLinks)}`,
              ].filter(Boolean).join(' · ')}
            />
            <Stat
              label="R2"
              value={data.r2.enabled ? 'включён' : 'не включён'}
              hint={data.r2.note ?? undefined}
            />
            <Stat
              label="Workers: запросы и CPU"
              value={data.workers.available ? 'доступно' : 'не видно изнутри'}
              hint={`лимит ${formatCount(data.workers.limits.requestsPerDay)} запросов/день, ${data.workers.limits.cpuMsPerRequest} мс CPU`}
            />
          </div>
          {data.kv.snapshotKeys.length > 0 ? (
            <div className="analytics-table-wrap">
              <table className="analytics-table">
                <thead>
                  <tr><th scope="col">Ключ KV</th><th scope="col">Размер значения</th><th scope="col">Доля лимита значения</th></tr>
                </thead>
                <tbody>
                  {data.kv.snapshotKeys.map((row) => (
                    <tr key={row.key}>
                      <td>{row.key}</td>
                      <td>{row.bytes === null ? 'неизвестен изнутри' : formatBytes(row.bytes)}</td>
                      <td>{percentOfLimit(row.bytes, data.kv.limits.valueBytes) ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <p className="hint">
            Лимиты free: KV {formatBytes(data.kv.limits.storageBytes)} хранения, значение до{' '}
            {formatBytes(data.kv.limits.valueBytes)}, {formatCount(data.kv.limits.writesPerDay)} writes/день;
            D1 {formatBytes(data.d1.limits.databaseBytes)} на базу,{' '}
            {formatCount(data.d1.limits.rowsReadPerDay)} строк чтения/день.
          </p>
          {data.workers.note ? <p className="hint">{data.workers.note}</p> : null}
          {data.gaps.map((gap) => <p key={gap} className="hint">{gap}</p>)}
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

  return (
    <>
      <div className="admin-toolbar">
        <UpdatedAt value={data?.generatedAt ?? null} />
        <span className="admin-toolbar-actions">
          <RefreshButton loading={loading} onClick={() => void reload()} testId="admin-catalog-refresh" />
          {mayRebuild ? (
            <button type="button" className="btn btn-primary" disabled={rebuilding}
              data-testid="admin-catalog-rebuild" onClick={() => setConfirmRebuild(true)}>
              {rebuilding ? 'Пересобираем…' : 'Пересобрать каталог'}
            </button>
          ) : null}
        </span>
      </div>
      {notice ? <p className="alert admin-notice" role="status">{notice}</p> : null}
      {actionError ? <p className="alert" role="alert">{actionError}</p> : null}
      {error && data ? (
        <p className="alert" role="alert">Не удалось обновить: {adminErrorMessage(error)}</p>
      ) : null}

      {error && !data ? (
        <ErrorState error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <p className="muted" role="status">Загружаем каталог…</p>
      ) : !catalog ? (
        <Unavailable what="Каталог" />
      ) : (
        <div className="analytics-grid">
          <Block title="Снимок каталога" testId="admin-catalog-snapshot">
            <SnapshotStats catalog={catalog} />
            {!mayRebuild ? (
              <p className="hint">Пересборку снимка запускает только разработчик.</p>
            ) : null}
          </Block>

          <Block title="Проверка полноты" testId="admin-catalog-completeness">
            <CompletenessBlock catalog={catalog} />
          </Block>

          <Block title="Источники и релизы" testId="admin-catalog-sources">
            {catalog.sources.length === 0 ? (
              <p className="muted">Источников в снимке нет.</p>
            ) : (
              <div className="analytics-table-wrap">
                <table className="analytics-table">
                  <thead>
                    <tr><th scope="col">Источник</th><th scope="col">Релизов</th><th scope="col">Карточек</th><th scope="col">Озвучек</th><th scope="col">Состояние</th></tr>
                  </thead>
                  <tbody>
                    {catalog.sources.map((row) => (
                      <tr key={row.source}>
                        <td>{sourceLabel(row.source)}</td>
                        <td>{formatCount(row.releases)}</td>
                        <td>{formatCount(row.titles)}</td>
                        <td>{formatCount(row.voices)}</td>
                        <td>
                          {row.disabled
                            ? <span className="muted">отключён</span>
                            : row.degraded
                              ? <span className="analytics-bad">деградация</span>
                              : row.inSnapshot ? <span className="analytics-ok">в снимке</span> : 'нет в снимке'}
                          {row.rebuild ? (
                            <span className="hint">
                              {row.rebuild.exhausted
                                ? `полный цикл ${row.rebuild.cycle} завершён · видено ${formatCount(row.rebuild.seen)}`
                                : `цикл ${row.rebuild.cycle} · видено ${formatCount(row.rebuild.seen)}${row.rebuild.total ? ` из ${formatCount(row.rebuild.total)}` : ''} · курсор ${formatCount(row.rebuild.cursor)}`}
                            </span>
                          ) : null}
                          {row.lastError ? (
                            <span className="hint analytics-error-text">
                              {row.lastError.message} · {formatDateTime(row.lastError.at)}
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Block>

          <Block title="Озвучки" testId="admin-catalog-voices">
            <div className="analytics-stats">
              <Stat label="Различных озвучек в снимке" value={formatCount(catalog.voices.distinct)} />
              <Stat label="Релизов с озвучкой" value={formatCount(catalog.voices.releasesWithVoice)} />
            </div>
            {catalog.voices.top.length === 0 ? (
              <p className="muted">
                {catalog.voices.distinct > 0
                  ? 'Топ озвучек в этом разделе не отдаётся, только счётчики выше.'
                  : 'Озвучек в снимке нет.'}
              </p>
            ) : (
              <div className="analytics-table-wrap">
                <table className="analytics-table">
                  <thead>
                    <tr><th scope="col">Озвучка</th><th scope="col">Карточек</th><th scope="col">Релизов</th><th scope="col">Источники</th></tr>
                  </thead>
                  <tbody>
                    {catalog.voices.top.map((voice) => (
                      <tr key={voice.id}>
                        <td>{voice.name}</td>
                        <td>{formatCount(voice.titles)}</td>
                        <td>{formatCount(voice.releases)}</td>
                        <td>{voice.sources.map(sourceLabel).join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Block>

          <Block title="Матчинг: очередь и связки" testId="admin-catalog-matching">
            <MatchingSummary catalog={catalog} />
            <div className="analytics-table-wrap">
              <table className="analytics-table">
                <thead>
                  <tr>
                    <th scope="col">Источник</th><th scope="col">В очереди</th><th scope="col">Ожидают</th>
                    <th scope="col">Связок</th><th scope="col">Авто</th><th scope="col">Вручную</th><th scope="col">Тайтлов</th>
                    <th scope="col">Связано</th><th scope="col">Низкая уверенность</th>
                  </tr>
                </thead>
                <tbody>
                  {catalog.sources.map((row) => {
                    const queue = catalog.matching.queue.bySource.find((q) => q.source === row.source);
                    const links = catalog.matching.links.bySource.find((l) => l.source === row.source);
                    return (
                      <tr key={row.source}>
                        <td>{sourceLabel(row.source)}</td>
                        <td>{formatCount(queue?.total ?? 0)}</td>
                        <td>{formatCount(queue?.pending ?? 0)}</td>
                        <td>{formatCount(links?.total ?? 0)}</td>
                        <td>{formatCount(links?.auto ?? 0)}</td>
                        <td>{formatCount(links?.manual ?? 0)}</td>
                        <td>{formatCount(links?.titles ?? 0)}</td>
                        <td>{formatPercent(links?.linkedPercent)}</td>
                        <td>{formatCount(links?.lowConfidence ?? 0)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Block>

          <StorageBlock />

          <Boundaries unavailableBlocks={data.unavailableBlocks} gaps={data.gaps} />
        </div>
      )}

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
      {person.username.slice(0, 1).toUpperCase()}
    </span>
  );
}

function PeopleContent({ user }: { user: User }) {
  const { data, setData, error, loading, reload } = useLoader<AdminPeople>(fetchAdminPeople);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [pendingRole, setPendingRole] = useState<{ person: AdminPerson; role: Role } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const mayChangeRoles = canChangeRoles(user.role);
  const mayManageInvites = canManageInvites(user.role);

  const applyRole = async () => {
    if (!pendingRole) return;
    const { person, role } = pendingRole;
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
      setNotice(`Роль ${person.username}: ${roleLabel(role)}.`);
      setPendingRole(null);
    } catch (e) {
      setActionError(adminErrorMessage(e));
      setPendingRole(null);
    } finally {
      setBusyId(null);
    }
  };

  const filtered = (data?.users ?? []).filter((person) => {
    if (roleFilter !== 'all' && person.role !== roleFilter) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return person.username.toLowerCase().includes(q)
      || (person.shikimori?.username.toLowerCase().includes(q) ?? false);
  });

  return (
    <>
      <div className="admin-toolbar">
        <p className="muted small">
          {mayChangeRoles
            ? 'Роли меняет разработчик; свою роль изменить нельзя.'
            : mayManageInvites
              ? 'Роли меняет только разработчик. Приглашения доступны ниже.'
              : 'Модератор видит участников; роли и приглашения ему недоступны.'}
        </p>
        <RefreshButton loading={loading} onClick={() => void reload()} testId="admin-people-refresh" />
      </div>
      {notice ? <p className="alert admin-notice" role="status">{notice}</p> : null}
      {actionError ? <p className="alert" role="alert">{actionError}</p> : null}
      {error && data ? (
        <p className="alert" role="alert">Не удалось обновить: {adminErrorMessage(error)}</p>
      ) : null}

      {error && !data ? (
        <ErrorState error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <p className="muted" role="status">Загружаем участников…</p>
      ) : (
        <div className="analytics-grid">
          <Block title="Участники" testId="admin-people">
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
                  placeholder="Имя в AnHub или Shikimori"
                  data-testid="admin-people-search"
                  onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
              </label>
              <AppSelect
                label="Роль"
                items={[
                  { value: 'all', label: 'Все роли' },
                  ...ROLES.map((role) => ({ value: role, label: roleLabel(role) })),
                ]}
                value={roleFilter}
                onValueChange={setRoleFilter}
                testId="admin-people-role-filter"
              />
            </div>

            {filtered.length === 0 ? (
              <p className="muted" role="status">
                {data.users.length === 0 ? 'Участников пока нет.' : 'Никого не нашлось по фильтрам.'}
              </p>
            ) : (
              <ul className="admin-people-list">
                {filtered.map((person) => {
                  const isSelf = person.id === user.id;
                  return (
                    <li key={person.id} className="admin-person-row" data-testid="admin-person">
                      <PersonAvatar person={person} />
                      <span className="admin-person-main">
                        <strong>
                          {person.username}
                          {isSelf ? <span className="badge admin-self-badge">вы</span> : null}
                        </strong>
                        <span className="muted small">
                          {person.shikimori
                            ? `Shikimori: ${person.shikimori.username}`
                            : 'Shikimori не привязан'}
                          {person.createdAt ? ` · с ${formatDateTime(person.createdAt)}` : ''}
                        </span>
                      </span>
                      {mayChangeRoles && !isSelf ? (
                        <span className="admin-person-role">
                          <AppSelect
                            label={`Роль: ${person.username}`}
                            items={ROLES.map((role) => ({ value: role, label: roleLabel(role) }))}
                            value={person.role}
                            disabled={busyId === person.id}
                            onValueChange={(v) => {
                              const role = normalizeRole(v);
                              if (role !== person.role) setPendingRole({ person, role });
                            }}
                            testId={`admin-person-role-${person.id}`}
                          />
                        </span>
                      ) : (
                        <span className={`badge admin-role-badge admin-role-${person.role}`}>
                          {roleLabel(person.role)}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Block>

          {mayManageInvites ? (
            <InvitesPanel
              userRole={normalizeRole(user.role)}
              initialInvites={data.invites ?? undefined}
              className="card analytics-block"
              people={data.users}
            />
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
          ? `${pendingRole.person.username}: ${roleLabel(pendingRole.person.role)} → ${roleLabel(pendingRole.role)}. Доступы в админке изменятся сразу.`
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

// --- система ---

function SystemContent() {
  const { data, error, loading, reload } = useLoader<AdminSystem>(fetchAdminSystem);
  return (
    <>
      <div className="admin-toolbar">
        <UpdatedAt value={data?.generatedAt ?? null} />
        <RefreshButton loading={loading} onClick={() => void reload()} testId="admin-system-refresh" />
      </div>
      {error && data ? (
        <p className="alert" role="alert">Не удалось обновить: {adminErrorMessage(error)}</p>
      ) : null}
      {error && !data ? (
        <ErrorState error={error} onRetry={() => void reload()} />
      ) : !data ? (
        <p className="muted" role="status">Загружаем систему…</p>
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
      <Block title="Провайдеры потока" testId="admin-system-providers">
        {data.providers.length === 0 ? (
          <p className="muted" role="status">Счётчиков провайдеров пока нет.</p>
        ) : (
          <>
            <div className="analytics-table-wrap">
              <table className="analytics-table">
                <thead>
                  <tr>
                    <th scope="col">Звено</th><th scope="col">Попыток</th><th scope="col">Успехов</th><th scope="col">Отказов</th>
                    <th scope="col">Успешность</th><th scope="col">Последний успех</th><th scope="col">Последний отказ</th>
                  </tr>
                </thead>
                <tbody>
                  {data.providers.map((row) => {
                    const rate = successRate(row);
                    return (
                      <tr key={row.provider}>
                        <td>
                          {providerLabel(row.provider)}
                          {row.cacheHits ? <span className="hint"> · попаданий в кэш {formatCount(row.cacheHits)}</span> : null}
                        </td>
                        <td>{formatCount(row.attempts)}</td>
                        <td>{formatCount(row.successes)}</td>
                        <td>{formatCount(row.failures)}</td>
                        <td>{rate === null ? '—' : `${rate}%`}</td>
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
            <p className="hint">
              Счётчики ведутся с первого срабатывания каждого звена после включения
              учёта; нули означают «ещё не срабатывало», а не «не работает».
            </p>
          </>
        )}
      </Block>

      <Block title="Ошибки источников" testId="admin-system-errors">
        {data.errors.length === 0 ? (
          <p className="muted" role="status">Последних ошибок пересборки нет.</p>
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
        ) : null}
      </Block>

      {catalog?.hasSnapshot ? (
        <Block title="Снимок каталога" testId="admin-system-snapshot">
          <SnapshotStats catalog={catalog} />
        </Block>
      ) : null}

      {data.sessions ? (
        <Block title="Сессии" testId="admin-system-sessions">
          <div className="analytics-stats">
            <Stat label="Активных сессий" value={formatCount(data.sessions.active)}
              hint={`всего ${formatCount(data.sessions.total)} · истекло ${formatCount(data.sessions.expired)}`} />
            <Stat label="Людей с активной сессией"
              value={formatCount(data.sessions.usersWithActiveSessions)} />
            <Stat label="Сессий истекает за 7 дней"
              value={formatCount(data.sessions.expiringWithin7Days)} />
          </div>
        </Block>
      ) : null}

      <Boundaries unavailableBlocks={data.unavailableBlocks} gaps={data.gaps} />
      {data.unavailableBlocks.length === 0 && data.gaps.length === 0 ? (
        <Block title="Границы данных" testId="admin-system-gaps">
          <p className="muted" role="status">
            Все блоки ответили. Здесь только агрегаты и счётчики, без персональных данных и секретов.
          </p>
        </Block>
      ) : null}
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
