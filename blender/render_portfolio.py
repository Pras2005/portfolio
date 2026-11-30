"""
Blender 5.1 Cycles Headless Renderer — Option A Hybrid VFX Pipeline
-------------------------------------------------------------------
Renders:
  1. --mode preview  : 5 fast Cycles keyframes (1280x536) for visual art-direction verification
  2. --mode sequence : 60-frame 2.39:1 scope Cycles base plate (1440x604 -> WebP in public/cinema/frames/)
                       + 4 transparent-alpha Cycles escort ship cutouts (public/cinema/cutouts/)
                       for live 60-120fps autonomous hyperspace overlay!
"""

import argparse
import math
import os
import sys
import time
import bpy
from mathutils import Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ISD_HERO = os.path.join(ROOT, "public", "models", "imperial_hero.glb")
ISD_LOD = os.path.join(ROOT, "public", "models", "imperial_lod.glb")
VEN_LOD = os.path.join(ROOT, "public", "models", "venator_lod.glb")
VEN_HERO = os.path.join(ROOT, "public", "models", "venator_hero.glb")


def gltf_to_blender(v):
    """Convert glTF Y-up (x, y, z) to Blender Z-up (x, -z, y)."""
    return Vector((v[0], -v[2], v[1]))


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def catmull_rom(pts, t):
    """Uniform Catmull-Rom interpolation across control points (t in [0, 1])."""
    n = len(pts) - 1
    scaled = max(0.0, min(1.0, t)) * n
    i = min(n - 1, int(math.floor(scaled)))
    u = scaled - i

    p0 = pts[max(0, i - 1)]
    p1 = pts[i]
    p2 = pts[min(n, i + 1)]
    p3 = pts[min(n, i + 2)]

    u2 = u * u
    u3 = u2 * u
    return 0.5 * (
        (2.0 * p1)
        + (-p0 + p2) * u
        + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * u2
        + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * u3
    )


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup_cycles(samples, res_x, res_y, transparent=False):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.032
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
    scene.cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 2
    scene.cycles.transmission_bounces = 1
    scene.cycles.transparent_max_bounces = 4
    scene.cycles.volume_bounces = 0
    scene.cycles.sample_clamp_indirect = 6.0

    scene.render.resolution_x = res_x
    scene.render.resolution_y = res_y
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = transparent
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA" if transparent else "RGB"
    scene.render.image_settings.color_depth = "8"

    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0


