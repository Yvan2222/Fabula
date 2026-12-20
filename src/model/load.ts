import {
  Box3, BufferGeometry, LoadingManager, Mesh, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, TextureLoader, type Color, type Material, type MeshPhongMaterial, type Object3D, type Texture,
} from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import { dirOf, extOf, nameOf } from '../core/tree';
import { buildBlockbench, type Project } from './bbmodel';
import { MtlMaterials, readMtl } from './mtl';
import { ModelError, type Loaded } from './types';

/** Что загрузчику нужно знать о проекте: файлы рядом с моделью и адрес каждого. */
export interface Source { path: string; near: string[]; url: (path: string) => string; zUp: boolean }

const BASE = 'm:/';
const fold = (s: string) => s.replace(/^.*[\\/]/, '').toLowerCase();
const isOutside = (url: string) => /^(data|blob):/.test(url);
const plain = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** Находит файл, который упомянула модель: по имени, сначала рядом с ней, потом глубже. Пути с чужого компьютера не мешают. */
export function finder(path: string, near: string[]) {
  const home = dirOf(path);
  const byName = new Map<string, string>();
  const far = (p: string) => (dirOf(p) === home ? 0 : p.startsWith(`${home}/`) ? 1 : 2) * 100 + p.split('/').length;
  for (const p of [...near].sort((a, b) => far(b) - far(a))) byName.set(fold(p), p);
  return (asked: string): string | null => {
    const raw = asked.startsWith(BASE) ? asked.slice(BASE.length) : asked;
    return byName.get(fold(raw)) ?? byName.get(fold(plain(raw))) ?? null;
  };
}

const read = async (src: Source, path: string) => {
  const r = await fetch(src.url(path)).catch(() => null);
  if (!r?.ok) throw new ModelError('gone', path);
  return r.arrayBuffer();
};
const text = (b: ArrayBuffer) => new TextDecoder().decode(b);
/** Окно успевает показать, что идёт работа, прежде чем разбор займёт его целиком. */
const breathe = () => new Promise((r) => setTimeout(r));

export async function loadModel(src: Source): Promise<Loaded> {
  const find = finder(src.path, src.near);
  const missing = new Set<string>();
  const manager = new LoadingManager();
  let busy = false;
  const waiting: (() => void)[] = [];
  manager.onStart = () => { busy = true; };
  manager.onLoad = () => { busy = false; waiting.splice(0).forEach((f) => f()); };
  manager.onError = (url) => { if (!isOutside(url)) missing.add(plain(nameOf(url.replace(/\?.*$/, '').replace(/%2F|%5C/gi, '/')))); };
  manager.setURLModifier((url) => {
    if (isOutside(url)) return url;
    const found = find(url);
    if (found) return src.url(found);
    missing.add(plain(url.replace(/^.*[\\/]/, '')));
    // Вместо потерянной картинки белая точка: цвет материала останется виден.
    return 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==';
  });
  manager.addHandler(/\.tga$/i, new TGALoader(manager));
  const textures = new Map<string, Texture>();
  const texture = (file: string) => {
    const have = textures.get(file);
    if (have) return have.clone();
    const loader = manager.getHandler(file) as TextureLoader | null;
    const t = (loader ?? new TextureLoader(manager)).load(`${BASE}${encodeURIComponent(file)}`);
    t.wrapS = t.wrapT = RepeatWrapping;
    textures.set(file, t);
    return t;
  };

  const ext = extOf(src.path);
  const bytes = await read(src, src.path);
  await breathe();
  const out: Loaded = { root: null as unknown as Object3D, clips: [], missing: [], front: 1, tris: 0 };
  try {
    switch (ext) {
      case 'obj': {
        const body = text(bytes);
        const libs = [...body.slice(0, 262144).matchAll(/^[ \t]*mtllib[ \t]+(.+?)[ \t\r]*$/gm)].map((m) => m[1]!);
        const specs: ReturnType<typeof readMtl> = new Map();
        for (const lib of libs) {
          const path = find(lib);
          if (path) for (const [k, v] of readMtl(text(await read(src, path)))) specs.set(k, v); else missing.add(fold(lib) === lib.toLowerCase() ? lib : nameOf(lib.replaceAll('\\', '/')));
        }
        // Экспортёр мог не записать имя MTL, а файл рядом есть.
        const twin = libs.length ? null : find(src.path.replace(/\.obj$/i, '.mtl'));
        if (twin) for (const [k, v] of readMtl(text(await read(src, twin)))) specs.set(k, v);
        const loader = new OBJLoader(manager);
        // Загрузчику нужны только имена материалов, сами материалы собираем здесь.
        loader.setMaterials(new MtlMaterials(specs, texture) as unknown as Parameters<OBJLoader['setMaterials']>[0]);
        out.root = loader.parse(body);
        break;
      }
      case 'glb': case 'gltf': {
        const g = await new GLTFLoader(manager).parseAsync(ext === 'glb' ? bytes : text(bytes), BASE);
        out.root = g.scene;
        out.clips = g.animations;
        break;
      }
      case 'fbx': {
        out.root = new FBXLoader(manager).parse(bytes, BASE);
        out.clips = out.root.animations;
        break;
      }
      case 'bbmodel': {
        const p = JSON.parse(text(bytes).replace(/^\uFEFF/, '')) as Project;
        const built = buildBlockbench(p, (tex) => {
          const own = tex.source?.startsWith('data:') ? new TextureLoader(manager).load(tex.source) : tex.name || tex.path ? texture(tex.name || tex.path!) : null;
          return own;
        });
        out.root = built.root;
        out.clips = built.clips;
        out.front = -1;
        break;
      }
      default: throw new ModelError('bad');
    }
  } catch (e) {
    if (e instanceof ModelError) throw e;
    const why = e instanceof Error ? e.message : String(e);
    throw new ModelError(/draco|meshopt|ktx2|basis/i.test(why) ? 'packed' : 'bad', why);
  }
  if (busy) await new Promise<void>((r) => waiting.push(r));
  settle(out, src.zUp && (ext === 'obj' || ext === 'fbx'));
  out.missing = [...missing];
  return out;
}

