import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

interface ZoneDef {
  id: string;
  title: string;
  shortLabel: string;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

interface SimBridge {
  state: {
    mode: string;
    minutes: number;
    player: { x: number; y: number; facing: number; moving: boolean; bob: number };
    targetMove: { x: number; y: number; autoZoneId: string | null } | null;
    activeZone: ZoneDef | null;
  };
  zones: ZoneDef[];
  assets: {
    charSource: string | null;
    charImgObj: HTMLImageElement | null;
    charReady: boolean;
    charHasAlpha: boolean;
  };
  WORLD_W: number;
  WORLD_H: number;
  getSettings: () => { hdMode: string; perfMode: boolean };
  interactWithZone?: (z: ZoneDef) => void;
  setTargetMove?: (x: number, y: number, autoZoneId: string | null) => void;
  isOverlayLocked?: () => boolean;
}

declare global {
  interface Window {
    __HANIF_SIM__?: SimBridge;
    __HANIF_3D__?: {
      enabled: boolean;
      setCameraPreset: (preset: 'chase' | 'iso' | 'top') => void;
      captureDataUrl: (type?: string, quality?: number) => string;
      refreshCharacterTexture: () => void;
      applyQuality: () => void;
    };
  }
}

const SCALE = 0.05;
const WORLD_W = 960;
const WORLD_H = 600;
const HALF_W = WORLD_W * 0.5;
const HALF_H = WORLD_H * 0.5;

function toX(wx: number): number {
  return (wx - HALF_W) * SCALE;
}
function toZ(wy: number): number {
  return (wy - HALF_H) * SCALE;
}
function fromX(x3: number): number {
  return x3 / SCALE + HALF_W;
}
function fromZ(z3: number): number {
  return z3 / SCALE + HALF_H;
}

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function makeCanvasTexture(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  repeatX = 1,
  repeatY = 1,
  maxAniso = 4,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function makeSignTexture(text: string, accent: string, maxAniso: number): THREE.CanvasTexture {
  return makeCanvasTexture(
    512,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.roundRect(12, 16, w - 24, h - 32, 22);
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 44px "Plus Jakarta Sans", "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, w / 2, h / 2 + 2);
    },
    1,
    1,
    maxAniso,
  );
}

function initScene3D() {
  const sim = window.__HANIF_SIM__;
  if (!sim) return;
  const S: SimBridge = sim;

  const container = document.getElementById('scene3dContainer');
  const canvas2d = document.getElementById('gameCanvas') as HTMLCanvasElement | null;
  if (!container) return;

  const isSoftwareGl = detectSoftwareGl();

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
  } catch {
    return;
  }

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setSize(window.innerWidth, window.innerHeight);
  container.appendChild(renderer.domElement);
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.touchAction = 'none';

  // Hide 2D canvas behind active 3D WebGL view
  if (canvas2d) {
    canvas2d.style.opacity = '0';
    canvas2d.style.pointerEvents = 'none';
  }

