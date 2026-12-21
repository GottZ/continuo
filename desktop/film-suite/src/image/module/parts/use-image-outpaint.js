// Edit > Crop > Outpaint: the picture on a larger canvas, the new margin made by the edit model
// (/image/edit operation outpaint, options.canvas in pixels, no selection). The backend greys the
// margin, ramps a 2 % seam band inside each extended edge and answers each variant as the whole new
// picture (composite). A larger picture cannot be a layer of this document: the picked variant is
// kept as a new version (/image/compose kind expand) and opens, like Accept as version. The
// Original never changes.
// Lane composite (audit A-02, A-06): the source is what the stage shows below develop - the
// Original with its visible layers, cut to the crop frame - sent as `base`; the canvas is that
// frame plus the margins. The picked variant shows on the stage at its full canvas (arrow keys
// cycle, Discard drops the result); Accept carries the develop state over (composite-carry.js).
import { rest } from "../../../shared/api/runtime.js";
import { FwButton, FwNumber, FwSection, FwSelect } from "../../../shared/ui/primitives/slider.js";
import { useEffect, useRef, useState } from "../../../shared/util/react.js";
import { editB64, editErrText, editHex, editModelsFor, editSha256, editTakesAvoid } from "./use-image-generative.js";
import { bridgeOperationId } from "../../workbench/parts/bridge-operations.js";
import { compositeFramePng } from "../../develop/composite.js";
import { outpaintCarry, outpaintCarryPending } from "../../develop/composite-carry.js";
import { cropGeom, cropPx } from "../../develop/crop.js";
import { developMasks } from "../../develop/develop-doc.js";
import { GlyphSpinner } from "@hermes/plugin-sdk";
import { jsx, jsxs } from "react/jsx-runtime";
import { modChord } from "../../../shared/util/constants.js";

const POLL_MS = 1500
const POLL_ROUNDS = 400
const VARIANTS_MAX = 4
const THUMB_PX = 112
// Mirrors the edit contract (image_edit_contract.py OUTPAINT_*): the route refuses the rest anyway.
const MARGIN_FACTOR = 2
const CANVAS_MAX_SIDE = 16_384
const CANVAS_MAX_PIXELS = 67_108_864
const SIDES = ['left', 'top', 'right', 'bottom']
const SIDE_LABEL = { left: 'Left', top: 'Top', right: 'Right', bottom: 'Bottom' }
const STATE_TEXT = { submitting: 'Sending…', queued: 'Waiting for the image engine…', running: 'Rendering…', stopping: 'Stopping…', loading: 'Loading the result…' }
const TERMINAL = new Set(['published', 'failed', 'cancelled', 'quarantined'])
const ZERO = { left: 0, top: 0, right: 0, bottom: 0 }

export const outpaintCanvasWhy = (m, w, h) => {
  if (SIDES.some(k => !Number.isInteger(m[k]) || m[k] < 0)) return 'Margins are whole pixels, 0 or more'
  if (!SIDES.some(k => m[k] > 0)) return 'Add canvas on at least one side'
  if (m.left > MARGIN_FACTOR * w || m.right > MARGIN_FACTOR * w || m.top > MARGIN_FACTOR * h || m.bottom > MARGIN_FACTOR * h) return `A margin is at most ${MARGIN_FACTOR} × the picture side`
  const cw = w + m.left + m.right, ch = h + m.top + m.bottom
  if (cw > CANVAS_MAX_SIDE || ch > CANVAS_MAX_SIDE || cw * ch > CANVAS_MAX_PIXELS) return 'The canvas would be too large'
  return ''
}

const thumbOf = (b64, w, h) => new Promise(resolve => {
  const img = new Image()
  img.onload = () => {
    try {
      const k = THUMB_PX / Math.max(w, h), c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k))
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
      resolve(c.toDataURL('image/png'))
    } catch { resolve(null) }
  }
  img.onerror = () => resolve(null)
  img.src = `data:image/png;base64,${b64}`
})
const unb64 = s => { const bin = atob(s), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out }

