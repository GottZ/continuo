// Edit > Generative (P1): Fill / Replace / Remove inside the selection through /image/edit
// (the backend crops the selection with context, the image engine edits the crop, the patch comes
// back as an RGBA PNG at picture size whose alpha is the soft selection). Each result is a layer
// of the picture document (develop/layers.js), under develop, with its variants; the Original is
// never changed. One History row adds a layer, one picks a variant, one hides or deletes it.
import { rest } from "../../../shared/api/runtime.js";
import { bridgeOperationId } from "../../workbench/parts/bridge-operations.js";
import { FwButton, FwNumber, FwSection, FwSeg, FwSelect, FwSlider } from "../../../shared/ui/primitives/slider.js";
import { useCallback, useEffect, useRef, useState } from "../../../shared/util/react.js";
import { LAYER_BOX, LAYER_MAX, LAYER_OP_LABEL, LAYER_OPS, LAYER_WHOLE_OPS, LAYER_VARIANTS_MAX, layerKey, layerName, layerNextId, layerRegenSky, layersComposite, layersCutout, layersSourceKey } from "../../develop/layers.js";
import { LAYER_CUTOUT, cutoutMask } from "../../develop/layer-cutout.js";
import { useImageCutout } from "./use-image-cutout.js";
import { layerSrc, layerStale, lowerOf } from "../../develop/layer-src.js";
import { segLoad, segPut, segReady, segSample } from "../../develop/mask-segs.js";
import { developLayers, developSetLayers } from "../../develop/develop-doc.js";
import { selArea, selMaskPng, sha256Bytes } from "../../selection/sel-history-max.js";
import { developMasks } from "../../develop/develop-doc.js";
import { logLuminance } from "../../develop/develop-math.js";
import { maskPlane } from "../../develop/masks.js";
import { useLivePreview } from "../../live-preview/live-poll-ms.js";
import { useImageRelight } from "./use-image-relight.js";
import { storageGet, storageSet } from "../../../shared/api/storage.js";
import { IMAGE_EDIT_DRAFT_KEY, editDraftRead } from "../../edits/prompt-draft-keys.js";
import { compositeBuilder, rgbaPng } from "../../develop/composite.js";
import { GlyphSpinner } from "@hermes/plugin-sdk";
import { jsx, jsxs } from "react/jsx-runtime";
import { modChord } from "../../../shared/util/constants.js";

// Operation row: one row while the five names fit at the selected weight, otherwise an aligned 3 + 2 grid
// (area operations above, whole-picture operations below). Measured like the Color Mixer names, not a breakpoint.
let opMeasure = null
function opNamesOverflow(wrap) {
  const seg = wrap.querySelector('[data-testid="fw-gen-op"]'), bs = seg ? [...seg.querySelectorAll('button')] : []
  if (!bs.length) return false
  const px = v => parseFloat(v) || 0, cs = getComputedStyle(bs[0]), ss = getComputedStyle(seg)
  const pad = 12 + px(cs.borderLeftWidth) + px(cs.borderRightWidth)
  if (!opMeasure) opMeasure = document.createElement('canvas').getContext('2d')
  opMeasure.font = `600 ${cs.fontSize} ${cs.fontFamily}`
  const need = bs.reduce((n, b) => n + Math.ceil(opMeasure.measureText(b.textContent).width) + pad, 0) + (bs.length - 1) * px(ss.columnGap) + px(ss.paddingLeft) + px(ss.paddingRight) + px(ss.borderLeftWidth) + px(ss.borderRightWidth)
  seg.dataset.need = String(Math.ceil(need))
  return wrap.clientWidth < need
}
function useOpRows() {
  const [two, setTwo] = useState(false)
  const obsRef = useRef(null)
  const ref = useCallback(el => {
    if (obsRef.current) { obsRef.current.disconnect(); obsRef.current = null }
    if (!el) return
    const read = () => { const s = opNamesOverflow(el); setTwo(v => (v === s ? v : s)) }
    read()
    if (typeof ResizeObserver !== 'undefined') { const ro = new ResizeObserver(read); ro.observe(el); obsRef.current = ro }
  }, [])
  return { two, ref }
}


const POLL_MS = 1500
const POLL_ROUNDS = 400 // ~10 min: the instruction writer alone takes about a minute
// Patch pixels by edit id + variant, shared by every picture document (they are immutable).
const PATCHES = new Map()
const PATCHES_MAX = 24
// Variant thumbnails (Photoshop's Properties variants): the patch over the Original, cut to the
// patch's box, by edit id + variant. A variant with no result (stopped) is remembered as none.
const THUMBS = new Map()
const THUMB_PX = 48
const NO_RESULT = new Set()
const thumbOf = (key, original, w, h) => {
  const hit = THUMBS.get(key)
  if (hit) return hit
  const p = PATCHES.get(key)
  if (!p || !original || p.length !== w * h * 4 || original.length !== w * h * 4) return null
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (p[(y * w + x) * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  if (x1 < 0) return null
  const side = Math.min(Math.max(w, h), Math.round(Math.max(x1 - x0 + 1, y1 - y0 + 1) * 1.3)), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
  const bx = Math.max(0, Math.min(w - side, Math.round(cx - side / 2))), by = Math.max(0, Math.min(h - side, Math.round(cy - side / 2)))
  const bw = Math.min(side, w), bh = Math.min(side, h)
  const box = new Uint8ClampedArray(bw * bh * 4)
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const s = ((by + y) * w + bx + x) * 4, d = (y * bw + x) * 4, a = p[s + 3] / 255
    for (let c = 0; c < 3; c++) box[d + c] = Math.round(p[s + c] * a + original[s + c] * (1 - a))
    box[d + 3] = 255
  }
  const src = document.createElement('canvas'); src.width = bw; src.height = bh; src.getContext('2d').putImageData(new ImageData(box, bw, bh), 0, 0)
  const k = THUMB_PX / Math.max(bw, bh), out = document.createElement('canvas'); out.width = Math.max(1, Math.round(bw * k)); out.height = Math.max(1, Math.round(bh * k))
  const g = out.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, out.width, out.height)
  const url = out.toDataURL('image/png')
  THUMBS.set(key, url); while (THUMBS.size > PATCHES_MAX * 2) THUMBS.delete(THUMBS.keys().next().value)
  return url
}
// p13b-img: the backend answers 404 edit_unknown (routes/image/edit_1.py image_edit_result) for an edit it does not hold
// (a layer made on another install): permanent, so the layer has no result, as a stopped variant (NO_RESULT). Keyed on
// the code: through the desktop's IPC the error reads "Error invoking remote method 'hermes:api': Error: 404: {...}"
// without statusCode (bench, p13b-img).
const RESULT_ASKS = 6 // IMG-221: asks while the backend still builds a result (each waits up to 40 s there)
const building = error => /result_building/.test(String((error && error.message) || error || ''))
const gone = error => /"code"\s*:\s*"edit_unknown"/.test(String((error && error.message) || error || ''))
// The layers below that draw or will draw: a layer without a result draws nothing (layers.js drawsNow) and is no input.
const lowerDrawn = (layers, id = 0) => lowerOf(layers, id).filter(l => !NO_RESULT.has(layerKey(l)))
const hex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => x.toString(16).padStart(2, '0')).join('')
const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s) }
// The plugin page may be an insecure context (no crypto.subtle): the Suite's own sha256 then.
const sha256 = async bytes => {
  if (typeof crypto !== 'undefined' && crypto.subtle && crypto.subtle.digest) { try { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), x => x.toString(16).padStart(2, '0')).join('') } catch { /* below */ } }
  return sha256Bytes(bytes)
}
// A refusal's own sentence, whole: a missing node's reason names its package and runs past 300 characters. The host
// throws "<status>: <body>" (the desktop may put its own words before it); Continuo's body is {"error": {"code",
// "message"}}. A refusal says by its code that the engine is off, never by words inside its message (a package name may
// hold them). Only a body that is no such answer (a proxy's page) is cut.
const refusalOf = text => {
  const at = text.indexOf('{')
  if (at < 0) return null
  try {
    const body = JSON.parse(text.slice(at))
    const said = body && typeof body.error === 'object' && body.error ? body.error : body
    return said && typeof said === 'object' ? { code: typeof said.code === 'string' ? said.code : '', message: typeof said.message === 'string' ? said.message : '' } : null
  } catch {
    return null
  }
}
const errText = (error, fallback) => {
  const raw = String((error && error.message) || error || '')
  const said = refusalOf(raw)
  if (said && /unreachable/i.test(said.code)) return 'Image engine off'
  if (said && said.message) return said.message
  if (/unreachable|ECONN|Failed to fetch/i.test(raw)) return 'Image engine off'
  const body = /(?:^|\s)\d{3}:\s*([\s\S]*)$/.exec(raw)
  return (body ? body[1].slice(0, 200) : raw) || fallback
}
const decodeRgba = (pngB64, w, h) => new Promise((resolve, reject) => {
  const img = new Image()
  img.onload = () => {
    try { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h); resolve(new Uint8ClampedArray(g.getImageData(0, 0, w, h).data)) } catch (error) { reject(error) }
  }
  img.onerror = () => reject(new Error('The result could not be read'))
  img.src = `data:image/png;base64,${pngB64}`
})
// One running variant's live step picture (the crop the engine paints) with its step, from
// /image/preview/live - the same feed as Create's canvas preview.
function FwGenLive({ scope, jobId, index }) {
  const { live } = useLivePreview({ ownerScope: scope, jobId, active: true })
  const step = live && Number.isInteger(live.step) && Number.isInteger(live.total) && live.total ? `${live.step}/${live.total}` : ''
  return jsxs('figure', { className: 'fw-gen-live', 'data-testid': 'fw-gen-live', 'data-job': jobId, 'data-step': step, children: [
    live && live.image_b64 ? jsx('img', { src: `data:${live.mime || 'image/jpeg'};base64,${live.image_b64}`, alt: `Variant ${index + 1}, step ${step}`, draggable: false }, 'i') : jsx('span', { className: 'fw-gen-live-empty' }, 'e'),
    jsx('figcaption', { children: step ? `${index + 1} · ${step}` : String(index + 1) }, 'c')
  ] })
}
const STATE_TEXT = { queued: 'Waiting for the image engine…', running: 'Rendering…', submitting: 'Sending…', stopping: 'Stopping…' }
const TERMINAL = new Set(['published', 'failed', 'cancelled', 'quarantined'])

