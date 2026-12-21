// Migrated declarations: original text and comments preserved.
import { IMAGE_PRESENTATION, IMAGE_MODEL_FALLBACK } from "../../catalog/image-presentation.js";



// ---------------------------------------------------------------------------
// Film Suite page · Image module (Step 2). Canvas-first layout from the
// approved sketch 002: a controls panel (free prompt first, optional
// templates, sampling, LoRA) beside a result stage that fills its space, one
// summary line with a read-only Details popover, one Keep toggle, other takes
// with click-to-compare, and Vary one setting on the same canvas. All state,
// routes, handlers and the agent bridge come from useImageWorkbench, the same
// hook the classic Image pane runs; this is a second view, not a second
// implementation.
// ---------------------------------------------------------------------------

const FIM_CONTROLS_OPEN_KEY = 'filmSuite.image.controlsOpen'
const FIM_PROMPT_MAX_PX = 132
// WP8 B3: the prompt grows with its text up to FIM_PROMPT_OPEN_PX; a height
// set with the grip (FIM_PROMPT_MIN_PX..FIM_PROMPT_USER_MAX_PX) is remembered.
const FIM_PROMPT_OPEN_PX = 340
const FIM_PROMPT_MIN_PX = 62
const FIM_PROMPT_USER_MAX_PX = 720
const FIM_PROMPT_H_KEY = 'filmSuite.image.promptHeight'
const fimPromptClamp = px => Math.round(Math.min(FIM_PROMPT_USER_MAX_PX, Math.max(FIM_PROMPT_MIN_PX, Number(px) || FIM_PROMPT_MIN_PX)))

// ---------------------------------------------------------------------------
// Model header (masterplan package 2): family · preset · model file, a family
// picker over every family the model layer (POST /models/catalog) knows, the
// health line and the files of the chosen preset. Registered, healthy Image
// variants can be picked; other families retain their visible reason.
// Descriptor targets declare controls/capabilities; legacy presets set values.
// ---------------------------------------------------------------------------
const imageVariantRunnable = variant => Boolean(variant && (variant.suite_targets || []).length && (!variant.health || variant.health.selectable !== false) && (!variant.workflow || (variant.workflow.availability === 'runnable' && (variant.workflow.capabilities?.create || variant.workflow.capabilities?.edit))))
const IMAGE_PRESET_IDS = ['turbo', 'raw']
// Local defaults for a backend without the model layer (before a restart):
// the same files and values this module used before the layer existed.
const IMAGE_FILE_ROLE_LABEL = {
  diffusion_model: 'Model', diffusion_model_unconditional: 'Second model', text_encoder: 'Text encoder', vae: 'VAE',
  vae_video: 'Video VAE', vae_audio: 'Audio VAE', lora: 'LoRA', patch: 'Model patch', prompt_enhancer: 'Prompt enhancer',
  turbo_lora: 'Turbo LoRA', lms_lora: 'LMS LoRA', temporal_lora: 'Time LoRA', latent_upscaler: 'Upscaler', frame_interpolation: 'Frame interpolation'
}
const imageFileRoleLabel = role => IMAGE_FILE_ROLE_LABEL[role] || String(role).replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())
const imageModelFileName = name => String(name || '').replace(/\.(safetensors|gguf|ckpt|pt|pth|bin)$/i, '')

