// Steam-профиль AnHub: шапка с уровнем и XP, витрины по слотам,
// вкладки разделов и настройка витрин владельцем. Чистый минимализм
// AnHub на существующих токенах: обе темы, mobile, WCAG AA, оверлеи
// только через обёртки src/ui/overlays/.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { ApiError } from '../app/api';
import { fetchCatalog, titleName, type CanonicalTitle } from '../app/catalog';
import { animePath, memberPath } from '../app/router';
import {
  SHOWCASE_LABELS, SHOWCASE_TYPES, displayNameOf,
  episodesLabel, favoriteTitleIds, favoriteTitlesConfig, formatMemberSince, formatMeanScore,
  formatSocialDate, formatTenure, levelDecade, listStatusLabel,
  nextShowcaseSlotLevel, saveShowcases, showcaseLabel,
  socialErrorMessage,
  type Achievement, type AchievementDefinition, type ActivityItem,
  type CatalogTitleRef,
  type ListEntry, type MemberCard, type ProfileLevel, type ProfileStats,
  type Showcase, type ShowcaseDraft, type ShowcaseType, type Visibility,
} from '../app/social';
import {
  framePaint, itemImageUrl, type ProfileEconomyItem,
} from '../app/economy';
import { ItemPreview, RarityTag } from './Economy';
import { AppSelect } from './overlays/Select';
import {
  ActivityList, ClosedSection, MemberAvatar, RoleBadge,
} from './Social';
import { AnimePosterCard, Poster } from './TitleCard';

// --- шапка профиля ---

export interface SteamPerson {
  displayName: string | null;
  username: string;
  avatarUrl: string | null;
  role: unknown;
  statusLine: string | null;
  createdAt: string | null;
}

