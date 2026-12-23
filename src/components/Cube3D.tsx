import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { FACE_ROTATION, STICKER_COORDS } from '../core/cubeState';
import { FACE_META, type Face, type Move } from '../core/cubeTypes';

export interface ActiveAnimation {
  id: number;
  move: Move;
  durationMs: number;
}

interface Cube3DProps {
  state: Face[];
  /** Currently animating move; viewer animates from `state` by `move`, then calls `onAnimationEnd` */
  activeAnimation?: ActiveAnimation | null;
  onAnimationEnd?: (animId: number) => void;
  /** Optional move to preview with a glowing 3D directional arrow on the target face */
  hintMove?: Move | null;
  /** Optional target face to gently rotate the camera toward */
  focusFace?: Face | null;
  /** Increment to snap camera back to standard front-top-right isometric view */
  resetCameraSignal?: number;
  height?: number | string;
}

// Create a crisp rounded-square sticker texture once per color
const stickerTextures = new Map<Face, THREE.CanvasTexture>();
function getStickerTexture(face: Face): THREE.CanvasTexture {
  const existing = stickerTextures.get(face);
  if (existing) return existing;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Dark bezel background
  ctx.fillStyle = '#0e111a';
  ctx.fillRect(0, 0, size, size);

  // Rounded glossy sticker
  const pad = 16;
  const radius = 34;
  const w = size - pad * 2;
  const h = size - pad * 2;

  ctx.beginPath();
  ctx.moveTo(pad + radius, pad);
  ctx.lineTo(pad + w - radius, pad);
  ctx.quadraticCurveTo(pad + w, pad, pad + w, pad + radius);
  ctx.lineTo(pad + w, pad + h - radius);
  ctx.quadraticCurveTo(pad + w, pad + h, pad + w - radius, pad + h);
  ctx.lineTo(pad + radius, pad + h);
  ctx.quadraticCurveTo(pad, pad + h, pad, pad + h - radius);
  ctx.lineTo(pad, pad + radius);
  ctx.quadraticCurveTo(pad, pad, pad + radius, pad);
  ctx.closePath();

  ctx.fillStyle = FACE_META[face].hex;
  ctx.fill();

  // Subtle top highlight sheen for speedcube look
  const grad = ctx.createLinearGradient(pad, pad, pad, pad + h);
  grad.addColorStop(0, 'rgba(255,255,255,0.22)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.03)');
  grad.addColorStop(1, 'rgba(0,0,0,0.14)');
  ctx.fillStyle = grad;
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  stickerTextures.set(face, tex);
  return tex;
}

const DEFAULT_THETA = 0.62; // slight right
const DEFAULT_PHI = 1.12;   // slightly above

const FACE_CAMERA_ANGLES: Record<Face, { theta: number; phi: number }> = {
  F: { theta: 0.48, phi: 1.2 },
  R: { theta: 1.15, phi: 1.18 },
  B: { theta: 2.65, phi: 1.2 },
  L: { theta: -1.15, phi: 1.18 },
  U: { theta: 0.45, phi: 0.48 },
  D: { theta: 0.45, phi: 2.38 },
};

