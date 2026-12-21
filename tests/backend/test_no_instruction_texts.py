"""No-instruction gate for backend refusal and error texts (lane p0-be; VISION "Never" 1).

The plugin shows a backend refusal word for word as the reason. A reason names the fact ("No output folder",
"Output folder not approved", "Song not analysed"), never the next step ("Choose an output folder", "Analyse this
track first", "Reopen the project and try again"); a ``retryable`` flag already says that a retry may help.

The test walks every backend module the UI reads (agent tool descriptions in ``agent_tools.py`` and the agent
plugin ``__init__.py`` are for Hermes, not the UI; docstrings and comments are not texts) and collects:
  * the message tables: module-level assignments whose name says so (ERRORS, WORDS, PROBLEMS, *MESSAGES*, ...),
    every string value (a ``(retryable, next)`` tuple contributes its text; a list of ``(match, text)`` pairs its
    text);
  * literal refusal returns: a string under a ``message`` / ``reason`` / ``why`` / ``next`` / ``detail`` / ``advice``
    / ``hint`` / ``note`` key of a dict literal, and the text argument of a refusal call (``refuse``, ``_error``,
    ``fail``, ``_bad``, ``error_body``, ``reasons.append``, ``SomethingError(...)``).
Each text is cut into clauses (after ``.``, ``;``, ``:``, ``!``, ``?`` or `` - ``) and fails when a clause opens
with an imperative verb, when "first" closes a clause ("Analyse this track first."; the ordinal "first frame"
stays), or when it says "try again".
"""

from __future__ import annotations

import ast
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2] / "backend" / "film-suite"
SKIP = {ROOT / "agent_tools.py", ROOT / "__init__.py"}

# red10: *TEXTS tables too (routes/shared/dependencies_1.py _DEPENDENCY_TEXTS: the Audio/Image readiness sentences the
# UI shows word for word were outside every name above).
TABLE_NAME = re.compile(r"(?:ERRORS|MESSAGES|WORDS|PROBLEMS|REASONS|HINTS|NEEDS_PROJECT|TEXTS)", re.I)
TEXT_KEYS = {"message", "reason", "why", "next", "detail", "advice", "hint", "note"}
REFUSAL_CALLS = {"refuse", "_error", "fail", "_bad", "error_body", "_media_feed_error"}
MESSAGE_FN = re.compile(r"(?:error|message|reason|why)(?:_text)?$", re.I)

# Verbs that are only verbs at the head of a clause: an instruction whenever they open one ("Choose ...",
# "Reload and ...", "Retry"), unless a copula or modal follows ("Retry is ...").
STRONG = (
    "choose|pick|approve|reopen|select|wait|try|retry|give|send|name|use|put|locate|fix|ask|start|type|shorten|"
    "omit|separate|unlink|resolve|list|read|reload|refresh|restart|install|connect|press|click|enter|describe|draw|"
    "provide|configure|enable|turn|switch|please|merge|repeat|bind|align|speed|go|quit"
)
# Verbs that double as nouns ("Move is not available", "Trim points must be numbers", "edit target required"):
# an instruction only with an object after them ("Set the guide clip", "Analyse this track", "add one in Media").
WEAK = (
    "set|add|open|write|create|import|load|make|drop|record|mark|place|move|save|run|check|remove|delete|rename|"
    "download|edit|trim|split|cancel|close|stop|plan|apply|shoot|keep|analyse|analyze|update|finish"
)
OBJECT = (r"(?:a|an|the|this|that|these|those|it|its|them|one|two|your|some|either|any|another|each|every|exactly|"
          r"only|both|again|until|back|shortly|in|up|out|with|from|to|what|whole|all)\b")
NOT_VERB = r"(?!\s+(?:is|are|was|were|cannot|can|could|does|has|have|needs?|will|would|must|takes|makes)\b)"
IMPERATIVE = re.compile(rf"^(?:(?:{STRONG})\b{NOT_VERB}|(?:{WEAK})\s+{OBJECT})", re.I)
# "first" closing a clause is an order of steps ("Analyse this track first."); "the first" is the ordinal.
FIRST = re.compile(r"(?<!the )\bfirst\b\s*(?:$|[.;,:!?)(]|then\b|or\b|and\b)", re.I)
TRY_AGAIN = re.compile(r"\btry again\b", re.I)
CLAUSE = re.compile(r"(?:[.;:!?]\s+|\s+-\s+|\s+\u2014\s+)")


def _text(node: ast.AST) -> str | None:
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    if isinstance(node, ast.JoinedStr):
        return "".join(v.value if isinstance(v, ast.Constant) else "{}" for v in node.values)
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        left, right = _text(node.left), _text(node.right)
        if left is not None and right is not None:
            return left + right
    return None


