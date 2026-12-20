import {
  APP_VERSION_LABEL, CHANGELOG, formatChangelogDate,
} from '../app/changelog';

export function ChangelogPage() {
  return (
    <main className="container page">
      <h1 className="page-title">Что нового</h1>
      <p className="muted">
        Сейчас в интерфейсе: <strong>{APP_VERSION_LABEL}</strong>. Нумерация
        продолжается от старого приложения.
      </p>
      <div className="changelog-list">
        {CHANGELOG.map((entry) => (
          <section
            key={entry.version}
            className="card changelog-entry"
            aria-labelledby={`changelog-${entry.version}`}
          >
            <div className="changelog-head">
              <h2 id={`changelog-${entry.version}`} className="card-title">
                {entry.version}
              </h2>
              {entry.status === 'preview' ? (
                <span className="badge changelog-badge-preview">preview</span>
              ) : null}
              <span className="muted small">{formatChangelogDate(entry.date)}</span>
            </div>
            <p className="changelog-entry-title">{entry.title}</p>
            <ul className="changelog-items">
              {entry.items.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </section>
        ))}
      </div>
    </main>
  );
}
