// Инвентарь AnHub (/inventory): предметы с экипировкой фона/рамки,
// карточки по тайтлам с прогрессом набора и крафтом значка, выставление
// на торговую площадку и журнал транзакций.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { ApiError, getSession } from '../app/api';
import { animePath } from '../app/router';
import {
  cardDisplayName, craftBadge, economyErrorMessage, equipItem, fetchInventory, fetchLedger,
  formatPointsWithWord, kindLabel, listOnMarket, marketFee, sellerReceives,
  unequipKind,
  type InventoryCard, type InventoryData, type InventoryItem, type LedgerEntry,
} from '../app/economy';
import {
  EconomyHeader, EconomySkeleton, ItemPreview, KindLine, LedgerList, PointsAmount, RarityTag,
} from '../ui/Economy';
import { ErrorState, LoginRequired, isUnauthorized } from '../ui/States';
import { useCatalogTitles } from '../ui/Social';
import { AppDialog } from '../ui/overlays/Dialog';

type ListingTarget =
  | { type: 'item'; item: InventoryItem }
  | { type: 'card'; card: InventoryCard; titleName: string };

function targetName(target: ListingTarget): string {
  return target.type === 'item'
    ? target.item.name
    : cardDisplayName(target.card, target.titleName);
}

export function InventoryPage() {
  const [data, setData] = useState<InventoryData | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(new Set());
  const busy = (key: string) => busyKeys.has(key);
  const setBusy = (key: string, on: boolean) => setBusyKeys((prev) => {
    const next = new Set(prev);
    if (on) next.add(key); else next.delete(key);
    return next;
  });
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [listing, setListing] = useState<ListingTarget | null>(null);
  const [price, setPrice] = useState('');
  const hasSession = Boolean(getSession());

  const load = async () => {
    try {
      const [inventory, entries] = await Promise.all([
        fetchInventory(),
        fetchLedger(50).catch(() => [] as LedgerEntry[]),
      ]);
      setData(inventory);
      setLedger(entries);
      setError(null);
    } catch (e) {
      setError(e);
    }
  };

  useEffect(() => {
    if (hasSession) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSession]);

  const cardAnimeIds = useMemo(
    () => [...new Set((data?.cards ?? []).map((card) => card.animeId))],
    [data],
  );
  const titles = useCatalogTitles(cardAnimeIds);

  if (!hasSession || isUnauthorized(error)) {
    return (
      <main className="container page">
        <h1 className="page-title">Инвентарь</h1>
        <LoginRequired returnTo="/inventory" what="Инвентарь" />
      </main>
    );
  }

  const act = async (key: string, run: () => Promise<void>, done: string) => {
    if (busy(key)) return;
    setBusy(key, true);
    setActionError('');
    setNotice('');
    try {
      await run();
      setNotice(done);
      await load();
    } catch (e) {
      setActionError(e instanceof ApiError && e.status === 422
        ? 'Набор карточек ещё не собран полностью: значок крафтится из полного набора одного тайтла.'
        : economyErrorMessage(e));
    } finally {
      setBusy(key, false);
    }
  };

  const priceNumber = Math.trunc(Number(price));
  const priceValid = Number.isFinite(priceNumber) && priceNumber > 0;

  const submitListing = async () => {
    if (!listing || !priceValid) return;
    const target = listing;
    await act('list', async () => {
      await listOnMarket(target.type === 'item'
        ? { instanceId: target.item.instanceId, price: priceNumber }
        : { animeId: target.card.animeId, cardNo: target.card.cardNo, price: priceNumber });
      setListing(null);
      setPrice('');
    }, `«${targetName(target)}» выставлено на площадку за ${formatPointsWithWord(priceNumber)}.`);
  };

  const setsByAnime = new Map((data?.sets ?? []).map((set) => [set.animeId, set]));
  const cardsByAnime = new Map<number, InventoryCard[]>();
  for (const card of data?.cards ?? []) {
    const list = cardsByAnime.get(card.animeId) ?? [];
    list.push(card);
    cardsByAnime.set(card.animeId, list);
  }

  return (
    <main className="container page">
      <EconomyHeader
        title="Инвентарь"
        lead="Предметы и карточки: экипируйте фон и рамку профиля, собирайте наборы карточек в значки и продавайте лишнее на площадке."
        balance={data?.balance ?? null}
        current="/inventory"
      />
      {notice ? <p className="economy-notice" role="status">{notice}</p> : null}
      {actionError ? <p className="alert" role="alert">{actionError}</p> : null}

      {error && !data ? (
        <ErrorState error={error} onRetry={() => void load()} />
      ) : !data ? (
        <EconomySkeleton label="Загружаем инвентарь…" />
      ) : (
        <>
          <section aria-labelledby="inventory-items-title">
            <h2 id="inventory-items-title" className="economy-section-title">Предметы</h2>
            {data.items.length === 0 ? (
              <div className="empty-state" role="status">
                <strong>Предметов пока нет.</strong>
                <span>Фоны, рамки и значки покупаются в магазине очков.</span>
                <a className="btn btn-primary" href="/shop">В магазин</a>
              </div>
            ) : (
              <ul className="economy-grid">
                {data.items.map((item, index) => {
                  const equippable = item.kind === 'background'
                    || item.kind === 'frame' || item.kind === 'badge';
                  return (
                    <li key={item.instanceId} className="economy-card">
                      <ItemPreview kind={item.kind} name={item.name}
                        rarity={item.rarity} data={item.data} large priority={index < 4} />
                      <div className="economy-card-body">
                        <h3 className="economy-card-name" title={item.name}>{item.name}</h3>
                        <KindLine kind={item.kind} rarity={item.rarity} />
                        {item.equipped
                          ? <p className="economy-equipped">Экипировано в профиле</p>
                          : null}
                        <div className="economy-card-actions">
                          {equippable && !item.equipped ? (
                            <button type="button" className="btn btn-primary btn-small"
                              disabled={busy(`equip-${item.instanceId}`)}
                              onClick={() => void act(
                                `equip-${item.instanceId}`,
                                () => equipItem(item.instanceId),
                                `«${item.name}» теперь в вашем профиле.`,
                              )}>
                              Экипировать
                            </button>
                          ) : null}
                          {equippable && item.equipped ? (
                            <button type="button" className="btn btn-ghost btn-small"
                              disabled={busy(`unequip-${item.kind}`)}
                              onClick={() => void act(
                                `unequip-${item.kind}`,
                                () => unequipKind(item.kind),
                                `${kindLabel(item.kind)} снят с профиля.`,
                              )}>
                              Снять
                            </button>
                          ) : null}
                          {item.tradable && !item.equipped ? (
                            <button type="button" className="btn btn-ghost btn-small"
                              onClick={() => { setPrice(''); setListing({ type: 'item', item }); }}>
                              На площадку
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-labelledby="inventory-cards-title">
            <h2 id="inventory-cards-title" className="economy-section-title">Карточки</h2>
            <p className="muted economy-lead">
              Карточки выпадают при просмотре серий. Полный набор одного тайтла
              крафтится в значок профиля, дубликаты можно продать на площадке.
            </p>
            {cardsByAnime.size === 0 ? (
              <div className="empty-state" role="status">
                <strong>Карточек пока нет.</strong>
                <span>Смотрите серии — карточки выпадают сами, наборы также продаются в магазине.</span>
                <a className="btn btn-primary" href="/">В каталог</a>
              </div>
            ) : (
              [...cardsByAnime.entries()].map(([animeId, cards]) => {
                const set = setsByAnime.get(animeId);
                const titleName = titles.get(animeId)?.name ?? `Аниме #${animeId}`;
                const total = set?.total ?? cards.length;
                const owned = set?.owned ?? cards.length;
                const complete = set?.complete ?? (total > 0 && owned >= total);
                return (
                  <article key={animeId} className="economy-set">
                    <div className="economy-set-head">
                      <h3 className="economy-set-title">
                        <a href={animePath(animeId)}>{titleName}</a>
                      </h3>
                      <span className="muted small points-value">
                        Набор: {owned} из {total}
                        {complete ? ' · собран полностью' : ''}
                      </span>
                      <button type="button" className="btn btn-primary btn-small"
                        disabled={!complete || busy(`craft-${animeId}`)}
                        aria-describedby={complete ? undefined : `craft-hint-${animeId}`}
                        onClick={() => void act(
                          `craft-${animeId}`,
                          async () => { await craftBadge(animeId); },
                          `Значок «${titleName}» создан и добавлен в инвентарь.`,
                        )}>
                        Скрафтить значок
                      </button>
                    </div>
                    {!complete ? (
                      <p id={`craft-hint-${animeId}`} className="muted small">
                        Значок доступен, когда соберёте все {total} карточек набора.
                      </p>
                    ) : null}
                    <div
                      className="economy-progress" role="progressbar"
                      aria-label={`Прогресс набора ${titleName}`}
                      aria-valuemin={0} aria-valuemax={total} aria-valuenow={owned}
                    >
                      <span style={{ transform: `scaleX(${total > 0 ? Math.min(1, owned / total) : 0})` }} />
                    </div>
                    <ul className="economy-card-row">
                      {[...cards].sort((a, b) => a.cardNo - b.cardNo).map((card) => (
                        <li key={`${card.animeId}-${card.cardNo}`} className="economy-mini-card">
                          <ItemPreview kind="card"
                            name={cardDisplayName(card, titleName)}
                            rarity={card.rarity} data={{}} />
                          <span className="economy-mini-name">
                            {cardDisplayName(card, titleName)}
                          </span>
                          <span className="muted small points-value">
                            №{card.cardNo}{card.count > 1 ? ` · ×${card.count}` : ''}
                            {card.listedCount > 0
                              ? ` · на площадке ×${card.listedCount}` : ''}
                          </span>
                          <RarityTag rarity={card.rarity} />
                          <button type="button" className="btn btn-ghost btn-small"
                            disabled={card.ownedCount <= 0}
                            onClick={() => {
                              setPrice('');
                              setListing({ type: 'card', card, titleName });
                            }}>
                            {card.ownedCount <= 0 ? 'Уже на площадке' : 'На площадку'}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </article>
                );
              })
            )}
          </section>

          <section aria-labelledby="inventory-ledger-title">
            <h2 id="inventory-ledger-title" className="economy-section-title">
              Журнал операций
            </h2>
            {ledger === null
              ? <p className="muted" role="status">Загружаем журнал…</p>
              : <LedgerList entries={ledger} />}
          </section>
        </>
      )}

      <AppDialog
        open={listing !== null}
        onOpenChange={(open) => { if (!open && !busy('list')) setListing(null); }}
        title="Выставить на площадку"
        testId="market-list-dialog"
        footer={listing ? (
          <>
            <button type="button" className="btn btn-ghost" disabled={busy('list')}
              onClick={() => setListing(null)}>
              Отмена
            </button>
            <button type="button" className="btn btn-primary"
              disabled={!priceValid || busy('list')}
              data-testid="market-list-confirm"
              onClick={() => void submitListing()}>
              {busy('list') ? 'Выставляем…' : 'Выставить'}
            </button>
          </>
        ) : null}
      >
        {listing ? (
          <div className="economy-confirm">
            <p><strong>{targetName(listing)}</strong></p>
            {listing.type === 'card' && listing.card.count <= 1 ? (
              <p className="muted">
                Это единственная копия в инвентаре: после продажи набор этого тайтла
                перестанет быть полным.
              </p>
            ) : null}
            <div className="field">
              <label className="field-label" htmlFor="market-list-price">
                Цена в очках
              </label>
              <input
                id="market-list-price" className="input" type="number"
                inputMode="numeric" min={1} step={1} value={price}
                placeholder="Например, 250"
                onInput={(event) => setPrice((event.target as HTMLInputElement).value)}
              />
            </div>
            <p className="muted">
              Комиссия площадки 10%
              {priceValid
                ? `: с цены ${formatPointsWithWord(priceNumber)} комиссия ${formatPointsWithWord(marketFee(priceNumber))}, вы получите ${formatPointsWithWord(sellerReceives(priceNumber))}.`
                : ' удерживается с цены продажи.'}
            </p>
            {priceValid ? (
              <p className="economy-price-line">
                Покупатель платит <PointsAmount value={priceNumber} />
              </p>
            ) : null}
          </div>
        ) : null}
      </AppDialog>
    </main>
  );
}
