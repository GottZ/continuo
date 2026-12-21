// Generative layers of the picture document (ARCH-DEVELOP-MASKS §2): pixel patches from
// /image/edit (Fill / Replace / Remove), each an RGBA PNG at picture size whose alpha is the soft
// selection. They sit UNDER develop (Lightroom: Generative Remove happens before develop), so a
// later exposure change grades the filled area too. The Original is never changed.
// The document keeps only small facts (edit id, chosen variant, on); the patch pixels are fetched
// from /image/edit/result and cached in memory by edit id + variant.

export const LAYER_MAX = 16
export const LAYER_VARIANTS_MAX = 4
export const LAYER_OPS = ['fill', 'replace', 'remove', 'restyle', 'relight']
export const LAYER_OP_LABEL = { fill: 'Fill', replace: 'Replace', remove: 'Remove', restyle: 'Restyle', relight: 'Relight', box: 'Box edit' }
// Image Box (E19): a box edit is a layer like the others; it has no selection (its boxes are the area).
export const LAYER_BOX = 'box'
// Operations that may take the whole picture (no selection needed).
export const LAYER_WHOLE_OPS = ['restyle', 'relight']
// The edit model of a layer is a family id from /image/edit/capabilities (data, not code).
const FAMILY = /^[a-z0-9][a-z0-9.-]{0,47}$/
const EDIT_ID = /^imgedit_[0-9a-f]{32}$/
import { LAYER_CUTOUT, cutoutAlpha, cutoutApply, cutoutKey, cutoutRead } from './layer-cutout.js'
const clean = (s, n) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n) : '')

/** One layer from untrusted input, or null. */
const SKY_KEYS = [['shift_edge', -20, 20], ['fade_edge', 0, 20], ['brightness', -100, 100], ['temperature', -100, 100], ['lighting', 0, 100], ['color', 0, 100], ['haze', 0, 100], ['reflect', 0, 100]]
export function layerRead(raw) {
  if (raw && typeof raw === 'object' && raw.op === LAYER_CUTOUT) return Number.isInteger(raw.id) && raw.id >= 1 && raw.id < 2 ** 31 ? cutoutRead(raw, raw.id) : null
  if (!raw || typeof raw !== 'object' || !EDIT_ID.test(raw.edit || '')) return null
  const op = LAYER_OPS.includes(raw.op) || raw.op === LAYER_BOX ? raw.op : null
  const variants = Number.isInteger(raw.variants) && raw.variants >= 1 && raw.variants <= LAYER_VARIANTS_MAX ? raw.variants : null
  if (!op || !variants) return null
  const id = Number.isInteger(raw.id) && raw.id >= 1 && raw.id < 2 ** 31 ? raw.id : null
  if (!id) return null
  const variant = Number.isInteger(raw.variant) && raw.variant >= 0 && raw.variant < variants ? raw.variant : 0
  const out = { id, edit: raw.edit, op, variants, variant, on: raw.on !== false, prompt: clean(raw.prompt, 400) }
  if (typeof raw.negative === 'string' && raw.negative.length <= 2000 && raw.negative.trim()) out.negative = raw.negative
  const target = clean(raw.target, 200)
  if (target) out.target = target
  const area = clean(raw.area, 60)
  if (area) out.area = area
  if (typeof raw.model === 'string' && FAMILY.test(raw.model)) out.model = raw.model
  // What the layer was generated from (develop/layer-src.js) and how to regenerate it.
  if (typeof raw.src === 'string' && /^[0-9a-f]{8}$/.test(raw.src)) out.src = raw.src
  if (Number.isInteger(raw.seed) && raw.seed >= 0 && raw.seed <= Number.MAX_SAFE_INTEGER) out.seed = raw.seed
  if (typeof raw.sel === 'string' && /^[0-9a-f]{64}$/.test(raw.sel)) out.sel = raw.sel
  if (Number.isInteger(raw.strength) && raw.strength >= 0 && raw.strength < 100) out.strength = raw.strength // percent; 100 is not stored
  // w24-edit2: a Restyle's Sky Replacement settings (the recipe; Regenerate reuses them)
  if (raw.sky && typeof raw.sky === 'object' && !Array.isArray(raw.sky)) {
    const sky = {}
    for (const [k, lo, hi] of SKY_KEYS) if (Number.isInteger(raw.sky[k]) && raw.sky[k] >= lo && raw.sky[k] <= hi) sky[k] = raw.sky[k]
    if (raw.sky.lighting_mode === 'multiply' || raw.sky.lighting_mode === 'screen') sky.lighting_mode = raw.sky.lighting_mode
    out.sky = sky
  }
  return out
}