export function LevelBadge({ level, size = 72 }: { level: number; size?: number }) {
  const decade = levelDecade(level);
  return (
    <span
      className={`steam-level-badge steam-level-decade-${decade}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={`Уровень ${level}`}
    >
      {/* Засечки по десяткам: форма значка меняется с десятком уровня. */}
      {Array.from({ length: decade }, (_, index) => (
        <span
          key={index}
          className="steam-level-tick"
          aria-hidden="true"
          style={{ transform: `rotate(${(360 / Math.max(decade, 1)) * index}deg) translateY(-${size / 2 - 1}px)` }}
        />
      ))}
      <span aria-hidden="true">{level}</span>
    </span>
  );
}

/**
 * Скелетон профиля на время загрузки: та же геометрия, что hero+витрины,
 * без ложного «уровня 1» и скачков вёрстки (CLS).
 */
export function ProfileSkeleton({ label = 'Загружаем профиль…' }: { label?: string }) {
  return (
    <div className="steam-skeleton" role="status" aria-label={label}
      data-testid="profile-skeleton">
      <div className="steam-skeleton-hero" aria-hidden="true">
        <span className="steam-skeleton-avatar" />
        <span className="steam-skeleton-lines">
          <span className="steam-skeleton-line steam-skeleton-line-name" />
          <span className="steam-skeleton-line" />
          <span className="steam-skeleton-line steam-skeleton-line-short" />
        </span>
        <span className="steam-skeleton-level" />
      </div>
      <div className="steam-skeleton-showcases" aria-hidden="true">
        <span className="steam-skeleton-card steam-skeleton-card-wide" />
        <span className="steam-skeleton-card" />
        <span className="steam-skeleton-card" />
      </div>
      <span className="steam-skeleton-status muted small">{label}</span>
    </div>
  );
}

/**
 * Шапка как в Steam: градиент на токенах --hero-* (светлый вариант в light,
 * глубокий индиго в dark), аватар Discord в круглой рамке цвета десятка
 * уровня, имя, статус, роль, стаж и компактный уровень с прогрессом XP
 * без вложенной карточки. level=null — уровень ещё не известен (ошибка
 * загрузки): честная подпись вместо выдуманного уровня 1.
 */
export function ProfileHero({
  person, level, achievementsCount, featuredAchievement, children,
  background = null, frame = null,
}: {
  person: SteamPerson;
  level: ProfileLevel | null;
  achievementsCount: number;
  /** Избранное/последнее достижение под уровнем, как featured badge в Steam. */
  featuredAchievement?: Achievement | null;
  children?: ComponentChildren;
  /** Экипированный фон профиля из экономики (data.imageUrl). */
  background?: ProfileEconomyItem | null;
  /** Экипированная рамка аватара из экономики (data.style). */
  frame?: ProfileEconomyItem | null;
}) {
  const name = displayNameOf(person);
  const since = formatMemberSince(person.createdAt);
  const tenure = formatTenure(person.createdAt);
  const progress = level ? Math.round(level.progressPercent) : 0;
  const decade = level ? levelDecade(level.level) : 0;
  const backgroundUrl = background ? itemImageUrl(background.data) : null;
  const frameStylePaint = frame ? framePaint(frame.data) : null;
  const avatar = person.avatarUrl ? (
    <img className="steam-avatar" src={person.avatarUrl} alt=""
      width={112} height={112} referrerPolicy="no-referrer" />
  ) : (
    <span className="steam-avatar steam-avatar-fallback" aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
  return (
    <section
      className={`steam-hero steam-level-decade-${decade}${backgroundUrl ? ' steam-hero-has-bg' : ''}`}
      aria-labelledby="steam-profile-title"
      data-testid={backgroundUrl ? 'profile-background' : undefined}
      style={backgroundUrl ? {
        backgroundImage: `linear-gradient(120deg, rgba(16,10,38,.72), rgba(16,10,38,.38) 55%, rgba(16,10,38,.55)), url("${backgroundUrl.replace(/"/g, '%22')}")`,
      } : undefined}
    >
      <div className="steam-hero-main">
        {frame ? (
          <span
            className="steam-avatar-frame" data-testid="profile-frame"
            title={frame.name}
            style={frameStylePaint ? { background: frameStylePaint } : undefined}
          >
            {avatar}
          </span>
        ) : avatar}
        <div className="steam-hero-text">
          <h1 id="steam-profile-title" className="steam-hero-name" title={name}>{name}</h1>
          <p className="steam-hero-meta">
            <span>@{person.username}</span>
            <RoleBadge role={person.role} />
          </p>
          {person.statusLine ? (
            <p className="steam-hero-status" title={person.statusLine}>{person.statusLine}</p>
          ) : null}
          {since ? (
            <p className="steam-hero-since">
              В AnHub с {since}{tenure ? ` · стаж ${tenure}` : ''}
            </p>
          ) : null}
          {children ? <div className="steam-hero-actions">{children}</div> : null}
        </div>
      </div>
      {level ? (
        <div className="steam-level-panel">
          <div className="steam-level-head">
            <LevelBadge level={level.level} />
            <div className="steam-level-text">
              <span className="steam-level-title">Уровень {level.level}</span>
              <span className="steam-level-xp">
                {level.xpForNextLevel !== null && level.xpForNextLevel > 0
                  ? `${level.xpIntoLevel}/${level.xpForNextLevel} XP`
                  : `${level.xp} XP`}
              </span>
              <span className="steam-level-total">
                {level.xpToNextLevel !== null
                  ? `до уровня ${level.level + 1} · всего ${level.xp} XP · `
                  : ''}
                достижений: {achievementsCount}
              </span>
            </div>
          </div>
          <div
            className="steam-xp-progress"
            role="progressbar"
            aria-label={`Прогресс до уровня ${level.level + 1}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            aria-valuetext={level.xpForNextLevel !== null && level.xpForNextLevel > 0
              ? `${level.xpIntoLevel} из ${level.xpForNextLevel} XP, ${progress}%`
              : `${level.xp} XP, ${progress}%`}
          >
            <span className="steam-xp-progress-bar"
              style={{ transform: `scaleX(${progress / 100})` }} />
          </div>
          {featuredAchievement ? (
            <p className="steam-featured-achievement">
              <AchievementMedal achievement={featuredAchievement} earned
                decade={decade} />
              <span className="steam-featured-text">
                <span className="steam-featured-title">
                  {featuredAchievement.title}
                </span>
                <span className="steam-featured-meta">
                  {featuredAchievement.xp > 0
                    ? `+${featuredAchievement.xp} XP`
                    : 'Достижение профиля'}
                  {featuredAchievement.awardedAt
                    ? ` · ${formatSocialDate(featuredAchievement.awardedAt)}`
                    : ''}
                </span>
              </span>
            </p>
          ) : null}
        </div>
      ) : (
        <p className="steam-level-unknown" role="status">
          Уровень и витрины не загрузились.
        </p>
      )}
    </section>
  );
}

// --- вкладки разделов под витринами ---

export interface ProfileTabDef { id: string; label: string }

/** Вкладки с клавиатурой: стрелки, Home и End, как положено tablist. */
export function ProfileTabs({ tabs, activeId, onChange, idPrefix, children }: {
  tabs: readonly ProfileTabDef[];
  activeId: string;
  onChange: (id: string) => void;
  idPrefix: string;
  children: ComponentChildren;
}) {
  const onKeyDown = (event: KeyboardEvent) => {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const current = tabs.findIndex((tab) => tab.id === activeId);
    if (current < 0) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? tabs.length - 1
        : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    onChange(tabs[next].id);
    requestAnimationFrame(() => {
      document.getElementById(`${idPrefix}-tab-${tabs[next].id}`)?.focus();
    });
  };
  return (
    <div className="steam-tabs-block">
      <div className="steam-tabs" role="tablist" aria-label="Разделы профиля"
        onKeyDown={onKeyDown}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${tab.id}`}
            aria-selected={tab.id === activeId}
            aria-controls={`${idPrefix}-panel-${tab.id}`}
            tabIndex={tab.id === activeId ? 0 : -1}
            className={`steam-tab${tab.id === activeId ? ' active' : ''}`}
            data-testid={`${idPrefix}-tab-${tab.id}`}
            onClick={() => onChange(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${idPrefix}-panel-${activeId}`}
        aria-labelledby={`${idPrefix}-tab-${activeId}`}
        className="steam-tab-panel"
      >
        {children}
      </div>
    </div>
  );
}

// --- данные витрин: содержимое производно от данных профиля ---
// source слота — только происхождение (level/purchase), данных в нём нет.
// Приватность: favorite_titles → lists, stats и friends → stats,
// activity → activity; achievements/badge_collection/screenshots/items
// видны всем участникам. Закрытую витрину backend не отдаёт вовсе,
// closed здесь — страховка на случай рассинхрона.

export interface ShowcaseData {
  /** Полученные достижения из badges профиля. */
  achievements: Achievement[];
  /** Всего определений достижений, если известно (свой профиль); иначе null. */
  achievementsTotal?: number | null;
  /** Десяток уровня владельца: цвет полученных медалей и рамки аватара. */
  levelDecade?: number;
  stats: ProfileStats | null;
  activity: ActivityItem[];
  friends: MemberCard[];
  titles: Map<number, CatalogTitleRef>;
  /** Записи списков владельца/участника: оценка и статус любимых, если видны. */
  listEntries?: readonly ListEntry[];
  /** Закрытые приватностью разделы чужого профиля: витрина покажет заглушку. */
  closed: Partial<Record<'lists' | 'activity' | 'stats', Visibility>>;
  /** Значки экономики (крафт наборов, магазин): витрина коллекции значков. */
  economyBadges?: ProfileEconomyItem[];
  /** Предметы экономики: витрина предметов. */
  economyItems?: ProfileEconomyItem[];
}

interface ShowcaseTitleRef { id: number; name: string; posterUrl: string | null }

function favoriteTitles(showcase: Showcase, titles: Map<number, CatalogTitleRef>): ShowcaseTitleRef[] {
  return favoriteTitleIds(showcase).map((id) => ({
    id,
    name: titles.get(id)?.name ?? `Аниме #${id}`,
    posterUrl: titles.get(id)?.posterUrl ?? null,
  }));
}

