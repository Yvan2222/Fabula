import {
  ACESFilmicToneMapping, AnimationMixer, Color, DirectionalLight, HemisphereLight, LinearFilter, LinearMipmapLinearFilter, LoopRepeat, MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial, NearestFilter, NoToneMapping,
  PerspectiveCamera, PMREMGenerator, Scene, Spherical, Sphere, Vector3, WebGLRenderer, type AnimationAction, type AnimationClip, type AnimationActionLoopStyles, type BufferGeometry, type Material, type Object3D, type Texture,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { Loaded } from './types';

export interface Look { light: 'soft' | 'hard' | 'flat'; pixels: 'auto' | 'on' | 'off'; clay: boolean }

const SMALL = 256;
const CLAY = 0xb9b4c4;
/** Сила света подобрана так, чтобы лицевая грань была того же цвета, что и текстура. */
const LIGHT: [number, number, number] = [1.5, 0.35, 0.3];
const START = { yaw: 28, pitch: 12 };

/** Мелкие текстуры показываем чёткими пикселями, крупные сглаживаем. */
function sharpen(t: Texture, pixels: Look['pixels']) {
  const img = t.image as { width?: number; height?: number } | null;
  const crisp = pixels === 'on' || (pixels === 'auto' && !!img?.width && Math.max(img.width, img.height ?? 0) <= SMALL);
  const mag = crisp ? NearestFilter : LinearFilter, min = crisp ? NearestFilter : LinearMipmapLinearFilter;
  if (t.magFilter === mag && t.minFilter === min) return;
  t.magFilter = mag;
  t.minFilter = min;
  t.generateMipmaps = !crisp;
  t.anisotropy = crisp ? 1 : 4;
  t.needsUpdate = true;
}

/** Материал под выбранный вид. Исходный не трогаем: у другой карточки с той же моделью вид может быть другим. */
function dress(m: Material, look: Look): Material {
  const s = m as MeshStandardMaterial;
  for (const v of Object.values(m)) if (v && typeof v === 'object' && 'isTexture' in v && (v as Texture).image) sharpen(v as Texture, look.pixels);
  if (look.clay) return new MeshStandardMaterial({ color: CLAY, roughness: 0.95, side: s.side });
  if (look.light !== 'flat') return m;
  const glow = s.emissiveMap ?? null;
  return new MeshBasicMaterial({ color: s.color ?? new Color(CLAY), map: s.map ?? glow, transparent: s.transparent, opacity: s.opacity, alphaTest: s.alphaTest, side: s.side, vertexColors: s.vertexColors, blending: s.blending, depthWrite: s.depthWrite });
}

/** Сцена с одной моделью. Кадр рисуется, только когда что-то изменилось: стоящая модель видеокарту не занимает. */
export class Stage {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(28, 1, 0.01, 1000);
  private controls: OrbitControls | null = null;
  private key = new DirectionalLight(0xffffff, 2.2);
  private sky = new HemisphereLight(0xffffff, 0x8a8494, 0.6);
  private body: Object3D | null = null;
  private mixer: AnimationMixer | null = null;
  private action: AnimationAction | null = null;
  private clips: AnimationClip[] = [];
  private ball = new Sphere(new Vector3(), 1);
  private points: Vector3[] = [];
  private front: 1 | -1 = 1;
  private size = { w: 1, h: 1 };
  private frame = 0;
  private last = 0;
  private seen = true;
  private dirty = true;
  private spinning = false;
  private running = false;
  private stopped = false;
  /** Человек тронул модель: вращение останавливается. */
  onTouch?: () => void;
  onTime?: (time: number) => void;

  constructor(canvas = document.createElement('canvas'), still = false) {
    this.canvas = canvas;
    this.gl = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power', preserveDrawingBuffer: still });
    this.gl.setClearColor(0, 0);
    const room = new RoomEnvironment(), maker = new PMREMGenerator(this.gl);
    this.scene.environment = maker.fromScene(room, 0.04).texture;
    maker.dispose();
    room.dispose();
    // Главный свет идёт от зрителя, сверху слева: с какой стороны ни посмотри, модель освещена.
    this.key.position.set(-0.6, 0.9, 0.6);
    this.camera.add(this.key, this.key.target);
    this.key.target.position.set(0, 0, -1);
    this.scene.add(this.camera, this.sky);
    if (!still) {
      const c = (this.controls = new OrbitControls(this.camera, canvas));
      c.enableDamping = true;
      c.dampingFactor = 0.12;
      c.rotateSpeed = 0.8;
      c.autoRotateSpeed = 2.4;
      c.addEventListener('start', () => { this.spin(false); this.onTouch?.(); });
      c.addEventListener('change', this.ask);
      canvas.addEventListener('webglcontextrestored', this.ask);
    }
  }

  set(model: Loaded, look: Look, keepView = false) {
    this.drop();
    this.front = model.front;
    this.clips = model.clips;
    const body = clone(model.root);
    const dressed = new Map<Material, Material>();
    const swap = (m: Material) => { let x = dressed.get(m); if (!x) dressed.set(m, (x = dress(m, look))); return x; };
    body.traverse((o) => { if (o instanceof Mesh) o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material as Material); });
    this.scene.add((this.body = body));
    this.gl.toneMapping = look.light === 'hard' ? ACESFilmicToneMapping : NoToneMapping;
    this.gl.toneMappingExposure = 1.1;
    [this.key.intensity, this.sky.intensity, this.scene.environmentIntensity] = look.light === 'hard' ? [5, 0.15, 0.25] : LIGHT;
    body.updateMatrixWorld(true);
    this.measure(body);
    this.mixer = this.clips.length ? new AnimationMixer(body) : null;
    if (!keepView) this.home();
    this.ask();
  }

  private drop() {
    this.mixer?.stopAllAction();
    this.mixer = this.action = null;
    this.body?.removeFromParent();
    this.body = null;
  }

  /** Ставит камеру так, чтобы модель была видна целиком и занимала весь кадр. */
  home = () => {
    const { fov, aspect } = this.camera;
    const up = Math.tan((fov / 2) * MathUtils.DEG2RAD), side = up * aspect;
    const look = new Spherical(1, (90 - START.pitch) * MathUtils.DEG2RAD, (START.yaw + (this.front < 0 ? 180 : 0)) * MathUtils.DEG2RAD);
    const back = new Vector3().setFromSpherical(look), right = new Vector3(0, 1, 0).cross(back).normalize(), top = back.clone().cross(right);
    // Расстояние, с которого каждая точка попадает в кадр. По высоте кадр ещё и сдвигаем, чтобы поля сверху и снизу были равны.
    let wide = 0, high = -Infinity, low = -Infinity, round = 0;
    for (const p of this.points) {
      const x = p.dot(right), y = p.dot(top), z = p.dot(back);
      wide = Math.max(wide, z + Math.abs(x) / side);
      high = Math.max(high, z + y / up);
      low = Math.max(low, z - y / up);
      round = Math.max(round, Math.hypot(p.x, p.z) / side);
    }
    // Вытянутый меч при вращении пройдёт у самого края, но из кадра почти не выйдет.
    const far = Math.max(wide, (high + low) / 2, this.controls ? round * 0.8 : 0, this.ball.radius * 0.5) * (this.controls ? 1.12 : 1.06);
    const target = this.ball.center.clone().addScaledVector(top, ((high - low) / 2) * up);
    this.camera.position.copy(target).addScaledVector(back, far);
    this.camera.near = this.ball.radius / 100;
    this.camera.far = this.ball.radius * 40;
    this.camera.updateProjectionMatrix();
    if (this.controls) {
      this.controls.target.copy(target);
      this.controls.minDistance = this.ball.radius * 0.4;
      this.controls.maxDistance = this.ball.radius * 14;
      this.controls.update();
    } else this.camera.lookAt(target);
    this.ask();
  };
  /** Точки модели вокруг оси вращения. Ось ставим по середине всех вершин: длинный меч её на себя не перетянет. */
  private measure(body: Object3D) {
    const all: Vector3[] = [];
    let count = 0;
    body.traverse((o) => { if (o instanceof Mesh) count += (o.geometry as BufferGeometry).attributes.position?.count ?? 0; });
    const step = Math.max(1, Math.floor(count / 12000));
    body.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const n = (o.geometry as BufferGeometry).attributes.position?.count ?? 0;
      for (let i = 0; i < n; i += step) all.push(o.localToWorld(o.getVertexPosition(i, new Vector3())));
    });
    const mid = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1] ?? 0;
    const ys = all.map((p) => p.y);
    const center = new Vector3(mid(all.map((p) => p.x)), (Math.min(...ys) + Math.max(...ys)) / 2, mid(all.map((p) => p.z)));
    for (const p of all) p.sub(center);
    this.points = all;
    this.ball.set(center, Math.max(1e-6, ...all.map((p) => p.length())));
  }

  turn(yaw: number, pitch: number) {
    const c = this.controls?.target ?? this.ball.center;
    const s = new Spherical().setFromVector3(this.camera.position.clone().sub(c));
    s.theta += yaw; s.phi = MathUtils.clamp(s.phi + pitch, 0.05, Math.PI - 0.05);
    this.camera.position.setFromSpherical(s).add(c);
    this.controls?.update();
    this.ask();
  }
  zoom(by: number) {
    const c = this.controls;
    if (!c) return;
    const v = this.camera.position.clone().sub(c.target);
    v.setLength(MathUtils.clamp(v.length() * by, c.minDistance, c.maxDistance));
    this.camera.position.copy(c.target).add(v);
    c.update();
    this.ask();
  }
  wheel(on: boolean) { if (this.controls) this.controls.enableZoom = on; }
  spin(on: boolean) { this.spinning = on; if (this.controls) this.controls.autoRotate = on; this.ask(); }

  resize(w: number, h: number) {
    if (w < 1 || h < 1 || (w === this.size.w && h === this.size.h)) return;
    const was = this.size.w / this.size.h, first = this.size.w === 1;
    this.size = { w, h };
    this.gl.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.gl.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.body && (first || Math.abs(was - w / h) > 0.02)) this.home();
    // Холст после смены размера пуст: рисуем сразу, чтобы он не мигнул.
    this.draw();
  }
  show(seen: boolean) { this.seen = seen; if (seen) this.ask(); }

  /* Анимация */
  play(i: number | null) {
    this.action?.stop();
    this.action = null;
    const clip = i === null ? undefined : this.clips[i];
    if (clip && this.mixer) {
      const style = (clip.userData?.loop as AnimationActionLoopStyles | undefined) ?? LoopRepeat;
      // Разовую анимацию тоже повторяем, но с остановкой в конце: иначе её не разглядеть.
      this.action = this.mixer.clipAction(clip).setLoop(style, Infinity);
      this.action.clampWhenFinished = true;
      this.action.reset().play();
    }
    this.mixer?.update(0);
    this.ask();
  }
  run(on: boolean) {
    this.running = on;
    if (on && this.action && !this.action.isRunning()) this.action.reset().play();
    this.ask();
  }
  seek(time: number) { if (!this.action || !this.mixer) return; this.action.paused = false; this.action.enabled = true; this.action.time = time; this.mixer.update(0); this.ask(); }

  /* Рисование */
  ask = () => { this.dirty = true; if (!this.frame && !this.stopped && this.controls) { this.last = performance.now(); this.frame = requestAnimationFrame(this.tick); } };
  private tick = (now: number) => {
    this.frame = 0;
    if (this.stopped || !this.seen) return;
    const dt = Math.min(0.1, Math.max(0, now - this.last) / 1000);
    this.last = now;
    this.dirty = false;
    const alive = this.running && !!this.action;
    if (alive) {
      this.mixer!.update(dt);
      this.onTime?.(this.action!.time);
      if (!this.action!.isRunning()) { this.running = false; this.onTime?.(-1); }
    }
    this.controls!.update(dt);
    this.draw();
    if ((alive || this.spinning || this.dirty) && !this.frame) this.frame = requestAnimationFrame(this.tick);
  };
  draw() { this.gl.render(this.scene, this.camera); }

  dispose() {
    this.stopped = true;
    cancelAnimationFrame(this.frame);
    this.drop();
    this.controls?.dispose();
    this.scene.environment?.dispose();
    this.gl.dispose();
    // Окно держит не больше шестнадцати таких холстов, поэтому место отдаём сразу.
    this.gl.forceContextLoss();
  }
}
