"""
Shared helpers for the StrikeZone Blender asset pipeline.

Run inside Blender (background or via the MCP addon). Every asset is built from
low-poly primitives, shaded with a baked vertex-colour gradient (a cheap
ambient-occlusion approximation), and exported as a Draco-compressed `.glb`.

Coordinate contract:
  * Blender is Z-up and we model forward as +Y.
  * The glTF exporter runs with `export_yup=True`, which maps Blender +Y to
    glTF -Z and Blender +Z to glTF +Y. The game camera looks down -Z, so a
    rifle barrel modelled along +Y points forward in Three.js.
"""

import json
import math
import os

import bmesh
import bpy
from mathutils import Vector

PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
MODELS_DIR = os.path.join(PROJECT_ROOT, "public", "assets", "models")
TRIANGLE_BUDGET = 5000


# ---------------------------------------------------------------------------
# Scene lifecycle
# ---------------------------------------------------------------------------

def reset_scene():
    """Remove everything from the current scene and purge orphan data."""
    if bpy.context.object and bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")

    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)

    for collection in (
        bpy.data.meshes,
        bpy.data.materials,
        bpy.data.cameras,
        bpy.data.lights,
        bpy.data.images,
    ):
        for block in list(collection):
            if block.users == 0:
                collection.remove(block)

    try:
        bpy.data.orphans_purge(do_recursive=True)
    except Exception:
        pass


def _set_input(node, name, value):
    socket = node.inputs.get(name)
    if socket is not None:
        socket.default_value = value


# ---------------------------------------------------------------------------
# Materials + vertex colours
# ---------------------------------------------------------------------------

def make_vertex_color_material(name, metallic=0.35, roughness=0.55, emission=0.0):
    """Principled material driven by the `Col` vertex-colour attribute."""
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    nodes.clear()

    output = nodes.new("ShaderNodeOutputMaterial")
    output.location = (320, 0)
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (40, 0)
    vertex_color = nodes.new("ShaderNodeVertexColor")
    vertex_color.location = (-220, 40)
    vertex_color.layer_name = "Col"

    links.new(vertex_color.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(bsdf.outputs["BSDF"], output.inputs["Surface"])

    _set_input(bsdf, "Metallic", metallic)
    _set_input(bsdf, "Roughness", roughness)
    if emission > 0.0:
        _set_input(bsdf, "Emission Color", vertex_color.outputs["Color"].default_value)
        _set_input(bsdf, "Emission Strength", emission)

    return material


def _clamp(value):
    return max(0.0, min(1.0, value))


def paint_vertex_colors(obj, base_color):
    """Bake a per-corner gradient + crude AO into a `Col` byte-colour layer."""
    mesh = obj.data
    attribute = mesh.color_attributes.get("Col")
    if attribute is None:
        attribute = mesh.color_attributes.new(
            name="Col", type="BYTE_COLOR", domain="CORNER"
        )

    try:
        mesh.color_attributes.active_color = attribute
        mesh.color_attributes.render_color_index = mesh.color_attributes.find("Col")
    except Exception:
        pass

    world = obj.matrix_world
    world_z = [(world @ vertex.co).z for vertex in mesh.vertices]
    z_min = min(world_z) if world_z else 0.0
    z_max = max(world_z) if world_z else 1.0

    normal_matrix = world.to_3x3()

    for polygon in mesh.polygons:
        normal = (normal_matrix @ polygon.normal).normalized()
        for loop_index in polygon.loop_indices:
            vertex_index = mesh.loops[loop_index].vertex_index
            co = world @ mesh.vertices[vertex_index].co

            height = (co.z - z_min) / max(1e-6, z_max - z_min)
            shade = 0.72 + 0.28 * height
            if normal.z < -0.4:
                shade *= 0.8
            elif normal.z > 0.6:
                shade *= 1.04
            # Subtle surface variation keeps flat colours from looking plastic.
            shade *= 0.95 + 0.05 * math.sin(co.x * 11.0 + co.y * 7.0 + co.z * 5.0)

            colour = tuple(_clamp(channel * shade) for channel in base_color[:3])
            attribute.data[loop_index].color = (*colour, 1.0)


# ---------------------------------------------------------------------------
# Primitive builders
# ---------------------------------------------------------------------------

def add_box(
    name,
    size,
    location,
    material,
    color,
    rotation=(0.0, 0.0, 0.0),
    bevel=0.0,
    bevel_segments=1,
):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=location, rotation=rotation)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    obj.data.materials.append(material)

    if bevel > 0.0:
        modifier = obj.modifiers.new("Bevel", "BEVEL")
        modifier.width = bevel
        modifier.segments = bevel_segments
        modifier.limit_method = "ANGLE"
        modifier.angle_limit = math.radians(50.0)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=modifier.name)

    paint_vertex_colors(obj, color)
    return obj


