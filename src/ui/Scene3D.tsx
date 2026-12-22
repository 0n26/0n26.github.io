import { useEffect, useRef } from 'preact/hooks';
import * as THREE from 'three/webgpu';

/**
 * Абстрактная 3D-сцена входа/About. Грузится только динамическим импортом
 * (ленивый чанк three). WebGPURenderer сам откатывается в WebGL2;
 * при prefers-reduced-motion — один статичный кадр без параллакса.
 */
export default function Scene3D() {
  const mountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let disposed = false;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const darkTheme = document.documentElement.classList.contains('dark');

    const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: true });
    // DPR 1.5: на retina разница с 2 не видна в декоративной сцене,
    // а пикселей на кадр на 44% меньше.
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    renderer.domElement.setAttribute('aria-hidden', 'true');
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, mount.clientWidth / mount.clientHeight, 0.1, 100);
    camera.position.set(0, 0.4, 7);

    const group = new THREE.Group();
    scene.add(group);
    const accent = new THREE.Color(darkTheme ? 0x9a8cff : 0x5b4bd6);
    const knot = new THREE.Mesh(
      new THREE.TorusKnotGeometry(1.25, 0.36, 140, 24),
      new THREE.MeshStandardMaterial({ color: accent, roughness: 0.25, metalness: 0.45 }),
    );
    group.add(knot);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(2.15, 0.035, 12, 96),
      new THREE.MeshStandardMaterial({ color: accent, roughness: 0.4, metalness: 0.2, transparent: true, opacity: 0.55 }),
    );
    ring.rotation.x = Math.PI / 2.6;
    group.add(ring);

    // Частицы в палитре акцента.
    const count = 180;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 9;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 5.5;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 4 - 1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const points = new THREE.Points(geo, new THREE.PointsMaterial({
      color: accent, size: 0.045, transparent: true, opacity: darkTheme ? 0.8 : 0.55,
    }));
    scene.add(points);

    scene.add(new THREE.AmbientLight(0xffffff, 0.7));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(3, 4, 5);
    scene.add(key);
    const rim = new THREE.PointLight(darkTheme ? 0x9a8cff : 0x5b4bd6, 22);
    rim.position.set(-4, -2, 3);
    scene.add(rim);

    let targetX = 0;
    let targetY = 0;
    const onPointer = (e: PointerEvent) => {
      targetY = (e.clientX / window.innerWidth - 0.5) * 0.35;
      targetX = (e.clientY / window.innerHeight - 0.5) * 0.22;
    };
    if (!reduced) window.addEventListener('pointermove', onPointer);

    const onResize = () => {
      if (!mount.clientWidth || !mount.clientHeight) return;
      camera.aspect = mount.clientWidth / mount.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(mount.clientWidth, mount.clientHeight);
      if (reduced) renderer.render(scene, camera);
    };
    window.addEventListener('resize', onResize);

    // Пауза вне экрана и на скрытой вкладке: декоративная сцена не
    // должна жечь батарею под контентом. Скорость от delta-time,
    // поэтому 120 Гц экран не крутит сцену вдвое быстрее.
    let visible = true;
    let running = false;
    let last = 0;
    const frame = (now: number) => {
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
      last = now;
      knot.rotation.x += 0.24 * dt;
      knot.rotation.y += 0.36 * dt;
      ring.rotation.z += 0.12 * dt;
      points.rotation.y += 0.036 * dt;
      const ease = 1 - Math.exp(-dt * 2.5);
      group.rotation.x += (targetX - group.rotation.x) * ease;
      group.rotation.y += (targetY - group.rotation.y) * ease;
      renderer.render(scene, camera);
    };
    const syncLoop = () => {
      const shouldRun = visible && !document.hidden && !reduced && !disposed;
      if (shouldRun && !running) {
        running = true;
        last = 0;
        renderer.setAnimationLoop(frame);
      } else if (!shouldRun && running) {
        running = false;
        renderer.setAnimationLoop(null);
      }
    };
    const observer = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver((entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        syncLoop();
      }, { threshold: 0.05 })
      : null;
    observer?.observe(mount);
    const onVisibility = () => syncLoop();
    document.addEventListener('visibilitychange', onVisibility);

    renderer.init().then(() => {
      if (disposed) return;
      if (reduced) {
        knot.rotation.set(0.6, 0.8, 0);
        renderer.render(scene, camera);
        return;
      }
      syncLoop();
    }).catch(() => {
      // Ошибка инициализации: остаётся статичный градиентный fallback под канвасом.
      renderer.domElement.remove();
    });

    return () => {
      disposed = true;
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointermove', onPointer);
      window.removeEventListener('resize', onResize);
      renderer.setAnimationLoop(null);
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return <div className="scene3d-canvas" ref={mountRef} data-testid="scene3d" aria-hidden="true" />;
}
