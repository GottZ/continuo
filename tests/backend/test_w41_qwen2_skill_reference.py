"""w41-qwen2 item 5: the Qwen reference says what the enhancer does with and without Qwen's system prompt texts."""
from __future__ import annotations

from tests.backend.helpers import repository_root

REF = repository_root() / "backend/film-suite/skills/image-prompts/references/ref-qwen-image.md"
FILES = ("qwen3.5_9b_qwen_image_2.1_pe_t2i.int8_convrot.system_prompt.txt",
         "qwen3.5_9b_qwen_image_2.1_pe_i2i.int8_convrot.system_prompt.txt")


def test_the_reference_names_both_states_the_files_and_the_fact():
    raw = REF.read_bytes()
    assert b"\r" not in raw  # its line ends are fixed: the package hash covers these bytes on every system
    text = raw.decode("utf-8")
    assert "| | Continuo, texts present | Continuo, texts absent | Qwen's contract |" in text
    assert "| thinking | on | off |" in text and "8192 tokens + presence 0" in text
    assert all(f"`{name}`" in text for name in FILES) and "`text_encoders`" in text
    assert "enhancer_system_prompt_absent" in text and "continuo_models_missing" in text
    assert "Continuo ships neither system prompt" in text
    rows = [ln for ln in text.splitlines() if ln.startswith("| Enhancer output odd") or ln.startswith("| Effective prompt is exactly")]
    assert len(rows) == 2 and "enhancer_system_prompt_absent" in rows[0] and "without the system prompt texts" in rows[1]
