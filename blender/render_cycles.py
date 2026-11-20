"""
Offline Blender Cycles Hero Renderer (AgX + 70mm Telephoto + Compositor Glare)
------------------------------------------------------------------------------
Blender is not currently installed on this workstation. Once Blender 4.0+ is
installed (e.g. `sudo dnf install blender` or `flatpak install flathub org.blender.Blender`),
run this script headless to render 4K Cycles stills or an image sequence from your
exact GLB starships for scroll-scrubbing or hero backdrops:

    blender --background --python blender/render_cycles.py
"""

import math
import os
import bpy
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ISD_PATH = os.path.join(ROOT, "imperial_class_star_destroyer.glb")
VEN_PATH = os.path.join(ROOT, "venator_class_star_destroyer.glb")
OUT_DIR = os.path.join(ROOT, "blender", "renders")
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup_cycles(samples=128, res_x=2560, res_y=1080):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 8
    scene.render.resolution_x = res_x
    scene.render.resolution_y = res_y
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_depth = "16"

    # AgX filmic color management
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = 0.0

    # Pure #020305 obsidian void world
    world = bpy.data.worlds.new("EclipseVoid")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.0007, 0.0010, 0.0018, 1.0)
        bg.inputs[1].default_value = 1.0


def setup_compositor():
    scene = bpy.context.scene
    scene.use_nodes = True
    tree = scene.node_tree
    tree.nodes.clear()

    rl = tree.nodes.new("CompositorNodeRLayers")
    glare_fog = tree.nodes.new("CompositorNodeGlare")
    glare_fog.glare_type = "FOG_GLOW"
    glare_fog.quality = "HIGH"
    glare_fog.threshold = 1.4
    glare_fog.size = 8
    glare_fog.mix = 0.0

    glare_streak = tree.nodes.new("CompositorNodeGlare")
    glare_streak.glare_type = "STREAKS"
    glare_streak.streaks = 2
    glare_streak.angle_offset = 0.0
    glare_streak.threshold = 3.5
    glare_streak.fade = 0.92
    glare_streak.mix = -0.3

    comp = tree.nodes.new("CompositorNodeComposite")

    tree.links.new(rl.outputs["Image"], glare_fog.inputs["Image"])
    tree.links.new(glare_fog.outputs["Image"], glare_streak.inputs["Image"])
    tree.links.new(glare_streak.outputs["Image"], comp.inputs["Image"])


def import_normalized(glb_path, target_length):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=glb_path)
    added = [o for o in bpy.context.scene.objects if o not in before]

    parent = bpy.data.objects.new(os.path.basename(glb_path), None)
    bpy.context.scene.collection.objects.link(parent)
    for o in added:
        if o.parent is None:
            o.parent = parent

    bpy.context.view_layer.update()
    pts = []
    for o in added:
        if o.type == "MESH":
            for corner in o.bound_box:
                pts.append(o.matrix_world @ Vector(corner))

    xs = [p.x for p in pts]
    ys = [p.y for p in pts]
    zs = [p.z for p in pts]
    size = Vector((max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs)))
    center = Vector(((max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2, (max(zs) + min(zs)) / 2))

    scale = target_length / max(size.x, size.y, size.z)
    parent.scale = (scale, scale, scale)
    parent.location = -center * scale
    bpy.context.view_layer.update()
    return parent


def aim_object(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def main():
    clear_scene()
    setup_cycles(samples=128, res_x=2560, res_y=1080)
    setup_compositor()

    isd = import_normalized(ISD_PATH, 120.0)
    ven = import_normalized(VEN_PATH, 85.0)
    ven.location = (-96.0, 116.0, -8.0)

    isd_dark_a = import_normalized(ISD_PATH, 120.0)
    isd_dark_a.location = (184.0, 220.0, 24.0)
    isd_dark_a.rotation_euler = (0.0, 0.0, -0.14)

    isd_dark_b = import_normalized(ISD_PATH, 120.0)
    isd_dark_b.location = (146.0, 148.0, 2.0)
    isd_dark_b.rotation_euler = (0.0, 0.0, -0.11)

    # Hard solar key + cool back rim
    sun_data = bpy.data.lights.new("SolarKey", type="SUN")
    sun_data.energy = 6.0
    sun_data.angle = math.radians(0.55)
    sun_data.color = (1.0, 0.94, 0.85)
    sun_obj = bpy.data.objects.new("SolarKey", sun_data)
    bpy.context.scene.collection.objects.link(sun_obj)

    rim_data = bpy.data.lights.new("CoolRim", type="SUN")
    rim_data.energy = 0.8
    rim_data.color = (0.55, 0.72, 1.0)
    rim_obj = bpy.data.objects.new("CoolRim", rim_data)
    bpy.context.scene.collection.objects.link(rim_obj)
    rim_obj.rotation_euler = (math.radians(78), 0, math.radians(-140))

    cam_data = bpy.data.cameras.new("CinemaCam")
    cam_data.lens = 85.0  # Telephoto compression (~24 deg vertical FOV)
    cam_data.clip_end = 5000.0
    cam_data.dof.use_dof = True
    cam_data.dof.aperture_fstop = 4.0
    cam_obj = bpy.data.objects.new("CinemaCam", cam_data)
    bpy.context.scene.collection.objects.link(cam_obj)
    bpy.context.scene.camera = cam_obj

    shots = [
        ("cycles_01_arrival", (58, -134, -9.5), (-22, 4, -1.5), (math.radians(86), 0, math.radians(20)), 2.2),
        ("cycles_02_blockade", (104, -152, 22), (-42, 46, -2), (math.radians(75), 0, math.radians(52)), 5.8),
        ("cycles_03_planet_horizon", (-51.3, -17.7, 12.0), (-15.5, 38.3, 6.2), (math.radians(82), 0, math.radians(-142)), 6.5),
        ("cycles_04_eclipse_bridge", (-72, 20, 10.5), (8, 46.5, 14.5), (math.radians(82), 0, math.radians(-135)), 3.2),
        ("cycles_05_ignition", (38, 140, -12.5), (-10, 44, -5), (math.radians(87), 0, math.radians(175)), 0.8),
    ]

    for name, cam_pos, target, sun_rot, energy in shots:
        cam_obj.location = Vector(cam_pos)
        aim_object(cam_obj, target)
        cam_data.dof.focus_distance = (Vector(cam_pos) - Vector(target)).length
        sun_obj.rotation_euler = sun_rot
        sun_data.energy = energy
        bpy.context.scene.render.filepath = os.path.join(OUT_DIR, f"{name}.png")
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
