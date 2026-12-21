'use strict'
// Compare executed renderer submit bytes, not source or fabricated payloads.
// All I/O is harness-owned. The historical renderer's runs (its generated bundle at the revision below, with
// its own catalog) are recorded in fixtures/submit-equivalence-history.v1.json, so this holds in any history.
// The historical generated bundle is pinned to HEAD
// before Stage 3; deterministic UUID/time/random make the entire body comparable.
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const HISTORY = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'submit-equivalence-history.v1.json'), 'utf8'))['submit-equivalence']
// record() gives every control an options key (undefined unless a select); JSON drops undefined keys, so it is put back.
for (const run of Object.values(HISTORY.previous)) for (const control of run.features.controls) if (!('options' in control)) control.options = undefined
const { mount, enterShoot, runSuite, ROOT, catalogs } = require('./lib/paid-fixture.cjs').paidMountLib() /* lane p5-vid: kept FLUX/GMI logic on the test-only paid fixture */
const revision = 'fdf12bc73c8c1a133a67dda2afc182ec063e5a5a'
const scratch = fs.mkdtempSync(path.join(process.env.TMPDIR, 'submit-equivalence-'))
// The historical renderer ran with its actual old catalog (new additive control labels change its fallback-label
// branch, so sharing the new catalog fabricates drift); its recorded runs carry that.
assert.equal(HISTORY.revision, revision, 'the recording is of this revision')
const common = { queueSchemaVersion: 2, outputFolder: 'D:/takes', filename: 'representative', approvedRoots: ['D:/takes'] }
const cases = [
  ['FLUX text', { ...common, selectedProviderId: 'flux3-managed', selectedTargetId: 'text-to-video', mode: 'text_to_video', prompt: 'A measured cinematic shot', durationText: '7', aspectRatio: '16:9', seed: '123', version: 'previous', audio: true, grounding: false }],
  ['FLUX opening frame', { ...common, selectedProviderId: 'flux3-managed', selectedTargetId: 'image-to-video', mode: 'image_to_video', prompt: 'The camera moves', image: 'https://example.test/opening.png', durationText: '6', aspectRatio: '9:16', audio: false, grounding: true }],
  ['FLUX keyframes', { ...common, selectedProviderId: 'flux3-managed', selectedTargetId: 'keyframes-to-video', mode: 'keyframes_to_video', prompt: 'Transition between anchors', durationText: '5', aspectRatio: '16:9', keyframes: [{ id: 'a', source: 'https://example.test/a.png', frame: 0, fit: 'original' }, { id: 'b', source: 'https://example.test/b.png', frame: 96, fit: 'original' }] }],
  ['FLUX continuation', { ...common, selectedProviderId: 'flux3-managed', selectedTargetId: 'video-continuation', mode: 'video_continuation', prompt: 'Continue the movement', video: 'https://example.test/source.mp4', durationText: '6', aspectRatio: '16:9' }],
  ['H3 sampling', { ...common, selectedProviderId: 'comfyui-local', selectedTargetId: 'minimax-h3-t2v', h3Prompt: 'Literal sampling words', h3Duration: 8, h3Seed: '456', h3Aspect: '9:16 (Portrait Widescreen)', h3Megapixels: '1' }],
  // The additive sampling-v2 target (fs-h3b0). The historical renderer has no such target, so its
  // previous run uses the v1 case's state; the expected body and controls are derived from that run
  // by H3_V2 below (one target id, three appended args, one megapixels value, four control rows).
  ['H3 sampling v2', { ...common, selectedProviderId: 'comfyui-local', selectedTargetId: 'minimax-h3-t2v-sampling-v2', h3Prompt: 'Literal sampling words', h3Duration: 8, h3Seed: '456', h3Aspect: '9:16 (Portrait Widescreen)', h3Megapixels: '0.5', h3Steps: '37', h3Sampler: 'euler', h3Scheduler: 'beta' }],
  ['Wan references', { ...common, selectedProviderId: 'gmi-cloud', selectedTargetId: 'wan3-video' }],
  // The local H3 conditioning targets (fs-h3b3 backend, fs-h3u3 Shoot UI). The historical renderer has
  // neither; like v2, their previous run is the v1 case and H3_COND below derives the expected body
  // from it (target id + the target's args); the args then go through the real backend validation.
  ['H3 frames', { ...common, selectedProviderId: 'comfyui-local', selectedTargetId: 'minimax-h3-frames-v1',
    keyframes: [{ id: 'k1', source: 'D:/takes/open.png', frame: 0, fit: 'original' }, { id: 'k2', source: 'D:/takes/mid.png', frame: 60, fit: 'fill' }, { id: 'k3', source: 'D:/takes/close.png', frame: 123, fit: 'fit' }] }],
  ['H3 references', { ...common, selectedProviderId: 'comfyui-local', selectedTargetId: 'minimax-h3-references-v1',
    keyframes: [{ id: 'k1', source: 'D:/takes/open.png', frame: 0, fit: 'original' }] }],
  // H3 sound (lane fs-h3aud): the same two states with sound placed in the target's draft. Without
  // sound the two cases above stay byte-identical; with it exactly the sound args are appended.
  ['H3 frames sound', { ...common, selectedProviderId: 'comfyui-local', selectedTargetId: 'minimax-h3-frames-v1',
    keyframes: [{ id: 'k1', source: 'D:/takes/open.png', frame: 0, fit: 'original' }, { id: 'k2', source: 'D:/takes/mid.png', frame: 60, fit: 'fill' }, { id: 'k3', source: 'D:/takes/close.png', frame: 123, fit: 'fit' }] }],
  ['H3 references sound', { ...common, selectedProviderId: 'comfyui-local', selectedTargetId: 'minimax-h3-references-v1',
    keyframes: [{ id: 'k1', source: 'D:/takes/open.png', frame: 0, fit: 'original' }] }]
]
// Catalog drafts (plugin storage) of the cases above; the H3 conditioning targets keep theirs there.
const CASE_DRAFTS = {
  'Wan references': { 'gmi-cloud|wan3-video': { prompt: 'An exact cloud prompt', values: { negative_prompt: 'Avoid artifacts', duration_seconds: '9', seed: '789', resolution: '1080P', ratio: '16:9', prompt_extend: true }, media: { first_frame: ['https://example.test/a.png'], reference_images: ['https://example.test/b.png'], audio: ['https://example.test/music.wav'] } } },
  'H3 frames': { 'comfyui-local|minimax-h3-frames-v1': { prompt: '[Shot 1] She turns from the window to the door.', values: { duration_seconds: '5', seed: '7', aspect_ratio: '16:9 (Widescreen)', megapixels: '0.5', steps: '12', sampler_name: 'er_sde', scheduler: 'beta' }, media: {} } },
  'H3 references': { 'comfyui-local|minimax-h3-references-v1': { prompt: '<Picture 1> walks to <Video 1> like the guide.', values: { duration_seconds: '6', seed: '11', aspect_ratio: '9:16 (Portrait Widescreen)', megapixels: '1', steps: '20', sampler_name: 'euler', scheduler: 'simple' },
    media: { reference_images: ['D:/takes/face.png', 'D:/takes/coat.webp'], reference_videos: ['D:/takes/walk.mp4'], control_video: ['D:/takes/pose.mp4'] } } }
}
const SOUND_TRACK = { source: 'D:/takes/line.wav', start: 1.5, end: null }
CASE_DRAFTS['H3 frames sound'] = { 'comfyui-local|minimax-h3-frames-v1': { ...CASE_DRAFTS['H3 frames']['comfyui-local|minimax-h3-frames-v1'], sound: { audios: [], clipSound: [], track: SOUND_TRACK } } }
CASE_DRAFTS['H3 references sound'] = { 'comfyui-local|minimax-h3-references-v1': { ...CASE_DRAFTS['H3 references']['comfyui-local|minimax-h3-references-v1'],
  sound: { audios: [{ source: 'D:/takes/voice.wav', role: 'voice_of', subject: 2, start: null, end: null }, { source: 'D:/takes/bed.mp3', role: 'music_bed', subject: 1, start: 2, end: 7.6 }], clipSound: ['D:/takes/walk.mp4'], track: SOUND_TRACK } } }
