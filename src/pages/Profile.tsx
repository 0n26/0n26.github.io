import { useEffect, useRef, useState } from 'preact/hooks';
import { onDataWake, subscribeDataChange } from '../app/data-events';
import {
  friendlyError, getSession, logout, me, startShikimori, unlinkShikimori,
  updateSessionUser, type User,
} from '../app/api';
import {
  PRIVACY_SECTIONS, VISIBILITIES, VISIBILITY_LABELS, displayNameOf,
  favoriteTitleIds, fetchMyProfile, formatSocialDate, levelDecade, patchMyProfile,
  performFriendAction, socialErrorMessage, syncMyLists, syncStateLabel,
  type CatalogTitleRef, type FriendAction, type MemberCard, type MyProfile,
  type PrivacySectionKey, type Showcase, type Visibility,
} from '../app/social';
import { adminHomePath, canManageInvites, normalizeRole } from '../app/admin';
import { animePath, navigate } from '../app/router';
import {
  continuePlacement, formatTime, listContinue, positionKey,
  type WatchPosition,
} from '../app/positions';
import {
  formatRate, KNOWN_VOICE_STUDIOS, loadPlayerSettings, PLAYBACK_RATES,
  savePlayerSettings,
  setThemeChoice, subscribeThemeChoice,
  type PlaybackRate, type PlayerSettings,
} from '../app/settings';
import { APP_VERSION_LABEL } from '../app/version';
import {
  fetchEconomyMe, fetchProfileEconomy, formatPoints,
  type EconomyMe, type ProfileEconomy,
} from '../app/economy';
import { PointsIcon } from '../ui/Economy';
import { loadThemeChoice, type ThemeChoice } from '../theme/theme';
import { InvitesPanel } from '../ui/InvitesPanel';
import {
  fetchTelegramStatus, linkTelegram, telegramErrorMessage, unlinkTelegram,
  type TelegramStatus, type TelegramWidgetUser,
} from '../app/telegram';
import { TelegramLoginWidget } from '../ui/TelegramLoginWidget';
import { InstallPrompt } from '../ui/InstallPrompt';
import { AppSettings } from '../ui/AppSettings';
import { Poster } from '../ui/TitleCard';
import { AppSelect } from '../ui/overlays/Select';
import {
  ActivityList, FriendshipButtons, ListsGrouped, MemberRow, StatsView,
  useCatalogTitles,
} from '../ui/Social';
import {
  AchievementDefinitionsCard, ProfileHero, ProfileSkeleton, ProfileTabs,
  ShowcaseEditor, ShowcaseGrid,
} from '../ui/ProfileSteam';

const THEME_OPTIONS: { value: ThemeChoice; label: string }[] = [
  { value: 'light', label: 'Светлая' },
  { value: 'dark', label: 'Тёмная' },
  { value: 'system', label: 'Системная' },
];

/**
 * Настройки: тема (тот же ключ anhub-theme, что у шапки; синхронизация
 * событием из settings.ts в обе стороны) и плеер по умолчанию
 * (anhub.settings, плеер читает при открытии тайтла).
 */
