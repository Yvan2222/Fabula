"""Рыцарь из блоков: скелет, пиксельные текстуры 16×16, взмах мечом. Выгрузка OBJ, GLB, FBX настоящим Blender."""
import bpy, math, os, random, sys
out = sys.argv[-1]
tex = os.path.join(out, 'textures'); os.makedirs(tex, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
random.seed(4)

def picture(name, base, paint=None):
    img = bpy.data.images.new(name, 16, 16, alpha=True)
    px = []
    for y in range(16):
        for x in range(16):
            k = 1 + random.uniform(-.14, .14)
            c = [min(1, v * k) for v in base] + [1]
            if paint:
                p = paint(x, y)
                if p: c = list(p)
            px += c
    img.pixels = px
    img.filepath_raw = os.path.join(tex, name + '.png'); img.file_format = 'PNG'; img.save()
    return img

def material(name, img, metal=0.0, rough=.85):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']; t = m.node_tree.nodes.new('ShaderNodeTexImage')
    t.image = img; t.interpolation = 'Closest'
    m.node_tree.links.new(t.outputs['Color'], b.inputs['Base Color'])
    if name == 'Плащ': m.node_tree.links.new(t.outputs['Alpha'], b.inputs['Alpha'])
    b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough
    return m

face = lambda x, y: (.95, .85, .3, 1) if y in (8, 9) and x in (4, 5, 10, 11) else (.08, .08, .1, 1) if 6 <= y <= 10 and 2 <= x <= 13 else None
M = {
    'Броня': material('Броня', picture('броня', (.55, .6, .68))),
    'Шлем': material('Шлем', picture('шлем лицо', (.6, .65, .74), face)),
    'Плащ': material('Плащ', picture('плащ', (.5, .12, .14), lambda x, y: (0, 0, 0, 0) if y < 3 and x % 4 < 2 else None)),
    'Красный': material('Красный', picture('плечо', (.8, .15, .12))),
    'Меч': material('Меч', picture('меч', (.8, .85, .92)), .9, .3),
}

arm = bpy.data.armatures.new('Скелет'); rig = bpy.data.objects.new('Скелет', arm)
bpy.context.scene.collection.objects.link(rig); bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='EDIT')
for n, h, t, p in [('root', (0,0,0), (0,0,.3), None), ('body', (0,0,.75), (0,0,1.5), 'root'), ('head', (0,0,1.5), (0,0,2), 'body'), ('arm.R', (-.38,0,1.4), (-.38,0,.8), 'body'), ('arm.L', (.38,0,1.4), (.38,0,.8), 'body'), ('leg.R', (-.13,0,.75), (-.13,0,0), 'root'), ('leg.L', (.13,0,.75), (.13,0,0), 'root')]:
    b = arm.edit_bones.new(n); b.head = h; b.tail = t
    if p: b.parent = arm.edit_bones[p]
bpy.ops.object.mode_set(mode='OBJECT')

parts = []
def box(name, c, s, mat, bone, front=None):
    """Персонаж смотрит на −Y, как принято в Blender."""
    bpy.ops.mesh.primitive_cube_add(size=1, location=c); o = bpy.context.object
    o.name = name; o.scale = s; bpy.ops.object.transform_apply(scale=True, location=True)
    o.data.materials.append(M[mat])
    if front:
        o.data.materials.append(M[front])
        for f in o.data.polygons:
            if f.normal.y < -.9: f.material_index = 1
    # Каждая грань показывает всю картинку, верх картинки вверху грани.
    uv = o.data.uv_layers.active.data
    for f in o.data.polygons:
        for li in f.loop_indices:
            v = o.data.vertices[o.data.loops[li].vertex_index].co
            lo = [c[i] - s[i] / 2 for i in range(3)]; q = [(v[i] - lo[i]) / s[i] for i in range(3)]
            n = f.normal
            uv[li].uv = (q[0] if n.y < -.5 else 1 - q[0], q[2]) if abs(n.y) > .5 else ((1 - q[1] if n.x < 0 else q[1]), q[2]) if abs(n.x) > .5 else (q[0], q[1])
    g = o.vertex_groups.new(name=bone); g.add(range(len(o.data.vertices)), 1, 'REPLACE')
    parts.append(o)
box('Тело', (0, 0, 1.12), (.5, .28, .75), 'Броня', 'body')
box('Голова', (0, 0, 1.75), (.5, .5, .5), 'Броня', 'head', 'Шлем')
box('Рука П', (-.38, 0, 1.12), (.24, .26, .75), 'Броня', 'arm.R')
box('Рука Л', (.38, 0, 1.12), (.24, .26, .75), 'Броня', 'arm.L')
box('Плечо Л', (.4, 0, 1.46), (.32, .34, .16), 'Красный', 'arm.L')
box('Нога П', (-.13, 0, .37), (.24, .26, .75), 'Броня', 'leg.R')
box('Нога Л', (.13, 0, .37), (.24, .26, .75), 'Броня', 'leg.L')
box('Плащ', (0, .17, .95), (.5, .03, 1.1), 'Плащ', 'body')
box('Клинок', (-.38, -.55, .78), (.06, 1.0, .12), 'Меч', 'arm.R')
bpy.ops.object.select_all(action='DESELECT')
for o in parts: o.select_set(True)
bpy.context.view_layer.objects.active = parts[0]; bpy.ops.object.join()
body = bpy.context.object; body.name = 'Рыцарь'; body.parent = rig
body.modifiers.new('Скелет', 'ARMATURE').object = rig

def action(name, keys, frames):
    act = bpy.data.actions.new(name)
    if not rig.animation_data: rig.animation_data_create()
    rig.animation_data.action = act
    for bone, seq in keys.items():
        p = rig.pose.bones[bone]; p.rotation_mode = 'XYZ'
        for f, r in seq:
            p.rotation_euler = [math.radians(v) for v in r]; p.keyframe_insert('rotation_euler', frame=f)
    tr = rig.animation_data.nla_tracks.new(); tr.name = name
    st = tr.strips.new(name, 1, act)
    rig.animation_data.action = None
    for p in rig.pose.bones: p.rotation_euler = (0, 0, 0)
action('Взмах', {'arm.R': [(1, (0,0,0)), (10, (-120,0,0)), (16, (20,0,0)), (24, (0,0,0))]}, 24)
action('Шаг', {'leg.R': [(1, (30,0,0)), (12, (-30,0,0)), (24, (30,0,0))], 'leg.L': [(1, (-30,0,0)), (12, (30,0,0)), (24, (-30,0,0))]}, 24)
bpy.context.scene.frame_end = 24

path = lambda e: os.path.join(out, 'рыцарь.' + e)
bpy.ops.wm.obj_export(filepath=path('obj'), path_mode='RELATIVE')
bpy.ops.export_scene.gltf(filepath=path('glb'), export_format='GLB')
bpy.ops.export_scene.fbx(filepath=path('fbx'), path_mode='RELATIVE', bake_anim_use_all_actions=False)
bpy.ops.wm.save_as_mainfile(filepath=path('blend'))
print(open(path('mtl')).read()[:900])