// The sound check the page asks (the agent's continuo_h3_sound_check route) answers "fine" in
// record() (the rest fake runs inside the page, so its answer is written out there); the request it
// got is kept and compared with the take's args below.
async function record(candidate, seed, name, choices = {}) {
  // Lane w10-video item 3 (board E12): the sections start collapsed; Generation is opened so its controls are compared (the historical renderer ignores the key).
  const extra = { 'filmSuite.shoot.sections': { generation: true }, ...(CASE_DRAFTS[name] ? { 'filmSuite.shoot.targetDrafts': CASE_DRAFTS[name] } : {}) }
  const fixtures = catalogs()
  const m = await mount(candidate, { deterministic: true, catalogs: fixtures, seed: { console: seed, ...extra }, rest: async url => { if (url === '/submit') return new Promise(() => {}); if (url === '/generation/sound/check') return { problem: null, items: [], total_seconds: 0, limit_seconds: 15, shot_seconds: 5.167 } } })
  try {
    await enterShoot(m)
    await m.page.locator('[data-testid="fsh-more"] button').first().click()
    for (const [key, value] of Object.entries(choices)) {
      await m.page.locator(`[data-testid="fsh-ctl-${key}"]`).selectOption({ value })
    }
    const features = await m.page.evaluate(() => {
      const root = document.querySelector('.fsh') || document
      const ids = ['fsh-work', 'fsh-kf-line', 'fsh-cont-src', 'fsh-more-version', 'fsh-more-recipe', 'fsh-flux-settings', 'fsh-cancel', 'fsh-no-cancel']
      const presence = Object.fromEntries(ids.map(id => [id, root.querySelectorAll(`[data-testid="${id}"]`).length]))
      const controls = [...root.querySelectorAll('input,select,textarea')].filter(el => el.getBoundingClientRect().width > 0).map(el => ({
        id: el.dataset.testid || el.getAttribute('aria-label') || el.id,
        type: el.type, value: el.value, min: el.getAttribute('min'), max: el.getAttribute('max'), step: el.getAttribute('step'),
        options: el.tagName === 'SELECT' ? [...el.options].map(item => [item.value, item.text]) : undefined
      }))
      const roles = [...root.querySelectorAll('[data-slot-id]')].map(el => el.dataset.slotId)
      const switches = [...root.querySelectorAll('.fsh-switches')].map(el => el.textContent)
      // F3b correction 1: a model-fixed catalog control is shown as text with a lock instead of a one-option select.
      const fixed = [...root.querySelectorAll('.fw-fixed[data-testid^="fsh-ctl-"]')].filter(el => el.getBoundingClientRect().width > 0).map(el => [el.dataset.testid || '', el.textContent])
      return { presence, controls, roles, switches, fixed }
    })
    await m.page.locator('[data-testid="fsh-generate"]').click()
    await m.page.waitForFunction(() => window.__requests.some(request => request.url === '/submit'))
    assert.deepEqual(m.errors, [])
    const sent = await m.sentRequests()
    const checks = sent.filter(request => request.url === '/generation/sound/check').map(request => request.body)
    return { body: JSON.stringify(sent.find(request => request.url === '/submit').body), features, soundCheck: checks.length ? checks[checks.length - 1] : null }
  } finally { await m.close() }
}
// The visible-control half may differ from the historical renderer ONLY by these
// approved F3b design rules (docs/references/STAGE3B-DESIGN-CHANGES.md). Each rule
// rewrites the historical feature set into the expected one; nothing else may
// differ. The /submit body comparison above stays strictly byte-identical.
const RATIO = /^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/
const shapeRank = text => { const m = RATIO.exec(text); if (!m) return 3; const w = Number(m[1]), h = Number(m[2]); return w > h ? 0 : w === h ? 1 : 2 }
const RATIO_CONTROLS = new Set(['Aspect', 'fsh-ctl-ratio', 'fsh-ctl-aspect_ratio'])
const DESIGN_RULES = [
  // F-A + correction 1: aspect dropdowns are grouped Landscape / Square / Portrait / Other (catalog order kept inside a group).
  ['F-A/C1 grouped aspect', features => ({ ...features, controls: features.controls.map(control => RATIO_CONTROLS.has(control.id) && control.options
    ? { ...control, options: control.options.map((option, index) => [option, index]).sort((a, b) => shapeRank(a[0][0]) - shapeRank(b[0][0]) || a[1] - b[1]).map(([option]) => option) }
    : control) })],
  // Correction 1: a catalog select with exactly one option is model-fixed: full text + lock, no select.
  ['C1 fixed value', features => ({ ...features,
    controls: features.controls.filter(control => !(control.options && control.options.length === 1 && /^fsh-ctl-/.test(control.id))),
    fixed: [...(features.fixed || []), ...features.controls.filter(control => control.options && control.options.length === 1 && /^fsh-ctl-/.test(control.id)).map(control => [control.id, control.options[0][1]])] })]
]
// Additive catalog target (fs-h3b0 / fs-h3u0): the local provider's Model select gains exactly one
// option after the v1 one. Applies only when the historical select lists exactly the v1 target.
const H3_V1 = ['minimax-h3-t2v', 'MiniMax H3 · Text to Video']
// Option text: first and last part of the catalog label 'MiniMax H3 · Text to Video · Sampling' (targetOptionLabel).
const H3_V2_OPTION = ['minimax-h3-t2v-sampling-v2', 'MiniMax H3 · Sampling']
// fs-h3u3: the two conditioning targets follow, in catalog order, with their two-part catalog labels.
const H3_FRAMES_OPTION = ['minimax-h3-frames-v1', 'MiniMax H3 · Frames']
const H3_REFS_OPTION = ['minimax-h3-references-v1', 'MiniMax H3 · References']
// fs-obvb: the three continuation targets (extend / prepend / fill gap) follow, in catalog order.
const H3_CONT_OPTIONS = [['minimax-h3-extend-mctx-v1', 'MiniMax H3 · Extend'], ['minimax-h3-prepend-mctx-v1', 'MiniMax H3 · Prepend'], ['minimax-h3-bridge-mctx-v1', 'MiniMax H3 · Fill gap']]
DESIGN_RULES.push(['H3 additive sampling, frames and references targets', features => ({ ...features, controls: features.controls.map(control => control.id === 'fsh-target' && JSON.stringify(control.options) === JSON.stringify([H3_V1])
  ? { ...control, options: [H3_V1, H3_V2_OPTION, H3_FRAMES_OPTION, H3_REFS_OPTION, ...H3_CONT_OPTIONS] }
  : control) })])
