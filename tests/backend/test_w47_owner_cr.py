"""Owner fixes for the w47 cold review: M1 (H3-Image page never saves a display clamp) and M2 (control refusals keep their reason)."""
import subprocess

import pytest

from tests.backend.test_h3_controls import _scalars, FRAMES
from tests.backend.helpers import load_repository_plugin_api
from tests.backend.test_w46_h3image_create import ROOT

PAGE = r"""
const fs = require('fs'), vm = require('vm'), assert = require('assert');
let source = fs.readFileSync(process.argv[2], 'utf8').split('// w31-fix4')[0];
source = source.replace(/^import .*;\s*$/gm, '').replace('export function useImageTarget', 'function useImageTarget');
let state = [], cursor = 0, calls = [];
const ctx = { IMAGE_PRESENTATION: {family: {id: 'minimax_h3_image'}}, storageGet: (k, v) => v, storageSet: () => {},
  imageVariantRunnable: () => true, captionPromptNote: () => '', useEffect: fn => fn(),
  rest: (u, o) => { calls.push(o.body); return Promise.resolve({state: 'ready_static'}) },
  useState: init => { const i = cursor++; if (!(i in state)) state[i] = typeof init === 'function' ? init() : init;
    return [state[i], v => { state[i] = typeof v === 'function' ? v(state[i]) : v }] } };
vm.createContext(ctx); vm.runInContext(source + '\nthis.hook=useImageTarget', ctx);
const d = {target_id: 'minimax-h3-image-create-v1', request_schema: 's', media_roles: [], controls: [{id: 'steps', label: 'Steps', default: 6},
  {id: 'switch_at', label: 'Switch at', default: 3}, {id: 'second_pass_start', label: 'Second pass from step', default: 4}]};
d.run = {before_last_step: ['switch_at', 'second_pass_start']};
const c = {families: [{id: 'minimax_h3_image', variants: [{id: 'create', workflow: d}]}]};
const render = () => { cursor = 0; return ctx.hook(c, 'create', 'scope') };
let t = render();
t.setControl('steps', 2); t = render();
assert.deepStrictEqual([t.values.switch_at, t.values.second_pass_start], [1, 1], 'clamped for display at 2 steps');
t.setControl('steps', 6); t = render();
assert.deepStrictEqual([t.values.switch_at, t.values.second_pass_start], [3, 4], 'shown = the defaults the backend applies');
assert.deepStrictEqual(JSON.parse(JSON.stringify(t.requestControls)), {steps: 6});
// Same controls without the constraint, then a different target and a renamed dependent control.
delete d.run;
t.setControl('steps', 2); t = render();
assert.deepStrictEqual([t.values.switch_at, t.values.second_pass_start], [3, 4]);
d.target_id = 'other'; d.controls.push({id: 'fade', label: 'Fade', default: 5});
d.run = {before_last_step: ['fade']};
t = render(); t.setControl('steps', 2); t = render();
assert.deepStrictEqual([t.values.fade, t.values.switch_at], [1, 3]);
assert.deepStrictEqual(JSON.parse(JSON.stringify(calls.at(-1).controls)), {steps: 2});
t.setControl('fade', 2); t = render();
assert.strictEqual(t.controlError, 'Fade must be before the last step');
assert.strictEqual(t.requestControls.fade, 2);
"""


def test_m1_raising_steps_again_shows_what_the_backend_applies(tmp_path):
    script = tmp_path / "page.cjs"
    script.write_text(PAGE, encoding="utf-8")
    target = ROOT / "desktop/film-suite/src/image/workbench/parts/use-image-target.js"
    result = subprocess.run(["node", str(script), str(target)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr[-800:]


@pytest.mark.parametrize("controls, words", [
    ({"turbo": False, "turbo_strength": 0.5}, "Turbo strength needs turbo on"),
    ({"engine": "shark", "steps": 1}, "the Shark engine needs at least 2 steps"),
])
def test_m2_refusal_keeps_its_reason_for_artist_and_hermes(controls, words):
    api = load_repository_plugin_api()
    with pytest.raises(api._h3c_module.H3ConditioningError) as caught:
        api._h3c_module.validate_args(FRAMES, _scalars(**controls))
    public = api._v4_exception(caught.value)  # the answer the page and every Hermes submit tool receive
    assert words.lower() in public["error"].lower(), public
    for token in ("turbo_strength", "passes[", "s_noise"):
        assert token not in public["error"]
