import { LazyScene } from '../ui/LazyScene';

export function AboutPage() {
  return (
    <main className="container page">
      <h1 className="display-title">О проекте AnHub</h1>
      <LazyScene />
      <div className="prose">
        <p>
          AnHub — закрытое приложение для поиска и просмотра аниме. Доступ только
          по одноразовым приглашениям, вход через Discord: это каталог для своих,
          а не публичный сервис.
        </p>
        <h2>Источники</h2>
        <p>
          Тайтлы собираются из трёх источников: <strong>AniLiberty</strong>,{' '}
          <strong>AnimeVost</strong> и <strong>AnimeLIB</strong>. Один и тот же
          тайтл из разных источников показывается одной карточкой, а серии и
          озвучки выбираются в плеере.
        </p>
        <h2>Зеркала</h2>
        <p>Одна сборка работает на двух зеркалах с общим backend:</p>
        <ul>
          <li><a href="https://0n26.pages.dev">0n26.pages.dev</a> — Cloudflare Pages;</li>
          <li><a href="https://0n26.github.io">0n26.github.io</a> — GitHub Pages.</li>
        </ul>
        <h2>Статус</h2>
        <p>
          Сейчас это оболочка этапа 1: дизайн-система, чистые маршруты и темы.
          Backend и вход появятся на этапе 2, каталог и плеер — на этапе 3.
        </p>
      </div>
    </main>
  );
}
