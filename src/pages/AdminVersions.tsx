// Админский раздел версий PWA (ADR 0024, этап 3): политика обязательного
// обновления stable/beta, распределение сборок, ошибки обновления, зеркала
// и аудит. Доступ developer/admin проверяет AdminShell и backend повторно.
// Force включается только явным минимумом/баном с критичностью
// security/api и подтверждением; обычный релиз никого не блокирует.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { friendlyError } from '../app/api';
import {
  criticalityLabel, fetchAdminClientVersions, saveClientPolicy,
  validatePolicyUpdate,
  type AdminClientVersions, type ClientChannel, type ClientPolicy,
  type ClientPolicyCriticality, type ClientPolicyUpdate,
} from '../app/client-policy';
import { AdminShell } from './AdminShell';
import { ErrorState } from '../ui/States';

const CHANNEL_LABELS: Record<ClientChannel, string> = {
  stable: 'Основной канал',
  beta: 'Предварительный канал',
};
const MIRROR_LABELS: Record<string, string> = {
  pages: '0n26.pages.dev',
  github: '0n26.github.io',
  beta: 'beta.0n26.pages.dev',
  unknown: 'Без известного зеркала',
};
const EVENT_LABELS: Record<string, string> = {
  staging_failed: 'Скачивание/проверка',
  activation_failed: 'Активация',
  rollback: 'Откат',
  repair_failed: 'Ремонт оболочки',
};

function formatDate(value: string | null): string {
  if (!value) return 'нет данных';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })
    : 'нет данных';
}

interface PolicyForm {
  latestVersion: string;
  latestBuildId: string;
  minimumVersion: string;
  minimumApiContract: string;
  criticality: '' | ClientPolicyCriticality;
  message: string;
  bannedBuilds: string;
}

function formFromPolicy(policy: ClientPolicy): PolicyForm {
  return {
    latestVersion: policy.latestVersion ?? '',
    latestBuildId: policy.latestBuildId ?? '',
    minimumVersion: policy.minimumVersion ?? '',
    minimumApiContract: String(policy.minimumApiContract),
    criticality: policy.criticality ?? '',
    message: policy.message ?? '',
    bannedBuilds: policy.bannedBuilds
      .map((item) => [item.buildId, item.criticality, item.message ?? ''].join(' | '))
      .join('\n'),
  };
}

function parseBannedBuilds(text: string): ClientPolicyUpdate['bannedBuilds'] | null {
  const rows: ClientPolicyUpdate['bannedBuilds'] = [];
  for (const line of text.split('\n').map((item) => item.trim()).filter(Boolean)) {
    const [buildId, criticality, ...message] = line.split('|').map((item) => item.trim());
    if (!buildId || (criticality !== 'security' && criticality !== 'api')) return null;
    rows.push({
      buildId,
      criticality,
      message: message.join(' | ').trim() || null,
    });
  }
  return rows;
}

function updateFromForm(
  channel: ClientChannel,
  form: PolicyForm,
  expectedRevision: number,
): ClientPolicyUpdate | null {
  const bannedBuilds = parseBannedBuilds(form.bannedBuilds);
  if (!bannedBuilds) return null;
  return {
    channel,
    latestVersion: form.latestVersion.trim() || null,
    latestBuildId: form.latestBuildId.trim() || null,
    minimumVersion: form.minimumVersion.trim() || null,
    minimumApiContract: Number(form.minimumApiContract),
    criticality: form.criticality || null,
    message: form.message.trim() || null,
    bannedBuilds,
    expectedRevision,
  };
}

function isDangerous(policy: ClientPolicy, update: ClientPolicyUpdate): boolean {
  const force = update.minimumVersion !== null || update.minimumApiContract > 1;
  const wasForce = policy.minimumVersion !== null || policy.minimumApiContract > 1;
  const bannedBefore = new Set(policy.bannedBuilds.map((item) => item.buildId));
  const newBan = update.bannedBuilds.some((item) => !bannedBefore.has(item.buildId));
  return newBan || (force && (!wasForce
    || update.minimumVersion !== policy.minimumVersion
    || update.minimumApiContract !== policy.minimumApiContract));
}