// --- R2: render spec v2 (model file per role, pictures per run, size) -----
const IMAGE_SPEC_V2 = IMAGE_PRESENTATION.spec_schemas.v2
const IMAGE_FILES_KEY = 'filmSuite.image.modelFiles'
const IMAGE_RUN_SIZE_KEY = 'filmSuite.image.runSize'
const IMAGE_FORMATS = ['1:1', '4:5', '3:4', '2:3', '9:16', '16:9', '21:9']
const IMAGE_RUN_SIZE_DEFAULT = { format: '1:1', width: 1024, height: 1024, batch: 1, mp: 1 }
// A5: megapixel targets like pro tools (aspect × megapixels). Only targets the
// catalog's bounds allow are offered; step and limits always come from the catalog.
const IMAGE_MP_TARGETS = [0.5, 1, 1.5, 2, 4]
const MP = 1_048_576
const IMAGE_MP_MIN = 0.05
const IMAGE_MP_MAX = 16
// The v2 part of the builder catalog, used only when it has the documented
// shape (contract: the backend contract §1).
function imageSpecV2(catalog) {
  const v = catalog && catalog.render_spec_v2
  if (!v || typeof v !== 'object' || v.schema !== IMAGE_SPEC_V2 || !v.files || !v.profiles || !v.profiles.turbo || !v.size || !v.batch) return null
  for (const role of Object.keys(v.profiles.turbo.files || {})) if (!Array.isArray(v.files[role])) return null
  return v
}
const imageSnap = (spec, n) => { const s = spec.size; return Math.max(s.min_px, Math.min(s.max_px, Math.round(n / s.step) * s.step)) }
const imageSizeOk = (spec, w, h) => { const s = spec.size; return [w, h].every(n => Number.isInteger(n) && n >= s.min_px && n <= s.max_px && n % s.step === 0) && w * h <= s.max_pixels }
function imageFormatDims(spec, id, mp = 1) {
  const preset = mp === 1 && Array.isArray(spec.aspect_presets) ? spec.aspect_presets.find(item => item && item.id === id) : null
  if (preset && imageSizeOk(spec, preset.width, preset.height)) return { width: preset.width, height: preset.height }
  const [a, b] = id.split(':').map(Number)
  return imageDimsAt(spec, a / b, mp)
}
/** Width × height of aspect `ratio` (w/h) at about `mp` megapixels, inside the catalog bounds. */
function imageDimsAt(spec, ratio, mp) {
  const s = spec.size
  let w = Math.sqrt(mp * MP * ratio), h = w / ratio
  const long = Math.max(w, h)
  if (long > s.max_px) { w *= s.max_px / long; h *= s.max_px / long }
  w = imageSnap(spec, w); h = imageSnap(spec, h)
  while (w * h > s.max_pixels) { if (w >= h) w -= s.step; else h -= s.step }
  return { width: w, height: h }
}
/** E5: the megapixel range this catalog's bounds allow (two decimals). */
const imageMpRange = spec => (spec && spec.size ? { min: Math.ceil(spec.size.min_px * spec.size.min_px / MP * 100) / 100, max: Math.floor(spec.size.max_pixels / MP * 100) / 100 } : { min: 1, max: 1 })
/** The megapixels of a size, two decimals (what the MP field shows). */
const imageMpValue = (w, h) => Math.round(w * h / MP * 100) / 100
/** The most megapixels reachable at aspect `ratio` (the long side and the pixel cap both bound it). */
const imageMpReach = (spec, ratio) => { const r = imageMpRange(spec); const d = imageDimsAt(spec, ratio, r.max); return Math.min(r.max, imageMpValue(d.width, d.height)) }
/** The megapixel targets this catalog's bounds allow. */
const imageMpTargets = spec => (spec && spec.size ? IMAGE_MP_TARGETS.filter(mp => mp * MP <= spec.size.max_pixels && mp * MP >= spec.size.min_px * spec.size.min_px) : [1])
/** The offered target within 3 % of w × h, else null. */
const imageMpOf = (spec, w, h) => imageMpTargets(spec).find(mp => Math.abs(w * h / (mp * MP) - 1) <= 0.03) ?? null
const imageRunSizeRead = raw => {
  const v = raw && typeof raw === 'object' ? raw : {}
  // Any catalog ratio id ("3:2" …) is kept; the catalog decides which exist.
  const format = v.format === 'custom' || (typeof v.format === 'string' && /^\d+:\d+$/.test(v.format)) ? v.format : IMAGE_RUN_SIZE_DEFAULT.format
  const int = (n, lo, hi, d) => (Number.isInteger(n) && n >= lo && n <= hi ? n : d)
  // E5: any megapixel target (a number, not a preset list); the catalog bounds apply at use.
  const mp = typeof v.mp === 'number' && Number.isFinite(v.mp) && v.mp >= IMAGE_MP_MIN && v.mp <= IMAGE_MP_MAX ? Math.round(v.mp * 100) / 100 : IMAGE_RUN_SIZE_DEFAULT.mp
  return { format, width: int(v.width, 16, 8192, 1024), height: int(v.height, 16, 8192, 1024), batch: int(v.batch, 1, 8, 1), mp }
}
// WP4 S1: seed after each run, as ComfyUI control_after_generate. The value
// in the field is the seed the NEXT run uses; the mode is applied after a
// successful submit and is never sent. Saved per owner scope.
const IMAGE_SEED_KEY = 'filmSuite.image.seed'
// WP8 B2: applied styles per owner scope ({ scope: [style, ...] }).
const IMAGE_STYLES_KEY = 'filmSuite.image.styles'
const IMAGE_SEED_MODES = ['fixed', 'increment', 'decrement', 'random']
const IMAGE_SEED_DEFAULT = { seed: 42, mode: 'random' }
// 32-bit seeds: every batch seed stays far inside the backend's 0..2^64-1.
const IMAGE_SEED_RANDOM_MAX = 4_294_967_295
const imageSeedRead = raw => {
  const v = raw && typeof raw === 'object' ? raw : {}
  return { seed: Number.isSafeInteger(v.seed) && v.seed >= 0 ? v.seed : IMAGE_SEED_DEFAULT.seed, mode: IMAGE_SEED_MODES.includes(v.mode) ? v.mode : IMAGE_SEED_DEFAULT.mode }
}
const imageRandomSeed = (not = -1) => {
  const b = new Uint32Array(1)
  for (let i = 0; i < 4; i++) { crypto.getRandomValues(b); if (b[0] !== not) break }
  return b[0]
}
/** The seed after a run of `count` pictures (seed..seed+count-1) in `mode`. */
function imageSeedNext(mode, seed, count = 1) {
  const n = Math.max(1, Math.floor(Number(count)) || 1)
  if (mode === 'increment') return Math.min(Number.MAX_SAFE_INTEGER, seed + n)
  if (mode === 'decrement') return Math.max(0, seed - n)
  if (mode === 'random') return imageRandomSeed(seed)
  return seed
}
/** The preset whose size is exactly w × h, else 'custom'. */
const imageFormatOf = (spec, w, h, mp = 1) => imageFormats(spec).find(id => { const d = imageFormatDims(spec, id, mp); return d.width === w && d.height === h }) || 'custom'
/** A5: the format × megapixel preset that gives exactly w × h, else null. */
function imageSizePreset(spec, w, h) {
  for (const mp of imageMpTargets(spec)) { const format = imageFormatOf(spec, w, h, mp); if (format !== 'custom') return { format, mp } }
  return null
}
/** The formats the catalog offers (render_spec_v2.aspect_presets), in catalog order. */
const imageFormats = spec => (spec && Array.isArray(spec.aspect_presets) && spec.aspect_presets.length ? spec.aspect_presets.map(item => item.id).filter(id => typeof id === 'string') : IMAGE_FORMATS)
function imageRunDims(spec, runSize) {
  if (runSize.format !== 'custom') { const r = imageMpRange(spec); return imageFormatDims(spec, runSize.format, runSize.mp >= r.min && runSize.mp <= r.max ? runSize.mp : 1) }
  let w = imageSnap(spec, runSize.width), h = imageSnap(spec, runSize.height)
  while (w * h > spec.size.max_pixels) { if (w >= h) w -= spec.size.step; else h -= spec.size.step }
  return { width: w, height: h }
}
// Per role: the user's pick when that file is offered and on this PC, else the preset's file.
// WP6 M2: a bare file name, the same rule as krea2_render_spec.custom_file_name_ok.
const IMAGE_CUSTOM_FILE = /^[A-Za-z0-9][A-Za-z0-9 ._+()[\]-]{0,199}\.(?:safetensors|gguf|sft|ckpt|pt|pth|bin)$/
const imageCustomFileOk = name => typeof name === 'string' && IMAGE_CUSTOM_FILE.test(name) && !name.includes('..')
// A file outside the catalog counts only while the engine lists it for the
// role (live = { roles } from /model-files); before that list arrives the
// bare name is sent and the backend checks it against the live list.
const imageLiveHas = (live, role, name) => !live || !live.roles ? null : (live.roles[role] || []).some(item => item.name === name)
function imageEffectiveFiles(spec, profile, choice, live = null) {
  if (!spec) return null
  const defaults = ((spec.profiles[profile] || spec.profiles.turbo) || {}).files || {}
  const out = {}
  for (const [role, name] of Object.entries(defaults)) {
    const picked = choice && choice[role]
    const offered = picked ? (spec.files[role] || []).find(item => item.name === picked) : null
    // w24-models: a picked non-catalog file stays the choice even when the engine no longer lists it; the picker
    // marks it missing and Generate answers model_file_missing naming it (never a silent swap to another file).
    out[role] = offered ? (offered.installed ? picked : name) : picked && imageCustomFileOk(picked) ? picked : name
  }
  return out
}

