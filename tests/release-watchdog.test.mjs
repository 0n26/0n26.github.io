import { describe, expect, it } from 'vitest';
import { buildLedger, changeFromCommit } from '../scripts/release-shadow.mjs';
import { assessWatchdog, renderWatchdog, triggerAt } from '../scripts/release-watchdog.mjs';

const commit = (subject, date) => changeFromCommit({
  sha: 'a'.repeat(40), subject, body: '', date,
});
const ledger = (changes, now) => buildLedger({
  baseTag: 'v2.28.3', headSha: 'b'.repeat(40), changes, now,
});
const ok = {
  mode: 'train',
  production: { version: '2.28.3', buildId: 'c'.repeat(40) },
  beta: { version: '2.28.3', buildId: 'd'.repeat(40) },
  mirrorsEqual: true,
  quota: 120,
};

describe('watchdog релизов', () => {
  it('пустое накопление — ok, удержание названо штатным', () => {
    const now = '2026-12-22T00:00:00Z';
    const assessment = assessWatchdog({
      ...ok, now, ledger: ledger([commit('ci: механика (#1)', now)], now),
    });
    expect(assessment.level).toBe('ok');
    expect(assessment.holdReason).toContain('нет пользовательских');
    expect(renderWatchdog(assessment, ok)).toContain('удерживается штатно');
  });

  it('сработавший триггер виден сразу, через сутки эскалирует', () => {
    const changes = [1, 2, 3, 4, 5].map((n) => commit(
      `fix: серия ${n} (#${n})`, '2026-12-22T00:00:00Z',
    ));
    const fresh = assessWatchdog({
      ...ok,
      beta: { version: '2.28.4-beta.5', buildId: 'd'.repeat(40) },
      now: '2026-12-22T12:00:00Z',
      ledger: ledger(changes, '2026-12-22T12:00:00Z'),
    });
    expect(fresh.level).toBe('warning');
    expect(fresh.reasons.join(' ')).toContain('локальный e2e');
    const stale = assessWatchdog({
      ...ok,
      beta: { version: '2.28.4-beta.5', buildId: 'd'.repeat(40) },
      now: '2026-12-24T00:00:00Z',
      ledger: ledger(changes, '2026-12-24T00:00:00Z'),
    });
    expect(stale.level).toBe('escalation');
    expect(stale.heldDays).toBe(2);
    expect(triggerAt(ledger(changes, '2026-12-24T00:00:00Z')))
      .toBe('2026-12-22T00:00:00Z');
  });

  it('возрастной триггер считается от первого изменения плюс 7 дней', () => {
    const changes = [commit('feat: поиск (#1)', '2026-12-15T00:00:00Z')];
    const assessment = assessWatchdog({
      ...ok,
      beta: { version: '2.29.0-beta.1', buildId: 'd'.repeat(40) },
      now: '2026-12-22T01:00:00Z',
      ledger: ledger(changes, '2026-12-22T01:00:00Z'),
    });
    expect(assessment.triggerAt).toBe('2026-12-22T00:00:00.000Z');
    expect(assessment.level).toBe('warning');
  });

  it('двойной выпуск, разошедшиеся зеркала и квота эскалируют', () => {
    const now = '2026-12-22T00:00:00Z';
    const empty = ledger([], now);
    expect(assessWatchdog({
      ...ok, now, ledger: empty,
      production: { version: '2.28.4', buildId: 'c'.repeat(40) },
    }).level).toBe('escalation');
    expect(assessWatchdog({ ...ok, now, ledger: empty, mirrorsEqual: false }).level)
      .toBe('escalation');
    expect(assessWatchdog({ ...ok, now, ledger: empty, quota: 480 }).level)
      .toBe('escalation');
    expect(assessWatchdog({ ...ok, now, ledger: empty, quota: 410 }).level)
      .toBe('warning');
    expect(assessWatchdog({ ...ok, now, ledger: empty, mode: 'legacy' }).level)
      .toBe('warning');
    // Ожидавшаяся, но недоступная квота не молчит под уровнем ok.
    const noQuota = assessWatchdog({
      ...ok, now, ledger: empty, quota: null, quotaExpected: true,
    });
    expect(noQuota.level).toBe('warning');
    expect(noQuota.reasons.join(' ')).toContain('Квота сборок Pages не проверена');
  });

  it('отстающая beta и стареющее накопление предупреждают', () => {
    const changes = [commit('fix: серия (#1)', '2026-12-16T00:00:00Z')];
    const assessment = assessWatchdog({
      ...ok, now: '2026-12-22T00:00:00Z',
      ledger: ledger(changes, '2026-12-22T00:00:00Z'),
    });
    expect(assessment.level).toBe('warning');
    expect(assessment.reasons.join(' ')).toContain('beta могла отстать');
    expect(assessment.reasons.join(' ')).toContain('стареет');
  });
});
