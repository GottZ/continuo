// Stage F3a: useImageState; preserve call position and hook order.
import { IMAGE_PRESENTATION } from "../../../catalog/image-presentation.js";
import { recordImageStep } from "../../history/image-steps.js";
import { projectContextKey } from "../../../project/context/project-state-keys.js";
import { rest } from "../../../shared/api/runtime.js";
import { $imageContextsStale, $shootContext } from "../../../shared/api/state.js";
import { storageGet, storageSet } from "../../../shared/api/storage.js";
import { TAKE_THUMB_PX, takeThumbOr } from "../../../shared/api/take-thumb.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "../../../shared/util/react.js";
import { IMAGE_BUILDER_DEFAULTS, IMAGE_FREE_DEFAULTS, compileKrea2Prompt, imageOwnerScope, imageTileKey } from "../../builder-model/status-poll-limit.js";
import { KEPT_THUMB_LIMIT, KEPT_THUMB_PX, shrinkPicture } from "../../kept/kept-thumb-limit.js";
import { IMAGE_PROMPT_DRAFT_KEY } from "../../edits/prompt-draft-keys.js";
import { IMAGE_FILES_KEY, IMAGE_SEED_KEY, IMAGE_STYLES_KEY, IMAGE_SEED_MODES, imageSeedNext, imageSeedRead, imageSizePreset, imageFormats, IMAGE_RUN_SIZE_KEY, IMAGE_SPEC_V2, imageCustomFileOk, imageEffectiveFiles, imageFormatDims, imageModelFileName, imagePresetValues, imageRunDims, imageRunSizeRead, imageSizeOk, imageSpecV2, imageTakesAvoid, parseModelCatalog } from "../../model/fim-controls-open-key.js";
import { loraShortName } from "../../vary/vary-max-cells.js";
import { loraKeyOf, loraNameOk } from "../../loras/lora-api.js";
import { IMAGE_RUN_STYLES_KEY, IMAGE_STYLES_MAX, runStylesFind, styleItem } from "../../styles/style-api.js";
import { useValue } from "@hermes/plugin-sdk";

const NO_STYLES = []

