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
  /** Optional move to preview with glowing front-visible 3D arrow + layer highlight */
  hintMove?: Move | null;
  /** Optional target face to gently rotate the camera toward (used in Edit mode) */
  focusFace?: Face | null;
  /** Keep camera steady on the Front face (White top, Green front) and prevent accidental rotation */
  lockedFrontView?: boolean;
  /** Increment to snap camera back to standard front view */
  resetCameraSignal?: number;
  height?: number | string;
}

const stickerTextures = new Map<Face, THREE.CanvasTexture>();
function getStickerTexture(face: Face): THREE.CanvasTexture {
  const existing = stickerTextures.get(face);
  if (existing) return existing;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0e111a';
  ctx.fillRect(0, 0, size, size);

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

// Steady front-focused angle: clearly shows all 9 Front stickers + clear view of Top & Right + Back arrow
const LOCKED_FRONT_THETA = 0.24;
const LOCKED_FRONT_PHI = 1.16;

// Free isometric angle
const DEFAULT_THETA = 0.56;
const DEFAULT_PHI = 1.14;

const FACE_CAMERA_ANGLES: Record<Face, { theta: number; phi: number }> = {
  F: { theta: 0.34, phi: 1.22 },
  R: { theta: 1.15, phi: 1.18 },
  B: { theta: 2.65, phi: 1.2 },
  L: { theta: -1.15, phi: 1.18 },
  U: { theta: 0.38, phi: 0.48 },
  D: { theta: 0.38, phi: 2.38 },
};

/** Helper to build a thick glowing 3D arrow along a list of 3D points */
function addArrowMesh(
  group: THREE.Group,
  points: THREE.Vector3[],
  material: THREE.MeshStandardMaterial,
  radius = 0.075,
) {
  const curve = new THREE.CatmullRomCurve3(points);
  const tubeGeo = new THREE.TubeGeometry(curve, 24, radius, 12, false);
  group.add(new THREE.Mesh(tubeGeo, material));

  const endPt = points[points.length - 1];
  const prevPt = points[points.length - 2];
  const tangent = new THREE.Vector3().subVectors(endPt, prevPt).normalize();
  const coneGeo = new THREE.ConeGeometry(radius * 2.45, radius * 5.2, 16);
  const coneMesh = new THREE.Mesh(coneGeo, material);
  coneMesh.position.copy(endPt);
  coneMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent);
  group.add(coneMesh);
}

/**
 * Build a glowing 3D arrow indicator ALWAYS VISIBLE FROM THE STEADY FRONT VIEW!
 * Never hides arrows behind L, D, or B faces — every arrow sits directly on the visible front/top edge
 * of the turning layer, plus a glowing slice frame wrapping that exact layer.
 */