function SettingsCard() {
  const [theme, setTheme] = useState<ThemeChoice>(() => loadThemeChoice());
  const [player, setPlayer] = useState<PlayerSettings>(() => loadPlayerSettings());

  useEffect(() => subscribeThemeChoice(setTheme), []);

  const chooseTheme = (choice: ThemeChoice) => {
    setTheme(choice);
    setThemeChoice(choice);
  };
  const updatePlayer = (patch: Partial<PlayerSettings>) => {
    setPlayer(savePlayerSettings(patch));
  };

  return (
    <section className="card" aria-labelledby="settings-title">
      <h2 id="settings-title" className="card-title">Настройки</h2>
      <fieldset className="settings-group">
        <legend className="field-label">Тема оформления</legend>
        <div className="settings-segmented" role="radiogroup" aria-label="Тема оформления">
          {THEME_OPTIONS.map((option) => (
            <label key={option.value} className="settings-segment">
              <input
                type="radio"
                name="anhub-theme"
                value={option.value}
                checked={theme === option.value}
                onChange={() => chooseTheme(option.value)}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="settings-group">
        <span className="field-label">Плеер</span>
        <label className="settings-check">
          <input
            type="checkbox"
            checked={player.anime4kDefault}
            onChange={(event) => updatePlayer({
              anime4kDefault: event.currentTarget.checked,
            })}
          />
          <span>Anime4K по умолчанию</span>
        </label>
        <p className="muted small settings-hint">
          Улучшение включается при открытии тайтла; в самом плеере его можно
          выключить на время просмотра. Где WebGPU недоступен, плеер честно
          покажет обычное видео.
        </p>
        <label className="settings-check">
          <input
            type="checkbox"
            checked={player.autoSkip}
            onChange={(event) => updatePlayer({
              autoSkip: event.currentTarget.checked,
            })}
          />
          <span>Автопропуск опенинга и эндинга</span>
        </label>
        <p className="muted small settings-hint">
          По таймингам озвучки, а где их нет — AniSkip: без автопропуска
          в плеере появляется кнопка «Пропустить», когда серия входит
          в опенинг или эндинг. Где таймингов нет, кнопки не будет.
        </p>
        <label className="settings-check">
          <input
            type="checkbox"
            checked={player.autoNextEpisode}
            onChange={(event) => updatePlayer({
              autoNextEpisode: event.currentTarget.checked,
            })}
          />
          <span>Автопереход к следующей серии</span>
        </label>
        <p className="muted small settings-hint">
          Включено по умолчанию: в конце серии плеер сам открывает следующую.
          Выключите, чтобы плеер останавливался и не подгружал следующую
          заранее; вручную перейти можно кнопкой «Следующая серия» и в меню серий.
        </p>
        <label className="field">
          <span className="field-label">Предпочтительная озвучка</span>
          <select
            className="input settings-select"
            value={player.preferredVoice ?? ''}
            onChange={(event) => updatePlayer({
              preferredVoice: event.currentTarget.value || null,
            })}
          >
            <option value="">Автоматически</option>
            {KNOWN_VOICE_STUDIOS.map((voice) => (
              <option key={voice.id} value={voice.id}>{voice.studio}</option>
            ))}
          </select>
        </label>
        <p className="muted small settings-hint">
          Новый тайтл откроется с этой студии, если она у него есть.
          Продолжение просмотра остаётся на своей озвучке.
        </p>
        <label className="field">
          <span className="field-label">Скорость по умолчанию</span>
          <select
            className="input settings-select"
            value={String(player.defaultRate)}
            onChange={(event) => updatePlayer({
              defaultRate: Number(event.currentTarget.value) as PlaybackRate,
            })}
          >
            {PLAYBACK_RATES.map((rate) => (
              <option key={rate} value={String(rate)}>{formatRate(rate)}</option>
            ))}
          </select>
        </label>
        <p className="muted small settings-hint">
          Применяется при открытии тайтла; дальше скорость меняется в меню плеера.
        </p>
      </div>
      <p className="muted small settings-version">
        {APP_VERSION_LABEL} · <a href="/changelog">Что нового</a>
      </p>
    </section>
  );
}

/**
 * Позиции просмотра из localStorage (positions.ts): ссылка на тайтл
 * продолжает с сохранённой серии и секунды, сброс удаляет запись тайтла.
 */
function ContinueCard({ items, onReset, placement }: {
  items: WatchPosition[];
  onReset: (shikimoriId: number) => void;
  /**
   * above-showcases — только с незавершённым просмотром, выше витрин;
   * overview-empty — только пустое состояние в обзоре, витрины не сдвигает;
   * always — запасной экран без профиля, блок как раньше.
   */
  placement: 'above-showcases' | 'overview-empty' | 'always';
}) {
  const actual = continuePlacement(items.length);
  if (placement === 'above-showcases' && actual !== 'above-showcases') return null;
  if (placement === 'overview-empty' && actual !== 'overview-empty') return null;
  return (
    <section
      className={placement === 'above-showcases'
        ? 'card card-wide profile-continue-above' : 'card card-wide'}
      aria-labelledby="profile-continue-title"
      data-testid="profile-continue"
      data-placement={placement}
    >
      <h2 id="profile-continue-title" className="card-title">Продолжить просмотр</h2>
      {items.length === 0 ? (
        <>
          <p className="muted">
            Пока пусто. Когда начнёте смотреть тайтл, здесь появится ссылка
            на серию и секунду, где вы остановились.
          </p>
          <a className="btn btn-primary" href="/">Перейти в каталог</a>
        </>
      ) : (
        <ul className="profile-continue-list">
          {items.map((item) => (
            <li key={item.shikimoriId} className="profile-continue-row">
              <a className="profile-continue-link" href={animePath(item.shikimoriId)}>
                <span className="continue-poster">
                  <Poster url={item.posterUrl} name={item.title} />
                </span>
                <span className="continue-main">
                  <span className="continue-name">{item.title}</span>
                  <span className="muted small">
                    Серия {item.episode} · с {formatTime(item.seconds)}
                    {item.duration ? ` из ${formatTime(item.duration)}` : ''}
                  </span>
                </span>
              </a>
              <button
                type="button"
                className="btn btn-ghost btn-danger profile-continue-reset"
                aria-label={`Сбросить позицию просмотра: ${item.title}`}
                onClick={() => onReset(item.shikimoriId)}
              >
                Сбросить
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}


/** Отображаемое имя и статус-строка: сохранение через PATCH /api/me/profile. */
function ProfileEditCard({ profile, onSaved }: {
  profile: MyProfile;
  onSaved: (displayName: string | null, statusLine: string | null) => void;
}) {
  const [displayName, setDisplayName] = useState(profile.displayName ?? '');
  const [statusLine, setStatusLine] = useState(profile.statusLine ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const save = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await patchMyProfile({
        displayName: displayName.trim() || null,
        statusLine: statusLine.trim() || null,
      });
      setDisplayName(saved.displayName ?? '');
      setStatusLine(saved.statusLine ?? '');
      onSaved(saved.displayName, saved.statusLine);
      setNotice('Профиль сохранён.');
    } catch (e) {
      setError(socialErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" aria-labelledby="profile-edit-title">
      <h2 id="profile-edit-title" className="card-title">Имя и статус</h2>
      <div className="field">
        <label className="field-label" htmlFor="profile-display-name">
          Отображаемое имя
        </label>
        <input
          id="profile-display-name"
          className="input"
          type="text"
          maxLength={100}
          placeholder="Как вас показывать участникам"
          value={displayName}
          disabled={busy}
          onInput={(e) => setDisplayName((e.target as HTMLInputElement).value)}
        />
      </div>
      <div className="field social-field-gap">
        <label className="field-label" htmlFor="profile-status-line">
          Статус-строка
        </label>
        <input
          id="profile-status-line"
          className="input"
          type="text"
          maxLength={200}
          placeholder="Например: смотрю онгоинги по пятницам"
          value={statusLine}
          disabled={busy}
          onInput={(e) => setStatusLine((e.target as HTMLInputElement).value)}
        />
      </div>
      <p className="muted small settings-hint">
        Пустое имя — участникам показывается ваш username.
      </p>
      {error ? <p className="alert" role="alert">{error}</p> : null}
      {notice && !error ? <p className="muted small" role="status">{notice}</p> : null}
      <button type="button" className="btn btn-primary social-save" disabled={busy}
        onClick={() => void save()}>
        {busy ? 'Сохраняем…' : 'Сохранить'}
      </button>
    </section>
  );
}

const visibilityItems = VISIBILITIES.map((value) => ({
  value, label: VISIBILITY_LABELS[value],
}));

/** Приватность разделов профиля: каждый Select сохраняется сразу. */
function PrivacyCard({ profile, onSaved }: {
  profile: MyProfile;
  onSaved: (privacy: MyProfile['privacy']) => void;
}) {
  const [busyKey, setBusyKey] = useState<PrivacySectionKey | null>(null);
  const [error, setError] = useState('');

  const change = async (key: PrivacySectionKey, value: string) => {
    const visibility = value as Visibility;
    const previous = profile.privacy;
    onSaved({ ...previous, [key]: visibility });
    setBusyKey(key);
    setError('');
    try {
      // Полный объект privacy: контракт не обещает частичный merge на backend.
      const saved = await patchMyProfile({ privacy: { ...previous, [key]: visibility } });
      onSaved(saved.privacy);
    } catch (e) {
      onSaved(previous);
      setError(socialErrorMessage(e));
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section className="card" aria-labelledby="profile-privacy-title">
      <h2 id="profile-privacy-title" className="card-title">Приватность</h2>
      <p className="muted small">
        Кто видит разделы вашего профиля. Изменения сохраняются сразу.
      </p>
      <div className="privacy-grid">
        {PRIVACY_SECTIONS.map((section) => (
          <AppSelect
            key={section.key}
            label={section.label}
            items={visibilityItems}
            value={profile.privacy[section.key]}
            disabled={busyKey !== null}
            testId={`privacy-${section.key}-select`}
            onValueChange={(value) => void change(section.key, value)}
          />
        ))}
      </div>
      {error ? <p className="alert" role="alert">{error}</p> : null}
    </section>
  );
}

/** Друзья и заявки: входящие, исходящие и список друзей с действиями. */
function FriendsCard({ profile, onAction }: {
  profile: MyProfile;
  onAction: (card: MemberCard, action: FriendAction) => Promise<void>;
}) {
  const renderList = (
    title: string,
    cards: MemberCard[],
    friendship: MemberCard['friendship'],
    emptyText: string,
  ) => (
    <div className="friends-group">
      <h3 className="social-list-title">
        {title} <span className="muted">· {cards.length}</span>
      </h3>
      {cards.length === 0 ? (
        <p className="muted small">{emptyText}</p>
      ) : (
        <ul className="member-list">
          {cards.map((card) => (
            <MemberRow key={card.id} card={card}>
              <FriendshipButtons
                friendship={friendship}
                name={displayNameOf(card)}
                onAction={(action) => onAction(card, action)}
              />
            </MemberRow>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <section className="card card-wide" aria-labelledby="profile-friends-title">
      <h2 id="profile-friends-title" className="card-title">Друзья</h2>
      <p className="muted small">
        Найти участников можно на странице <a href="/members">«Участники»</a>.
      </p>
      {renderList('Входящие заявки', profile.incoming, 'incoming',
        'Новых заявок нет.')}
      {renderList('Исходящие заявки', profile.outgoing, 'outgoing',
        'Отправленных заявок нет.')}
      {renderList('Друзья', profile.friends, 'friends',
        'Пока никого. Добавьте друзей на странице участников.')}
    </section>
  );
}

/** Мои списки и активность: названия и постеры подтягиваются из каталога. */
function MyListsCard({ profile, titles }: {
  profile: MyProfile; titles: Map<number, CatalogTitleRef>;
}) {
  return (
    <section className="card card-wide" aria-labelledby="profile-lists-title">
      <h2 id="profile-lists-title" className="card-title">Мои списки</h2>
      {profile.lists.length === 0 ? (
        <p className="muted">
          Список пуст. Добавляйте тайтлы со страницы тайтла или синхронизируйте
          списки с Shikimori.
        </p>
      ) : (
        <ListsGrouped entries={profile.lists} titles={titles} />
      )}
    </section>
  );
}

function MyActivityCard({ profile, titles }: {
  profile: MyProfile; titles: Map<number, CatalogTitleRef>;
}) {
  return (
    <section className="card card-wide" aria-labelledby="profile-activity-title">
      <h2 id="profile-activity-title" className="card-title">Активность</h2>
      <ActivityList items={profile.activity} titles={titles} />
    </section>
  );
}

function TelegramCard() {
  const [status, setStatus] = useState<TelegramStatus | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchTelegramStatus()
      .then((data) => { if (!cancelled) setStatus(data); })
      .catch((e) => { if (!cancelled) setError(telegramErrorMessage(e)); });
    return () => { cancelled = true; };
  }, []);

  const link = async (user: TelegramWidgetUser) => {
    setBusy(true);
    setError('');
    try {
      setStatus(await linkTelegram(user));
    } catch (e) {
      setError(telegramErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const unlink = async () => {
    setBusy(true);
    setError('');
    try {
      await unlinkTelegram();
      setStatus((prev) => (prev ? { ...prev, linked: false, telegram: null } : prev));
    } catch (e) {
      setError(telegramErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const account = status?.telegram;
  return (
    <section className="card" aria-labelledby="telegram-title">
      <h2 id="telegram-title" className="card-title">Telegram</h2>
      {!status && !error ? (
        <p className="muted" role="status">Проверяем привязку Telegram…</p>
      ) : account ? (
        <>
          <p className="muted">
            Привязан Telegram{' '}
            <strong>
              {account.username ? `@${account.username}` : account.firstName ?? account.id}
            </strong>
            . Через него можно входить в AnHub.
          </p>
          <button type="button" className="btn btn-ghost btn-danger"
            data-testid="telegram-unlink" disabled={busy} onClick={() => void unlink()}>
            {busy ? 'Отвязываем…' : 'Отвязать Telegram'}
          </button>
        </>
      ) : status?.configured && status.botUsername ? (
        <>
          <p className="muted">
            Привяжите Telegram, чтобы входить в AnHub через него.
            Один Telegram можно привязать только к одному профилю.
          </p>
          <TelegramLoginWidget
            botUsername={status.botUsername}
            disabled={busy}
            onAuth={(user) => void link(user)}
          />
        </>
      ) : (
        <p className="muted">
          Вход через Telegram ещё не подключён на сервере.
        </p>
      )}
      {error ? <p className="alert" role="alert">{error}</p> : null}
    </section>
  );
}

export function ProfilePage() {
  const [user, setUser] = useState<User | null>(() => getSession()?.user ?? null);
  const [loading, setLoading] = useState(() => Boolean(getSession()));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [profileError, setProfileError] = useState('');
  const [profileLoading, setProfileLoading] = useState(() => Boolean(getSession()));
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncNotice, setSyncNotice] = useState('');
  const [tab, setTab] = useState('overview');
  // Позиции просмотра этого устройства: блок выше витрин при незавершённом
  // просмотре, пустое состояние — в обзоре (continuePlacement).
  const [continueItems, setContinueItems] = useState<WatchPosition[]>(
    () => listContinue(50),
  );
  const resetContinue = (shikimoriId: number) => {
    try {
      localStorage.removeItem(positionKey(shikimoriId));
    } catch {
      // Storage недоступен — список ниже всё равно обновим.
    }
    setContinueItems((prev) => prev.filter((item) => item.shikimoriId !== shikimoriId));
  };
  // Экономика профиля: баланс, экипированный фон/рамка, значки и предметы
  // витрин. Ошибка (backend ещё не поднял экономику) просто прячет блок.
  const [economyMe, setEconomyMe] = useState<EconomyMe | null>(null);
  const [economyProfile, setEconomyProfile] = useState<ProfileEconomy | null>(null);
  // Редактор витрин — режим редактирования, а не постоянный блок страницы.
  const [editingShowcases, setEditingShowcases] = useState(false);
  const openShowcaseEditor = () => {
    setEditingShowcases(true);
    requestAnimationFrame(() => {
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      document.getElementById('showcase-editor')
        ?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    });
  };
  // Названия/постеры одним запросом каталога: списки, активность и любимые
  // тайтлы витрин делят одну карту.
  const showcaseTitles = useCatalogTitles(profile ? [
    ...profile.lists.map((e) => e.shikimoriId),
    ...profile.activity.map((e) => e.shikimoriId),
    ...profile.showcases.flatMap((showcase) => favoriteTitleIds(showcase)),
  ] : []);

  const editingRef = useRef(false);
  editingRef.current = editingShowcases;
  const loadProfile = async (silent = false) => {
    if (!silent) setProfileLoading(true);
    try {
      const data = await fetchMyProfile();
      setProfile(data);
      setProfileError('');
      if (data.user) setUser((prev) => (prev ? { ...prev, ...data.user } : data.user));
    } catch (e) {
      // Фоновая ошибка видимый профиль не сносит.
      if (!silent) setProfileError(socialErrorMessage(e));
    } finally {
      if (!silent) setProfileLoading(false);
    }
  };

  // AJAX-обновление: возврат на вкладку и действия в соседней вкладке
  // тихо перечитывают профиль; открытая настройка витрин не сбрасывается.
  useEffect(() => {
    if (!getSession()) return;
    const refresh = () => { if (!editingRef.current) void loadProfile(true); };
    const offWake = onDataWake(refresh, 60_000);
    const offData = subscribeDataChange(['profile', 'lists', 'economy'], refresh);
    return () => { offWake(); offData(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    me()
      .then((fresh) => { if (!cancelled) { setUser(fresh); setError(''); } })
      .catch((e) => { if (!cancelled) setError(friendlyError(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    if (getSession()) void loadProfile();
    const sessionUser = getSession()?.user;
    if (sessionUser) {
      fetchEconomyMe().then((data) => { if (!cancelled) setEconomyMe(data); })
        .catch(() => { /* экономика ещё не на сервере */ });
      fetchProfileEconomy(sessionUser.id)
        .then((data) => { if (!cancelled) setEconomyProfile(data); })
        .catch(() => { /* фон/рамка/витрины останутся обычными */ });
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const linkShikimori = async () => {
    setBusy(true);
    setError('');
    try {
      window.location.assign(await startShikimori('/profile'));
    } catch (e) {
      setError(friendlyError(e, 'shikimori'));
      setBusy(false);
    }
  };

  const unlink = async () => {
    setBusy(true);
    setError('');
    try {
      await unlinkShikimori();
      setUser((prev) => (prev ? { ...prev, shikimori: null } : prev));
      setProfile((prev) => (prev ? {
        ...prev,
        shikimori: null,
        sync: { state: 'not_linked', lastSyncAt: prev.sync.lastSyncAt, lastError: null },
      } : prev));
    } catch (e) {
      setError(friendlyError(e, 'shikimori'));
    } finally {
      setBusy(false);
    }
  };

  const onProfileSaved = (displayName: string | null, statusLine: string | null) => {
    setProfile((prev) => (prev ? { ...prev, displayName, statusLine } : prev));
    setUser((prev) => {
      if (!prev) return prev;
      const next = { ...prev, displayName, statusLine };
      updateSessionUser(next);
      return next;
    });
  };

  const onFriendAction = async (card: MemberCard, action: FriendAction) => {
    await performFriendAction(action, card.id);
    setProfile((prev) => {
      if (!prev) return prev;
      const without = (cards: MemberCard[]) => cards.filter((c) => c.id !== card.id);
      if (action === 'accept') {
        return {
          ...prev,
          incoming: without(prev.incoming),
          friends: [...without(prev.friends), { ...card, friendship: 'friends' as const }],
        };
      }
      if (action === 'decline') return { ...prev, incoming: without(prev.incoming) };
      if (action === 'cancel') return { ...prev, outgoing: without(prev.outgoing) };
      if (action === 'remove') return { ...prev, friends: without(prev.friends) };
      return prev;
    });
  };

  const syncLists = async () => {
    setSyncBusy(true);
    setSyncNotice('');
    setError('');
    try {
      const { sync } = await syncMyLists();
      setProfile((prev) => (prev ? { ...prev, sync } : prev));
      setSyncNotice('Синхронизация завершена.');
      // Списки и статистика после синка — свежие с сервера.
      await loadProfile();
    } catch (e) {
      setError(socialErrorMessage(e));
      void loadProfile();
    } finally {
      setSyncBusy(false);
    }
  };

  const signOut = async () => {
    setBusy(true);
    void logout();
    navigate('/');
  };

  const onShowcasesSaved = (showcases: Showcase[], showcaseSlotsTotal: number) => {
    setProfile((prev) => (prev ? { ...prev, showcases, showcaseSlotsTotal } : prev));
  };

  if (loading && !user) {
    return (
      <main className="container page">
        <h1 className="page-title">Профиль</h1>
        <div className="empty-state tall" role="status"><strong>Загружаем профиль…</strong></div>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="container page">
        <h1 className="page-title">Профиль</h1>
        <div className="empty-state tall" role="status">
          <strong>Вы не вошли в AnHub.</strong>
          <span>Войдите через Discord, чтобы увидеть профиль, привязку Shikimori и приглашения.</span>
          <a className="btn btn-primary" href="/login?returnTo=%2Fprofile">Войти через Discord</a>
          <span className="muted small">Нет аккаунта? <a href="/register">Регистрация по приглашению</a></span>
        </div>
        {error ? <p className="alert" role="alert">{error}</p> : null}
      </main>
    );
  }

  const shikimoriCard = (
<section className="card" aria-labelledby="shikimori-title">
  <h2 id="shikimori-title" className="card-title">Shikimori</h2>
  {(profile?.shikimori ?? user.shikimori) ? (
    <>
      <p className="muted">
        Привязан аккаунт{' '}
        <strong>{(profile?.shikimori ?? user.shikimori)?.username}</strong>.
      </p>
      <button type="button" className="btn btn-ghost btn-danger" data-testid="shikimori-unlink"
        disabled={busy} onClick={unlink}>
        Отвязать Shikimori
      </button>
    </>
  ) : (
    <>
      <p className="muted">
        Привяжите Shikimori, чтобы AnHub знал ваш аккаунт и мог
        синхронизировать списки.
      </p>
      <button type="button" className="btn btn-primary" data-testid="shikimori-link"
        disabled={busy} onClick={linkShikimori}>
        {busy ? 'Переходим в Shikimori…' : 'Привязать Shikimori'}
      </button>
    </>
  )}
  {profile ? (
    <div className="sync-block">
      <h3 className="social-list-title">Синхронизация списков</h3>
      <p className="muted small" role="status">
        Состояние: {syncStateLabel(profile.sync.state)}.
        {profile.sync.lastSyncAt
          ? ` Последняя синхронизация: ${formatSocialDate(profile.sync.lastSyncAt)}.`
          : ' Синхронизаций ещё не было.'}
      </p>
      {profile.sync.lastError ? (
        <p className="alert" role="alert">
          Последняя ошибка: {profile.sync.lastError}
        </p>
      ) : null}
      {profile.sync.state === 'not_linked' ? (
        <p className="muted small">
          Привяжите Shikimori выше, чтобы импортировать свои списки в AnHub.
        </p>
      ) : profile.sync.state === 'needs_relink' ? (
        <>
          <p className="muted small">
            Доступ к Shikimori истёк или был отозван, поэтому синхронизация
            не работает. Перепривяжите аккаунт — списки в AnHub при этом
            не пропадут.
          </p>
          <button type="button" className="btn btn-primary"
            data-testid="shikimori-relink" disabled={busy}
            onClick={linkShikimori}>
            {busy ? 'Переходим в Shikimori…' : 'Перепривязать Shikimori'}
          </button>
        </>
      ) : (
        <button type="button" className="btn btn-primary"
          data-testid="shikimori-sync" disabled={syncBusy}
          onClick={() => void syncLists()}>
          {syncBusy ? 'Синхронизируем…' : 'Синхронизировать'}
        </button>
      )}
      {syncNotice ? (
        <p className="muted small" role="status">{syncNotice}</p>
      ) : null}
    </div>
  ) : null}
</section>

  );

  const showcaseTypes = new Set(profile?.showcases.map((s) => s.type) ?? []);
  const featuredAchievement = profile?.achievements.length
    ? [...profile.achievements].sort((a, b) => (
      (b.awardedAt ?? '').localeCompare(a.awardedAt ?? '')
    ))[0]
    : null;

  return (
    <main className="container page">
      {profileLoading && !profile ? (
        <ProfileSkeleton />
      ) : (
        <ProfileHero
          person={{
            displayName: profile?.displayName ?? user.displayName ?? null,
            username: user.username,
            avatarUrl: user.avatarUrl,
            role: user.role,
            statusLine: profile?.statusLine ?? user.statusLine ?? null,
            createdAt: profile?.user?.createdAt ?? user.createdAt ?? null,
          }}
          level={profile?.level ?? null}
          achievementsCount={profile?.achievements.length ?? 0}
          featuredAchievement={featuredAchievement}
          background={economyProfile?.background ?? null}
          frame={economyProfile?.frame ?? null}
        >
          {profile ? (
            <button
              type="button"
              className="btn btn-primary"
              aria-expanded={editingShowcases}
              aria-controls="showcase-editor"
              data-testid="showcase-edit-toggle"
              onClick={() => (editingShowcases
                ? setEditingShowcases(false)
                : openShowcaseEditor())}
            >
              {editingShowcases ? 'Скрыть настройку витрин' : 'Настроить витрины'}
            </button>
          ) : null}
          {adminHomePath(user.role) ? (
            <a className="btn btn-ghost" href={adminHomePath(user.role) ?? '/admin/overview'}>
              Админка
            </a>
          ) : null}
        </ProfileHero>
      )}
      {economyMe ? (
        <section className="economy-profile-strip" aria-label="Очки и экономика"
          data-testid="profile-economy">
          <span className="economy-profile-balance">
            <PointsIcon size={22} />
            <span className="points-value">{formatPoints(economyMe.balance)}</span>
            <span className="muted small">
              очков · заработано {formatPoints(economyMe.earnedTotal)}
              {' · '}потрачено {formatPoints(economyMe.spentTotal)}
              {' · '}предметов {economyMe.inventoryCount}
              {' · '}карточек {economyMe.cardsCount}
            </span>
          </span>
          <span className="economy-profile-links">
            <a className="btn btn-ghost btn-small" href="/shop">Магазин</a>
            <a className="btn btn-ghost btn-small" href="/inventory">Инвентарь</a>
            <a className="btn btn-ghost btn-small" href="/market">Площадка</a>
          </span>
        </section>
      ) : null}
      <InstallPrompt force />
      {error ? <p className="alert" role="alert">{error}</p> : null}
      {profile ? (
        <>
          <ContinueCard items={continueItems} onReset={resetContinue}
            placement="above-showcases" />
          <ShowcaseGrid
            showcases={profile.showcases}
            slotsTotal={profile.showcaseSlotsTotal}
            owner
            onEdit={openShowcaseEditor}
            data={{
              achievements: profile.achievements,
              achievementsTotal: profile.achievementDefinitions.length || null,
              levelDecade: levelDecade(profile.level.level),
              stats: profile.stats,
              activity: profile.activity,
              friends: profile.friends,
              titles: showcaseTitles,
              listEntries: profile.lists,
              closed: {},
              economyBadges: economyProfile?.badges ?? [],
              economyItems: economyProfile?.items ?? [],
            }}
          />
          {/* Редактор живёт в режиме редактирования: свёрнут по умолчанию,
              черновики не теряются при сворачивании. */}
          <div hidden={!editingShowcases}>
            <ShowcaseEditor
              showcases={profile.showcases}
              slotsTotal={profile.showcaseSlotsTotal}
              level={profile.level}
              lists={profile.lists}
              titles={showcaseTitles}
              onSaved={onShowcasesSaved}
            />
          </div>
          <ProfileTabs
            idPrefix="profile"
            tabs={[
              { id: 'overview', label: 'Обзор' },
              { id: 'friends', label: 'Друзья' },
              { id: 'settings', label: 'Настройки' },
            ]}
            activeId={tab}
            onChange={setTab}
          >
            {tab === 'overview' ? (
              <div className="profile-grid">
                <ContinueCard items={continueItems} onReset={resetContinue}
                  placement="overview-empty" />
                <MyListsCard profile={profile} titles={showcaseTitles} />
                {/* Обзор не дублирует витрины: раздел здесь, только если
                    его нет среди витрин выше. */}
                {!showcaseTypes.has('activity') ? (
                  <MyActivityCard profile={profile} titles={showcaseTitles} />
                ) : null}
                {!showcaseTypes.has('achievements')
                  && !showcaseTypes.has('badge_collection') ? (
                    <AchievementDefinitionsCard
                      definitions={profile.achievementDefinitions}
                      decade={levelDecade(profile.level.level)}
                    />
                  ) : (
                    <AchievementDefinitionsCard
                      definitions={profile.achievementDefinitions
                        .filter((item) => !item.earned)}
                      decade={levelDecade(profile.level.level)}
                      heading="Достижения · ещё не получены"
                      note="Полученные достижения уже на витрине выше, здесь только прогресс к остальным."
                    />
                  )}
                {!showcaseTypes.has('stats') ? (
                  <section className="card card-wide" aria-labelledby="profile-stats-title">
                    <h2 id="profile-stats-title" className="card-title">Статистика</h2>
                    {profile.stats
                      ? <StatsView stats={profile.stats} />
                      : <p className="muted">Статистики пока нет.</p>}
                  </section>
                ) : null}
              </div>
            ) : tab === 'friends' ? (
              <FriendsCard profile={profile} onAction={onFriendAction} />
            ) : (
              <div className="profile-grid">
                <ProfileEditCard profile={profile} onSaved={onProfileSaved} />
                <PrivacyCard
                  profile={profile}
                  onSaved={(privacy) => setProfile((prev) => (prev ? { ...prev, privacy } : prev))}
                />
                {shikimoriCard}
                <TelegramCard />
                <SettingsCard />
                <AppSettings />
                <section className="card" aria-labelledby="profile-account-title">
                  <h2 id="profile-account-title" className="card-title">Аккаунт</h2>
                  <p className="muted small">
                    Вы вошли как @{user.username}. Выход завершит сессию
                    на этом устройстве.
                  </p>
                  <button type="button" className="btn btn-ghost social-save"
                    disabled={busy} onClick={signOut}>
                    Выйти
                  </button>
                </section>
                {canManageInvites(user.role)
                  ? <InvitesPanel userRole={normalizeRole(user.role)} />
                  : null}
              </div>
            )}
          </ProfileTabs>
        </>
      ) : profileLoading ? null : (
        <div className="profile-grid">
          <section className="card" aria-labelledby="profile-social-title">
            <h2 id="profile-social-title" className="card-title">Профиль участника</h2>
            <p className="alert" role="alert">
              {profileError || 'Не удалось загрузить профиль участника.'}
            </p>
            <button type="button" className="btn btn-ghost social-save"
              onClick={() => void loadProfile()}>
              Повторить
            </button>
          </section>
          {shikimoriCard}
          <TelegramCard />
          <SettingsCard />
          <AppSettings />
          <ContinueCard items={continueItems} onReset={resetContinue}
            placement="always" />
          {canManageInvites(user.role)
            ? <InvitesPanel userRole={normalizeRole(user.role)} />
            : null}
        </div>
      )}
    </main>
  );
}
