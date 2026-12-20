import { Color, MeshStandardMaterial, SRGBColorSpace, Vector2, type Material, type Texture } from 'three';

interface Found { file: string; scale: [number, number]; offset: [number, number]; bump: number }
interface Spec { nums: Record<string, number[]>; maps: Record<string, Found> }

/** Имя картинки с настройками: `-s 1 1 1 -bm 0.5 textures\тело рыцаря.png`. В имени бывают пробелы. */
export function mapOf(value: string): Found {
  const out: Found = { file: '', scale: [1, 1], offset: [0, 0], bump: 1 };
  let rest = value.trim();
  for (let m; (m = /^-(\w+)((?:\s+(?:-?[\d.]+(?:e[-+]?\d+)?|on|off|[rgbmlz](?=\s)|sphere|cube_\w+))+)\s+/i.exec(rest)); rest = rest.slice(m[0].length)) {
    const nums = m[2]!.trim().split(/\s+/).map(Number);
    if (m[1] === 's') out.scale = [nums[0] || 1, nums[1] ?? nums[0] ?? 1];
    if (m[1] === 'o') out.offset = [nums[0] || 0, nums[1] || 0];
    if (m[1] === 'bm') out.bump = nums[0] ?? 1;
  }
  out.file = rest;
  return out;
}

export function readMtl(text: string): Map<string, Spec> {
  const out = new Map<string, Spec>();
  let now: Spec | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const cut = line.search(/\s/);
    if (cut < 0 || line[0] === '#') continue;
    const key = line.slice(0, cut).toLowerCase(), value = line.slice(cut).trim();
    if (key === 'newmtl') out.set(value, (now = { nums: {}, maps: {} }));
    else if (!now) continue;
    else if (/^(map_|bump$|norm$|disp$)/.test(key)) now.maps[key] = mapOf(value);
    else { const nums = value.split(/\s+/).map(Number); if (nums.every(Number.isFinite)) now.nums[key] = nums; }
  }
  return out;
}

/** Материалы из MTL. Blender записывает туда же шероховатость (в Ns) и металл (в Ka при illum 3). */
export class MtlMaterials {
  private made = new Map<string, Material>();
  constructor(private specs: Map<string, Spec>, private texture: (file: string) => Texture) {}

  create(name: string): Material {
    const have = this.made.get(name);
    if (have) return have;
    const m = new MeshStandardMaterial({ name, color: 0xffffff, roughness: 0.85, metalness: 0 });
    const spec = this.specs.get(name);
    if (spec) this.fill(m, spec);
    this.made.set(name, m);
    return m;
  }

  private fill(m: MeshStandardMaterial, { nums, maps }: Spec) {
    const load = (f: Found) => { const t = this.texture(f.file); t.repeat.set(...f.scale); t.offset.set(...f.offset); return t; };
    const rgb = (key: string) => { const v = nums[key]; return v && v.length >= 3 ? new Color().setRGB(v[0]!, v[1]!, v[2]!, SRGBColorSpace) : null; };
    if (nums.pr) m.roughness = nums.pr[0]!;
    else if (nums.ns) m.roughness = Math.min(1, Math.max(0.25, 1 - Math.sqrt(Math.min(1000, nums.ns[0]!) / 1000)));
    if (nums.pm) m.metalness = nums.pm[0]!;
    else if (nums.illum?.[0] === 3) m.metalness = nums.ka?.[0] ?? 0;
    // С картинкой цвет Kd обычно остаётся от старой заливки: Blender его тогда не пишет, а другие пишут чёрный.
    const kd = rgb('kd');
    if (maps.map_kd) { m.map = load(maps.map_kd); m.map.colorSpace = SRGBColorSpace; } else if (kd) m.color = kd;
    const glow = maps.map_ke, ke = rgb('ke');
    if (glow) { m.emissiveMap = load(glow); m.emissiveMap.colorSpace = SRGBColorSpace; m.emissive.set(0xffffff); } else if (ke) m.emissive = ke;
    const bump = maps.norm ?? maps.map_bump ?? maps.bump;
    if (bump) {
      const t = load(bump);
      // Blender называет картой рельефа и обычную карту нормалей, поэтому судим по имени.
      if (maps.norm || /normal|нормал|nrm|_n\./i.test(bump.file)) { m.normalMap = t; m.normalScale = new Vector2(bump.bump, bump.bump); } else { m.bumpMap = t; m.bumpScale = bump.bump; }
    }
    if (maps.map_pr ?? maps.map_ns) { if (maps.map_pr) m.roughnessMap = load(maps.map_pr); }
    if (maps.map_pm) m.metalnessMap = load(maps.map_pm);
    const solid = nums.d?.[0] ?? (nums.tr ? 1 - nums.tr[0]! : 1);
    if (maps.map_d) m.alphaTest = 0.5;
    if (solid < 1) { m.opacity = solid; m.transparent = true; }
  }
}
