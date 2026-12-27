// Структура roadmap AnHub (0N2-811, автономные статусы 0N2-832).
// Здесь только план: области, этапы, задачи, решения и маппинг на трекер.
// Статусы вручную сюда не вносятся: страница берёт живые статусы областей
// и задач с маппингом из backend (/api/roadmap, Linear или его зеркало в
// GitHub) и версии production/beta из release-manifest. Статусы ниже —
// честный снимок на дату updatedAt: fallback при недоступности источника
// и база для задач без маппинга на трекер.

export type RoadmapStatus = 'done' | 'beta' | 'active' | 'planned' | 'idea';

export const ROADMAP_STATUS_LABEL: Record<RoadmapStatus, string> = {
  done: 'Готово',
  beta: 'В beta',
  active: 'В работе',
  planned: 'Запланировано',
  idea: 'Идея',
};

/** Вес статуса в прогресс: beta почти готова, active наполовину. */
export const ROADMAP_STATUS_WEIGHT: Record<RoadmapStatus, number> = {
  done: 1,
  beta: 0.9,
  active: 0.5,
  planned: 0,
  idea: 0,
};

export interface RoadmapTask {
  title: string;
  status: RoadmapStatus;
  note?: string;
  /** Задача трекера, если заведена: ссылка и живой статус по id. */
  linear?: string;
  /** Номер зеркала задачи трекера в GitHub: живой статус без ключа Linear. */
  github?: number;
}

export interface RoadmapStage {
  title: string;
  goal: string;
  tasks: RoadmapTask[];
}

export interface RoadmapArea {
  id: string;
  title: string;
  summary: string;
  linear: string;
  /** Номер зеркала области в GitHub. */
  github: number;
  stages: RoadmapStage[];
  decisions: string[];
  openQuestions: string[];
}

export interface RoadmapData {
  updatedAt: string;
  productionVersion: string;
  areas: RoadmapArea[];
}

