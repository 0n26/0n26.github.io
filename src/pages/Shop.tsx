// Магазин очков AnHub (/shop): фоны, рамки, слоты витрин, значки и наборы
// карточек за очки, как Steam Points Shop. Покупка — с подтверждением,
// 402 — честно про нехватку, 409 — уже куплено.
import { useEffect, useState } from 'preact/hooks';
import { ApiError, getSession } from '../app/api';
import {
  buyButtonLabel, buyShopItem, economyErrorMessage, fetchShop,
  formatPointsWithWord, kindLabel, missingPoints, type ShopItem,
} from '../app/economy';
import { EconomyHeader, EconomySkeleton, ItemPreview, KindLine, PointsAmount } from '../ui/Economy';
import { ErrorState, LoginRequired, isUnauthorized } from '../ui/States';
import { AppDialog } from '../ui/overlays/Dialog';

const CATEGORIES = [
  { value: 'all', label: 'Все' },
  { value: 'background', label: 'Фоны' },
  { value: 'frame', label: 'Рамки' },
  { value: 'showcase_slot', label: 'Слоты витрин' },
  { value: 'badge', label: 'Значки' },
  { value: 'card_pack', label: 'Наборы карточек' },
] as const;

function grantedText(granted: unknown): string {
  if (granted && typeof granted === 'object') {
    const record = granted as Record<string, unknown>;
    const cards = Array.isArray(record.cards) ? record.cards : null;
    if (cards && cards.length > 0) {
      const names = cards
        .map((card) => (card && typeof card === 'object'
          ? String((card as Record<string, unknown>).name ?? 'Карточка')
          : 'Карточка'))
        .join(', ');
      return `В наборе: ${names}. Карточки уже в инвентаре.`;
    }
    if (typeof record.name === 'string') return `«${record.name}» уже в инвентаре.`;
  }
  return 'Предмет уже в инвентаре.';
}

