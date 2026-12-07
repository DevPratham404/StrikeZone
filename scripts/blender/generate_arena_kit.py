"""
Generates modular low-poly arena props for StrikeZone.

Each prop is exported as its own Draco-compressed GLB under
`public/assets/models/` so the manifest can version and deliver them
individually:

  * barrier_concrete_v1.glb  — jersey barrier with reflective hazard stripes
  * crate_steel_v1.glb       — reinforced steel supply crate
  * ramp_metal_v1.glb        — playable access ramp with side rails
  * pillar_concrete_v1.glb   — octagonal support pillar with accent band

Run directly with Blender, or through `scripts/blender/generate_all.py`.
"""

import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import sz_common as sz  # noqa: E402


def build_barrier():
    sz.reset_scene()
    material = sz.make_vertex_color_material(
        "BarrierConcrete", metallic=0.05, roughness=0.9
    )
    concrete = sz.PALETTE["concrete"]
    concrete_dark = sz.PALETTE["concrete_dark"]
    accent = sz.PALETTE["accent_soft"]

    parts = [
        sz.add_box("BarrierBase", (2.0, 0.55, 0.25), (0, 0, 0.125), material, concrete, bevel=0.025),
        sz.add_box("BarrierBody", (1.85, 0.42, 0.38), (0, 0, 0.44), material, concrete, bevel=0.025),
        sz.add_box("BarrierTop", (1.7, 0.30, 0.30), (0, 0, 0.78), material, concrete_dark, bevel=0.02),
    ]

    # Reflective hazard plates on both long faces.
    for side in (-1.0, 1.0):
        for index, x in enumerate((-0.55, 0.0, 0.55)):
            parts.append(
                sz.add_box(
                    f"BarrierStripe{side:+.0f}{index}",
                    (0.3, 0.02, 0.16),
                    (x, side * 0.213, 0.5),
                    material,
                    accent,
                )
            )

    # Drain slots along the lower shoulder.
    for x in (-0.65, -0.22, 0.22, 0.65):
        parts.append(
            sz.add_box(
                f"BarrierDrain{x:+.2f}",
                (0.18, 0.03, 0.07),
                (x, 0.216, 0.33),
                material,
                sz.PALETTE["steel_dark"],
            )
        )

    return sz.export_asset("Concrete Barrier", parts, "barrier_concrete_v1.glb")


def build_crate():
    sz.reset_scene()
    material = sz.make_vertex_color_material(
        "CrateSteel", metallic=0.55, roughness=0.42
    )
    steel = sz.PALETTE["steel"]
    steel_light = sz.PALETTE["steel_light"]
    steel_dark = sz.PALETTE["steel_dark"]
    hazard = sz.PALETTE["hazard"]

    parts = [
        sz.add_box("CrateBody", (1.2, 1.2, 1.2), (0, 0, 0.6), material, steel, bevel=0.03),
    ]

    # Twelve edge rails.
    rail = 0.075
    for x in (-0.6, 0.6):
        for y in (-0.6, 0.6):
            parts.append(
                sz.add_box(
                    f"Post{x:+.1f}{y:+.1f}",
                    (rail, rail, 1.2),
                    (x, y, 0.6),
                    material,
                    steel_light,
                )
            )
    for z in (0.075, 1.125):
        for y in (-0.6, 0.6):
            parts.append(
                sz.add_box(
                    f"RailX{z:.2f}{y:+.1f}",
                    (1.2, rail, rail),
                    (0, y, z),
                    material,
                    steel_light,
                )
            )
        for x in (-0.6, 0.6):
            parts.append(
                sz.add_box(
                    f"RailY{z:.2f}{x:+.1f}",
                    (rail, 1.2, rail),
                    (x, 0, z),
                    material,
                    steel_light,
                )
            )

    # Corner guards.
    for x in (-0.6, 0.6):
        for y in (-0.6, 0.6):
            parts.append(
                sz.add_box(
                    f"Guard{x:+.1f}{y:+.1f}",
                    (0.16, 0.16, 0.16),
                    (x, y, 0.6),
                    material,
                    steel_dark,
                    bevel=0.01,
                )
            )

    # Hazard chevrons on the lid.
    for index, x in enumerate((-0.36, -0.12, 0.12, 0.36)):
        colour = hazard if index % 2 == 0 else steel_dark
        parts.append(
            sz.add_box(
                f"CrateStripe{index}",
                (0.16, 0.92, 0.02),
                (x, 0, 1.212),
                material,
                colour,
            )
        )

    # Side label plate.
    for side in (-1.0, 1.0):
        parts.append(
            sz.add_box(
                f"CratePlate{side:+.0f}",
                (0.34, 0.02, 0.28),
                (0, side * 0.606, 0.78),
                material,
                sz.PALETTE["accent"],
            )
        )

    return sz.export_asset("Steel Crate", parts, "crate_steel_v1.glb")