export function useImageState(ctx) {
  const freePromptFirst = Boolean(ctx.options.freePromptFirst)
  const surfaceVisible = ctx.options.surfaceVisible !== false
  const builderDefaults = freePromptFirst ? IMAGE_FREE_DEFAULTS : IMAGE_BUILDER_DEFAULTS
  // Scroll/focus lookups stay inside this mount: the page and the old pane
  // can be open at once, and each must move only its own nodes.
  const rootRef = useRef(null)
  // The page moves its canvas to the result when a take is opened (by click
  // or by the agent); the classic pane has one scrolling column and needs none.
  const revealRef = useRef(null)
  revealRef.current = typeof ctx.options.onReveal === 'function' ? ctx.options.onReveal : null
  const reveal = view => { if (revealRef.current) revealRef.current(view) }
  const inRoot = selector => (rootRef.current || document).querySelector(selector)
  const context = useValue($shootContext)
  const project = context && context.project ? context.project : null
  const ownerScope = imageOwnerScope(project)
  const contextKey = projectContextKey(project)

  const [prompt, setPrompt] = useState('')
  // p13-img (GEM-043): the typed prompt is a draft per owner scope in plugin storage, like Video's catalog drafts
  // (shoot/parts/use-shoot-catalog.js CATALOG_DRAFTS_KEY): it survives a page switch, a plugin reload and a restart.
  const draftSaved = scope => { const all = storageGet(IMAGE_PROMPT_DRAFT_KEY, null); const d = all && typeof all === 'object' ? all[scope] : null; return d && typeof d === 'object' ? d : null }
  const draftAt = draftSaved(ownerScope)
  const [intent, setIntent] = useState(() => (draftAt && typeof draftAt.intent === 'string' ? draftAt.intent : ''))
  const [catalog, setCatalog] = useState(null)
  const [catalogIssue, setCatalogIssue] = useState('')
  const [selectionsByScope, setSelectionsByScope] = useState({})
  const selections = selectionsByScope[ownerScope] || builderDefaults
  const [manualEdit, setManualEdit] = useState(() => (draftAt && typeof draftAt.manualEdit === 'boolean' ? draftAt.manualEdit : freePromptFirst))
  const [manualPrompt, setManualPrompt] = useState(() => (draftAt && typeof draftAt.manualPrompt === 'string' ? draftAt.manualPrompt : ''))
  const draftScopeRef = useRef(ownerScope)
  useEffect(() => {
    if (draftScopeRef.current !== ownerScope) { // another project: its own draft comes back
      draftScopeRef.current = ownerScope
      const d = draftSaved(ownerScope)
      setIntent(d && typeof d.intent === 'string' ? d.intent : ''); setManualPrompt(d && typeof d.manualPrompt === 'string' ? d.manualPrompt : '')
      setManualEdit(d && typeof d.manualEdit === 'boolean' ? d.manualEdit : freePromptFirst)
      return
    }
    const stored = storageGet(IMAGE_PROMPT_DRAFT_KEY, null)
    const all = { ...(stored && typeof stored === 'object' ? stored : {}) }
    if (!intent && !manualPrompt) { // nothing typed: no draft (and nothing written when there was none)
      if (!(ownerScope in all)) return
      delete all[ownerScope]
    } else all[ownerScope] = { intent: intent.slice(0, 8000), manualPrompt: manualPrompt.slice(0, 8000), manualEdit }
    storageSet(IMAGE_PROMPT_DRAFT_KEY, all)
  }, [ownerScope, intent, manualPrompt, manualEdit])
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const [litAxis, setLitAxis] = useState('')
  const compiled = useMemo(() => compileKrea2Prompt(catalog, selections, intent), [catalog, selections, intent])
  // Style browser (package 6). WP8 B2: an ordered list of styles per owner
  // scope (like LoRAs), kept across restarts. WP5: their text is written into
  // the prompt field (the page does that), so what Generate sends is exactly
  // the prompt; nothing is added here.
  const [stylesByScope, setStylesByScope] = useState(() => {
    const saved = storageGet(IMAGE_STYLES_KEY, null)
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {}
    const out = {}
    for (const [scope, list] of Object.entries(saved)) if (Array.isArray(list)) out[scope] = list.map(styleItem).filter(Boolean).slice(0, IMAGE_STYLES_MAX)
    return out
  })
  const styles = stylesByScope[ownerScope] || NO_STYLES
  const setStyles = useCallback(next => setStylesByScope(current => {
    const list = (typeof next === 'function' ? next(current[ownerScope] || NO_STYLES) : next).map(styleItem).filter(Boolean).slice(0, IMAGE_STYLES_MAX)
    const all = { ...current, [ownerScope]: list }
    if (!list.length) delete all[ownerScope]
    storageSet(IMAGE_STYLES_KEY, all)
    return all
  }), [ownerScope])
  const effectivePrompt = manualEdit ? manualPrompt : compiled.prompt
  // WP4: the page saves seed and seed mode per owner scope and applies the
  // mode after each run; the classic pane keeps one fixed seed as before.
  const seedModes = Boolean(ctx.options.seedModes)
  const seedSaved = scope => imageSeedRead((storageGet(IMAGE_SEED_KEY, null) || {})[scope])
  const [seed, setSeedState] = useState(() => (seedModes ? seedSaved(ownerScope).seed : 42))
  const [seedMode, setSeedModeState] = useState(() => (seedModes ? seedSaved(ownerScope).mode : 'fixed'))
  const seedRef = useRef(seed)
  const seedModeRef = useRef(seedMode)
  const seedScopeRef = useRef(ownerScope)
  const saveSeed = patch => {
    if (!seedModes) return
    const all = { ...(storageGet(IMAGE_SEED_KEY, null) || {}) }
    all[seedScopeRef.current] = { ...imageSeedRead(all[seedScopeRef.current]), ...patch }
    storageSet(IMAGE_SEED_KEY, all)
  }
  // The seed the last run used, while the field only holds its automatic
  // successor: the controls still hold that result (no "settings differ").
  const [seedAdvanced, setSeedAdvanced] = useState(null)
  // P3S-6: after a run (until the hand sets a seed) the field shows the seed of
  // the shown picture, as ComfyUI history and Lightroom metadata do; the next
  // run's seed is held here and named in the field's tooltip.
  const [seedAuto, setSeedAuto] = useState(false)
  const putSeed = n => { seedRef.current = n; setSeedState(n); saveSeed({ seed: n }) }
  const setSeed = useCallback(n => { setSeedAdvanced(null); setSeedAuto(false); putSeed(n) }, [])
  const setSeedMode = useCallback(mode => { if (!IMAGE_SEED_MODES.includes(mode)) return; seedModeRef.current = mode; setSeedModeState(mode); saveSeed({ mode }) }, [])
  useEffect(() => {
    if (!seedModes || seedScopeRef.current === ownerScope) return
    seedScopeRef.current = ownerScope
    const saved = seedSaved(ownerScope)
    seedRef.current = saved.seed; seedModeRef.current = saved.mode
    setSeedState(saved.seed); setSeedModeState(saved.mode); setSeedAdvanced(null); setSeedAuto(false)
  }, [ownerScope])
  // Called once per accepted submit with the number of pictures it made.
  const advanceSeed = useCallback(count => {
    if (!seedModes) return
    const used = seedRef.current
    const next = imageSeedNext(seedModeRef.current, used, count)
    setSeedAdvanced(next === used ? null : { from: used, to: next })
    setSeedAuto(true)
    if (next !== used) putSeed(next)
  }, [])
  const [profile, setProfile] = useState('turbo')
  const profileNowRef = useRef('turbo')
  profileNowRef.current = profile
  const [samplingOpen, setSamplingOpen] = useState(true)
  const [samplingByProfile, setSamplingByProfile] = useState({ turbo: { steps: 8, cfg: 1, sampler: 'euler', scheduler: 'simple', negative: '' }, raw: { steps: 40, cfg: 3.5, sampler: 'euler', scheduler: 'simple', negative: '' } })
  const [loraStrengths, setLoraStrengths] = useState({})
  const sampling = samplingByProfile[profile]
  const setSampling = (key, value) => setSamplingByProfile(current => ({ ...current, [profile]: { ...current[profile], [key]: value } }))
  // WP7: LoRAs outside the catalog (picked in the LoRA browser) and rows
  // switched off (kept in the inspector, not sent). Off rows leave the spec.
  const [customLoras, setCustomLoras] = useState({})
  const [loraOff, setLoraOff] = useState({})
  const addCustomLora = useCallback(row => setCustomLoras(current => (current[row.key] ? current : { ...current, [row.key]: { axis: 'lora', key: row.key, label: String(row.label || row.file).slice(0, 120), file: row.file, strength: typeof row.strength === 'number' ? row.strength : 1, text: '', triggers: Array.isArray(row.triggers) ? row.triggers.slice(0, 8) : [], custom: true } })), [])
  // WP8 B2: LoRAs are reorderable; the list order is the render_spec order.
  const reorderLoras = useCallback(keys => setSelectionsByScope(current => {
    const base = current[ownerScope] || builderDefaults
    const now = Array.isArray(base.loras) ? base.loras : []
    if (keys.length !== now.length || !keys.every(key => now.includes(key))) return current
    return { ...current, [ownerScope]: { ...base, loras: keys.slice() } }
  }), [ownerScope, builderDefaults])
  const toggleLoraOff = useCallback(key => setLoraOff(current => { const next = { ...current }; if (next[key]) delete next[key]; else next[key] = true; return next }), [])
  const pickedLoraOptions = (Array.isArray(selections.loras) ? selections.loras : []).map(key => (catalog && catalog.options.find(option => option.axis === 'lora' && option.key === imageTileKey(catalog, 'lora', key))) || customLoras[key]).filter(Boolean)
  const selectedLoraOptions = pickedLoraOptions.filter(option => !loraOff[option.key])
  // R2: render spec v2 (one model file per role, pictures per run, size).
  // The catalog says whether the running backend takes it; a backend before
  // the restart has no render_spec_v2 and keeps getting the v1 spec.
  const [specV2Off, setSpecV2Off] = useState(false)
  const specV2Offered = imageSpecV2(catalog)
  const specV2 = specV2Off ? null : specV2Offered
  const [fileChoices, setFileChoicesState] = useState(() => { const saved = storageGet(IMAGE_FILES_KEY, null); return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {} })
  const setFileChoice = useCallback((prof, role, name) => setFileChoicesState(current => {
    const mine = { ...(current[prof] || {}) }
    if (name) mine[role] = name; else delete mine[role]
    const next = { ...current, [prof]: mine }
    if (!Object.keys(mine).length || role === null) delete next[prof]
    storageSet(IMAGE_FILES_KEY, next)
    return next
  }), [])
  // WP6 M2: every file the image engine lists per role (read on demand, Refresh re-reads).
  const [liveFiles, setLiveFiles] = useState(null)
  const loadLiveFiles = useCallback(async refresh => {
    setLiveFiles(current => ({ ...(current || {}), loading: true }))
    try {
      const payload = await rest('/projects/image-producer/model-files', { method: 'POST', body: { schema: 'studio.image-producer-operation/1', kind: 'image_producer_model_files', refresh: Boolean(refresh) }, timeoutMs: 30_000 })
      // w24-models: with the engine down the backend answers the files in ComfyUI's folders (local) instead.
      setLiveFiles(payload && payload.state === 'ready' && payload.roles && typeof payload.roles === 'object' ? { state: 'ready', roles: payload.roles }
        : { state: 'unreachable', roles: payload && payload.local && typeof payload.local === 'object' ? payload.local : null })
    } catch {
      setLiveFiles({ state: 'unreachable', roles: null })
    }
  }, [])
  const effectiveFiles = imageEffectiveFiles(specV2, profile, fileChoices[profile], liveFiles)
  const [runSize, setRunSizeState] = useState(() => imageRunSizeRead(storageGet(IMAGE_RUN_SIZE_KEY, null)))
  const setRunSize = useCallback(patch => setRunSizeState(current => { const next = imageRunSizeRead({ ...current, ...patch }); storageSet(IMAGE_RUN_SIZE_KEY, next); return next }), [])
  const sizeNow = specV2 ? imageRunDims(specV2, runSize) : { width: 1024, height: 1024 }
  const loraSpecNow = selectedLoraOptions.map(option => ({ file: option.file, strength: Number(((loraStrengths[option.key] ?? option.strength) * (profile === 'raw' ? 0.6 : 1)).toFixed(3)) }))
  const renderSpec = specV2
    ? { schema: IMAGE_SPEC_V2, profile, ...sampling, negative: imageTakesAvoid(specV2, profile) ? sampling.negative : '', seed, width: sizeNow.width, height: sizeNow.height, batch_size: runSize.batch, batch_index: 0, loras: loraSpecNow, files: effectiveFiles }
    : { schema: IMAGE_PRESENTATION.spec_schemas.v1, profile, ...sampling, seed, width: 1024, height: 1024, batch_size: 1, loras: loraSpecNow }
  // The other pictures of a run (v2, batch > 1): picture 0 is `job` and is
  // followed as before; the rest are polled here, one picture per job.
  const [runJobs, setRunJobsState] = useState([])
  const runJobsRef = useRef([])
  const setRunJobs = next => { runJobsRef.current = typeof next === 'function' ? next(runJobsRef.current) : next; setRunJobsState(runJobsRef.current) }
  const runFollowRef = useRef('')
  const runPollRef = useRef(null)
  const stopRun = () => { runFollowRef.current = ''; if (runPollRef.current) { clearTimeout(runPollRef.current); runPollRef.current = null } }
  const [imageBasis, setImageBasis] = useState(null)
  const [job, setJob] = useState(null)
  const [issue, setIssue] = useState('')
  const [busy, setBusy] = useState(false)
  const [varyRunning, setVaryRunning] = useState(false)
  const operationRef = useRef('')
  const pollRef = useRef(null)
  const [picture, setPicture] = useState(null)
  const pictureJobRef = useRef('')
  const pictureRetryRef = useRef({})
  const catalogRequestRef = useRef(0)

  useEffect(() => {
    const requestId = ++catalogRequestRef.current
    let cancelled = false
    ;(async () => {
      try {
        const payload = await rest('/projects/image-producer/catalog', {
          method: 'POST',
          body: { schema: 'studio.image-producer-operation/1', kind: 'image_producer_catalog' },
          timeoutMs: 30_000
        })
        if (cancelled || catalogRequestRef.current !== requestId) return
        if (!payload || payload.error || !Array.isArray(payload.options)) throw new Error(IMAGE_PRESENTATION.messages.unavailable)
        setCatalog(payload)
        setCatalogIssue('')
      } catch (error) {
        if (!cancelled && catalogRequestRef.current === requestId) setCatalogIssue(String((error && error.message) || error))
      }
    })()
    return () => { cancelled = true; catalogRequestRef.current += 1 }
  }, [])

  // The model layer: families, variants, file names and their health. A
  // backend before the restart has no such route (404): the header then shows
  // the Krea 2 defaults this module always used and every control keeps working.
  const [modelCatalog, setModelCatalog] = useState(null)
  const [modelCatalogState, setModelCatalogState] = useState('loading')
  const [modelCheckN, setModelCheckN] = useState(0)
  // w39-p2-tester2 item 1: the catalog was read once per mount, so a first answer ("in place") stayed after the
  // engine or its file list changed. Coming back to the window re-reads it quietly (no "Checking…", the last answer
  // stays until the new one arrives; a failed re-read keeps it).
  const [modelQuietN, setModelQuietN] = useState(0)
  const modelReadAtRef = useRef(0)
  useEffect(() => {
    let cancelled = false
    const quiet = modelQuietN > 0 && modelReadAtRef.current > 0
    if (!quiet) setModelCatalogState('loading')
    ;(async () => {
      try {
        const payload = await rest('/models/catalog', { method: 'POST', body: {}, timeoutMs: 45_000 })
        if (cancelled) return
        const parsed = parseModelCatalog(payload)
        if (!parsed) throw new Error('The model list is unavailable.')
        modelReadAtRef.current = Date.now()
        setModelCatalog(parsed)
        setModelCatalogState('ok')
      } catch (error) {
        if (cancelled || quiet) return
        const text = String((error && error.message) || error)
        setModelCatalogState((error && error.statusCode === 404) || /^404\b/.test(text) ? 'old' : 'failed')
      }
    })()
    return () => { cancelled = true }
  }, [modelCheckN, modelQuietN])
  useEffect(() => {
    const again = () => { if (document.visibilityState !== 'hidden' && modelReadAtRef.current && Date.now() - modelReadAtRef.current > 3000) setModelQuietN(n => n + 1) }
    window.addEventListener('focus', again)
    document.addEventListener('visibilitychange', again)
    return () => { window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again) }
  }, [])
  const recheckModels = useCallback(() => setModelCheckN(n => n + 1), [])
  // A preset sets values only (steps, CFG, sampler, scheduler); the model
  // file follows the preset's variant. Values come from the model layer,
  // or from the local defaults when it is unavailable.
  const applyPreset = useCallback(id => {
    if (id !== 'turbo' && id !== 'raw') return null
    const values = imagePresetValues(modelCatalog, id, catalog)
    if (id !== profileNowRef.current) recordImageStep(ownerScope, 'artist', `Preset · ${id === 'raw' ? 'Raw' : 'Turbo'}`, { kind: 'settings' }) // w25-imgfix item 3: the hand's step
    setProfile(id)
    setSamplingByProfile(current => ({ ...current, [id]: { ...current[id], ...values } }))
    return values
  }, [modelCatalog, catalog, ownerScope])

  const [keepName, setKeepName] = useState('')
  const [keeping, setKeeping] = useState(false)
  const [keptAs, setKeptAs] = useState('')
  const [opened, setOpened] = useState(null)
  const [openedPicture, setOpenedPicture] = useState(null)
  const [thumbs, setThumbs] = useState({})
  const [contexts, setContexts] = useState([])
  const [loadingContexts, setLoadingContexts] = useState(false)
  // Lane w24-models item 3: the project opened although Image could not come up; Image names its own state.
  const image = context?.modules?.image
  const moduleState = typeof image?.message === 'string' ? image : null
  const listedUnreadable = ctx.options.jobsImageUnreadable
  // Undefined means no usable jobs read; null is a successful read with nothing set aside.
  const savedJobs = listedUnreadable === undefined ? image?.unreadable_jobs?.jobs : listedUnreadable?.jobs
  let savedJobsNotice = null
  if (image?.state !== 'unavailable' && Array.isArray(savedJobs) && savedJobs.length) {
    // The backend can cap the list before filtering it to this project, so no exact total is known.
    savedJobsNotice = savedJobs.every(job => job?.reason_code === 'job-schema')
      ? { text: 'Some saved pictures need a newer Continuo', why: 'A newer version saved them. They are kept unchanged.' }
      : { text: 'Some saved pictures cannot be shown', why: 'This version does not know how they were made. They are kept unchanged.' }
  }

  // Read the project's saved revisions so the pane can offer to continue from
  // one. This is a read: it starts no work and costs nothing.
  const reloadContexts = useCallback(async () => {
    if (!ownerScope) {
      setContexts([])
      return
    }
    setLoadingContexts(true)
    try {
      const payload = await rest('/projects/image-producer/contexts', {
        method: 'POST',
        body: {
          schema: 'studio.image-producer-operation/1',
          kind: 'image_producer_contexts',
          owner_scope: ownerScope
        },
        timeoutMs: 30_000
      })
      if (payload && payload.error) {
        setIssue(payload.error.message || 'Could not read image contexts')
        setContexts([])
        return
      }
      setContexts(Array.isArray(payload && payload.contexts) ? payload.contexts : [])
    } catch (error) {
      setIssue(String((error && error.message) || error))
    } finally {
      setLoadingContexts(false)
    }
  }, [ownerScope])

  useEffect(() => {
    void reloadContexts()
  }, [reloadContexts])
  // A keep made on the Media screen: read the kept pictures again.
  const contextsStale = useValue($imageContextsStale)
  useEffect(() => {
    if (contextsStale) void reloadContexts()
  }, [contextsStale])

  // Flatten to the choices a generation actually needs: one saved revision.
  const basisChoices = useMemo(() => {
    const rows = []
    for (const context of contexts) {
      for (const work of context.works || []) {
        for (const revision of work.saved_revisions || []) {
          rows.push({
            key: `${context.context_id}/${work.work_id}/${revision.revision_id}`,
            label: work.title || work.work_id,
            savedAt: revision.saved_at || '',
            context_id: context.context_id,
            work_id: work.work_id,
            revision_id: revision.revision_id
          })
        }
      }
    }
    return rows
  }, [contexts])

  // Kept pictures, newest first. Only revisions that carry a picture are
  // shown here; the backend names the run that made it, never a file.
  const keptRows = useMemo(() => {
    const rows = []
    for (const context of contexts) {
      for (const work of context.works || []) {
        for (const revision of work.saved_revisions || []) {
          if (!revision.image_producer_job_id) continue
          rows.push({
            key: `${context.context_id}/${work.work_id}/${revision.revision_id}`,
            label: work.title || 'Untitled',
            savedAt: revision.saved_at || '',
            jobId: revision.image_producer_job_id,
            revisionId: revision.revision_id,
            prompt: revision.prompt || '',
            ...(Object.hasOwn(revision, 'sent_prompt') ? { sent_prompt: revision.sent_prompt } : {}),
            seed: typeof revision.seed === 'number' ? revision.seed : null,
            width: revision.width,
            height: revision.height,
            render_spec: revision.render_spec
          })
        }
      }
    }
    rows.sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0))
    return rows
  }, [contexts])

  // jobId -> kept name for every picture the project holds. Every surface
  // (result, Vary cells, takes, filmstrip) reads kept state from here as well
  // as from its own click, so the same picture never shows two states.
  const keptJobs = useMemo(() => {
    const map = {}
    for (const row of keptRows) if (!map[row.jobId]) map[row.jobId] = row.label
    return map
  }, [keptRows])

  const fetchPicture = useCallback(async jobId => {
    const payload = await rest('/projects/image-producer/picture', {
      method: 'POST',
      body: {
        schema: 'studio.image-producer-operation/1',
        kind: 'image_producer_picture',
        owner_scope: ownerScope,
        image_producer_job_id: jobId
      },
      timeoutMs: 60_000
    })
    if (!payload || payload.error || typeof payload.data_base64 !== 'string') {
      throw new Error((payload && payload.error && payload.error.message) || 'The picture could not be loaded.')
    }
    return {
      jobId,
      src: `data:${payload.mime_type || 'image/png'};base64,${payload.data_base64}`,
      width: payload.width,
      height: payload.height
    }
  }, [ownerScope])

  // Thumbnails: the backend's kept preview (a few KB, shared with Media); only
  // without one is the full picture read and shrunk here. The full picture is
  // otherwise read only when one is opened, so a long list costs little memory.
  // A list that moved on aborts: no pending preview is asked for again and no
  // full picture is read after the preview request it was waiting for.
  useEffect(() => {
    let cancelled = false
    const moved = typeof AbortController === 'function' ? new AbortController() : null
    const missing = keptRows.filter(row => !thumbs[row.jobId]).slice(0, KEPT_THUMB_LIMIT)
    if (!missing.length) return undefined
    ;(async () => {
      for (const row of missing) {
        if (cancelled) return
        try {
          const small = await takeThumbOr(rest, ownerScope, row.jobId, TAKE_THUMB_PX,
            async () => shrinkPicture((await fetchPicture(row.jobId)).src, KEPT_THUMB_PX), moved && moved.signal)
          if (!cancelled) setThumbs(current => ({ ...current, [row.jobId]: small }))
        } catch {
          if (!cancelled) setThumbs(current => ({ ...current, [row.jobId]: 'missing' }))
        }
      }
    })()
    return () => {
      cancelled = true
      if (moved) moved.abort()
    }
  }, [keptRows, thumbs, fetchPicture])

  const openKept = useCallback(async row => {
    reveal('result')
    setOpened(row)
    setOpenedPicture(null)
    try {
      setOpenedPicture(await fetchPicture(row.jobId))
    } catch (error) {
      setIssue(String((error && error.message) || error))
    }
  }, [fetchPicture])

  const continueFrom = useCallback(row => {
    const choice = basisChoices.find(item => item.key === row.key) || null
    setImageBasis(choice)
    setIntent(row.prompt)
    setPrompt(row.prompt)
    setManualPrompt(row.prompt)
    setManualEdit(true)
    if (row.seed !== null) setSeed(row.seed)
    setOpened(null)
    setOpenedPicture(null)
    ctx.stopFollowing()
    operationRef.current = ''
    pictureJobRef.current = ''
    setPicture(null)
    setJob(null)
    setKeptAs('')
  }, [basisChoices])

  // "Use these settings": put a picture's prompt, seed and full render_spec
  // back into the controls. It does not continue from the picture (no basis)
  // and starts nothing. What the record does not hold is named, not guessed.
  const [restoreNote, setRestoreNote] = useState(null)
  // WP3 T9: the restore toast offers Undo; it puts back what the controls held.
  const controlsNowRef = useRef(null)
  controlsNowRef.current = { manualPrompt, manualEdit, seed, runSize, fileChoices, profile, samplingByProfile, selectionsByScope, loraStrengths, stylesByScope, customLoras, loraOff }
  const restoreSettings = useCallback((source, label) => {
    const prev = controlsNowRef.current
    const undo = () => {
      setManualPrompt(prev.manualPrompt); setManualEdit(prev.manualEdit); setSeed(prev.seed); setRunSize(prev.runSize)
      setFileChoicesState(prev.fileChoices); storageSet(IMAGE_FILES_KEY, prev.fileChoices)
      setProfile(prev.profile); setSamplingByProfile(prev.samplingByProfile); setSelectionsByScope(prev.selectionsByScope)
      setLoraStrengths(prev.loraStrengths); setStylesByScope(prev.stylesByScope); storageSet(IMAGE_STYLES_KEY, prev.stylesByScope); setCustomLoras(prev.customLoras); setLoraOff(prev.loraOff)
      setRestoreNote(null)
    }
    const restored = []
    const notRecorded = []
    const notApplied = []
    const text = String(source.prompt || '').trim()
    if (text) {
      // WP5: the recorded prompt is restored literally; it already holds any
      // style text. The style stays linked only while its text is in it.
      setManualPrompt(text)
      setManualEdit(true)
      restored.push('prompt')
      // E8: the style list this prompt was sent with comes back with it, so
      // its blocks are styles again (on, off and order as they were).
      const usedStyles = runStylesFind(storageGet(IMAGE_RUN_STYLES_KEY, null), text)
      if (usedStyles) {
        setStylesByScope(current => {
          const all = { ...current, [ownerScope]: usedStyles }
          storageSet(IMAGE_STYLES_KEY, all)
          return all
        })
        const n = usedStyles.filter(item => item.on).length
        restored.push(`${n} style${n === 1 ? '' : 's'}`)
      }
    } else notRecorded.push('prompt')
    const spec = source.render_spec && typeof source.render_spec === 'object' ? source.render_spec : null
    const seedValue = spec && Number.isInteger(spec.seed) ? spec.seed : source.seed
    if (Number.isInteger(seedValue)) { setSeed(seedValue); restored.push(`seed ${seedValue}`) } else notRecorded.push('seed')
    const width = spec ? spec.width : source.width
    const height = spec ? spec.height : source.height
    if (width && height && specV2 && imageSizeOk(specV2, width, height)) {
      const preset = imageSizePreset(specV2, width, height)
      setRunSize(preset ? { format: preset.format, mp: preset.mp } : { format: 'custom', width, height })
      restored.push(`${width} × ${height}`)
    } else if (width && height && (width !== 1024 || height !== 1024)) notApplied.push(`size ${width} × ${height}`)
    else if (width && height) restored.push('1024 × 1024')
    if (spec && spec.files && typeof spec.files === 'object' && specV2 && (spec.profile === 'turbo' || spec.profile === 'raw')) {
      const defaults = (specV2.profiles[spec.profile] || {}).files || {}
      for (const [role, name] of Object.entries(spec.files)) {
        const offered = (specV2.files[role] || []).find(item => item.name === name)
        // WP6 M2: a recorded non-catalog file comes back as the choice; the backend checks it at submit.
        if (offered ? !offered.installed : !imageCustomFileOk(name)) { notApplied.push(`model file ${imageModelFileName(name)} (missing)`); continue }
        setFileChoice(spec.profile, role, name === defaults[role] ? null : name)
      }
      restored.push(`model file ${imageModelFileName(spec.files.diffusion_model)}`)
    }
    if (spec && (spec.profile === 'turbo' || spec.profile === 'raw')) {
      const prof = spec.profile
      setProfile(prof)
      setSamplingByProfile(current => ({ ...current, [prof]: { steps: spec.steps, cfg: spec.cfg, sampler: spec.sampler, scheduler: spec.scheduler, negative: prof === 'raw' ? String(spec.negative || '') : '' } }))
      restored.push(`${prof === 'raw' ? 'Raw' : 'Turbo'} · ${spec.steps} steps · CFG ${spec.cfg} · ${spec.sampler} / ${spec.scheduler}` + (prof === 'raw' ? (spec.negative ? ' · negative' : ' · negative empty') : ''))
      const keys = []
      const strengths = {}
      const custom = {}
      for (const item of Array.isArray(spec.loras) ? spec.loras : []) {
        let option = catalog && catalog.options.find(o => o.axis === 'lora' && o.file === item.file)
        // WP7: a recorded LoRA outside the catalog comes back as an added row; the backend checks it at submit.
        if (!option && loraNameOk(item.file)) { option = { key: loraKeyOf(item.file), label: loraShortName(item.file), file: item.file, strength: 1 }; custom[option.key] = { axis: 'lora', ...option, text: '', triggers: [], custom: true } }
        if (!option) { notApplied.push(`LoRA ${loraShortName(item.file)} (invalid file name)`); continue }
        keys.push(option.key)
        // The spec holds the effective strength; Raw applied ×0.6 to the card value.
        strengths[option.key] = Number((prof === 'raw' ? item.strength / 0.6 : item.strength).toFixed(3))
      }
      setSelectionsByScope(current => ({ ...current, [ownerScope]: { ...(current[ownerScope] || builderDefaults), loras: keys } }))
      setLoraStrengths(current => ({ ...current, ...strengths }))
      setCustomLoras(current => ({ ...current, ...custom }))
      setLoraOff({})
      restored.push(keys.length ? `${keys.length} LoRA${keys.length === 1 ? '' : 's'} with strengths` : 'no LoRA')
    } else {
      notRecorded.push('sampling', 'LoRAs')
    }
    const note = { label, restored, notRecorded, notApplied, undo, at: Date.now() }
    setRestoreNote(note)
    operationRef.current = ''
    requestAnimationFrame(() => {
      const body = inRoot('[data-testid="image-workbench-body"]')
      if (body) body.scrollTop = 0
    })
    return note
  }, [catalog, ownerScope])

  // Never choose silently. Starting fresh is the default; continuing from a
  // saved revision is a deliberate act.
  useEffect(() => {
    setImageBasis(current =>
      current && basisChoices.some(choice => choice.key === current.key) ? current : null
    )
  }, [basisChoices])

  // A context switch must not leave a poll running against the old project.
  useEffect(() => {
    setJob(null)
    setIssue('')
    setImageBasis(null)
    setOpened(null)
    setOpenedPicture(null)
    setThumbs({})
    stopRun()
    setRunJobs([])
    setKeptAs('')
    operationRef.current = ''
    return () => {
      if (pollRef.current) {
        clearTimeout(pollRef.current)
        pollRef.current = null
      }
    }
  }, [contextKey])
  // w24-models item 4: a shown recipe naming a file outside the catalog reads the file list once, so its Info line
  // can mark the file when this PC cannot load it.
  useEffect(() => {
    const spec = (job && job.render_spec) || (opened && opened.render_spec) || null
    const files = spec && spec.files && typeof spec.files === 'object' ? Object.entries(spec.files) : []
    const outside = specV2 && files.some(([role, name]) => !(specV2.files[role] || []).some(item => item.name === name))
    if (outside && !liveFiles) loadLiveFiles(false)
  }, [job && job.render_spec, opened && opened.render_spec, Boolean(specV2)])
  // Declared after the context-switch reset so the named state survives it.
  useEffect(() => { if (moduleState) setIssue(moduleState.message) }, [moduleState && moduleState.code, contextKey])
  return {
  freePromptFirst, surfaceVisible, builderDefaults, rootRef,
  reveal, inRoot, project, ownerScope,
  contextKey, prompt, setPrompt, intent,
  setIntent, catalog, catalogIssue, setSelectionsByScope,
  selections, manualEdit, setManualEdit, manualPrompt,
  setManualPrompt, copiedPrompt, setCopiedPrompt, litAxis,
  setLitAxis, compiled, effectivePrompt, seed,
  setSeed, seedMode, setSeedMode, advanceSeed, seedAdvanced, seedAuto, profile, setProfile, samplingOpen,
  setSamplingOpen, samplingByProfile, setSamplingByProfile, loraStrengths,
  setLoraStrengths, sampling, setSampling, selectedLoraOptions, pickedLoraOptions, addCustomLora, loraOff, toggleLoraOff, reorderLoras,
  specV2Off, setSpecV2Off, specV2Offered, specV2,
  fileChoices, setFileChoice, effectiveFiles, liveFiles, loadLiveFiles, runSize,
  setRunSize, sizeNow, renderSpec, runJobs,
  runJobsRef, setRunJobs, runFollowRef, runPollRef,
  stopRun, imageBasis, setImageBasis, job,
  setJob, issue, setIssue, busy, savedJobsNotice,
  setBusy, varyRunning, setVaryRunning, operationRef,
  pollRef, picture, setPicture, pictureJobRef,
  pictureRetryRef, modelCatalog, modelCatalogState, recheckModels,
  applyPreset, keepName, setKeepName, keeping,
  setKeeping, keptAs, setKeptAs, opened,
  setOpened, openedPicture, setOpenedPicture, thumbs,
  loadingContexts, reloadContexts, basisChoices, keptRows,
  keptJobs, fetchPicture, openKept, continueFrom,
  restoreNote, setRestoreNote, restoreSettings,
  styles, setStyles
  };
}