/** Пуста ли витрина: гостю пустые заделы не показываем вовсе. */
function isShowcaseEmpty(showcase: Showcase, data: ShowcaseData): boolean {
  switch (showcase.type) {
    case 'favorite_titles':
      return !data.closed.lists && favoriteTitles(showcase, data.titles).length === 0;
    case 'achievements':
      return data.achievements.length === 0;
    case 'badge_collection':
      return data.achievements.length === 0
        && (data.economyBadges?.length ?? 0) === 0;
    case 'stats':
      return !data.closed.stats && data.stats === null;
    case 'activity':
      return !data.closed.activity && data.activity.length === 0;
    case 'friends':
      return !data.closed.stats && data.friends.length === 0;
    case 'items':
      return (data.economyItems?.length ?? 0) === 0;
    case 'screenshots':
      // Скриншотов в экономике нет: честный пустой задел владельцу.
      return true;
    default:
      return true;
  }
}

const FUTURE_EMPTY_TEXT: Partial<Record<ShowcaseType, string>> = {
  screenshots: 'Скриншоты появятся позже: сюда можно будет выставить кадры из коллекции.',
};

const OWNER_EMPTY_TEXT: Partial<Record<ShowcaseType, string>> = {
  favorite_titles: 'Тайтлы ещё не выбраны. Выберите до шести в настройке витрин ниже.',
  achievements: 'Достижений пока нет. Они появятся за активность в AnHub.',
  stats: 'Статистики пока нет. Добавьте тайтлы в списки.',
  activity: 'Активности пока нет.',
  friends: 'Друзей пока нет. Добавить можно на странице участников.',
  badge_collection: 'Значков пока нет. Соберите набор карточек одного тайтла и скрафтите значок в инвентаре.',
  items: 'Предметов пока нет. Фоны, рамки и значки покупаются в магазине очков.',
};

/**
 * Категория достижения по коду/названию/описанию: backend категорию не
 * отдаёт, поэтому глиф выбирается по смыслу текста (RU+EN ключевые слова),
 * а не выдумывается как данные. Неизвестное — классическая медаль.
 */
type AchievementGlyph =
  | 'start' | 'watch' | 'collect' | 'score' | 'social'
  | 'level' | 'streak' | 'sync' | 'invite' | 'medal';

function achievementGlyph(achievement: Achievement): AchievementGlyph {
  const text = `${achievement.code} ${achievement.title} ${achievement.description ?? ''}`
    .toLowerCase();
  if (/invite|приглаш/.test(text)) return 'invite';
  if (/friend|social|друг|друж|дружелюб|участник/.test(text)) return 'social';
  if (/sync|shikimori|синхрон|шикимори/.test(text)) return 'sync';
  if (/score|rate|rating|оцен|рейтинг|звезд/.test(text)) return 'score';
  if (/streak|марафон|сери[яю] дней|дней подряд|недел/.test(text)
    && !/серий|эпизод/.test(text)) return 'streak';
  if (/episode|watch|marathon|серий|эпизод|просмотр|смотр|марафон/.test(text)) return 'watch';
  if (/collect|list|title|коллекц|списк|тайтл|библиотек/.test(text)) return 'collect';
  if (/level|xp|уров|опыт/.test(text)) return 'level';
  if (/first|start|welcome|перв|начал|вход|добро пожаловать/.test(text)) return 'start';
  return 'medal';
}

const GLYPH_PATHS: Record<AchievementGlyph, string[]> = {
  start: ['M5 21V4', 'M5 4h12l-2.5 4L17 12H5'],
  watch: ['M8 5.5v13l11-6.5z'],
  collect: ['M6 3.5h12V21l-6-4-6 4z'],
  score: ['m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z'],
  social: ['M16 19c0-2.2-1.8-4-4-4s-4 1.8-4 4', 'M12 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z'],
  level: ['M13 2.5 4.5 13.5H11l-1 8 8.5-11H12z'],
  streak: ['M12 21c-4 0-6.5-2.6-6.5-6 0-2.4 1.3-4.2 2.6-5.8.4 1 1.1 1.8 2 2.3C9.8 8.6 11 5.6 14 3c-.3 3.4.8 5 2 6.7 1 1.5 2.5 3 2.5 5.3 0 3.4-2.5 6-6.5 6Z'],
  sync: ['M20 12a8 8 0 1 1-2.3-5.6', 'M20 3.5V8h-4.5'],
  invite: ['M3.5 6.5h17v11h-17z', 'm3.5 7 8.5 6 8.5-6'],
  medal: ['M12 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z', 'm8.5 13.5-2 7 5.5-3 5.5 3-2-7'],
};

export function AchievementMedal({ achievement, earned, decade = 0 }: {
  achievement: Achievement;
  earned: boolean;
  decade?: number;
}) {
  const glyph = achievementGlyph(achievement);
  return (
    <span
      className={`steam-achievement-medal steam-level-decade-${decade} ${earned ? 'is-earned' : 'is-locked'}`}
      aria-hidden="true"
      data-glyph={glyph}
    >
      <svg viewBox="0 0 24 24" width="22" height="22" fill={earned ? 'currentColor' : 'none'}
        fillOpacity={earned ? 0.18 : 0}
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
        strokeLinejoin="round">
        {GLYPH_PATHS[glyph].map((d) => <path key={d} d={d} />)}
      </svg>
    </span>
  );
}

