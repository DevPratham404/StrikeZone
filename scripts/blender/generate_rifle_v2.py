"""
Builds the AR-20 Mk II first-person assault-rifle viewmodel.

Output: `public/assets/models/weapon_rifle_v2.glb`

The rifle is modelled in Blender with +Y forward and +Z up. With
`export_yup=True` that becomes -Z forward / +Y up in glTF, matching the
Three.js camera. Dimensions intentionally match the Phase 4 procedural
view-model (roughly 1 m long before the 0.56 group scale) so swapping the
model in does not require a rig change.

Run directly with Blender, or through `scripts/blender/generate_all.py`.
"""

import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import sz_common as sz  # noqa: E402


def build_rifle():
    sz.reset_scene()
    material = sz.make_vertex_color_material(
        "RifleMetal", metallic=0.62, roughness=0.36
    )
    steel = sz.PALETTE["steel"]
    steel_light = sz.PALETTE["steel_light"]
    steel_dark = sz.PALETTE["steel_dark"]
    accent = sz.PALETTE["accent"]
    lens = sz.PALETTE["lens"]

    parts = []

    # Receiver + upper rail.
    parts.append(sz.add_box("Receiver", (0.13, 0.46, 0.14), (0, 0.08, 0.0), material, steel, bevel=0.012))
    parts.append(sz.add_box("UpperRail", (0.10, 0.44, 0.035), (0, 0.08, 0.088), material, steel_light, bevel=0.006))

    for index in range(6):
        y = -0.08 + index * 0.07
        parts.append(
            sz.add_box(
                f"RailTooth{index}",
                (0.11, 0.018, 0.02),
                (0, y, 0.112),
                material,
                steel_dark,
            )
        )

    # Handguard and vent slats.
    parts.append(sz.add_box("Handguard", (0.11, 0.32, 0.10), (0, 0.45, 0.012), material, steel, bevel=0.01))
    for side in (-1.0, 1.0):
        for index, y in enumerate((0.34, 0.41, 0.48, 0.55)):
            parts.append(
                sz.add_box(
                    f"Vent{side:+.0f}{index}",
                    (0.012, 0.05, 0.055),
                    (side * 0.057, y, 0.018),
                    material,
                    steel_dark,
                )
            )

    # Barrel, shroud, muzzle brake.
    parts.append(
        sz.add_cylinder(
            "Barrel",
            0.024,
            0.34,
            (0, 0.73, 0.018),
            material,
            steel_dark,
            rotation=(math.pi / 2.0, 0.0, 0.0),
            vertices=12,
            smooth=True,
        )
    )
    parts.append(
        sz.add_cylinder(
            "BarrelShroud",
            0.04,
            0.14,
            (0, 0.62, 0.018),
            material,
            steel_light,
            rotation=(math.pi / 2.0, 0.0, 0.0),
            vertices=12,
        )
    )
    parts.append(sz.add_box("MuzzleBrake", (0.062, 0.075, 0.05), (0, 0.92, 0.018), material, accent, bevel=0.006))
    parts.append(sz.add_box("MuzzlePort", (0.03, 0.03, 0.056), (0, 0.94, 0.018), material, steel_dark))

    # Stock + cheek riser + buttpad.
    parts.append(sz.add_box("Stock", (0.085, 0.28, 0.12), (0, -0.22, 0.0), material, steel, bevel=0.01))
    parts.append(sz.add_box("StockSpine", (0.05, 0.2, 0.035), (0, -0.2, 0.068), material, steel_dark))
    parts.append(sz.add_box("CheekRiser", (0.095, 0.14, 0.03), (0, -0.2, 0.092), material, accent, bevel=0.005))
    parts.append(sz.add_box("Buttpad", (0.095, 0.045, 0.155), (0, -0.375, 0.0), material, steel_dark, bevel=0.008))

    # Pistol grip + trigger guard.
    parts.append(
        sz.add_box(
            "PistolGrip",
            (0.065, 0.1, 0.19),
            (0, -0.02, -0.13),
            material,
            steel_dark,
            rotation=(0.26, 0.0, 0.0),
            bevel=0.008,
        )
    )
    parts.append(sz.add_box("TriggerGuardFront", (0.045, 0.02, 0.06), (0, 0.09, -0.1), material, steel_dark))
    parts.append(sz.add_box("TriggerGuardBottom", (0.045, 0.12, 0.018), (0, 0.03, -0.13), material, steel_dark))

    # Curved magazine with accent floor plate.
    parts.append(
        sz.add_box(
            "Magazine",
            (0.075, 0.14, 0.2),
            (0, 0.17, -0.14),
            material,
            steel_dark,
            rotation=(-0.18, 0.0, 0.0),
            bevel=0.008,
        )
    )
    parts.append(
        sz.add_box(
            "MagazinePlate",
            (0.08, 0.15, 0.022),
            (0, 0.145, -0.245),
            material,
            accent,
            rotation=(-0.18, 0.0, 0.0),
        )
    )

    # Optic: riser, body, lens, and a small rear sight block.
    parts.append(sz.add_box("OpticRiser", (0.06, 0.13, 0.03), (0, 0.15, 0.115), material, steel_dark))
    parts.append(sz.add_box("OpticBody", (0.075, 0.15, 0.09), (0, 0.15, 0.17), material, steel, bevel=0.008))
    parts.append(sz.add_box("OpticHood", (0.08, 0.035, 0.1), (0, 0.235, 0.17), material, steel_dark))
    parts.append(sz.add_box("OpticLens", (0.055, 0.012, 0.06), (0, 0.255, 0.17), material, lens))
    parts.append(sz.add_box("RearSight", (0.05, 0.035, 0.045), (0, -0.09, 0.115), material, steel_dark))

    # Charging handle, foregrip, and side accent panels.
    parts.append(sz.add_box("ChargingHandle", (0.04, 0.06, 0.03), (0, -0.12, 0.1), material, accent, bevel=0.004))
    parts.append(sz.add_box("Foregrip", (0.05, 0.09, 0.11), (0, 0.38, -0.085), material, steel_dark, bevel=0.006))
    for side in (-1.0, 1.0):
        parts.append(
            sz.add_box(
                f"AccentPanel{side:+.0f}",
                (0.008, 0.2, 0.06),
                (side * 0.069, 0.1, 0.005),
                material,
                accent,
            )
        )
        parts.append(
            sz.add_box(
                f"SlingLoop{side:+.0f}",
                (0.012, 0.045, 0.045),
                (side * 0.058, -0.33, -0.03),
                material,
                steel_dark,
            )
        )

    return sz.export_asset("AR-20 Mk II Rifle", parts, "weapon_rifle_v2.glb")


def main():
    build_rifle()


if __name__ == "__main__":
    main()