def add_cylinder(
    name,
    radius,
    depth,
    location,
    material,
    color,
    rotation=(0.0, 0.0, 0.0),
    vertices=12,
    smooth=False,
):
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=vertices,
        radius=radius,
        depth=depth,
        location=location,
        rotation=rotation,
    )
    obj = bpy.context.active_object
    obj.name = name
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    obj.data.materials.append(material)
    if smooth:
        bpy.ops.object.shade_smooth()
    paint_vertex_colors(obj, color)
    return obj


def add_wedge(name, width, length, height, location, material, color):
    """A low-poly ramp prism rising toward +Y."""
    half_w = width / 2.0
    half_l = length / 2.0
    vertices = [
        (-half_w, -half_l, 0.0),
        (half_w, -half_l, 0.0),
        (half_w, half_l, 0.0),
        (-half_w, half_l, 0.0),
        (-half_w, half_l, height),
        (half_w, half_l, height),
    ]
    faces = [
        (0, 3, 2, 1),  # bottom
        (0, 1, 5, 4),  # slope
        (3, 4, 5, 2),  # back
        (0, 4, 3),  # left
        (1, 2, 5),  # right
    ]

    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()

    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(material)
    paint_vertex_colors(obj, color)
    return obj


# ---------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------

def triangle_count(objects):
    total = 0
    for obj in objects:
        obj.data.calc_loop_triangles()
        total += len(obj.data.loop_triangles)
    return total


def export_asset(asset_name, objects, filename):
    """Validate the triangle budget and write a Draco-compressed GLB."""
    if not objects:
        raise RuntimeError(f"{asset_name}: no objects to export")

    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]

    triangles = triangle_count(objects)
    if triangles > TRIANGLE_BUDGET:
        raise RuntimeError(
            f"{asset_name}: {triangles} triangles exceeds budget of {TRIANGLE_BUDGET}"
        )

    os.makedirs(MODELS_DIR, exist_ok=True)
    path = os.path.join(MODELS_DIR, filename)

    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_vertex_color="ACTIVE",
        export_active_vertex_color_when_no_material=True,
        export_all_vertex_colors=False,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_color_quantization=10,
        export_tangents=False,
        export_cameras=False,
        export_lights=False,
    )

    result = {
        "asset": asset_name,
        "file": os.path.relpath(path, PROJECT_ROOT),
        "triangles": triangles,
        "bytes": os.path.getsize(path),
        "draco": True,
    }
    print("SZ_ASSET " + json.dumps(result))
    return result


# ---------------------------------------------------------------------------
# Palette
# ---------------------------------------------------------------------------

PALETTE = {
    "concrete": (0.52, 0.55, 0.60),
    "concrete_dark": (0.38, 0.41, 0.46),
    "steel": (0.20, 0.25, 0.32),
    "steel_light": (0.38, 0.46, 0.55),
    "steel_dark": (0.09, 0.11, 0.14),
    "accent": (1.00, 0.34, 0.12),
    "accent_soft": (0.95, 0.52, 0.24),
    "hazard": (0.92, 0.72, 0.16),
    "lens": (0.20, 0.78, 1.00),
}
