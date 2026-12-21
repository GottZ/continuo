"""Focused diagnosis only: no Chromium, product imports, or live fixtures."""


def test_failed_section_first_with_shared_timezone_consumers():
    from scripts import recheck

    inventory = ["page-live:core", "page-live:MaskB", "page-live:P9Video", "checks/example.cjs"]
    assert recheck.select(inventory, ["page-live:MaskB"], ["checks/lib/fixed-zone.cjs"]) == [
        "page-live:MaskB", "page-live:core", "page-live:P9Video", "checks/example.cjs",
        "backend:tests/backend/test_gate_fixed_env.py",
    ]
