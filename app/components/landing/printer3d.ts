import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BRAND } from "@/lib/brand";
import { drawBadge, drawReceipt, drawStamp, loadFonts, readFonts } from "./receipt-canvas";
import { CUT, cutOf, layoutReceipt, phase, printedAt, printOf, RECEIPT_W, settledAt, STAMP_ANGLE, stampAt, totalsAt } from "./receipt-layout";
import type { LandingSample } from "./ReceiptPaper";

/**
 * The landing's 3D stage: a receipt printer that prints the real receipt of the sample wallet as
 * the page scrolls. Plain three.js, loaded only in browsers that can run it. The page's layout
 * decides where the printer stands: it is framed into the box marked `data-stage-target="hero"`
 * at the top and into `data-stage-target="print"` while the print section is pinned. Once it is
 * printed and stamped, the cut begins: the receipt is pulled straight up out of the slot and the
 * camera, still close from the stamp, swings round to face it and frames it into
 * `data-stage-target="cut"`, its totals in the middle of the screen. There the page's own
 * picture of the receipt takes over (CutScene), and the canvas fades out and stops drawing.
 */

export interface StageOptions {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  sample: LandingSample;
  /** The eased progress of the whole section, 0 to 1 (the print, then the cut), for the page around the printer. */
  onProgress: (p: number) => void;
  onReady: () => void;
  onLost: () => void;
}

const PAPER_W = 0.8;
const PRINTER_W = 1.36;
const SLOT = { z: 0.293, y: 0.52 };
const FOV = 30;
const BANDS = 12;
const SEG_L = 80;
const SEG_W = 10;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const smooth = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const damp = (from: number, to: number, seconds: number, dt: number) => to + (from - to) * Math.exp(-dt / seconds);

type Corner = [z: number, y: number, r: number];

/** A closed profile with rounded corners, in the (z, y) plane. */
function profile(points: Corner[]): THREE.Shape {
  const shape = new THREE.Shape();
  points.forEach(([x, y, r], i) => {
    const [px, py] = points[(i - 1 + points.length) % points.length];
    const [nx, ny] = points[(i + 1) % points.length];
    if (r <= 0) {
      if (i === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
      return;
    }
    const d1 = Math.hypot(px - x, py - y);
    const d2 = Math.hypot(nx - x, ny - y);
    const r1 = Math.min(r, d1 / 2);
    const r2 = Math.min(r, d2 / 2);
    const ax = x + ((px - x) / d1) * r1;
    const ay = y + ((py - y) / d1) * r1;
    if (i === 0) shape.moveTo(ax, ay);
    else shape.lineTo(ax, ay);
    shape.quadraticCurveTo(x, y, x + ((nx - x) / d2) * r2, y + ((ny - y) / d2) * r2);
  });
  shape.closePath();
  return shape;
}

/** A profile pushed across the width of the printer, with every edge rounded. */
function across(shape: THREE.Shape, width: number, bevel: number): THREE.BufferGeometry {
  const depth = width - 2 * bevel;
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 6,
    curveSegments: 14,
  });
  geometry.rotateY(-Math.PI / 2);
  geometry.translate(depth / 2, 0, 0);
  return toCreasedNormals(geometry, Math.PI / 5);
}

function canvasTexture(canvas: HTMLCanvasElement, anisotropy: number): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

/** A soft dark patch under the printer, where the desk gets no light at all. */
function contactShadow(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.shadowColor = "rgba(0,0,0,1)";
  ctx.shadowBlur = 34;
  ctx.shadowOffsetX = 1000;
  ctx.fillStyle = "#000";
  ctx.beginPath();
  ctx.roundRect(56 - 1000, 60, 144, 136, 18);
  ctx.fill();
  return canvas;
}

interface Shot {
  look: THREE.Vector3;
  yaw: number;
  pitch: number;
  /** World height and width that must fit in the target box. */
  size: number;
  wide: number;
}

const shot = (x: number, y: number, z: number, yaw: number, pitch: number, size: number, wide: number): Shot => ({ look: new THREE.Vector3(x, y, z), yaw, pitch, size, wide });

function mixShot(a: Shot, b: Shot, t: number, out: Shot): Shot {
  out.look.lerpVectors(a.look, b.look, t);
  out.yaw = lerp(a.yaw, b.yaw, t);
  out.pitch = lerp(a.pitch, b.pitch, t);
  out.size = lerp(a.size, b.size, t);
  out.wide = lerp(a.wide, b.wide, t);
  return out;
}