def _table_texts(value: ast.AST):
    if isinstance(value, ast.Call):  # MappingProxyType({...}), dict(...)
        for arg in value.args:
            yield from _table_texts(arg)
        return
    if isinstance(value, ast.Dict):
        for item in value.values:
            yield from _table_texts(item)
        return
    if isinstance(value, (ast.Tuple, ast.List)):
        elts = value.elts
        if elts and all(isinstance(e, (ast.Tuple, ast.List)) for e in elts):
            for e in elts:
                yield from _table_texts(e)
            return
        # a (retryable, next) or (match, text) row contributes its last text
        texts = [(e, _text(e)) for e in elts if _text(e) is not None]
        if texts:
            yield texts[-1]
        return
    text = _text(value)
    if text is not None:
        yield value, text


def _call_name(func: ast.AST) -> str:
    if isinstance(func, ast.Name):
        return func.id
    if isinstance(func, ast.Attribute):
        if func.attr == "append" and isinstance(func.value, ast.Name) and func.value.id == "reasons":
            return "reasons.append"
        return func.attr
    return ""


def collect() -> list[tuple[str, int, str]]:
    found: list[tuple[str, int, str]] = []
    for path in sorted(ROOT.rglob("*.py")):
        if path in SKIP or "__pycache__" in path.parts:
            continue
        rel = path.relative_to(ROOT).as_posix()
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in tree.body:
            targets = []
            if isinstance(node, ast.Assign):
                targets, value = node.targets, node.value
            elif isinstance(node, ast.AnnAssign) and node.value is not None:
                targets, value = [node.target], node.value
            for target in targets:
                if isinstance(target, ast.Name) and TABLE_NAME.search(target.id):
                    found.extend((rel, n.lineno, t) for n, t in _table_texts(value))
        for node in ast.walk(tree):
            if isinstance(node, ast.Dict):
                for key, value in zip(node.keys, node.values):
                    if isinstance(key, ast.Constant) and key.value in TEXT_KEYS:
                        text = _text(value)
                        if text is not None:
                            found.append((rel, value.lineno, text))
            elif isinstance(node, ast.Call):
                name = _call_name(node.func)
                if name in REFUSAL_CALLS or name == "reasons.append" or name.endswith("Error"):
                    for arg in node.args[:3]:
                        text = _text(arg)
                        # the code argument is an identifier; the text is the one with a space in it
                        if text is not None and " " in text.strip():
                            found.append((rel, arg.lineno, text))
        # P3S-12: a message builder returns the text (``def _music_error(exc) -> str: return ("..." "...")``): every
        # string a function named *error* / *message* / *reason* / *why* returns is a refusal text too, including an
        # implicitly concatenated multi-part literal (one JoinedStr / Constant node in the AST).
        for fn in ast.walk(tree):
            if isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)) and MESSAGE_FN.search(fn.name):
                for node in ast.walk(fn):
                    if isinstance(node, ast.Return) and node.value is not None:
                        text = _text(node.value)
                        if text is not None and " " in text.strip():
                            found.append((rel, node.value.lineno, text))
    return found


def judge(text: str) -> str | None:
    if TRY_AGAIN.search(text):
        return "try-again"
    if FIRST.search(text):
        return "first"
    for clause in CLAUSE.split(text.strip()):
        clause = clause.strip(" \t\"'(")
        if clause and IMPERATIVE.match(clause):
            return "imperative"
    return None


@pytest.mark.parametrize("text, verdict", [
    ("Choose an output folder for this project", "imperative"),
    ("Analyse this track first.", "first"),
    ("The project media folders changed. Reopen the project and try again", "try-again"),
    ("The project has no folder yet; add one in Media first", "first"),
    ("Pick a range of at most 60 s for control layers.", "imperative"),
    ("That page marker is not valid for this view; start from the first page.", "imperative"),
    ("No output folder", None),
    ("Output folder not approved", None),
    ("Song not analysed", None),
    ("The first key sits on the clip's first frame (0)", None),
    ("Move is not available for Qwen: it edits through a mask", None),
    ("Trim points must be numbers.", None),
    ("edit workflow fingerprint changed", None),
    ("The second take; same picture size as the first.", None),
    ("Keep boxes alone change nothing: add a box to Add, Change or Remove", "imperative"),
    ("Media preparation is already in progress; retry shortly.", "imperative"),
    ("Project changed; reload before saving", "imperative"),
    ("Picture import needs Python packages that this Hermes has not set up. Quit Hermes Desktop and open it again.", "imperative"),
    ("The required packages are installed for this Hermes installation but not available to this process. Restart Hermes.", "imperative"),
    ("Picture import needs Python packages that this Hermes has not set up. Hermes Desktop sets them up when it starts.", None),
])
def test_rule_sorts_known_texts(text, verdict):
    assert judge(text) == verdict


def test_backend_refusal_texts_state_the_fact():
    findings = [f"{rel}:{line}: {verdict}: {text!r}" for rel, line, text in collect()
                if (verdict := judge(text)) is not None]
    assert findings == [], "instruction texts in backend refusals:\n" + "\n".join(findings)