def build_ramp():
    sz.reset_scene()
    material = sz.make_vertex_color_material(
        "RampMetal", metallic=0.5, roughness=0.48
    )
    steel = sz.PALETTE["steel"]
    steel_light = sz.PALETTE["steel_light"]
    steel_dark = sz.PALETTE["steel_dark"]
    accent = sz.PALETTE["accent"]

    width, length, height = 2.0, 3.0, 1.2
    angle = math.atan2(height, length)
    slope_length = math.hypot(length, height)

    parts = [
        sz.add_wedge("RampBody", width, length, height, (0, 0, 0), material, steel),
    ]

    # Side rails following the slope.
    for x in (-0.94, 0.94):
        parts.append(
            sz.add_box(
                f"RampRail{x:+.2f}",
                (0.12, slope_length, 0.09),
                (x, 0.0, height / 2.0 + 0.02),
                material,
                steel_light,
                rotation=(angle, 0.0, 0.0),
            )
        )

    # Grip strips across the slope.
    for index, t in enumerate((0.22, 0.44, 0.66, 0.88)):
        y = -length / 2.0 + t * length
        z = t * height + 0.015
        parts.append(
            sz.add_box(
                f"RampGrip{index}",
                (1.72, 0.09, 0.025),
                (0, y, z),
                material,
                accent if index % 2 == 0 else steel_dark,
                rotation=(angle, 0.0, 0.0),
            )
        )

    # Front lip and back edge.
    parts.append(
        sz.add_box("RampLip", (width, 0.12, 0.1), (0, -length / 2.0 + 0.02, 0.05), material, steel_dark)
    )
    parts.append(
        sz.add_box("RampBack", (width, 0.08, 0.08), (0, length / 2.0, height - 0.04), material, steel_light)
    )

    return sz.export_asset("Metal Ramp", parts, "ramp_metal_v1.glb")


def build_pillar():
    sz.reset_scene()
    material = sz.make_vertex_color_material(
        "PillarConcrete", metallic=0.04, roughness=0.92
    )
    concrete = sz.PALETTE["concrete"]
    concrete_dark = sz.PALETTE["concrete_dark"]
    accent = sz.PALETTE["accent"]

    parts = [
        sz.add_box("PillarBase", (1.2, 1.2, 0.2), (0, 0, 0.1), material, concrete_dark, bevel=0.015),
        sz.add_cylinder("PillarShaft", 0.45, 3.0, (0, 0, 1.6), material, concrete, vertices=8),
        sz.add_box("PillarCap", (1.0, 1.0, 0.18), (0, 0, 3.19), material, concrete, bevel=0.015),
        sz.add_cylinder("PillarBand", 0.48, 0.16, (0, 0, 2.45), material, accent, vertices=8),
    ]

    # Vertical grooves on four faces.
    for index, angle in enumerate((0.0, math.pi / 2.0, math.pi, 3.0 * math.pi / 2.0)):
        x = math.sin(angle) * 0.43
        y = math.cos(angle) * 0.43
        parts.append(
            sz.add_box(
                f"PillarGroove{index}",
                (0.06, 0.06, 2.4),
                (x, y, 1.55),
                material,
                concrete_dark,
                rotation=(0.0, 0.0, -angle),
            )
        )

    return sz.export_asset("Concrete Pillar", parts, "pillar_concrete_v1.glb")


def main():
    results = [
        build_barrier(),
        build_crate(),
        build_ramp(),
        build_pillar(),
    ]
    print("SZ_ARENA_DONE " + str(len(results)))


if __name__ == "__main__":
    main()