function PolicyEditor({ policy, draft, onDraftChange, onSaved }: {
  policy: ClientPolicy;
  /** Черновик канала живёт в родителе: refresh и смена канала его не теряют. */
  draft: PolicyForm | null;
  onDraftChange: (form: PolicyForm | null) => void;
  onSaved: () => Promise<void>;
}) {
  const form = draft ?? formFromPolicy(policy);
  const dirty = draft !== null
    && JSON.stringify(draft) !== JSON.stringify(formFromPolicy(policy));
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const update = updateFromForm(policy.channel, form, policy.revision);
  const dangerous = update ? isDangerous(policy, update) : false;
  const forceActive = policy.minimumVersion !== null || policy.minimumApiContract > 1
    || policy.bannedBuilds.length > 0;

  const set = (key: keyof PolicyForm) => (
    event: Event & { currentTarget: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement },
  ) => {
    onDraftChange({ ...form, [key]: event.currentTarget.value });
    setConfirmed(false);
    setNotice('');
  };

  const save = async () => {
    setError('');
    setNotice('');
    if (!update) {
      setError('Запрещённые сборки: каждая строка — buildId | security или api | сообщение.');
      return;
    }
    const validation = validatePolicyUpdate(update);
    if (validation) {
      setError(validation);
      return;
    }
    if (dangerous && !confirmed) {
      setError('Подтвердите обязательное обновление или запрет сборки.');
      return;
    }
    setSaving(true);
    try {
      await saveClientPolicy(update);
      setNotice('Политика сохранена и записана в аудит.');
      await onSaved();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className="versions-policy"
      aria-busy={saving}
      data-testid={`versions-policy-${policy.channel}`}
    >
      <div className="versions-policy-head">
        <div>
          <h2>{CHANNEL_LABELS[policy.channel]}</h2>
          <p className="muted small">
            Ревизия {policy.revision} · обновлено {formatDate(policy.updatedAt)}
            {policy.updatedBy ? ` · ${policy.updatedBy}` : ''}
          </p>
        </div>
        <span className={forceActive ? 'versions-badge danger' : 'versions-badge ok'}>
          {forceActive ? 'Force включён' : 'Без обязательного обновления'}
        </span>
      </div>

      <div className="versions-form-grid">
        <label className="field">
          <span className="field-label">Актуальная версия</span>
          <input
            className="input" inputMode="decimal" placeholder="2.25.0"
            value={form.latestVersion} onInput={set('latestVersion')}
          />
          <span className="hint">Только подсказка об обновлении, не блокировка.</span>
        </label>
        <label className="field">
          <span className="field-label">Актуальная сборка</span>
          <input
            className="input" placeholder="buildId"
            value={form.latestBuildId} onInput={set('latestBuildId')}
          />
        </label>
        <label className="field">
          <span className="field-label">Минимальная версия</span>
          <input
            className="input" inputMode="decimal" placeholder="Пусто — без force"
            value={form.minimumVersion} onInput={set('minimumVersion')}
          />
          <span className="hint">Ниже этой версии сервер ответит 426.</span>
        </label>
        <label className="field">
          <span className="field-label">Минимальный контракт API</span>
          <input
            className="input" type="number" min="0" step="1"
            value={form.minimumApiContract} onInput={set('minimumApiContract')}
          />
          <span className="hint">Текущий контракт — 1.</span>
        </label>
        <label className="field">
          <span className="field-label">Причина обязательного обновления</span>
          <select className="input" value={form.criticality} onChange={set('criticality')}>
            <option value="">Не задана</option>
            <option value="security">Безопасность</option>
            <option value="api">Совместимость с сервером</option>
          </select>
        </label>
        <label className="field versions-field-wide">
          <span className="field-label">Сообщение участникам</span>
          <input
            className="input" maxLength={500}
            placeholder="Почему нужно обновиться"
            value={form.message} onInput={set('message')}
          />
        </label>
        <label className="field versions-field-wide">
          <span className="field-label">Запрещённые сборки</span>
          <textarea
            className="input community-textarea" rows={4}
            placeholder={'buildId | security | сообщение\nдругой-build | api | сообщение'}
            value={form.bannedBuilds} onInput={set('bannedBuilds')}
          />
          <span className="hint">
            Одна сборка на строку. Если предыдущая генерация совместима,
            участник сможет вернуться на неё.
          </span>
        </label>
      </div>

      {dangerous ? (
        <label className="versions-confirm">
          <input
            type="checkbox" checked={confirmed}
            onChange={(event) => setConfirmed(event.currentTarget.checked)}
          />
          <span>
            Понимаю: участники ниже минимума или на запрещённой сборке увидят
            обязательное обновление, серверные запросы получат 426.
          </span>
        </label>
      ) : null}
      {dirty ? (
        <p className="versions-dirty" role="status" data-testid="versions-dirty">
          Есть несохранённые правки. Обновление данных и смена канала их не потеряют.
        </p>
      ) : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      {notice ? <p className="versions-notice" role="status">{notice}</p> : null}
      <div className="admin-action-row">
        <button
          type="button" className="btn btn-primary" disabled={saving}
          onClick={() => { void save(); }}
        >
          {saving ? 'Сохраняем…' : `Сохранить ${policy.channel === 'beta' ? 'beta' : 'stable'}`}
        </button>
        {dirty ? (
          <button type="button" className="btn btn-ghost" disabled={saving}
            onClick={() => { onDraftChange(null); setConfirmed(false); }}>
            Сбросить правки
          </button>
        ) : null}
      </div>
    </section>
  );
}

function VersionsContent() {
  const [data, setData] = useState<AdminClientVersions | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [channel, setChannel] = useState<ClientChannel>('stable');
  const [drafts, setDrafts] = useState<Partial<Record<ClientChannel, PolicyForm | null>>>({});

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchAdminClientVersions());
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const totals = useMemo(() => ({
    observations: data?.distribution.reduce((sum, row) => sum + row.count, 0) ?? 0,
    errors: data?.updateEvents.reduce((sum, row) => sum + row.count, 0) ?? 0,
    banned: data?.policies.reduce((sum, policy) => sum + policy.bannedBuilds.length, 0) ?? 0,
  }), [data]);

  if (!data && loading) {
    return (
      <div className="admin-loading" aria-busy="true" data-testid="versions-loading">
        <p className="muted" role="status">Загружаем политику и агрегаты версий…</p>
        <div className="admin-skeleton" aria-hidden="true"><span /><span /><span /></div>
      </div>
    );
  }
  if (!data) {
    return <ErrorState error={error} returnTo="/admin/versions"
      onRetry={() => { void load(); }} />;
  }

  const policy = data.policies.find((item) => item.channel === channel);
  const distribution = [...data.distribution]
    .sort((a, b) => b.count - a.count || b.version.localeCompare(a.version))
    .slice(0, 50);
  const updateEvents = [...data.updateEvents]
    .sort((a, b) => b.count - a.count)
    .slice(0, 50);

  const channelDirty = (item: ClientChannel) => {
    const itemPolicy = data.policies.find((entry) => entry.channel === item);
    const draft = drafts[item];
    return Boolean(itemPolicy && draft
      && JSON.stringify(draft) !== JSON.stringify(formFromPolicy(itemPolicy)));
  };
  const selectChannel = (item: ClientChannel, focus = false) => {
    setChannel(item);
    if (focus) {
      requestAnimationFrame(() => {
        document.getElementById(`versions-tab-${item}`)?.focus();
      });
    }
  };
  const onTabKeyDown = (event: KeyboardEvent) => {
    const channels: ClientChannel[] = ['stable', 'beta'];
    const index = channels.indexOf(channel);
    let next: ClientChannel | null = null;
    if (event.key === 'ArrowRight') next = channels[(index + 1) % channels.length];
    else if (event.key === 'ArrowLeft') {
      next = channels[(index - 1 + channels.length) % channels.length];
    } else if (event.key === 'Home') next = channels[0];
    else if (event.key === 'End') next = channels[channels.length - 1];
    if (next) {
      event.preventDefault();
      selectChannel(next, true);
    }
  };

  return (
    <div aria-busy={loading} data-testid="versions-page">
      <div className="admin-statusbar">
        <span className="admin-status-text">
          <span className={`admin-status-dot admin-status-${error ? 'error' : 'ok'}`}
            aria-hidden="true" />
          {error
            ? <>Не удалось обновить: {friendlyError(error)} Показаны прежние данные
              на {formatDate(data.generatedAt)}.</>
            : <>Данные на {formatDate(data.generatedAt)}
              {data.retentionDays ? ` · агрегаты хранятся ${data.retentionDays} дней` : ''}</>}
        </span>
        <button
          type="button" className="btn btn-ghost admin-refresh" disabled={loading}
          onClick={() => { void load(); }}
        >
          {loading ? 'Обновляем…' : 'Обновить'}
        </button>
      </div>

      <div className="analytics-stats" aria-label="Сводка версий">
        <div className="analytics-stat">
          <span className="analytics-stat-value">{totals.observations.toLocaleString('ru-RU')}</span>
          <span className="analytics-stat-label">наблюдений policy-check</span>
        </div>
        <div className="analytics-stat">
          <span className="analytics-stat-value">{data.distribution.length}</span>
          <span className="analytics-stat-label">строк распределения</span>
        </div>
        <div className="analytics-stat">
          <span className="analytics-stat-value">{totals.errors.toLocaleString('ru-RU')}</span>
          <span className="analytics-stat-label">ошибок обновления</span>
        </div>
        <div className="analytics-stat">
          <span className="analytics-stat-value">{totals.banned}</span>
          <span className="analytics-stat-label">запрещённых сборок</span>
        </div>
      </div>

      <h2 className="admin-subhead">Backend окна совместимости</h2>
      <div className="versions-mirrors" data-testid="versions-backend">
        <article className="versions-mirror">
          <strong>Обслуживающий backend</strong>
          <span>production · предыдущий релиз · beta</span>
          <dl className="admin-defs">
            <div>
              <dt>SHA деплоя</dt>
              <dd title={data.backend.sha ?? undefined}>
                {data.backend.sha ? data.backend.sha.slice(0, 12) : 'нет данных'}
              </dd>
            </div>
            <div>
              <dt>apiContract</dt>
              <dd>
                {data.backend.apiContract ?? 'нет данных'}
                {data.backend.supportedApiContracts.length
                  ? ` · окно поддерживает ${data.backend.supportedApiContracts.join(', ')}`
                  : ''}
              </dd>
            </div>
            <div>
              <dt>Окно клиентов</dt>
              <dd>
                {[
                  data.backend.window.production,
                  data.backend.window.previous,
                  data.backend.window.beta,
                ].map((version) => version ?? 'нет данных').join(' · ')}
              </dd>
            </div>
          </dl>
        </article>
      </div>

      <h2 className="admin-subhead">Зеркала</h2>
      <div className="versions-mirrors">
        {data.mirrors.map((mirror) => (
          <article className="versions-mirror" key={`${mirror.mirror}-${mirror.channel}`}>
            <strong>{MIRROR_LABELS[mirror.mirror] ?? mirror.mirror}</strong>
            <span>{CHANNEL_LABELS[mirror.channel]}</span>
            <dl className="admin-defs">
              <div>
                <dt>Последняя наблюдаемая</dt>
                <dd>
                  {mirror.latestObservedVersion ?? 'нет данных'}
                  {mirror.latestObservedBuildId ? ` · ${mirror.latestObservedBuildId}` : ''}
                </dd>
              </div>
              <div><dt>Наблюдений</dt><dd>{mirror.observations.toLocaleString('ru-RU')}</dd></div>
              <div><dt>Последнее</dt><dd>{formatDate(mirror.lastSeenAt)}</dd></div>
            </dl>
          </article>
        ))}
      </div>

      <div className="versions-channel-tabs" role="tablist" aria-label="Канал политики"
        onKeyDown={onTabKeyDown}>
        {(['stable', 'beta'] as ClientChannel[]).map((item) => (
          <button
            key={item}
            id={`versions-tab-${item}`}
            type="button"
            role="tab"
            aria-selected={channel === item}
            aria-controls={`versions-panel-${item}`}
            tabIndex={channel === item ? 0 : -1}
            aria-label={channelDirty(item)
              ? `${CHANNEL_LABELS[item]}, есть несохранённые правки` : undefined}
            className={channel === item ? 'btn btn-primary' : 'btn btn-ghost'}
            onClick={() => selectChannel(item)}
          >
            {CHANNEL_LABELS[item]}{channelDirty(item) ? ' •' : ''}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`versions-panel-${channel}`}
        aria-labelledby={`versions-tab-${channel}`}>
      {policy ? (
        <PolicyEditor
          policy={policy}
          draft={drafts[channel] ?? null}
          onDraftChange={(form) => setDrafts((prev) => ({ ...prev, [channel]: form }))}
          onSaved={async () => {
            setDrafts((prev) => ({ ...prev, [channel]: null }));
            await load();
          }}
        />
      ) : (
        <div className="empty-state" role="alert">
          <strong>Политика канала {channel} недоступна.</strong>
          <span>Backend не прислал строку policy; сохранять вслепую нельзя.</span>
        </div>
      )}
      </div>

      <h2 className="admin-subhead">Распределение версий и сборок</h2>
      {distribution.length ? (
        <div className="analytics-table-wrap" tabIndex={0} role="region"
          aria-label="Таблица распределения версий, прокручивается по горизонтали">
          <table className="analytics-table versions-table">
            <caption className="sr-only">Распределение версий и сборок</caption>
            <thead>
              <tr>
                <th scope="col">Версия / сборка</th><th scope="col">Канал</th>
                <th scope="col">Зеркало</th><th scope="col">Контракт</th>
                <th scope="col">Схемы</th><th scope="col" className="num">Наблюдений</th>
                <th scope="col">Последнее</th>
              </tr>
            </thead>
            <tbody>
              {distribution.map((row, index) => (
                <tr key={`${row.channel}-${row.mirror}-${row.version}-${row.buildId}-${index}`}>
                  <td className="admin-cell-lines">
                    <span>{row.version}</span><span className="muted small">{row.buildId}</span>
                  </td>
                  <td>{row.channel}</td>
                  <td>{MIRROR_LABELS[row.mirror] ?? row.mirror}</td>
                  <td>{row.apiContract}</td>
                  <td className="versions-schemas">{row.schemas || 'нет данных'}</td>
                  <td className="num">{row.count.toLocaleString('ru-RU')}</td>
                  <td>{formatDate(row.lastSeenAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty-state" data-testid="versions-distribution-empty">
          <strong>Наблюдений пока нет.</strong>
          <span>Новая сборка начнёт присылать policy-check после открытия AnHub.</span>
        </div>
      )}

      <h2 className="admin-subhead">Ошибки обновления</h2>
      {updateEvents.length ? (
        <div className="analytics-table-wrap" tabIndex={0} role="region"
          aria-label="Таблица ошибок обновления, прокручивается по горизонтали">
          <table className="analytics-table versions-table">
            <caption className="sr-only">Ошибки обновления</caption>
            <thead>
              <tr>
                <th scope="col">Этап / причина</th><th scope="col">Версия / сборка</th>
                <th scope="col">Канал</th><th scope="col">Зеркало</th>
                <th scope="col" className="num">Случаев</th><th scope="col">Последнее</th>
              </tr>
            </thead>
            <tbody>
              {updateEvents.map((row, index) => (
                <tr key={`${row.eventType}-${row.errorCode}-${row.buildId}-${index}`}>
                  <td className="admin-cell-lines">
                    <span>{EVENT_LABELS[row.eventType] ?? row.eventType}</span>
                    <span className="muted small">{row.errorCode}</span>
                  </td>
                  <td className="admin-cell-lines">
                    <span>{row.version}</span><span className="muted small">{row.buildId}</span>
                  </td>
                  <td>{row.channel}</td>
                  <td>{MIRROR_LABELS[row.mirror] ?? row.mirror}</td>
                  <td className="num">{row.count.toLocaleString('ru-RU')}</td>
                  <td>{formatDate(row.lastSeenAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty-state" data-testid="versions-events-empty">
          <strong>Ошибок обновления не зафиксировано.</strong>
          <span>Здесь появятся только агрегатные enum-коды, без стеков и личных данных.</span>
        </div>
      )}

      <h2 className="admin-subhead">Аудит политики</h2>
      {data.audit.length ? (
        <ol className="versions-audit">
          {data.audit.map((entry) => (
            <li key={entry.id || `${entry.channel}-${entry.createdAt}`}>
              <strong>{CHANNEL_LABELS[entry.channel]}</strong>
              <span>{entry.action || 'policy_update'}</span>
              <span className="muted">
                {entry.actorRole || 'роль не указана'} · {entry.actorId || 'актор не указан'}
              </span>
              <time>{formatDate(entry.createdAt)}</time>
            </li>
          ))}
        </ol>
      ) : (
        <div className="empty-state">
          <strong>Изменений политики ещё не было.</strong>
          <span>Первое сохранение появится здесь с актором и временем.</span>
        </div>
      )}

      {data.gaps.length ? (
        <section className="versions-gaps" aria-label="Границы данных">
          <h2 className="admin-subhead">Границы данных</h2>
          <ul>{data.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>
        </section>
      ) : null}
      <p className="muted small">
        Причина force сейчас: {policy ? criticalityLabel(policy.criticality) : 'нет данных'}.
        Rollout-процентов нет: policy действует на весь выбранный канал.
      </p>
    </div>
  );
}

export function AdminVersionsPage() {
  return (
    <AdminShell section="versions">
      {() => <VersionsContent />}
    </AdminShell>
  );
}