/** A layer list from untrusted input: bounded, ids unique (first one wins). */
export function layersRead(raw) {
  if (!Array.isArray(raw)) return []
  const seen = new Set(), out = []
  for (const item of raw) {
    const l = layerRead(item)
    if (!l || seen.has(l.id)) continue
    seen.add(l.id); out.push(l)
    if (out.length === LAYER_MAX) break
  }
  return out
}

/** w25-sky (GEM-077): the Sky Replacement settings a layer regenerates with. A Restyle made in a Sky mask before the
 *  settings were recorded (Install 129) keeps its area's name only; Regenerate sends a plane, not the mask id, so the
 *  area is found by that name among the masks: a mask of Sky components only regenerates as a Sky Replacement with the
 *  dialog's defaults (Photoshop Edit > Sky Replacement works on the sky). Null = a plain Restyle. */
export function layerRegenSky(l, masks) {
  if (!l || l.op !== 'restyle') return null
  if (l.sky && typeof l.sky === 'object') return l.sky
  const m = Array.isArray(masks) && l.area ? masks.find(x => x && x.name === l.area) : null
  return m && Array.isArray(m.components) && m.components.length && m.components.every(k => k && k.kind === 'sky') ? {} : null
}
export const layerNextId = layers => layers.reduce((n, l) => Math.max(n, l.id), 0) + 1
export const layerName = l => l.op === LAYER_CUTOUT ? 'Background removed' : `${LAYER_OP_LABEL[l.op]}${l.prompt ? ` “${l.prompt.length > 28 ? l.prompt.slice(0, 27) + '…' : l.prompt}”` : ''}`
export const layerKey = l => (l.op === LAYER_CUTOUT ? cutoutKey(l) : `${l.edit}|${l.variant}`)
// A layer draws when it is on and its pixels (a patch) or its mask (a cutout) are here.
const drawsNow = (l, patches, w, h) => l.on && (l.op === LAYER_CUTOUT ? Boolean(cutoutAlpha(l, w, h)) : Boolean(patches.get(layerKey(l))))

/**
 * The picture develop sees: the Original with every visible layer drawn over it, bottom first
 * (source-over with the patch's own alpha, 8-bit, the same as a canvas drawImage). A cutout layer
 * multiplies the alpha of everything below it by its mask (Photoshop's layer mask: the picture gets
 * transparency, straight alpha, the colours kept); a patch above it draws over (Porter-Duff over).
 * `patches` maps layerKey -> Uint8ClampedArray RGBA at w x h; a layer without pixels yet is skipped.
 * Returns the Original itself when nothing is drawn (no copy).
 */
export function layersComposite(original, w, h, layers, patches) {
  const shown = layers.filter(l => drawsNow(l, patches, w, h))
  if (!shown.length) return original
  const out = new Uint8ClampedArray(original)
  let opaque = true
  for (const l of shown) {
    if (l.op === LAYER_CUTOUT) { cutoutApply(out, cutoutAlpha(l, w, h)); opaque = false; continue }
    const p = patches.get(layerKey(l))
    if (!p || p.length !== w * h * 4) continue
    for (let i = 0; i < out.length; i += 4) {
      const a = p[i + 3]
      if (!a) continue
      if (a === 255) { out[i] = p[i]; out[i + 1] = p[i + 1]; out[i + 2] = p[i + 2]; out[i + 3] = 255; continue }
      const k = a / 255, j = 1 - k
      if (opaque || out[i + 3] === 255) {
        out[i] = Math.round(p[i] * k + out[i] * j)
        out[i + 1] = Math.round(p[i + 1] * k + out[i + 1] * j)
        out[i + 2] = Math.round(p[i + 2] * k + out[i + 2] * j)
        continue
      }
      const db = out[i + 3] / 255 * j, ao = k + db
      out[i] = Math.round((p[i] * k + out[i] * db) / ao)
      out[i + 1] = Math.round((p[i + 1] * k + out[i + 1] * db) / ao)
      out[i + 2] = Math.round((p[i + 2] * k + out[i + 2] * db) / ao)
      out[i + 3] = Math.round(ao * 255)
    }
  }
  return out
}

/** A stable key for the composite (which layers, which variants, on/off, which pixels arrived). */
export const layersSourceKey = (layers, patches, w = 0, h = 0) => layers.filter(l => drawsNow(l, patches, w, h)).map(layerKey).join(',')
/** True when a cutout layer draws: the picture has transparency. */
export const layersCutout = (layers, w, h) => layers.some(l => l.op === LAYER_CUTOUT && l.on && Boolean(cutoutAlpha(l, w, h)))
