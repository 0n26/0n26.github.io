// Описание тайтла под плеером: plain text абзацами от backend; длинное
// сворачивается line-clamp (6 строк desktop, 5 mobile), кнопка появляется
// только когда текст реально не помещается: переполнение измеряется по
// scrollHeight свёрнутого блока и пересчитывается при смене ширины/шрифта,
// а не оценивается по длине строки. Быстрые переходы со счётчиками живут
// в ленивом чанке сообщества (TitleCommunity): клиент сводки в главный
// чанк не входит, до загрузки чанка страница держит скелетон плиток.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

export function TitleDescriptionCard({
  shikimoriId, paragraphs,
}: {
  shikimoriId: number;
  paragraphs: string[];
}) {
  const [expanded, setExpanded] = useState(false);
  const [canToggle, setCanToggle] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const textKey = paragraphs.join('\n\n');

  // Смена тайтла/текста: заново свёрнуто, кнопка — по новому измерению.
  useEffect(() => {
    setExpanded(false);
    setCanToggle(false);
  }, [shikimoriId, textKey]);

  useLayoutEffect(() => {
    if (expanded) return;
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => {
      // Свёрнутый блок: scrollHeight — полная высота текста, clientHeight —
      // видимая часть после line-clamp. Разница больше пикселя — есть хвост.
      setCanToggle(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(measure)
      : null;
    observer?.observe(el);
    window.addEventListener('resize', measure);
    // Inter может догрузиться после первого измерения и поменять число строк.
    let fontsCancelled = false;
    document.fonts?.ready.then(() => { if (!fontsCancelled) measure(); }).catch(() => {});
    return () => {
      fontsCancelled = true;
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [expanded, shikimoriId, textKey]);

  if (!paragraphs.length) return null;

  const toggle = () => {
    const collapsing = expanded;
    setExpanded(!expanded);
    if (collapsing) {
      // После сворачивания на широкой ширине текст может помещаться целиком
      // и кнопка исчезнет из DOM — фокус не должен улететь в body.
      window.setTimeout(() => {
        if (!buttonRef.current) headingRef.current?.focus();
      }, 0);
    }
  };

  return (
    <section className="title-description-card" aria-labelledby="title-description-title">
      <div className="title-description-head">
        <h2 id="title-description-title" className="title-description-heading" ref={headingRef} tabIndex={-1}>
          Описание
        </h2>
        <a
          className="title-description-source"
          href={`https://shikimori.one/animes/${shikimoriId}`}
          target="_blank"
          rel="noreferrer"
          aria-label="Открыть на Shikimori (новая вкладка)"
        >
          Shikimori ↗
        </a>
      </div>
      <div
        id="title-description-body"
        data-testid="title-description"
        ref={bodyRef}
        className={`title-description-body${expanded ? '' : ' is-clamped'}`}
      >
        {paragraphs.map((paragraph, i) => (
          <p key={i} className="title-description">{paragraph}</p>
        ))}
      </div>
      {canToggle || expanded ? (
        <button
          type="button"
          ref={buttonRef}
          className="title-description-toggle"
          aria-expanded={expanded}
          aria-controls="title-description-body"
          onClick={toggle}
        >
          {expanded ? 'Свернуть описание' : 'Читать полностью'}
        </button>
      ) : null}
    </section>
  );
}