// R-12 (lane fs-kf): keyframes are pictures on a timed track. The per-row picture path fields are
// gone (the path is the picture's tooltip) and only the SELECTED keyframe (the first one on open)
// keeps its exact-frame field. Nothing else changes; the /submit bodies above stay byte-identical.
const R12_KEYFRAME_TRACK = features => {
  let kept = false
  return { ...features, controls: features.controls.filter(control => {
    if (/^Keyframe \d+ image$/.test(control.id)) return false
    if (/^Keyframe \d+ position in frames$/.test(control.id)) { if (kept) return false; kept = true; return control.id === 'Keyframe 1 position in frames' }
    return true
  }) }
}
DESIGN_RULES.push(['R-12 keyframe track', R12_KEYFRAME_TRACK])
// Board E12 (lane w3-video), three approved changes, each pinned exactly:
// E12-a one Model list: the Model select lists every catalog video target, Local first (catalog order), then Cloud.
//   Applies where the historical select listed the local H3 targets or the single cloud Wan target.
const E12_MODEL_LIST = [H3_V1, H3_V2_OPTION, H3_FRAMES_OPTION, H3_REFS_OPTION, ...H3_CONT_OPTIONS, ['text-to-video', 'FLUX 3'], ['wan3-video', 'Wan 3.0']]
const E12_MODEL_FROM = [JSON.stringify([H3_V1, H3_V2_OPTION, H3_FRAMES_OPTION, H3_REFS_OPTION, ...H3_CONT_OPTIONS]), JSON.stringify([['wan3-video', 'Wan 3.0']])]
DESIGN_RULES.push(['E12 one Model list', features => ({ ...features, controls: features.controls.map(control => control.id === 'fsh-target' && E12_MODEL_FROM.includes(JSON.stringify(control.options)) ? { ...control, options: E12_MODEL_LIST } : control) })])
// E12-b Audio in the fixed head: the sound rows (fsh-sound-*) sit right after the prompt, in their own order.
const E12_AUDIO_HEAD = features => { const sound = features.controls.filter(c => /^fsh-sound-/.test(c.id)); if (!sound.length) return features
  const rest = features.controls.filter(c => !/^fsh-sound-/.test(c.id)), at = rest.findIndex(c => c.id === 'fsh-prompt-input') + 1
  return { ...features, controls: [...rest.slice(0, at), ...sound, ...rest.slice(at)] } }