  const maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy(), isSoftwareGl ? 1 : 8);

  const scene = new THREE.Scene();
  const skyColor = new THREE.Color('#7ec2e6');
  scene.background = skyColor;
  const fog = new THREE.FogExp2('#9ad0eb', 0.011);
  scene.fog = fog;

  // Studio environment for metallic & clearcoat reflections
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.5, 220);
  camera.position.set(0, 18, 28);

  // Lighting rig
  const hemiLight = new THREE.HemisphereLight(0xbbe6ff, 0x4f6b3d, 0.78);
  hemiLight.position.set(0, 40, 0);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff1d6, 2.0);
  sunLight.position.set(22, 34, 18);
  sunLight.castShadow = !isSoftwareGl;
  sunLight.shadow.mapSize.width = isSoftwareGl ? 512 : 2048;
  sunLight.shadow.mapSize.height = isSoftwareGl ? 512 : 2048;
  sunLight.shadow.camera.near = 6;
  sunLight.shadow.camera.far = 95;
  sunLight.shadow.camera.left = -30;
  sunLight.shadow.camera.right = 30;
  sunLight.shadow.camera.top = 24;
  sunLight.shadow.camera.bottom = -24;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.02;
  scene.add(sunLight);

  const rimLight = new THREE.DirectionalLight(0x9bd2ff, 0.55);
  rimLight.position.set(-20, 14, -18);
  scene.add(rimLight);

  // Procedural HD PBR Textures
  const grassTex = makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#5a8e45';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 1800; i++) {
        const x = Math.random() * w;
        const y = Math.random() * h;
        const v = Math.random();
        ctx.fillStyle = v > 0.55 ? 'rgba(130, 184, 92, 0.35)' : 'rgba(54, 92, 42, 0.32)';
        ctx.fillRect(x, y, 2, 5);
      }
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      ctx.fillRect(0, 0, w / 2, h);
    },
    18,
    18,
    maxAniso,
  );

  const paverTex = makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#d8d0c2';
      ctx.fillRect(0, 0, w, h);
      const step = 64;
      for (let y = 0; y < h; y += step) {
        for (let x = 0; x < w; x += step) {
          const shift = (y / step) % 2 === 0 ? 0 : step / 2;
          ctx.fillStyle = ((x + y) / step) % 2 === 0 ? '#ded6c8' : '#d2c9b9';
          ctx.fillRect((x + shift) % w, y, step - 3, step - 3);
        }
      }
      for (let i = 0; i < 600; i++) {
        ctx.fillStyle = 'rgba(90,75,60,0.06)';
        ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
      }
    },
    6,
    8,
    maxAniso,
  );

  const woodTex = makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#a47148';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 8; i++) {
        ctx.fillStyle = i % 2 === 0 ? '#9c6644' : '#b08968';
        ctx.fillRect(0, i * 32, w, 30);
        ctx.fillStyle = 'rgba(60,34,16,0.22)';
        ctx.fillRect(0, i * 32 + 30, w, 2);
      }
    },
    2,
    2,
    maxAniso,
  );

  const tileTex = makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          ctx.fillStyle = (x + y) % 2 === 0 ? '#f1f5f9' : '#e2e8f0';
          ctx.fillRect(x * 64 + 2, y * 64 + 2, 60, 60);
        }
      }
    },
    3,
    2,
    maxAniso,
  );

  const awningTex = makeCanvasTexture(
    256,
    128,
    (ctx, w, h) => {
      const n = 6;
      const sw = w / n;
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = i % 2 === 0 ? '#ea580c' : '#fff7ed';
        ctx.fillRect(i * sw, 0, sw, h);
      }
    },
    1,
    1,
    maxAniso,
  );

  const roofTex = makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.fillStyle = '#b45338';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 32) {
        for (let x = 0; x < w; x += 32) {
          ctx.fillStyle = (x / 32 + y / 32) % 2 === 0 ? '#a6462c' : '#c05e41';
          ctx.beginPath();
          ctx.arc(x + 16, y + 16, 15, 0, Math.PI, false);
          ctx.fill();
        }
      }
    },
    2,
    2,
    maxAniso,
  );

  // Extended natural outdoor terrain (horizon-blended, zero void edges)
  const groundGeo = new THREE.PlaneGeometry(210, 210, 40, 40);
  groundGeo.rotateX(-Math.PI / 2);
  const posAttr = groundGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const gx = posAttr.getX(i);
    const gz = posAttr.getZ(i);
    const distEdge = Math.max(Math.abs(gx) - 27, Math.abs(gz) - 18, 0);
    if (distEdge > 0) {
      const h =
        Math.min(1, distEdge / 24) *
        (1.6 + Math.sin(gx * 0.08) * 1.1 + Math.cos(gz * 0.09) * 1.0);
      posAttr.setY(i, h);
    }
  }
  groundGeo.computeVertexNormals();
  const groundMat = new THREE.MeshStandardMaterial({
    map: grassTex,
    roughness: 0.92,
    metalness: 0.0,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.receiveShadow = true;
  scene.add(ground);

  // Invisible flat raycast plane for precise ground click-to-walk
  const clickPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(WORLD_W * SCALE, WORLD_H * SCALE).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  clickPlane.position.y = 0.02;
  scene.add(clickPlane);

  // Central paved courtyard roads (offset Y >= 0.04 to prevent Z-fighting)
  const paverMat = new THREE.MeshStandardMaterial({
    map: paverTex,
    roughness: 0.85,
    metalness: 0.02,
  });
  const roadNS = new THREE.Mesh(new THREE.BoxGeometry(17.4, 0.08, 25.0), paverMat);
  roadNS.position.set(0, 0.04, 0);
  roadNS.receiveShadow = true;
  scene.add(roadNS);

  const roadEW = new THREE.Mesh(new THREE.BoxGeometry(42.0, 0.08, 6.2), paverMat);
  roadEW.position.set(0, 0.042, 0);
  roadEW.receiveShadow = true;
  scene.add(roadEW);

  // Low Indonesian neighborhood garden wall perimeter with pillars
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xe6dfd3, roughness: 0.88, metalness: 0.0 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0x8b7e6d, roughness: 0.72, metalness: 0.05 });

  function addFenceSegment(x: number, z: number, w: number, d: number) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, 1.05, d), wallMat);
    wall.position.set(x, 0.525, z);
    wall.castShadow = !isSoftwareGl;
    wall.receiveShadow = true;
    scene.add(wall);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, 0.16, d + 0.16), capMat);
    cap.position.set(x, 1.13, z);
    cap.castShadow = !isSoftwareGl;
    scene.add(cap);
  }
  addFenceSegment(0, -15.2, 48.2, 0.5);
  addFenceSegment(0, 15.2, 48.2, 0.5);
  addFenceSegment(-24.2, 0, 0.5, 30.8);
  addFenceSegment(24.2, 0, 0.5, 30.8);

  // Corner pillars
  [
    [-24.2, -15.2],
    [24.2, -15.2],
    [-24.2, 15.2],
    [24.2, 15.2],
  ].forEach(([px, pz]) => {
    const pil = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.8, 0.95), wallMat);
    pil.position.set(px, 0.9, pz);
    pil.castShadow = !isSoftwareGl;
    scene.add(pil);
    const pCap = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.22, 1.18), capMat);
    pCap.position.set(px, 1.9, pz);
    scene.add(pCap);
  });

  // Glowing zone indicator rings & night lamp lights
  const zoneRings = new Map<string, THREE.Mesh>();
  const nightLights: THREE.PointLight[] = [];
  const lampBulbs: THREE.MeshStandardMaterial[] = [];

  function addStreetLamp(x: number, z: number) {
    const g = new THREE.Group();
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.72, roughness: 0.34 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.32, 0.3, 10), poleMat);
    base.position.y = 0.15;
    g.add(base);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 3.8, 8), poleMat);
    pole.position.y = 2.0;
    pole.castShadow = !isSoftwareGl;
    g.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.1, 0.1), poleMat);
    arm.position.set(0.32, 3.85, 0);
    g.add(arm);
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff7d6,
      emissive: 0xfde047,
      emissiveIntensity: 0.3,
      roughness: 0.2,
    });
    lampBulbs.push(bulbMat);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), bulbMat);
    bulb.position.set(0.62, 3.65, 0);
    g.add(bulb);
    g.position.set(x, 0, z);
    scene.add(g);

    const pt = new THREE.PointLight(0xffd27d, 0, 14, 1.8);
    pt.position.set(x + 0.62, 3.55, z);
    scene.add(pt);
    nightLights.push(pt);
  }
  addStreetLamp(-8.2, -3.8);
  addStreetLamp(7.6, -3.8);
  addStreetLamp(-8.2, 3.8);
  addStreetLamp(7.6, 3.8);

  // Build composite 3D interactive zones
  function addZoneRing(z: ZoneDef) {
    const cx = toX(z.x + z.w / 2);
    const cz = toZ(z.y + z.h / 2);
    const w3 = z.w * SCALE;
    const d3 = z.h * SCALE;
    const geo = new THREE.RingGeometry(0.42, 0.48, 4);
    geo.rotateX(-Math.PI / 2);
    geo.rotateY(Math.PI / 4);
    const borderMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(z.color),
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const frame = new THREE.Mesh(
      new THREE.PlaneGeometry(w3 + 0.24, d3 + 0.24).rotateX(-Math.PI / 2),
      borderMat,
    );
    frame.position.set(cx, 0.03, cz);
    scene.add(frame);
    zoneRings.set(z.id, frame);

    // Floating crisp zone sign board
    const signTex = makeSignTexture(z.title, z.color, maxAniso);
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(4.4, 1.1),
      new THREE.MeshBasicMaterial({ map: signTex, transparent: true }),
    );
    sign.position.set(cx, 4.35, cz - d3 * 0.45);
    scene.add(sign);
  }

  // 1. Kerja / Belajar (Top-Left)
  function buildWorkZone(z: ZoneDef) {
    const g = new THREE.Group();
    const cx = toX(z.x + z.w / 2);
    const cz = toZ(z.y + z.h / 2);
    const w3 = z.w * SCALE;
    const d3 = z.h * SCALE;

    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(w3, 0.16, d3),
      new THREE.MeshStandardMaterial({ map: tileTex, roughness: 0.45, metalness: 0.05 }),
    );
    floor.position.y = 0.08;
    floor.receiveShadow = true;
    g.add(floor);

    // Back wall + blue window
    const backWall = new THREE.Mesh(
      new THREE.BoxGeometry(w3, 3.2, 0.35),
      new THREE.MeshStandardMaterial({ color: 0xebe5dc, roughness: 0.85 }),
    );
    backWall.position.set(0, 1.6, -d3 / 2 + 0.18);
    backWall.castShadow = !isSoftwareGl;
    backWall.receiveShadow = true;
    g.add(backWall);

    const win = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 1.5, 0.12),
      new THREE.MeshPhysicalMaterial({ color: 0x7dd3fc, roughness: 0.08, metalness: 0.1, clearcoat: 1.0 }),
    );
    win.position.set(1.8, 1.9, -d3 / 2 + 0.38);
    g.add(win);

    // Sloped terracotta canopy roof
    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(w3 + 0.5, 0.24, d3 * 0.6),
      new THREE.MeshStandardMaterial({ map: roofTex, roughness: 0.72 }),
    );
    roof.position.set(0, 3.35, -d3 * 0.24);
    roof.rotation.x = 0.16;
    roof.castShadow = !isSoftwareGl;
    g.add(roof);

    // Study desk + legs
    const deskMat = new THREE.MeshStandardMaterial({ color: 0x7c4a21, roughness: 0.55 });
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.18, 2.0), deskMat);
    deskTop.position.set(-1.3, 1.35, -1.6);
    deskTop.castShadow = !isSoftwareGl;
    g.add(deskTop);
    [[-3.4, -2.35], [0.8, -2.35], [-3.4, -0.85], [0.8, -0.85]].forEach(([lx, lz]) => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.35, 0.16), deskMat);
      leg.position.set(lx, 0.675, lz);
      leg.castShadow = !isSoftwareGl;
      g.add(leg);
    });

    // Laptop
    const lapBase = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 0.08, 1.05),
      new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.75, roughness: 0.28 }),
    );
    lapBase.position.set(-1.3, 1.48, -1.5);
    g.add(lapBase);
    const lapScreen = new THREE.Mesh(
      new THREE.BoxGeometry(1.48, 0.95, 0.08),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, emissive: 0x38bdf8, emissiveIntensity: 0.55, roughness: 0.2 }),
    );
    lapScreen.position.set(-1.3, 1.94, -1.98);
    lapScreen.rotation.x = -0.16;
    g.add(lapScreen);

    // Chair
    const chairSeat = new THREE.Mesh(
      new THREE.CylinderGeometry(0.65, 0.65, 0.14, 16),
      new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.6 }),
    );
    chairSeat.position.set(-1.3, 0.85, 0.15);
    chairSeat.castShadow = !isSoftwareGl;
    g.add(chairSeat);
    const chairLeg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.1, 0.85, 10),
      new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.8, roughness: 0.3 }),
    );
    chairLeg.position.set(-1.3, 0.425, 0.15);
    g.add(chairLeg);

    // Stack of colorful books
    const b1 = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.22, 0.7), new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.7 }));
    b1.position.set(0.15, 1.55, -1.45);
    g.add(b1);
    const b2 = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.2, 0.62), new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.7 }));
    b2.position.set(0.12, 1.76, -1.45);
    b2.rotation.y = 0.22;
    g.add(b2);

    g.position.set(cx, 0, cz);
    scene.add(g);
    addZoneRing(z);
  }

  // 2. Warung Makan (Top-Right)
  function buildEatZone(z: ZoneDef) {
    const g = new THREE.Group();
    const cx = toX(z.x + z.w / 2);
    const cz = toZ(z.y + z.h / 2);
    const w3 = z.w * SCALE;
    const d3 = z.h * SCALE;

    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(w3, 0.16, d3),
      new THREE.MeshStandardMaterial({ color: 0xfde6c4, roughness: 0.7 }),
    );
    floor.position.y = 0.08;
    floor.receiveShadow = true;
    g.add(floor);

    // Corner posts + striped awning roof
    const postMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.75 });
    [[-w3 / 2 + 0.4, -d3 / 2 + 0.4], [w3 / 2 - 0.4, -d3 / 2 + 0.4], [-w3 / 2 + 0.4, d3 / 2 - 0.4], [w3 / 2 - 0.4, d3 / 2 - 0.4]].forEach(([px, pz]) => {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.2, 0.24), postMat);
      p.position.set(px, 1.6, pz);
      p.castShadow = !isSoftwareGl;
      g.add(p);
    });

    const awning = new THREE.Mesh(
      new THREE.BoxGeometry(w3 + 0.4, 0.22, d3 + 0.4),
      new THREE.MeshStandardMaterial({ map: awningTex, roughness: 0.65 }),
    );
    awning.position.set(0, 3.3, 0);
    awning.rotation.x = 0.08;
    awning.castShadow = !isSoftwareGl;
    g.add(awning);

    // Counter table
    const counter = new THREE.Mesh(
      new THREE.BoxGeometry(8.2, 1.35, 1.8),
      new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.62 }),
    );
    counter.position.set(0, 0.84, -1.6);
    counter.castShadow = !isSoftwareGl;
    counter.receiveShadow = true;
    g.add(counter);

    // Plates of Nasi Goreng & Iced Tea
    [-2.2, 0.0].forEach((ox) => {
      const plate = new THREE.Mesh(
        new THREE.CylinderGeometry(0.5, 0.42, 0.08, 16),
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.22 }),
      );
      plate.position.set(ox, 1.56, -1.55);
      g.add(plate);
      const food = new THREE.Mesh(
        new THREE.SphereGeometry(0.32, 12, 8),
        new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.8 }),
      );
      food.scale.set(1, 0.55, 1);
      food.position.set(ox, 1.63, -1.55);
      g.add(food);
    });

    const tea = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.19, 0.52, 12),
      new THREE.MeshPhysicalMaterial({ color: 0x92400e, roughness: 0.1, clearcoat: 1.0, transparent: true, opacity: 0.85 }),
    );
    tea.position.set(2.1, 1.78, -1.55);
    g.add(tea);

    // 3 blue plastic stools
    [-2.3, 0, 2.3].forEach((sx) => {
      const stool = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.5, 0.78, 12),
        new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4 }),
      );
      stool.position.set(sx, 0.55, 0.45);
      stool.castShadow = !isSoftwareGl;
      g.add(stool);
    });

    g.position.set(cx, 0, cz);
    scene.add(g);
    addZoneRing(z);
  }

  // 3. Kamar Tidur (Bottom-Left)
  function buildSleepZone(z: ZoneDef) {
    const g = new THREE.Group();
    const cx = toX(z.x + z.w / 2);
    const cz = toZ(z.y + z.h / 2);
    const w3 = z.w * SCALE;
    const d3 = z.h * SCALE;

    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(w3, 0.16, d3),
      new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.68 }),
    );
    floor.position.y = 0.08;
    floor.receiveShadow = true;
    g.add(floor);

    // Bed frame + mattress + blanket + pillow
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(5.2, 0.55, 4.1),
      new THREE.MeshStandardMaterial({ color: 0x5c371c, roughness: 0.72 }),
    );
    frame.position.set(-1.3, 0.44, -0.4);
    frame.castShadow = !isSoftwareGl;
    g.add(frame);

    const headboard = new THREE.Mesh(
      new THREE.BoxGeometry(5.2, 1.5, 0.3),
      new THREE.MeshStandardMaterial({ color: 0x4b2c16, roughness: 0.72 }),
    );
    headboard.position.set(-1.3, 1.0, -2.35);
    headboard.castShadow = !isSoftwareGl;
    g.add(headboard);

    const mattress = new THREE.Mesh(
      new THREE.BoxGeometry(4.8, 0.42, 3.7),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.88 }),
    );
    mattress.position.set(-1.3, 0.88, -0.4);
    g.add(mattress);

    const blanket = new THREE.Mesh(
      new THREE.BoxGeometry(4.86, 0.25, 2.3),
      new THREE.MeshStandardMaterial({ color: 0x7c3aed, roughness: 0.9 }),
    );
    blanket.position.set(-1.3, 1.12, 0.35);
    g.add(blanket);

    const pillow = new THREE.Mesh(
      new THREE.BoxGeometry(3.4, 0.3, 0.9),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.92 }),
    );
    pillow.position.set(-1.3, 1.22, -1.65);
    g.add(pillow);

    // Nightstand + glowing lamp
    const stand = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 1.05, 1.4),
      new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.65 }),
    );
    stand.position.set(2.9, 0.68, -1.4);
    stand.castShadow = !isSoftwareGl;
    g.add(stand);

    const shade = new THREE.Mesh(
      new THREE.ConeGeometry(0.55, 0.8, 12),
      new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xfacc15, emissiveIntensity: 0.4, roughness: 0.4 }),
    );
    shade.position.set(2.9, 1.75, -1.4);
    g.add(shade);

    g.position.set(cx, 0, cz);
    scene.add(g);
    addZoneRing(z);
  }

  // 4. Teras Hiburan (Bottom-Right)
  function buildFunZone(z: ZoneDef) {
    const g = new THREE.Group();
    const cx = toX(z.x + z.w / 2);
    const cz = toZ(z.y + z.h / 2);
    const w3 = z.w * SCALE;
    const d3 = z.h * SCALE;

    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(w3, 0.16, d3),
      new THREE.MeshStandardMaterial({ color: 0xd1fae5, roughness: 0.72 }),
    );
    floor.position.y = 0.08;
    floor.receiveShadow = true;
    g.add(floor);

    const rug = new THREE.Mesh(
      new THREE.BoxGeometry(7.8, 0.05, 4.4),
      new THREE.MeshStandardMaterial({ color: 0x059669, roughness: 0.96 }),
    );
    rug.position.set(0, 0.19, 0.1);
    g.add(rug);

    // Teal sofa + 3 cushions
    const sofaMat = new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.82 });
    const sofaBase = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.7, 1.9), sofaMat);
    sofaBase.position.set(0, 0.55, -1.4);
    sofaBase.castShadow = !isSoftwareGl;
    g.add(sofaBase);
    const sofaBack = new THREE.Mesh(new THREE.BoxGeometry(6.4, 1.25, 0.5), sofaMat);
    sofaBack.position.set(0, 1.25, -2.15);
    sofaBack.castShadow = !isSoftwareGl;
    g.add(sofaBack);

    const cushMat = new THREE.MeshStandardMaterial({ color: 0x5eead4, roughness: 0.9 });
    [-1.9, 0, 1.9].forEach((ox) => {
      const c = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.3, 1.2), cushMat);
      c.position.set(ox, 1.0, -1.3);
      g.add(c);
    });

    // TV Console
    const consoleMesh = new THREE.Mesh(
      new THREE.BoxGeometry(4.2, 0.65, 1.0),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 }),
    );
    consoleMesh.position.set(0, 0.52, 1.6);
    consoleMesh.castShadow = !isSoftwareGl;
    g.add(consoleMesh);

    const tv = new THREE.Mesh(
      new THREE.BoxGeometry(3.4, 1.4, 0.12),
      new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x38bdf8, emissiveIntensity: 0.5, roughness: 0.2 }),
    );
    tv.position.set(0, 1.55, 1.6);
    g.add(tv);

    g.position.set(cx, 0, cz);
    scene.add(g);
    addZoneRing(z);
  }

  S.zones.forEach((z) => {
    if (z.id === 'work') buildWorkZone(z);
    else if (z.id === 'eat') buildEatZone(z);
    else if (z.id === 'sleep') buildSleepZone(z);
    else if (z.id === 'fun') buildFunZone(z);
  });

  // Central Garden Fountain / Planter
  const fountain = new THREE.Group();
  const rim = new THREE.Mesh(
    new THREE.CylinderGeometry(2.5, 2.7, 0.65, 8),
    new THREE.MeshStandardMaterial({ color: 0xb4aa9a, roughness: 0.78 }),
  );
  rim.position.y = 0.325;
  rim.castShadow = !isSoftwareGl;
  rim.receiveShadow = true;
  fountain.add(rim);

  const water = new THREE.Mesh(
    new THREE.CylinderGeometry(2.05, 2.05, 0.12, 20),
    new THREE.MeshPhysicalMaterial({
      color: 0x38bdf8,
      roughness: 0.06,
      metalness: 0.05,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.88,
    }),
  );
  water.position.y = 0.62;
  fountain.add(water);

  const spout = new THREE.Mesh(
    new THREE.CylinderGeometry(0.24, 0.38, 1.35, 12),
    new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.45, metalness: 0.35 }),
  );
  spout.position.y = 0.82;
  spout.castShadow = !isSoftwareGl;
  fountain.add(spout);

  const spray = new THREE.Mesh(
    new THREE.SphereGeometry(0.32, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.72 }),
  );
  spray.position.y = 1.6;
  fountain.add(spray);

  fountain.position.set(0, 0, -0.4);
  scene.add(fountain);

  // Composite Red Indonesian Scooter (Beat-style, 10+ parts!)
  const scooter = new THREE.Group();
  const paintRed = new THREE.MeshPhysicalMaterial({
    color: 0xc81e1e,
    metalness: 0.55,
    roughness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.88 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.92, roughness: 0.18 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });

  [-1.3, 1.3].forEach((wx) => {
    const tire = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.16, 12, 22), tireMat);
    tire.position.set(wx, 0.6, 0);
    tire.castShadow = !isSoftwareGl;
    scooter.add(tire);
    const rimMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.18, 12), chromeMat);
    rimMesh.rotation.x = Math.PI / 2;
    rimMesh.position.set(wx, 0.6, 0);
    scooter.add(rimMesh);
  });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.55, 0.92), paintRed);
  chassis.position.set(-0.05, 0.95, 0);
  chassis.castShadow = !isSoftwareGl;
  scooter.add(chassis);

  const frontShield = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.35, 0.98), paintRed);
  frontShield.position.set(1.05, 1.48, 0);
  frontShield.rotation.z = -0.22;
  frontShield.castShadow = !isSoftwareGl;
  scooter.add(frontShield);

  const seat = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.26, 0.84), seatMat);
  seat.position.set(-0.52, 1.32, 0);
  scooter.add(seat);

  const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.55, 10), chromeMat);
  handlebar.rotation.x = Math.PI / 2;
  handlebar.position.set(0.95, 2.1, 0);
  scooter.add(handlebar);

  const headlight = new THREE.Mesh(
    new THREE.SphereGeometry(0.18, 10, 10),
    new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfef08a, emissiveIntensity: 0.45 }),
  );
  headlight.position.set(1.36, 1.65, 0);
  scooter.add(headlight);

  scooter.position.set(toX(480), 0, toZ(99));
  scene.add(scooter);

  // Tropical trees inside yard corners + lush InstancedMesh grove outside
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c3d2e, roughness: 0.92 });
  const leafMats = [
    new THREE.MeshStandardMaterial({ color: 0x2f6d31, roughness: 0.82 }),
    new THREE.MeshStandardMaterial({ color: 0x458b3c, roughness: 0.8 }),
  ];
  const animatedTrees: { group: THREE.Group; phase: number }[] = [];

  function addHeroTree(x: number, z: number, scale = 1, phase = 0) {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.44, 2.8, 9), trunkMat);
    trunk.position.y = 1.4;
    trunk.castShadow = !isSoftwareGl;
    g.add(trunk);

    const c1 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.75, 1), leafMats[0]);
    c1.position.set(0, 3.2, 0);
    c1.castShadow = !isSoftwareGl;
    g.add(c1);

    const c2 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.25, 1), leafMats[1]);
    c2.position.set(0.85, 3.55, 0.45);
    c2.castShadow = !isSoftwareGl;
    g.add(c2);

    const c3 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.15, 1), leafMats[1]);
    c3.position.set(-0.75, 3.45, -0.5);
    c3.castShadow = !isSoftwareGl;
    g.add(c3);

    g.scale.setScalar(scale);
    g.position.set(x, 0, z);
    scene.add(g);
    animatedTrees.push({ group: g, phase });
  }

  addHeroTree(-21.8, -12.8, 1.05, 0);
  addHeroTree(21.8, -12.8, 1.1, 1.1);
  addHeroTree(-21.8, 12.8, 0.96, 2.4);
  addHeroTree(21.8, 12.8, 1.02, 3.6);

  // Instanced background trees framing the neighborhood horizon
  const groveCount = 34;
  const instTrunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.42, 3.2, 6), trunkMat, groveCount);
  const instCrowns = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(2.1, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }),
    groveCount,
  );
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  for (let i = 0; i < groveCount; i++) {
    const ang = (Math.PI * 2 * i) / groveCount;
    const dist = 30 + (i % 3) * 8.5 + Math.sin(i * 3.1) * 2.5;
    const tx = Math.cos(ang) * dist;
    const tz = Math.sin(ang) * (dist * 0.78);
    const sc = 0.85 + (i % 5) * 0.14;
    dummy.position.set(tx, 1.6 * sc, tz);
    dummy.scale.set(sc, sc, sc);
    dummy.rotation.y = i * 1.1;
    dummy.updateMatrix();
    instTrunks.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tx, 3.9 * sc, tz);
    dummy.scale.set(sc * 1.05, sc * 0.92, sc * 1.05);
    dummy.updateMatrix();
    instCrowns.setMatrixAt(i, dummy.matrix);

    cTmp.setHSL(0.28 + (i % 4) * 0.015, 0.42, 0.28 + (i % 3) * 0.05);
    instCrowns.setColorAt(i, cTmp);
  }
  instTrunks.instanceMatrix.needsUpdate = true;
  instCrowns.instanceMatrix.needsUpdate = true;
  if (instCrowns.instanceColor) instCrowns.instanceColor.needsUpdate = true;
  instTrunks.computeBoundingSphere();
  instCrowns.computeBoundingSphere();
  scene.add(instTrunks);
  scene.add(instCrowns);

  // 3D Hanif Solihin Character Standee
  const playerGroup = new THREE.Group();
  const shadowDisc = new THREE.Mesh(
    new THREE.CircleGeometry(1.15, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.4, depthWrite: false }),
  );
  shadowDisc.position.y = 0.1;
  playerGroup.add(shadowDisc);

  const feetHalo = new THREE.Mesh(
    new THREE.RingGeometry(1.2, 1.48, 28).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
  );
  feetHalo.position.y = 0.12;
  feetHalo.visible = false;
  playerGroup.add(feetHalo);

  const standeeGeo = new THREE.PlaneGeometry(2.55, 3.3);
  const standeeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.55,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const standeeMesh = new THREE.Mesh(standeeGeo, standeeMat);
  standeeMesh.position.y = 1.78;
  standeeMesh.castShadow = !isSoftwareGl;
  playerGroup.add(standeeMesh);

  let charTex: THREE.CanvasTexture | null = null;
  function rebuildCharacterTexture() {
    const img = S.assets.charImgObj;
    if (!img || !S.assets.charReady) return;
    if (charTex) {
      charTex.dispose();
      charTex = null;
    }
    const tw = 384;
    const th = 496;
    const cv = document.createElement('canvas');
    cv.width = tw;
    cv.height = th;
    const c = cv.getContext('2d')!;
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.clearRect(0, 0, tw, th);

    if (S.assets.charHasAlpha) {
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      const ratio = Math.min(tw / iw, th / ih);
      const dw = iw * ratio;
      const dh = ih * ratio;
      c.drawImage(img, (tw - dw) / 2, th - dh, dw, dh);
      standeeMat.alphaTest = 0.35;
      standeeMat.transparent = true;
    } else {
      // Crisp framed rounded standee card for portrait photos
      c.save();
      c.beginPath();
      c.roundRect(10, 10, tw - 20, th - 20, 44);
      c.clip();
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      const boxW = tw - 20;
      const boxH = th - 20;
      const sc = Math.max(boxW / iw, boxH / ih);
      const sw = boxW / sc;
      const sh = boxH / sc;
      const sx = (iw - sw) / 2;
      const sy = Math.max(0, (ih - sh) * 0.14);
      c.drawImage(img, sx, sy, sw, sh, 10, 10, boxW, boxH);
      c.restore();

      c.strokeStyle = '#ffffff';
      c.lineWidth = 14;
      c.beginPath();
      c.roundRect(10, 10, tw - 20, th - 20, 44);
      c.stroke();
      standeeMat.alphaTest = 0.45;
      standeeMat.transparent = true;
    }
    charTex = new THREE.CanvasTexture(cv);
    charTex.colorSpace = THREE.SRGBColorSpace;
    charTex.anisotropy = maxAniso;
    charTex.needsUpdate = true;
    standeeMat.map = charTex;
    standeeMat.needsUpdate = true;
  }

  scene.add(playerGroup);

  // Move target ring marker in 3D
  const targetMarker = new THREE.Mesh(
    new THREE.RingGeometry(0.45, 0.72, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthWrite: false }),
  );
  targetMarker.position.y = 0.13;
  targetMarker.visible = false;
  scene.add(targetMarker);

  // Camera state & drag orbit
  let camPreset: 'chase' | 'iso' | 'top' = 'chase';
  let orbitYaw = 0;
  let zoomFactor = 1.0;
  let dragging = false;
  let dragMoved = false;
  let dragStartX = 0;
  let dragStartY = 0;

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const desiredCam = new THREE.Vector3();
  const desiredLook = new THREE.Vector3();
  const curLook = new THREE.Vector3(0, 1.2, 0);

  renderer.domElement.addEventListener('pointerdown', (e) => {
    if (S.state.mode !== 'PLAYING') return;
    dragging = true;
    dragMoved = false;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
  });

  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    if (Math.hypot(dx, dy) > 8) {
      dragMoved = true;
      orbitYaw -= dx * 0.005;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    const wasClick = !dragMoved;
    dragging = false;
    if (!wasClick || S.state.mode !== 'PLAYING') return;
    if (e.target !== renderer.domElement) return;

    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObject(clickPlane, false);
    if (hits.length > 0) {
      const pt = hits[0].point;
      const wx = THREE.MathUtils.clamp(fromX(pt.x), 42, WORLD_W - 42);
      const wy = THREE.MathUtils.clamp(fromZ(pt.z), 66, WORLD_H - 38);
      let zoneId: string | null = null;
      for (let i = 0; i < S.zones.length; i++) {
        const z = S.zones[i];
        if (wx >= z.x && wx <= z.x + z.w && wy >= z.y && wy <= z.y + z.h) {
          zoneId = z.id;
          break;
        }
      }
      S.state.targetMove = { x: wx, y: wy, autoZoneId: zoneId };
    }
  });

  renderer.domElement.addEventListener(
    'wheel',
    (e) => {
      if (S.state.mode !== 'PLAYING') return;
      e.preventDefault();
      zoomFactor = THREE.MathUtils.clamp(zoomFactor + (e.deltaY > 0 ? 0.08 : -0.08), 0.65, 1.55);
    },
    { passive: false },
  );

  function applyQuality() {
    const set = S.getSettings();
    const rawDpr = window.devicePixelRatio || 1;
    let targetDpr = Math.min(rawDpr, 2);
    if (isSoftwareGl) {
      targetDpr = 1;
    } else if (set.perfMode) {
      targetDpr = Math.min(rawDpr, 1.25);
    } else if (set.hdMode === 'standard') {
      targetDpr = 1;
    } else if (set.hdMode === 'hd-sharp') {
      targetDpr = Math.min(rawDpr, 2.25);
    } else {
      targetDpr = Math.min(rawDpr, 2);
    }
    renderer.setPixelRatio(targetDpr);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMappingExposure = set.hdMode === 'hd-sharp' ? 1.16 : 1.08;
    renderer.domElement.style.filter =
      set.hdMode === 'hd-sharp' ? 'contrast(1.06) saturate(1.08)' : 'none';
  }

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    applyQuality();
  });

  applyQuality();

  // Track character texture source changes automatically
  let lastCharImg: HTMLImageElement | null = null;
  let lastCharReady = false;

  // Main render loop with software-WebGL pacing guard
  const clock = new THREE.Clock();
  let elapsed = 0;

  function updateAtmosphere() {
    const h = (((S.state.minutes % 1440) + 1440) % 1440) / 60;
    let nightFactor = 0;
    if (h >= 16 && h < 18.5) {
      // Golden dusk
      const t = (h - 16) / 2.5;
      skyColor.set('#f59e0b').lerp(new THREE.Color('#3b4a78'), t);
      sunLight.color.set('#ffb86c');
      sunLight.intensity = THREE.MathUtils.lerp(1.9, 0.75, t);
      sunLight.position.set(-22, 16, 12);
      hemiLight.intensity = THREE.MathUtils.lerp(0.75, 0.45, t);
      nightFactor = t * 0.85;
    } else if (h >= 18.5 || h < 5.5) {
      skyColor.set('#0f1d38');
      sunLight.color.set('#8ec5fc');
      sunLight.intensity = 0.48;
      sunLight.position.set(-16, 26, -14);
      hemiLight.intensity = 0.36;
      nightFactor = 1.0;
    } else if (h >= 5.5 && h < 8.5) {
      const t = (h - 5.5) / 3;
      skyColor.set('#fde68a').lerp(new THREE.Color('#7ec2e6'), t);
      sunLight.color.set('#fff3d4');
      sunLight.intensity = THREE.MathUtils.lerp(1.4, 2.05, t);
      sunLight.position.set(24, 22 + t * 12, 16);
      hemiLight.intensity = 0.72;
      nightFactor = (1 - t) * 0.35;
    } else {
      skyColor.set('#7ec2e6');
      sunLight.color.set('#fff6e0');
      sunLight.intensity = 2.05;
      sunLight.position.set(20, 36, 18);
      hemiLight.intensity = 0.8;
      nightFactor = 0;
    }

    fog.color.copy(skyColor);
    for (let i = 0; i < nightLights.length; i++) {
      nightLights[i].intensity = nightFactor * 18;
    }
    for (let i = 0; i < lampBulbs.length; i++) {
      lampBulbs[i].emissiveIntensity = 0.25 + nightFactor * 1.4;
    }
  }

  function afterDraw(cb: () => void) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          window.setTimeout(cb, 80);
        }
      };
      window.setTimeout(poll, 5);
    } else {
      window.setTimeout(cb, 80);
    }
  }

  function tick() {
    const dt = Math.min(clock.getDelta(), 0.05);
    elapsed += dt;

    if (S.assets.charReady && (S.assets.charImgObj !== lastCharImg || !lastCharReady)) {
      lastCharImg = S.assets.charImgObj;
      lastCharReady = true;
      rebuildCharacterTexture();
    }

    const p = S.state.player;
    const px = toX(p.x);
    const pz = toZ(p.y);
    const bob = p.moving ? Math.abs(Math.sin(p.bob)) * 0.22 : Math.sin(p.bob) * 0.05;

    playerGroup.position.set(px, 0, pz);
    standeeMesh.position.y = 1.78 + bob;
    standeeMesh.scale.x = p.facing < 0 ? -1 : 1;
    // Billboard gently toward camera yaw so Hanif is always crisp & readable
    standeeMesh.lookAt(camera.position.x, standeeMesh.getWorldPosition(desiredLook).y, camera.position.z);
    if (p.facing < 0) standeeMesh.scale.x = -1;

    feetHalo.visible = Boolean(S.state.activeZone);

    if (S.state.targetMove) {
      targetMarker.visible = true;
      targetMarker.position.set(toX(S.state.targetMove.x), 0.13, toZ(S.state.targetMove.y));
      const sc = 0.9 + Math.sin(elapsed * 8) * 0.14;
      targetMarker.scale.set(sc, sc, 1);
    } else {
      targetMarker.visible = false;
    }

    // Highlight active zone frame
    zoneRings.forEach((mesh, id) => {
      const mat = mesh.material as THREE.MeshBasicMaterial;
      const isAct = S.state.activeZone?.id === id;
      mat.opacity = isAct ? 0.45 + Math.sin(elapsed * 6) * 0.15 : 0.22;
    });

    // Subtle living motion
    const perf = S.getSettings().perfMode;
    if (!perf) {
      animatedTrees.forEach((t) => {
        t.group.rotation.z = Math.sin(elapsed * 1.1 + t.phase) * 0.025;
      });
      spray.scale.setScalar(0.85 + Math.sin(elapsed * 6) * 0.18);
      spray.position.y = 1.56 + Math.sin(elapsed * 6) * 0.08;
    }

    updateAtmosphere();

    // Smooth camera presets following Hanif
    let dist = 19 * zoomFactor;
    let height = 14 * zoomFactor;
    if (camPreset === 'iso') {
      dist = 27 * zoomFactor;
      height = 20 * zoomFactor;
    } else if (camPreset === 'top') {
      dist = 10 * zoomFactor;
      height = 36 * zoomFactor;
    }
    const baseAngle = S.state.mode === 'MENU' ? elapsed * 0.14 : orbitYaw;
    const focusX = S.state.mode === 'MENU' ? 0 : px * 0.65;
    const focusZ = S.state.mode === 'MENU' ? 0 : pz * 0.65;

    desiredCam.set(
      focusX + Math.sin(baseAngle) * dist,
      height,
      focusZ + Math.cos(baseAngle) * dist,
    );
    desiredLook.set(focusX, 1.2, focusZ);

    camera.position.x = THREE.MathUtils.damp(camera.position.x, desiredCam.x, 4.5, dt);
    camera.position.y = THREE.MathUtils.damp(camera.position.y, desiredCam.y, 4.5, dt);
    camera.position.z = THREE.MathUtils.damp(camera.position.z, desiredCam.z, 4.5, dt);
    curLook.x = THREE.MathUtils.damp(curLook.x, desiredLook.x, 6, dt);
    curLook.y = THREE.MathUtils.damp(curLook.y, desiredLook.y, 6, dt);
    curLook.z = THREE.MathUtils.damp(curLook.z, desiredLook.z, 6, dt);
    camera.lookAt(curLook);

    renderer.render(scene, camera);

    if (isSoftwareGl) afterDraw(tick);
    else requestAnimationFrame(tick);
  }

  window.__HANIF_3D__ = {
    enabled: true,
    setCameraPreset(preset) {
      camPreset = preset;
      orbitYaw = 0;
    },
    captureDataUrl(type = 'image/jpeg', quality = 0.8) {
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL(type, quality);
    },
    refreshCharacterTexture: rebuildCharacterTexture,
    applyQuality,
  };

  tick();
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', () => setTimeout(initScene3D, 0));
} else {
  setTimeout(initScene3D, 0);
}
