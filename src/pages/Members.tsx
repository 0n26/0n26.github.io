// Участники AnHub (0N2-94): /members — поиск и дружба,
// /members/:id — профиль участника с разделами по приватности.
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, getSession } from '../app/api';
import {
  displayNameOf, favoriteTitleIds, fetchMemberProfile, fetchMembers,
  friendshipAfter, levelDecade, performFriendAction, socialErrorMessage,
  type FriendAction, type MemberCard, type MemberProfile, type Visibility,
} from '../app/social';
import {
  fetchProfileEconomy, type ProfileEconomy,
} from '../app/economy';
import { ErrorState, LoginRequired, isUnauthorized } from '../ui/States';
import { onDataWake, subscribeDataChange } from '../app/data-events';
import {
  ActivityList, ClosedSection, FriendshipButtons, ListsGrouped,
  MemberRow, StatsView, useCatalogTitles,
} from '../ui/Social';
import {
  ProfileHero, ProfileSkeleton, ProfileTabs, ShowcaseGrid,
} from '../ui/ProfileSteam';

export function MembersPage() {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [members, setMembers] = useState<MemberCard[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const requestSeq = useRef(0);
  const hasSession = Boolean(getSession());

  // Поиск с дебаунсом, как в каталоге.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [query]);

  const load = async (q: string) => {
    const seq = ++requestSeq.current;
    try {
      const data = await fetchMembers(q);
      if (seq !== requestSeq.current) return;
      setMembers(data);
      setError(null);
    } catch (e) {
      if (seq !== requestSeq.current) return;
      setError(e);
    }
  };

  useEffect(() => {
    if (hasSession) void load(search);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, hasSession]);

  useEffect(() => {
    if (!hasSession) return;
    const refresh = () => void load(search);
    const offWake = onDataWake(refresh, 60_000);
    const offData = subscribeDataChange(['members'], refresh);
    return () => { offWake(); offData(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, hasSession]);

  if (!hasSession || isUnauthorized(error)) {
    return (
      <main className="container page">
        <h1 className="page-title">Участники</h1>
        <LoginRequired returnTo="/members" what="Список участников" />
      </main>
    );
  }

  const onFriendAction = async (card: MemberCard, action: FriendAction) => {
    await performFriendAction(action, card.id);
    setMembers((prev) => prev?.map((member) => (
      member.id === card.id
        ? { ...member, friendship: friendshipAfter(action) }
        : member
    )) ?? prev);
  };

  return (
    <main className="container page">
      <h1 className="page-title">Участники</h1>
      <p className="muted">Люди AnHub: добавляйте друзей и смотрите их списки.</p>
      <div className="toolbar">
        <div className="field grow">
          <label className="field-label" htmlFor="members-search">Поиск по имени</label>
          <input
            id="members-search"
            className="input"
            type="search"
            placeholder="Имя или username"
            value={query}
            data-testid="members-search"
            onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
          />
        </div>
      </div>
      {error && !members ? (
        <ErrorState error={error} onRetry={() => void load(search)} />
      ) : members === null ? (
        <p className="muted" role="status">Загружаем участников…</p>
      ) : members.length === 0 ? (
        <div className="empty-state tall" role="status" data-testid="members-empty">
          <strong>Никого не нашлось.</strong>
          <span>
            {search
              ? `По запросу «${search}» участников нет.`
              : 'Участников пока нет. Пригласите друга из профиля, когда появятся приглашения.'}
          </span>
          {search ? (
            <a className="btn btn-primary" href="/members">Показать всех участников</a>
          ) : (
            <a className="btn btn-primary" href="/profile">Открыть профиль</a>
          )}
        </div>
      ) : (
        <>
          {error ? (
            <p className="alert" role="alert">{socialErrorMessage(error)}</p>
          ) : null}
          <ul className="member-list" data-testid="members-list">
            {members.map((card) => (
              <MemberRow key={card.id} card={card}>
                <FriendshipButtons
                  friendship={card.friendship}
                  name={displayNameOf(card)}
                  onAction={(action) => onFriendAction(card, action)}
                />
              </MemberRow>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

export function MemberProfilePage({ memberId }: { memberId: string }) {
  const [profile, setProfile] = useState<MemberProfile | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState('lists');
  const [economyProfile, setEconomyProfile] = useState<ProfileEconomy | null>(null);
  const hasSession = Boolean(getSession());
  const active = useRef(true);
  const profileRequest = useRef(0);

  const load = async () => {
    if (!active.current) return;
    const request = ++profileRequest.current;
    setError(null);
    try {
      const data = await fetchMemberProfile(memberId);
      if (!active.current || request !== profileRequest.current) return;
      if (data && data.card.id !== memberId) throw new Error('member id mismatch');
      setProfile(data);
      if (data) document.title = `${displayNameOf(data.card)} — AnHub`;
    } catch (e) {
      if (active.current && request === profileRequest.current) setError(e);
    } finally {
      if (active.current && request === profileRequest.current) setLoaded(true);
    }
  };

  useEffect(() => {
    active.current = true;
    let cancelled = false;
    if (hasSession) {
      void load();
      // Фон, рамка и витрины экономики участника; ошибка прячет только их.
      fetchProfileEconomy(memberId)
        .then((data) => { if (!cancelled) setEconomyProfile(data); })
        .catch(() => { if (!cancelled) setEconomyProfile(null); });
    }
    return () => { cancelled = true; active.current = false; profileRequest.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId, hasSession]);

  useEffect(() => {
    if (!hasSession) return;
    const refresh = () => void load();
    const offWake = onDataWake(refresh, 60_000);
    const offData = subscribeDataChange(['members', 'profile', 'lists'], refresh);
    return () => { offWake(); offData(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memberId, hasSession]);

  const listIds = profile?.sections.lists.data?.map((e) => e.shikimoriId) ?? [];
  const activityIds = profile?.sections.activity.data?.map((e) => e.shikimoriId) ?? [];
  const favoriteIds = profile?.showcases.flatMap(
    (showcase) => favoriteTitleIds(showcase),
  ) ?? [];
  const titles = useCatalogTitles([...listIds, ...activityIds, ...favoriteIds]);

  if (!hasSession || isUnauthorized(error)) {
    return (
      <main className="container page">
        <h1 className="page-title">Участник</h1>
        <LoginRequired returnTo={`/members/${memberId}`} what="Профиль участника" />
      </main>
    );
  }

  const notFound = (error instanceof ApiError && error.status === 404)
    || (loaded && !error && !profile);
  if (notFound) {
    return (
      <main className="container page">
        <div className="empty-state tall" role="status">
          <strong>Такого участника в AnHub нет.</strong>
          <span>Адрес мог устареть или участник удалил аккаунт.</span>
          <a className="btn btn-primary" href="/members">К участникам</a>
        </div>
      </main>
    );
  }

  if (error && !profile) {
    return (
      <main className="container page">
        <ErrorState error={error} onRetry={() => void load()} />
      </main>
    );
  }

  if (!profile) {
    return (
      <main className="container page">
        <p className="small"><a className="back-link" href="/members">← Участники</a></p>
        <ProfileSkeleton label="Загружаем профиль участника…" />
      </main>
    );
  }

  const { card, sections } = profile;
  const name = displayNameOf(card);
  const closed: Partial<Record<'lists' | 'activity' | 'stats', Visibility>> = {};
  if (!sections.lists.allowed) closed.lists = sections.lists.visibility;
  if (!sections.activity.allowed) closed.activity = sections.activity.visibility;
  if (!sections.stats.allowed) closed.stats = sections.stats.visibility;

  const onFriendAction = async (action: FriendAction) => {
    await performFriendAction(action, card.id);
    if (!active.current) return;
    const friendship = friendshipAfter(action);
    setProfile((prev) => (prev
      ? { ...prev, friendship, card: { ...prev.card, friendship } }
      : prev));
    // Дружба меняет доступ к разделам «только друзьям» — перечитываем профиль.
    void load();
  };

  return (
    <main className="container page">
      <p className="small"><a className="back-link" href="/members">← Участники</a></p>
      <ProfileHero
        person={{
          displayName: card.displayName,
          username: card.username,
          avatarUrl: card.avatarUrl,
          role: card.role,
          statusLine: card.statusLine,
          createdAt: card.createdAt,
        }}
        level={profile.level}
        achievementsCount={profile.achievements.length}
        featuredAchievement={profile.achievements.length
          ? [...profile.achievements].sort((a, b) => (
            (b.awardedAt ?? '').localeCompare(a.awardedAt ?? '')
          ))[0]
          : null}
        background={economyProfile?.background ?? null}
        frame={economyProfile?.frame ?? null}
      >
        {profile.friendship === 'self' ? (
          <a className="btn btn-primary" href="/profile">Мой профиль и настройки</a>
        ) : (
          <FriendshipButtons
            friendship={profile.friendship}
            name={name}
            onAction={onFriendAction}
          />
        )}
      </ProfileHero>

      <ShowcaseGrid
        showcases={profile.showcases}
        slotsTotal={profile.showcaseSlotsTotal}
        owner={false}
        data={{
          achievements: profile.achievements,
          achievementsTotal: null,
          levelDecade: levelDecade(profile.level.level),
          stats: sections.stats.data,
          activity: sections.activity.data ?? [],
          friends: profile.friends,
          titles,
          listEntries: sections.lists.allowed
            ? sections.lists.data ?? []
            : [],
          closed,
          economyBadges: economyProfile?.badges ?? [],
          economyItems: economyProfile?.items ?? [],
        }}
      />

      <ProfileTabs
        idPrefix="member"
        tabs={[
          { id: 'lists', label: 'Списки' },
          { id: 'activity', label: 'Активность' },
          { id: 'stats', label: 'Статистика' },
        ]}
        activeId={tab}
        onChange={setTab}
      >
        {tab === 'lists' ? (
          <section className="card" aria-labelledby="member-lists-title">
            <h2 id="member-lists-title" className="card-title">Списки аниме</h2>
            {sections.lists.allowed && sections.lists.data
              ? <ListsGrouped entries={sections.lists.data} titles={titles} />
              : <ClosedSection visibility={sections.lists.visibility} />}
          </section>
        ) : tab === 'activity' ? (
          <section className="card" aria-labelledby="member-activity-title">
            <h2 id="member-activity-title" className="card-title">Активность</h2>
            {sections.activity.allowed && sections.activity.data
              ? <ActivityList items={sections.activity.data} titles={titles} />
              : <ClosedSection visibility={sections.activity.visibility} />}
          </section>
        ) : (
          <div className="profile-grid">
            <section className="card" aria-labelledby="member-stats-title">
              <h2 id="member-stats-title" className="card-title">Статистика</h2>
              {!sections.stats.allowed
                ? <ClosedSection visibility={sections.stats.visibility} />
                : sections.stats.data
                  ? <StatsView stats={sections.stats.data} />
                  : <p className="muted">Статистики пока нет.</p>}
            </section>
            <section className="card" aria-labelledby="member-shikimori-title">
              <h2 id="member-shikimori-title" className="card-title">Shikimori</h2>
              {!sections.shikimori.allowed ? (
                <ClosedSection visibility={sections.shikimori.visibility} />
              ) : sections.shikimori.data ? (
                <p className="muted">
                  Аккаунт <strong>{sections.shikimori.data.username}</strong>
                  {sections.shikimori.data.id ? (
                    <>
                      {' · '}
                      <a href={`https://shikimori.one/${encodeURIComponent(sections.shikimori.data.username)}`}
                        target="_blank" rel="noreferrer">
                        Открыть на Shikimori ↗
                      </a>
                    </>
                  ) : null}
                </p>
              ) : (
                <p className="muted">Shikimori не привязан.</p>
              )}
            </section>
          </div>
        )}
      </ProfileTabs>
    </main>
  );
}
