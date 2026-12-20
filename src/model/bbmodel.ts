import {
  AdditiveBlending, AnimationClip, BufferAttribute, BufferGeometry, CubicBezierCurve, DoubleSide, Euler, Group, InterpolateLinear, LoopOnce, LoopRepeat, MathUtils, Matrix4, Mesh, MeshStandardMaterial, Quaternion,
  QuaternionKeyframeTrack, SplineCurve, SRGBColorSpace, Vector2, Vector3, VectorKeyframeTrack, type KeyframeTrack, type Material, type Object3D, type Texture,
} from 'three';
import { ModelError } from './types';

/* Проект Blockbench читаем сами, без выгрузки: кубы, сетки, кости, текстуры внутри файла и анимации. */

type V3 = [number, number, number];
interface Face { uv?: number[] | Record<string, [number, number]>; texture?: number | string | null | false; rotation?: number; vertices?: string[]; enabled?: boolean }
interface Elem {
  uuid: string; type?: string; name?: string; from?: V3; to?: V3; origin?: V3; rotation?: V3 | number; inflate?: number; stretch?: V3; box_uv?: boolean; mirror_uv?: boolean; uv_offset?: [number, number];
  faces?: Record<string, Face>; vertices?: Record<string, V3>; shading?: string; visibility?: boolean;
}
interface Node { uuid?: string; name?: string; origin?: V3; rotation?: V3; visibility?: boolean; children?: (Node | string)[] }
interface Tex { uuid?: string; id?: string; name?: string; source?: string; width?: number; height?: number; uv_width?: number; uv_height?: number; frame_time?: number; path?: string; render_mode?: string }
interface Key { channel: string; time: number; interpolation?: string; data_points: Record<string, number | string>[]; bezier_left_time?: V3; bezier_left_value?: V3; bezier_right_time?: V3; bezier_right_value?: V3 }
interface Anim { uuid?: string; name?: string; loop?: string; length?: number; animators?: Record<string, { name?: string; type?: string; keyframes?: Key[] }> }
export interface Project {
  meta?: { format_version?: string; model_format?: string; box_uv?: boolean };
  resolution?: { width: number; height: number }; elements?: Elem[]; cubes?: Elem[]; groups?: Node[]; outliner?: (Node | string)[]; textures?: Tex[]; animations?: Anim[];
}

const RAD = Math.PI / 180;
const turn = (r: V3 | undefined) => new Euler((r?.[0] ?? 0) * RAD, (r?.[1] ?? 0) * RAD, (r?.[2] ?? 0) * RAD, 'ZYX');
const older = (v: string | undefined, than: string) => { const [a, b] = [v ?? '0', than].map((x) => x.split('.').map(Number)) as [number[], number[]]; return a[0]! - b[0]! || (a[1] ?? 0) - (b[1] ?? 0); };
/** Форматы, где у каждой текстуры свой размер развёртки. */
const OWN_UV = new Set(['free', 'image', 'optifine_entity', 'optifine_part']);

/* Геометрия */

/** Углы граней: верхний левый, верхний правый, нижний левый, нижний правый, если смотреть снаружи. */
const SIDES: Record<string, (f: V3, t: V3) => V3[]> = {
  east: (f, t) => [[t[0], t[1], t[2]], [t[0], t[1], f[2]], [t[0], f[1], t[2]], [t[0], f[1], f[2]]],
  west: (f, t) => [[f[0], t[1], f[2]], [f[0], t[1], t[2]], [f[0], f[1], f[2]], [f[0], f[1], t[2]]],
  up: (f, t) => [[f[0], t[1], f[2]], [t[0], t[1], f[2]], [f[0], t[1], t[2]], [t[0], t[1], t[2]]],
  down: (f, t) => [[f[0], f[1], t[2]], [t[0], f[1], t[2]], [f[0], f[1], f[2]], [t[0], f[1], f[2]]],
  south: (f, t) => [[f[0], t[1], t[2]], [t[0], t[1], t[2]], [f[0], f[1], t[2]], [t[0], f[1], t[2]]],
  north: (f, t) => [[t[0], t[1], f[2]], [f[0], t[1], f[2]], [t[0], f[1], f[2]], [f[0], f[1], f[2]]],
};
const OUT: Record<string, V3> = { east: [1, 0, 0], west: [-1, 0, 0], up: [0, 1, 0], down: [0, -1, 0], south: [0, 0, 1], north: [0, 0, -1] };