/** Build a curved 3D arrow indicator floating just outside the target face */
function createHintArrowGroup(move: Move): THREE.Group {
  const face = move[0] as Face;
  const suffix = move.slice(1);
  const turns = suffix === "'" ? -1 : suffix === '2' ? 2 : 1;
  const { axis, layer, cwDir } = FACE_ROTATION[face];

  const group = new THREE.Group();
  const isClockwise = turns >= 1;
  const radius = 1.16;
  const arcSpan = turns === 2 ? Math.PI * 1.15 : Math.PI * 0.68;

  // Construct curved arc in local XY plane (Z = outward normal)
  // Looking from +Z down toward 0: clockwise means decreasing angle (negative Z rotation)
  const dirSign = isClockwise ? -1 : 1;
  const startAngle = isClockwise ? Math.PI * 0.85 : Math.PI * 0.15;
  const points: THREE.Vector3[] = [];
  const segs = 28;
  for (let i = 0; i <= segs; i++) {
    const a = startAngle + (arcSpan * i * dirSign) / segs;
    points.push(new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, 0));
  }

  const curve = new THREE.CatmullRomCurve3(points);
  const tubeGeo = new THREE.TubeGeometry(curve, 32, 0.068, 12, false);
  const arrowMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.85,
    roughness: 0.25,
    metalness: 0.1,
  });
  const tubeMesh = new THREE.Mesh(tubeGeo, arrowMat);
  group.add(tubeMesh);

  // Arrowhead cone at the end of the arc
  const endPt = points[points.length - 1];
  const prevPt = points[points.length - 2];
  const tangent = new THREE.Vector3().subVectors(endPt, prevPt).normalize();
  const coneGeo = new THREE.ConeGeometry(0.17, 0.36, 16);
  const coneMesh = new THREE.Mesh(coneGeo, arrowMat);
  coneMesh.position.copy(endPt);
  coneMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent);
  group.add(coneMesh);

  // Subtle glowing layer highlight frame around the rotating layer
  const ringGeo = new THREE.RingGeometry(1.52, 1.62, 4);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.45,
  });
  const ringMesh = new THREE.Mesh(ringGeo, ringMat);
  ringMesh.rotation.z = Math.PI / 4;
  ringMesh.position.z = -0.06;
  group.add(ringMesh);

  // Orient local +Z to the face's outward normal and offset outside the cube
  const normal = new THREE.Vector3(
    axis === 'x' ? layer : 0,
    axis === 'y' ? layer : 0,
    axis === 'z' ? layer : 0,
  );
  // Check consistency: local +Z aligned to outward normal means cwDir=-1 for +axis and +1 for -axis
  // Both correspond to rotating clockwise when looking along -normal!
  void cwDir;
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
  group.quaternion.copy(quat);
  group.position.copy(normal.clone().multiplyScalar(1.68));

  return group;
}