function createFrontVisibleHintGroup(move: Move): THREE.Group {
  const face = move[0] as Face;
  const suffix = move.slice(1);
  const isPrime = suffix === "'";
  const isDouble = suffix === '2';

  const group = new THREE.Group();
  const arrowColor = isDouble ? 0xfacc15 : 0x38bdf8;
  const emissiveColor = isDouble ? 0xeab308 : 0x0ea5e9;

  const arrowMat = new THREE.MeshStandardMaterial({
    color: arrowColor,
    emissive: emissiveColor,
    emissiveIntensity: 0.9,
    roughness: 0.22,
    metalness: 0.1,
  });

  // Glowing bounding slice frame around the moving layer (always clearly shows WHICH slice turns)
  const { axis, layer } = FACE_ROTATION[face];
  const frameGeo = new THREE.BoxGeometry(
    axis === 'x' ? 1.06 : 3.16,
    axis === 'y' ? 1.06 : 3.16,
    axis === 'z' ? 1.06 : 3.16,
  );
  const edges = new THREE.EdgesGeometry(frameGeo);
  const lineMat = new THREE.LineBasicMaterial({
    color: arrowColor,
    transparent: true,
    opacity: 0.9,
  });
  const frameLines = new THREE.LineSegments(edges, lineMat);
  if (axis === 'x') frameLines.position.x = layer * 1.02;
  if (axis === 'y') frameLines.position.y = layer * 1.02;
  if (axis === 'z') frameLines.position.z = layer * 1.02;
  group.add(frameLines);

  const zFront = 1.72; // comfortably in front of the Front face

  if (face === 'U' || face === 'D') {
    const y = face === 'U' ? 1.02 : -1.02;
    // U = left (<-), U' = right (->); D = right (->), D' = left (<-)
    const goRight = face === 'U' ? isPrime : !isPrime;
    const xStart = goRight ? -1.15 : 1.15;
    const xEnd = goRight ? 1.15 : -1.15;
    const mid = (xStart + xEnd) / 2;
    addArrowMesh(
      group,
      [
        new THREE.Vector3(xStart, y, zFront),
        new THREE.Vector3(mid, y, zFront + 0.08),
        new THREE.Vector3(xEnd, y, zFront),
      ],
      arrowMat,
    );
    if (isDouble) {
      // Second arrow slightly offset along Y to signal 2 turns (180 deg)
      const yOff = face === 'U' ? y - 0.28 : y + 0.28;
      addArrowMesh(
        group,
        [
          new THREE.Vector3(xStart * 0.85, yOff, zFront),
          new THREE.Vector3(mid, yOff, zFront + 0.06),
          new THREE.Vector3(xEnd * 0.85, yOff, zFront),
        ],
        arrowMat,
        0.055,
      );
    }
  } else if (face === 'R' || face === 'L') {
    const x = face === 'R' ? 1.02 : -1.02;
    // R = up (^), R' = down (v); L = down (v), L' = up (^)
    const goUp = face === 'R' ? !isPrime : isPrime;
    const yStart = goUp ? -1.15 : 1.15;
    const yEnd = goUp ? 1.15 : -1.15;
    const mid = (yStart + yEnd) / 2;
    addArrowMesh(
      group,
      [
        new THREE.Vector3(x, yStart, zFront),
        new THREE.Vector3(x, mid, zFront + 0.08),
        new THREE.Vector3(x, yEnd, zFront),
      ],
      arrowMat,
    );
    if (isDouble) {
      const xOff = face === 'R' ? x - 0.28 : x + 0.28;
      addArrowMesh(
        group,
        [
          new THREE.Vector3(xOff, yStart * 0.85, zFront),
          new THREE.Vector3(xOff, mid, zFront + 0.06),
          new THREE.Vector3(xOff, yEnd * 0.85, zFront),
        ],
        arrowMat,
        0.055,
      );
    }
  } else if (face === 'F') {
    // Circular arc directly on the Front face
    const goCW = !isPrime;
    const dirSign = goCW ? -1 : 1;
    const startAngle = goCW ? Math.PI * 0.82 : Math.PI * 0.18;
    const span = isDouble ? Math.PI * 1.15 : Math.PI * 0.68;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 24; i++) {
      const a = startAngle + (span * i * dirSign) / 24;
      pts.push(new THREE.Vector3(Math.cos(a) * 1.12, Math.sin(a) * 1.12, zFront));
    }
    addArrowMesh(group, pts, arrowMat);
  } else {
    // B (Back slice): draw a highly visible curved arrow rising right above the TOP edge of the Back slice!
    // Looking from Front: B moves top-back to LEFT (<-), B' moves top-back to RIGHT (->)
    const goLeft = !isPrime;
    const xStart = goLeft ? 1.18 : -1.18;
    const xEnd = goLeft ? -1.18 : 1.18;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 18; i++) {
      const t = i / 18;
      const x = xStart + (xEnd - xStart) * t;
      const arch = Math.sin(t * Math.PI) * 0.34;
      pts.push(new THREE.Vector3(x, 1.72 + arch, -1.02));
    }
    addArrowMesh(group, pts, arrowMat, 0.08);
    if (isDouble) {
      const pts2 = pts.map((p) => new THREE.Vector3(p.x * 0.85, p.y + 0.28, p.z));
      addArrowMesh(group, pts2, arrowMat, 0.055);
    }
  }

  return group;
}