const HERO = shot(0, 0.5, 0.02, 0.62, 0.27, 0.98, 1.75);

export async function mountStage({ root, canvas, sample, onProgress, onReady, onLost }: StageOptions): Promise<() => void> {
  const fonts = readFonts();
  await loadFonts(fonts);

  const layout = layoutReceipt(sample);
  const length = (PAPER_W * layout.height) / RECEIPT_W;
  const heroShare = layout.heroEnd / layout.height;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  scene.environmentIntensity = 0.5;
  room.dispose();

  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 60);

  // Light: a warm key from the upper left that casts the shadows, a cool rim from behind for the edges.
  const finePointer = window.matchMedia("(pointer: fine)").matches;
  const compactDevice = (window.devicePixelRatio || 1) > 1.5 || window.innerWidth < 768 || !finePointer;
  const shadowSize = compactDevice ? 1024 : 2048;
  scene.add(new THREE.HemisphereLight(0xfffaf0, 0xd9d2c2, 0.6));
  const key = new THREE.DirectionalLight(0xfff4e6, 2.3);
  key.position.set(-1.8, 5.6, 2.6);
  key.target.position.set(0, 0.5, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(shadowSize, shadowSize);
  Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 14 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.015;
  key.shadow.radius = 6;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0xf2f4ff, 1.4);
  rim.position.set(2.6, 2.4, -3.6);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0xffffff, 0.45);
  fill.position.set(3.2, 1.2, 2.8);
  scene.add(fill);

  // The desk: only the shadows on it are drawn, so the page's own paper shows through.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(14, 14).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ color: BRAND.ink, opacity: 0.16 }));
  ground.receiveShadow = true;
  scene.add(ground);
  const contactTexture = canvasTexture(contactShadow(), 1);
  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(2.1, 2.0).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: contactTexture, color: BRAND.ink, transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false }),
  );
  contact.position.y = 0.002;
  scene.add(contact);

  // The printer: a body with a rounded front, a lid over the roll, and the slot between them.
  const printer = new THREE.Group();
  scene.add(printer);
  const bodyMaterial = new THREE.MeshPhysicalMaterial({ color: "#1d1a15", roughness: 0.52, clearcoat: 0.3, clearcoatRoughness: 0.4 });
  const lidMaterial = new THREE.MeshPhysicalMaterial({ color: "#26221b", roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.3 });
  const body = new THREE.Mesh(
    across(
      profile([
        [-0.62, 0, 0.05],
        [0.62, 0, 0.05],
        [0.62, 0.58, 0.2],
        [0.312, 0.58, 0.012],
        [0.312, 0.49, 0],
        [-0.62, 0.49, 0.03],
      ]),
      PRINTER_W,
      0.045,
    ),
    bodyMaterial,
  );
  const lid = new THREE.Mesh(
    across(
      profile([
        [0.274, 0.5, 0],
        [0.274, 0.645, 0.035],
        [0.02, 0.72, 0.3],
        [-0.62, 0.72, 0.09],
        [-0.62, 0.5, 0],
      ]),
      PRINTER_W - 0.02,
      0.05,
    ),
    lidMaterial,
  );
  for (const mesh of [body, lid]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    printer.add(mesh);
  }

  // The tear bar: a strip of serrated steel along the front of the lid.
  const teeth = new THREE.Shape();
  const barW = 0.98;
  const toothN = 42;
  teeth.moveTo(-barW / 2, 0);
  for (let i = 0; i < toothN; i++) {
    const x = -barW / 2 + (i * barW) / toothN;
    teeth.lineTo(x + barW / toothN / 2, 0.034);
    teeth.lineTo(x + barW / toothN, 0.022);
  }
  teeth.lineTo(barW / 2, 0);
  teeth.closePath();
  const tearBar = new THREE.Mesh(
    new THREE.ExtrudeGeometry(teeth, { depth: 0.006, bevelEnabled: false }),
    new THREE.MeshStandardMaterial({ color: "#8d877c", metalness: 0.9, roughness: 0.32 }),
  );
  tearBar.position.set(0, 0.618, 0.276);
  tearBar.castShadow = true;
  printer.add(tearBar);

  // The front: the badge, a feed button and the light that blinks while it prints.
  const badgeTexture = canvasTexture(drawBadge(fonts), anisotropy);
  const badge = new THREE.Mesh(
    new THREE.PlaneGeometry(0.4, 0.08),
    new THREE.MeshStandardMaterial({ map: badgeTexture, transparent: true, opacity: 0.78, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  badge.position.set(-0.36, 0.215, 0.6215);
  printer.add(badge);
  const button = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.054, 0.024, 40).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: "#e7e0d2", roughness: 0.55 }));
  button.position.set(0.47, 0.215, 0.628);
  button.castShadow = true;
  printer.add(button);
  const ledMaterial = new THREE.MeshStandardMaterial({ color: "#3a1510", emissive: new THREE.Color(BRAND.loss), emissiveIntensity: 0.4, roughness: 0.3 });
  const led = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.008, 24).rotateX(Math.PI / 2), ledMaterial);
  led.position.set(0.355, 0.215, 0.622);
  printer.add(led);

  // The paper: a strip bent along a curve that is recomputed every frame.
  const plainTexture = canvasTexture(drawReceipt(sample, layout, fonts, false), anisotropy);
  const settledTexture = canvasTexture(drawReceipt(sample, layout, fonts, true), anisotropy);
  const stampTexture = canvasTexture(drawStamp(sample, layout, fonts), anisotropy);
  const bands = Array.from({ length: BANDS }, () => new THREE.Vector4(-1, -1, 0, 0));
  const lines = [...layout.rows, layout.paperTotal];
  lines.forEach((b, i) => bands[i].set(1 - b.top / layout.height, 1 - b.bottom / layout.height, b.u0, b.u1));
  const uniforms = {
    uSettled: { value: settledTexture },
    uBands: { value: bands },
    uReveal: { value: new Array<number>(BANDS).fill(0) },
    uBack: { value: new THREE.Color("#ece6d9") },
    uStamp: { value: stampTexture },
    uStampCenter: { value: new THREE.Vector2(layout.stamp.x, layout.stamp.y) },
    uStampSize: { value: new THREE.Vector2(layout.stamp.w, layout.stamp.h) },
    uStampScale: { value: 1 },
    uStampAngle: { value: STAMP_ANGLE },
    uStampOpacity: { value: 0 },
    uReceipt: { value: new THREE.Vector2(RECEIPT_W, layout.height) },
  };
  const paperMaterial = new THREE.MeshStandardMaterial({ map: plainTexture, roughness: 0.78, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.5 });
  paperMaterial.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform sampler2D uSettled;
