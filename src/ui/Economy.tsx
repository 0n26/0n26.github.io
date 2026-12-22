// Общие компоненты экономики: баланс, редкость, превью предметов,
// навигация разделов и журнал транзакций. Страницы — src/pages/Shop.tsx,
// Inventory.tsx, Market.tsx; данные — src/app/economy.ts.
import {
  formatEconomyDate, formatPoints, framePaint, itemImageUrl,
  kindLabel, ledgerReasonLabel, rarityClass, rarityLabel,
  type LedgerEntry, type Rarity,
} from '../app/economy';

/** Монета очков: SVG, не эмодзи (правила дизайн-системы). */
export function PointsIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      className="points-icon" width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v10M15 9.2c-.7-.8-1.8-1.2-3-1.2-1.7 0-3 .9-3 2.2 0 3 6 1.6 6 4 0 1.3-1.3 2.2-3 2.2-1.2 0-2.3-.5-3-1.3" />
    </svg>
  );
}

/** Баланс с иконкой и tabular-nums; null — ещё не известен. */
export function PointsAmount({ value, label }: { value: number | null; label?: string }) {
  return (
    <span className="points-amount" aria-label={label}>
      <PointsIcon />
      <span className="points-value">{value === null ? '…' : formatPoints(value)}</span>
    </span>
  );
}

/** Редкость: цвет + текстовая подпись, никогда только цвет. */
export function RarityTag({ rarity }: { rarity: Rarity }) {
  return (
    <span className={`rarity-tag ${rarityClass(rarity)}`}>
      {rarityLabel(rarity)}
    </span>
  );
}

/**
 * Превью предмета: фон — картинка data.imageUrl, рамка — кольцо data.style
 * вокруг силуэта, остальное — глиф по виду. Без картинки — градиент по
 * редкости, не битая иконка.
 */
export function ItemPreview({ kind, name, rarity, data, large = false, priority = false }: {
  kind: string;
  name: string;
  rarity: Rarity;
  data: Record<string, unknown>;
  large?: boolean;
  /** Первый видимый ряд сетки: картинка не ждёт ленивой загрузки. */
  priority?: boolean;
}) {
  const imageUrl = itemImageUrl(data);
  const paint = framePaint(data);
  const className = `item-preview ${rarityClass(rarity)}${large ? ' item-preview-large' : ''}`;
  if (kind === 'background' && imageUrl) {
    return (
      <span className={className}>
        <img src={imageUrl} alt="" loading={priority ? 'eager' : 'lazy'} decoding="async" referrerPolicy="no-referrer" />
      </span>
    );
  }
  if (kind === 'frame') {
    return (
      <span className={`${className} item-preview-frame`} aria-hidden="true">
        <span
          className="item-preview-ring"
          style={paint ? { background: paint } : undefined}
        >
          <span className="item-preview-ring-inner">{name.slice(0, 1).toUpperCase()}</span>
        </span>
      </span>
    );
  }
  const glyph = kind === 'badge' ? 'M12 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z'
    : kind === 'card_pack' ? 'M5 4h11l3 3v13H5z'
      : kind === 'showcase_slot' ? 'M4 5h16v14H4zM4 10h16'
        : kind === 'card' ? 'M6 3h12v18H6zM6 8h12'
          : 'M4 6h16v12H4z';
  return (
    <span className={className} aria-hidden="true">
      {imageUrl
        ? <img src={imageUrl} alt="" loading={priority ? 'eager' : 'lazy'} decoding="async" referrerPolicy="no-referrer" />
        : (
          <svg viewBox="0 0 24 24" width={large ? 44 : 32} height={large ? 44 : 32}
            fill="none" stroke="currentColor" strokeWidth="1.7"
            strokeLinecap="round" strokeLinejoin="round">
            <path d={glyph} />
          </svg>
        )}
    </span>
  );
}

const ECONOMY_NAV = [
  { path: '/shop', label: 'Магазин' },
  { path: '/inventory', label: 'Инвентарь' },
  { path: '/market', label: 'Площадка' },
] as const;

/** Шапка раздела экономики: заголовок, баланс и вкладки разделов. */
export function EconomyHeader({ title, lead, balance, current }: {
  title: string;
  lead: string;
  balance: number | null;
  current: '/shop' | '/inventory' | '/market';
}) {
  return (
    <div className="economy-head">
      <div className="economy-head-text">
        <h1 className="page-title">{title}</h1>
        <p className="muted economy-lead">{lead}</p>
      </div>
      <div className="economy-balance" data-testid="economy-balance">
        <span className="muted small">Ваши очки</span>
        <PointsAmount value={balance} label={balance === null ? 'Баланс загружается' : undefined} />
      </div>
      <nav className="economy-nav" aria-label="Разделы экономики">
        {ECONOMY_NAV.map((item) => (
          <a
            key={item.path}
            href={item.path}
            className={item.path === current ? 'economy-nav-link active' : 'economy-nav-link'}
            aria-current={item.path === current ? 'page' : undefined}
          >
            {item.label}
          </a>
        ))}
      </nav>
    </div>
  );
}

/** Журнал транзакций: дельта со знаком, причина, баланс после, дата. */
export function LedgerList({ entries }: { entries: readonly LedgerEntry[] }) {
  if (entries.length === 0) {
    return <p className="muted">Операций пока нет. Очки появятся за просмотр серий и достижения.</p>;
  }
  return (
    <ul className="ledger-list">
      {entries.map((entry) => (
        <li key={entry.id} className="ledger-row">
          <span className="ledger-main">
            <span className="ledger-reason">{ledgerReasonLabel(entry.reason)}</span>
            <span className="muted small">
              {entry.createdAt ? formatEconomyDate(entry.createdAt) : ''}
              {entry.balanceAfter !== null
                ? `${entry.createdAt ? ' · ' : ''}баланс ${formatPoints(entry.balanceAfter)}`
                : ''}
            </span>
          </span>
          <span className={`ledger-delta ${entry.delta >= 0 ? 'is-plus' : 'is-minus'}`}>
            {entry.delta >= 0 ? '+' : '−'}{formatPoints(Math.abs(entry.delta))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Подпись вида предмета одной строкой для карточек. */
export function KindLine({ kind, rarity }: { kind: string; rarity: Rarity }) {
  return (
    <span className="economy-kind-line">
      <span className="muted small">{kindLabel(kind)}</span>
      <RarityTag rarity={rarity} />
    </span>
  );
}

/** Скелетон сетки экономики: та же геометрия карточек, без прыжка. */
export function EconomySkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label}>
      <span className="sr-only">{label}</span>
      <ul className="economy-grid economy-skeleton" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <li key={i} className="economy-card economy-skeleton-card">
            <span className="item-preview" />
            <span className="economy-card-body">
              <span className="skeleton-line" />
              <span className="skeleton-line short" />
              <span className="skeleton-line" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
