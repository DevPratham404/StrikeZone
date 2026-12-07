"""
Entry point for the StrikeZone Blender asset pipeline.

Usage from a terminal:

    /Applications/Blender.app/Contents/MacOS/Blender \
        --background --factory-startup \
        --python scripts/blender/generate_all.py

Or from the Blender MCP addon / Python console:

    exec(compile(open("scripts/blender/generate_all.py").read(),
                 "generate_all.py", "exec"), {"__name__": "__main__"})

Every asset is exported to `public/assets/models/*.glb`. After generation run
`npm run assets:update` (or `npm run assets:blender`) to refresh the manifest.
"""

import os
import sys
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import generate_arena_kit  # noqa: E402
import generate_rifle_v2  # noqa: E402
import sz_common as sz  # noqa: E402


def main():
    print("SZ_PIPELINE_BEGIN")
    print(f"SZ_PROJECT_ROOT {sz.PROJECT_ROOT}")
    print(f"SZ_OUTPUT_DIR {sz.MODELS_DIR}")

    failures = 0
    for label, builder in (
        ("arena-kit", generate_arena_kit.main),
        ("rifle-v2", generate_rifle_v2.main),
    ):
        try:
            print(f"SZ_STAGE_BEGIN {label}")
            builder()
            print(f"SZ_STAGE_DONE {label}")
        except Exception:
            failures += 1
            print(f"SZ_STAGE_FAILED {label}")
            traceback.print_exc()

    print(f"SZ_PIPELINE_DONE failures={failures}")
    if failures:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