/** Приводит модели разных форматов к одному виду: без чужих ламп и камер, с понятными материалами. */
function settle(out: Loaded, zUp: boolean) {
  const extra: Object3D[] = [];
  const done = new Map<Material, Material>();
  out.root.traverse((o) => {
    if ('isLight' in o || 'isCamera' in o) extra.push(o);
    if (!(o instanceof Mesh)) return;
    const g = o.geometry as BufferGeometry;
    out.tris += (g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3;
    o.frustumCulled = false;
    const swap = (m: Material) => { let x = done.get(m); if (!x) done.set(m, (x = standard(m))); return x; };
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material as Material);
  });
  extra.forEach((o) => o.removeFromParent());
  if (zUp) { out.root.rotation.x -= Math.PI / 2; out.root.updateMatrixWorld(true); }
  if (!out.tris || new Box3().setFromObject(out.root).isEmpty()) throw new ModelError('empty');
}

/** FBX приходит с глянцевыми материалами Фонга: пиксельная текстура на них бликует, как пластик. */
function standard(m: Material): Material {
  if (!('isMeshPhongMaterial' in m) && !('isMeshLambertMaterial' in m)) return m;
  const p = m as MeshPhongMaterial;
  const s = new MeshStandardMaterial({
    name: p.name, color: p.color, map: p.map, normalMap: p.normalMap, bumpMap: p.bumpMap, emissive: p.emissive as Color, emissiveMap: p.emissiveMap, emissiveIntensity: p.emissiveIntensity,
    opacity: p.opacity, transparent: p.opacity < 1, side: p.side, vertexColors: p.vertexColors, roughness: 0.85, metalness: 0, alphaTest: p.alphaMap || (p.map && p.transparent) ? 0.5 : 0,
  });
  if (s.map) { s.map.colorSpace = SRGBColorSpace; s.color.set(0xffffff); }
  return s;
}

/** Освобождает память видеокарты. */
export function freeModel({ root }: Loaded) {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    (o.geometry as BufferGeometry).dispose();
    for (const m of [o.material].flat() as Material[]) {
      for (const v of Object.values(m)) if (v && typeof v === 'object' && 'isTexture' in v) (v as Texture).dispose();
      m.dispose();
    }
  });
}