function AchievementBadges({ achievements, total, decade }: {
  achievements: Achievement[];
  total?: number | null;
  decade?: number;
}) {
  const shown = achievements.slice(0, 8);
  return (
    <>
      <ul className="steam-achievement-list">
        {shown.map((achievement) => (
          <li key={achievement.code} className="steam-achievement is-earned">
            <AchievementMedal achievement={achievement} earned decade={decade} />
            <span className="steam-achievement-text">
              <span className="steam-achievement-title">{achievement.title}</span>
              {achievement.description ? (
                <span className="muted small">{achievement.description}</span>
              ) : null}
              <span className="muted small steam-numeric">
                {achievement.xp > 0 ? `+${achievement.xp} XP` : ''}
                {achievement.xp > 0 && achievement.awardedAt ? ' · ' : ''}
                {achievement.awardedAt ? formatSocialDate(achievement.awardedAt) : ''}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <p className="muted small steam-achievement-count steam-numeric">
        {total
          ? `Получено ${achievements.length} из ${total}`
          : `Получено достижений: ${achievements.length}`}
        {achievements.length > shown.length
          ? ` · показаны первые ${shown.length}`
          : ''}
      </p>
    </>
  );
}

/**
 * Коллекция значков — не вторая копия достижений: компактная сетка
 * медальонов без описаний, с пунктирной рамкой витрины-коллекции.
 */
function BadgeCollection({ achievements, total, decade }: {
  achievements: Achievement[];
  total?: number | null;
  decade?: number;
}) {
  const shown = achievements.slice(0, 6);
  return (
    <>
      <ul className="steam-badge-collection">
        {shown.map((achievement) => (
          <li key={achievement.code} className="steam-badge-item"
            title={achievement.description ?? achievement.title}>
            <AchievementMedal achievement={achievement} earned decade={decade} />
            <span className="steam-badge-item-title">{achievement.title}</span>
          </li>
        ))}
      </ul>
      <p className="muted small steam-achievement-count steam-numeric">
        {total
          ? `Значков ${achievements.length} из ${total}`
          : `Значков: ${achievements.length}`}
        {achievements.length > shown.length
          ? ` · показаны первые ${shown.length}`
          : ''}
      </p>
    </>
  );
}

function ShowcaseBody({ showcase, data, owner, onEdit }: {
  showcase: Showcase;
  data: ShowcaseData;
  owner: boolean;
  onEdit?: () => void;
}) {
  const empty = isShowcaseEmpty(showcase, data);
  if (empty) {
    // Три разных паттерна: будущий задел, пусто у владельца (с CTA),
    // обычная пустота. Закрытая приватность — ClosedSection ниже.
    const future = FUTURE_EMPTY_TEXT[showcase.type];
    if (future) {
      return (
        <div className="steam-empty steam-empty-future">
          <span className="steam-empty-label">Скоро</span>
          <p className="muted steam-showcase-empty">{future}</p>
        </div>
      );
    }
    const text = (owner ? OWNER_EMPTY_TEXT[showcase.type] : null) ?? 'Пока пусто.';
    return (
      <div className="steam-empty">
        <p className="muted steam-showcase-empty">{text}</p>
        {owner && showcase.type === 'friends' ? (
          <a className="btn btn-ghost btn-small" href="/members">Найти участников</a>
        ) : owner && showcase.type === 'items' ? (
          <a className="btn btn-ghost btn-small" href="/shop">В магазин очков</a>
        ) : owner && showcase.type === 'badge_collection' ? (
          <a className="btn btn-ghost btn-small" href="/inventory">К карточкам в инвентаре</a>
        ) : owner && onEdit ? (
          <button type="button" className="btn btn-ghost btn-small" onClick={onEdit}>
            Настроить витрины
          </button>
        ) : null}
      </div>
    );
  }
  switch (showcase.type) {
    case 'favorite_titles': {
      if (data.closed.lists) return <ClosedSection visibility={data.closed.lists} />;
      const entries = new Map(
        (data.listEntries ?? []).map((entry) => [entry.shikimoriId, entry]),
      );
      return (
        <ul className="steam-favorite-grid">
          {favoriteTitles(showcase, data.titles).map((ref) => {
            const entry = entries.get(ref.id);
            const meta = entry
              ? [
                entry.score !== null ? `оценка ${entry.score}/10` : null,
                listStatusLabel(entry.status),
              ].filter(Boolean).join(' · ')
              : null;
            return (
              <li key={ref.id}>
                <span className="steam-favorite">
                  <AnimePosterCard
                    href={animePath(ref.id)}
                    name={ref.name}
                    posterUrl={ref.posterUrl}
                    episodes={entry && entry.episodes > 0 ? episodesLabel(entry.episodes) : null}
                  />
                  {meta ? (
                    <span className="muted small steam-favorite-meta steam-numeric">{meta}</span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      );
    }
    case 'achievements':
      return (
        <AchievementBadges
          achievements={data.achievements}
          total={data.achievementsTotal}
          decade={data.levelDecade}
        />
      );
    case 'badge_collection': {
      const economyBadges = data.economyBadges ?? [];
      if (economyBadges.length > 0) {
        return (
          <>
            <ul className="steam-badge-collection">
              {economyBadges.slice(0, 12).map((badge, index) => (
                <li key={`${badge.name}-${index}`} className="steam-badge-item"
                  title={badge.name}>
                  <ItemPreview kind="badge" name={badge.name}
                    rarity={badge.rarity} data={badge.data} />
                  <span className="steam-badge-item-title">{badge.name}</span>
                  <RarityTag rarity={badge.rarity} />
                </li>
              ))}
            </ul>
            <p className="muted small steam-achievement-count steam-numeric">
              Значков: {economyBadges.length}
              {economyBadges.length > 12 ? ' · показаны первые 12' : ''}
            </p>
          </>
        );
      }
      return (
        <BadgeCollection
          achievements={data.achievements}
          total={data.achievementsTotal}
          decade={data.levelDecade}
        />
      );
    }
    case 'items': {
      const economyItems = data.economyItems ?? [];
      return (
        <ul className="steam-item-grid">
          {economyItems.slice(0, 12).map((item, index) => (
            <li key={`${item.name}-${index}`} className="steam-item-cell">
              <ItemPreview kind={item.kind} name={item.name}
                rarity={item.rarity} data={item.data} large />
              <span className="steam-item-name">{item.name}</span>
              <RarityTag rarity={item.rarity} />
            </li>
          ))}
        </ul>
      );
    }
    case 'stats': {
      if (data.closed.stats) return <ClosedSection visibility={data.closed.stats} />;
      const stats = data.stats;
      if (!stats) return <p className="muted steam-showcase-empty">Статистики пока нет.</p>;
      const tiles: [string, string][] = [
        [String(stats.total), 'Тайтлов в списках'],
        [String(stats.episodesWatched), 'Серий просмотрено'],
        [formatMeanScore(stats.meanScore), 'Средняя оценка'],
        [String(stats.friendsCount), 'Друзей'],
      ];
      return (
        <div className="steam-stat-grid">
          {tiles.map(([value, label]) => (
            <div key={label} className="steam-stat">
              <span className="steam-stat-value steam-numeric">{value}</span>
              <span className="muted small">{label}</span>
            </div>
          ))}
        </div>
      );
    }
    case 'activity': {
      if (data.closed.activity) {
        return <ClosedSection visibility={data.closed.activity} />;
      }
      return (
        <ActivityList
          items={data.activity.slice(0, 5)}
          titles={data.titles}
          compact
        />
      );
    }
    case 'friends': {
      if (data.closed.stats) return <ClosedSection visibility={data.closed.stats} />;
      const shown = data.friends.slice(0, 12);
      return (
        <>
          <ul className="steam-friend-row">
            {shown.map((friend) => (
              <li key={friend.id}>
                <a className="steam-friend"
                  href={friend.friendship === 'self' ? '/profile' : memberPath(friend.id)}
                  aria-label={`${displayNameOf(friend)} (@${friend.username})`}>
                  <MemberAvatar person={friend} size={56} />
                  <span className="steam-friend-name">{displayNameOf(friend)}</span>
                </a>
              </li>
            ))}
          </ul>
          {data.friends.length > shown.length ? (
            <p className="muted small steam-achievement-count steam-numeric">
              Показаны {shown.length} из {data.friends.length} друзей
            </p>
          ) : null}
        </>
      );
    }
    default:
      return <p className="muted steam-showcase-empty">Пока пусто.</p>;
  }
}

/**
 * Витрины по слотам в порядке slot_index. Владельцу видны и пустые слоты,
 * гостю пустые заделы скрыты полностью.
 */
/**
 * Правая колонка-индекс, как в Steam (статус/счётчики/друзья справа):
 * компактные счётчики и друзья. Закрытая приватность не протекает:
 * при закрытой статистике счётчики списков и друзья не показываются.
 */
function ProfileRail({ data, owner }: { data: ShowcaseData; owner: boolean }) {
  const statsVisible = !data.closed.stats && data.stats !== null;
  const friendsVisible = !data.closed.stats && data.friends.length > 0;
  const counters: [string, string][] = [
    [data.achievementsTotal
      ? `${data.achievements.length}/${data.achievementsTotal}`
      : String(data.achievements.length), 'Достижений'],
  ];
  if (statsVisible && data.stats) {
    counters.push(
      [String(data.stats.total), 'Тайтлов в списках'],
      [String(data.stats.episodesWatched), 'Серий просмотрено'],
      [formatMeanScore(data.stats.meanScore), 'Средняя оценка'],
      [String(data.stats.friendsCount), 'Друзей'],
    );
  }
  if (counters.length === 0 && !friendsVisible) return null;
  return (
    <aside className="steam-rail" aria-label="Сводка профиля">
      <div className="steam-rail-block">
        <h3 className="steam-rail-title">Сводка</h3>
        <dl className="steam-rail-counters">
          {counters.map(([value, label]) => (
            <div key={label} className="steam-rail-counter">
              <dt className="muted small">{label}</dt>
              <dd className="steam-rail-value steam-numeric">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {friendsVisible ? (
        <div className="steam-rail-block">
          <h3 className="steam-rail-title">
            Друзья{' '}
            <span className="muted small steam-numeric">{data.friends.length}</span>
          </h3>
          <ul className="steam-rail-friends">
            {data.friends.slice(0, 6).map((friend) => (
              <li key={friend.id}>
                <a className="steam-rail-friend"
                  href={friend.friendship === 'self' ? '/profile' : memberPath(friend.id)}>
                  <MemberAvatar person={friend} size={40} />
                  <span className="steam-rail-friend-text">
                    <span className="steam-rail-friend-name">
                      {displayNameOf(friend)}
                    </span>
                    <span className="muted small">@{friend.username}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
          {owner ? (
            <a className="back-link" href="/members">Все участники</a>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}

export function ShowcaseGrid({ showcases, slotsTotal, owner, data, onEdit }: {
  showcases: Showcase[];
  slotsTotal: number;
  owner: boolean;
  data: ShowcaseData;
  /** Открыть режим редактирования витрин (CTA пустых витрин владельца). */
  onEdit?: () => void;
}) {
  const sorted = [...showcases].sort((a, b) => a.slotIndex - b.slotIndex);
  const slotCount = owner
    ? Math.max(slotsTotal, (sorted[sorted.length - 1]?.slotIndex ?? -1) + 1)
    : sorted.length;
  const slots: (Showcase | null)[] = owner
    ? Array.from({ length: slotCount }, (_, index) => (
      sorted.find((showcase) => showcase.slotIndex === index) ?? null
    ))
    : sorted.filter((showcase) => !isShowcaseEmpty(showcase, data));
  return (
    <section className="steam-showcases" aria-labelledby="steam-showcases-title">
      <h2 id="steam-showcases-title" className="steam-section-title">Витрины</h2>
      {/* Композиция оригинала: лента витрин слева (~2/3), индекс справа. */}
      <div className="steam-profile-layout">
        <div className="steam-showcase-stack">
          {slots.length === 0 ? (
            <p className="muted steam-showcase-empty">
              {owner
                ? 'Слотов витрин пока нет: первый откроется на уровне 10.'
                : 'Витрин пока нет.'}
            </p>
          ) : slots.map((showcase, index) => {
            if (!showcase) {
              return (
                <article key={`empty-${index}`} className="steam-showcase steam-showcase-slot-empty">
                  <h3 className="steam-showcase-title">Пустой слот</h3>
                  <div className="steam-empty">
                    <p className="muted steam-showcase-empty">
                      Выберите тип витрины: любимые тайтлы, достижения,
                      статистика и другое. Гости пустой слот не видят.
                    </p>
                    {onEdit ? (
                      <button type="button" className="btn btn-ghost btn-small"
                        onClick={onEdit}>
                        Настроить витрины
                      </button>
                    ) : null}
                  </div>
                </article>
              );
            }
            return (
              <article
                key={showcase.slotIndex}
                className={`steam-showcase steam-showcase-${showcase.type}`}
                aria-label={showcaseLabel(showcase.type)}
              >
                <h3 className="steam-showcase-title">
                  {showcaseLabel(showcase.type)}
                  {(showcase.type === 'achievements'
                    || showcase.type === 'badge_collection')
                    && data.achievementsTotal ? (
                      <span className="muted small steam-numeric">
                        {data.achievements.length} из {data.achievementsTotal}
                      </span>
                    ) : null}
                </h3>
                <ShowcaseBody showcase={showcase} data={data} owner={owner}
                  onEdit={onEdit} />
              </article>
            );
          })}
          {owner && sorted.length === 0 && slots.length > 0 ? (
            <p className="muted small steam-showcases-hint">
              Витрины ещё не настроены: гости видят только шапку профиля.
            </p>
          ) : null}
        </div>
        <ProfileRail data={data} owner={owner} />
      </div>
    </section>
  );
}

// --- настройка витрин владельцем ---

function FavoritePicker({ slotIndex, selectedIds, lists, titles, onChange }: {
  slotIndex: number;
  selectedIds: number[];
  lists: ListEntry[];
  titles: Map<number, CatalogTitleRef>;
  onChange: (ids: number[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<CanonicalTitle[]>([]);
  const [searchState, setSearchState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [known, setKnown] = useState<Map<number, CatalogTitleRef>>(new Map());
  const requestSeq = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!search) {
      setResults([]);
      setSearchState('idle');
      return;
    }
    const seq = ++requestSeq.current;
    setSearchState('loading');
    fetchCatalog({ q: search, limit: 12 })
      .then((page) => {
        if (seq !== requestSeq.current) return;
        setResults(page.items);
        setSearchState('idle');
      })
      .catch(() => {
        if (seq !== requestSeq.current) return;
        setResults([]);
        setSearchState('error');
      });
  }, [search]);

  const refOf = (id: number): CatalogTitleRef => (
    known.get(id) ?? titles.get(id) ?? { name: `Аниме #${id}`, posterUrl: null }
  );
  const add = (id: number, ref?: CatalogTitleRef) => {
    if (selectedIds.includes(id) || selectedIds.length >= 6) return;
    if (ref) setKnown((prev) => new Map(prev).set(id, ref));
    onChange([...selectedIds, id]);
  };
  const move = (index: number, delta: number) => {
    const next = [...selectedIds];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };
  const fromLists = lists.filter((entry) => !selectedIds.includes(entry.shikimoriId));

  return (
    <div className="steam-favorite-picker">
      <p className="muted small steam-numeric">
        Выбрано {selectedIds.length} из 6. Порядок сохраняется в витрине.
        {selectedIds.length >= 6
          ? ' Лимит достигнут: уберите тайтл, чтобы добавить другой.'
          : ''}
      </p>
      {selectedIds.length > 0 ? (
        <ul className="steam-favorite-selected">
          {selectedIds.map((id, index) => {
            const ref = refOf(id);
            return (
              <li key={id} className="steam-favorite-selected-row">
                <span className="continue-poster">
                  <Poster url={ref.posterUrl} name={ref.name} />
                </span>
                <span className="continue-main">
                  <span className="continue-name">{ref.name}</span>
                </span>
                <span className="steam-favorite-selected-actions">
                  <button type="button" className="btn btn-ghost btn-small"
                    disabled={index === 0}
                    aria-label={`Поднять ${ref.name} выше`}
                    onClick={() => move(index, -1)}>↑</button>
                  <button type="button" className="btn btn-ghost btn-small"
                    disabled={index === selectedIds.length - 1}
                    aria-label={`Опустить ${ref.name} ниже`}
                    onClick={() => move(index, 1)}>↓</button>
                  <button type="button" className="btn btn-ghost btn-small btn-danger"
                    aria-label={`Убрать ${ref.name} из любимых`}
                    onClick={() => onChange(selectedIds.filter((item) => item !== id))}>
                    Убрать
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="field">
        <label className="field-label" htmlFor={`showcase-search-${slotIndex}`}>
          Найти тайтл в каталоге
        </label>
        <input
          id={`showcase-search-${slotIndex}`}
          className="input steam-search-input"
          type="search"
          placeholder="Название аниме"
          value={query}
          disabled={selectedIds.length >= 6}
          onInput={(event) => setQuery((event.target as HTMLInputElement).value)}
        />
      </div>
      {searchState === 'loading' ? (
        <p className="muted small" role="status">Ищем в каталоге…</p>
      ) : searchState === 'error' ? (
        <p className="alert" role="alert">Не удалось выполнить поиск. Попробуйте ещё раз.</p>
      ) : search && results.length === 0 ? (
        <p className="muted small" role="status">По запросу «{search}» ничего не нашлось.</p>
      ) : results.length > 0 ? (
        <ul className="steam-favorite-options">
          {results.map((title) => {
            const name = titleName(title.titles);
            const selected = selectedIds.includes(title.shikimoriId);
            return (
              <li key={title.shikimoriId}>
                <button
                  type="button"
                  className="steam-favorite-option"
                  disabled={selected || selectedIds.length >= 6}
                  aria-disabled={selected || selectedIds.length >= 6}
                  title={selected
                    ? 'Уже выбран'
                    : selectedIds.length >= 6
                      ? 'Выбрано 6 из 6: сначала уберите тайтл'
                      : undefined}
                  aria-label={selected ? `${name} уже выбран` : `Добавить ${name} в любимые`}
                  onClick={() => add(title.shikimoriId, {
                    name, posterUrl: title.posterUrl,
                  })}
                >
                  <span className="continue-poster">
                    <Poster url={title.posterUrl} name={name} />
                  </span>
                  <span className="continue-main">
                    <span className="continue-name">{name}</span>
                    <span className="muted small">{selected ? 'Уже выбран' : 'Добавить'}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {fromLists.length > 0 ? (
        <>
          <h4 className="steam-picker-subtitle">Из моих списков</h4>
          <ul className="steam-favorite-options">
            {fromLists.slice(0, 12).map((entry) => {
              const ref = refOf(entry.shikimoriId);
              return (
                <li key={entry.shikimoriId}>
                  <button
                    type="button"
                    className="steam-favorite-option"
                    disabled={selectedIds.length >= 6}
                    aria-disabled={selectedIds.length >= 6}
                    title={selectedIds.length >= 6
                      ? 'Выбрано 6 из 6: сначала уберите тайтл'
                      : undefined}
                    aria-label={`Добавить ${ref.name} в любимые`}
                    onClick={() => add(entry.shikimoriId, ref)}
                  >
                    <span className="continue-poster">
                      <Poster url={ref.posterUrl} name={ref.name} />
                    </span>
                    <span className="continue-main">
                      <span className="continue-name">{ref.name}</span>
                      <span className="muted small">{listStatusLabel(entry.status)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : lists.length === 0 ? (
        <p className="muted small">
          В ваших списках пока пусто: тайтлы можно найти поиском выше.
        </p>
      ) : null}
    </div>
  );
}

const showcaseTypeItems = [
  { value: 'none', label: 'Не показывать' },
  ...SHOWCASE_TYPES.map((type) => ({ value: type, label: SHOWCASE_LABELS[type] })),
];

function draftsOf(showcases: Showcase[], slotCount: number): (ShowcaseDraft | null)[] {
  return Array.from({ length: slotCount }, (_, slotIndex) => {
    const found = showcases.find((showcase) => showcase.slotIndex === slotIndex);
    return found
      ? { slotIndex, type: found.type, config: found.config }
      : null;
  });
}

export function ShowcaseEditor({ showcases, slotsTotal, level, lists, titles, onSaved }: {
  showcases: Showcase[];
  slotsTotal: number;
  level: ProfileLevel;
  lists: ListEntry[];
  titles: Map<number, CatalogTitleRef>;
  onSaved: (showcases: Showcase[], slotsTotal: number) => void;
}) {
  const slotCount = Math.max(
    slotsTotal,
    (showcases[showcases.length - 1]?.slotIndex ?? -1) + 1,
  );
  const [drafts, setDrafts] = useState<(ShowcaseDraft | null)[]>(() => (
    draftsOf(showcases, slotCount)
  ));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const initial = draftsOf(showcases, slotCount);
  const dirty = JSON.stringify(drafts) !== JSON.stringify(initial);
  const nextLevel = nextShowcaseSlotLevel(level.level, slotsTotal);

  const setSlotType = (slotIndex: number, value: string) => {
    setNotice('');
    setDrafts((prev) => prev.map((draft, index) => {
      if (index !== slotIndex) return draft;
      if (value === 'none') return null;
      const type = value as ShowcaseType;
      return {
        slotIndex,
        type,
        // config favorite_titles — массив id, остальных — объект {}.
        config: draft?.type === type
          ? draft.config
          : type === 'favorite_titles' ? [] : {},
      };
    }));
  };

  const setFavoriteIds = (slotIndex: number, ids: number[]) => {
    setNotice('');
    setDrafts((prev) => prev.map((draft, index) => (
      index === slotIndex && draft
        ? { ...draft, config: favoriteTitlesConfig(ids) }
        : draft
    )));
  };

  const save = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await saveShowcases(
        drafts.filter((draft): draft is ShowcaseDraft => draft !== null),
      );
      onSaved(saved.showcases, saved.showcaseSlotsTotal ?? slotsTotal);
      setNotice('Витрины сохранены.');
    } catch (e) {
      setError(e instanceof ApiError && (e.status === 404 || e.status === 501)
        ? 'Настройка витрин ещё не доступна на сервере. Выбор сохранён на экране, попробуйте позже.'
        : socialErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card steam-showcase-editor" id="showcase-editor"
      aria-labelledby="showcase-editor-title">
      <h2 id="showcase-editor-title" className="card-title">Настройка витрин</h2>
      {slotsTotal === 0 ? (
        <p className="muted">
          Слотов витрин пока нет: первый откроется на уровне {nextLevel}
          {' '}(сейчас уровень {level.level}). XP дают достижения — их
          прогресс виден в обзоре профиля. Дальше новый слот открывается
          на каждом десятке уровня: 20, 30 и так далее.
        </p>
      ) : (
        <p className="muted">
          Открыто слотов: {slotsTotal}.{' '}
          {`Следующий слот откроется на уровне ${nextLevel}.`}{' '}
          Пустой слот гости не видят.
        </p>
      )}
      <div className="steam-editor-slots">
        {drafts.map((draft, slotIndex) => {
          // Один тип витрины — один слот: занятые в других слотах типы
          // недоступны в селекте, с подсказкой, где они уже стоят.
          const usedElsewhere = new Map<ShowcaseType, number>();
          drafts.forEach((other, index) => {
            if (other && index !== slotIndex) usedElsewhere.set(other.type, index);
          });
          const items = showcaseTypeItems.map((item) => {
            const usedAt = item.value !== 'none'
              ? usedElsewhere.get(item.value as ShowcaseType)
              : undefined;
            return usedAt !== undefined
              ? {
                ...item,
                label: `${item.label} — уже в слоте ${usedAt + 1}`,
                disabled: true,
              }
              : item;
          });
          return (
            <details
              key={slotIndex}
              className="steam-editor-slot"
              open={slotIndex === 0}
            >
              <summary className="steam-editor-slot-summary">
                <span>Слот {slotIndex + 1}</span>
                <span className="muted small">
                  {draft ? SHOWCASE_LABELS[draft.type] : 'Не показывать'}
                </span>
              </summary>
              <div className="steam-editor-slot-body">
                <AppSelect
                  label={`Тип витрины, слот ${slotIndex + 1}`}
                  items={items}
                  value={draft?.type ?? 'none'}
                  disabled={busy}
                  testId={`showcase-slot-${slotIndex}-select`}
                  onValueChange={(value) => setSlotType(slotIndex, value)}
                />
                {draft?.type === 'favorite_titles' ? (
                  <FavoritePicker
                    slotIndex={slotIndex}
                    selectedIds={favoriteTitleIds({ ...draft, source: null })}
                    lists={lists}
                    titles={titles}
                    onChange={(ids) => setFavoriteIds(slotIndex, ids)}
                  />
                ) : draft && FUTURE_EMPTY_TEXT[draft.type] ? (
                  <p className="muted small steam-editor-hint">
                    {FUTURE_EMPTY_TEXT[draft.type]} Гости пустой задел не увидят.
                  </p>
                ) : draft ? (
                  <p className="muted small steam-editor-hint">
                    Витрина «{SHOWCASE_LABELS[draft.type]}» заполняется из вашего профиля
                    с учётом приватности разделов.
                  </p>
                ) : null}
              </div>
            </details>
          );
        })}
      </div>
      {error ? <p className="alert" role="alert">{error}</p> : null}
      {notice && !error ? <p className="muted small" role="status">{notice}</p> : null}
      {slotCount > 0 ? (
      <div className={`steam-editor-actions${dirty ? ' is-dirty' : ''}`}>
        <button type="button" className="btn btn-primary" disabled={busy || !dirty}
          data-testid="showcase-save" onClick={() => void save()}>
          {busy ? 'Сохраняем…' : 'Сохранить витрины'}
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy || !dirty}
          onClick={() => { setDrafts(initial); setError(''); setNotice(''); }}>
          Сбросить изменения
        </button>
        {dirty ? (
          <span className="muted small" role="status">Есть несохранённые изменения</span>
        ) : null}
      </div>
      ) : null}
    </section>
  );
}

/** Все достижения владельца с прогрессом (achievement_definitions). */
export function AchievementDefinitionsCard({
  definitions, decade = 0, heading, note,
}: {
  definitions: AchievementDefinition[];
  decade?: number;
  heading?: string;
  note?: string;
}) {
  if (definitions.length === 0) return null;
  const earned = definitions.filter((item) => item.earned).length;
  return (
    <section className="card card-wide" aria-labelledby="profile-achievements-title">
      <h2 id="profile-achievements-title" className="card-title">
        {heading ?? `Достижения · ${earned} из ${definitions.length}`}
      </h2>
      {note ? <p className="muted">{note}</p> : null}
      <ul className="steam-achievement-list">
        {definitions.map((item) => {
          const percent = item.earned
            ? 100
            : item.progress !== null && item.target !== null && item.target > 0
              ? Math.min(100, Math.round((item.progress / item.target) * 100))
              : null;
          return (
            <li key={item.code}
              className={`steam-achievement ${item.earned ? 'is-earned' : 'is-locked'}`}>
              <AchievementMedal achievement={item} earned={item.earned}
                decade={decade} />
              <span className="steam-achievement-text">
                <span className="steam-achievement-title">{item.title}</span>
                {item.description ? (
                  <span className="muted small">{item.description}</span>
                ) : null}
                <span className="muted small steam-numeric">
                  {item.xp > 0 ? `+${item.xp} XP` : ''}
                  {item.earned
                    ? `${item.xp > 0 ? ' · ' : ''}получено${item.awardedAt ? ` ${formatSocialDate(item.awardedAt)}` : ''}`
                    : `${item.xp > 0 ? ' · ' : ''}не получено${item.progress !== null && item.target !== null ? ` · ${item.progress} из ${item.target}` : ''}`}
                </span>
                {percent !== null && !item.earned ? (
                  <span
                    className="steam-xp-progress"
                    role="progressbar"
                    aria-label={`Прогресс достижения «${item.title}»`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent}
                    aria-valuetext={item.progress !== null && item.target !== null ? `${item.progress} из ${item.target}, ${percent}%` : `${percent}%`}
                  >
                    <span className="steam-xp-progress-bar"
                      style={{ transform: `scaleX(${percent / 100})` }} />
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
