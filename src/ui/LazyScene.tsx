import { useEffect, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';

/**
 * Гейтинг 3D-сцены: чанк three (~220 KiB gzip) — украшение входа и About,
 * поэтому качаем его только когда он уместен:
 * - не при prefers-reduced-motion (там остаётся статичный градиент);
 * - не при Save-Data и на медленной сети (effectiveType 2g/slow-2g);
 * - не на слабом устройстве (≤2 ядер или ≤1 GiB deviceMemory, если браузер
 *   их сообщает; не сообщает — не блокируем);
 * - на остальных — в простое браузера (requestIdleCallback), чтобы сцена
 *   не спорила за сеть/поток с контентом страницы.
 */
export interface SceneGateEnv {
  reducedMotion: boolean;
  saveData?: boolean;
  effectiveType?: string;
  hardwareConcurrency?: number;
  deviceMemory?: number;
}

export function shouldLoadScene(env: SceneGateEnv): boolean {
  if (env.reducedMotion) return false;
  if (env.saveData) return false;
  if (env.effectiveType === '2g' || env.effectiveType === 'slow-2g') return false;
  if (env.hardwareConcurrency !== undefined && env.hardwareConcurrency <= 2) return false;
  if (env.deviceMemory !== undefined && env.deviceMemory <= 1) return false;
  return true;
}

interface NavigatorHints {
  connection?: { saveData?: boolean; effectiveType?: string };
  deviceMemory?: number;
}

function currentGateEnv(): SceneGateEnv {
  const nav = navigator as Navigator & NavigatorHints;
  return {
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    saveData: nav.connection?.saveData,
    effectiveType: nav.connection?.effectiveType,
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemory: nav.deviceMemory,
  };
}

/** Градиентный fallback сразу; three подгружается ленивым чанком по гейтингу выше. */
export function LazyScene() {
  const [Scene, setScene] = useState<ComponentType | null>(null);
  useEffect(() => {
    if (!shouldLoadScene(currentGateEnv())) return;
    let alive = true;
    const load = () => {
      import('./Scene3D')
        .then((m) => { if (alive) setScene(() => m.default); })
        .catch(() => { /* остаётся градиентный fallback */ });
    };
    // Idle-колбэк с таймаутом: сцена декоративная, но висеть вечно в очереди
    // на занятой странице ей тоже незачем. Где rIC нет (Safari) — после маунта.
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(load, { timeout: 2000 });
      return () => { alive = false; window.cancelIdleCallback(id); };
    }
    const id = window.setTimeout(load, 0);
    return () => { alive = false; window.clearTimeout(id); };
  }, []);
  return (
    <div className="scene3d" aria-hidden="true">
      {Scene ? <Scene /> : null}
    </div>
  );
}