def test_gate_sees_the_known_tables():
    texts = {(rel, text) for rel, _line, text in collect()}
    rels = {rel for rel, _text in texts}
    for rel in ("dashboard/routes/generation/health_scope_1.py", "dashboard/chain/document.py",
                "dashboard/control/extract.py", "dashboard/generation/paid/gmi_cloud_provider.py",  # Changed by w20-cat: moved into paid/
               
                "dashboard/routes/music/bridge_1.py", "dashboard/routes/music/analysis_1.py",
                "dashboard/routes/image/export_1.py", "dashboard/routes/projects/timeline_export_1.py",
                "dashboard/routes/projects/timeline_footage_1.py", "dashboard/routes/projects/timeline_audio_1.py",
                "dashboard/timeline/document.py", "dashboard/script/store.py",
                "dashboard/routes/shared/dependencies_1.py"):
        assert rel in rels, rel


def test_gate_sees_returned_message_texts():
    """P3S-12: the multi-part dependency text of routes/music/cache_1.py _music_error is collected (it was missed)."""
    texts = [(rel, text) for rel, _line, text in collect() if rel == "dashboard/routes/music/cache_1.py"]
    assert any("not installed" in text for _rel, text in texts), texts


def test_missing_dependency_is_a_fact():
    """P3S-12 (AUD-050/054, IMG-100/104): a missing module is named as a fact, never as an instruction or a blanket
    sentence: the music text and the Image route answer both say "<module> not installed"."""
    from tests.backend.helpers import load_repository_plugin_api  # noqa: PLC0415
    api = load_repository_plugin_api()
    assert api._music_error(ModuleNotFoundError("No module named 'numpy'", name="numpy")) == "numpy not installed"
    assert api._music_error(ModuleNotFoundError("No module named 'librosa.core'", name="librosa.core")) == "librosa not installed"
    try:
        try:
            raise ModuleNotFoundError("No module named 'numpy'", name="numpy")
        except ModuleNotFoundError as inner:
            raise api._ImageFilmCompositionError("image_state_unavailable") from inner
    except api._ImageFilmCompositionError as exc:
        answer = api._image_film_error_response(exc)
    assert answer["error"]["message"] == "numpy not installed", answer
    assert answer["error"]["code"] == "image_dependency_missing", answer
    assert api._image_film_error_response(api._ImageFilmCompositionError("image_state_unavailable"))["error"] == {
        "code": "image_state_unavailable", "message": "Image state is unavailable"}


# Lane w39-rcfix2: the editor's phrases (dashboard/timeline/words.py OP_PHRASES: "Add to end", "Speed", "Unlink sound")
# name edits in History and the "Hermes did" line; they are not refusal texts, so the table is not named as a message
# table and the gate above stays as strict as it is. This pins the other direction: no phrase ever becomes one.
WORDS_REL = "dashboard/timeline/words.py"
PHRASE_NAMES = {"OP_PHRASES", "phrase", "phrases_of", "label_for"}


def _uses_phrases(node: ast.AST) -> bool:
    return any(isinstance(n, ast.Name) and n.id in PHRASE_NAMES or isinstance(n, ast.Attribute) and n.attr in PHRASE_NAMES
               for n in ast.walk(node))


def test_no_editor_phrase_is_ever_a_refusal_or_error_text():
    tree = ast.parse((ROOT / WORDS_REL).read_text(encoding="utf-8"))
    phrases = next(ast.literal_eval(n.value) for n in tree.body
                   if isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name) and n.target.id == "OP_PHRASES")
    assert len(phrases) >= 50 and not any(TABLE_NAME.search(n.target.id) for n in tree.body
                                            if isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name))
    values = set(phrases.values())
    texts = collect()
    assert [t for t in texts if t[0] == WORDS_REL] == []
    assert [t for t in texts if t[2].strip() in values] == [], "an editor's phrase used as a refusal text"
    misuse = []
    for path in sorted(ROOT.rglob("*.py")):
        if path in SKIP or "__pycache__" in path.parts:
            continue
        rel = path.relative_to(ROOT).as_posix()
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"), filename=str(path))):
            if isinstance(node, ast.Dict):
                misuse += [(rel, v.lineno) for k, v in zip(node.keys, node.values)
                           if isinstance(k, ast.Constant) and k.value in TEXT_KEYS and _uses_phrases(v)]
            elif isinstance(node, ast.Call):
                name = _call_name(node.func)
                if name in REFUSAL_CALLS or name == "reasons.append" or name.endswith("Error"):
                    misuse += [(rel, a.lineno) for a in [*node.args, *(k.value for k in node.keywords)] if _uses_phrases(a)]
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and MESSAGE_FN.search(node.name):
                misuse += [(rel, r.lineno) for r in ast.walk(node)
                           if isinstance(r, ast.Return) and r.value is not None and _uses_phrases(r.value)]
    assert misuse == [], f"an editor's phrase reaches a refusal or error text: {misuse}"