/** Развёртка «коробкой»: все шесть граней лежат рядом, место каждой выходит из размеров куба. */
export function boxUv(e: Elem, whole = true): Record<string, number[]> {
  const size = e.to!.map((v, i) => { const s = v - e.from![i]!; return whole ? Math.floor(s + 1e-6) : s; }) as V3;
  const [x, y, z] = size, [u, v] = e.uv_offset ?? [0, 0];
  const at: Record<string, [number, number, number, number]> = {
    east: [0, z, z, y], west: [z + x, z, z, y], up: [z + x, z, -x, -z], down: [z + x * 2, 0, -x, z], south: [z * 2 + x, z, x, y], north: [z, z, x, y],
  };
  if (e.mirror_uv) {
    for (const k of Object.keys(at)) { const a = at[k]!; a[0] += a[2]; a[2] *= -1; }
    [at.east, at.west] = [at.west!, at.east!];
  }
  return Object.fromEntries(Object.entries(at).map(([k, [a, b, w, h]]) => [k, [a + u, b + v, a + u + w, b + v + h]]));
}

class Pile {
  pos: number[] = []; norm: number[] = []; uv: number[] = []; index: number[] = [];
  add(points: Vector3[], normals: Vector3[], uvs: [number, number][], order: number[]) {
    const from = this.pos.length / 3;
    points.forEach((p, i) => { this.pos.push(p.x, p.y, p.z); this.norm.push(normals[i]!.x, normals[i]!.y, normals[i]!.z); this.uv.push(...uvs[i]!); });
    this.index.push(...order.map((i) => i + from));
  }
  build() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.norm), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setIndex(this.index);
    return g;
  }
}

/** Порядок углов четырёхугольника без самопересечения: в файле они могут идти крест-накрест. */
export function ring(p: Vector3[]): number[] {
  if (p.length !== 4) return p.map((_, i) => i);
  for (const o of [[0, 1, 2, 3], [0, 1, 3, 2], [0, 2, 1, 3]]) {
    const turns = o.map((_, i) => { const a = p[o[i]!]!, b = p[o[(i + 1) % 4]!]!, c = p[o[(i + 2) % 4]!]!; return b.clone().sub(a).cross(c.clone().sub(b)); });
    if (turns.every((n) => n.dot(turns[0]!) >= -1e-9) && turns[0]!.lengthSq() + turns[1]!.lengthSq() > 0) return o;
  }
  return [0, 1, 2, 3];
}

/* Анимация */

/** Значение ключа. Формулы Molang не считаем: вместо них берём число, с которого строка начинается, или ноль. */
const num = (v: number | string | undefined) => (typeof v === 'number' ? v : Number.parseFloat(v ?? '') || 0);
const isMath = (v: number | string | undefined) => typeof v === 'string' && v.trim() !== '' && !Number.isFinite(Number(v));

function sample(keys: Key[], axis: 0 | 1 | 2, t: number, loop: boolean): number {
  const name = 'xyz'[axis]!;
  const value = (k: Key, last: boolean) => num((last ? k.data_points.at(-1) : k.data_points[0])?.[name]);
  let i = keys.findIndex((k) => k.time >= t - 1e-6);
  if (i < 0) return value(keys.at(-1)!, true);
  if (Math.abs(keys[i]!.time - t) < 1e-6) return value(keys[i]!, true);
  if (i === 0) return value(keys[0]!, false);
  const a = keys[i - 1]!, b = keys[i]!, k = (t - a.time) / (b.time - a.time);
  const va = value(a, true), vb = value(b, false);
  if (a.interpolation === 'step') return va;
  if (a.interpolation === 'catmullrom' || b.interpolation === 'catmullrom') {
    const wrap = loop && keys.length >= 3;
    const before = a.data_points.length === 1 ? (keys[i - 2] ?? (wrap ? keys.at(-2) : undefined)) : undefined;
    const after = b.data_points.length === 1 ? (keys[i + 1] ?? (wrap ? keys[1] : undefined)) : undefined;
    const pts = [...(before ? [new Vector2(0, value(before, true))] : []), new Vector2(0, va), new Vector2(0, vb), ...(after ? [new Vector2(0, value(after, false))] : [])];
    return new SplineCurve(pts).getPoint((k + (before ? 1 : 0)) / (pts.length - 1)).y;
  }
  if (a.interpolation === 'bezier' || b.interpolation === 'bezier') {
    const gap = b.time - a.time;
    const out = a.interpolation === 'bezier' ? [MathUtils.clamp(a.bezier_right_time?.[axis] ?? 0.1, 0, gap), a.bezier_right_value?.[axis] ?? 0] : [0, 0];
    const into = b.interpolation === 'bezier' ? [MathUtils.clamp(b.bezier_left_time?.[axis] ?? -0.1, -gap, 0), b.bezier_left_value?.[axis] ?? 0] : [0, 0];
    const c = new CubicBezierCurve(new Vector2(a.time, va), new Vector2(a.time + out[0]!, va + out[1]!), new Vector2(b.time + into[0]!, vb + into[1]!), new Vector2(b.time, vb));
    let [lo, hi] = [0, 1];
    for (let n = 0; n < 24; n++) { const m = (lo + hi) / 2; if (c.getPoint(m).x < t) lo = m; else hi = m; }
    return c.getPoint((lo + hi) / 2).y;
  }
  return va + (vb - va) * k;
}

