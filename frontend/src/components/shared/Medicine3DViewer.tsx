import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RotateCcw, ZoomIn, Play, Pause, Pill } from 'lucide-react';

export interface Medicine3DViewerProps {
  name: string;
  dosageForm?: string;
  activeIngredient?: string;
  className?: string;
  interactive?: boolean;
  onWebGlUnavailable?: () => void;
}

export function Medicine3DViewer({
  name,
  dosageForm = 'Tablet',
  activeIngredient,
  className = '',
  interactive = true,
  onWebGlUnavailable,
}: Medicine3DViewerProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [currentForm, setCurrentForm] = useState<string>(dosageForm);
  const [webGlSupported, setWebGlSupported] = useState<boolean>(true);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );
  const [isRotating, setIsRotating] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : true,
  );

  const rotatingRef = useRef(isRotating);
  useEffect(() => {
    rotatingRef.current = isRotating;
  }, [isRotating]);

  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    group: THREE.Group;
    animationFrameId: number;
    resetRotation: () => void;
    zoomCamera: () => void;
  } | null>(null);

  useEffect(() => {
    setCurrentForm(dosageForm);
  }, [dosageForm]);

  const isCapsule =
    currentForm.toLowerCase().includes('kapsul') ||
    currentForm.toLowerCase().includes('capsule');

  const isBottle =
    currentForm.toLowerCase().includes('botol') ||
    currentForm.toLowerCase().includes('suspensi') ||
    currentForm.toLowerCase().includes('sirup') ||
    currentForm.toLowerCase().includes('drop');

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    setReducedMotion(prefersReducedMotion);
    if (prefersReducedMotion) {
      setIsRotating(false);
    }

    try {
      const testCanvas = document.createElement('canvas');
      const gl =
        testCanvas.getContext('webgl') || testCanvas.getContext('experimental-webgl');
      if (!gl) {
        setWebGlSupported(false);
        onWebGlUnavailable?.();
        return;
      }
    } catch {
      setWebGlSupported(false);
      onWebGlUnavailable?.();
      return;
    }

    const width = container.clientWidth || 360;
    const height = container.clientHeight || 220;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
    const initialCamPos = new THREE.Vector3(0, 0.4, 4.0);
    camera.position.copy(initialCamPos);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
      renderer.setSize(width, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      container.innerHTML = '';
      container.appendChild(renderer.domElement);
    } catch {
      setWebGlSupported(false);
      onWebGlUnavailable?.();
      return;
    }

    const geometriesToDispose: THREE.BufferGeometry[] = [];
    const materialsToDispose: THREE.Material[] = [];

    const hemiLight = new THREE.HemisphereLight(0xfffbf3, 0xc8d9bf, 1.2);
    scene.add(hemiLight);

    const mainLight = new THREE.DirectionalLight(0xfffaf0, 2.2);
    mainLight.position.set(-4, 6, 5);
    scene.add(mainLight);

    const fillLight = new THREE.DirectionalLight(0xb6d8c0, 0.7);
    fillLight.position.set(4, -2, -3);
    scene.add(fillLight);

    const floorGeo = new THREE.CylinderGeometry(1.6, 1.6, 0.06, 48);
    geometriesToDispose.push(floorGeo);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xe5d4b9,
      roughness: 0.7,
      metalness: 0.05,
    });
    materialsToDispose.push(floorMat);
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.position.y = -1.2;
    scene.add(floorMesh);

    const mainGroup = new THREE.Group();
    scene.add(mainGroup);

    if (isCapsule) {
      const capRadius = 0.45;
      const capLength = 0.8;

      const matMint = new THREE.MeshPhysicalMaterial({
        color: 0x234436,
        roughness: 0.18,
        metalness: 0.05,
        clearcoat: 0.9,
        clearcoatRoughness: 0.12,
      });
      materialsToDispose.push(matMint);

      const matSand = new THREE.MeshPhysicalMaterial({
        color: 0xecdbbc,
        roughness: 0.18,
        metalness: 0.05,
        clearcoat: 0.9,
        clearcoatRoughness: 0.12,
      });
      materialsToDispose.push(matSand);

      const topGeo = new THREE.CylinderGeometry(capRadius, capRadius, capLength / 2, 32);
      geometriesToDispose.push(topGeo);
      const topMesh = new THREE.Mesh(topGeo, matMint);
      topMesh.position.y = capLength / 4;

      const topDomeGeo = new THREE.SphereGeometry(capRadius, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2);
      geometriesToDispose.push(topDomeGeo);
      const topDomeMesh = new THREE.Mesh(topDomeGeo, matMint);
      topDomeMesh.position.y = capLength / 2;

      const botGeo = new THREE.CylinderGeometry(capRadius * 0.98, capRadius * 0.98, capLength / 2, 32);
      geometriesToDispose.push(botGeo);
      const botMesh = new THREE.Mesh(botGeo, matSand);
      botMesh.position.y = -capLength / 4;

      const botDomeGeo = new THREE.SphereGeometry(capRadius * 0.98, 32, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
      geometriesToDispose.push(botDomeGeo);
      const botDomeMesh = new THREE.Mesh(botDomeGeo, matSand);
      botDomeMesh.position.y = -capLength / 2;

      const bandGeo = new THREE.TorusGeometry(capRadius * 1.01, 0.02, 16, 32);
      geometriesToDispose.push(bandGeo);
      const bandMat = new THREE.MeshStandardMaterial({
        color: 0x716953,
        roughness: 0.35,
      });
      materialsToDispose.push(bandMat);
      const bandMesh = new THREE.Mesh(bandGeo, bandMat);
      bandMesh.rotation.x = Math.PI / 2;

      mainGroup.add(topMesh, topDomeMesh, botMesh, botDomeMesh, bandMesh);
      mainGroup.rotation.z = Math.PI / 4;
      mainGroup.rotation.x = 0.25;
    } else if (isBottle) {
      const amberGlassMat = new THREE.MeshPhysicalMaterial({
        color: 0x7a3e0c,
        roughness: 0.15,
        transmission: 0.55,
        thickness: 0.5,
        transparent: true,
        opacity: 0.88,
      });
      materialsToDispose.push(amberGlassMat);

      const capMat = new THREE.MeshStandardMaterial({
        color: 0x234436,
        roughness: 0.35,
      });
      materialsToDispose.push(capMat);

      const bodyGeo = new THREE.CylinderGeometry(0.5, 0.5, 1.2, 32);
      geometriesToDispose.push(bodyGeo);
      const bodyMesh = new THREE.Mesh(bodyGeo, amberGlassMat);

      const capGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.25, 32);
      geometriesToDispose.push(capGeo);
      const capMesh = new THREE.Mesh(capGeo, capMat);
      capMesh.position.y = 0.72;

      const labelGeo = new THREE.CylinderGeometry(0.505, 0.505, 0.65, 32, 1, true, 0, Math.PI * 1.5);
      geometriesToDispose.push(labelGeo);
      const labelMat = new THREE.MeshStandardMaterial({
        color: 0xfffbf3,
        roughness: 0.6,
        side: THREE.DoubleSide,
      });
      materialsToDispose.push(labelMat);
      const labelMesh = new THREE.Mesh(labelGeo, labelMat);
      labelMesh.position.y = -0.05;

      mainGroup.add(bodyMesh, capMesh, labelMesh);
      mainGroup.position.y = 0.1;
    } else {
      const tabMat = new THREE.MeshStandardMaterial({
        color: 0xfffbf3,
        roughness: 0.55,
        metalness: 0.05,
      });
      materialsToDispose.push(tabMat);

      const tabRadius = 0.68;
      const tabHeight = 0.32;
      const tabGeo = new THREE.CylinderGeometry(tabRadius, tabRadius, tabHeight, 48);
      geometriesToDispose.push(tabGeo);
      const tabMesh = new THREE.Mesh(tabGeo, tabMat);

      const scoreGeo = new THREE.BoxGeometry(tabRadius * 1.8, 0.04, 0.05);
      geometriesToDispose.push(scoreGeo);
      const scoreMat = new THREE.MeshStandardMaterial({
        color: 0x716953,
        roughness: 0.6,
      });
      materialsToDispose.push(scoreMat);
      const scoreMesh = new THREE.Mesh(scoreGeo, scoreMat);
      scoreMesh.position.y = tabHeight / 2 + 0.005;

      mainGroup.add(tabMesh, scoreMesh);
      mainGroup.rotation.x = 0.6;
      mainGroup.rotation.y = 0.3;
    }

    let isDragging = false;
    let prevMouseX = 0;
    let prevMouseY = 0;
    let targetRotationY = mainGroup.rotation.y;
    let targetRotationX = mainGroup.rotation.x;

    const onMouseDown = (e: PointerEvent) => {
      if (!interactive) return;
      isDragging = true;
      renderer.domElement.setPointerCapture(e.pointerId);
      prevMouseX = e.clientX;
      prevMouseY = e.clientY;
    };

    const onMouseMove = (e: PointerEvent) => {
      if (!isDragging) return;
      const deltaX = e.clientX - prevMouseX;
      const deltaY = e.clientY - prevMouseY;
      prevMouseX = e.clientX;
      prevMouseY = e.clientY;
      targetRotationY += deltaX * 0.01;
      targetRotationX += deltaY * 0.008;
      targetRotationX = Math.max(-0.7, Math.min(0.7, targetRotationX));
    };

    const onMouseUp = () => {
      isDragging = false;
    };

    const domElement = renderer.domElement;
    domElement.addEventListener('pointerdown', onMouseDown);
    window.addEventListener('pointermove', onMouseMove);
    window.addEventListener('pointerup', onMouseUp);
    domElement.addEventListener('pointercancel', onMouseUp);
    domElement.addEventListener('lostpointercapture', onMouseUp);
    domElement.style.touchAction = 'none';

    let visible = true;
    let dirty = true;
    const visibilityObserver = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) dirty = true;
    });
    visibilityObserver.observe(container);

    const handleVisibilityChange = () => {
      if (!document.hidden) dirty = true;
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.activeElement === container) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          targetRotationY -= 0.15;
          dirty = true;
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          targetRotationY += 0.15;
          dirty = true;
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          targetRotationX -= 0.1;
          dirty = true;
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          targetRotationX += 0.1;
          dirty = true;
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);

      if (!visible || document.hidden) return;
      if (rotatingRef.current && !isDragging) {
        targetRotationY += 0.008;
      }

      mainGroup.rotation.y += (targetRotationY - mainGroup.rotation.y) * 0.1;
      mainGroup.rotation.x += (targetRotationX - mainGroup.rotation.x) * 0.1;

      const changed =
        dirty ||
        rotatingRef.current ||
        isDragging ||
        Math.abs(targetRotationY - mainGroup.rotation.y) > 0.0001 ||
        Math.abs(targetRotationX - mainGroup.rotation.x) > 0.0001;
      if (changed) {
        renderer.render(scene, camera);
        dirty = false;
      }
    };

    animate();

    const resetRotation = () => {
      dirty = true;
      targetRotationY = 0;
      targetRotationX = 0.3;
      camera.position.copy(initialCamPos);
    };

    let isZoomed = false;
    const zoomCamera = () => {
      dirty = true;
      isZoomed = !isZoomed;
      camera.position.z = isZoomed ? initialCamPos.z * 0.75 : initialCamPos.z;
    };

    sceneRef.current = {
      renderer,
      scene,
      camera,
      group: mainGroup,
      animationFrameId: animId,
      resetRotation,
      zoomCamera,
    };

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width: w, height: h } = entry.contentRect;
        if (w > 0 && h > 0) {
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
          dirty = true;
        }
      }
    });
    resizeObserver.observe(container);

    return () => {
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      domElement.removeEventListener('pointercancel', onMouseUp);
      domElement.removeEventListener('lostpointercapture', onMouseUp);
      domElement.removeEventListener('pointerdown', onMouseDown);
      window.removeEventListener('pointermove', onMouseMove);
      window.removeEventListener('pointerup', onMouseUp);
      window.removeEventListener('keydown', handleKeyDown);

      geometriesToDispose.forEach((g) => g.dispose());
      materialsToDispose.forEach((m) => m.dispose());
      renderer.dispose();
      if (container.contains(domElement)) {
        container.removeChild(domElement);
      }
    };
  }, [currentForm, isCapsule, isBottle, interactive, onWebGlUnavailable]);

  if (!webGlSupported) {
    return (
      <div
        role="status"
        className={`flex flex-col justify-center gap-2 rounded-panel border border-line bg-surface p-4 text-left text-ink ${className}`}
      >
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-selected text-action">
            <Pill className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-ink">{name}</p>
            <p className="text-xs text-ink-soft">
              Bentuk sediaan: {currentForm}
              {activeIngredient ? ` · Zat aktif: ${activeIngredient}` : ''}
            </p>
          </div>
        </div>
        <p className="text-xs text-ink-muted">
          WebGL tidak tersedia pada peramban ini. Ringkasan bentuk sediaan 2D ditampilkan sebagai pengganti.
        </p>
      </div>
    );
  }

  return (
    <div
      className={`relative flex flex-col items-center overflow-hidden rounded-panel border border-line bg-canvas ${className}`}
    >
      <div
        ref={mountRef}
        tabIndex={0}
        className="h-52 w-full cursor-grab active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        aria-label={`Inspeksi 3D sediaan obat ${name}. Gunakan seret atau tombol panah untuk memutar.`}
      />

      <div className="flex w-full flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-3.5 py-2 text-xs">
        <div className="min-w-0">
          <span className="font-semibold text-ink">{currentForm}</span>
          {activeIngredient && (
            <span className="ml-1.5 text-ink-muted">({activeIngredient})</span>
          )}
          {reducedMotion && (
            <span className="ml-1.5 text-ink-soft">· Rotasi otomatis nonaktif</span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setIsRotating((prev) => !prev)}
            className="inline-flex min-h-8 items-center gap-1 rounded-control border border-line-input bg-selected px-2.5 font-semibold text-ink hover:bg-hover"
            title={isRotating ? 'Jeda putaran' : 'Mulai putaran'}
          >
            {isRotating ? (
              <>
                <Pause className="h-3.5 w-3.5 text-action" />
                <span>Jeda</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 text-action" />
                <span>Putar</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => sceneRef.current?.zoomCamera()}
            className="inline-flex min-h-8 items-center gap-1 rounded-control border border-line-input bg-surface px-2.5 font-semibold text-ink hover:bg-hover"
            title="Perbesar atau perkecil"
          >
            <ZoomIn className="h-3.5 w-3.5 text-action" />
            <span>Perbesar</span>
          </button>

          <button
            type="button"
            onClick={() => sceneRef.current?.resetRotation()}
            className="inline-flex min-h-8 items-center gap-1 rounded-control border border-line-input bg-surface px-2.5 font-semibold text-ink hover:bg-hover"
            title="Atur ulang posisi sudut"
          >
            <RotateCcw className="h-3.5 w-3.5 text-ink-soft" />
            <span>Atur ulang</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export default Medicine3DViewer;
