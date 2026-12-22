// Аватар участника — лёгкий компонент для обсуждения тайтла и соцэкранов.
// Раньше жил в Social.tsx: импорт оттуда ради аватара тянул на тайтл
// тяжёлые social.ts и admin.ts отдельными чанками.
import { displayNameOf } from '../app/display-name';

export function MemberAvatar({ person, size = 48 }: {
  person: { avatarUrl: string | null; displayName?: string | null; username: string };
  size?: number;
}) {
  const name = displayNameOf(person);
  if (person.avatarUrl) {
    return (
      <img className="avatar" src={person.avatarUrl} alt="" width={size} height={size}
        style={{ width: size, height: size }} referrerPolicy="no-referrer" />
    );
  }
  return (
    <span className="avatar avatar-fallback" aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.max(14, Math.round(size * 0.42)) }}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}
