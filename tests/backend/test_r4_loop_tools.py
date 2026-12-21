"""Hermes sees for_place on the three submit tools (schema from the route body, words in the description)."""
from __future__ import annotations

from tests.backend.test_agent_route_tools import load_tools
from tests.backend.test_r4_place_route import api  # noqa: F401


def test_the_submit_tools_offer_for_place(api):
    schemas = load_tools().schemas_for(api)
    for name in ("continuo_video_submit", "continuo_image_submit", "continuo_image_workflow_submit"):
        schema = schemas[name]
        assert "for_place" in schema["parameters"]["properties"], name
        assert "for_place" in schema["description"] and "never selected" in schema["description"], name
    assert "never came to exist" in schemas["continuo_timeline_place_job_reconcile"]["description"]
    for name in ("continuo_video_submit", "continuo_image_submit"):  # what a failed submit leaves behind
        assert "leaves only that bind" in schemas[name]["description"] and "old expected_revision, is taken" in schemas[name]["description"], name