export const imageTakesAvoid = (specV2, profile) => specV2?.profiles?.[profile]?.negative_allowed ?? (profile === 'raw')
export const imageSpecOnWire = (specV2, spec) => {
  // Older backends require the empty placeholder; stored specs keep it in both cases.
  if (specV2?.omit_unsupported_negative !== true || imageTakesAvoid(specV2, spec.profile)) return spec
  const { negative, ...wire } = spec
  return wire
}

const imageV1Spec = spec => ({ schema: IMAGE_PRESENTATION.spec_schemas.v1, profile: spec.profile, steps: spec.steps, cfg: spec.cfg, sampler: spec.sampler, scheduler: spec.scheduler, negative: spec.negative, seed: spec.seed, width: 1024, height: 1024, batch_size: 1, loras: spec.loras })
const imageIs422 = error => Boolean(error && (error.statusCode === 422 || /^422\b/.test(String(error.message || error))))
const imageMegapixels = (w, h) => (w * h / 1_048_576).toFixed(2) + ' MP'

// A response is used only when it has the documented shape; anything else
// counts as "unavailable" and the local defaults stay in charge.
function parseModelCatalog(payload) {
  if (!payload || typeof payload !== 'object' || payload.schema !== 'studio.model-catalog/1' || !Array.isArray(payload.families)) return null
  for (const family of payload.families) {
    if (!family || typeof family.id !== 'string' || typeof family.label !== 'string' || !Array.isArray(family.variants)) return null
    for (const variant of family.variants) {
      if (!variant || typeof variant.id !== 'string' || typeof variant.label !== 'string' || !Array.isArray(variant.presets)) return null
      if (!variant.files || typeof variant.files !== 'object' || !variant.health || typeof variant.health.state !== 'string') return null
    }
  }
  return payload
}