// E12-c Generate × N on the H3 Frames / References targets: one count select (1-8, default 1) after the output name.
const E12_COUNT_ROW = { id: 'fsh-count-n', type: 'select-one', value: '1', min: null, max: null, step: null, options: [1, 2, 3, 4, 5, 6, 7, 8].map(n => [String(n), '× ' + n]) }
// Lane p5c-frm: Generate × N sits where the output name row was (the row before it in the historical order anchors it).
const E12_COUNT = features => { const at = features.controls.findIndex(c => c.id === P5C_OUT_SLOT); assert.ok(at >= 0, 'the old output name slot anchors Generate × N')
  return { ...features, controls: [...features.controls.slice(0, at), E12_COUNT_ROW, ...features.controls.slice(at + 1)] } }
const P5C_OUT_SLOT = '__p5c-frm output name slot'
// Provider list like Hermes' model picker (maintainer decision, 7e49ae7c): the managed provider shows the
// catalog's display name 'Nous Portal' (frozen contract label 'Nous'). Pinned exactly: only that option text changes.
DESIGN_RULES.push(['Provider display name Nous Portal', features => ({ ...features, controls: features.controls.map(control => control.id === 'fsh-provider' ? { ...control, options: control.options.map(o => o[0] === 'flux3-managed' && o[1] === 'Nous' ? [o[0], 'Nous Portal'] : o) } : control) })])
// Board E10 (lane w4-video item 4, replaced behaviour): FLUX (directed) reads like every model: the same
// Model select (E12 list; the FLUX entry is the selected FLUX target) sits before the provider select. Pinned
// exactly: only for the FLUX provider, only that one control is added; the /submit body stays byte-identical.
const E10_FLUX_MODEL = features => { const prov = features.controls.find(c => c.id === 'fsh-provider')
  if (!prov || prov.value !== 'flux3-managed' || features.controls.some(c => c.id === 'fsh-target')) return features
  const flux = features.__mode
  const at = features.controls.indexOf(prov)
  const target = { id: 'fsh-target', type: 'select-one', value: FLUX_TARGET_BY_MODE[flux] || 'text-to-video', min: null, max: null, step: null,
    options: E12_MODEL_LIST.map(o => o[0] === 'text-to-video' ? [FLUX_TARGET_BY_MODE[flux] || 'text-to-video', 'FLUX 3'] : o) }
  return { ...features, controls: [...features.controls.slice(0, at), target, ...features.controls.slice(at)] } }
const FLUX_TARGET_BY_MODE = { text_to_video: 'text-to-video', image_to_video: 'image-to-video', keyframes_to_video: 'keyframes-to-video', video_continuation: 'video-continuation' }
DESIGN_RULES.push(['E10 FLUX Model select', E10_FLUX_MODEL])
// Board E10, approved (the design notes, Video A round 4: "Shot: Model (Local / Cloud · paid, Model files) +
// Mode"; boards tafeln/E10-model.png, E12-video.png), built by lane w10-video items 1-2: Model + Mode instead of Runs on. Pinned exactly:
// the Runs on select (fsh-provider) is gone, and the Model select lists one entry per model in board order (Local: MiniMax H3; Cloud ·
// paid: FLUX 3, Wan 3.0) instead of one entry per target. An entry's value is the selected target when it is that model's, else the
// model's first Mode target (H3: Frames; FLUX: the target of the current mode). Mode buttons are not inputs, so nothing else changes;
// the /submit bodies stay byte-identical (checked above).
const E10_H3_IDS = [H3_V1, H3_V2_OPTION, H3_FRAMES_OPTION, H3_REFS_OPTION, ...H3_CONT_OPTIONS].map(o => o[0])
const E10_MODEL_ENTRIES = (value, mode) => [[E10_H3_IDS.includes(value) ? value : H3_FRAMES_OPTION[0], 'MiniMax H3'], [Object.values(FLUX_TARGET_BY_MODE).includes(value) ? value : FLUX_TARGET_BY_MODE[mode] || 'text-to-video', 'FLUX 3'], ['wan3-video', 'Wan 3.0']]
const E10_MODEL_MODE = features => { if (!features.controls.some(c => c.id === 'fsh-provider')) return features
  return { ...features, controls: features.controls.filter(c => c.id !== 'fsh-provider').map(c => c.id === 'fsh-target' ? { ...c, options: E10_MODEL_ENTRIES(c.value, features.__mode) } : c) } }
DESIGN_RULES.push(['E10 Model + Mode instead of Runs on', E10_MODEL_MODE])
// A case that selects another target of the same model (v2, conditioning) carries it as the model entry's value too.
const e10Select = (control, value) => ({ ...control, value, options: E10_MODEL_ENTRIES(value) })
// Board E12 (lane w10-video item 4): the transport sits under the viewer always, idle without a take: its scrubber is a visible range
// input (value 0, min 0, max 0) placed after the shot's rows and before the keyframe track's frame field. Pinned exactly: one row.
const E12_SCRUB_ROW = { id: 'fsh-scrub', type: 'range', value: '0', min: '0', max: '0', step: null, options: undefined }
const E12_IDLE_TRANSPORT = features => { const rest = features.controls.filter(c => c.id !== 'fsh-scrub'); const kf = rest.findIndex(c => /^Keyframe \d+ /.test(c.id)); const at = kf < 0 ? rest.length : kf
  return { ...features, controls: [...rest.slice(0, at), E12_SCRUB_ROW, ...rest.slice(at)] } }
DESIGN_RULES.push(['E12 idle transport under the viewer', E12_IDLE_TRANSPORT])
// Lane p5c-frm (VID-057, Project charter decision 2): More has no Output folder / Browse… / File name; exactly those three
// rows leave the visible controls (Browse… is a button, not a control row). The /submit body stays byte-identical.
const P5C_OUTPUT_ROWS = new Set(['fsh-output-folder', 'fsh-output-name'])
let P5C_COUNT_ANCHOR = 'fsh-output-name'
DESIGN_RULES.push(['p5c-frm no output fields in Video', features => { const at = features.controls.findIndex(c => c.id === 'fsh-output-folder'); if (at > 0) P5C_COUNT_ANCHOR = features.controls[at - 1].id
  return { ...features, controls: features.controls.filter(c => !P5C_OUTPUT_ROWS.has(c.id)) } }])