// The area of an edit: the selection, or a mask of Edit > Masks (its weight before Amount, Refine
// included) - Photoshop's Select Subject > Inverse > Generative Fill in one step (Replace background).
const AREA_SEL = 'selection'
const AREA_ALL = 'all' // Restyle and Relight: the whole picture
const areaOf = (doc, masks, area, getPixels) => {
  if (!doc) return null
  if (area === AREA_ALL) return { mask: new Uint8Array(doc.w * doc.h).fill(255), name: 'Whole picture' }
  if (area === AREA_SEL || area === undefined || area === null) return doc.mask ? { mask: doc.mask, name: '' } : null
  const m = masks.find(x => x.id === area)
  if (!m || !m.components.length) return null
  const px = getPixels ? getPixels() : null
  const a = maskPlane(m, doc.w, doc.h, px ? () => logLuminance(px, doc.w, doc.h) : null)
  const out = new Uint8Array(a.length)
  for (let i = 0; i < a.length; i++) out[i] = Math.round(Math.min(Math.max(a[i], 0), 1) * 255)
  return { mask: out, name: m.name }
}

// The edit models: families of /image/edit/capabilities with at least one wired operation, in the
// backend's order (the first is the default). Read once per session; a failed read retries when
// the Generative panel opens again. Until then the request names no model (the backend default).
const EDIT_MODELS = { list: null, all: null, pending: null }
const editFamilies = () => {
  if (EDIT_MODELS.all) return Promise.resolve(EDIT_MODELS.all)
  if (EDIT_MODELS.pending) return EDIT_MODELS.pending
  EDIT_MODELS.pending = rest('/image/edit/capabilities', { timeoutMs: 20_000 }).then(c => {
    const seen = new Set()
    EDIT_MODELS.all = (c && Array.isArray(c.families) ? c.families : []).filter(f => f && typeof f.family === 'string' && f.operations && !seen.has(f.family) && seen.add(f.family))
    EDIT_MODELS.list = null
    return EDIT_MODELS.all
  }).catch(() => null).finally(() => { EDIT_MODELS.pending = null })
  return EDIT_MODELS.pending
}
// Strength (charter image, owner decision 1): one slider decides keep or replace. 100 % = new content
// (Fill/Remove pre-filled neutral), below = the model changes what is there. Default per operation;
// Relight keeps its own path. The capability file decides per family and operation.
export const STRENGTH_DEFAULT = { fill: 100, remove: 100, replace: 100, restyle: 70 }
export const SKY_MATCH_DEFAULT = 60
// The Sky settings' ranges (backend image_edit_contract.SKY_RANGES): the page refuses the same values the backend does.
const SKY_RANGES = { shift_edge: [-20, 20], fade_edge: [0, 20], brightness: [-100, 100], temperature: [-100, 100], lighting: [0, 100], color: [0, 100], haze: [0, 100], reflect: [0, 100] }
export const skySettingsWhy = sky => { for (const [k, v] of Object.entries(sky)) { if (k === 'lighting_mode') { if (v !== 'multiply' && v !== 'screen') return 'Sky lighting_mode must be multiply or screen'; continue } const r = SKY_RANGES[k]; if (!r) return `Sky setting ${k} is unknown`; if (!Number.isInteger(v) || v < r[0] || v > r[1]) return `Sky ${k} must be a whole number from ${r[0]} to ${r[1]}` } return '' }
/** The Sky settings the hand's Match light % sends (backend defaults: lighting 50, color 50, reflect 70 at 60 %). */
export const skyMatch = pct => { const k = Math.max(0, Math.min(100, Math.round(pct))) / SKY_MATCH_DEFAULT; return { lighting: Math.min(100, Math.round(50 * k)), color: Math.min(100, Math.round(50 * k)), reflect: Math.min(100, Math.round(70 * k)) } }
const editOperation = (fam, op) => (EDIT_MODELS.all || []).find(f => f.family === fam)?.operations?.[op]
export const editTakesAvoid = (fam, op) => {
  const cap = editOperation(fam, op)
  return cap?.available === true && cap.negative_allowed === true
}
export const strengthFor = (fam, o) => {
  const f = (EDIT_MODELS.all || []).find(x => x.family === fam), c = f?.operations?.[o]
  const label = f && typeof f.label === 'string' && f.label ? f.label : fam || 'This model'
  const takes = Boolean(c && c.available && c.strength === true)
  return { takes, why: takes ? '' : `${label} always replaces the area` }
}
const familiesFor = (all, ops) => all.filter(f => ops.some(o => f.operations[o] && f.operations[o].available)).map(f => ({ id: f.family, label: typeof f.label === 'string' && f.label ? f.label : f.family }))
// w24-edit (IMG-009; Photoshop gives each generative operation its own model picker and leaves out a model that cannot
// do it, PS-GE; Invoke refuses before enqueue with the reason, INV-614): why one family does not run one operation
// ('' = it does). The reason is the capability file's, which the Edit matrix renders decide.
// w24-edit2 (maintainer rule, decision 4): a cell the matrix measured bad stays in the list, runs when
// chosen and carries its measured reason (capability ``warning``): a quiet mark on the model and the reason in the tooltip.
export const editModelWarn = (fam, o) => {
  const f = (EDIT_MODELS.all || []).find(x => x.family === fam)
  const c = f && f.operations ? f.operations[o] : null
  const label = f && typeof f.label === 'string' && f.label ? f.label : fam
  if (c && c.available && typeof c.warning === 'string' && c.warning) return `${label}: ${c.warning}`
  // w39-p2-open: offered without a render record; the fact is the tooltip, never a refusal.
  return c && c.available && typeof c.unrendered === 'string' && c.unrendered ? `${label}: ${c.unrendered}` : ''
}
export const EDIT_WARN_MARK = ' †'
export const editModelWhy = (fam, o) => {
  const f = (EDIT_MODELS.all || []).find(x => x.family === fam)
  if (!f) return ''
  const c = f.operations ? f.operations[o] : null
  const label = typeof f.label === 'string' && f.label ? f.label : fam
  return c && c.available ? '' : `${label}: ${(c && c.reason) || 'cannot do this operation'}`
}
// The models that run one operation (Outpaint has its own panel), in the backend's order.
export const editModelsFor = op => editFamilies().then(all => (all ? familiesFor(all, [op]) : null))
const editModels = () => (EDIT_MODELS.list ? Promise.resolve(EDIT_MODELS.list) : editFamilies().then(all => { if (!all) return null; EDIT_MODELS.list = familiesFor(all, LAYER_OPS); return EDIT_MODELS.list }))