/** До пятой версии Blockbench хранил часть осей наоборот. */
function straighten(anims: Anim[]) {
  const flip = (v: number | string | undefined) => (typeof v === 'number' || (typeof v === 'string' && Number.isFinite(Number(v)) && v.trim()) ? -Number(v) : isMath(v) ? `-(${v})` : v);
  for (const k of anims.flatMap((a) => Object.values(a.animators ?? {})).flatMap((x) => x.keyframes ?? [])) {
    const sides = k.channel === 'rotation' ? [0, 1] : k.channel === 'position' ? [0] : [];
    for (const i of sides) {
      const name = 'xyz'[i]!;
      for (const p of k.data_points ?? []) if (p[name] !== undefined) p[name] = flip(p[name])!;
      for (const h of [k.bezier_left_value, k.bezier_right_value]) if (h) h[i as 0 | 1] *= -1;
    }
  }
}

const STEP = 1 / 40;
function clipOf(a: Anim, bones: Map<string, Group>): { clip: AnimationClip; math: boolean } | null {
  const tracks: KeyframeTrack[] = [];
  const loop = a.loop === 'loop';
  let math = false;
  const end = a.length || Math.max(0, ...Object.values(a.animators ?? {}).flatMap((x) => (x.keyframes ?? []).map((k) => k.time)));
  for (const [id, x] of Object.entries(a.animators ?? {})) {
    const bone = bones.get(id) ?? [...bones.values()].find((b) => b.userData.name === x.name);
    if (!bone) continue;
    for (const channel of ['rotation', 'position', 'scale']) {
      const keys = (x.keyframes ?? []).filter((k) => k.channel === channel && k.data_points?.length).sort((p, q) => p.time - q.time);
      if (!keys.length) continue;
      math ||= keys.some((k) => k.data_points.some((p) => isMath(p.x) || isMath(p.y) || isMath(p.z)));
      const times = new Set<number>();
      if (keys.length > 1) for (let t = 0; t < end; t += STEP) times.add(t);
      for (const k of keys) { times.add(k.time); if (k.interpolation === 'step' || k.data_points.length > 1) times.add(k.time + 1e-4); if (k.time > 0) times.add(Math.max(0, k.time - 1e-4)); }
      times.add(0); times.add(end);
      const list = [...times].filter((t) => t <= end + 1e-9).sort((p, q) => p - q);
      const at = (t: number) => ([0, 1, 2] as const).map((i) => sample(keys, i, t, loop)) as V3;
      const values: number[] = [];
      const { x: rx, y: ry, z: rz } = bone.rotation;
      for (const t of list) {
        const v = at(t);
        if (channel === 'rotation') values.push(...new Quaternion().setFromEuler(new Euler(rx + v[0] * RAD, ry + v[1] * RAD, rz + v[2] * RAD, 'ZYX')).toArray());
        else if (channel === 'position') values.push(bone.position.x + v[0], bone.position.y + v[1], bone.position.z + v[2]);
        else values.push(...v.map((n) => n || 1e-5));
      }
      if (channel === 'rotation') for (let i = 4; i < values.length; i += 4) if (values[i]! * values[i - 4]! + values[i + 1]! * values[i - 3]! + values[i + 2]! * values[i - 2]! + values[i + 3]! * values[i - 1]! < 0) for (let k = 0; k < 4; k++) values[i + k]! *= -1;
      tracks.push(channel === 'rotation' ? new QuaternionKeyframeTrack(`${bone.name}.quaternion`, list, values) : new VectorKeyframeTrack(`${bone.name}.${channel}`, list, values, InterpolateLinear));
    }
  }
  if (!tracks.length) return null;
  const clip = new AnimationClip(a.name || '…', end, tracks);
  (clip.userData ??= {}).loop = a.loop === 'loop' || a.loop === undefined ? LoopRepeat : LoopOnce;
  return { clip, math };
}

