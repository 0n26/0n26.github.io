// 404: честный тупик с выходами в каталог, расписание и профиль.
export function NotFoundPage() {
  return (
    <main className="container page">
      <h1 className="page-title">404</h1>
      <div className="empty-state tall" role="status">
        <strong>Такой страницы в AnHub нет.</strong>
        <span>
          Адрес мог устареть или в нём опечатка. Каталог, расписание и
          профиль на месте.
        </span>
        <a className="btn btn-primary" href="/">В каталог</a>
        <a className="btn btn-ghost" href="/schedule">Расписание</a>
        <a className="btn btn-ghost" href="/profile">Профиль</a>
      </div>
    </main>
  );
}