export function useImageGenerative({ doc, dev, commit, gestureRef, endBefore, mode, scope, pictureJob, getPixels = null, selAny = true }) {
  const layers = developLayers(dev)
  const devRef = useRef(dev)
  devRef.current = dev
  // p13-img (GEM-043): operation, prompt, target, model and Strength are a draft per owner scope in plugin storage
  // (reference: Video's catalog drafts): they survive a page switch, a plugin reload and an app restart.
  const draftAt = editDraftRead(storageGet(IMAGE_EDIT_DRAFT_KEY, null), scope)
  const [op, setOp] = useState(() => (draftAt && LAYER_OPS.includes(draftAt.op) ? draftAt.op : 'fill'))
  const [prompt, setPrompt] = useState(() => (draftAt ? draftAt.prompt : ''))
  const [target, setTarget] = useState(() => (draftAt ? draftAt.target : ''))
  const [avoidByModel, setAvoidByModel] = useState(() => draftAt?.avoidByModel || {})
  const [lightMore, setLightMore] = useState('')
  const [variants, setVariants] = useState(1)
  const [models, setModels] = useState(EDIT_MODELS.list || [])
  const [modelPick, setModel] = useState(() => (draftAt ? draftAt.model : ''))
  const genOn = mode === 'generate'
  // What the live light lights and Relight sends as base: the Original with every visible layer (A-03).
  const shownRef = useRef(null)
  if (!shownRef.current) shownRef.current = compositeBuilder()
  const shownBelow = () => (doc && getPixels ? shownRef.current(getPixels(), doc.w, doc.h, developLayers(devRef.current), PATCHES) : null)
  const light = useImageRelight({ on: genOn && Boolean(doc) && op === 'relight', doc, scope, pictureJob, getPixels: shownBelow })
  useEffect(() => { let live = true; if (genOn && !models.length) editModels().then(l => { if (live && l && l.length) setModels(l) }); return () => { live = false } }, [models.length, genOn])
  // w24-edit: the operation's own model list (PS-GE); the artist's pick stays and comes back with an operation it runs
  const opModels = EDIT_MODELS.all && models.length ? familiesFor(EDIT_MODELS.all, [op]) : models
  const offModels = EDIT_MODELS.all ? models.filter(m => !opModels.some(x => x.id === m.id)).map(m => editModelWhy(m.id, op)).filter(Boolean) : []
  const warned = opModels.map(m => editModelWarn(m.id, op)).filter(Boolean)
  // the default is the best measured model: the first one of the operation without a measured warning
  const defaultModel = opModels.length ? (opModels.find(m => !editModelWarn(m.id, op)) || opModels[0]).id : ''
  const model = opModels.some(m => m.id === modelPick) ? modelPick : defaultModel
  const modelLabel = id => { const m = models.find(x => x.id === id); return m ? m.label : id }
  const [seed, setSeed] = useState(0)
  // IMG-073 (artist's rule A-3192): the prompt enhancer is a manual checkbox, unticked until the artist ticks it.
  const [enhance, setEnhance] = useState(false)
  // Strength in percent per operation once the artist moved it (otherwise the operation's default).
  const [strengthBy, setStrengthBy] = useState(() => (draftAt ? draftAt.strengthBy : {}))
  // w25-sky (GEM-077, Photoshop Sky Replacement Lighting + Color Adjustment, Luminar Relight + Reflection Amount): how
  // strongly the foreground and the water take the new sky's light; one number for the hand, 0 = off
  const [matchLight, setMatchLight] = useState(SKY_MATCH_DEFAULT)
  const draftScopeRef = useRef(scope)
  useEffect(() => {
    if (draftScopeRef.current !== scope) { // another project: its own draft comes back
      draftScopeRef.current = scope
      const d = editDraftRead(storageGet(IMAGE_EDIT_DRAFT_KEY, null), scope)
      setOp(d && LAYER_OPS.includes(d.op) ? d.op : 'fill'); setPrompt(d ? d.prompt : ''); setTarget(d ? d.target : ''); setModel(d ? d.model : ''); setStrengthBy(d ? d.strengthBy : {}); setAvoidByModel(d?.avoidByModel || {})
      return
    }
    if (!scope) return
    const stored = storageGet(IMAGE_EDIT_DRAFT_KEY, null)
    const all = { ...(stored && typeof stored === 'object' ? stored : {}) }
    const avoids = Object.keys(avoidByModel).length
    if (op === 'fill' && !prompt && !target && !modelPick && !Object.keys(strengthBy).length && !avoids) { // the defaults: no draft
      if (!(scope in all)) return
      delete all[scope]
    } else all[scope] = { op, prompt: prompt.slice(0, 8000), target: target.slice(0, 400), model: modelPick, strengthBy, ...(avoids ? { avoidByModel } : {}) }
    storageSet(IMAGE_EDIT_DRAFT_KEY, all)
  }, [scope, op, prompt, target, modelPick, strengthBy, avoidByModel])
  const strengthPct = o => (Number.isInteger(strengthBy[o]) ? strengthBy[o] : STRENGTH_DEFAULT[o])
  const [job, setJob] = useState(null) // { state, text, edit?, at } | { state: 'failed', text }
  const [got, setGot] = useState(0)
  const seqRef = useRef(0)
  // The running edit: its id and the ledger job of each variant (Stop cancels those still rendering).
  const liveRef = useRef(null) // { edit, jobs: [{ id, raw }], stopping }
  const masks = developMasks(dev)
  const [areaPick, setAreaPick] = useState(AREA_SEL)
  // Restyle offers the whole picture and starts there when nothing is selected; the others need a region.
  // selAny: the workspace's own selection area (Deselect empties the mask in place).
  const whole = o => LAYER_WHOLE_OPS.includes(o)
  // A Sky mask (Masks > Automatic > Sky): Restyle in it runs as a Sky Replacement
  const skyArea = a => { const m = masks.find(x => x.id === a); return Boolean(m && m.components.length && m.components.every(k => k.kind === 'sky')) }
  const fallback = whole(op) && doc && !selAny ? AREA_ALL : AREA_SEL
  const areaId = areaPick === AREA_ALL ? (whole(op) ? AREA_ALL : AREA_SEL)
    : masks.some(m => m.id === areaPick) ? areaPick : fallback
  // Measured once per mask shape (the mask plane at picture size is not free).
  const areaRef = useRef({ key: '', n: 0 })
  const areaKey = doc ? JSON.stringify([areaId, areaId === AREA_SEL ? doc.ver : masks.find(m => m.id === areaId)]) + doc.key : ''
  if (areaRef.current.key !== areaKey) { const got = areaOf(doc, masks, areaId, getPixels); areaRef.current = { key: areaKey, n: got ? selArea(got.mask) : 0 } }
  const area = areaRef.current.n
  const busy = Boolean(job && job.state !== 'failed')
  const canStop = Boolean(job && !job.cutout && (job.state === 'queued' || job.state === 'running'))
  const needPrompt = op !== 'remove' && op !== 'relight' // Relight: the light picks are the prompt
  const canRun = Boolean(doc && scope && pictureJob && area && !busy && layers.length < LAYER_MAX && (!needPrompt || prompt.trim()) && !(op === 'relight' && light.waitWhy))
  const emptyWhy = areaId === AREA_SEL ? 'No area selected' : 'The mask covers nothing'
  const promptWhy = o => (o === 'restyle' ? 'No style described' : o === 'relight' ? 'No light described' : 'No description')
  const why = !doc ? 'No picture open' : !pictureJob || !scope ? 'Generative edits need a picture from this project' : !area ? emptyWhy : layers.length >= LAYER_MAX ? `At most ${LAYER_MAX} layers` : needPrompt && !prompt.trim() ? promptWhy(op) : busy ? 'An edit is running' : op === 'relight' && light.waitWhy ? light.waitWhy : ''

  // ---- patches: fetched once per edit + variant, then kept ----
  const shownKeys = layers.filter(l => l.on && l.op !== LAYER_CUTOUT).map(layerKey)
  const thumbKeys = layers.filter(l => l.op !== LAYER_CUTOUT).flatMap(l => Array.from({ length: l.variants }, (_, v) => layerKey({ ...l, variant: v })))
  const want = doc ? [...new Set([...shownKeys, ...thumbKeys])].filter(k => !PATCHES.has(k) && !NO_RESULT.has(k)).map(k => { const [edit, v] = k.split('|'); return { edit, variant: Number(v), shown: shownKeys.includes(k) } }) : []
  const fetchingRef = useRef(new Set())
  const [fetchTry, setFetchTry] = useState(0)
  const jobRef = useRef(job)
  jobRef.current = job
  // IMG-221: Retry on a result that could not be loaded asks the backend again (the stored or still-building result).
  // The result Retry asked for is in (by this fetch or one already under way): the row goes.
  useEffect(() => { if (job && job.refetch && PATCHES.has(job.refetch)) setJob(null) }, [job, got])
  // Lane w30-fix3 item 3: a result whose fetch failed waits for Retry (no fetch of its own on a later render, whose answer
  // would take the Retry button away under the pointer); Retry keeps the same button, disabled while the fetch settles.
  const failedRef = useRef(new Set())
  const refetchResult = () => { const key = job && job.refetch; if (!key || job.state === 'loading') return; failedRef.current.delete(key); setJob({ state: 'loading', text: 'Loading the result', refetch: key }); setFetchTry(n => n + 1) }
  const wantKey = want.map(layerKey).join(',')
  useEffect(() => {
    if (!doc || !scope) return
    for (const l of want) {
      const key = layerKey(l)
      if (fetchingRef.current.has(key) || failedRef.current.has(key)) continue
      fetchingRef.current.add(key)
      const w = doc.w, h = doc.h
      // Lane w29-fix2 (P1 IMG-221): a heavy result (a 2912 px Sky restyle) is built once on the backend; while it builds
      // the route answers result_building and the panel asks again (each ask waits up to 40 s there, never past the
      // desktop's 60 s). A fetch that fails keeps the layer and offers Retry (fetch again), never a dead "failed".
      const ask = (left) => rest(`/image/edit/result?edit=${l.edit}&variant=${l.variant}&scope=${encodeURIComponent(scope)}`, { timeoutMs: 60_000 })
        .then(r => (r && r.error && r.error.code === 'result_building' && left > 0 ? ask(left - 1) : r),
          error => (building(error) && left > 0 ? ask(left - 1) : Promise.reject(error)))
      ask(RESULT_ASKS)
        .then(r => { if (!r || !r.patch || !r.patch.png_b64) throw new Error(r && r.error && r.error.message ? r.error.message : 'The result has no picture'); return decodeRgba(r.patch.png_b64, w, h) })
        .then(px => { PATCHES.set(key, px); while (PATCHES.size > PATCHES_MAX) PATCHES.delete(PATCHES.keys().next().value); if (jobRef.current && jobRef.current.refetch === key) setJob(null); setGot(n => n + 1) })
        .catch(error => { if (gone(error)) { NO_RESULT.add(key); setGot(n => n + 1) } else if (l.shown) { failedRef.current.add(key); setJob({ state: 'failed', text: errText(error, 'The result could not be loaded'), refetch: key }) } else { NO_RESULT.add(key); setGot(n => n + 1) } })
        .finally(() => fetchingRef.current.delete(key))
    }
  }, [wantKey, scope, fetchTry])

  // The picture develop draws from: the Original with the visible layers over it (memoised).
  const srcRef = useRef({ orig: null, key: '', out: null })
  const source = original => {
    if (!original || !doc) return original
    // The live light lights what is shown (the layers too); cutout layers then cut its alpha.
    const lit = light.active ? light.lit(shownRef.current(original, doc.w, doc.h, layers, PATCHES)) : null
    if (lit) { const cuts = layers.filter(l => l.op === LAYER_CUTOUT), s = srcRef.current, key = 'lit|' + layersSourceKey(cuts, PATCHES, doc.w, doc.h); if (!cuts.length) return lit; if (s.orig !== lit || s.key !== key) { s.orig = lit; s.key = key; s.out = layersComposite(lit, doc.w, doc.h, cuts, PATCHES) } return s.out }
    const key = layersSourceKey(layers, PATCHES, doc.w, doc.h), s = srcRef.current
    if (!key) return original
    if (s.orig !== original || s.key !== key) { s.orig = original; s.key = key; s.out = layersComposite(original, doc.w, doc.h, layers, PATCHES) }
    return s.out
  }
  const drawn = Boolean(doc) && (Boolean(layersSourceKey(layers, PATCHES, doc.w, doc.h)) || light.active)
  const cutout = Boolean(doc) && layersCutout(layers, doc.w, doc.h)

  // ---- History rows ----
  const write = (next, label, merge = false) => { if (!doc) return false; gestureRef.current.id = ''; endBefore(); return commit(developSetLayers(devRef.current, next), label, merge) }
  // Remove background: a layer that is only a layer mask (use-image-cutout.js).
  const cut = useImageCutout({ doc, layers, latest: () => developLayers(devRef.current), write, scope, pictureJob, job, setJob })
  const setOn = (id, on) => { const l = layers.find(x => x.id === id); if (!l || l.on === on) return false; write(layers.map(x => (x.id === id ? { ...x, on } : x)), `${on ? 'Show' : 'Hide'} ${layerName(l)}`); return true }
  const pick = (id, variant) => { const l = layers.find(x => x.id === id); if (!l || l.op === LAYER_CUTOUT || l.variant === variant || variant < 0 || variant >= l.variants) return false; write(layers.map(x => (x.id === id ? { ...x, variant } : x)), `${layerName(l)} variant ${variant + 1}`); return true }
  const drop = id => { const l = layers.find(x => x.id === id); if (!l) return false; write(layers.filter(x => x.id !== id), `Delete ${layerName(l)}`); return true }

  // ---- one edit: submit, poll, add the layer ----
  // w45-s9: an edit the agent started (bridge action) names that action on its submit; a click sends none.
  const bridged = req => (typeof req.bridgeActionId === 'string' && req.bridgeActionId ? { bridge_action_id: req.bridgeActionId } : {})
  const run = async (req = {}) => {
    if (Array.isArray(req.boxes)) return runBox(req)
    const o = LAYER_OPS.includes(req.operation) ? req.operation : op
    // Remove from the panel has no prompt field: the text typed for another operation never goes along.
    const text = typeof req.prompt === 'string' ? req.prompt.trim() : o === 'relight' ? light.prompt(lightMore) : o === 'remove' ? '' : prompt.trim()
    const tgt = typeof req.target === 'string' ? req.target.trim() : target.trim()
    // Relight never uses the enhancer (backend rule); otherwise only an explicit tick turns it on.
    const pe = o !== 'relight' && (typeof req.enhance === 'boolean' ? req.enhance : enhance) === true
    const n = Number.isInteger(req.variants) ? Math.max(1, Math.min(LAYER_VARIANTS_MAX, req.variants)) : variants
    const sd = Number.isInteger(req.seed) ? req.seed : seed
    const fam = typeof req.model === 'string' && req.model ? req.model : o === op ? model : (familiesFor(EDIT_MODELS.all || [], [o])[0] || {}).id || model
    if (fam && editModelWhy(fam, o)) return { ok: false, reason: editModelWhy(fam, o) }
    const avoid = req.regen ? req.recordedAvoid : avoidByModel[fam]
    const negative = editTakesAvoid(fam, o) ? (avoid || '').trim() : ''
    const st = strengthFor(fam, o)
    const pct = typeof req.strength === 'number' ? Math.round(req.strength * 100) : strengthPct(o)
    if (Number.isInteger(pct) && pct < 100 && !st.takes && typeof req.strength === 'number') return { ok: false, reason: st.why }
    const strength = st.takes && Number.isInteger(pct) && pct >= 0 && pct <= 100 ? pct : null
    const aId = req.plane ? null : req.mask !== undefined && req.mask !== null ? req.mask : whole(o) || areaId !== AREA_ALL ? areaId : AREA_SEL
    const got = req.plane ? { mask: req.plane, name: req.area || '' } : areaOf(doc, developMasks(devRef.current), aId, getPixels)
    // Regenerate (req.regen = layer id) renders into that layer from what lies below it now.
    const regen = Number.isInteger(req.regen) ? developLayers(devRef.current).find(l => l.id === req.regen) || null : null
    const lower = lowerDrawn(developLayers(devRef.current), regen ? regen.id : 0)
    if (!doc || !scope || !pictureJob || busy) return { ok: false, reason: why || 'Not ready' }
    if (lower.length && (!getPixels || !getPixels() || lower.some(l => !PATCHES.has(layerKey(l))))) return { ok: false, reason: 'Layers below still loading' }
    if (!got || !selArea(got.mask)) return { ok: false, reason: aId === AREA_SEL ? 'No area selected' : got ? 'The mask covers nothing' : 'There is no such mask' }
    if (aId === AREA_ALL && !whole(o)) return { ok: false, reason: 'Only Restyle and Relight work on the whole picture' }
    if (o !== 'remove' && !text) return { ok: false, reason: promptWhy(o) }
    const seq = ++seqRef.current
    const src = layerSrc(pictureJob, lower)
    const w = doc.w, h = doc.h, docKey = doc.key
    setJob({ state: 'submitting', text: STATE_TEXT.submitting, at: Date.now() })
    try {
      const png = await selMaskPng(got.mask, w, h), msha = await sha256(png)
      void segPut(msha, b64(png)).catch(() => {})
      // Relight renders from the live light (stage 2 over stage 1); otherwise the model sees the
      // pixels below the layer: the Original with the visible layers under it (the stale fingerprint).
      const base = o === 'relight' && req.live !== false ? await light.basePng() : lower.length ? await belowPng(lower, w, h) : null
      // w24-edit2: Restyle in a Sky mask is a Photoshop Sky Replacement; its settings (the dialog's defaults unless given) go along
      const skyOpts = o === 'restyle' && (req.sky && typeof req.sky === 'object' ? true : skyArea(aId)) ? { sky: req.sky && typeof req.sky === 'object' ? req.sky : (regen && regen.sky) || (matchLight === SKY_MATCH_DEFAULT ? {} : skyMatch(matchLight)) } : {}
      const body = { schema: 'studio.image-edit-request/1', owner_scope: scope, operation_id: bridgeOperationId(req.bridgeActionId, () => 'imgop_' + hex(16)) /* w47-q4 */, source: { image_producer_job_id: pictureJob }, ...bridged(req),
        mask: { png_b64: b64(png), sha256: msha }, operation: o, prompt: text || null, ...(negative ? { negative } : {}), variants: n, seed: sd, ...(strength !== null ? { strength: strength / 100 } : {}), ...(fam ? { model: { family: fam } } : {}), options: { prompt_enhancer: pe, ...(tgt && o === 'replace' ? { target: tgt } : {}), ...skyOpts }, ...(base ? { base: { png_b64: b64(base), sha256: await sha256(base) } } : {}) }
      let s = await rest('/image/edit', { method: 'POST', body, timeoutMs: 60_000 })
      if (seq !== seqRef.current) return { ok: false, reason: 'Replaced by a newer edit' }
      if (!s || !s.edit_id) throw new Error((s && s.error && s.error.message) || 'The edit was not accepted')
      const edit = s.edit_id
      for (let round = 0; round < POLL_ROUNDS && (s.state === 'queued' || s.state === 'running'); round++) {
        const was = liveRef.current && liveRef.current.edit === edit ? liveRef.current : null
        liveRef.current = { edit, jobs: (s.variants || []).map(v => ({ id: v.image_producer_job_id, raw: v.raw_state })), stopping: Boolean(was && was.stopping) }
        const shown = liveRef.current.stopping ? 'stopping' : s.state
        setJob({ state: shown, text: STATE_TEXT[shown], edit, at: Date.now(), jobs: liveRef.current.jobs.filter(j => !TERMINAL.has(j.raw)).map(j => j.id), all: liveRef.current.jobs.map(j => j.id) })
        await new Promise(r => setTimeout(r, POLL_MS))
        if (seq !== seqRef.current) return { ok: false, reason: 'Stopped' }
        s = await rest(`/image/edit/status?edit=${edit}&scope=${encodeURIComponent(scope)}`, { timeoutMs: 30_000 })
      }
      const stopped = Boolean(liveRef.current && liveRef.current.edit === edit && liveRef.current.stopping)
      liveRef.current = null
      // Stopped before any variant finished: nothing to add, no failure to show.
      if (stopped && s && Array.isArray(s.variants) && !s.variants.some(v => v.raw_state === 'published')) { setJob(null); return { ok: false, reason: 'Stopped' } }
      if (!s || (s.state !== 'done' && s.state !== 'partial')) {
        const v = s && Array.isArray(s.variants) ? s.variants.find(x => x.failure_text) : null
        throw new Error(v ? v.failure_text : s && s.state === 'failed' ? 'The image engine could not make this edit' : 'The edit did not finish in time')
      }
      if (!doc || doc.key !== docKey) { setJob(null); return { ok: false, reason: 'The picture changed' } }
      const usable = s.variants.filter(v => v.raw_state === 'published').map(v => v.variant_index)
      const extra = { src, seed: sd, sel: msha, ...(negative ? { negative } : {}), ...(strength !== null && strength < 100 ? { strength } : {}), ...(skyOpts.sky ? { sky: skyOpts.sky } : {}) }
      if (regen) {
        const now = developLayers(devRef.current), cur = now.find(x => x.id === regen.id)
        if (!cur) { setJob(null); return { ok: false, reason: 'The layer was deleted' } }
        write(now.map(x => (x.id === cur.id ? { ...x, edit, variants: s.variants.length, variant: usable[0] || 0, ...extra } : x)), `Regenerate ${layerName(cur)}`)
        setJob(null)
        return { ok: true, layer: cur.id, edit, variants: s.variants.length, published: usable.length }
      }
      const id = layerNextId(developLayers(devRef.current))
      const layer = { ...extra, id, edit, op: o, variants: s.variants.length, variant: usable[0] || 0, on: true, prompt: text, ...(tgt && o === 'replace' ? { target: tgt } : {}), ...(got.name ? { area: got.name } : {}), ...(fam ? { model: fam } : {}) }
      write([...developLayers(devRef.current), layer], `Generative ${LAYER_OP_LABEL[o]}`)
      setJob(null)
      return { ok: true, layer: id, edit, variants: s.variants.length, published: usable.length }
    } catch (error) {
      liveRef.current = null
      if (seq !== seqRef.current) return { ok: false, reason: 'Stopped' }
      const text2 = errText(error, 'The edit failed')
      setJob({ state: 'failed', text: text2 })
      return { ok: false, reason: text2 }
    }
  }

  // Image Box: one /image/edit with operation "box" (the boxes are the area, no selection mask); the
  // result is a layer like any other edit, named "Box edit". Same polling, Stop and patches.
  const runBox = async req => {
    const lower = lowerDrawn(developLayers(devRef.current), 0)
    if (!doc || !scope || !pictureJob) return { ok: false, reason: 'No picture open' }
    if (busy) return { ok: false, reason: 'An edit is running' }
    if (layers.length >= LAYER_MAX) return { ok: false, reason: `At most ${LAYER_MAX} layers` }
    if (lower.length && (!getPixels || !getPixels() || lower.some(l => !PATCHES.has(layerKey(l))))) return { ok: false, reason: 'Layers below still loading' }
    const seq = ++seqRef.current
    const src = layerSrc(pictureJob, lower)
    const w = doc.w, h = doc.h, docKey = doc.key
    const n = Number.isInteger(req.variants) ? Math.max(1, Math.min(LAYER_VARIANTS_MAX, req.variants)) : 1
    const sd = Number.isInteger(req.seed) ? req.seed : 0
    const text = typeof req.prompt === 'string' ? req.prompt.trim() : ''
    // Limit (E19, w4-image): the selection goes along as the box edit's mask, a hard border for the result.
    if (req.limit && !(doc.mask && selArea(doc.mask))) return { ok: false, reason: 'No area selected' }
    setJob({ state: 'submitting', text: STATE_TEXT.submitting, at: Date.now() })
    try {
      const base = lower.length ? await belowPng(lower, w, h) : null
      const limitPng = req.limit ? await selMaskPng(doc.mask, w, h) : null
      const body = { schema: 'studio.image-edit-request/1', owner_scope: scope, operation_id: bridgeOperationId(req.bridgeActionId, () => 'imgop_' + hex(16)) /* w47-q4 */, source: { image_producer_job_id: pictureJob }, ...bridged(req),
        ...(limitPng ? { mask: { png_b64: b64(limitPng), sha256: await sha256(limitPng) } } : {}),
        operation: LAYER_BOX, prompt: text || null, boxes: req.boxes, variants: n, seed: sd, ...(req.model ? { model: { family: req.model } } : {}),
        options: { color_match: req.colorMatch !== false, prompt_enhancer: req.enhance === true, ...(typeof req.context === 'number' ? { context_factor: req.context } : {}) }, ...(base ? { base: { png_b64: b64(base), sha256: await sha256(base) } } : {}) }
      let s = await rest('/image/edit', { method: 'POST', body, timeoutMs: 60_000 })
      if (seq !== seqRef.current) return { ok: false, reason: 'Replaced by a newer edit' }
      if (!s || !s.edit_id) throw new Error((s && s.error && s.error.message) || 'The edit was not accepted')
      const edit = s.edit_id
      for (let round = 0; round < POLL_ROUNDS && (s.state === 'queued' || s.state === 'running'); round++) {
        const was = liveRef.current && liveRef.current.edit === edit ? liveRef.current : null
        liveRef.current = { edit, jobs: (s.variants || []).map(v => ({ id: v.image_producer_job_id, raw: v.raw_state })), stopping: Boolean(was && was.stopping) }
        const shown = liveRef.current.stopping ? 'stopping' : s.state
        setJob({ state: shown, text: STATE_TEXT[shown], edit, at: Date.now(), jobs: liveRef.current.jobs.filter(j => !TERMINAL.has(j.raw)).map(j => j.id), all: liveRef.current.jobs.map(j => j.id) })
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
      if (!doc || doc.key !== docKey) { setJob(null); return { ok: false, reason: 'The picture changed' } }
      const usable = s.variants.filter(v => v.raw_state === 'published').map(v => v.variant_index)
      const id = layerNextId(developLayers(devRef.current))
      const layer = { src, seed: sd, id, edit, op: LAYER_BOX, variants: s.variants.length, variant: usable[0] || 0, on: true, prompt: text, area: `${req.boxes.length} ${req.boxes.length === 1 ? 'box' : 'boxes'}`, ...(req.model ? { model: req.model } : {}) }
      write([...developLayers(devRef.current), layer], LAYER_OP_LABEL[LAYER_BOX])
      setJob(null)
      return { ok: true, layer: id, edit, variants: s.variants.length, published: usable.length }
    } catch (error) {
      liveRef.current = null
      if (seq !== seqRef.current) return { ok: false, reason: 'Stopped' }
      const text2 = errText(error, 'The edit failed')
      setJob({ state: 'failed', text: text2 })
      return { ok: false, reason: text2 }
    }
  }

  // Stop: the backend cancels each variant still in the engine (queue delete or interrupt, the same
  // route as Stop in Create). Variants already finished stay and become the layer; the poll above
  // reads the final states.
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
      } catch (error) { failed = errText(error, 'Could not stop the edit') }
    }
    return failed ? { ok: false, reason: failed } : { ok: true }
  }

  // The agent starts an edit and reads its progress from the state (an edit takes about a minute).
  // run() needs the pixels of every layer below that still loads; start() says so instead of acknowledging (p13b-img).
  const loadingWhy = () => { const lower = lowerDrawn(developLayers(devRef.current)); return lower.length && (!getPixels || !getPixels() || lower.some(l => !PATCHES.has(layerKey(l)))) ? 'Layers below still loading' : '' }
  const start = (req = {}) => {
    const o = LAYER_OPS.includes(req.operation) ? req.operation : op
    const text = typeof req.prompt === 'string' ? req.prompt.trim() : o === 'relight' ? light.prompt(lightMore) : o === 'remove' ? '' : prompt.trim()
    const aId = req.mask !== undefined && req.mask !== null ? req.mask : whole(o) || areaId !== AREA_ALL ? areaId : AREA_SEL
    const got = doc ? areaOf(doc, developMasks(devRef.current), aId, getPixels) : null
    const fam = typeof req.model === 'string' && req.model ? req.model : o === op ? model : (familiesFor(EDIT_MODELS.all || [], [o])[0] || {}).id || model
    const badModel = fam ? editModelWhy(fam, o) : ''
    const badStrength = badModel ? badModel : req.strength !== undefined && (typeof req.strength !== 'number' || !(req.strength >= 0 && req.strength <= 1)) ? 'Strength must be between 0 and 1'
      : typeof req.strength === 'number' && req.strength < 1 && o === 'relight' ? 'Relight has no Strength'
      : typeof req.strength === 'number' && req.strength < 1 && !strengthFor(fam, o).takes ? strengthFor(fam, o).why : ''
    const badSky = req.sky && typeof req.sky === 'object' ? skySettingsWhy(req.sky) : ''
    const reason = badSky ? badSky : badStrength ? badStrength : !doc ? 'No picture open' : !pictureJob || !scope ? 'Generative edits need a picture from this project' : aId === AREA_ALL && !whole(o) ? 'Only Restyle and Relight work on the whole picture' : aId !== AREA_SEL && !got ? 'There is no such mask' : !got || !selArea(got.mask) ? (aId === AREA_SEL ? 'No area selected' : 'The mask covers nothing') : busy ? 'An edit is running' : layers.length >= LAYER_MAX ? `At most ${LAYER_MAX} layers` : o !== 'remove' && !text ? promptWhy(o) : o === 'relight' && req.live !== false && light.waitWhy ? light.waitWhy : '' || loadingWhy()
    if (reason) return { ok: false, reason }
    run(req)
    const warning = fam ? editModelWarn(fam, o) : ''
    return warning ? { ok: true, warning } : { ok: true }
  }
  // The pixels below a layer (the Original with the visible layers under it) as the edit's base PNG.
  const belowPng = async (lower, w, h) => rgbaPng(layersComposite(getPixels(), w, h, lower, PATCHES), w, h)
  // Stale marker (Lightroom "Update AI edits") and Regenerate: the stored operation, prompt,
  // selection, edit model, variants and seed, rendered from what lies below the layer now.
  const stale = l => layerStale(layers.filter(x => !NO_RESULT.has(layerKey(x))), l, pictureJob)
  const regenerate = (id, bridgeActionId) => {
    const l = layers.find(x => x.id === id)
    if (!l || l.op === LAYER_CUTOUT) return { ok: false, reason: `Layer ${id} is not a generative layer` }
    if (!l.sel || !Number.isInteger(l.seed)) return { ok: false, reason: 'This layer has no stored selection for Regenerate' }
    if (!doc || !scope || !pictureJob) return { ok: false, reason: 'No picture open' }
    if (busy) return { ok: false, reason: 'An edit is running' }
    const w = doc.w, h = doc.h
    void (async () => {
      if (!segReady(l.sel) && !(await segLoad(l.sel))) { setJob({ state: 'failed', text: 'The selection of this layer is no longer stored' }); return }
      const f = new Float32Array(w * h), plane = new Uint8Array(w * h)
      segSample(l.sel, w, h, f)
      for (let i = 0; i < f.length; i++) plane[i] = Math.round(f[i] * 255)
      const done = await run({ regen: l.id, bridgeActionId, operation: l.op, prompt: l.prompt, recordedAvoid: l.negative, target: l.target || '', variants: l.variants, seed: l.seed, model: l.model || '', ...(Number.isInteger(l.strength) ? { strength: l.strength / 100 } : {}), ...(layerRegenSky(l, masks) ? { sky: layerRegenSky(l, masks) } : {}), plane, area: l.area || '', live: false })
      if (!done.ok && done.reason && done.reason !== 'Stopped') setJob(j => j || { state: 'failed', text: done.reason })
    })()
    return { ok: true }
  }
  // ---- panel ----
  const on = mode === 'generate' && Boolean(doc)
  const opRows = useOpRows()
  const opSeg = jsx(FwSeg, { label: 'Operation', testid: 'fw-gen-op', fill: true, className: opRows.two ? 'is-rows2' : null, value: op, onChange: setOp, options: LAYER_OPS.map(id => ({ id, label: LAYER_OP_LABEL[id], title: id === 'fill' ? 'Fill the selection with what you describe' : id === 'replace' ? 'Replace the object in the selection' : id === 'remove' ? 'Remove what is in the selection' : id === 'relight' ? 'Light the picture or the area anew' : 'Redraw the picture or the area in a style' })) }, 'op')
  const opBox = jsx('div', { className: 'fw-gen-opwrap', ref: opRows.ref, children: opSeg }, 'opbox')
  const field = (label, value, set, testid, ph, maxLength) => jsxs('label', { className: 'fw-gen-field', children: [jsx('span', { className: 'fw-lbl', children: label }, 'l'), jsx('textarea', { className: 'fw-gen-text', rows: 2, value, placeholder: ph, maxLength, 'data-testid': testid, onChange: e => set(e.target.value), onKeyDown: e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && canRun) { e.preventDefault(); run() } e.stopPropagation() } }, 't')] }, testid)
  const status = job ? jsxs('div', { className: 'fw-gen-job', 'data-testid': 'fw-gen-job', 'data-state': job.state, role: job.state === 'failed' ? 'alert' : 'status', children: [
    job.state === 'failed' ? null : jsx(GlyphSpinner, {}, 's'),
    jsx('span', { 'data-testid': 'fw-gen-job-text', children: job.text }, 't'),
    canStop ? jsx(FwButton, { variant: 'secondary', className: 'fw-gen-stop', 'data-testid': 'fw-gen-job-stop', title: 'Stop this edit', onClick: () => { stop() }, children: 'Stop' }, 'stop') : null,
    job.state === 'running' && scope && Array.isArray(job.jobs) && job.jobs.length ? jsx('div', { className: 'fw-gen-lives', children: job.jobs.map(id => jsx(FwGenLive, { scope, jobId: id, index: Math.max(0, (job.all || []).indexOf(id)) }, id)) }, 'lives') : null,
    job.refetch && (job.state === 'failed' || job.state === 'loading') ? jsx(FwButton, { variant: 'secondary', 'data-testid': 'fw-gen-job-refetch', title: 'Load the result again', disabled: job.state === 'loading', 'aria-disabled': job.state === 'loading' ? 'true' : undefined, onClick: refetchResult, children: 'Retry' }, 'r') : null,
    job.state === 'failed' ? jsx(FwButton, { variant: 'ghost', 'data-testid': 'fw-gen-job-close', title: 'Dismiss', onClick: () => setJob(null), children: 'OK' }, 'x') : null
  ] }, 'job') : null
  const areaRow = jsxs('div', { className: 'fw-prow', 'data-testid': 'fw-gen-area', children: [jsx('span', { className: 'fw-lbl', children: 'Area' }, 'l'), jsx('div', { className: 'fw-pctl', title: 'Where the edit goes: the selection, or a mask from Masks', children: jsx(FwSelect, { label: 'Area', value: String(areaId), options: [...(whole(op) ? [AREA_ALL] : []), AREA_SEL, ...masks.map(m => String(m.id))], labels: { [AREA_ALL]: 'Whole picture', [AREA_SEL]: 'Selection', ...Object.fromEntries(masks.map(m => [String(m.id), m.name])) }, onChange: v => setAreaPick(v === AREA_SEL || v === AREA_ALL ? v : Number(v)) }) }, 'c')] }, 'area')
  const pickRow = (label, testid, value, options, labels, set) => jsxs('div', { className: 'fw-prow', 'data-testid': testid, children: [jsx('span', { className: 'fw-lbl', children: label }, 'l'), jsx('div', { className: 'fw-pctl', children: jsx(FwSelect, { label, value, options, labels, onChange: set }) }, 'c')] }, testid)
  const modelRow = models.length > 1 ? jsxs('div', { className: 'fw-prow', 'data-testid': 'fw-gen-model', 'data-off': offModels.length ? String(offModels.length) : undefined, children: [jsx('span', { className: 'fw-lbl', children: 'Model' }, 'l'), jsx('div', { className: 'fw-pctl', title: ['The edit model', ...warned, ...offModels].join(' · '), children: jsx(FwSelect, { label: 'Model', value: model, options: opModels.map(m => m.id), labels: Object.fromEntries(opModels.map(m => [m.id, m.label + (editModelWarn(m.id, op) ? EDIT_WARN_MARK : '')])), onChange: setModel }) }, 'c')] }, 'model') : null
  const stNow = strengthFor(model, op), stPct = strengthPct(op)
  const setStrength = v => { const n = Math.max(0, Math.min(100, Math.round(Number(v)))); if (Number.isFinite(n)) setStrengthBy(m => ({ ...m, [op]: n })) }
  const strengthRow = op !== 'relight' && STRENGTH_DEFAULT[op] !== undefined ? jsxs('fieldset', { className: 'fw-devrow fw-gen-strength', 'data-testid': 'fw-gen-strength', 'data-takes': String(stNow.takes), disabled: !stNow.takes, title: stNow.takes ? '100 % = new content · lower keeps more of what is there' : stNow.why, children: [
    jsx('span', { className: 'fw-lbl', children: 'Strength %' }, 'l'),
    jsx(FwNumber, { label: 'Strength', testid: 'fw-gen-strength-value', steppers: false, value: stNow.takes ? stPct : 100, min: 0, max: 100, step: 1, integer: true, onCommit: setStrength }, 'n'),
    jsx('div', { className: 'fw-devrow-track', children: jsx(FwSlider, { label: 'Strength slider', min: 0, max: 100, step: 1, value: stNow.takes ? stPct : 100, onChange: setStrength }) }, 's')
  ] }, 'strength') : null
  const setMatch = v => { const n = Math.max(0, Math.min(100, Math.round(Number(v)))); if (Number.isFinite(n)) setMatchLight(n) }
  const matchRow = op === 'restyle' && skyArea(areaId) ? jsxs('fieldset', { className: 'fw-devrow fw-gen-strength', 'data-testid': 'fw-gen-skymatch', title: 'Foreground and water take the new sky’s light · 0 = off', children: [
    jsx('span', { className: 'fw-lbl', children: 'Match light %' }, 'l'),
    jsx(FwNumber, { label: 'Match light', testid: 'fw-gen-skymatch-value', steppers: false, value: matchLight, min: 0, max: 100, step: 1, integer: true, onCommit: setMatch }, 'n'),
    jsx('div', { className: 'fw-devrow-track', children: jsx(FwSlider, { label: 'Match light slider', min: 0, max: 100, step: 1, value: matchLight, onChange: setMatch }) }, 's')
  ] }, 'skymatch') : null
  const quickRow = jsxs('div', { className: 'fw-prow', 'data-testid': 'fw-gen-quick', children: [jsx('span', { className: 'fw-lbl', children: 'Quick' }, 'l'), jsx('div', { className: 'fw-pctl', children: cut.button }, 'c')] }, 'quick')
  const form = on ? jsxs(FwSection, { id: 'gen', testid: 'fw-gen', title: 'Generative', fixed: true, children: [
    quickRow,
    modelRow,
    areaRow,
    opBox,
    op === 'replace' ? field('What goes', target, setTarget, 'fw-gen-target', 'the cup') : null,
    op === 'relight' ? light.rows : null,
    op === 'relight' ? field('Also', lightMore, setLightMore, 'fw-gen-light-more', 'hard shadows') : null,
    needPrompt ? field(op === 'replace' ? 'With' : op === 'restyle' ? 'Style' : 'Prompt', prompt, setPrompt, 'fw-gen-prompt', op === 'replace' ? 'a glass of red wine' : op === 'restyle' ? 'a loose watercolour painting' : 'green grass') : null,
    editTakesAvoid(model, op) ? field('Avoid', avoidByModel[model] || '', value => setAvoidByModel(old => { const next = { ...old }; if (value) next[model] = value; else delete next[model]; return next }), 'fw-gen-avoid', '', 2000) : null,
    strengthRow,
    matchRow,
    op !== 'relight' ? jsxs('div', { className: 'fw-prow', 'data-testid': 'fw-gen-enhance-row', children: [jsx('span', { className: 'fw-lbl', children: 'Enhance' }, 'l'), jsx('div', { className: 'fw-pctl', children: jsxs('label', { className: 'fw-check', title: 'Enhance prompt: a local model rewrites your prompt before the run (slower)', children: [jsx('input', { type: 'checkbox', checked: enhance, 'data-testid': 'fw-gen-enhance', onChange: e => setEnhance(e.target.checked) }, 'i'), jsx('span', { children: 'Enhance prompt' }, 't')] }) }, 'c')] }, 'enh') : null,
    jsxs('div', { className: 'fw-prow', children: [jsx('span', { className: 'fw-lbl', children: 'Variants' }, 'l'), jsx('div', { className: 'fw-pctl', children: jsx(FwNumber, { label: 'Variants', testid: 'fw-gen-variants', value: variants, min: 1, max: LAYER_VARIANTS_MAX, integer: true, onCommit: v => setVariants(Math.max(1, Math.min(LAYER_VARIANTS_MAX, Math.round(v)))) }) }, 'c')] }, 'v'),
    jsxs('div', { className: 'fw-prow', children: [jsx('span', { className: 'fw-lbl', children: 'Seed' }, 'l'), jsx('div', { className: 'fw-pctl', children: jsx(FwNumber, { label: 'Seed', testid: 'fw-gen-seed', value: seed, min: 0, max: 2 ** 31 - 1, integer: true, onCommit: v => setSeed(Math.max(0, Math.round(v))) }) }, 'c')] }, 's'),
    status
  ] }, 'gen') : null
  const list = on ? jsx(FwSection, { id: 'gen-layers', testid: 'fw-gen-layers', title: 'Layers', fixed: true, children: layers.length ? jsx('div', { className: 'fw-gen-list', role: 'list', children: [...layers].reverse().map(l => jsxs('div', { className: 'fw-gen-layer', role: 'listitem', 'data-testid': 'fw-gen-layer', 'data-layer': l.id, 'data-op': l.op, 'data-on': String(l.on), 'data-stale': String(stale(l)), 'data-ready': String(l.op === LAYER_CUTOUT ? cut.ready(l) : PATCHES.has(layerKey(l))), children: [
    jsx(FwButton, { variant: 'ghost', icon: l.on ? 'eye' : 'eye-off', 'data-testid': 'fw-gen-layer-eye', 'aria-pressed': l.on, 'aria-label': `${l.on ? 'Hide' : 'Show'} ${layerName(l)}`, title: l.on ? 'Hide' : 'Show', onClick: () => setOn(l.id, !l.on) }, 'eye'),
    l.op === LAYER_CUTOUT ? (() => { const url = cut.thumb(l); return jsx('span', { className: 'fw-gen-lthumb is-mask', 'data-testid': 'fw-gen-layer-thumb', 'data-thumb': url ? 'true' : 'false', title: 'Layer mask', children: url ? jsx('img', { src: url, alt: '', draggable: false }) : null }, 'th') })() : (() => {
      const key = layerKey(l), url = NO_RESULT.has(key) || !getPixels ? null : thumbOf(key, getPixels(), doc.w, doc.h)
      return jsx('span', { className: 'fw-gen-lthumb', 'data-testid': 'fw-gen-layer-thumb', 'data-thumb': url ? 'true' : 'false', children: url ? jsx('img', { src: url, alt: '', draggable: false }) : null }, 'th')
    })(),
    jsx('span', { className: 'fw-gen-name', title: [l.model ? modelLabel(l.model) : '', l.area ? `In ${l.area}` : '', l.target ? `${l.target} → ${l.prompt}` : l.prompt].filter(Boolean).join(' · '), children: layerName(l) }, 'n'),
    l.variants > 1 ? jsx('div', { className: 'fw-gen-variants', role: 'group', 'aria-label': 'Variant', 'data-testid': 'fw-gen-variant', children: Array.from({ length: l.variants }, (_, i) => {
      const key = layerKey({ ...l, variant: i }), none = NO_RESULT.has(key)
      const url = none || !getPixels ? null : thumbOf(key, getPixels(), doc.w, doc.h)
      return jsxs('button', { type: 'button', className: 'fw-gen-vthumb', 'aria-pressed': l.variant === i, disabled: none, 'data-thumb': url ? 'true' : 'false', title: none ? `Variant ${i + 1}: no result` : `Variant ${i + 1}`, onClick: () => pick(l.id, i), children: [
        url ? jsx('img', { src: url, alt: '', draggable: false }, 'i') : null,
        jsx('span', { children: String(i + 1) }, 'n')
      ] }, i)
    }) }, 'var') : null,
    stale(l) ? jsx(FwButton, { variant: 'ghost', icon: 'restore', 'data-testid': 'fw-gen-layer-regen', 'aria-label': `Regenerate ${layerName(l)}`, title: 'Source changed – Regenerate', disabled: busy, onClick: () => regenerate(l.id) }, 'regen') : null,
    jsx(FwButton, { variant: 'ghost', icon: 'x', 'data-testid': 'fw-gen-layer-delete', 'aria-label': `Delete ${layerName(l)}`, title: 'Delete', onClick: () => drop(l.id) }, 'del'),
    l.op === LAYER_CUTOUT ? cut.maskRows(l) : null
  ] }, l.id)) }, 'list') : jsx('p', { className: 'fw-faint', 'data-testid': 'fw-gen-none', children: 'No layers' }, 'none') }, 'gen-layers') : null
  const foot = doc ? [jsx('span', { className: 'fw-grow' }, 'g'), jsx(FwButton, { variant: 'primary', large: true, 'data-testid': 'fw-gen-run', disabled: !canRun, title: why || `Generate (${modChord('Enter')})`, onClick: () => run(), children: 'Generate' }, 'run')] : null
  const agentState = () => ({ layers: layers.map(l => l.op === LAYER_CUTOUT ? cut.agentLayer(l) : ({ id: l.id, operation: l.op, prompt: l.prompt, ...(Number.isInteger(l.strength) ? { strength: l.strength / 100 } : {}), ...(l.target ? { target: l.target } : {}), ...(l.area ? { area: l.area } : {}), model: l.model || defaultModel, ...(l.sky ? { sky: l.sky } : {}), variants: l.variants, variant: l.variant, on: l.on, ready: PATCHES.has(layerKey(l)), stale: stale(l) })), job: job ? { state: job.state, text: job.text } : null, model, models: opModels.map(m => m.id), ...(warned.length ? { warnings: Object.fromEntries(opModels.filter(m => editModelWarn(m.id, op)).map(m => [m.id, editModelWarn(m.id, op).slice(0, 400)])) } : {}), ...(op !== 'relight' && STRENGTH_DEFAULT[op] !== undefined ? { strength: stNow.takes ? { value: stPct / 100, takes: true } : { value: 1, takes: false, why: stNow.why } } : {}), area: areaId === AREA_SEL ? 'selection' : areaId, operation: op, ...(op === 'relight' ? { light: light.agentState() } : {}) })
  // Accept as version waits for a running edit and for every shown layer's pixels.
  const pending = layers.some(l => l.on && (l.op === LAYER_CUTOUT ? !cut.ready(l) : !PATCHES.has(layerKey(l)) && !NO_RESULT.has(layerKey(l))))
  // What Accept as version records about the shown layers (a cutout names its mask and settings).
  const recipe = () => layers.filter(l => l.on).map(l => (l.op === LAYER_CUTOUT ? { cutout: l.seg, ...cutoutMask(l) } : { edit: l.edit, variant: l.variant }))
  // The agent's light: opens Relight and sets the light the artist would set by hand.
  const setLight = p => { if (op !== 'relight') setOp('relight'); return light.set(p) }
  // w27-model HER-013: the Model select's onChange for Hermes; a model the operation does not run is refused with
  // its reason (editModelWhy), a measured-weak one (the † mark) is chosen and answers its warning.
  const setEditModel = async fam => {
    const all = await editFamilies()
    if (!all) return { ok: false, code: 'image_model_list_unavailable', reason: 'The edit model list is not loaded.' }
    const f = all.find(x => x.family === fam)
    if (!f) return { ok: false, code: 'image_model_unknown', reason: `No edit model ${fam} (${familiesFor(all, [op]).map(m => m.id).join(', ')}).` }
    const why = editModelWhy(fam, op)
    if (why) return { ok: false, code: 'image_model_unavailable', reason: why }
    setModel(fam)
    const warning = editModelWarn(fam, op)
    return { ok: true, label: typeof f.label === 'string' && f.label ? f.label : fam, operation: op, warning }
  }
  return { section: on ? [form, list] : null, foot, source, runBox, job, status, drawn, run, start, stop, setOn, pick, drop, agentState, setLight, setEditModel, layers, busy, pending, lightRecipe: light.recipe, cutout, recipe, removeBackground: cut.start, setLayerMask: (id, p) => cut.setMask(id, p), regenerate, composite: shownBelow }
}
export { b64 as editB64, errText as editErrText, hex as editHex, sha256 as editSha256 }