const imageModelFamily = (modelCatalog, id) => (modelCatalog ? modelCatalog.families.find(family => family.id === id) || null : null)
const imageModelVariant = (modelCatalog, familyId, variantId) => { const family = imageModelFamily(modelCatalog, familyId); return family ? family.variants.find(variant => variant.id === variantId) || null : null }

// The values a preset chip sets. Only keys the Krea 2 render settings take,
// and only values the controls accept; anything else keeps the current value.
function imagePresetValues(modelCatalog, id, builderCatalog) {
  const fallback = (IMAGE_MODEL_FALLBACK[id] || IMAGE_MODEL_FALLBACK.turbo).values
  const variant = imageModelVariant(modelCatalog, IMAGE_PRESENTATION.family.id, id)
  const preset = variant ? variant.presets.find(item => item.id === id) || variant.presets[0] : null
  if (!preset || !preset.values) return { ...fallback }
  const v = preset.values
  const samplers = builderCatalog && builderCatalog.sampling && builderCatalog.sampling.samplers
  const schedulers = builderCatalog && builderCatalog.sampling && builderCatalog.sampling.schedulers
  const out = {}
  if (Number.isInteger(v.steps) && v.steps >= 1 && v.steps <= 100) out.steps = v.steps
  if (typeof v.cfg === 'number' && Number.isFinite(v.cfg) && v.cfg >= 0.1 && v.cfg <= 20) out.cfg = v.cfg
  if (typeof v.sampler === 'string' && (!Array.isArray(samplers) || samplers.includes(v.sampler))) out.sampler = v.sampler
  if (typeof v.scheduler === 'string' && (!Array.isArray(schedulers) || schedulers.includes(v.scheduler))) out.scheduler = v.scheduler
  return out
}