uniform vec4 uBands[${BANDS}];
uniform float uReveal[${BANDS}];
uniform vec3 uBack;
uniform sampler2D uStamp;
uniform vec2 uStampCenter;
uniform vec2 uStampSize;
uniform float uStampScale;
uniform float uStampAngle;
uniform float uStampOpacity;
uniform vec2 uReceipt;`,
      )
      .replace(
        "#include <map_fragment>",
        `vec4 inkPlain = texture2D( map, vMapUv );
vec4 inkSettled = texture2D( uSettled, vMapUv );
float wipe = 0.0;
for ( int i = 0; i < ${BANDS}; i ++ ) {
  vec4 band = uBands[ i ];
  float inside = step( band.y, vMapUv.y ) * step( vMapUv.y, band.x ) * step( 0.0001, uReveal[ i ] );
  float edge = mix( band.z, band.w, uReveal[ i ] );
  wipe = max( wipe, inside * ( 1.0 - smoothstep( edge - 0.008, edge, vMapUv.x ) ) );
}
vec4 ink = mix( inkPlain, inkSettled, wipe );
vec2 sp = vec2( vMapUv.x * uReceipt.x, ( 1.0 - vMapUv.y ) * uReceipt.y ) - uStampCenter;
float ca = cos( uStampAngle );
float sa = sin( uStampAngle );
sp = vec2( ca * sp.x + sa * sp.y, -sa * sp.x + ca * sp.y ) / uStampScale;
vec2 st = sp / uStampSize + 0.5;
if ( uStampOpacity > 0.0 && st.x > 0.0 && st.x < 1.0 && st.y > 0.0 && st.y < 1.0 ) {
  vec4 stamp = texture2D( uStamp, vec2( st.x, 1.0 - st.y ) );
  ink.rgb = mix( ink.rgb, ink.rgb * stamp.rgb, stamp.a * uStampOpacity );
}
if ( ! gl_FrontFacing ) ink.rgb = uBack;
diffuseColor *= ink;`,
      );
  };

  const paperGeometry = new THREE.BufferGeometry();
  const vertexCount = (SEG_L + 1) * (SEG_W + 1);
  const positions = new THREE.BufferAttribute(new Float32Array(vertexCount * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const uvs = new THREE.BufferAttribute(new Float32Array(vertexCount * 2), 2).setUsage(THREE.DynamicDrawUsage);
  const index: number[] = [];
  for (let i = 0; i < SEG_L; i++) {
    for (let j = 0; j < SEG_W; j++) {
      const a = i * (SEG_W + 1) + j;
      const b = a + 1;
      const c = a + SEG_W + 2;
      const d = a + SEG_W + 1;
      index.push(a, b, c, a, c, d);
    }
  }
  paperGeometry.setIndex(index);
  paperGeometry.setAttribute("position", positions);
  paperGeometry.setAttribute("uv", uvs);
  const paper = new THREE.Mesh(paperGeometry, paperMaterial);
  paper.castShadow = true;
  paper.receiveShadow = true;
  paper.frustumCulled = false;
  // The strip hangs from a pivot at the slot, so pulling it out is one transform of the pivot.
  const rig = new THREE.Group();
  rig.position.set(0, SLOT.y, SLOT.z);
  paper.position.set(0, -SLOT.y, -SLOT.z);
  rig.add(paper);
  printer.add(rig);

  // The centre line of the strip, kept to find points on it (the stamp, for the camera).
  const spineY = new Float32Array(SEG_L + 1);
  const spineZ = new Float32Array(SEG_L + 1);
  const spineT = new Float32Array(SEG_L + 1);

  /**
   * Lay the strip out along its curve: rising from the slot, leaning back, the free end curling
   * over. `flat` (0 to 1) pulls it straight: at 1 it is a flat sheet standing upright.
   */
  let lastBendOut = -1;
  let lastBendFlat = -1;
  function bend(out: number, flat: number) {
    if (Math.abs(out - lastBendOut) < 1e-5 && Math.abs(flat - lastBendFlat) < 1e-5) return;
    lastBendOut = out;
    lastBendFlat = flat;
    paper.visible = out > 0.002;
    if (!paper.visible) return;
    const ds = out / SEG_L;
    const loose = 1 - flat;
    let theta = 0;
    let y = SLOT.y;
    let z = SLOT.z;
    const p = positions.array as Float32Array;
    const uv = uvs.array as Float32Array;
    for (let i = 0; i <= SEG_L; i++) {
      const s = i * ds;
      const rest = out - s;
      spineY[i] = y;
      spineZ[i] = z;
      spineT[i] = theta;
      const ny = Math.sin(theta);
      const nz = Math.cos(theta);
      for (let j = 0; j <= SEG_W; j++) {
        const u = j / SEG_W;
        const x = (u - 0.5) * PAPER_W;
        const lift = 0.01 * (2 * u - 1) ** 2 * loose;
        const k = i * (SEG_W + 1) + j;
        p[k * 3] = x;
        p[k * 3 + 1] = y + ny * lift;
        p[k * 3 + 2] = z + nz * lift;
        uv[k * 2] = u;
        uv[k * 2 + 1] = 1 - rest / length;
      }
      const curl = (0.3 + 0.55 * rest + 3.2 * Math.exp(-rest / 0.12)) * loose;
      theta += curl * ds;
      y += Math.cos(theta) * ds;
      z -= Math.sin(theta) * ds;
    }
    positions.needsUpdate = true;
    uvs.needsUpdate = true;
    paperGeometry.computeVertexNormals();
  }

  /** World position of a point on the receipt given in receipt pixels from its top. */
  function onPaper(out: number, pxFromTop: number, target: THREE.Vector3) {
    const s = out - (pxFromTop / layout.height) * length;
    const i = Math.round(clamp01(s / Math.max(out, 1e-4)) * SEG_L);
    return target.set(0, spineY[i], spineZ[i]).applyMatrix4(printer.matrixWorld);
  }

  // Where the camera stands while the receipt prints, by section progress.
  const stampLook = new THREE.Vector3(0, 0.96, 0.2);
  const keys: [number, Shot][] = [
    [0, shot(0, 0.62, 0.12, 0.34, 0.22, 1.55, 1.78)],
    // Frame the full printer and receipt inside the right column without overlapping the left copy.
    [0.2, shot(0, 0.84, 0.14, 0.16, 0.16, 1.65, 1.72)],
    [0.55, shot(0, 0.94, 0.12, -0.04, 0.17, 1.76, 1.68)],
    [0.8, shot(0, 0.96, 0.1, -0.08, 0.17, 1.78, 1.66)],
    // Close in gently on the stamp while keeping the printer clear of the left column and the header in view.
    [0.88, { look: stampLook, yaw: -0.06, pitch: 0.17, size: 1.72, wide: 1.62 }],
    [1, { look: stampLook, yaw: -0.03, pitch: 0.14, size: 1.72, wide: 1.62 }],
  ];
  // The cut: the paper is pulled this far up out of the slot and this far forward, then shot head on.
  const PULL = { y: 0.12, z: 0.05 };
  const facing = shot(0, SLOT.y + PULL.y + length / 2, SLOT.z + PULL.z, 0, 0, length, PAPER_W);
  const printShot = shot(0, 0, 0, 0, 0, 1, 1);
  const current = shot(0, 0, 0, 0, 0, 1, 1);
  function shotAt(p: number): Shot {
    let i = 0;
    while (i < keys.length - 2 && p > keys[i + 1][0]) i++;
    const [p0, a] = keys[i];
    const [p1, b] = keys[i + 1];
    return mixShot(a, b, smooth(clamp01((p - p0) / (p1 - p0))), printShot);
  }

  // Input and layout.
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };

  let width = 0;
  let height = 0;
  // A device that cannot keep up gets fewer pixels and a smaller shadow map, once.
  let lowered = compactDevice;
  const frameTimes: number[] = [];
  function watchFrameRate(seconds: number, sinceIntro: number) {
    if (lowered || navigator.webdriver || sinceIntro < 1500) return;
    frameTimes.push(seconds);
    if (frameTimes.length < 90) return;
    frameTimes.sort((a, b) => a - b);
    if (frameTimes[45] > 0.034) {
      lowered = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.map?.dispose();
      key.shadow.map = null;
      width = 0;
      resize();
    }
    frameTimes.length = 0;
  }

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h || (w === width && h === height)) return;
    width = w;
    height = h;
    const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, lowered ? 1.5 : 2, Math.sqrt(4.2e6 / (w * h))));
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
  }

  // The print section renders its 3D layout only once the scene is ready, so look its parts up as they come.
  const found = new Map<string, HTMLElement | null>();
  const find = (selector: string) => {
    let el = found.get(selector);
    if (!el?.isConnected) {
      el = root.querySelector<HTMLElement>(selector);
      found.set(selector, el);
    }
    return el;
  };
  type Box = { x: number; y: number; w: number; h: number };

  // Cached layout geometry — updated only on resize / target mount so scroll frames do zero layout reads.
  const cached = {
    vh: window.innerHeight,
    sectionDocTop: 0,
    sectionHeight: 0,
    hasSection: false,
    hero: null as Box | null,
    print: null as Box | null,
    hasPin: false,
    cut: null as Box | null,
  };
  let layoutDirty = true;
  let trackedPrint: HTMLElement | null = null;
  let trackedCut: HTMLElement | null = null;

  function measureLayout() {
    layoutDirty = false;
    const scrollY = window.scrollY;
    const vh = window.innerHeight;
    const frame = canvas.getBoundingClientRect();
    const section = find('[data-stage-section="print"]');
    const pinBox = find("[data-stage-pin]");
    const printBox = find('[data-stage-target="print"]');
    const heroBox = find('[data-stage-target="hero"]');
    const cutBox = find('[data-stage-target="cut"]');

    cached.vh = vh;
    if (section) {
      const sr = section.getBoundingClientRect();
      cached.sectionDocTop = sr.top + scrollY;
      cached.sectionHeight = sr.height;
      cached.hasSection = true;
    } else {
      cached.hasSection = false;
    }

    if (heroBox) {
      const hr = heroBox.getBoundingClientRect();
      cached.hero = hr.width > 0 && hr.height > 0 ? { x: hr.left - frame.left, y: hr.top + scrollY, w: hr.width, h: hr.height } : null;
    } else {
      cached.hero = null;
    }

    cached.hasPin = Boolean(pinBox);
    const pinRect = pinBox?.getBoundingClientRect();
    if (printBox) {
      const pr = printBox.getBoundingClientRect();
      cached.print =
        pr.width > 0 && pr.height > 0
          ? { x: pr.left - frame.left, y: pinRect ? pr.top - pinRect.top : pr.top - frame.top, w: pr.width, h: pr.height }
          : null;
    } else {
      cached.print = null;
    }

    if (cutBox && pinRect) {
      const cr = cutBox.getBoundingClientRect();
      cached.cut = cr.width > 0 && cr.height > 0 ? { x: cr.left - frame.left, y: cr.top - pinRect.top, w: cr.width, h: cr.height } : null;
    } else {
      cached.cut = null;
    }

    trackedPrint = printBox;
    trackedCut = cutBox;
  }

  // State that carries from frame to frame.
  let shown = 0;
  let riseShown = 0;
  let published = -1;
  let fed = 0;
  let introAt = 0;
  let stampDown = false;
  let stampAtTime = 0;
  let thudded = false;
  let shake = 0;
  let last = performance.now();
  let lastOpacity = "";
  const look = new THREE.Vector3();
  const offset = new THREE.Vector3();

  /** Renders one frame; returns true if another animation frame is needed. */
  function render(now: number): boolean {
    // wake() sets `last` from performance.now(), which can be later than the rAF time of the frame it asks for
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
    if (introAt) watchFrameRate((now - last) / 1000, now - introAt);
    last = now;

    // 1. Batch all DOM reads BEFORE any DOM writes.
    const printEl = find('[data-stage-target="print"]');
    const cutEl = find('[data-stage-target="cut"]');
    if (layoutDirty || printEl !== trackedPrint || cutEl !== trackedCut) {
      measureLayout();
    }
    const scrollY = window.scrollY;
    const cutReady = Boolean(find("[data-cut-ready]"));

    // Scroll: how far the print section has come up, then how far it has been scrolled while pinned.
    const vh = cached.vh;
    const sectionTop = cached.hasSection ? cached.sectionDocTop - scrollY : 0;
    const rise = cached.hasSection ? clamp01(1 - sectionTop / vh) : 0;
    const target = cached.hasSection && cached.sectionHeight > vh ? clamp01(-sectionTop / (cached.sectionHeight - vh)) : 0;

    shown = damp(shown, target, 0.07, dt);
    if (Math.abs(shown - target) < 0.0002) shown = target;
    if (Math.abs(shown - published) > 0.0004 || (target === 0 && shown < 0.001 && published !== 0) || (target === 1 && shown > 0.9996 && published !== 1)) {
      published = Math.abs(shown - target) < 0.0004 ? target : shown;
      onProgress(published);
    }
    // The published progress also drives the page's cut and tape after the canvas hands off: keep
    // animating until it reaches the scroll position, whatever this frame draws.
    const settling = shown !== target;
    // The section's two parts: the print (p), then the cut (c), whose first step is the pull (g).
    const p = printOf(shown);
    const c = cutOf(shown);
    const g = smooth(phase(c, CUT.grow));

    // Once the page has its picture of the receipt, the canvas fades out and stops drawing.
    const handed = cutReady ? phase(c, CUT.canvasOut) : 0;
    const nextOpacity = handed > 0 ? String(1 - handed) : "";
    if (nextOpacity !== lastOpacity) {
      canvas.style.opacity = nextOpacity;
      lastOpacity = nextOpacity;
    }

    // How much paper is out: the intro feeds the header, then the scroll feeds the rest.
    const intro = introAt ? clamp01((now - introAt - 350) / 1500) : 0;
    const introShare = heroShare * (1 - (1 - intro) ** 2);
    const printed = p < 0.02 ? introShare : Math.max(introShare, printedAt(layout, p));
    const out = printed * length;
    const feeding = (out - fed) / Math.max(dt, 1e-3) > 0.01;
    fed = out;
    if (handed >= 1) return settling;
    bend(out, g);

    for (let i = 0; i < layout.rows.length; i++) uniforms.uReveal.value[i] = settledAt(layout, printed, i);
    uniforms.uReveal.value[layout.rows.length] = totalsAt(layout, printed);

    // The stamp comes down once, with a thud; scrolling back lifts it off.
    const wantStamp = stampAt(p) > 0.5;
    if (wantStamp !== stampDown) {
      stampDown = wantStamp;
      stampAtTime = now;
    }
    const k = clamp01((now - stampAtTime) / 420);
    if (stampDown) {
      const fall = clamp01(k / 0.55);
      uniforms.uStampScale.value = fall < 1 ? 1.65 - 0.65 * fall * fall : 1 - 0.018 * Math.sin(((k - 0.55) / 0.45) * Math.PI);
      uniforms.uStampOpacity.value = 0.92 * Math.min(1, fall * 1.4);
      if (fall >= 1 && !thudded) {
        thudded = true;
        shake = 1;
      }
    } else {
      uniforms.uStampOpacity.value *= Math.exp(-dt / 0.08);
      if (uniforms.uStampOpacity.value < 0.002) uniforms.uStampOpacity.value = 0;
      thudded = false;
    }
    // The pull: the receipt slides straight up out of the slot and a little towards the camera.
    rig.position.set(0, SLOT.y + PULL.y * g, SLOT.z + PULL.z * g);
    shake *= Math.exp(-dt / 0.16);
    if (shake < 0.005) shake = 0;

    // The printer trembles while it feeds; the light blinks.
    printer.position.set(feeding ? (Math.random() - 0.5) * 0.003 : 0, feeding ? Math.random() * 0.002 : 0, 0);
    printer.position.y -= shake > 0.01 ? shake * 0.006 : 0;
    ledMaterial.emissiveIntensity = feeding ? (Math.sin(now * 0.025) > 0 ? 3 : 0.5) : 0.8;
    printer.updateMatrixWorld();

    // Framing from cached rects.
    if (!width) return settling;
    const baseBox = cached.print ?? (cached.hero ? { x: cached.hero.x, y: cached.hero.y - scrollY, w: cached.hero.w, h: cached.hero.h } : null);
    if (!baseBox) return settling;
    riseShown = damp(riseShown, rise, 0.09, dt);
    if (Math.abs(riseShown - rise) < 0.0002) riseShown = rise;
    const t = riseShown;
    let fit: Box;
    if (cached.print && cached.hasPin && cached.hero) {
      // The pinned container and the canvas stick and let go together, so this offset is the pinned
      // place: the printer keeps its height on screen. Sideways it moves from the hero's column to the
      // print section's, which never doubles back.
      fit = {
        x: lerp(cached.hero.x, cached.print.x, t),
        y: cached.print.y,
        w: lerp(cached.hero.w, cached.print.w, t),
        h: cached.print.h,
      };
    } else if (cached.print && cached.hasPin) {
      fit = { x: cached.print.x, y: Math.max(0, sectionTop) + cached.print.y, w: cached.print.w, h: cached.print.h };
    } else {
      fit = { ...baseBox };
    }

    // In the cut the frame moves to the box the receipt fills, centred on the screen.
    if (g > 0 && cached.cut) {
      fit = { x: lerp(fit.x, cached.cut.x, g), y: lerp(fit.y, cached.cut.y, g), w: lerp(fit.w, cached.cut.w, g), h: lerp(fit.h, cached.cut.h, g) };
    }

    if (printed >= 0.999 && g === 0) {
      onPaper(out, layout.stamp.y, stampLook).sub(printer.position);
      // Keep the receipt header inside the top of the viewport while framing the stamp.
      stampLook.y = Math.max(stampLook.y + 0.14, 0.94);
    }
    const s = mixShot(mixShot(HERO, shotAt(p), smooth(t), current), facing, g, current);
    pointer.sx = damp(pointer.sx, pointer.x, 0.45, dt);
    pointer.sy = damp(pointer.sy, pointer.y, 0.45, dt);
    if (Math.abs(pointer.sx - pointer.x) < 0.0005) pointer.sx = pointer.x;
    if (Math.abs(pointer.sy - pointer.y) < 0.0005) pointer.sy = pointer.y;
    // On arrival the camera glides in from a little further out and to the side. Head on, it holds still.
    const arrive = introAt ? 1 - (1 - clamp01((now - introAt) / 2400)) ** 3 : 0;
    const still = 1 - g;
    const yaw = s.yaw + (0.35 * (1 - arrive) + pointer.sx * 0.07) * still;
    const pitch = s.pitch - pointer.sy * 0.035 * still;
    const tan = Math.tan((FOV / 2) * THREE.MathUtils.DEG2RAD);
    // In a narrow box (phones) the paper matters more than the printer's sides, so crop those.
    const wide = s.wide * lerp(fit.w < 520 ? lerp(1, 0.8, t) : 1, 1, g);
    const distance = Math.max((s.size * height) / (2 * tan * fit.h), (wide * height) / (2 * tan * fit.w)) * (1 + 0.3 * (1 - arrive) * still);
    look.copy(s.look);
    if (shake > 0.01 && g === 0) look.add(offset.set((Math.random() - 0.5) * 0.02, (Math.random() - 0.5) * 0.02, 0).multiplyScalar(shake));
    camera.position.set(look.x + Math.sin(yaw) * Math.cos(pitch) * distance, look.y + Math.sin(pitch) * distance, look.z + Math.cos(yaw) * Math.cos(pitch) * distance);
    camera.lookAt(look);
    camera.setViewOffset(width, height, width / 2 - (fit.x + fit.w / 2), height / 2 - (fit.y + fit.h / 2), width, height);

    renderer.render(scene, camera);

    // Stop the rAF loop once intro, scroll, stamp, and pointer have all settled.
    const introActive = Boolean(introAt) && (now - introAt < 2400 || intro < 1);
    const scrollActive = shown !== target || riseShown !== rise;
    const stampActive = stampDown ? now - stampAtTime < 420 || shake > 0 : uniforms.uStampOpacity.value > 0;
    const pointerActive = pointer.sx !== pointer.x || pointer.sy !== pointer.y;
    return introActive || scrollActive || stampActive || pointerActive || feeding;
  }

  // On-demand rAF: only runs while animating and visible; sleeps at 0% CPU when idle or handed off.
  let frameId = 0;
  let visible = true;
  const wake = () => {
    if (!visible || frameId) return;
    last = performance.now();
    frameId = requestAnimationFrame(loop);
  };
  const loop = (now: number) => {
    frameId = 0;
    const needsMore = render(now);
    if (visible && needsMore) frameId = requestAnimationFrame(loop);
  };

  const onPointer = (e: PointerEvent) => {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
    wake();
  };
  const onResize = () => {
    resize();
    layoutDirty = true;
    wake();
  };
  if (finePointer) window.addEventListener("pointermove", onPointer, { passive: true });
  window.addEventListener("scroll", wake, { passive: true });
  window.addEventListener("resize", onResize);

  const resizer = new ResizeObserver(onResize);
  resizer.observe(canvas);
  resizer.observe(root);
  resize();

  const watcher = new IntersectionObserver((entries) => {
    visible = entries.some((e) => e.isIntersecting);
    if (visible) wake();
  });
  watcher.observe(root);

  // Wake once CutScene's receipt image finishes loading so the canvas can fade out cleanly.
  const cutReadyObserver = new MutationObserver(() => {
    if (find("[data-cut-ready]")) wake();
  });
  cutReadyObserver.observe(root, { attributes: true, attributeFilter: ["data-cut-ready"], subtree: true });

  const lost = (e: Event) => {
    e.preventDefault();
    onLost();
  };
  canvas.addEventListener("webglcontextlost", lost);

  // Compile before the first frame so the printer appears whole, then start the intro.
  bend(0.05, 0);
  await renderer.compileAsync(scene, camera);
  render(performance.now());
  introAt = performance.now();
  onReady();
  wake();

  return () => {
    if (frameId) cancelAnimationFrame(frameId);
    visible = false;
    watcher.disconnect();
    resizer.disconnect();
    cutReadyObserver.disconnect();
    window.removeEventListener("pointermove", onPointer);
    window.removeEventListener("scroll", wake);
    window.removeEventListener("resize", onResize);
    canvas.removeEventListener("webglcontextlost", lost);
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
      }
    });
    for (const t of [plainTexture, settledTexture, stampTexture, badgeTexture, contactTexture]) t.dispose();
    scene.environment?.dispose();
    pmrem.dispose();
    renderer.dispose();
  };
}