def setup_world_starfield():
    scene = bpy.context.scene
    world = bpy.data.worlds.new("EclipseVoid")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")

    # Subtle crisp pinpoint starfield on pure #020305 obsidian void (zero colorful nebula!)
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    vor = nt.nodes.new("ShaderNodeTexVoronoi")
    vor.inputs["Scale"].default_value = 340.0
    vor.inputs["Randomness"].default_value = 1.0

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (1.0, 1.0, 1.0, 1.0)
    ramp.color_ramp.elements[1].position = 0.055
    ramp.color_ramp.elements[1].color = (0.0, 0.0, 0.0, 1.0)

    # Secondary mask so stars are sparse and natural, not noisy snow
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 35.0
    mask_ramp = nt.nodes.new("ShaderNodeValToRGB")
    mask_ramp.color_ramp.elements[0].position = 0.52
    mask_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    mask_ramp.color_ramp.elements[1].position = 0.78
    mask_ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)

    mult = nt.nodes.new("ShaderNodeMath")
    mult.operation = "MULTIPLY"

    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    # Pure #020305 void linear floor
    mix.inputs["A"].default_value = (0.0005, 0.0008, 0.0014, 1.0)
    # Cool-white star tint
    mix.inputs["B"].default_value = (1.6, 1.75, 2.1, 1.0)

    nt.links.new(tex_coord.outputs["Generated"], vor.inputs["Vector"])
    nt.links.new(vor.outputs["Distance"], ramp.inputs["Fac"])
    nt.links.new(tex_coord.outputs["Generated"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], mask_ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], mult.inputs[0])
    nt.links.new(mask_ramp.outputs["Color"], mult.inputs[1])
    nt.links.new(mult.outputs["Value"], mix.inputs["Factor"])
    nt.links.new(mix.outputs["Result"], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = 1.0
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def setup_compositor(enable_glare=True):
    scene = bpy.context.scene
    ng = bpy.data.node_groups.new("CinemaComp", "CompositorNodeTree")
    ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    scene.compositing_node_group = ng

    rl = ng.nodes.new("CompositorNodeRLayers")
    out = ng.nodes.new("NodeGroupOutput")

    if not enable_glare:
        ng.links.new(rl.outputs["Image"], out.inputs["Image"])
        return

    bloom = ng.nodes.new("CompositorNodeGlare")
    bloom.inputs["Type"].default_value = "Bloom"
    bloom.inputs["Quality"].default_value = "High"
    bloom.inputs["Threshold"].default_value = 1.65
    bloom.inputs["Strength"].default_value = 0.42
    bloom.inputs["Size"].default_value = 0.72

    streaks = ng.nodes.new("CompositorNodeGlare")
    streaks.inputs["Type"].default_value = "Streaks"
    streaks.inputs["Quality"].default_value = "Medium"
    streaks.inputs["Threshold"].default_value = 5.2
    streaks.inputs["Strength"].default_value = 0.28
    streaks.inputs["Streaks"].default_value = 2
    streaks.inputs["Streaks Angle"].default_value = 0.0
    streaks.inputs["Fade"].default_value = 0.90

    ng.links.new(rl.outputs["Image"], bloom.inputs["Image"])
    ng.links.new(bloom.outputs["Image"], streaks.inputs["Image"])
    ng.links.new(streaks.outputs["Image"], out.inputs["Image"])


def upgrade_ship_materials(objs, ship_kind="imperial", venator_crimson=False):
    """Upgrade imported GLB materials with Cycles ILM trench AO, satin durasteel breakup, and varied tungsten windows."""
    mats_seen = set()
    engine_emissive_inputs = []
    window_emissive_inputs = []

    for o in objs:
        if o.type != "MESH":
            continue
        for slot in o.material_slots:
            mat = slot.material
            if not mat or mat.name in mats_seen:
                continue
            mats_seen.add(mat.name)
            mat.use_nodes = True
            nt = mat.node_tree
            bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if not bsdf:
                continue

            lname = mat.name.lower()
            is_imp_eng = ship_kind == "imperial" and "emission1" in lname
            is_imp_win = ship_kind == "imperial" and "emission2" in lname
            is_ven_em = ship_kind == "venator" and ("emission" in lname or "engine" in lname)

            if is_imp_eng:
                bsdf.inputs["Base Color"].default_value = (0.08, 0.12, 0.18, 1.0)
                bsdf.inputs["Roughness"].default_value = 0.35
                bsdf.inputs["Emission Color"].default_value = (0.52, 0.82, 1.0, 1.0)
                bsdf.inputs["Emission Strength"].default_value = 0.4
                engine_emissive_inputs.append(bsdf.inputs["Emission Strength"])
            elif is_imp_win:
                # Preserve original pinpoint window-dot Emission Color image map and modulate with warm tungsten variation!
                em_inp = bsdf.inputs["Emission Color"]
                orig_em_sock = em_inp.links[0].from_socket if em_inp.is_linked else None
                if em_inp.is_linked:
                    nt.links.remove(em_inp.links[0])

                tc = nt.nodes.new("ShaderNodeTexCoord")
                vor = nt.nodes.new("ShaderNodeTexVoronoi")
                vor.inputs["Scale"].default_value = 3.2
                ramp = nt.nodes.new("ShaderNodeValToRGB")
                ramp.color_ramp.elements[0].position = 0.15
                ramp.color_ramp.elements[0].color = (0.35, 0.22, 0.10, 1.0)
                ramp.color_ramp.elements[1].position = 0.88
                ramp.color_ramp.elements[1].color = (1.0, 0.86, 0.60, 1.0)
                nt.links.new(tc.outputs["Object"], vor.inputs["Vector"])
                nt.links.new(vor.outputs["Color"], ramp.inputs["Fac"])

                if orig_em_sock is not None:
                    mult_win = nt.nodes.new("ShaderNodeMix")
                    mult_win.data_type = "RGBA"
                    mult_win.blend_type = "MULTIPLY"
                    mult_win.inputs["Factor"].default_value = 1.0
                    nt.links.new(orig_em_sock, mult_win.inputs["A"])
                    nt.links.new(ramp.outputs["Color"], mult_win.inputs["B"])
                    nt.links.new(mult_win.outputs["Result"], em_inp)
                else:
                    nt.links.new(ramp.outputs["Color"], em_inp)

                bsdf.inputs["Metallic"].default_value = 0.44
                bsdf.inputs["Roughness"].default_value = 0.48
                bsdf.inputs["Emission Strength"].default_value = 3.6
                window_emissive_inputs.append(bsdf.inputs["Emission Strength"])
            elif is_ven_em:
                if "emission" in lname:
                    bsdf.inputs["Emission Color"].default_value = (1.0, 0.86, 0.64, 1.0)
                    bsdf.inputs["Emission Strength"].default_value = 4.5
                    window_emissive_inputs.append(bsdf.inputs["Emission Strength"])
                else:
                    bsdf.inputs["Metallic"].default_value = 0.55
                    bsdf.inputs["Roughness"].default_value = 0.42
            else:
                # Satin naval durasteel with real Cycles Ambient Occlusion crevice darkening + micro-panel roughness breakup
                tc = nt.nodes.new("ShaderNodeTexCoord")
                noise_macro = nt.nodes.new("ShaderNodeTexNoise")
                noise_macro.inputs["Scale"].default_value = 0.18
                noise_macro.inputs["Detail"].default_value = 5.0
                noise_macro.inputs["Roughness"].default_value = 0.62

                ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
                ao.samples = 8
                ao.inputs["Distance"].default_value = 3.2

                ao_ramp = nt.nodes.new("ShaderNodeValToRGB")
                ao_ramp.color_ramp.elements[0].position = 0.0
                ao_ramp.color_ramp.elements[0].color = (0.28, 0.30, 0.34, 1.0)
                ao_ramp.color_ramp.elements[1].position = 0.85
                ao_ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
                nt.links.new(ao.outputs["AO"], ao_ramp.inputs["Fac"])

                # Modulate existing Base Color (or clean Imperial hull grey) with AO & subtle weathering
                bc_inp = bsdf.inputs["Base Color"]
                mult_ao = nt.nodes.new("ShaderNodeMix")
                mult_ao.data_type = "RGBA"
                mult_ao.blend_type = "MULTIPLY"
                mult_ao.inputs["Factor"].default_value = 0.92

                if bc_inp.is_linked:
                    src_sock = bc_inp.links[0].from_socket
                    nt.links.remove(bc_inp.links[0])
                    if ship_kind == "venator" and not venator_crimson:
                        hsv = nt.nodes.new("ShaderNodeHueSaturation")
                        hsv.inputs["Saturation"].default_value = 0.12
                        hsv.inputs["Value"].default_value = 0.72
                        nt.links.new(src_sock, hsv.inputs["Color"])
                        nt.links.new(hsv.outputs["Color"], mult_ao.inputs["A"])
                    else:
                        nt.links.new(src_sock, mult_ao.inputs["A"])
                else:
                    mult_ao.inputs["A"].default_value = (0.36, 0.38, 0.42, 1.0)

                nt.links.new(ao_ramp.outputs["Color"], mult_ao.inputs["B"])
                nt.links.new(mult_ao.outputs["Result"], bc_inp)

                # Roughness breakup (0.28 .. 0.68) so armor panels catch crisp specular edge glints
                r_map = nt.nodes.new("ShaderNodeMapRange")
                r_map.inputs["From Min"].default_value = 0.25
                r_map.inputs["From Max"].default_value = 0.75
                r_map.inputs["To Min"].default_value = 0.28
                r_map.inputs["To Max"].default_value = 0.68
                nt.links.new(tc.outputs["Object"], noise_macro.inputs["Vector"])
                nt.links.new(noise_macro.outputs["Fac"], r_map.inputs["Value"])
                if bsdf.inputs["Roughness"].is_linked:
                    nt.links.remove(bsdf.inputs["Roughness"].links[0])
                nt.links.new(r_map.outputs["Result"], bsdf.inputs["Roughness"])

                bsdf.inputs["Metallic"].default_value = 0.46 if ship_kind == "imperial" else 0.42
                if "Specular IOR Level" in bsdf.inputs:
                    bsdf.inputs["Specular IOR Level"].default_value = 0.58

                # Subtle fine panel bump (crisp machined durasteel, zero wavy plaster!)
                noise_fine = nt.nodes.new("ShaderNodeTexNoise")
                noise_fine.inputs["Scale"].default_value = 3.2
                noise_fine.inputs["Detail"].default_value = 3.0
                bump = nt.nodes.new("ShaderNodeBump")
                bump.inputs["Strength"].default_value = 0.045
                bump.inputs["Distance"].default_value = 0.04
                nt.links.new(tc.outputs["Object"], noise_fine.inputs["Vector"])
                nt.links.new(noise_fine.outputs["Fac"], bump.inputs["Height"])
                if not bsdf.inputs["Normal"].is_linked:
                    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    return engine_emissive_inputs, window_emissive_inputs


def import_glb(path, name, ship_kind="imperial", venator_crimson=False):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    added = [o for o in bpy.context.scene.objects if o not in before]

    parent = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(parent)
    for o in added:
        if o.parent is None:
            o.parent = parent

    # Rename materials uniquely per imported ship so engine ignition/crimson toggles stay isolated
    seen = set()
    for o in added:
        if o.type == "MESH":
            for slot in o.material_slots:
                if slot.material and slot.material not in seen:
                    slot.material = slot.material.copy()
                    slot.material.name = f"{name}_{slot.material.name}"
                    seen.add(slot.material)

    eng_in, win_in = upgrade_ship_materials(added, ship_kind=ship_kind, venator_crimson=venator_crimson)
    return parent, eng_in, win_in


def build_orbital_planet():
    """Real Cycles orbital planet sphere with procedural cloud deck + Fresnel Rayleigh blue atmosphere limb."""
    center = gltf_to_blender((3100.0, -4550.0, -5600.0))
    radius = 4300.0

    bpy.ops.mesh.primitive_uv_sphere_add(segments=128, ring_count=64, radius=radius, location=center)
    planet = bpy.context.active_object
    planet.name = "OrbitalPlanet"
    bpy.ops.object.shade_smooth()

    mat = bpy.data.materials.new("PlanetSurface")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.88
    bsdf.inputs["Metallic"].default_value = 0.0

    tc = nt.nodes.new("ShaderNodeTexCoord")
    # Continental ocean vs land + sweeping cloud swirls (inspired by star_destoryer.jpg + dark eclipse dome)
    n_cont = nt.nodes.new("ShaderNodeTexNoise")
    n_cont.inputs["Scale"].default_value = 2.4
    n_cont.inputs["Detail"].default_value = 8.0
    n_cont.inputs["Roughness"].default_value = 0.58

    r_land = nt.nodes.new("ShaderNodeValToRGB")
    r_land.color_ramp.elements[0].position = 0.45
    r_land.color_ramp.elements[0].color = (0.012, 0.024, 0.055, 1.0)  # Deep orbital ocean
    r_land.color_ramp.elements[1].position = 0.58
    r_land.color_ramp.elements[1].color = (0.095, 0.088, 0.075, 1.0)  # Muted ochre-slate landmass

    n_cloud = nt.nodes.new("ShaderNodeTexNoise")
    n_cloud.inputs["Scale"].default_value = 5.2
    n_cloud.inputs["Detail"].default_value = 10.0
    n_cloud.inputs["Roughness"].default_value = 0.62
    n_cloud.inputs["Distortion"].default_value = 0.85

    r_cloud = nt.nodes.new("ShaderNodeValToRGB")
    r_cloud.color_ramp.elements[0].position = 0.48
    r_cloud.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    r_cloud.color_ramp.elements[1].position = 0.72
    r_cloud.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)

    mix_albedo = nt.nodes.new("ShaderNodeMix")
    mix_albedo.data_type = "RGBA"
    mix_albedo.inputs["B"].default_value = (0.36, 0.42, 0.52, 1.0)  # Cool atmospheric clouds

    # Single silky-smooth Rayleigh atmospheric blue limb directly on the planet sphere (zero double-ring!)
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.20
    limb_pow = nt.nodes.new("ShaderNodeMath")
    limb_pow.operation = "POWER"
    limb_pow.inputs[1].default_value = 3.6

    limb_tint = nt.nodes.new("ShaderNodeMix")
    limb_tint.data_type = "RGBA"
    limb_tint.inputs["A"].default_value = (0.0, 0.0, 0.0, 1.0)
    limb_tint.inputs["B"].default_value = (0.16, 0.34, 0.78, 1.0)

    nt.links.new(tc.outputs["Object"], n_cont.inputs["Vector"])
    nt.links.new(n_cont.outputs["Fac"], r_land.inputs["Fac"])
    nt.links.new(tc.outputs["Object"], n_cloud.inputs["Vector"])
    nt.links.new(n_cloud.outputs["Fac"], r_cloud.inputs["Fac"])
    nt.links.new(r_cloud.outputs["Color"], mix_albedo.inputs["Factor"])
    nt.links.new(r_land.outputs["Color"], mix_albedo.inputs["A"])
    nt.links.new(mix_albedo.outputs["Result"], bsdf.inputs["Base Color"])

    nt.links.new(lw.outputs["Facing"], limb_pow.inputs[0])
    nt.links.new(limb_pow.outputs["Value"], limb_tint.inputs["Factor"])
    nt.links.new(limb_tint.outputs["Result"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 0.95

    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    planet.data.materials.append(mat)
    planet.visible_shadow = False

    return planet, None


def aim_object(obj, target_vec):
    direction = target_vec - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def aim_sun_from_dir(sun_obj, dir_to_sun):
    """Point a Blender SUN lamp so light rays arrive FROM dir_to_sun."""
    ray_dir = (-dir_to_sun).normalized()
    sun_obj.rotation_euler = ray_dir.to_track_quat("-Z", "Y").to_euler()


def build_base_scene():
    clear_scene()
    setup_world_starfield()

    flagship, flag_eng, flag_win = import_glb(ISD_HERO, "Flagship_ISD", "imperial")
    port_ven, _, _ = import_glb(VEN_LOD, "Escort_Venator", "venator", venator_crimson=False)
    dark_isd_a, _, _ = import_glb(ISD_LOD, "DarkISD_Monolith", "imperial")
    dark_isd_b, _, _ = import_glb(ISD_LOD, "DarkISD_Dominator", "imperial")

    port_ven.location = gltf_to_blender((-96.0, -8.0, -116.0))
    port_ven.rotation_euler = (0.015, 0.0, 0.055)

    dark_isd_a.location = gltf_to_blender((184.0, 24.0, -220.0))
    dark_isd_a.rotation_euler = (-0.01, 0.0, -0.14)

    dark_isd_b.location = gltf_to_blender((146.0, 2.0, -148.0))
    dark_isd_b.rotation_euler = (0.015, 0.0, -0.11)

    planet, atmo = build_orbital_planet()

    # Primary hard solar key
    sun_data = bpy.data.lights.new("SolarKey", type="SUN")
    sun_data.angle = math.radians(0.65)
    sun_data.color = (1.0, 0.96, 0.90)
    sun_obj = bpy.data.objects.new("SolarKey", sun_data)
    bpy.context.scene.collection.objects.link(sun_obj)

    # Subtle cool orbital rim light (never washes out #020305 shadows)
    rim_data = bpy.data.lights.new("CoolRim", type="SUN")
    rim_data.angle = math.radians(4.0)
    rim_data.color = (0.58, 0.76, 1.0)
    rim_obj = bpy.data.objects.new("CoolRim", rim_data)
    bpy.context.scene.collection.objects.link(rim_obj)

    # Subtle blue planetary under-bounce (illuminates ventral hull belly like stardestroyer2.jpg & Act 3)
    bounce_data = bpy.data.lights.new("PlanetBounce", type="SUN")
    bounce_data.angle = math.radians(18.0)
    bounce_data.color = (0.38, 0.62, 1.0)
    bounce_obj = bpy.data.objects.new("PlanetBounce", bounce_data)
    bpy.context.scene.collection.objects.link(bounce_obj)
    aim_sun_from_dir(bounce_obj, gltf_to_blender((0.35, -0.82, -0.45)).normalized())

    # 3 real Cycles AREA lights tucked aft of the main ion bells for balanced cold-blue stern spill
    stern_lights = []
    for idx, pos_gltf in enumerate([(-16.0, -8.5, -60.5), (0.0, -8.5, -61.5), (16.0, -8.5, -60.5)]):
        ldata = bpy.data.lights.new(f"IonSpill_{idx}", type="AREA")
        ldata.shape = "DISK"
        ldata.size = 11.0
        ldata.color = (0.38, 0.74, 1.0)
        ldata.energy = 0.0
        lobj = bpy.data.objects.new(f"IonSpill_{idx}", ldata)
        lobj.location = gltf_to_blender(pos_gltf)
        aim_object(lobj, gltf_to_blender((pos_gltf[0] * 0.5, -6.5, -42.0)))
        bpy.context.scene.collection.objects.link(lobj)
        stern_lights.append(ldata)

    cam_data = bpy.data.cameras.new("CinemaCam")
    cam_data.sensor_fit = "VERTICAL"
    cam_data.sensor_height = 24.0
    cam_data.clip_start = 0.5
    cam_data.clip_end = 25000.0
    cam_data.dof.use_dof = False
    cam_obj = bpy.data.objects.new("CinemaCam", cam_data)
    bpy.context.scene.collection.objects.link(cam_obj)
    bpy.context.scene.camera = cam_obj

    return {
        "flagship": flagship,
        "flag_eng": flag_eng,
        "flag_win": flag_win,
        "port_ven": port_ven,
        "dark_isd_a": dark_isd_a,
        "dark_isd_b": dark_isd_b,
        "planet": planet,
        "atmo": atmo,
        "sun_obj": sun_obj,
        "sun_data": sun_data,
        "rim_obj": rim_obj,
        "rim_data": rim_data,
        "bounce_data": bounce_data,
        "stern_lights": stern_lights,
        "cam_obj": cam_obj,
        "cam_data": cam_data,
    }


# 5-Act Camera & Lighting Spline (glTF coordinates converted automatically)
CAM_POS_STOPS = [
    gltf_to_blender((52.0, -9.8, 130.0)),   # Act 1: Monumental stardestroyer2-inspired low prow loom
    gltf_to_blender((104.0, 22.0, 152.0)),  # Act 2: Orbital blockade sweep (ISD + flanking Venator)
    gltf_to_blender((-51.3, 12.0, 17.7)),   # Act 3: Restored sweeping planet dome + 2 dark-side ISDs
    gltf_to_blender((-72.0, 10.5, -20.0)),  # Act 4: Backlit command bridge silhouette eclipse
    gltf_to_blender((38.0, -12.5, -140.0)), # Act 5: Colossal stern ion ignition
]

CAM_TGT_STOPS = [
    gltf_to_blender((-22.0, -1.5, -4.0)),
    gltf_to_blender((-42.0, -2.0, -46.0)),
    gltf_to_blender((-15.5, 6.2, -38.3)),
    gltf_to_blender((8.0, 14.5, -46.5)),
    gltf_to_blender((-10.0, -5.0, -44.0)),
]

SUN_DIR_STOPS = [
    gltf_to_blender((-0.52, 0.34, 0.78)).normalized(),  # Act 1: Crisp upper-left naval studio key (like stardestroyer2.jpg!)
    gltf_to_blender((-0.78, 0.24, 0.58)).normalized(),  # Act 2: Orbital sunrise sweep
    gltf_to_blender((0.56, 0.16, -0.81)).normalized(),  # Act 3: Diagonal bridge shadow + gleaming planet dome & dual dark-side ISDs
    gltf_to_blender((0.66, 0.14, -0.74)).normalized(),  # Act 4: Pure bridge silhouette eclipse
    gltf_to_blender((0.10, 0.05, 0.99)).normalized(),   # Act 5: Dark stern, ion engines provide the light
]

# Vertical-fit focal lengths matching exact Three.js 24°-28° vertical FOV on 2.39:1 cinema scope!
LENS_STOPS = [48.0, 52.0, 52.5, 55.0, 48.0]


def apply_timeline(rig, t):
    cam_pos = catmull_rom(CAM_POS_STOPS, t)
    cam_tgt = catmull_rom(CAM_TGT_STOPS, t)
    sun_dir = catmull_rom(SUN_DIR_STOPS, t).normalized()

    # Smooth lens interpolation
    segs = len(LENS_STOPS) - 1
    sc = t * segs
    idx = min(segs - 1, int(math.floor(sc)))
    lens = LENS_STOPS[idx] * (1.0 - (sc - idx)) + LENS_STOPS[idx + 1] * (sc - idx)

    rig["cam_obj"].location = cam_pos
    aim_object(rig["cam_obj"], cam_tgt)
    rig["cam_data"].lens = lens

    aim_sun_from_dir(rig["sun_obj"], sun_dir)
    aim_sun_from_dir(rig["rim_obj"], Vector((-sun_dir.x, -sun_dir.y, 0.25)).normalized())

    act1 = 1.0 - smoothstep(0.0, 0.16, t)
    act3 = smoothstep(0.35, 0.48, t) * (1.0 - smoothstep(0.58, 0.70, t))
    act4 = smoothstep(0.64, 0.75, t) * (1.0 - smoothstep(0.80, 0.90, t))
    act5 = smoothstep(0.82, 0.94, t)
    ignition = smoothstep(0.84, 0.99, t)

    # Keep escorts hidden at pure stark Act 1 arrival, then present across Acts 2–5
    show_escorts = t > 0.10
    for k in ("port_ven", "dark_isd_a", "dark_isd_b"):
        rig[k].hide_render = not show_escorts
        for ch in rig[k].children_recursive:
            ch.hide_render = not show_escorts

    # Hide planet in Act 1 (pure stardestroyer2 black void!) and Act 5 (facing aft)
    show_planet = 0.14 < t < 0.88
    rig["planet"].hide_render = not show_planet
    if rig["atmo"] is not None:
        rig["atmo"].hide_render = not show_planet

    # Balanced Cycles lighting energies
    rig["sun_data"].energy = (
        act1 * 4.4
        + (1.0 - act1) * (1.0 - act4) * (1.0 - act5) * (5.6 + act3 * 0.9)
        + act4 * 1.35
        + act5 * 0.30
    )
    rig["rim_data"].energy = act1 * 0.42 + (1.0 - act1) * (1.0 - act4) * (1.0 - act5) * 0.38 + act4 * 1.15 + act5 * 0.20
    rig["bounce_data"].energy = act1 * 0.32 + (1.0 - act1) * (1.0 - act5) * (0.28 + act3 * 0.48) + act5 * 0.08

    # Animate stern ion engines + moody cold-blue area spill in Act 5 (zero stern blowout)
    eng_strength = 0.45 + ignition * 16.0
    for sock in rig["flag_eng"]:
        sock.default_value = eng_strength

    win_strength = 3.4 + act1 * 1.0 - act4 * 0.8
    for sock in rig["flag_win"]:
        sock.default_value = win_strength

    spill_watts = (ignition ** 1.5) * 6500.0
    for i, ldata in enumerate(rig["stern_lights"]):
        ldata.energy = spill_watts * (1.2 if i == 1 else 0.9)


def save_webp(png_path, webp_path, quality=82):
    from PIL import Image
    im = Image.open(png_path)
    im.save(webp_path, format="WEBP", quality=quality, method=6)
    os.remove(png_path)


def render_cutouts(out_dir, samples=28):
    """Render 4 alpha-transparent Cycles escort ship cutouts under matching solar lighting for live hyperspace jumps."""
    os.makedirs(out_dir, exist_ok=True)
    specs = [
        ("isd_right", ISD_LOD, "imperial", False, (108, 18, 142), (-14, -2, -16), (-0.72, 0.26, 0.64)),
        ("isd_left", ISD_LOD, "imperial", False, (-112, 16, 138), (14, -2, -18), (0.68, 0.24, -0.68)),
        ("venator_grey", VEN_LOD, "venator", False, (84, 16, 108), (-8, -1, -12), (-0.74, 0.24, 0.62)),
        ("venator_crimson", VEN_HERO, "venator", True, (82, 15, 104), (-6, -1, -10), (-0.74, 0.24, 0.62)),
    ]

    for name, path, kind, crimson, cam_g, tgt_g, sun_g in specs:
        clear_scene()
        setup_cycles(samples=samples, res_x=960, res_y=540, transparent=True)
        setup_compositor(enable_glare=False)  # Preserve razor-clean alpha edges!

        ship, eng_in, win_in = import_glb(path, name, kind, venator_crimson=crimson)
        for s in eng_in:
            s.default_value = 6.0
        for s in win_in:
            s.default_value = 5.5

        sun_data = bpy.data.lights.new("CutoutSun", type="SUN")
        sun_data.energy = 5.8
        sun_data.angle = math.radians(0.8)
        sun_data.color = (1.0, 0.96, 0.90)
        sun_obj = bpy.data.objects.new("CutoutSun", sun_data)
        bpy.context.scene.collection.objects.link(sun_obj)
        aim_sun_from_dir(sun_obj, gltf_to_blender(sun_g).normalized())

        bounce_data = bpy.data.lights.new("CutoutBounce", type="SUN")
        bounce_data.energy = 0.55
        bounce_data.angle = math.radians(20.0)
        bounce_data.color = (0.38, 0.62, 1.0)
        bounce_obj = bpy.data.objects.new("CutoutBounce", bounce_data)
        bpy.context.scene.collection.objects.link(bounce_obj)
        aim_sun_from_dir(bounce_obj, gltf_to_blender((0.2, -0.9, -0.3)).normalized())

        cam_data = bpy.data.cameras.new("CutoutCam")
        cam_data.lens = 72.0
        cam_data.clip_end = 5000.0
        cam_obj = bpy.data.objects.new("CutoutCam", cam_data)
        cam_obj.location = gltf_to_blender(cam_g)
        aim_object(cam_obj, gltf_to_blender(tgt_g))
        bpy.context.scene.collection.objects.link(cam_obj)
        bpy.context.scene.camera = cam_obj

        png_path = os.path.join(out_dir, f"{name}.png")
        webp_path = os.path.join(out_dir, f"{name}.webp")
        bpy.context.scene.render.filepath = png_path
        t0 = time.time()
        bpy.ops.render.render(write_still=True)
        save_webp(png_path, webp_path, quality=86)
        kb = os.path.getsize(webp_path) / 1024.0
        print(f"[cutout] {name}.webp ({kb:.1f} KB) in {time.time() - t0:.1f}s", flush=True)


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["preview", "preview5", "sequence", "cutouts"], default="preview")
    ap.add_argument("--frames", type=int, default=36)
    ap.add_argument("--samples", type=int, default=16)
    ap.add_argument("--res-x", type=int, default=1280)
    ap.add_argument("--res-y", type=int, default=536)
    ap.add_argument("--out", default=os.path.join(ROOT, "blender", "renders"))
    args = ap.parse_args(argv)

    if args.mode == "cutouts":
        render_cutouts(os.path.join(ROOT, "public", "cinema", "cutouts"), samples=args.samples)
        return

    rig = build_base_scene()

    if args.mode == "preview5":
        os.makedirs(args.out, exist_ok=True)
        setup_cycles(samples=args.samples, res_x=args.res_x, res_y=args.res_y, transparent=False)
        setup_compositor(enable_glare=True)
        apply_timeline(rig, 1.0)
        out_png = os.path.join(args.out, "preview_05_contact_ignition.png")
        bpy.context.scene.render.filepath = out_png
        t0 = time.time()
        bpy.ops.render.render(write_still=True)
        print(f"[preview5] rendered in {time.time() - t0:.1f}s", flush=True)
        return

    if args.mode == "preview":
        os.makedirs(args.out, exist_ok=True)
        setup_cycles(samples=args.samples, res_x=args.res_x, res_y=args.res_y, transparent=False)
        setup_compositor(enable_glare=True)
        stops = [
            ("preview_01_overview", 0.00),
            ("preview_02_work", 0.25),
            ("preview_03_research_planet", 0.50),
            ("preview_04_background_eclipse", 0.75),
            ("preview_05_contact_ignition", 1.00),
        ]
        for label, t in stops:
            apply_timeline(rig, t)
            out_png = os.path.join(args.out, f"{label}.png")
            bpy.context.scene.render.filepath = out_png
            t0 = time.time()
            bpy.ops.render.render(write_still=True)
            print(f"[preview] {label}.png rendered in {time.time() - t0:.1f}s", flush=True)

    elif args.mode == "sequence":
        frames_dir = os.path.join(ROOT, "public", "cinema", "frames")
        os.makedirs(frames_dir, exist_ok=True)
        setup_cycles(samples=args.samples, res_x=args.res_x, res_y=args.res_y, transparent=False)
        setup_compositor(enable_glare=True)
        total_bytes = 0
        t_start = time.time()
        for i in range(args.frames):
            t = i / max(1, args.frames - 1)
            apply_timeline(rig, t)
            png_path = os.path.join(frames_dir, f"frame_{i:03d}.png")
            webp_path = os.path.join(frames_dir, f"frame_{i:03d}.webp")
            bpy.context.scene.render.filepath = png_path
            f0 = time.time()
            bpy.ops.render.render(write_still=True)
            save_webp(png_path, webp_path, quality=82)
            sz = os.path.getsize(webp_path)
            total_bytes += sz
            print(
                f"[seq] {i+1:02d}/{args.frames} frame_{i:03d}.webp ({sz/1024:.1f} KB, {time.time()-f0:.1f}s)",
                flush=True,
            )
        print(
            f"[seq] DONE {args.frames} frames in {time.time()-t_start:.1f}s | total = {total_bytes/1e6:.2f} MB",
            flush=True,
        )
        render_cutouts(os.path.join(ROOT, "public", "cinema", "cutouts"), samples=args.samples)


if __name__ == "__main__":
    main()
