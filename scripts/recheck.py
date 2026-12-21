#!/usr/bin/env python3
"""Fresh, dependency-aware diagnostic rechecks; never a release verdict."""

MASK = "page-live:MaskB"
VIDEO = "page-live:P9Video"
LAYOUT = tuple(f"page-live:{s}" for s in ("Layout", "R1", "R2A", "R2B", "core"))
GEOMETRY = "backend:tests/backend/test_image_geometry_jobs.py"
ZONE = "backend:tests/backend/test_gate_fixed_env.py"
BACKEND = {GEOMETRY, ZONE}
SHARED_LAYOUT = {
    "desktop/film-suite/src/shared/ui/components/workstation.js",
    "desktop/film-suite/src/shared/ui/styles/workstation.js",
}

# A missing mapping is a refusal, not permission to run a smaller selection.
IMPACT = {
    "checks/page-live/maskb.cjs": (MASK,),
    "checks/page-live/r3.cjs": tuple(f"page-live:{s}" for s in (
        "R3", "Dev", "Tat", "Hist", "Relight", "Mask", "MaskB", "Gen", "GenB", "Crop",
        "CropB", "Sel", "Adj", "Nr", "Comp", "Box", "ImgOut", "W11Image",
    )),
    "checks/page-live/p9-video.cjs": (VIDEO,),
    "checks/page-live/layout.cjs": (VIDEO, *LAYOUT),
    "backend/film-suite/dashboard/generation/image_geometry_jobs.py": (MASK, GEOMETRY),
    "desktop/film-suite/src/image/api/geometry-job.js": (MASK, GEOMETRY),
}


def select(inventory, failed, paths, explicit=()):
    """Return ordered job IDs or refuse an incomplete impact map."""
    known = set(inventory) | BACKEND
    jobs = [*failed, *explicit]
    for path in paths:
        if path == "checks/lib/fixed-zone.cjs":
            jobs.extend((*inventory, ZONE))
        elif path in SHARED_LAYOUT:
            jobs.extend((VIDEO, *LAYOUT, *inventory))
        elif path == "desktop/film-suite/plugin.js":
            # Generated companion of a mapped source edit; alone it is not mappable.
            if not any(other.startswith("desktop/film-suite/src/") and
                       (other in IMPACT or other in SHARED_LAYOUT) for other in paths):
                raise ValueError(f"unmapped path {path}; run the full uncached checks")
        elif path in IMPACT:
            jobs.extend(IMPACT[path])
        else:
            raise ValueError(f"unmapped path {path}; run the full uncached checks")
    for job in jobs:
        if job not in known:
            raise ValueError(f"unknown job {job}; run the full uncached checks")
    return list(dict.fromkeys(jobs))