export function Cube3D({
  state,
  activeAnimation = null,
  onAnimationEnd,
  hintMove = null,
  focusFace = null,
  lockedFrontView = false,
  resetCameraSignal = 0,
  height = 290,
}: Cube3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onAnimationEndRef = useRef(onAnimationEnd);
  onAnimationEndRef.current = onAnimationEnd;
  const lockedRef = useRef(lockedFrontView);
  lockedRef.current = lockedFrontView;

  const sceneRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    cubeRoot: THREE.Group;
    pivot: THREE.Group;
    cubies: Map<string, { mesh: THREE.Mesh; pos: [number, number, number] }>;
    stickerMeshes: Map<number, { mesh: THREE.Mesh; pos: [number, number, number] }>;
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
    } | null;
  } | null>(null);

  const paintStickers = (cubeState: Face[], highlightMove: Move | null) => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    const activeSpec = highlightMove ? FACE_ROTATION[highlightMove[0] as Face] : null;
    const axisIdx: 0 | 1 | 2 | null = activeSpec
      ? activeSpec.axis === 'x'
        ? 0
        : activeSpec.axis === 'y'
          ? 1
          : 2
      : null;

    for (let i = 0; i < 54; i++) {
      const entry = ctx.stickerMeshes.get(i);
      if (!entry) continue;
      const mat = entry.mesh.material as THREE.MeshStandardMaterial;
      const tex = getStickerTexture(cubeState[i]);
      if (mat.map !== tex) {
        mat.map = tex;
        mat.needsUpdate = true;
      }

      // Dim non-moving layers slightly when highlighting a move so the active slice pops!
      if (activeSpec && axisIdx !== null) {
        const inActiveLayer = entry.pos[axisIdx] === activeSpec.layer;
        mat.color.setScalar(inActiveLayer ? 1.0 : 0.42);
      } else {
        mat.color.setScalar(1.0);
      }
    }
  };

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

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, h);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 1.4));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.3);
    keyLight.position.set(5, 8, 9);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
    fillLight.position.set(-7, -4, -6);
    scene.add(fillLight);

    const cubeRoot = new THREE.Group();
    scene.add(cubeRoot);

    const pivot = new THREE.Group();
    cubeRoot.add(pivot);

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

    const stickerMeshes = new Map<number, { mesh: THREE.Mesh; pos: [number, number, number] }>();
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
      stickerMeshes.set(s.index, { mesh: plane, pos: s.pos });
    }

    const initTheta = lockedFrontView ? LOCKED_FRONT_THETA : DEFAULT_THETA;
    const initPhi = lockedFrontView ? LOCKED_FRONT_PHI : DEFAULT_PHI;

    const ctx = {
      scene,
      camera,
      renderer,
      cubeRoot,
      pivot,
      cubies,
      stickerMeshes,
      hintGroup: null as THREE.Group | null,
      theta: initTheta,
      phi: initPhi,
      targetTheta: initTheta,
      targetPhi: initPhi,
      radius: 8.5,
      anim: null as NonNullable<typeof sceneRef.current>['anim'],
    };
    sceneRef.current = ctx;

    paintStickers(state, hintMove);

    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const onPointerDown = (e: PointerEvent) => {
      if (lockedRef.current) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      renderer.domElement.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging || lockedRef.current) return;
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

    renderer.domElement.style.touchAction = lockedFrontView ? 'pan-y' : 'none';
    renderer.domElement.style.cursor = lockedFrontView ? 'default' : 'grab';
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);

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

    let rafId = 0;
    const renderLoop = (now: number) => {
      rafId = requestAnimationFrame(renderLoop);

      ctx.theta += (ctx.targetTheta - ctx.theta) * 0.16;
      ctx.phi += (ctx.targetPhi - ctx.phi) * 0.16;

      camera.position.set(
        ctx.radius * Math.sin(ctx.phi) * Math.sin(ctx.theta),
        ctx.radius * Math.cos(ctx.phi),
        ctx.radius * Math.sin(ctx.phi) * Math.cos(ctx.theta),
      );
      camera.lookAt(0, 0, 0);

      if (ctx.hintGroup) {
        const s = 1 + Math.sin(now * 0.006) * 0.035;
        ctx.hintGroup.scale.set(s, s, s);
      }

      if (ctx.anim) {
        const elapsed = now - ctx.anim.startTime;
        const t = Math.min(1, elapsed / ctx.anim.durationMs);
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

  // Update lock state & camera snap
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.renderer.domElement.style.touchAction = lockedFrontView ? 'pan-y' : 'none';
    ctx.renderer.domElement.style.cursor = lockedFrontView ? 'default' : 'grab';
    if (lockedFrontView) {
      ctx.targetTheta = LOCKED_FRONT_THETA;
      ctx.targetPhi = LOCKED_FRONT_PHI;
    }
  }, [lockedFrontView]);

  // Repaint stickers & active-layer dimming whenever state or hint changes
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    if (!ctx.anim) {
      resetCubieTransforms();
    }
    const highlight = activeAnimation ? activeAnimation.move : hintMove;
    paintStickers(state, highlight);
  }, [state, hintMove, activeAnimation]);

  // Trigger layer turn animation
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    if (!activeAnimation) {
      if (ctx.anim) {
        ctx.anim = null;
        resetCubieTransforms();
        paintStickers(state, hintMove);
      }
      return;
    }

    resetCubieTransforms();
    paintStickers(state, activeAnimation.move);

    const face = activeAnimation.move[0] as Face;
    const suffix = activeAnimation.move.slice(1);
    const turns = suffix === "'" ? -1 : suffix === '2' ? 2 : 1;
    const { axis, layer, cwDir } = FACE_ROTATION[face];
    const axisIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;

    for (const entry of ctx.cubies.values()) {
      if (entry.pos[axisIdx] === layer) {
        ctx.pivot.add(entry.mesh);
      }
    }

    ctx.anim = {
      id: activeAnimation.id,
      move: activeAnimation.move,
      axis,
      totalAngle: cwDir * turns * (Math.PI / 2),
      startTime: performance.now(),
      durationMs: activeAnimation.durationMs,
    };
  }, [activeAnimation, state, hintMove]);

  // Update front-visible 3D arrow indicator
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    if (ctx.hintGroup) {
      ctx.cubeRoot.remove(ctx.hintGroup);
      ctx.hintGroup = null;
    }

    if (hintMove && !activeAnimation) {
      const group = createFrontVisibleHintGroup(hintMove);
      ctx.cubeRoot.add(group);
      ctx.hintGroup = group;
    }
  }, [hintMove, activeAnimation]);

  // Smoothly focus camera on a face when requested (only when unlocked)
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx || !focusFace || lockedFrontView) return;
    const target = FACE_CAMERA_ANGLES[focusFace];
    ctx.targetTheta = target.theta;
    ctx.targetPhi = target.phi;
  }, [focusFace, lockedFrontView]);

  // Reset camera angle
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx || resetCameraSignal === 0) return;
    ctx.targetTheta = lockedFrontView ? LOCKED_FRONT_THETA : DEFAULT_THETA;
    ctx.targetPhi = lockedFrontView ? LOCKED_FRONT_PHI : DEFAULT_PHI;
  }, [resetCameraSignal, lockedFrontView]);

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