// What the header shows for the chosen preset: names, files and health.
function imageModelView(modelCatalog, state, profile) {
  const presetId = IMAGE_PRESET_IDS.includes(profile) ? profile : 'turbo'
  const local = IMAGE_MODEL_FALLBACK[presetId]
  const family = imageModelFamily(modelCatalog, IMAGE_PRESENTATION.family.id)
  const variant = imageModelVariant(modelCatalog, IMAGE_PRESENTATION.family.id, presetId)
  if (!family || !variant) {
    const files = Object.entries(local.files).map(([role, names]) => ({ role, items: names.map(name => ({ name, present: null })) }))
    // WP3 T4: a short state for the dot's label; the reason is its tooltip.
    const why = state === 'loading' ? 'Checking…' : state === 'old' ? 'Model files not checked: this Hermes version has no model list' : 'Model files not checked: the model list could not be read'
    return { familyLabel: IMAGE_MODEL_FALLBACK.family.label, presetLabel: local.label, fileName: imageModelFileName(local.files.diffusion_model[0]), files,
      health: { state: state === 'loading' ? 'loading' : 'unknown', text: state === 'loading' ? 'Checking…' : 'Not checked', title: why }, fromLayer: false }
  }
  const files = Object.entries(variant.files).map(([role, items]) => ({ role, items: Array.isArray(items) ? items.map(item => ({ name: String(item.name), present: Boolean(item.present) })) : [] }))
  const main = (files.find(entry => entry.role === 'diffusion_model') || files[0] || { items: [] }).items
  const shownFile = (main.find(item => item.present) || main[0] || { name: local.files.diffusion_model[0] }).name
  const h = variant.health
  const missing = (Array.isArray(h.missing_files) ? h.missing_files : []).map(text => String(text).split(' | ').join(' or '))
  const missingParts = Array.isArray(h.missing_classes) ? h.missing_classes.map(text => String(text).split(' | ').join(' or ')) : []
  let health
  // w39-p2-tester item 2: when no engine answers, that is the reason (with the address); missing files follow it.
  const engine = modelCatalog && modelCatalog.engine && typeof modelCatalog.engine === 'object' ? modelCatalog.engine : null
  const engineDown = engine && engine.reachable === false && typeof engine.reason === 'string' && engine.reason.length <= 160 ? engine.reason : ''
  const filesLine = missing.length ? `Missing ${missing.length === 1 ? 'file' : `${missing.length} files`}: ${missing.join(', ')}` : ''
  if (engineDown) health = { state: 'missing', text: engineDown, title: [engineDown, filesLine].filter(Boolean).join(' · '), files: missing }
  else if (h.state === 'ready') health = { state: 'ready', text: 'Ready', title: 'Every file and node of this preset is in place' }
  else if (h.state === 'missing' && missing.length) health = { state: 'missing', text: filesLine, title: `${filesLine}${missingParts.length ? ` · missing nodes: ${missingParts.join(', ')}` : ''}`, files: missing }
  else if (h.state === 'missing') health = { state: 'missing', text: `Missing nodes: ${missingParts.join(', ')}`, title: `Missing nodes: ${missingParts.join(', ')}` }
  else health = { state: 'unchecked', text: 'Not checked', title: 'Files present; nodes are checked when the image engine runs' }
  const presetLabel = (variant.presets.find(item => item.id === presetId) || variant.presets[0] || { label: variant.label }).label
  return { familyLabel: family.label, presetLabel, fileName: imageModelFileName(shownFile), files, health, fromLayer: true }
}