// Lane p12-vid (VID-005, src/shoot/parts/size-tier-label.js): the H3 size options and the model-fixed size are shown by
// their official names. Only the visible fsh-ctl-megapixels texts change, with the same map as size-tier-label.js, and only
// when every option is a size tier (0.4 / 0.5 / 0.98 / 1); p13-vid: the v2 select is Draft / Native too (one H3 list). Option values and
// the /submit body are unchanged (the body comparison stays byte-identical).
const P12_SIZE_WORDS = { '0.4': 'Draft · 0.4 MP', '0.5': 'Draft · 0.4 MP', '0.98': 'Native · 0.98 MP', '1': 'Native · 0.98 MP' }
const p12SizeKey = text => String(Number(text))
const p12IsTier = text => Object.prototype.hasOwnProperty.call(P12_SIZE_WORDS, p12SizeKey(text))
const P12_SIZE_NAMES = features => ({ ...features,
  controls: features.controls.map(control => control.id === 'fsh-ctl-megapixels' && Array.isArray(control.options) && control.options.length && control.options.every(([value]) => p12IsTier(value))
    ? { ...control, options: control.options.map(([value, text]) => [value, P12_SIZE_WORDS[p12SizeKey(value)] || text]) }
    : control),
  fixed: (features.fixed || []).map(entry => entry[0] === 'fsh-ctl-megapixels' && p12IsTier(entry[1]) ? [entry[0], P12_SIZE_WORDS[p12SizeKey(entry[1])], ...entry.slice(2)] : entry) })
