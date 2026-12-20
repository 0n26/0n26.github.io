// Блок «Персонажи» на странице тайтла: ленивый чанк, запрос стартует,
// когда блок приближается к вьюпорту, — плеер и шапка тайтла не ждут.
// Ошибка/пустой ответ не роняют страницу: тихая строка вместо простыни.
// Описание открывается в AppDialog (единственная обёртка оверлеев,
// фокус-обход внутри); спойлерный персонаж до клика не показывает
// ни имя, ни постер, ни сэйю — клик по карточке и есть согласие.
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  characterAltName, characterName, fetchTitleCharacters, groupCharacters,
  roleLabel, seiyuName, type TitleCharacter, type TitleCharacters,
} from '../app/characters';
import { descriptionParagraphs } from '../app/catalog';
import { AppDialog } from './overlays/Dialog';
import { Poster } from './TitleCard';

/** Сколько карточек группы видно до «Показать ещё»: сетка не превращается в простыню. */
const PAGE_SIZE = 24;

type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; data: TitleCharacters }
  | { kind: 'error' };

export function TitleCharacters({ shikimoriId }: { shikimoriId: number }) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [selected, setSelected] = useState<TitleCharacter | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const startedRef = useRef(false);

  const load = () => {
    setState({ kind: 'loading' });
    fetchTitleCharacters(shikimoriId)
      .then((data) => setState({ kind: 'ready', data }))
      .catch(() => setState({ kind: 'error' }));
  };

  // Ленивый старт: блок ниже плеера, запрос не конкурирует с потоками.
  useEffect(() => {
    const section = sectionRef.current;
    if (!section || typeof IntersectionObserver === 'undefined') {
      if (!startedRef.current) { startedRef.current = true; load(); }
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && !startedRef.current) {
        startedRef.current = true;
        observer.disconnect();
        load();
      }
    }, { rootMargin: '400px 0px' });
    observer.observe(section);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shikimoriId]);

  const busy = state.kind === 'idle' || state.kind === 'loading';

  return (
    <section
      ref={sectionRef}
      aria-labelledby="characters-title"
      aria-busy={busy}
      className="title-section"
      data-testid="title-characters"
    >
      <h2 id="characters-title" className="section-title">Персонажи</h2>
      {busy ? (
        <>
          <p className="sr-only" role="status">Загружаем персонажей…</p>
          <div className="character-grid" aria-hidden="true">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="character-card character-skeleton">
                <span className="poster character-poster skeleton-poster" />
                <span className="skeleton-line" />
                <span className="skeleton-line short" />
              </div>
            ))}
          </div>
        </>
      ) : state.kind === 'error' ? (
        <p className="muted character-quiet" data-testid="characters-error">
          Персонажи не загрузились.{' '}
          <button type="button" className="btn btn-ghost character-retry" onClick={load}>
            Повторить
          </button>
        </p>
      ) : state.data.characters.length === 0 ? (
        <p className="muted character-quiet" data-testid="characters-empty">
          {state.data.degraded
            ? 'Персонажи временно недоступны: данные Shikimori сейчас не отдаются.'
            : 'Для этого тайтла персонажи пока не указаны.'}
        </p>
      ) : (
        <>
          <CharacterGroups
            characters={state.data.characters}
            onSelect={setSelected}
          />
          {state.data.degraded ? (
            <p className="muted small character-quiet" data-testid="characters-degraded">
              Список может быть неполным: часть данных Shikimori временно недоступна.
            </p>
          ) : null}
        </>
      )}

      <AppDialog
        open={selected !== null}
        onOpenChange={(open) => { if (!open) setSelected(null); }}
        title={selected ? characterName(selected) : 'Персонаж'}
        testId="character-dialog"
        className="character-dialog"
        footer={selected ? (
          <>
            <a
              className="btn btn-ghost"
              href={`https://shikimori.one/characters/${selected.id}`}
              target="_blank"
              rel="noreferrer"
            >
              На Shikimori ↗
            </a>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="character-dialog-close"
              onClick={() => setSelected(null)}
            >
              Понятно
            </button>
          </>
        ) : undefined}
      >
        {selected ? <CharacterDetails character={selected} /> : null}
      </AppDialog>
    </section>
  );
}

