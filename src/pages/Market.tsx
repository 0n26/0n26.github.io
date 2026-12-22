// Торговая площадка AnHub (/market): лоты участников сгруппированы по
// предмету, покупка — по минимальной цене (как Steam Community Market),
// свои лоты отменяются, комиссия площадки 10% показана продавцу.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { getSession } from '../app/api';
import {
  buyFromMarket, cancelListing, cardDisplayName, economyErrorMessage, fetchMarket,
  formatPointsWithWord, groupListings, kindLabel, sellerReceives,
  type MarketGroup, type MarketListing,
} from '../app/economy';
import { EconomyHeader, EconomySkeleton, ItemPreview, KindLine, PointsAmount } from '../ui/Economy';
import { ErrorState, LoginRequired, isUnauthorized } from '../ui/States';
import { AppDialog } from '../ui/overlays/Dialog';
import { useCatalogTitles } from '../ui/Social';

const FILTERS = [
  { value: 'all', label: 'Все лоты' },
  { value: 'background', label: 'Фоны' },
  { value: 'frame', label: 'Рамки' },
  { value: 'badge', label: 'Значки' },
  { value: 'card', label: 'Карточки' },
] as const;

export function MarketPage() {
  const [balance, setBalance] = useState<number | null>(null);
  const [listings, setListings] = useState<MarketListing[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [filter, setFilter] = useState<string>('all');
  const [confirming, setConfirming] = useState<MarketGroup | null>(null);
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(new Set());
  const busy = (key: string) => busyKeys.has(key);
  const setBusy = (key: string, on: boolean) => setBusyKeys((prev) => {
    const next = new Set(prev);
    if (on) next.add(key); else next.delete(key);
    return next;
  });
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const hasSession = Boolean(getSession());

  const load = async () => {
    try {
      const data = await fetchMarket();
      setBalance(data.balance);
      setListings(data.listings);
      setError(null);
    } catch (e) {
      setError(e);
    }
  };

  useEffect(() => {
    if (hasSession) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSession]);

  // Имена карточек непопулярных тайтлов backend отдаёт как «тайтл <id>»:
  // настоящее название подтягивается из локального каталога.
  const cardAnimeIds = useMemo(
    () => [...new Set((listings ?? [])
      .filter((listing) => listing.kind === 'card')
      .map((listing) => Number(listing.data.animeId))
      .filter((id) => Number.isInteger(id) && id > 0))],
    [listings],
  );
  const titles = useCatalogTitles(cardAnimeIds);
  const displayListings = useMemo(
    () => (listings ?? []).map((listing) => {
      if (listing.kind !== 'card') return listing;
      const animeId = Number(listing.data.animeId);
      const cardNo = Number(listing.data.cardNo);
      if (!Number.isInteger(animeId) || !Number.isInteger(cardNo)) return listing;
      return {
        ...listing,
        name: cardDisplayName(
          { animeId, cardNo, name: listing.name },
          titles.get(animeId)?.name,
        ),
      };
    }),
    [listings, titles],
  );
  const groups = useMemo(() => groupListings(displayListings), [displayListings]);
  const visibleGroups = groups.filter(
    (group) => filter === 'all' || group.kind === filter,
  );
  const myListings = displayListings.filter((listing) => listing.mine);

  if (!hasSession || isUnauthorized(error)) {
    return (
      <main className="container page">
        <h1 className="page-title">Торговая площадка</h1>
        <LoginRequired returnTo="/market" what="Торговая площадка" />
      </main>
    );
  }

  const buy = async () => {
    if (!confirming || busy('buy')) return;
    setBusy('buy', true);
    setActionError('');
    setNotice('');
    try {
      const result = await buyFromMarket(confirming.itemKey);
      if (result.balance !== null) setBalance(result.balance);
      setNotice(`«${confirming.name}» куплено за ${formatPointsWithWord(result.price ?? confirming.minPrice)} и уже в инвентаре.`);
      setConfirming(null);
      await load();
    } catch (e) {
      setActionError(economyErrorMessage(e));
      setConfirming(null);
      await load();
    } finally {
      setBusy('buy', false);
    }
  };

  const cancel = async (listing: MarketListing) => {
    if (busy(`cancel-${listing.id}`)) return;
    setBusy(`cancel-${listing.id}`, true);
    setActionError('');
    setNotice('');
    try {
      await cancelListing(listing.id);
      setNotice(`Лот «${listing.name}» снят с площадки, предмет вернулся в инвентарь.`);
      await load();
    } catch (e) {
      setActionError(economyErrorMessage(e));
    } finally {
      setBusy(`cancel-${listing.id}`, false);
    }
  };

  const affordable = confirming !== null && balance !== null
    ? balance >= confirming.minPrice
    : true;

  return (
    <main className="container page">
      <EconomyHeader
        title="Торговая площадка"
        lead="Предметы и карточки других участников. Покупка идёт по самой низкой цене лота, комиссия площадки 10% удерживается с продавца."
        balance={balance}
        current="/market"
      />
      {notice ? <p className="economy-notice" role="status">{notice}</p> : null}
      {actionError ? <p className="alert" role="alert">{actionError}</p> : null}

      <div className="economy-filter" role="group" aria-label="Фильтр площадки">
        {FILTERS.map((item) => (
          <button
            key={item.value}
            type="button"
            className={filter === item.value ? 'economy-filter-btn active' : 'economy-filter-btn'}
            aria-pressed={filter === item.value}
            onClick={() => setFilter(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error && !listings ? (
        <ErrorState error={error} onRetry={() => void load()} />
      ) : !listings ? (
        <EconomySkeleton label="Загружаем площадку…" />
      ) : (
        <>
          {myListings.length > 0 ? (
            <section aria-labelledby="market-mine-title">
              <h2 id="market-mine-title" className="economy-section-title">Ваши лоты</h2>
              <ul className="economy-lot-list">
                {myListings.map((listing) => (
                  <li key={listing.id} className="economy-lot">
                    <ItemPreview kind={listing.kind} name={listing.name}
                      rarity={listing.rarity} data={listing.data} />
                    <span className="economy-lot-main">
                      <span className="economy-lot-name">{listing.name}</span>
                      <span className="muted small">
                        {kindLabel(listing.kind)} · цена {formatPointsWithWord(listing.price)}
                        {' · '}после комиссии 10% получите {formatPointsWithWord(sellerReceives(listing.price))}
                      </span>
                    </span>
                    <PointsAmount value={listing.price} />
                    <button type="button" className="btn btn-ghost btn-small"
                      disabled={busy(`cancel-${listing.id}`)}
                      onClick={() => void cancel(listing)}>
                      {busy(`cancel-${listing.id}`) ? 'Снимаем…' : 'Снять лот'}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="market-all-title">
            <h2 id="market-all-title" className="economy-section-title">Лоты участников</h2>
            {visibleGroups.length === 0 ? (
              <div className="empty-state tall" role="status">
                <strong>{listings.length === 0
                  ? 'На площадке пока нет лотов.'
                  : 'В этой категории лотов нет.'}</strong>
                <span>
                  Выставить свой предмет или карточку можно из инвентаря,
                  комиссия площадки 10%.
                </span>
                <a className="btn btn-primary" href="/inventory">В инвентарь</a>
              </div>
            ) : (
              <ul className="economy-grid">
                {visibleGroups.map((group, index) => {
                  const cheapest = group.listings[0];
                  const onlyMine = group.listings.every((listing) => listing.mine);
                  return (
                    <li key={group.itemKey} className="economy-card">
                      <ItemPreview kind={group.kind} name={group.name}
                        rarity={group.rarity} data={group.data} large priority={index < 4} />
                      <div className="economy-card-body">
                        <h3 className="economy-card-name" title={group.name}>{group.name}</h3>
                        <KindLine kind={group.kind} rarity={group.rarity} />
                        <p className="muted small economy-card-desc">
                          Лотов: <span className="points-value">{group.listings.length}</span>
                          {' · '}дешевле всех у {cheapest.mine ? 'вас' : cheapest.sellerName}
                          {group.hasMine && !onlyMine ? ' · есть и ваш лот' : ''}
                        </p>
                        <div className="economy-card-foot">
                          <span className="economy-min-price">
                            <span className="muted small">от</span>
                            <PointsAmount value={group.minPrice} />
                          </span>
                          {onlyMine ? (
                            <span className="economy-owned">Ваш лот</span>
                          ) : (
                            <button type="button" className="btn btn-primary btn-small"
                              onClick={() => { setActionError(''); setConfirming(group); }}>
                              Купить
                            </button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}

      <AppDialog
        open={confirming !== null}
        onOpenChange={(open) => { if (!open && !busy('buy')) setConfirming(null); }}
        title="Подтвердить покупку"
        testId="market-buy-dialog"
        footer={confirming ? (
          <>
            <button type="button" className="btn btn-ghost" disabled={busy('buy')}
              onClick={() => setConfirming(null)}>
              Отмена
            </button>
            <button type="button" className="btn btn-primary"
              disabled={busy('buy') || !affordable}
              data-testid="market-buy-confirm"
              onClick={() => void buy()}>
              {busy('buy')
                ? 'Покупаем…'
                : `Купить за ${formatPointsWithWord(confirming.minPrice)}`}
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
              Покупается самый дешёвый лот за {formatPointsWithWord(confirming.minPrice)}
              {balance !== null
                ? affordable
                  ? `, после покупки останется ${formatPointsWithWord(balance - confirming.minPrice)}.`
                  : `, у вас ${formatPointsWithWord(balance)} — не хватает ${formatPointsWithWord(confirming.minPrice - balance)}.`
                : '.'}
            </p>
          </div>
        ) : null}
      </AppDialog>
    </main>
  );
}