export function Cube3D({
  state,
  activeAnimation = null,
  onAnimationEnd,
  hintMove = null,
  focusFace = null,
  resetCameraSignal = 0,
  height = 290,
}: Cube3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onAnimationEndRef = useRef(onAnimationEnd);
  onAnimationEndRef.current = onAnimationEnd;

  // Refs shared with the animation loop
  const sceneRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    cubeRoot: THREE.Group;
    pivot: THREE.Group;
    cubies: Map<string, { mesh: THREE.Mesh; pos: [number, number, number] }>;
    stickerMeshes: Map<number, THREE.Mesh>;
    hintGroup: THREE.Group | null;
    theta: number;
    phi: number;
    targetTheta: number;
    targetPhi: number;
    radius: number;
    anim: {
      id: number;
      move: Move;
      axis: 'x' | 'y' | 'z';
      totalAngle: number;
      startTime: number;
      durationMs: number;
      movedCubies: THREE.Mesh[];
    } | null;
  } | null>(null);

  // Helper to paint all 54 stickers from a Face[] state
  const paintStickers = (cubeState: Face[]) => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    for (let i = 0; i < 54; i++) {
      const mesh = ctx.stickerMeshes.get(i);
      if (!mesh) continue;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      const tex = getStickerTexture(cubeState[i]);
      if (mat.map !== tex) {
        mat.map = tex;
        mat.needsUpdate = true;
      }
    }
  };

  // Helper to reset cubie positions/rotations back to the integer grid
  const resetCubieTransforms = () => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.pivot.rotation.set(0, 0, 0);
    for (const entry of ctx.cubies.values()) {
      if (entry.mesh.parent !== ctx.cubeRoot) {
        ctx.cubeRoot.add(entry.mesh);
      }
      entry.mesh.position.set(entry.pos[0] * 1.02, entry.pos[1] * 1.02, entry.pos[2] * 1.02);
      entry.mesh.rotation.set(0, 0, 0);
    }
  };

  // Initialize Three.js scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 320;
    const h = container.clientHeight || 290;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, width / h, 0.1, 100);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, h);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Balanced studio lighting
    scene.add(new THREE.AmbientLight(0xffffff, 1.35));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.3);
    keyLight.position.set(6, 9, 8);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    fillLight.position.set(-7, -4, -6);
    scene.add(fillLight);

    const cubeRoot = new THREE.Group();
    scene.add(cubeRoot);

    const pivot = new THREE.Group();
    cubeRoot.add(pivot);

    // Build 27 cubies
    const cubieGeo = new THREE.BoxGeometry(0.96, 0.96, 0.96);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x0d1018,
      roughness: 0.42,
      metalness: 0.12,
    });
    const stickerGeo = new THREE.PlaneGeometry(0.9, 0.9);

    const cubies = new Map<string, { mesh: THREE.Mesh; pos: [number, number, number] }>();
    for (let x = -1; x <= 1; x++) {
      for (let y = -1; y <= 1; y++) {
        for (let z = -1; z <= 1; z++) {
          const mesh = new THREE.Mesh(cubieGeo, bodyMat);
          mesh.position.set(x * 1.02, y * 1.02, z * 1.02);
          cubeRoot.add(mesh);
          cubies.set(`${x},${y},${z}`, { mesh, pos: [x, y, z] });
        }
      }
    }

    // Attach 54 sticker planes directly onto their owning cubie mesh
    const stickerMeshes = new Map<number, THREE.Mesh>();
    const zAxis = new THREE.Vector3(0, 0, 1);
    for (const s of STICKER_COORDS) {
      const owner = cubies.get(s.pos.join(','));
      if (!owner) continue;
      const mat = new THREE.MeshStandardMaterial({
        map: getStickerTexture(s.face),
        roughness: 0.28,
        metalness: 0.04,
      });
      const plane = new THREE.Mesh(stickerGeo, mat);
      const n = new THREE.Vector3(s.normal[0], s.normal[1], s.normal[2]);
      plane.position.copy(n.clone().multiplyScalar(0.486));
      if (n.z === -1) {
        plane.rotation.y = Math.PI;
      } else {
        plane.quaternion.setFromUnitVectors(zAxis, n);
      }
      owner.mesh.add(plane);
      stickerMeshes.set(s.index, plane);
    }

    const ctx = {
      scene,
      camera,
      renderer,
      cubeRoot,
      pivot,
      cubies,
      stickerMeshes,
      hintGroup: null as THREE.Group | null,
      theta: DEFAULT_THETA,
      phi: DEFAULT_PHI,
      targetTheta: DEFAULT_THETA,
      targetPhi: DEFAULT_PHI,
      radius: 7.4,
      anim: null as NonNullable<typeof sceneRef.current>['anim'],
    };
    sceneRef.current = ctx;

    // Initial paint
    paintStickers(state);

    // Pointer / Touch orbit controls
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      renderer.domElement.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      ctx.targetTheta -= dx * 0.0095;
      ctx.targetPhi = Math.max(0.28, Math.min(Math.PI - 0.28, ctx.targetPhi - dy * 0.0095));
    };

    const onPointerUp = (e: PointerEvent) => {
      dragging = false;
      if (renderer.domElement.hasPointerCapture(e.pointerId)) {
        renderer.domElement.releasePointerCapture(e.pointerId);
      }
    };

    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.style.cursor = 'grab';
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);

    // Responsive resize observer
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(1, entry.contentRect.width);
        const rh = Math.max(1, entry.contentRect.height);
        camera.aspect = w / rh;
        camera.updateProjectionMatrix();
        renderer.setSize(w, rh);
      }
    });
    resizeObserver.observe(container);

    // Main render loop
    let rafId = 0;
    const renderLoop = (now: number) => {
      rafId = requestAnimationFrame(renderLoop);

      // Smooth orbit damping
      ctx.theta += (ctx.targetTheta - ctx.theta) * 0.16;
      ctx.phi += (ctx.targetPhi - ctx.phi) * 0.16;

      camera.position.set(
        ctx.radius * Math.sin(ctx.phi) * Math.sin(ctx.theta),
        ctx.radius * Math.cos(ctx.phi),
        ctx.radius * Math.sin(ctx.phi) * Math.cos(ctx.theta),
      );
      camera.lookAt(0, 0, 0);

      // Gentle pulse for the 3D hint arrow
      if (ctx.hintGroup) {
        const s = 1 + Math.sin(now * 0.0055) * 0.045;
        ctx.hintGroup.scale.set(s, s, 1);
      }

      // Layer turn animation
      if (ctx.anim) {
        const elapsed = now - ctx.anim.startTime;
        const t = Math.min(1, elapsed / ctx.anim.durationMs);
        // Smooth cubic ease-in-out
        const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        ctx.pivot.rotation[ctx.anim.axis] = ctx.anim.totalAngle * eased;

        if (t >= 1) {
          const finishedId = ctx.anim.id;
          ctx.anim = null;
          resetCubieTransforms();
          onAnimationEndRef.current?.(finishedId);
        }
      }

      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(renderLoop);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      cubieGeo.dispose();
      bodyMat.dispose();
      stickerGeo.dispose();
      renderer.dispose();
      sceneRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update stickers whenever state changes
  useEffect(() => {
    if (!sceneRef.current) return;
    if (!sceneRef.current.anim) {
      resetCubieTransforms();
    }
    paintStickers(state);
  }, [state]);

  // Trigger layer turn animation when activeAnimation changes
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    if (!activeAnimation) {
      if (ctx.anim) {
        ctx.anim = null;
        resetCubieTransforms();
        paintStickers(state);
      }
      return;
    }

    // Prepare clean base state before starting animation
    resetCubieTransforms();
    paintStickers(state);

    const face = activeAnimation.move[0] as Face;
    const suffix = activeAnimation.move.slice(1);
    const turns = suffix === "'" ? -1 : suffix === '2' ? 2 : 1;
    const { axis, layer, cwDir } = FACE_ROTATION[face];
    const axisIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;

    const movedCubies: THREE.Mesh[] = [];
    for (const entry of ctx.cubies.values()) {
      if (entry.pos[axisIdx] === layer) {
        ctx.pivot.add(entry.mesh);
        movedCubies.push(entry.mesh);
      }
    }

    ctx.anim = {
      id: activeAnimation.id,
      move: activeAnimation.move,
      axis,
      totalAngle: cwDir * turns * (Math.PI / 2),
      startTime: performance.now(),
      durationMs: activeAnimation.durationMs,
      movedCubies,
    };
  }, [activeAnimation, state]);

  // Update 3D directional arrow indicator for hintMove
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    if (ctx.hintGroup) {
      ctx.cubeRoot.remove(ctx.hintGroup);
      ctx.hintGroup = null;
    }

    if (hintMove && !activeAnimation) {
      const group = createHintArrowGroup(hintMove);
      ctx.cubeRoot.add(group);
      ctx.hintGroup = group;
    }
  }, [hintMove, activeAnimation]);

  // Smoothly focus camera on a face when requested
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx || !focusFace) return;
    const target = FACE_CAMERA_ANGLES[focusFace];
    ctx.targetTheta = target.theta;
    ctx.targetPhi = target.phi;
  }, [focusFace]);

  // Reset camera to default isometric angle
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx || resetCameraSignal === 0) return;
    ctx.targetTheta = DEFAULT_THETA;
    ctx.targetPhi = DEFAULT_PHI;
  }, [resetCameraSignal]);

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        height: typeof height === 'number' ? `${height}px` : height,
        position: 'relative',
        overflow: 'hidden',
        userSelect: 'none',
      }}
    />
  );
}