function CharacterGroups({ characters, onSelect }: {
  characters: TitleCharacter[];
  onSelect: (character: TitleCharacter) => void;
}) {
  const { main, supporting } = groupCharacters(characters);
  // Заголовки групп — только когда обе группы есть: одна группа и так
  // подписана ролью на каждой карточке.
  const grouped = main.length > 0 && supporting.length > 0;
  if (!grouped) {
    return <CharacterGrid characters={characters} onSelect={onSelect} />;
  }
  return (
    <>
      <h3 className="character-group-title">Главные</h3>
      <CharacterGrid characters={main} onSelect={onSelect} />
      <h3 className="character-group-title">Второстепенные</h3>
      <CharacterGrid characters={supporting} onSelect={onSelect} />
    </>
  );
}

function CharacterGrid({ characters, onSelect }: {
  characters: TitleCharacter[];
  onSelect: (character: TitleCharacter) => void;
}) {
  const [visible, setVisible] = useState(PAGE_SIZE);
  const shown = characters.slice(0, visible);
  const rest = characters.length - shown.length;
  return (
    <>
      <ul className="character-grid">
        {shown.map((character) => (
          <li key={character.id}>
            <CharacterCard character={character} onSelect={onSelect} />
          </li>
        ))}
      </ul>
      {rest > 0 ? (
        <div className="load-more">
          <button
            type="button"
            className="btn btn-ghost"
            data-testid="characters-more"
            onClick={() => setVisible((count) => count + PAGE_SIZE)}
          >
            Показать ещё ({rest})
          </button>
        </div>
      ) : null}
    </>
  );
}

function CharacterCard({ character, onSelect }: {
  character: TitleCharacter;
  onSelect: (character: TitleCharacter) => void;
}) {
  if (character.spoiler) {
    return (
      <button
        type="button"
        className="character-card"
        data-testid="character-card"
        aria-haspopup="dialog"
        aria-label="Спойлерный персонаж. Открыть, чтобы показать"
        onClick={() => onSelect(character)}
      >
        <span className="poster character-poster character-poster-spoiler" aria-hidden="true">
          ?
        </span>
        <span className="character-name">Спойлерный персонаж</span>
        <span className="character-role">Нажмите, чтобы показать</span>
      </button>
    );
  }
  const name = characterName(character);
  const seiyu = character.seiyu.slice(0, 2).map(seiyuName).join(', ');
  const seiyuRest = character.seiyu.length - Math.min(2, character.seiyu.length);
  return (
    <button
      type="button"
      className="character-card"
      data-testid="character-card"
      aria-haspopup="dialog"
      aria-label={`Персонаж ${name}, ${roleLabel(character.role).toLowerCase()}. Открыть описание`}
      onClick={() => onSelect(character)}
    >
      <span className="poster character-poster">
        <Poster url={character.posterUrl} name={name} />
      </span>
      <span className="character-name">{name}</span>
      <span className="character-role">{roleLabel(character.role)}</span>
      {seiyu ? (
        <span className="character-seiyu">
          {character.seiyu[0].posterUrl ? (
            <img
              className="character-seiyu-avatar"
              src={character.seiyu[0].posterUrl}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
            />
          ) : null}
          <span className="character-seiyu-name">
            Сэйю: {seiyu}{seiyuRest > 0 ? ` и ещё ${seiyuRest}` : ''}
          </span>
        </span>
      ) : null}
    </button>
  );
}

function CharacterDetails({ character }: { character: TitleCharacter }) {
  const name = characterName(character);
  const alt = characterAltName(character);
  const paragraphs = descriptionParagraphs(character.description);
  return (
    <div className="character-details">
      <div className="character-details-head">
        <span className="poster character-details-poster">
          <Poster url={character.posterUrl} name={name} />
        </span>
        <div className="character-details-meta">
          {alt ? <p className="muted character-details-alt">{alt}</p> : null}
          <p className="character-details-role">{roleLabel(character.role)}</p>
          {character.seiyu.length ? (
            <>
              <p className="character-details-seiyu-title">Сэйю</p>
              <ul className="character-seiyu-list">
                {character.seiyu.map((seiyu) => (
                  <li key={seiyu.id}>
                    <a
                      className="character-seiyu-link"
                      href={`https://shikimori.one/people/${seiyu.id}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {seiyu.posterUrl ? (
                        <img
                          className="character-seiyu-avatar is-large"
                          src={seiyu.posterUrl}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <span className="character-seiyu-avatar is-large avatar-fallback" aria-hidden="true">
                          {seiyuName(seiyu).slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <span>{seiyuName(seiyu)}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      </div>
      {paragraphs.length ? (
        paragraphs.map((paragraph, i) => (
          <p key={i} className="character-description">{paragraph}</p>
        ))
      ) : (
        <p className="muted">Описания у этого персонажа пока нет.</p>
      )}
    </div>
  );
}
