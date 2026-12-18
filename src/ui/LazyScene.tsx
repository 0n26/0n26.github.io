import { useEffect, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';

/** Градиентный fallback сразу; three подгружается ленивым чанком. */
export function LazyScene() {
  const [Scene, setScene] = useState<ComponentType | null>(null);
  useEffect(() => {
    let alive = true;
    import('./Scene3D')
      .then((m) => { if (alive) setScene(() => m.default); })
      .catch(() => { /* остаётся градиентный fallback */ });
    return () => { alive = false; };
  }, []);
  return (
    <div className="scene3d" role="img" aria-label="Абстрактная 3D-композиция в фирменном фиолетовом цвете">
      {Scene ? <Scene /> : null}
    </div>
  );
}
