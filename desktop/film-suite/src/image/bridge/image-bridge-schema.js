// Migrated declarations: original text and comments preserved.
import { countPromptWords, joinWithAnd } from "../builder-model/status-poll-limit.js";
import { VARY_MAX_CELLS } from "../vary/vary-max-cells.js";



/* ---------------------------------------------------------------------------
 * Agent bridge for the Image pane
 *
 * Same transport as the Music bridge: the pane posts a bounded, path-free
 * snapshot of what the user sees, polls named actions Hermes queued, applies
 * each through the handler its own control uses, and acknowledges with the
 * result. The pane stays the only place work starts; nothing runs unseen.
 * ------------------------------------------------------------------------- */
const IMAGE_BRIDGE_SCHEMA = 'studio.image-ui-state/1'
const IMAGE_BRIDGE_JOB_STATES = new Set(['queued', 'submitting', 'submitted', 'running', 'ready', 'published', 'failed', 'cancelled', 'quarantined'])
const IMAGE_BRIDGE_JOB_RE = /^imgjob_[0-9a-f]{32}$/
const IMAGE_BRIDGE_REV_RE = /^imgrev_[0-9a-f]{32}$/
const IMAGE_BRIDGE_KEY_RE = /^[a-z0-9_]{1,64}$/
const IMAGE_BRIDGE_SPEC_KEYS = ['profile', 'steps', 'cfg', 'sampler', 'scheduler', 'negative', 'seed', 'width', 'height', 'batch_size', 'loras']
const IMAGE_BRIDGE_NOTE_MS = 4500
// Error texts can carry a location; the agent never needs one.
const bridgeText = (value, max) => String(value == null ? '' : value)
  .replace(/(^|[\s"'(=])(?:[A-Za-z]:[\\/]|\\\\|\/(?:Users|home|tmp|var|mnt)\/)\S*/g, '$1[path]')
  .slice(0, max)
const bridgeJobId = value => (typeof value === 'string' && IMAGE_BRIDGE_JOB_RE.test(value) ? value : null)
// A running or failed edit's line: the page shows it whole (a missing node's reason runs past 300 characters); the
// bridge takes 240 there (image_bridge.py), so the agent's copy is cut, never the whole snapshot refused.
const bridgeEditJob = job => (job ? { ...job, text: bridgeText(job.text, 240) } : job)
const bridgeGenerative = generative => ({ ...generative, job: bridgeEditJob(generative.job) })
const bridgeOutpaint = outpaint => ({ ...outpaint, job: bridgeEditJob(outpaint.job), ...('accept_failed' in outpaint ? { accept_failed: bridgeText(outpaint.accept_failed, 240) } : {}) })
const bridgeSpec = spec => {
  if (!spec || typeof spec !== 'object' || IMAGE_BRIDGE_SPEC_KEYS.some(key => !(key in spec))) return null
  return {
    profile: spec.profile, steps: spec.steps, cfg: spec.cfg, sampler: spec.sampler, scheduler: spec.scheduler,
    negative: spec.profile === 'raw' ? String(spec.negative || '') : '', seed: spec.seed, width: spec.width, height: spec.height,
    batch_size: 1, loras: (Array.isArray(spec.loras) ? spec.loras : []).map(item => ({ file: item.file, strength: item.strength }))
  }
}
const bridgeVaryValue = value => (typeof value === 'number' ? value : String(value).slice(0, 64))

// The palette offers about 30 commands (Edit adds the selection ones); the backend caps at the same number.
const IMAGE_BRIDGE_COMMANDS_MAX = 64

function imageBridgeSnapshot(live) {
  const find = (axis, key) => (live.catalog ? live.catalog.options.find(option => option.axis === axis && option.key === key) : null)
  const tile = axis => {
    const key = live.selections[axis]
    if (typeof key !== 'string' || !IMAGE_BRIDGE_KEY_RE.test(key)) return null
    const option = find(axis, key)
    return { key, label: option ? (option.neutral ? 'None' : option.label).slice(0, 120) : key }
  }
  const vary = live.vary || { running: false, stopping: false, variable: null, values: [], cells: [] }
  const job = live.job
  const jobState = job && typeof job.state === 'string' ? job.state : ''
  return {
    schema: IMAGE_BRIDGE_SCHEMA,
    context_key: String(live.contextKey || 'no-project').slice(0, 160),
    owner_scope: live.ownerScope,
    surface_visible: live.surfaceVisible !== false && (typeof document === 'undefined' || document.visibilityState !== 'hidden'),
    catalog_ready: Boolean(live.catalog),
    mode: live.manualEdit ? 'manual' : 'builder',
    selections: {
      character: tile('character'), shot: tile('shot'), outfit: tile('outfit'), scene: tile('scene'), style: tile('style'),
      lora: live.selectedLoraOptions.map(option => {
        const effective = (live.renderSpec.loras.find(item => item.file === option.file) || {}).strength
        return { key: option.key, label: String(option.label).slice(0, 120), file: option.file, strength: live.loraStrengths[option.key] ?? option.strength, effective_strength: typeof effective === 'number' ? effective : option.strength }
      })
    },
    intent: String(live.intent || '').slice(0, 4000),
    prompt: {
      text: String(live.effectivePrompt || '').slice(0, 20000),
      words: countPromptWords(live.effectivePrompt),
      omitted: live.manualEdit ? [] : live.compiled.omitted.slice(0, 12).map(item => ({ axis: bridgeText(item.axis, 120), option: bridgeText(item.option, 120), reason: bridgeText(item.reason, 120) })),
      warnings: !live.manualEdit && live.compiled.nousGirlWording.length
        ? [`${joinWithAnd(live.compiled.nousGirlWording)} text ${live.compiled.nousGirlWording.length === 1 ? 'is' : 'are'} written for Nous Girl — check wording (she/her, hair) before generating.`]
        : [],
      manual_differs: Boolean(live.manualEdit && live.manualPrompt !== live.compiled.prompt)
    },
    render_spec: bridgeSpec(live.renderSpec),
    busy: Boolean(live.busy || live.running || live.varyRunning),
    generate_enabled: Boolean(live.ownerScope && !live.busy && !live.varyRunning && String(live.effectivePrompt || '').trim()),
    issue: bridgeText(live.issue, 400),
    job: job
      ? {
          job_id: bridgeJobId(job.image_producer_job_id),
          state: IMAGE_BRIDGE_JOB_STATES.has(jobState) ? jobState : 'unknown',
          elapsed_seconds: live.running && live.jobStartedAt ? Math.max(0, Math.round((Date.now() - live.jobStartedAt) / 100) / 10) : null,
          error: job.failure_reason || job.quarantine_reason ? bridgeText(job.failure_reason || job.quarantine_reason, 400) : null
        }
      : null,
    result: job && live.done && bridgeJobId(job.image_producer_job_id)
      ? { job_id: job.image_producer_job_id, render_spec: bridgeSpec(job.render_spec), has_picture: Boolean(live.shownPicture), kept_as: live.keptAs ? String(live.keptAs).slice(0, 120) : null }
      : null,
    vary: {
      running: Boolean(vary.running),
      stopping: Boolean(vary.stopping),
      variable: vary.variable ? { id: vary.variable.id, label: String(vary.variable.label).slice(0, 120) } : null,
      values: (vary.values || []).slice(0, 64).map(bridgeVaryValue),
      cells: (vary.cells || []).slice(0, VARY_MAX_CELLS).map(cell => ({
        label: String(cell.label).slice(0, 160), value: bridgeVaryValue(cell.value), state: cell.state, job_id: bridgeJobId(cell.jobId),
        kept_as: cell.keptAs ? String(cell.keptAs).slice(0, 120) : null, message: cell.message ? bridgeText(cell.message, 400) : null
      }))
    },
    // Develop of the picture open in Edit: the Light, Color, Color Mixer, Grading, Tone Curve, Detail and Effects values. Omitted (not null) without
    // one, so a backend from before the field still accepts every other snapshot.
    ...(live.develop ? { develop: { light: { ...live.develop.light }, ...(live.develop.color ? { color: { ...live.develop.color } } : {}), ...(live.develop.mixer ? { mixer: { ...live.develop.mixer } } : {}), ...(live.develop.grading ? { grading: { ...live.develop.grading } } : {}), ...(live.develop.curve ? { curve: { ...live.develop.curve } } : {}), ...(live.develop.detail ? { detail: { ...live.develop.detail } } : {}), ...(live.develop.effects ? { effects: { ...live.develop.effects } } : {}), neutral: Boolean(live.develop.neutral), ...(live.develop.before ? { before: true } : {}), ...(live.develop.clipping && (live.develop.clipping.shadows || live.develop.clipping.highlights) ? { clipping: { shadows: Boolean(live.develop.clipping.shadows), highlights: Boolean(live.develop.clipping.highlights) } } : {}), ...(live.develop.presets ? { presets: { names: live.develop.presets.presets.map(x => x.name), current: live.develop.presets.current, copied: Boolean(live.develop.presets.copied), ...(live.develop.presets.clipboard && live.develop.presets.clipboard.length ? { clipboard: [...live.develop.presets.clipboard] } : {}), ...(live.develop.presets.preview ? { preview: live.develop.presets.preview } : {}) } } : {}), ...(live.develop.white_balance ? { white_balance: { mode: live.develop.white_balance.mode, picking: Boolean(live.develop.white_balance.picking) } } : {}), ...(live.develop.off && live.develop.off.length ? { off: [...live.develop.off] } : {}), ...(live.develop.histogram ? { histogram: { mean: live.develop.histogram.mean, shadows_clipped: live.develop.histogram.shadows_clipped, highlights_clipped: live.develop.histogram.highlights_clipped } } : {}), history: live.develop.history, ...(live.develop.mode ? { mode: live.develop.mode } : {}), ...(live.develop.masks && live.develop.masks.length ? { masks: live.develop.masks, mask_selected: live.develop.mask_selected == null ? null : live.develop.mask_selected, ...(live.develop.mask_component == null ? {} : { mask_component: live.develop.mask_component }), ...(typeof live.develop.mask_pins === 'boolean' ? { mask_pins: live.develop.mask_pins } : {}), ...(live.develop.mask_overlay ? { mask_overlay: { ...live.develop.mask_overlay } } : {}) } : {}), ...(live.develop.generative ? { generative: bridgeGenerative(live.develop.generative) } : {}), ...(live.develop.crop ? { crop: live.develop.crop } : {}), ...(live.develop.outpaint ? { outpaint: bridgeOutpaint(live.develop.outpaint) } : {}) } } : {}),
    // The canvas view (zoom, visible part 0..1, full view); omitted without a picture on the canvas.
    ...(live.canvas ? { canvas: live.canvas } : {}),
    // Lane panel: seed mode and size of the Generate controls; omitted without the panel (older backends accept the rest).
    ...(live.panel ? { panel: live.panel } : {}),
    // Lane w26-player (HER-089): the model the artist sees and its visible fields; omitted while unknown (older backends).
    ...(live.model ? { model: live.model } : {}),
    // Lane selection: the Edit selection (has, bounds px, area_px, feathered, tool); omitted without a picture in Edit.
    ...(live.edit ? { edit: live.edit } : {}),
    // Lane compare: Compare (two-up / wipe) and Survey (N-up) on the canvas; each omitted while closed.
    ...(live.compare && bridgeJobId(live.compare.a) && bridgeJobId(live.compare.b) ? { compare: { ...live.compare, differs: live.compare.differs && live.compare.differs.map(f => String(f).slice(0, 120)), a_label: bridgeText(live.compare.a_label, 400), b_label: bridgeText(live.compare.b_label, 400) } } : {}),
    ...(live.survey && live.survey.ids.every(bridgeJobId) ? { survey: { ...live.survey, differs: live.survey.differs && live.survey.differs.map(f => String(f).slice(0, 120)), labels: live.survey.labels.map(t => bridgeText(t, 400)) } } : {}),
    // Keys & Palette: Image's rows of Hermes' palette right now (run_command {id} runs one); omitted while Image is hidden.
    ...(live.commands && live.commands.length ? { commands: live.commands.slice(0, IMAGE_BRIDGE_COMMANDS_MAX).map(c => ({ id: String(c.id).slice(0, 64), label: String(c.label).slice(0, 120), enabled: Boolean(c.enabled), why: bridgeText(c.why, 240) || '' })) } : {}),
    // w24-rest HER-016: the reference strip (Create); omitted without a catalog target with reference slots.
    ...(live.references && live.references.length ? { references: live.references.slice(0, 8).map(s => ({ surface: 'create', ...s })) } : {}),
    kept: live.keptRows
      .filter(row => IMAGE_BRIDGE_REV_RE.test(row.revisionId || '') && bridgeJobId(row.jobId))
      .slice(0, 20)
      .map(row => ({ revision_id: row.revisionId, label: String(row.label).slice(0, 120), saved_at: String(row.savedAt || '').slice(0, 40), job_id: row.jobId }))
  }
}

export { IMAGE_BRIDGE_JOB_RE, IMAGE_BRIDGE_JOB_STATES, IMAGE_BRIDGE_KEY_RE, IMAGE_BRIDGE_NOTE_MS, IMAGE_BRIDGE_REV_RE, IMAGE_BRIDGE_SCHEMA, IMAGE_BRIDGE_SPEC_KEYS, bridgeJobId, bridgeSpec, bridgeText, bridgeVaryValue, imageBridgeSnapshot };