export const ROADMAP: RoadmapData = {
  updatedAt: '2026-12-27',
  productionVersion: '2.41.1',
  areas: [
    {
      id: 'catalog',
      title: 'Каталог и поиск',
      summary: 'Один тайтл, одна карточка: полнота источников, матчинг, озвучки и быстрый снимок каталога.',
      linear: '0N2-812',
      github: 1108,
      stages: [
        {
          title: 'Каталог и поиск',
          goal: 'Каталог целиком доступен офлайн, поиск понимает опечатки и транслит.',
          tasks: [
            { title: 'Каталог 24 528 карточек, поиск и фильтры по локальному снимку', status: 'done' },
            { title: 'Lite-снимок без релизов: payload легче на 74%', status: 'done' },
            { title: 'Рекомендации и витрина «Скоро выйдет» для анонсов', status: 'done' },
            { title: 'Расписание выхода серий по дням', status: 'done' },
          ],
        },
        {
          title: 'Озвучки и матчинг',
          goal: 'Участник видит студию и тип дорожки, источники и провайдеры скрыты.',
          tasks: [
            { title: 'Модель озвучек: студия, тип дорожки, число серий', status: 'done' },
            { title: 'Реестр озвучек в админке: все студии, поиск и покрытие', status: 'done' },
            { title: 'Полный цикл материализации реестра озвучек', status: 'active', note: 'Проверка 27 декабря: 10 430 из 24 528 тайтлов, темп просел, бюджет 40 000 строк D1 в сутки не менялся.' },
            { title: 'Скрытый каталог 18+: исключение из основного, управление в админке', status: 'done' },
            { title: 'Единая карточка аниме: постер, информация по наведению и первому тапу', status: 'done' },
            { title: 'Остаток очереди матчинга и спорные связки', status: 'planned', note: 'Разбор спорного вручную в админке по мере притока.' },
          ],
        },
      ],
      decisions: [
        'Shikimori ID канонический ключ тайтла, адрес /anime/<id>.',
        'Источники и провайдеры потока участникам не показываются.',
        'Офлайн-каталог без ограничений, видео не кэшируется.',
      ],
      openQuestions: [
        'Бюджет реестра 40 000 строк в сутки против целевого фона 20 000: решение отложено.',
        'Durable Object и R2 по замерам сейчас не нужны, этапы условные.',
      ],
    },
    {
      id: 'player',
      title: 'Плеер и просмотр',
      summary: 'Один плеер на странице тайтла: озвучки, серии, пропуск опенинга, честный прогресс.',
      linear: '0N2-813',
      github: 1109,
      stages: [
        {
          title: 'Просмотр',
          goal: 'Серия продолжается с того же места на любом устройстве.',
          tasks: [
            { title: 'Плеер Video.js: озвучки, серии, качество, скорость, жесты и клавиши', status: 'done' },
            { title: 'Позиции просмотра и продолжение серии', status: 'done' },
            { title: 'Anime4K и картинка в картинке', status: 'done' },
            { title: 'Автопереход к следующей серии настройкой', status: 'done' },
          ],
        },
        {
          title: 'Честный прогресс',
          goal: 'Прогресс ставит плеер, вручную накрутить нельзя.',
          tasks: [
            { title: 'Серия засчитывается на 85% реально просмотренного', status: 'done' },
            { title: 'Ручной ввод серий убран, прогресс только от плеера', status: 'done' },
            { title: 'Пропуск опенинга по таймингам озвучки', status: 'done', note: 'Родные тайминги в приоритете, сегменты пропуска засчитываются в прогресс серии.' },
            { title: 'Мобильный плеер одной строкой, синхронизация серии без перезагрузки', status: 'done' },
          ],
        },
      ],
      decisions: [
        'Один плеер на странице тайтла, выбора источника у участника нет.',
        'Перемотка без просмотра серию не засчитывает.',
      ],
      openQuestions: ['Живой проход автопрогресса на реальной серии после фикса пропуска.'],
    },
    {
      id: 'social',
      title: 'Профиль и социальное',
      summary: 'Профиль как витрина, списки, друзья, лента, отзывы и рекомендации.',
      linear: '0N2-814',
      github: 1110,
      stages: [
        {
          title: 'Профиль и списки',
          goal: 'Участник видит свой вкус, уровень и историю просмотра.',
          tasks: [
            { title: 'Steam-профиль: шапка, витрины, уровень и XP', status: 'done' },
            { title: 'Списки просмотра, оценки и приватность по разделам', status: 'done' },
            { title: 'Привязка и синхронизация Shikimori', status: 'done' },
            { title: 'Персонажи тайтла с защитой от спойлеров', status: 'done' },
          ],
        },
        {
          title: 'Сообщество',
          goal: 'Друзья видят активность друг друга без спама.',
          tasks: [
            { title: 'Участники, дружба и лента событий', status: 'done' },
            { title: 'Отзывы, комментарии и жалобы с модерацией', status: 'done' },
            { title: 'Рекомендации по жанрам и друзьям, скрытые с возвратом', status: 'done' },
            { title: 'Привязка Telegram к профилю и вход через Telegram для своих', status: 'beta', note: 'Приглашение обязательно, авторизация проверена владельцем на beta 27 декабря, production релизом накопления.' },
            { title: 'AJAX-обновления без перезагрузки: лента, профиль, баланс, вкладки', status: 'done', note: 'Волна 1 в production; каталог, рекомендации и админка следующими волнами.' },
          ],
        },
      ],
      decisions: [
        'Вход только по приглашению: Discord основной, Telegram для уже привязанного профиля.',
        'Своё событие в ленте лайкнуть нельзя.',
      ],
      openQuestions: ['Приглашения участникам и первая синхронизация Shikimori у новых людей.'],
    },
    {
      id: 'economy',
      title: 'Экономика',
      summary: 'Очки за активность, магазин оформления, карточки, крафт и торговая площадка.',
      linear: '0N2-815',
      github: 1111,
      stages: [
        {
          title: 'Очки и магазин',
          goal: 'Активность превращается в оформление профиля.',
          tasks: [
            { title: 'XP и очки за просмотр, списки и достижения', status: 'done' },
            { title: 'Магазин очков, инвентарь и витрины профиля', status: 'done' },
            { title: 'Карточки за просмотр: дроп, наборы и редкость', status: 'done' },
          ],
        },
        {
          title: 'Площадка и крафт',
          goal: 'Обмен карточками без дублей и потерянных очков.',
          tasks: [
            { title: 'Торговая площадка с комиссией', status: 'done' },
            { title: 'Крафт списывает весь набор или ничего', status: 'done' },
            { title: 'Покупка: один дебет, один кредит, одна передача', status: 'done' },
          ],
        },
      ],
      decisions: ['Экономика не должна раздуваться от новых достижений: очки только за редкие уровни.'],
      openQuestions: ['Фон сайта за очки: кандидат из идей сообщества, отдельный grill.'],
    },
    {
      id: 'admin',
      title: 'Админка',
      summary: 'Мониторинг всего: каталог, квоты, люди, версии и безопасность.',
      linear: '0N2-816',
      github: 1112,
      stages: [
        {
          title: 'Мониторинг',
          goal: 'Проблемы видны до жалоб участников.',
          tasks: [
            { title: 'Обзор, каталог, очередь матчинга, люди и система по ролям', status: 'done' },
            { title: 'Реальные метрики Cloudflare и бюджеты квот с burn-down', status: 'done' },
            { title: 'Реестр озвучек: покрытие, degraded и неоднозначные', status: 'done' },
            { title: 'Версии клиентов и политика обновлений PWA', status: 'done' },
          ],
        },
        {
          title: 'Данные проекта',
          goal: 'Участники разработки и история видны честно.',
          tasks: [
            { title: 'Contributors из реальных данных GitHub', status: 'planned', note: 'Живые данные ждут fine-grained токен, пока честный снимок.' },
            { title: 'Жалобы на отзывы и комментарии для модераторов', status: 'done' },
          ],
        },
      ],
      decisions: ['Источники данных видны только в админском мониторинге по ролям.'],
      openQuestions: ['Токен GitHub для живых Contributors создаёт владелец в интерфейсе GitHub.'],
    },
    {
      id: 'pwa',
      title: 'PWA и мобильный опыт',
      summary: 'Приложение на телефоне: офлайн-каталог, установка и безопасные обновления.',
      linear: '0N2-817',
      github: 1113,
      stages: [
        {
          title: 'Полная PWA',
          goal: 'Каталог работает офлайн, обновления не ломают оболочку.',
          tasks: [
            { title: 'Офлайн-каталог и постеры в кэше с лимитами', status: 'done' },
            { title: 'Установка приложения и онбординг по платформам', status: 'done' },
            { title: 'Обновления поколениями с откатом битой сборки', status: 'done' },
            { title: 'Мобильная навигация одной рукой и нижняя панель', status: 'done' },
          ],
        },
        {
          title: 'Дальше',
          goal: 'Телефонный сценарий не уступает desktop.',
          tasks: [
            { title: 'Push-уведомления и офлайн-запись действий', status: 'idea', note: 'Отложено отдельным решением.' },
            { title: 'Проверка safe-area и установки на реальных устройствах', status: 'planned' },
          ],
        },
      ],
      decisions: ['Видео офлайн не кэшируется, каталог кэшируется целиком.'],
      openQuestions: ['Нужны ли push при закрытой модели для своих.'],
    },
    {
      id: 'backend',
      title: 'Backend и надёжность',
      summary: 'Микросервисы на бесплатном Cloudflare, один публичный gateway, бюджеты с запасом.',
      linear: '0N2-818',
      github: 1114,
      stages: [
        {
          title: 'Архитектура',
          goal: 'Домены изолированы, наружу только gateway.',
          tasks: [
            { title: 'Микросервисы по доменам, публичный только gateway', status: 'done' },
            { title: 'Накопление релизов: beta каждый PR, production релизами', status: 'done' },
            { title: 'Оптимизация каталога под бюджеты Cloudflare Free', status: 'done' },
          ],
        },
        {
          title: 'Надёжность каталога',
          goal: 'Публикация снимка и реестр не умирают по CPU и не теряют данные.',
          tasks: [
            { title: 'Независимый аудит backend: 22 дефекта исправлены', status: 'done' },
            { title: 'Last-good озвучек: недоступность источника не стирает дорожки', status: 'done' },
            { title: 'Bounded-публикация снимка микрошагами и ночное наблюдение', status: 'done', note: 'Ночь без новых инцидентов после фикса, поколения каталога коммитятся.' },
            { title: 'Замечания Codex в PR блокируют auto-merge до исправления', status: 'done' },
            { title: 'Roadmap-синхронизация без расхода включённых минут Actions', status: 'beta', note: 'Расписание в публичном репозитории, снимок читаем без токена.' },
          ],
        },
      ],
      decisions: [
        'Бесплатный аккаунт Cloudflare по максимуму, платные планы не подключаем.',
        'Автоматический откат ночным наблюдением отменён: при инциденте уведомление и forward-fix.',
      ],
      openQuestions: ['Точные статусы Linear для roadmap ждут ключ в telemetry: решение владельца, без него зеркало открыта/закрыта.', 'Бюджет реестра 40 000 против целевого фона 20 000 и просадка темпа: решение отложено.'],
    },
    {
      id: 'design',
      title: 'Дизайн и интерфейс',
      summary: 'Чистый минимализм, широкое заполнение экрана и единый nav bar.',
      linear: '0N2-819',
      github: 1115,
      stages: [
        {
          title: 'Волны визуального аудита',
          goal: 'Экраны приведены в одну систему по разбору сообщества.',
          tasks: [
            { title: 'Волна 1: каталог, тайтл и плеер', status: 'done' },
            { title: 'Волна 2: расписание, лента и рекомендации', status: 'done' },
            { title: 'Волна 3: профиль, экономика, список и комментарии', status: 'done' },
            { title: 'Волна 4: админка, PWA, вход и пустые состояния', status: 'done' },
          ],
        },
        {
          title: 'Широкий экран и nav bar',
          goal: 'Страница заполняет 16:9 без пустых полей.',
          tasks: [
            { title: 'Широкое заполнение страницы до 2240px', status: 'done' },
            { title: 'Страница тайтла и верхний nav bar по концепту', status: 'done', linear: '0N2-810', github: 1103 },
            { title: 'Меню шапки открываются по одному', status: 'done' },
            { title: 'Страница roadmap всего проекта', status: 'done', linear: '0N2-822', github: 1118 },
            { title: 'Roadmap сам берёт статусы из трекера и версии каналов', status: 'beta', linear: '0N2-969', github: 1280, note: 'Production 2.41.1, beta впереди: Telegram вход и надёжность сессий.' },
          ],
        },
      ],
      decisions: [
        'Темы тёмная, светлая и системная, шрифты Inter и Unbounded.',
        'Активный пункт nav bar по маршруту, меню одно за раз.',
      ],
      openQuestions: ['Проверка roadmap на beta после переноса синхронизации.'],
    },
    {
      id: 'community-ideas',
      title: 'Новые функции из идей сообщества',
      summary: 'Кандидаты из разбора интерфейса: каждая функция отдельным grill.',
      linear: '0N2-820',
      github: 1116,
      stages: [
        {
          title: 'Кандидаты',
          goal: 'Идеи не теряются и не делаются без решения.',
          tasks: [
            { title: 'Уведомления о событиях друзей и достижениях', status: 'idea' },
            { title: 'Фильтр ленты: свои и друзья', status: 'idea' },
            { title: 'Блок «Состоит из» на странице тайтла', status: 'idea' },
            { title: 'Фон сайта за очки', status: 'idea' },
          ],
        },
      ],
      decisions: ['Новые функции отдельными волнами после аудита, у каждой свой grill.'],
      openQuestions: ['Порядок кандидатов после опроса сообщества о достижениях.'],
    },
    {
      id: 'achievements',
      title: 'Достижения',
      summary: 'Большая система как Shikimori: сотни достижений, цепочки уровней, жанры и франшизы.',
      linear: '0N2-821',
      github: 1117,
      stages: [
        {
          title: 'Этап 0. Данные и правила',
          goal: 'Каталог правил первой волны без ручной разметки.',
          tasks: [
            { title: 'Исследование системы Shikimori и grill-решения', status: 'done' },
            { title: 'Покрытие каталога жанрами и связями франшиз', status: 'planned' },
            { title: 'Формат правил, цепочки уровней и пороги count и duration', status: 'planned' },
            { title: 'Названия и рамки уровней без копирования чужих картинок', status: 'planned' },
          ],
        },
        {
          title: 'Этап 1. Движок',
          goal: 'Пересчёт из плеера и импорта, награды без дублей.',
          tasks: [
            { title: 'Пересчёт из прогресса плеера 85% и импорта Shikimori', status: 'planned' },
            { title: 'Diff новых и потерянных уровней', status: 'planned' },
            { title: 'XP за уровни, очки только за редкие и высокие', status: 'planned' },
            { title: 'Уровень падает при откате, награды остаются без повтора', status: 'planned' },
          ],
        },
        {
          title: 'Этап 2. Витрина и уведомления',
          goal: 'Достижения видны и радуют в моменте.',
          tasks: [
            { title: 'Страница достижений и витрина в профиле', status: 'planned' },
            { title: 'Прогресс к следующему уровню', status: 'planned' },
            { title: 'Уведомление в моменте получения', status: 'planned' },
            { title: 'Событие в ленту друзей', status: 'planned' },
          ],
        },
        {
          title: 'Этап 3. Расширение категорий',
          goal: 'Сотни достижений всех категорий в перспективе.',
          tasks: [
            { title: 'Авторы и студии после проверки метаданных', status: 'idea' },
            { title: 'Архетипы персонажей и тематические списки', status: 'idea' },
            { title: 'Структурные и демографические достижения', status: 'idea' },
          ],
        },
        {
          title: 'Этап 4. Баланс и анти-абуз',
          goal: 'Награды не раздувают магазин.',
          tasks: [
            { title: 'Проверка экономики на реальных списках', status: 'planned' },
            { title: 'Редкость очковых уровней и скорость получения', status: 'planned' },
            { title: 'Защита от накрутки импортом и откатом, мониторинг выдачи', status: 'planned' },
          ],
        },
      ],
      decisions: [
        'По-крупному как Shikimori: сотни достижений, все категории в перспективе.',
        'Гибрид: реальный просмотр плеером основной, импорт Shikimori засчитывается.',
        'XP за уровни, очки только за редкие, чтобы не раздуть экономику.',
        'Сначала жанры и франшизы из каталога, авторы и архетипы позже.',
        'Витрина в профиле, уведомление в моменте и событие в ленту друзей.',
        'Старт кода после опроса сообщества и отдельного слова владельца.',
      ],
      openQuestions: [
        'Результат опроса сообщества о большой системе достижений.',
        'Пороги уровней жанров под размер каталога и списков участников.',
      ],
    },
  ],
};