// One row per family for the picker: whether it can be picked now and why not.
function imageFamilyRows(modelCatalog) {
  if (!modelCatalog) return []
  return modelCatalog.families.map(family => {
    const runnable = family.kind === 'image' && family.variants.some(imageVariantRunnable)
    const missing = []
    const missingFor = []
    for (const variant of family.variants) for (const text of (variant.health && Array.isArray(variant.health.missing_files) ? variant.health.missing_files : [])) {
      const shown = String(text).split(' | ').join(' or ')
      if (!missing.includes(shown)) missing.push(shown)
      if (!missingFor.includes(variant.label)) missingFor.push(variant.label)
    }
    const variants = family.variants.map(variant => variant.label).join(' · ')
    let reason
    if (runnable) {
      const later = family.variants.filter(variant => !(Array.isArray(variant.suite_targets) && variant.suite_targets.length)).map(variant => variant.label)
      reason = `Presets ${family.variants.filter(variant => Array.isArray(variant.suite_targets) && variant.suite_targets.length).map(variant => variant.label).join(', ')}${later.length ? ` · ${later.join(', ')}: coming next` : ''}`
    } else if (family.kind === 'video') reason = 'Video model: made on the Video page'
    else {
      // img-models: a model the Suite wires but that never rendered, failed or misses files says so
      // (the catalog's per-target evidence), instead of "coming next".
      const why = family.variants.map(variant => variant.evidence && variant.evidence.availability === 'unavailable' ? variant.evidence.reason : '').find(Boolean)
      reason = why || 'Coming next: not in the Suite'
    }
    // Which variant lacks what: "Ready" in the header and a missing Raw file
    // here must not read as a contradiction.
    const files = missing.length ? `Missing for ${missingFor.join(', ')}: ${missing.slice(0, 2).join(', ')}${missing.length > 2 ? ` +${missing.length - 2} more` : ''}` : family.variants.some(variant => variant.health && variant.health.state === 'unchecked') ? 'Files in place' : 'Files ready'
    // w39-p2-open: a runnable model without a render record is offered; the fact is only its tooltip.
    const note = runnable ? family.variants.map(variant => imageVariantRunnable(variant) && variant.evidence && variant.evidence.state === 'unproven' ? variant.evidence.reason : '').find(Boolean) || '' : ''
    return { id: family.id, label: family.label, kind: family.kind, runnable, reason, note, variants, files, missing, filesTitle: missing.length ? `Missing files: ${missing.join(', ')}` : files }
  })
}

export { imageMpRange, imageMpReach, imageMpValue, imageCustomFileOk, imageDimsAt, imageLiveHas, imageMpOf, imageMpTargets, imageSizePreset, IMAGE_SEED_DEFAULT, IMAGE_SEED_KEY, IMAGE_SEED_MODES, IMAGE_STYLES_KEY, IMAGE_SEED_RANDOM_MAX, imageFormatOf, imageRandomSeed, imageSeedNext, imageSeedRead, imageFormats, FIM_CONTROLS_OPEN_KEY, FIM_PROMPT_H_KEY, FIM_PROMPT_MAX_PX, FIM_PROMPT_OPEN_PX, fimPromptClamp, IMAGE_FILES_KEY, IMAGE_FILE_ROLE_LABEL, IMAGE_FORMATS, IMAGE_MODEL_FALLBACK, IMAGE_PRESET_IDS, imageVariantRunnable, IMAGE_RUN_SIZE_DEFAULT, IMAGE_RUN_SIZE_KEY, IMAGE_SPEC_V2, imageEffectiveFiles, imageFamilyRows, imageFileRoleLabel, imageFormatDims, imageIs422, imageMegapixels, imageModelFamily, imageModelFileName, imageModelVariant, imageModelView, imagePresetValues, imageRunDims, imageRunSizeRead, imageSizeOk, imageSnap, imageSpecV2, imageV1Spec, parseModelCatalog };