DESIGN_RULES.push(['p12-vid VID-005 H3 size names', P12_SIZE_NAMES])
const withMode = (features, mode) => ({ ...features, __mode: mode })
const dropMode = ({ __mode, ...features }) => features
const designExpected = previous => DESIGN_RULES.reduce((features, [, rule]) => rule(features), { ...previous, fixed: previous.fixed || [] })
// The v2 case, derived from the historical v1 run of the same state: the body differs only by the
// target id, the chosen megapixels and the three sampling args appended in this order; the controls
// differ only by the selected target, Megapixels becoming the Draft / Native select, and Steps / Sampler /
// Scheduler rows after Aspect with the catalog's limits and options.
const H3_V2 = {
  historicalSeed: cases => cases.find(([name]) => name === 'H3 sampling')[1],
  body: previousBody => { const body = JSON.parse(previousBody); return JSON.stringify({ ...body, target_id: H3_V2_OPTION[0], args: { ...body.args, megapixels: 0.5, steps: 37, sampler_name: 'euler', scheduler: 'beta' } }) },
  features: previous => {
    const base = designExpected(previous)
    const row = (id, extra) => ({ id: 'fsh-ctl-' + id, type: 'select-one', value: '', min: null, max: null, step: null, ...extra })
    const added = [
      row('steps', { type: 'number', value: '37', min: '1', max: '100', step: '1', options: undefined }),
      row('sampler_name', { value: 'euler', options: [['res_multistep', 'res_multistep'], ['euler', 'euler']] }),
      row('scheduler', { value: 'beta', options: [['simple', 'simple'], ['beta', 'beta']] }),
      row('megapixels', { value: '0.5', options: [['0.5', 'Draft · 0.4 MP'], ['1', 'Native · 0.98 MP']] })
    ]
    const controls = []
    for (const control of base.controls) {
      controls.push(control.id === 'fsh-target' ? e10Select(control, H3_V2_OPTION[0]) : control)
      if (control.id === 'fsh-ctl-aspect_ratio') controls.push(...added)
    }
    assert.equal(controls.length, base.controls.length + added.length, 'the v1 run has an Aspect row to anchor the v2 rows')
    return { ...base, controls, fixed: base.fixed.filter(([id]) => id !== 'fsh-ctl-megapixels') }
  }
}
// The conditioning cases (fs-h3u3), derived from the historical v1 run of the v1 state: the body
// differs only by the target id and the args, which are written out here in full (catalog order,
// keyframes as [{source, frame}], references as lists, the motion guide as one path) and are also
// checked by the real backend: h3_conditioning.validate_args, then the durable identity through
// h3_media.identity_args and request_identity.build_comfy_request_identity (sources hashed as the
// submit route hashes them). Controls: the v1 rows + the approved rules, then exactly the rows below.
const KF = (source, frame) => ({ source, frame })
const H3_COND = {
  'H3 frames': { option: H3_FRAMES_OPTION, args: { prompt: '[Shot 1] She turns from the window to the door.', duration_seconds: 5, seed: 7, aspect_ratio: '16:9 (Widescreen)', megapixels: 0.5, steps: 12, sampler_name: 'er_sde', scheduler: 'beta',
    keyframes: [KF('D:/takes/open.png', 0), KF('D:/takes/mid.png', 60), KF('D:/takes/close.png', 123)] } },
  'H3 references': { option: H3_REFS_OPTION, args: { prompt: '<Picture 1> walks to <Video 1> like the guide.', duration_seconds: 6, seed: 11, aspect_ratio: '9:16 (Portrait Widescreen)', megapixels: 1, steps: 20, sampler_name: 'euler', scheduler: 'simple',
    keyframes: [KF('D:/takes/open.png', 0)], reference_images: ['D:/takes/face.png', 'D:/takes/coat.webp'], reference_videos: ['D:/takes/walk.mp4'], control_video: 'D:/takes/pose.mp4' } }
}
// Sound (fs-h3aud): the base case's args + exactly these, appended in catalog order.
const SOUND_ARGS = {
  'H3 frames sound': { sound_track: { source: 'D:/takes/line.wav', start: 1.5 } },
  'H3 references sound': { reference_audios: [{ source: 'D:/takes/voice.wav', role: 'voice_of', subject: 2 }, { source: 'D:/takes/bed.mp3', role: 'music_bed', start: 2, end: 7.6 }], reference_video_sound: [0], sound_track: { source: 'D:/takes/line.wav', start: 1.5 } }
}
for (const [name, extra] of Object.entries(SOUND_ARGS)) {
  const base = H3_COND[name.replace(' sound', '')]
  H3_COND[name] = { option: base.option, args: { ...base.args, ...extra } }
}
// Conditioning only. Independent captures: tests/backend/fixtures/h3/object_info_{sampling,slots}_0.45.0.json
// (KSamplerSelect, BasicScheduler, ResolutionSelector). Keep the manifest live_schema.includes prefix,
// then engine order. Append Photo presets to manifest.capabilities.aspect_ratios before F-A/C1 grouping.
// Freeze literals so a catalog/validator/renderer change cannot rewrite the oracle. Never touch history.
const H3_LISTS = {
  aspect_ratio: [
    '21:9 (Ultrawide)', '16:9 (Widescreen)', '4:3 (Standard)', '3:2 (Photo)', '1:1 (Square)', '3:4 (Portrait Standard)', '9:16 (Portrait Widescreen)', '2:3 (Portrait Photo)'
  ],
  sampler_name: [
    'er_sde', 'res_multistep', 'euler', 'euler_cfg_pp', 'euler_ancestral', 'euler_ancestral_cfg_pp', 'heun',
    'heunpp2', 'exp_heun_2_x0', 'exp_heun_2_x0_sde', 'dpm_2', 'dpm_2_ancestral', 'lms', 'dpm_fast',
    'dpm_adaptive', 'dpmpp_2s_ancestral', 'dpmpp_2s_ancestral_cfg_pp', 'dpmpp_sde', 'dpmpp_sde_gpu',
    'dpmpp_2m', 'dpmpp_2m_cfg_pp', 'dpmpp_2m_sde', 'dpmpp_2m_sde_gpu', 'dpmpp_2m_sde_heun',
    'dpmpp_2m_sde_heun_gpu', 'dpmpp_3m_sde', 'dpmpp_3m_sde_gpu', 'ddpm', 'lcm', 'ipndm', 'ipndm_v', 'deis',
    'cfgpp_ud10_ab', 'res_multistep_cfg_pp', 'res_multistep_ancestral', 'res_multistep_ancestral_cfg_pp',
    'gradient_estimation', 'gradient_estimation_cfg_pp', 'seeds_2', 'seeds_3', 'sa_solver', 'sa_solver_pece',
    'ddim', 'uni_pc', 'uni_pc_bh2', 'legacy_rk', 'rk', 'rk_beta', 'deis_3m_ode', 'deis_2m_ode', 'deis_3m',
    'deis_2m', 'res_6s_ode', 'res_5s_ode', 'res_3s_ode', 'res_2s_ode', 'res_3m_ode', 'res_2m_ode', 'res_6s',
    'res_5s', 'res_3s', 'res_2s', 'res_3m', 'res_2m'
  ],
  scheduler: [
    'beta', 'simple', 'sgm_uniform', 'karras', 'exponential', 'ddim_uniform', 'normal', 'linear_quadratic',
    'kl_optimal', 'beta57', 'bong_tangent'
  ]
}
function conditioningOptions(row) {
  const key = row.id.replace(/^fsh-ctl-/, '')
  if (!row.id.startsWith('fsh-ctl-') || !Object.hasOwn(H3_LISTS, key)) return row
  const names = H3_LISTS[key]
  const old = key === 'aspect_ratio' ? names.filter(x => !x.includes('Photo')) : names.slice(0, key === 'scheduler' ? 2 : 3)
  assert.deepStrictEqual(row.options, old.map(x => [x, x]), 'exact historical prefix or presets: ' + key)
  return { ...row, options: names.map(x => [x, x]) }
}
function checkLists(features, args) {
  for (const [key, names] of Object.entries({ ...H3_LISTS, megapixels: ['0.5', '1'] })) {
    const rows = features.controls.filter(row => row.id === 'fsh-ctl-' + key)
    assert.strictEqual(rows.length, 1, key)
    const [row] = rows
    assert.strictEqual(row.type, 'select-one')
    assert.deepStrictEqual(row.options, key === 'megapixels' ? [['0.5', 'Draft · 0.4 MP'], ['1', 'Native · 0.98 MP']] : names.map(x => [x, x]), key)
    assert.ok(names.includes(row.value), key)
    assert.strictEqual(row.value, String(args[key]), key)
  }
}
function checkGraph(result, args, size) {
  assert.deepStrictEqual(result.effective, [...size, args.sampler_name, args.scheduler, args.steps, ['11', 0], ['12', 0], ['8', 1]])
}
function rejectListMutants(features, args) {
  checkLists(features, args)
  for (const key of [...Object.keys(H3_LISTS), 'megapixels']) {
    for (const mutate of [r => r.options.pop(), r => r.options.push(['extra', 'extra']),
      r => r.options.reverse(), r => { r.options[0][1] += '!' }, r => { r.options[0][0] += '!' },
      r => { r.options[0] = r.options[1] }, r => { r.value = r.options.find(([v]) => v !== r.value)[0] }]) {
      const copy = structuredClone(features)
      mutate(copy.controls.find(r => r.id === 'fsh-ctl-' + key))
      assert.throws(() => checkLists(copy, args), assert.AssertionError, key)
    }
  }
}
const H3_COND_FEATURES = require('./fixtures/submit-equivalence-h3-conditioning.json')
// The "Voice & sound" rows (fs-h3aud) that follow the Seed row, written out per case: the path field
// and one "Use this clip's sound" switch per reference clip (References only), each file's role
// (References) and its start/end, the Sound track's start/end, then the clip rows (fs-h3aud2: the switch
// sits in its clip's row in a "Clip sound" block after both lists).
const ROW = (id, type, value, extra = {}) => ({ id, type, value, min: null, max: null, step: null, ...extra })
const SEC = value => ROW('fsh-sound-' + (value[0]), 'number', value[1], { min: '0', step: '0.1' })
const ROLE = value => ROW('fsh-sound-role', 'select-one', value, { options: [...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => ['voice:' + n, 'Voice of S' + n]), ['music_bed', 'Music & background']] })
const PATH = ROW('fsh-sound-path', 'text', ''), CLIP = ROW('fsh-sound-clip-switch', 'checkbox', 'on')
const SOUND_ROWS = {
  'H3 frames': [],
  'H3 references': [PATH, CLIP],
  'H3 frames sound': [SEC(['start', '1.5']), SEC(['end', ''])],
  'H3 references sound': [ROLE('voice:2'), SEC(['start', '']), SEC(['end', '']), ROLE('music_bed'), SEC(['start', '2']), SEC(['end', '7.6']), PATH, SEC(['start', '1.5']), SEC(['end', '']), CLIP]
}
function backendAccepts(targetId, args) {
  const script = String.raw`
import hashlib, json, sys
sys.path.insert(0, sys.argv[1])
from dashboard.generation import h3_conditioning as c, h3_media as m, request_identity as r
target, args = sys.argv[2], json.loads(sys.argv[3])
plan = c.validate_args(target, args)
key = b"k" * 32
resolved = [{**item, "path_hmac": r.path_identity(item["source"], key), "source_sha256": hashlib.sha256(item["source"].encode()).hexdigest()} for item in c.media_items(plan)]
identity = r.build_comfy_request_identity({"schema": "studio.generation-request/1", "client_request_id": "12345678-1234-4234-8234-123456789abc", "provider_id": "comfyui-local", "target_id": target, "args": m.identity_args(args, resolved), "approved_roots": [r.path_identity("D:/takes", key)]}, key=key)
from pathlib import Path
profile = c.load_h3_profile(target, Path(sys.argv[1]).parents[1] / 'workflows')
media = {item['key']: {'name': f'fixture{i} [temp]', 'sha256': item['source_sha256']} for i, item in enumerate(resolved)}
compiled = c.compile_h3_conditioning_request(graph=profile.graph, manifest=profile.manifest, args=args, media=media)
g = compiled['graph']
effective = [g['8']['inputs']['width'], g['8']['inputs']['height'], g['11']['inputs']['sampler_name'],
             g['12']['inputs']['scheduler'], g['12']['inputs']['steps'], g['14']['inputs']['sampler'],
             g['14']['inputs']['sigmas'], g['14']['inputs']['latent_image']]
print(json.dumps({"effective": effective, "frames": plan["effective_frames"], "keyframes": [[k["frame"], k["source"]] for k in plan["keyframes"]], "media": sorted(i["key"] for i in c.media_items(plan)), "hash": identity.request_hash, "prompt": c.prompt_with_audio(args["prompt"], plan)}))
`
  return JSON.parse(execFileSync(process.env.HERMES_PYTHON || 'python', ['-c', script, path.join(ROOT, 'backend/film-suite'), targetId, JSON.stringify(args)], { encoding: 'utf8' }))
}