/* Сборка */

export interface Built { root: Object3D; clips: AnimationClip[]; math: boolean }
/** `picture` готовит текстуру: из самого файла или из картинки рядом с ним. */
export function buildBlockbench(p: Project, picture: (tex: Tex) => Texture | null): Built {
  if (!p || typeof p !== 'object' || (!p.elements && !p.cubes)) throw new ModelError('bad');
  const version = p.meta?.format_version;
  const elems = new Map((p.elements ?? p.cubes ?? []).map((e) => [e.uuid, e]));
  const groups = new Map((p.groups ?? []).map((g) => [g.uuid, g]));
  const textures = p.textures ?? [];
  const res = p.resolution ?? { width: 16, height: 16 };
  const ownUv = OWN_UV.has(p.meta?.model_format ?? '');

  const mats = new Map<Tex | null, Material>();
  const material = (tex: Tex | null) => {
    let m = mats.get(tex);
    if (!m) {
      const map = tex && picture(tex);
      const std = new MeshStandardMaterial({ name: tex?.name ?? '', color: map ? 0xffffff : 0xb7c0cc, roughness: 0.9, metalness: 0, side: DoubleSide, alphaTest: map ? 0.05 : 0 });
      if (map) { map.colorSpace = SRGBColorSpace; std.map = map; std.transparent = false; if (tex.render_mode === 'emissive') { std.emissiveMap = map; std.emissive.set(0xffffff); } if (tex.render_mode === 'additive') { std.transparent = true; std.blending = AdditiveBlending; std.depthWrite = false; } }
      mats.set(tex, (m = std));
    }
    return m;
  };
  const texOf = (f: Face): Tex | null | undefined => {
    if (f.texture === null) return undefined;
    if (typeof f.texture === 'number') return textures[f.texture] ?? null;
    if (typeof f.texture === 'string') return textures.find((t) => t.uuid === f.texture || t.id === f.texture) ?? null;
    return textures[0] ?? null;
  };
  /** Размер развёртки и сколько кадров анимированной текстуры стоят друг под другом. */
  const uvSize = (tex: Tex | null) => {
    const w = (ownUv && tex?.uv_width) || res.width, h = (ownUv && tex?.uv_height) || res.height;
    const frames = tex?.width && tex.height ? Math.max(1, Math.round((tex.height / tex.width) / (h / w))) : 1;
    return { w, h: h * (frames > 1 ? frames : 1) };
  };

  const bones = new Map<string, Group>();
  let next = 0;
  const build = (list: (Node | string)[], into: Group, origin: V3) => {
    const piles = new Map<Tex | null, Pile>();
    const pile = (t: Tex | null) => { let x = piles.get(t); if (!x) piles.set(t, (x = new Pile())); return x; };
    for (const item of list) {
      const own = typeof item === 'string' ? undefined : { ...(elems.get(item.uuid ?? '') as Node | undefined), ...groups.get(item.uuid), ...item };
      if (own?.children) {
        if (own.visibility === false) continue;
        const o = own.origin ?? [0, 0, 0];
        const g = new Group();
        g.name = `b${next++}`;
        g.userData.name = own.name ?? '';
        g.position.set(o[0] - origin[0], o[1] - origin[1], o[2] - origin[2]);
        const r = own.rotation && (older(version, '3.2') < 0 && version ? [own.rotation[0], own.rotation[1], -own.rotation[2]] as V3 : own.rotation);
        g.rotation.copy(turn(r));
        into.add(g);
        if (own.uuid) bones.set(own.uuid, g);
        build(own.children, g, o);
        continue;
      }
      const e = elems.get(typeof item === 'string' ? item : item.uuid ?? '');
      if (!e || e.visibility === false) continue;
      const o = e.origin ?? [0, 0, 0];
      const rot: V3 | undefined = Array.isArray(e.rotation) ? e.rotation : undefined;
      const m = new Matrix4().makeRotationFromEuler(turn(rot)).setPosition(o[0] - origin[0], o[1] - origin[1], o[2] - origin[2]);
      if (e.type === 'mesh' && e.vertices && e.faces) addMesh(e, m, pile);
      else if (e.from && e.to && (e.type ?? 'cube') === 'cube') addCube(e, m, o, pile);
    }
    for (const [tex, x] of piles) if (x.index.length) into.add(new Mesh(x.build(), material(tex)));
  };
  const addCube = (e: Elem, m: Matrix4, o: V3, pile: (t: Tex | null) => Pile) => {
    const grow = e.inflate ?? 0, s = e.stretch ?? [1, 1, 1];
    const from = [0, 1, 2].map((i) => { const half = (e.to![i]! - e.from![i]!) / 2; return e.from![i]! + half - (half + grow) * s[i]! - o[i]!; }) as V3;
    const to = [0, 1, 2].map((i) => { const half = (e.to![i]! - e.from![i]!) / 2; return e.from![i]! + half + (half + grow) * s[i]! - o[i]!; }) as V3;
    const boxed = e.box_uv ?? p.meta?.box_uv ?? false;
    const auto = boxed ? boxUv(e, p.meta?.model_format !== 'modded_entity') : null;
    for (const [side, corners] of Object.entries(SIDES)) {
      const f = e.faces ? e.faces[side] : {};
      if (!f || f.enabled === false) continue;
      const tex = texOf(f);
      if (tex === undefined) continue;
      const { w, h } = uvSize(tex);
      const uv = auto?.[side] ?? (Array.isArray(f.uv) ? f.uv : [0, 0, w, h]);
      let c: [number, number][] = [[uv[0]!, uv[1]!], [uv[2]!, uv[1]!], [uv[0]!, uv[3]!], [uv[2]!, uv[3]!]];
      for (let r = f.rotation ?? 0; r > 0; r -= 90) c = [c[2]!, c[0]!, c[3]!, c[1]!];
      const n = new Vector3(...OUT[side]!).transformDirection(m);
      pile(tex).add(corners(from, to).map((v) => new Vector3(...v).applyMatrix4(m)), [n, n, n, n], c.map(([a, b]) => [a / w, 1 - b / h]), [0, 2, 1, 2, 3, 1]);
    }
  };
  const addMesh = (e: Elem, m: Matrix4, pile: (t: Tex | null) => Pile) => {
    const at = new Map(Object.entries(e.vertices!).map(([k, v]) => [k, new Vector3(...v).applyMatrix4(m)]));
    const faces = Object.values(e.faces!).filter((f) => (f.vertices?.length ?? 0) >= 3 && f.vertices!.every((k) => at.has(k))).map((f) => {
      const pts = f.vertices!.map((k) => at.get(k)!), o = ring(pts);
      return { f, pts, o, n: pts[o[1]!]!.clone().sub(pts[o[0]!]!).cross(pts[o[2]!]!.clone().sub(pts[o[0]!]!)) };
    });
    const soft = new Map<string, Vector3>();
    if (e.shading === 'smooth') for (const { f, n } of faces) for (const k of f.vertices!) soft.set(k, (soft.get(k) ?? new Vector3()).add(n));
    for (const { f, pts, o, n } of faces) {
      const tex = texOf(f);
      if (tex === undefined) continue;
      const { w, h } = uvSize(tex);
      const flat = n.clone().normalize();
      const uv = f.uv as Record<string, [number, number]> | undefined;
      pile(tex).add(pts, f.vertices!.map((k) => soft.get(k)?.clone().normalize() ?? flat), f.vertices!.map((k) => [(uv?.[k]?.[0] ?? 0) / w, 1 - (uv?.[k]?.[1] ?? 0) / h]), o.length === 4 ? [o[0]!, o[1]!, o[2]!, o[0]!, o[2]!, o[3]!] : o);
    }
  };

  const root = new Group();
  build(p.outliner?.length ? p.outliner : [...elems.keys()], root, [0, 0, 0]);
  const anims = p.animations ?? [];
  if (anims.length && older(version, '5.0') < 0) straighten(anims);
  const made = anims.map((a) => clipOf(a, bones)).filter((x) => x !== null);
  return { root, clips: made.map((x) => x.clip), math: made.some((x) => x.math) };
}