export function useImageOutpaint({ doc, dev = null, crop = null, shown = null, original = null, mode, scope, pictureJob, publish }) {
  const [margins, setMargins] = useState(ZERO)
  const [prompt, setPrompt] = useState('')
  const [avoidByScope, setAvoidByScope] = useState({})
  const avoidByModel = avoidByScope[scope] || {}
  const [variants, setVariants] = useState(1)
  const [seed, setSeed] = useState(0)
  const [models, setModels] = useState([])
  const [modelPick, setModel] = useState('')
  const [job, setJob] = useState(null) // { state, text, edit? } | { state: 'failed', text }
  const [result, setResult] = useState(null) // { edit, margins, model, width, height, variants: [{ index, b64, url }], pick }
  const [keep, setKeep] = useState(null) // { state: 'saving' } | { state: 'failed', text } | null
  const seqRef = useRef(0)
  const liveRef = useRef(null) // { edit, jobs: [{ id, raw }], stopping }
  const docKey = doc ? doc.key : ''
  const on = mode === 'crop' && Boolean(doc)
  useEffect(() => { let live = true; if (on && !models.length) editModelsFor('outpaint').then(l => { if (live && l && l.length) setModels(l) }); return () => { live = false } }, [on, models.length])
  // Another picture: its result is not this one's.
  useEffect(() => { setResult(null); setKeep(null) }, [docKey])
  const defaultModel = models.length ? models[0].id : ''
  const model = models.some(m => m.id === modelPick) ? modelPick : defaultModel
  const busy = Boolean(job && job.state !== 'failed')
  const canStop = Boolean(job && (job.state === 'queued' || job.state === 'running'))
  // The frame Outpaint extends: the crop as the stage shows it, else the whole picture.
  const frame = doc ? cropPx(crop, doc.w, doc.h) || { x: 0, y: 0, w: doc.w, h: doc.h } : null
  const W = frame ? frame.w : 0, H = frame ? frame.h : 0
  const canvasWhy = doc ? outpaintCanvasWhy(margins, W, H) : 'No picture open'
  const why = !doc ? 'No picture open' : !pictureJob || !scope ? 'Outpaint needs a picture from this project' : canvasWhy || (busy ? 'An edit is running' : keep && keep.state === 'saving' ? 'Saving the version' : '')

  const run = async (req = {}) => {
    const m = { ...margins }
    for (const k of SIDES) if (req[k] !== undefined) m[k] = req[k]
    const text = typeof req.prompt === 'string' ? req.prompt.trim() : prompt.trim()
    const n = Number.isInteger(req.variants) ? Math.max(1, Math.min(VARIANTS_MAX, req.variants)) : variants
    const sd = Number.isInteger(req.seed) ? req.seed : seed
    const fam = typeof req.model === 'string' && req.model ? req.model : model
    const negative = editTakesAvoid(fam, 'outpaint') ? (avoidByModel[fam] || '').trim() : ''
    if (!doc || !scope || !pictureJob) return { ok: false, reason: why || 'Not ready' }
    if (busy) return { ok: false, reason: 'An edit is running' }
    const bad = outpaintCanvasWhy(m, W, H)
    if (bad) return { ok: false, reason: bad }
    // What the artist sees below develop, cut to the frame: the model extends that (A-02).
    const fromCrop = crop, fromDev = dev
    if (req.left !== undefined || req.top !== undefined || req.right !== undefined || req.bottom !== undefined) setMargins(m)
    const seq = ++seqRef.current, key = doc.key
    setResult(null); setKeep(null)
    setJob({ state: 'submitting', text: STATE_TEXT.submitting })
    try {
      // No crop and no visible layer: the request stays as it was (the backend reads the Original).
      const px = shown ? shown() : null
      const base = px && (crop || (original && px !== original())) ? await compositeFramePng(px, doc.w, doc.h, crop) : null
      const body = { schema: 'studio.image-edit-request/1', owner_scope: scope, operation_id: bridgeOperationId(req.bridgeActionId, () => 'imgop_' + editHex(16)) /* w47-q4 */, source: { image_producer_job_id: pictureJob },
        ...(typeof req.bridgeActionId === 'string' && req.bridgeActionId ? { bridge_action_id: req.bridgeActionId } : {}), // w45-s9: the agent's Outpaint names its action
        operation: 'outpaint', prompt: text || null, ...(negative ? { negative } : {}), variants: n, seed: sd, ...(fam ? { model: { family: fam } } : {}), options: { canvas: { ...m } }, ...(base ? { base: { png_b64: editB64(base.bytes), sha256: await editSha256(base.bytes) } } : {}) }
      let s = await rest('/image/edit', { method: 'POST', body, timeoutMs: 60_000 })
      if (seq !== seqRef.current) return { ok: false, reason: 'Replaced by a newer edit' }
      if (!s || !s.edit_id) throw new Error((s && s.error && s.error.message) || 'The edit was not accepted')
      const edit = s.edit_id
      for (let round = 0; round < POLL_ROUNDS && (s.state === 'queued' || s.state === 'running'); round++) {
        const was = liveRef.current && liveRef.current.edit === edit ? liveRef.current : null
        liveRef.current = { edit, jobs: (s.variants || []).map(v => ({ id: v.image_producer_job_id, raw: v.raw_state })), stopping: Boolean(was && was.stopping) }
        const shown = liveRef.current.stopping ? 'stopping' : s.state
        setJob({ state: shown, text: STATE_TEXT[shown], edit })
        await new Promise(r => setTimeout(r, POLL_MS))
        if (seq !== seqRef.current) return { ok: false, reason: 'Stopped' }
        s = await rest(`/image/edit/status?edit=${edit}&scope=${encodeURIComponent(scope)}`, { timeoutMs: 30_000 })
      }
      const stopped = Boolean(liveRef.current && liveRef.current.edit === edit && liveRef.current.stopping)
      liveRef.current = null
      if (stopped && s && Array.isArray(s.variants) && !s.variants.some(v => v.raw_state === 'published')) { setJob(null); return { ok: false, reason: 'Stopped' } }
      if (!s || (s.state !== 'done' && s.state !== 'partial')) {
        const v = s && Array.isArray(s.variants) ? s.variants.find(x => x.failure_text) : null
        throw new Error(v ? v.failure_text : s && s.state === 'failed' ? 'The image engine could not make this edit' : 'The edit did not finish in time')
      }
      setJob({ state: 'loading', text: STATE_TEXT.loading, edit })
      const got = []
      let width = 0, height = 0
      for (const v of s.variants.filter(x => x.raw_state === 'published')) {
        const r = await rest(`/image/edit/result?edit=${edit}&variant=${v.variant_index}&scope=${encodeURIComponent(scope)}&composite=1`, { timeoutMs: 90_000 })
        if (!r || !r.composite || !r.composite.png_b64 || !r.canvas) continue
        width = r.canvas.width; height = r.canvas.height
        got.push({ index: v.variant_index, b64: r.composite.png_b64, url: await thumbOf(r.composite.png_b64, width, height) })
      }
      if (seq !== seqRef.current) return { ok: false, reason: 'Stopped' }
      if (!doc || doc.key !== key) { setJob(null); return { ok: false, reason: 'The picture changed' } }
      if (!got.length) throw new Error('The result could not be loaded')
      setResult({ edit, margins: m, model: fam, width, height, variants: got, pick: got[0].index, crop: fromCrop, dev: fromDev })
      setJob(null)
      return { ok: true, edit, width, height, variants: got.map(g => g.index) }
    } catch (error) {
      liveRef.current = null
      if (seq !== seqRef.current) return { ok: false, reason: 'Stopped' }
      const text2 = editErrText(error, 'The edit failed')
      setJob({ state: 'failed', text: text2 })
      return { ok: false, reason: text2 }
    }
  }

  const stop = async () => {
    const live = liveRef.current
    if (!live || live.stopping || !scope) return { ok: false, reason: 'No edit is running' }
    live.stopping = true
    setJob(j => (j && j.edit === live.edit ? { ...j, state: 'stopping', text: STATE_TEXT.stopping } : j))
    let failed = ''
    for (const j of live.jobs) {
      if (TERMINAL.has(j.raw)) continue
      try {
        const r = await rest('/projects/image-producer/cancel', { method: 'POST', body: { schema: 'studio.image-producer-operation/1', kind: 'image_producer_cancel', owner_scope: scope, image_producer_job_id: j.id }, timeoutMs: 30_000 })
        if (!r || r.error) failed = (r && r.error && r.error.message) || 'Could not stop the edit'
      } catch (error) { failed = editErrText(error, 'Could not stop the edit') }
    }
    return failed ? { ok: false, reason: failed } : { ok: true }
  }

  // The agent starts Outpaint and reads its progress from the state (about a minute per variant).
  const start = (req = {}) => {
    const m = { ...margins }
    for (const k of SIDES) if (req[k] !== undefined) m[k] = req[k]
    const reason = !doc ? 'No picture open' : !pictureJob || !scope ? 'Outpaint needs a picture from this project' : busy ? 'An edit is running' : outpaintCanvasWhy(m, W, H)
    if (reason) return { ok: false, reason }
    run(req)
    return { ok: true, width: W + m.left + m.right, height: H + m.top + m.bottom }
  }

  const pick = index => { if (!result || !result.variants.some(v => v.index === index) || result.pick === index) return false; setResult({ ...result, pick: index }); return true }
  // Arrow keys on the stage: the next / previous variant (Invoke staging area, Photoshop's variations).
  const cycle = step => { if (!result || result.variants.length < 2) return false; const i = result.variants.findIndex(v => v.index === result.pick); return pick(result.variants[(i + step + result.variants.length) % result.variants.length].index) }
  // Discard: the result goes, the margins stay for another run (Invoke staging area Discard).
  const discard = () => { if (!result) return { ok: false, reason: 'No Outpaint result to discard' }; if (keep && keep.state === 'saving') return { ok: false, reason: 'Saving the version' }; setResult(null); setKeep(null); return { ok: true } }

  const accept = async (index, name) => {
    if (!result) return { ok: false, reason: 'No Outpaint result' }
    if (keep && keep.state === 'saving') return { ok: false, reason: 'Saving the version' }
    const v = result.variants.find(x => x.index === (Number.isInteger(index) ? index : result.pick))
    if (!v) return { ok: false, reason: `There is no variant ${index}` }
    setKeep({ state: 'saving' })
    // The develop state goes over to the new version (A-02): crop and layers are in its pixels.
    const carry = doc && result.dev ? outpaintCarry(result.dev, doc.w, doc.h, result.margins, result.crop) : null
    outpaintCarryPending(carry ? { from: doc.key, w: result.width, h: result.height, dev: carry.dev } : null)
    try {
      const r = await publish({ bytes: unb64(v.b64), width: result.width, height: result.height, kind: 'expand', name,
        recipe: { outpaint: { edit: result.edit, variant: v.index, margins: SIDES.map(k => result.margins[k]), ...(result.model ? { model: result.model } : {}) } } })
      if (!r || !r.ok) throw new Error((r && r.reason) || 'The version could not be saved')
      setKeep(null); setResult(null)
      return carry && carry.dropped ? { ...r, dropped_masks: carry.dropped } : r
    } catch (error) {
      outpaintCarryPending(null)
      const text = editErrText(error, 'The version could not be saved')
      setKeep({ state: 'failed', text })
      return { ok: false, reason: text }
    }
  }

  const agentState = () => (job || result || keep ? {
    margins: SIDES.map(k => margins[k]),
    job: job ? { state: job.state, text: job.text } : null,
    ...(result ? { result: { width: result.width, height: result.height, variants: result.variants.map(v => v.index), variant: result.pick, shown: true } } : {}),
    ...(keep && keep.state === 'failed' ? { accept_failed: keep.text } : {})
  } : null)

  // ---- panel ----
  const num = (k) => jsxs('div', { className: 'fw-prow', children: [jsx('span', { className: 'fw-lbl', children: SIDE_LABEL[k] }, 'l'), jsx('div', { className: 'fw-pctl', children: jsx(FwNumber, { label: SIDE_LABEL[k], testid: `fw-op-${k}`, value: margins[k], min: 0, max: MARGIN_FACTOR * (k === 'left' || k === 'right' ? W : H), integer: true, onCommit: v => setMargins(c => ({ ...c, [k]: Math.max(0, Math.round(v) || 0) })) }) }, 'c')] }, k)
  const statusEl = job ? jsxs('div', { className: 'fw-gen-job', 'data-testid': 'fw-op-job', 'data-state': job.state, role: job.state === 'failed' ? 'alert' : 'status', children: [
    job.state === 'failed' ? null : jsx(GlyphSpinner, {}, 's'),
    jsx('span', { children: job.text }, 't'),
    canStop ? jsx(FwButton, { variant: 'secondary', className: 'fw-gen-stop', 'data-testid': 'fw-op-stop', title: 'Stop Outpaint', onClick: () => { stop() }, children: 'Stop' }, 'stop') : null,
    job.state === 'failed' ? jsx(FwButton, { variant: 'ghost', 'data-testid': 'fw-op-job-close', title: 'Dismiss', onClick: () => setJob(null), children: 'OK' }, 'x') : null
  ] }, 'job') : null
  // Masks of a turned or mirrored crop cannot follow to the new picture: say so before Accept.
  const dropN = result && result.dev && cropGeom(result.crop) ? developMasks(result.dev).length : 0
  const resultEl = result ? jsxs('div', { className: 'fw-op-result', 'data-testid': 'fw-op-result', 'data-size': `${result.width}x${result.height}`, children: [
    dropN ? jsx('p', { className: 'fw-faint', 'data-testid': 'fw-op-dropped', children: `${dropN} mask${dropN === 1 ? '' : 's'} not carried over (turned crop)` }, 'drop') : null,
    jsx('div', { className: 'fw-gen-variants', role: 'group', 'aria-label': 'Variant', style: { '--fw-op-ar': String(Math.max(0.5, result.width / result.height)) }, children: result.variants.map(v => jsxs('button', { type: 'button', className: 'fw-gen-vthumb fw-op-vthumb', 'data-testid': 'fw-op-variant', 'aria-pressed': result.pick === v.index, 'data-thumb': v.url ? 'true' : 'false', title: `Variant ${v.index + 1}`, onClick: () => pick(v.index), children: [
      v.url ? jsx('img', { src: v.url, alt: '', draggable: false }, 'i') : null,
      jsx('span', { children: String(v.index + 1) }, 'n')
    ] }, v.index)) }, 'v'),
    jsxs('div', { className: 'fw-btnrow fw-btnrow2', children: [
      jsx(FwButton, { 'data-testid': 'fw-op-discard', disabled: Boolean(keep && keep.state === 'saving'), title: 'Discard the result', onClick: () => discard(), children: 'Discard' }, 'd'),
      jsx(FwButton, { variant: 'primary', className: 'fw-op-accept', 'data-testid': 'fw-op-accept', disabled: Boolean(keep && keep.state === 'saving'), title: 'Save the picked variant as a new version and open it (the Original stays)', onClick: () => void accept(), children: 'Accept as version' }, 'a')
    ] }, 'acts'),
    keep ? jsxs('div', { className: 'fw-gen-job', 'data-testid': 'fw-op-accept-job', 'data-state': keep.state, role: keep.state === 'failed' ? 'alert' : 'status', children: [
      keep.state === 'failed' ? null : jsx(GlyphSpinner, {}, 's'),
      jsx('span', { children: keep.state === 'failed' ? keep.text : 'Saving the version…' }, 't'),
      keep.state === 'failed' ? jsx(FwButton, { variant: 'ghost', title: 'Dismiss', onClick: () => setKeep(null), children: 'OK' }, 'x') : null
    ] }, 'k') : null
  ] }, 'res') : null
  const section = on ? [jsxs(FwSection, { id: 'outpaint', testid: 'fw-op', title: 'Outpaint', fixed: true, children: [
    models.length > 1 ? jsxs('div', { className: 'fw-prow', 'data-testid': 'fw-op-model', children: [jsx('span', { className: 'fw-lbl', children: 'Model' }, 'l'), jsx('div', { className: 'fw-pctl', title: 'The edit model', children: jsx(FwSelect, { label: 'Model', value: model, options: models.map(m => m.id), labels: Object.fromEntries(models.map(m => [m.id, m.label])), onChange: setModel }) }, 'c')] }, 'model') : null,
    ...SIDES.map(num),
    jsxs('div', { className: 'fw-prow', children: [jsx('span', { className: 'fw-lbl', children: 'Canvas' }, 'l'), jsx('span', { className: 'fw-num-t', 'data-testid': 'fw-op-size', children: `${W + margins.left + margins.right} × ${H + margins.top + margins.bottom} px` }, 'v')] }, 'size'),
    jsxs('label', { className: 'fw-gen-field', children: [jsx('span', { className: 'fw-lbl', children: 'Prompt' }, 'l'), jsx('textarea', { className: 'fw-gen-text', rows: 2, value: prompt, placeholder: 'optional', 'data-testid': 'fw-op-prompt', onChange: e => setPrompt(e.target.value), onKeyDown: e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !why) { e.preventDefault(); run() } e.stopPropagation() } }, 't')] }, 'p'),
    editTakesAvoid(model, 'outpaint') ? jsxs('label', { className: 'fw-gen-field', children: [jsx('span', { className: 'fw-lbl', children: 'Avoid' }, 'l'), jsx('textarea', { className: 'fw-gen-text', rows: 2, value: avoidByModel[model] || '', maxLength: 2000, 'data-testid': 'fw-op-avoid', onChange: e => { const value = e.target.value; setAvoidByScope(old => ({ ...old, [scope]: { ...old[scope], [model]: value } })) }, onKeyDown: e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !why) { e.preventDefault(); run() } e.stopPropagation() } }, 't')] }, 'avoid') : null,
    jsxs('div', { className: 'fw-prow', children: [jsx('span', { className: 'fw-lbl', children: 'Variants' }, 'l'), jsx('div', { className: 'fw-pctl', children: jsx(FwNumber, { label: 'Variants', testid: 'fw-op-variants', value: variants, min: 1, max: VARIANTS_MAX, integer: true, onCommit: v => setVariants(Math.max(1, Math.min(VARIANTS_MAX, Math.round(v)))) }) }, 'c')] }, 'n'),
    jsxs('div', { className: 'fw-prow', children: [jsx('span', { className: 'fw-lbl', children: 'Seed' }, 'l'), jsx('div', { className: 'fw-pctl', children: jsx(FwNumber, { label: 'Seed', testid: 'fw-op-seed', value: seed, min: 0, max: 2 ** 31 - 1, integer: true, onCommit: v => setSeed(Math.max(0, Math.round(v))) }) }, 'c')] }, 'sd'),
    jsxs('div', { className: 'fw-btnrow fw-btnrow2', children: [
      jsx(FwButton, { 'data-testid': 'fw-op-reset', disabled: !SIDES.some(k => margins[k]), title: 'No added canvas', onClick: () => setMargins(ZERO), children: 'Reset' }, 'r'),
      jsx(FwButton, { variant: 'primary', 'data-testid': 'fw-op-run', disabled: Boolean(why), title: why || `Outpaint (${modChord('Enter')} in the prompt)`, onClick: () => run(), children: 'Outpaint' }, 'run')
    ] }, 'b'),
    statusEl,
    resultEl
  ] }, 'outpaint')] : null
  // The picked variant on the stage at its full canvas (Photoshop Generative Expand, Invoke staging
  // area): it covers the edit stage until Accept or Discard; ← / → cycle the variants.
  const stageRef = useRef(null)
  const shownV = result ? result.variants.find(v => v.index === result.pick) || result.variants[0] : null
  useEffect(() => { if (on && result && stageRef.current) stageRef.current.focus({ preventScroll: true }) }, [on, result ? result.edit : ''])
  const stage = on && result && shownV ? jsxs('div', { ref: stageRef, className: 'fw-op-stage', 'data-testid': 'fw-op-stage', 'data-variant': String(shownV.index), 'data-size': `${result.width}x${result.height}`, tabIndex: 0, role: 'group', 'aria-label': `Outpaint variant ${shownV.index + 1} of ${result.variants.length}`,
    onKeyDown: event => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
      if (step) { event.preventDefault(); event.stopPropagation(); cycle(step) } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); discard() }
    },
    children: [
      jsx('img', { className: 'fw-op-stage-pic', style: { '--fw-op-ar': String(result.width / result.height) }, src: `data:image/png;base64,${shownV.b64}`, alt: `Outpaint variant ${shownV.index + 1}`, draggable: false, 'data-testid': 'fw-op-stage-img' }, 'i'),
      jsxs('div', { className: 'fw-op-stage-bar', children: [
        jsx(FwButton, { variant: 'ghost', icon: 'chev-l', 'data-testid': 'fw-op-prev', 'aria-label': 'Previous variant', title: 'Previous variant (←)', disabled: result.variants.length < 2, onClick: () => cycle(-1) }, 'p'),
        jsx('span', { className: 'fw-num-t', 'data-testid': 'fw-op-count', children: `${result.variants.findIndex(v => v.index === shownV.index) + 1} / ${result.variants.length}` }, 'n'),
        jsx(FwButton, { variant: 'ghost', icon: 'chev-r', 'data-testid': 'fw-op-next', 'aria-label': 'Next variant', title: 'Next variant (→)', disabled: result.variants.length < 2, onClick: () => cycle(1) }, 'x'),
        jsx('span', { className: 'fw-num-t fw-faint', children: `${result.width} × ${result.height} px` }, 's'),
        jsx(FwButton, { 'data-testid': 'fw-op-stage-discard', title: 'Discard (Esc)', disabled: Boolean(keep && keep.state === 'saving'), onClick: () => discard(), children: 'Discard' }, 'd'),
        jsx(FwButton, { variant: 'primary', 'data-testid': 'fw-op-stage-accept', title: 'Save the picked variant as a new version and open it', disabled: Boolean(keep && keep.state === 'saving'), onClick: () => void accept(), children: 'Accept as version' }, 'a')
      ] }, 'bar')
    ] }, 'op-stage') : null
  return { section, stage, start, stop, pick, cycle, discard, accept, agentState, busy }
}
