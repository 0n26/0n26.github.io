import {
  APP_VERSION_LABEL, CHANGELOG, formatChangelogDate,
} from '../app/changelog';
import { BETA_INFO } from '../app/version';
import { BETA_ITEMS } from '../app/beta-items';

export function ChangelogPage() {
  return (
    <main className="container page">
      <h1 className="page-title">Что нового</h1>
      <p className="muted">
        Сейчас в интерфейсе: <strong>{APP_VERSION_LABEL}</strong>. История
        собирается из коммитов релизов и продолжается от старого приложения.
      </p>
      {BETA_INFO?.previousLabel && BETA_INFO.label ? (
        <p className="muted">
          Номер кандидата изменился с новым изменением:{' '}
          {BETA_INFO.previousLabel} → {BETA_INFO.label}. Сборку для
          сообщений об ошибках определяет код после подписи.
        </p>
      ) : null}
      {BETA_INFO ? (
        <section className="card beta-pending" aria-labelledby="beta-pending-title">
          <div className="changelog-head">
            <h2 id="beta-pending-title" className="card-title">Готовится</h2>
            {BETA_INFO.label ? <span className="muted small">{BETA_INFO.label}</span> : null}
          </div>
          {BETA_INFO.candidate ? (
            <>
              <p className="muted">
                Эти изменения уже собраны в предварительной версии и
                готовятся к релизу {BETA_INFO.candidate}. В основной
                версии сейчас {BETA_INFO.baseVersion}. Накоплено
                пользовательских изменений: {BETA_INFO.userCount} из 5.
              </p>
              {BETA_ITEMS.length ? (
                <ul className="changelog-items">
                  {BETA_ITEMS.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}
                </ul>
              ) : null}
            </>
          ) : (
            <p className="muted">
              Новых пользовательских изменений пока нет: предварительная
              версия не опережает основную {BETA_INFO.baseVersion}.
            </p>
          )}
        </section>
      ) : null}
      <div className="changelog-list">
        {CHANGELOG.map((entry) => (
          <section
            key={entry.version}
            className="card changelog-entry"
            aria-labelledby={`changelog-${entry.version}`}
          >
            <div className="changelog-head">
              <h2 id={`changelog-${entry.version}`} className="card-title">
                {entry.compareUrl ? (
                  <a href={entry.compareUrl} target="_blank" rel="noreferrer">
                    {entry.version}
                  </a>
                ) : entry.version}
              </h2>
              <span className="muted small">{formatChangelogDate(entry.date)}</span>
            </div>
            {entry.sections.map((section) => (
              <div key={section.title} className="changelog-section">
                <h3 className="changelog-section-title">{section.title}</h3>
                <ul className="changelog-items">
                  {section.changes.map((change) => (
                    <li key={`${change.title}-${change.link?.url ?? ''}`}>
                      <span className="changelog-change-title">{change.title}</span>
                      {change.link ? (
                        <>
                          {' '}
                          <a href={change.link.url} target="_blank" rel="noreferrer">
                            {change.link.label}
                          </a>
                        </>
                      ) : null}
                      {change.body.map((block) => (
                        <p key={block} className="changelog-change-body">{block}</p>
                      ))}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        ))}
      </div>
    </main>
  );
}