void runSuite('submit-equivalence', async check => {
  try {
    await check('the recording holds every case of the historical renderer', () => assert.deepEqual(Object.keys(HISTORY.previous).sort(), cases.map(([name]) => name).sort()))
    for (const [name, seed] of cases) {
      const v2 = name === 'H3 sampling v2'
      const cond = H3_COND[name]
      // The historical run of this state (v2 and the conditioning cases: of the v1 state, H3_V2.historicalSeed), recorded.
      const previous = HISTORY.previous[name]
      const current = await record(process.argv[2], seed, name)
      if (v2) await check(name + ': entire /submit body = the ' + revision.slice(0, 7) + ' v1 body + target id, megapixels 0.5 (Draft, p13-vid one list), steps/sampler_name/scheduler appended', () => assert.equal(current.body, H3_V2.body(previous.body)))
      else if (cond) await check(name + ': entire /submit body = the ' + revision.slice(0, 7) + ' v1 body with the target id and exactly the written-out args', () => { const body = JSON.parse(previous.body); assert.equal(current.body, JSON.stringify({ ...body, target_id: cond.option[0], args: cond.args })) })
      else await check(name + ': entire /submit body byte-identical to ' + revision.slice(0, 7), () => assert.equal(current.body, previous.body))
      if (cond) await check(name + ': the backend validates these args and builds their durable identity (h3_conditioning.validate_args, request_identity.build_comfy_request_identity)', () => {
        const accepted = backendAccepts(cond.option[0], JSON.parse(current.body).args)
        checkGraph(accepted, cond.args, cond.option[0] === H3_FRAMES_OPTION[0] ? [864, 480] : [768, 1344])
        assert.deepEqual(accepted.keyframes, cond.args.keyframes.map(k => [k.frame, k.source]))
        assert.equal(accepted.frames, { 5: 124, 6: 158 }[cond.args.duration_seconds], 'align17k5(d*24): 5 s -> 124, 6 s -> 158 frames')
        assert.match(accepted.hash, /^[0-9a-f]{64}$/)
        if (SOUND_ARGS[name]) {
          // The sound's media keys are part of the durable identity, and the compiled prompt names each <Audio N>.
          const sound = accepted.media.filter(key => /^(reference_audios|reference_video_sound|sound_track)\//.test(key))
          assert.deepEqual(sound, { 'H3 frames sound': ['sound_track/0'], 'H3 references sound': ['reference_audios/0', 'reference_audios/1', 'sound_track/0'] }[name])
          // The clip's own sound rides on its clip (reference_videos/0); it adds no media item of its own.
          if (name === 'H3 references sound') assert.ok(accepted.media.includes('reference_videos/0'))
          if (name === 'H3 references sound') for (const n of [1, 2, 3]) assert.ok(accepted.prompt.includes(`<Audio ${n}>`), `<Audio ${n}> in the compiled prompt`)
        } else assert.equal(accepted.prompt, cond.args.prompt, 'no sound: the prompt is sent unchanged')
      })
      if (SOUND_ARGS[name]) await check(name + ': the sound check (Shoot and the agent read the same route) got the take\'s own sound args, references and length', () => {
        const args = JSON.parse(current.body).args
        assert.ok(current.soundCheck, 'the page asked the sound check')
        assert.deepStrictEqual(current.soundCheck.target_id, cond.option[0])
        const expected = { duration_seconds: args.duration_seconds }
        for (const id of ['reference_images', 'reference_videos']) if (args[id]) expected[id] = args[id]
        Object.assign(expected, SOUND_ARGS[name])
        assert.deepStrictEqual(current.soundCheck.args, expected)
      })
      else if (cond) await check(name + ': no sound placed, so no sound check is asked', () => assert.equal(current.soundCheck, null))
      fs.writeFileSync(path.join(scratch, name.replaceAll(' ', '-') + '.previous.features.json'), JSON.stringify(previous.features, null, 2))
      if (v2) await check(name + ': visible controls = the v1 controls + the approved rules + the four v2 sampling rows', () => assert.deepStrictEqual(current.features, H3_V2.features(previous.features)))
      else if (cond) await check(name + ': visible controls = the v1 controls + the approved rules with this target selected + exactly the pinned conditioning rows (checks/fixtures/submit-equivalence-h3-conditioning.json) + E12 Audio head and Generate × N', () => {
        // Every historical row stays, in order; a row whose value or options the target's own draft
        // and catalog set is replaced by its pinned row, and the pinned new rows follow the named row.
        const base = designExpected(previous.features)
        const pinned = H3_COND_FEATURES[name] || H3_COND_FEATURES[name.replace(' sound', '')]
        assert.ok(pinned, 'pinned rows exist for ' + name)
        const controls = []
        for (const control of base.controls) {
          controls.push(control.id === 'fsh-target' ? e10Select(control, cond.option[0]) : pinned.replace[control.id] || control)
          if (pinned.after[control.id]) controls.push(...pinned.after[control.id])
          // Lane p5c-frm: the output rows are gone; Generate × N and the rows pinned after the output name keep their place.
          if (control.id === P5C_COUNT_ANCHOR) controls.push({ id: P5C_OUT_SLOT }, ...(pinned.after['fsh-output-name'] || []))
          if (control.id === 'fsh-ctl-seed') controls.push(...SOUND_ROWS[name])
        }
        for (let i = 0; i < controls.length; i++) controls[i] = conditioningOptions(controls[i])
        // A model-fixed value of v1 (one option, shown as text) that is a choice here leaves `fixed`.
        const plain = value => JSON.parse(JSON.stringify(value))
        // p12-vid VID-005: the same named rule also renames the pinned conditioning rows (the fixture keeps the historical texts).
        assert.deepStrictEqual(plain(current.features), plain(P12_SIZE_NAMES(E12_IDLE_TRANSPORT(E12_COUNT(E12_AUDIO_HEAD(R12_KEYFRAME_TRACK({ ...base, presence: { ...base.presence, ...pinned.presence }, controls, roles: pinned.roles, fixed: base.fixed.filter(([id]) => !pinned.unfix.includes(id)) })))))))
      })
      else await check(name + ': visible controls, media roles and feature availability identical except the approved F3b rules (' + DESIGN_RULES.map(([id]) => id).join(', ') + ')', () => assert.deepStrictEqual(current.features, dropMode(designExpected(withMode(previous.features, seed.mode)))))
      if (cond) await check(name + ': selected options reach the connected workflow; reject list and graph mutants', async () => {
        const frames = cond.option[0] === H3_FRAMES_OPTION[0]
        rejectListMutants(current.features, JSON.parse(current.body).args)
        const change = { aspect_ratio: frames ? '3:2 (Photo)' : '2:3 (Portrait Photo)', sampler_name: 'res_2m', scheduler: 'beta57' }
        const edited = await record(process.argv[2], seed, name, change)
        const expected = { ...cond.args, ...change }
        assert.strictEqual(edited.body, JSON.stringify({ ...JSON.parse(previous.body), target_id: cond.option[0], args: expected }))
        const args = JSON.parse(edited.body).args
        checkLists(edited.features, args)
        const result = backendAccepts(cond.option[0], args)
        const size = frames ? [736, 480] : [768, 1152]
        checkGraph(result, expected, size)
        for (const [index, wrong] of [[0, 32], [1, 32], [2, 'er_sde'], [3, 'beta'], [4, 1], [5, ['12', 0]], [6, ['11', 0]], [7, ['8', 0]]]) {
          const copy = structuredClone(result)
          copy.effective[index] = wrong
          assert.throws(() => checkGraph(copy, expected, size), assert.AssertionError)
        }
      })
      fs.writeFileSync(path.join(scratch, name.replaceAll(' ', '-') + '.json'), current.body)
      fs.writeFileSync(path.join(scratch, name.replaceAll(' ', '-') + '.features.json'), JSON.stringify(current.features, null, 2))
    }
    console.log('Evidence: ' + scratch)
  } finally { /* retain bounded payload evidence in Hermes scratch */ }
})