export interface RoadmapProgress {
  total: number;
  done: number;
  beta: number;
  active: number;
  planned: number;
  idea: number;
  percent: number;
}

export function progressOf(tasks: readonly RoadmapTask[]): RoadmapProgress {
  const counts: RoadmapProgress = {
    total: tasks.length, done: 0, beta: 0, active: 0, planned: 0, idea: 0, percent: 0,
  };
  let weight = 0;
  for (const task of tasks) {
    counts[task.status] += 1;
    weight += ROADMAP_STATUS_WEIGHT[task.status];
  }
  counts.percent = tasks.length ? Math.round((weight / tasks.length) * 100) : 0;
  return counts;
}

export function areaTasks(area: RoadmapArea): RoadmapTask[] {
  return area.stages.flatMap((stage) => stage.tasks);
}

export function areaProgress(area: RoadmapArea): RoadmapProgress {
  return progressOf(areaTasks(area));
}

export function roadmapProgress(data: RoadmapData = ROADMAP): RoadmapProgress {
  return progressOf(data.areas.flatMap(areaTasks));
}

export function linearUrl(id: string): string {
  return `https://linear.app/pyw0w/issue/${id}`;
}

/** Живые данные backend /api/roadmap: только идентификаторы и статусы. */
export interface RoadmapLive {
  generatedAt: string;
  source: 'linear' | 'github-mirror' | 'cache' | 'fallback';
  stale: boolean;
  versions: {
    production: { version: string; builtAt: string | null } | null;
    beta: { version: string; builtAt: string | null } | null;
  };
  issues: {
    linear: string | null;
    github: number | null;
    state: 'done' | 'active' | 'planned' | 'backlog' | 'open';
    updatedAt: string | null;
  }[];
}

