interface Props { title: string; stage: string; text: string }

export function EmptyPage({ title, stage, text }: Props) {
  return (
    <main className="container page">
      <h1 className="page-title">{title}</h1>
      <div className="empty-state tall" role="status">
        <strong>{title} — {stage}.</strong>
        <span>{text}</span>
        <a className="btn btn-primary" href="/">В каталог</a>
      </div>
    </main>
  );
}

export function NotFoundPage() {
  return (
    <main className="container page">
      <h1 className="page-title">404</h1>
      <div className="empty-state tall" role="status">
        <strong>Такой страницы в AnHub нет.</strong>
        <span>Проверьте адрес или вернитесь в каталог.</span>
        <a className="btn btn-primary" href="/">В каталог</a>
      </div>
    </main>
  );
}
