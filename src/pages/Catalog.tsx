import { useState } from 'preact/hooks';
import { AppSelect } from '../ui/overlays/Select';

const sources = [
  { value: 'all', label: 'Все источники' },
  { value: 'aniliberty', label: 'AniLiberty' },
  { value: 'animevost', label: 'AnimeVost' },
  { value: 'animelib', label: 'AnimeLIB' },
];

const gradients = [
  'linear-gradient(150deg,#5B4BD6,#9A8CFF)', 'linear-gradient(150deg,#2B2B34,#5B4BD6)',
  'linear-gradient(150deg,#9A8CFF,#E3E3DC)', 'linear-gradient(150deg,#4A3BC2,#17171C)',
  'linear-gradient(150deg,#7C6CF0,#B0A4FF)', 'linear-gradient(150deg,#17171D,#4A3BC2)',
  'linear-gradient(150deg,#5B4BD6,#2B2B34)', 'linear-gradient(150deg,#B0A4FF,#5B4BD6)',
  'linear-gradient(150deg,#3A2E8F,#9A8CFF)', 'linear-gradient(150deg,#1E1E26,#7C6CF0)',
  'linear-gradient(150deg,#8B7CFF,#E3E3DC)', 'linear-gradient(150deg,#4A3BC2,#9A8CFF)',
];

export function CatalogPage() {
  const [source, setSource] = useState('all');
  return (
    <main className="container page">
      <h1 className="page-title">Каталог</h1>
      <p className="muted">Аниме из AniLiberty, AnimeVost и AnimeLIB в одном месте.</p>

      <div className="toolbar">
        <div className="field grow">
          <label className="field-label" htmlFor="catalog-search">Поиск</label>
          <input
            id="catalog-search"
            className="input"
            type="search"
            placeholder="Поиск появится на этапе 3"
            disabled
            aria-describedby="search-hint"
          />
          <span id="search-hint" className="hint">Поиск подключим вместе с каталогом на этапе 3.</span>
        </div>
        <AppSelect
          label="Источник"
          items={sources}
          value={source}
          onValueChange={setSource}
          testId="source-select"
        />
      </div>

      <div className="empty-state" role="status">
        <strong>Каталог появится на этапе 3.</strong>
        <span>Сейчас это оболочка AnHub: дизайн-система, маршруты и темы. Карточки ниже — нейтральные плейсхолдеры сетки.</span>
      </div>

      <div className="poster-grid" aria-hidden="true">
        {gradients.map((g, i) => (
          <div className="poster-card" key={i}>
            <div className="poster" style={{ background: g }}>
              <svg viewBox="0 0 100 140" className="poster-art" aria-hidden="true">
                <circle cx={30 + (i % 4) * 14} cy="42" r="20" fill="rgba(255,255,255,.28)" />
                <rect x="14" y="96" width="72" height="8" rx="4" fill="rgba(255,255,255,.45)" />
                <rect x="14" y="112" width="48" height="8" rx="4" fill="rgba(255,255,255,.3)" />
              </svg>
            </div>
            <div className="skeleton-line" />
            <div className="skeleton-line short" />
          </div>
        ))}
      </div>
    </main>
  );
}