export const ROADMAP_SOURCE_LABEL: Record<RoadmapLive['source'], string> = {
  linear: 'статусы из Linear',
  'github-mirror': 'статусы из зеркала Linear в GitHub',
  cache: 'статусы из кэша backend',
  fallback: 'снимок из репозитория, источник недоступен',
};

function liveState(
  live: RoadmapLive,
  linear: string,
  github: number | undefined,
): RoadmapLive['issues'][number]['state'] | null {
  const byLinear = live.issues.find((issue) => issue.linear === linear);
  if (byLinear) return byLinear.state;
  if (github !== undefined) {
    return live.issues.find((issue) => issue.github === github)?.state ?? null;
  }
  return null;
}

/**
 * Слияние снимка с живыми статусами. Закрытая задача трекера — done,
 * started — active, unstarted — planned. Backlog и открытое зеркало не
 * затирают снимок идеи/beta: зеркало не различает этапы внутри open.
 * Задача без маппинга сохраняет статус снимка.
 */
export function mergeRoadmapLive(
  data: RoadmapData,
  live: RoadmapLive | null,
): RoadmapData {
  if (!live || live.source === 'fallback' || !Array.isArray(live.issues) || live.issues.length === 0) return data;
  return {
    ...data,
    updatedAt: live.generatedAt.slice(0, 10),
    productionVersion: live.versions.production?.version ?? data.productionVersion,
    areas: data.areas.map((area) => ({
      ...area,
      stages: area.stages.map((stage) => ({
        ...stage,
        tasks: stage.tasks.map((task) => {
          if (!task.linear && task.github === undefined) return task;
          const state = liveState(live, task.linear ?? '', task.github);
          if (!state) return task;
          const status: RoadmapStatus = state === 'done' ? 'done'
            : state === 'active' ? 'active'
            : state === 'planned' ? 'planned'
            : task.status === 'done' ? 'beta'
            : task.status;
          return status === task.status ? task : { ...task, status };
        }),
      })),
    })),
  };
}

/** Живой статус области для бейджа: только однозначные состояния. */
export function areaLiveStatus(
  area: RoadmapArea,
  live: RoadmapLive | null,
): RoadmapStatus | null {
  if (!live || live.source === 'fallback' || !Array.isArray(live.issues)) return null;
  const state = liveState(live, area.linear, area.github);
  return state === 'done' ? 'done' : state === 'active' ? 'active' : null;
}