export function ShopPage() {
  const [balance, setBalance] = useState<number | null>(null);
  const [items, setItems] = useState<ShopItem[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [category, setCategory] = useState<string>('all');
  const [confirming, setConfirming] = useState<ShopItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const hasSession = Boolean(getSession());

  const load = async () => {
    try {
      const data = await fetchShop();
      setBalance(data.balance);
      setItems(data.items);
      setError(null);
    } catch (e) {
      setError(e);
    }
  };

  useEffect(() => {
    if (hasSession) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSession]);

  if (!hasSession || isUnauthorized(error)) {
    return (
      <main className="container page">
        <h1 className="page-title">Магазин очков</h1>
        <LoginRequired returnTo="/shop" what="Магазин очков" />
      </main>
    );
  }

  const buy = async () => {
    if (!confirming || busy) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const result = await buyShopItem(confirming.id);
      setBalance(result.balance);
      // Owned помечаются только уникальные предметы: слот витрины и набор
      // карточек покупаются многократно, «уже у вас» им не положено.
      setItems((prev) => prev?.map((item) => (
        item.id === confirming.id
          && (item.kind === 'background' || item.kind === 'frame' || item.kind === 'badge')
          ? { ...item, owned: true }
          : item
      )) ?? prev);
      setNotice(`Куплено за ${formatPointsWithWord(confirming.price)}. ${grantedText(result.granted)}`);
      setConfirming(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.code === 'slot_limit') {
        setConfirming(null);
        setNotice('Купленных слотов витрин уже максимум: больше купить нельзя.');
      } else if (e instanceof ApiError && e.status === 409) {
        setItems((prev) => prev?.map((item) => (
          item.id === confirming.id ? { ...item, owned: true } : item
        )) ?? prev);
        setConfirming(null);
        setNotice('Этот предмет уже у вас есть.');
      } else if (e instanceof ApiError && e.status === 402) {
        const missing = balance !== null ? confirming.price - balance : null;
        setActionError(missing !== null && missing > 0
          ? `Не хватает ${formatPointsWithWord(missing)}: предмет стоит ${formatPointsWithWord(confirming.price)}, у вас ${formatPointsWithWord(balance ?? 0)}. Очки начисляются за просмотр серий и достижения.`
          : economyErrorMessage(e));
        setConfirming(null);
      } else {
        setActionError(economyErrorMessage(e));
        setConfirming(null);
      }
    } finally {
      setBusy(false);
    }
  };

  const visible = (items ?? []).filter(
    (item) => category === 'all' || item.kind === category,
  );
  const affordable = confirming !== null && balance !== null
    ? balance >= confirming.price
    : true;

  return (
    <main className="container page">
      <EconomyHeader
        title="Магазин очков"
        lead="Фоны и рамки профиля, слоты витрин, значки и наборы карточек за очки. Очки начисляются за просмотр серий и достижения."
        balance={balance}
        current="/shop"
      />
      {notice ? <p className="economy-notice" role="status">{notice}</p> : null}
      {actionError ? <p className="alert" role="alert">{actionError}</p> : null}

      <div className="economy-filter" role="group" aria-label="Категории магазина">
        {CATEGORIES.map((item) => (
          <button
            key={item.value}
            type="button"
            className={category === item.value ? 'economy-filter-btn active' : 'economy-filter-btn'}
            aria-pressed={category === item.value}
            onClick={() => setCategory(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error && !items ? (
        <ErrorState error={error} onRetry={() => void load()} />
      ) : !items ? (
        <EconomySkeleton label="Загружаем магазин…" />
      ) : visible.length === 0 ? (
        <div className="empty-state tall" role="status">
          <strong>{items.length === 0 ? 'Магазин пока пуст.' : 'В этой категории пока пусто.'}</strong>
          <span>
            {items.length === 0
              ? 'Новые предметы появятся здесь, когда администрация их добавит. Очки пока можно копить за активность.'
              : 'Попробуйте другую категорию: предметы в остальных разделах на месте.'}
          </span>
          {items.length > 0 ? (
            <button type="button" className="btn btn-primary"
              onClick={() => setCategory('all')}>
              Показать все категории
            </button>
          ) : (
            <a className="btn btn-primary" href="/inventory">Мой инвентарь</a>
          )}
        </div>
      ) : (
        <ul className="economy-grid">
          {visible.map((item, index) => {
            // Нехватка видна до нажатия и пересчитывается с балансом:
            // кнопка честно disabled, цифра — рядом с ней, а не в тосте.
            const missing = balance !== null ? missingPoints(balance, item.price) : 0;
            const missingId = `shop-missing-${item.id.replace(/[^a-z0-9_-]/gi, '-')}`;
            return (
            <li key={item.id} className="economy-card">
              <ItemPreview kind={item.kind} name={item.name} rarity={item.rarity} data={item.data} large priority={index < 4} />
              <div className="economy-card-body">
                <h2 className="economy-card-name" title={item.name}>{item.name}</h2>
                <KindLine kind={item.kind} rarity={item.rarity} />
                {item.description
                  ? <p className="muted small economy-card-desc">{item.description}</p>
                  : null}
                <div className="economy-card-foot">
                  <PointsAmount value={item.price} />
                  {item.owned ? (
                    <span className="economy-owned" data-testid="shop-owned">Уже у вас</span>
                  ) : (
                    <div className="economy-buy">
                      <button
                        type="button"
                        className="btn btn-primary btn-small"
                        disabled={missing > 0}
                        aria-label={buyButtonLabel(item.name, missing)}
                        aria-describedby={missing > 0 ? missingId : undefined}
                        data-testid="shop-buy"
                        onClick={() => { setActionError(''); setConfirming(item); }}
                      >
                        Купить
                      </button>
                      {missing > 0 ? (
                        <span id={missingId} className="economy-missing" data-testid="shop-missing">
                          Не хватает {formatPointsWithWord(missing)}
                        </span>
                      ) : null}
                    </div>
                  )}
                </div>
              </div>
            </li>
            );
          })}
        </ul>
      )}

      <AppDialog
        open={confirming !== null}
        onOpenChange={(open) => { if (!open && !busy) setConfirming(null); }}
        title="Подтвердить покупку"
        testId="shop-buy-dialog"
        footer={confirming ? (
          <>
            <button type="button" className="btn btn-ghost" disabled={busy}
              onClick={() => setConfirming(null)}>
              Отмена
            </button>
            <button type="button" className="btn btn-primary" disabled={busy || !affordable}
              aria-label={buyButtonLabel(confirming.name, balance !== null ? missingPoints(balance, confirming.price) : 0)}
              data-testid="shop-buy-confirm" onClick={() => void buy()}>
              {busy ? 'Покупаем…' : `Купить за ${formatPointsWithWord(confirming.price)}`}
            </button>
          </>
        ) : null}
      >
        {confirming ? (
          <div className="economy-confirm">
            <ItemPreview kind={confirming.kind} name={confirming.name}
              rarity={confirming.rarity} data={confirming.data} large />
            <p>
              <strong>{confirming.name}</strong>
              {' · '}{kindLabel(confirming.kind).toLowerCase()}
            </p>
            <p className="muted">
              Цена {formatPointsWithWord(confirming.price)}
              {balance !== null
                ? affordable
                  ? `, после покупки останется ${formatPointsWithWord(balance - confirming.price)}.`
                  : `, у вас ${formatPointsWithWord(balance)} — не хватает ${formatPointsWithWord(confirming.price - balance)}.`
                : '.'}
            </p>
          </div>
        ) : null}
      </AppDialog>
    </main>
  );
}
