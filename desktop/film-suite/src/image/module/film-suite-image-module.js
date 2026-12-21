import { ImageTargetControls, ImageTargetMedia, refsSummary } from "../components/image-target-controls.js";
import { EmptySurface, FieldRow, GenerateButton, InspectorFooter, RunsOnChip, SideSheetHeader } from "../../shared/ui/components/workstation.js";
import { useImageSelection } from "./parts/use-image-selection.js";
import { useImageEditWorkspace } from "./parts/use-image-edit-workspace.js";
import { useImageCanvas } from "./parts/use-image-canvas.js";
import { stageAfterCancel } from "./image-stage-state.js";
import { IMAGE_MODULE_CSS } from "./image-module-css.js";
import { usePromptBlocks } from "./parts/use-prompt-blocks.js";
// Migrated declarations: original text and comments preserved.
import { IMAGE_PRESENTATION } from "../../catalog/image-presentation.js";
import { useMediaFeed } from "../../media/feed/normalize-media-item.js";
import { filmSuiteJobsQuery, normalizeListedJob, useNow } from "../../page/jobs/film-suite-path.js";
import { useImageStepsPanel, useSettingsUndo } from "../history/image-history-ui.js";
import { elapsedClock } from "../../shared/api/jobs/normalize-status.js";

import { $imageOpenRequest, $keptImageJobs, $mediaFeedStale, $shootContext } from "../../shared/api/state.js";
import { storageGet, storageSet } from "../../shared/api/storage.js";
import { FwIcon } from "../../shared/ui/icons.js";
import { FwButton, FwSection, FwSectionColumn, FwSeg, FwTabs, fimNumberText } from "../../shared/ui/primitives/slider.js";
import { IS_MAC } from "../../shared/util/constants.js";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "../../shared/util/react.js";
import { FW_DOCK_KEY, FW_DOCK_W_KEY, FW_INSP_KEY, FimKeepToggle, FimModelHeader, fimAutoName, fimSpecDiff } from "../components/fim-model-header.js";
import { PaneSplitters, useFrameWidth, usePaneWidths } from "../../shared/ui/components/panes.js";
import { FW_TOOLS, IMAGE_INSP_TABS } from "../edit-stage/fw-edit-stage.js";
import { ImageTakesStrip, imageSessionTakes } from "./image-g1.js";
import { FwZoomMenu, NAV_STEP, navWheelFactor, navWheelPan, navZoomKey } from "../canvas-nav/canvas-nav.js";
import { useCanvasView } from "../canvas-nav/canvas-view.js";
import { $recentCurrent } from "../recent/recent-strip.js";
import { ImageZoomGroup } from "./parts/image-zoom-group.js";
import { TargetBatchPicker, TargetLoraSection, targetLoraAdd } from "../output/target-run.js";

import { liveWhy, useLivePreview } from "../live-preview/live-poll-ms.js";
import { useRunningJobWatch } from "../../shared/api/plugin-events.js";
import { FIM_CONTROLS_OPEN_KEY, FIM_PROMPT_H_KEY, FIM_PROMPT_OPEN_PX, fimPromptClamp, imageFormats, imageModelVariant, imageModelView } from "../model/fim-controls-open-key.js";
import { VaryOneSetting } from "../vary/vary-max-cells.js";
import { useImageWorkbench } from "../workbench/use-image-workbench.js";
import { StyleBrowser, StyleSection } from "../styles/style-browser.js";
import { prefetchStyles } from "../styles/style-api.js";
import { LoraBrowser, LoraRows, useLoraLibrary } from "../loras/lora-browser.js";
import { useLoraTriggerText } from "../loras/lora-trigger-text.js";
import { LORA_MAX } from "../loras/lora-api.js";
import { generationRows, generationSize } from "../panel/generation-panel.js";
import { useCompareSurface } from "../compare/use-compare-surface.js";
import { keepEditOnOpen } from "../entry/keep-edit-on-open.js";
import { ImageDocHead } from "./image-doc-head.js";
import { useFrameContext, useFrameReferencePlacement, useRestoreRequest } from "../entry/frame-request.js";
import { useImageImport } from "../import/use-image-import.js";
import { contributeImageCommands, imageCommandList, runImageCommand } from "./image-palette.js";
import { imageCommands } from "./image-commands.js";
import { hostClaimed, watchHostKeys } from "../../shared/util/host-keys.js";
import { cn, useQuery, useValue } from "@hermes/plugin-sdk";
import { jsx, jsxs } from "react/jsx-runtime";
import { dependencyWaiting } from "../../shared/api/dependencies.js";


// Board E19 / G1: the inspector is 300 px wide. Before w3 it was 288 px only from a 1800 px module (256 below):
// the 256 px Media column put the module under that edge at 1920 px, and at 256 px the File row, the Crop
// rotate row and the Grading tabs no longer fit. The canvas share (panes.js) still clamps it in a small window.
const IMAGE_INSP_W = 300
// The ledger's target of an imported picture (generation/image_import.py): no render, so no run time.
const IMAGE_IMPORT_TARGET = 'filmsuite-import-v1'

function FilmSuiteImageModule({ visible, jobsImageUnreadable, onOpenLarge, onOpenMedia, onOpenJobs, onWakeShoot }) {
  const [view, setView] = useState('result')
  const [compare, setCompare] = useState(null)
  const w = useImageWorkbench({ freePromptFirst: true, noTemplates: true, seedModes: true, surfaceVisible: visible, jobsImageUnreadable, onReveal: next => { setView(current => keepEditOnOpen(current, next)); setCompare(null) } })
  const {
    project, catalog, catalogIssue, manualEdit, manualPrompt, setManualPrompt, intent, setIntent, effectivePrompt,
    seed, setSeed, profile, sampling, setSampling, loraStrengths, setLoraStrengths, selectedLoraOptions, renderSpec,
    job, issue, busy, varyRunning, setVaryRunning, keeping, keptAs, opened, setOpened, openedPicture, setOpenedPicture, thumbs, keptRows,
    fetchPicture, openKept, continueFrom, restoreNote, setRestoreNote, restoreSettings, submitGeneration, cancelGeneration, keepResult, buildVariant,
    varyCurrent, keepJob, openVaryCell, startFresh, queued, running, done, shownPicture, pickTemplate, selectedLoras, axisOptions,
    agentNote, varyBridgeRef, scheduleBridgePublish, prompt, keptJobs
  } = w
  const context = useValue($shootContext)
  const keptJobsKey = Object.keys(keptJobs).sort().join('|')
  useEffect(() => { $keptImageJobs.set(keptJobs) }, [keptJobsKey])

  // "Use these settings" from Media (+ Frame from Script): the same restore handler as Info here.
  useRestoreRequest({ ready: Boolean(catalog || catalogIssue), setView, setCompare, restoreSettings })
  useFrameReferencePlacement(w)
  const frameContext = useFrameContext()
  // WP10 A6: a Recent picture opens here like a History take: on the canvas
  // with its own prompt and settings; while a take runs it opens as compare B.
  const openRequest = useValue($imageOpenRequest)
  const openSeq = useRef(0)
  const finishedKey = job && done && job.state === 'published' ? job.image_producer_job_id : ''
  useEffect(() => { if (finishedKey) $mediaFeedStale.set($mediaFeedStale.get() + 1) }, [finishedKey])
  const feed = useMediaFeed(w.ownerScope, { visible })

  const [controlsOpen, setControlsOpenState] = useState(() => storageGet(FIM_CONTROLS_OPEN_KEY, true) !== false)
  const setControlsOpen = next => { setControlsOpenState(next); storageSet(FIM_CONTROLS_OPEN_KEY, next) }
  const [samplingOpen, setSamplingOpen] = useState(false) // w10-image item 6: Sampling starts collapsed with its summary
  const [generationOpen, setGenerationOpen] = useState(true)
  const [loraOpen, setLoraOpen] = useState(false)
  const [refsOpen, setRefsOpen] = useState(false)
  const [promptOpen, setPromptOpen] = useState(true)
  const [styleOpen, setStyleOpen] = useState(true)
  // WP8 B3: the prompt grows with its text up to a maximum; the grip sets a
  // fixed height (remembered), double-click goes back to growing.
  const [promptH, setPromptHState] = useState(() => { const v = storageGet(FIM_PROMPT_H_KEY, null); return Number.isFinite(v) ? fimPromptClamp(v) : null })
  const setPromptH = (v, keep = true) => { setPromptHState(v); if (keep) storageSet(FIM_PROMPT_H_KEY, v) }
  const [moreBelow, setMoreBelow] = useState(false)
  const [varyCells, setVaryCells] = useState([])
  // Board E19 / G1: one inspector on the right with tabs (Create: Settings · History; Edit: Properties ·
  // Layers · History). 'controls' is the first tab of both; the choice is remembered.
  const [inspTab, setInspTabState] = useState(() => { const saved = storageGet(FW_DOCK_KEY, 'controls'); return ['controls', 'layers', 'history'].includes(saved) ? saved : 'controls' })
  const setInspTab = next => { setInspTabState(next); storageSet(FW_DOCK_KEY, next) }
  // Split pane: '' (canvas first) or 'controls' (the inspector as a side sheet on its tab).
  const [sheet, setSheet] = useState('')
  const [tool, setTool] = useState('move')
  const [stylesOpen, setStylesOpen] = useState(false)
  // WP8 ST1: the style list (and the first disk-cached previews) load with Image.
  useEffect(() => { void prefetchStyles() }, [])
  // R1.5: resizable, collapsible inspector (width remembered); the canvas keeps at least
  // FW_CANVAS_MIN_SHARE of the module. The left dock is gone (G1): the Media column sits there.
  const fwW = useFrameWidth(w.rootRef)
  const [gridMode, setGridMode] = useState(true)
  // The picture of a take the dock describes (focus or click picks it) and
  // the one tile that shows its actions (pointer or focus, last one wins).
  const [gridSel, setGridSel] = useState(0)
  const [gridHot, setGridHot] = useState(null)
  const gridRef = useRef(null)
  const [zoom, setZoom] = useState({ fit: true, scale: 1, x: 0, y: 0 })
  const [box, setBox] = useState({ w: 0, h: 0 })
  const varyDoneKey = varyCells.filter(cell => cell.state === 'done').map(cell => cell.jobId).join('|')
  useEffect(() => { if (varyDoneKey) $mediaFeedStale.set($mediaFeedStale.get() + 1) }, [varyDoneKey])
  const promptRef = useRef(null)
  const scrollRef = useRef(null)
  const canvasRef = useRef(null)
  const spaceRef = useRef(false)
  const viewerRef = useRef(null)
  const zoomBtnRef = useRef(null)
  const [zoomMenu, setZoomMenu] = useState(null)

  const typed = manualEdit ? manualPrompt : intent
  const setTyped = text => (manualEdit ? setManualPrompt(text) : setIntent(text))
  // WP5: style text and trigger words are edits of the prompt field itself.
  const blocks = usePromptBlocks({ promptRef, typed, setTyped, styles: w.styles, setStyles: w.setStyles, scope: w.ownerScope })
  const markRef = useRef(null)
  useLayoutEffect(() => {
    const area = promptRef.current
    if (!area) return
    area.style.height = 'auto'
    const full = area.scrollHeight
    const h = promptH != null ? promptH : Math.min(full, FIM_PROMPT_OPEN_PX)
    area.style.height = h + 'px'
    area.style.overflowY = full > h + 1 ? 'auto' : 'hidden'
  }, [typed, promptH, controlsOpen, sheet, inspTab]) // inspTab: the Settings tab remounts the field (board E19/G1)
  const gripDown = event => {
    const area = promptRef.current
    if (!area || event.button !== 0) return
    event.preventDefault()
    const h0 = area.getBoundingClientRect().height
    const y0 = event.clientY
    let last = h0
    const move = ev => { last = fimPromptClamp(h0 + ev.clientY - y0); setPromptH(last, false) }
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); if (last !== h0) setPromptH(last) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }
  const gripKey = event => {
    const area = promptRef.current
    if (!area || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    event.preventDefault()
    setPromptH(fimPromptClamp(area.getBoundingClientRect().height + (event.key === 'ArrowDown' ? 20 : -20)))
  }

  const measureMore = useCallback(() => {
    const node = scrollRef.current
    if (node) setMoreBelow(node.scrollTop + node.clientHeight < node.scrollHeight - 8)
  }, [])
  useEffect(() => {
    const node = scrollRef.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    measureMore()
    const observer = new ResizeObserver(measureMore)
    observer.observe(node)
    for (const child of node.children) observer.observe(child)
    return () => observer.disconnect()
  })
  useLayoutEffect(() => {
    const node = canvasRef.current
    if (!node) return undefined
    const read = () => setBox(current => (current.w === node.clientWidth && current.h === node.clientHeight ? current : { w: node.clientWidth, h: node.clientHeight }))
    read()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(read)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  // Shared pane frame (also used by Shoot): stored widths, canvas share, clamp on read.
  const panes = usePaneWidths({ fwW, keys: { insp: FW_INSP_KEY, dock: FW_DOCK_W_KEY }, defaults: width => ({ insp: IMAGE_INSP_W, dock: width >= 1800 ? 280 : 224 }), fixed: fwW >= 1800 ? 48 : 44, inspOpen: controlsOpen, dockOpen: false })
  const narrow = panes.narrow

  const loraOptions = axisOptions('lora')
  // WP7: every LoRA the engine has (read when the section or browser opens).
  const [lorasOpen, setLorasOpen] = useState(false)
  const loraLib = useLoraLibrary(loraOpen || lorasOpen || w.pickedLoraOptions.length > 0)
  const addLora = row => {
    if (!row.known) w.addCustomLora({ key: row.keyId, label: row.label, file: row.name, strength: row.strength, triggers: row.triggers })
    if (!selectedLoras.includes(row.keyId)) pickTemplate('lora', row.keyId)
  }
  // WP7: the LoRA rows end above the Generate bar: opening the section or
  // adding a row scrolls its last row into view inside the inspector.
  useEffect(() => {
    if (!loraOpen) return
    const sec = scrollRef.current && scrollRef.current.querySelector('[data-testid="fim-lora"]')
    const rows = sec ? sec.querySelectorAll('[data-testid="fim-lora-row"]') : []
    const node = rows.length ? rows[rows.length - 1] : sec
    if (node) requestAnimationFrame(() => node.scrollIntoView({ block: 'nearest' }))
  }, [loraOpen, w.pickedLoraOptions.length])
  // Lane w14-img item 2 (IMG-048): a LoRA leaving the active set takes its trigger words out of the prompt.
  useLoraTriggerText({ w, loraLib, typed, blocks })
  const removeLora = key => { if (selectedLoras.includes(key)) pickTemplate('lora', key); if (w.loraOff[key]) w.toggleLoraOff(key) }
  const loraSummary = selectedLoraOptions.length ? selectedLoraOptions.map(option => `${option.label} · ${fimNumberText(loraStrengths[option.key] ?? option.strength)}`).join(', ') : 'none'

  const clockRef = useRef({ id: '', at: 0 })
  const jobId = job && job.image_producer_job_id ? job.image_producer_job_id : ''
  if (clockRef.current.id !== jobId) clockRef.current = { id: jobId, at: Date.now() }
  const now = useNow(Boolean(running))
  const runningFor = running ? elapsedClock(now - clockRef.current.at) : ''
  // R2 part B: the live step view follows the picture being made now (in a
  // take of N, the first one not home yet).
  const liveTarget = (() => {
    if (!running && !w.runJobs.some(item => !item.picture && !item.failed)) return ''
    const pending = w.runJobs.find(item => !item.picture && !item.failed && item.jobId !== (running ? '' : jobId))
    return running ? jobId : pending ? pending.jobId : ''
  })()
  const { live, routeOff: liveRouteOff } = useLivePreview({ ownerScope: w.ownerScope, jobId: liveTarget, active: Boolean(liveTarget), visible })
  // Weg A1: a run with no push event for 10 s drops back to today's polling.
  useRunningJobWatch(Boolean(running || liveTarget))
  const liveNow = live && live.image_producer_job_id === liveTarget ? live : null
  const liveSrc = liveNow && liveNow.image_b64 ? `data:${liveNow.mime || 'image/jpeg'};base64,${liveNow.image_b64}` : ''
  const liveWhyText = liveTarget ? liveWhy(liveNow, liveRouteOff) : ''
  // R2d: the last live frame of each picture stays until its final picture has decoded.
  const holdRef = useRef({})
  if (liveTarget && liveSrc && holdRef.current[liveTarget] !== liveSrc) {
    holdRef.current[liveTarget] = liveSrc
    const keys = Object.keys(holdRef.current)
    if (keys.length > 16) delete holdRef.current[keys[0]]
  }
  const holdOf = id => (id && holdRef.current[id]) || ''
  const holdDone = id => () => { delete holdRef.current[id] }

  // w35-ui item 15 (critic run 2 #17): a stopped run brings back the picture shown before it (stageAfterCancel)
  const lastStageRef = useRef(null)
  const { picture: stagePicture, prompt: stagePrompt, spec: stageSpec, keptAs: stageKeptAs, id: stageId, back: stageBack, title: stageTitleRaw } = stageAfterCancel(lastStageRef, {
    job, jobId, shownPicture, opened, picture: job ? shownPicture : opened ? openedPicture : null, keptAs: job ? keptAs : opened ? opened.label : '', id: job ? jobId : opened ? opened.jobId : '',
    // w35-ui-3 (critic run 3 #11): the backend's human title (the artist's words of a built JSON caption) names the picture.
    title: job && typeof job.title === 'string' ? job.title : '',
    prompt: job ? (job.sent_prompt ?? (job.request_contract === 'studio.image-workflow-request/1' ? '' : prompt.trim())) : opened ? opened.sent_prompt ?? opened.prompt : '', spec: job ? job.render_spec : opened ? opened.render_spec : null })
  const stageTitle = stageTitleRaw || stagePrompt // the words a picture is named by (Keep, the document head, export)
  // Lane w14-img item 1 (IMG-083/GEM-049, owner decision 8): Image never assigns; no Use in Video, no Add to film.

  const cellKept = cell => cell.keptAs || keptJobs[cell.jobId] || ''
  const sessionTakes = varyCells.filter(cell => cell.jobId)
  // E19 Create: the takes strip under the picture (image-g1.js) collects this session's finished pictures.
  const [takeStrip, setTakeStrip] = useState([])
  const stripKey = [...w.runJobs.map(item => item.jobId + (item.picture ? '+' : '')), job ? job.image_producer_job_id + job.state + (shownPicture ? '+' : '') : '', ...sessionTakes.map(cell => cell.jobId + cell.state)].join('|')
  useEffect(() => { setTakeStrip(seen => imageSessionTakes(seen, { runJobs: w.runJobs, job, shownPicture, cells: sessionTakes, prompt: prompt.trim(), isHermes: w.isHermesJob })) }, [stripKey])
  const pickStripTake = take => { if (take.picture) openVaryCell({ jobId: take.jobId, prompt: take.prompt, spec: take.spec, picture: take.picture, keptAs: keptJobs[take.jobId] || '' }) } // w31-fix4 item 0: a running Hermes take opens once it is home
  const pickTake = async take => {
    // Entry item 2: in Edit a take opens for editing; compare stays a Generate/Compare thing.
    if (!stagePicture || view === 'edit') {
      if (take.kind === 'cell') openVaryCell(take.cell)
      else if (view === 'edit') void fetchPicture(take.row.jobId).then(picture => openVaryCell({ jobId: take.row.jobId, prompt: take.row.sent_prompt ?? take.row.prompt, spec: take.row.render_spec, picture, keptAs: take.row.label })).catch(error => w.setIssue(String((error && error.message) || error)))
      else void openKept(take.row)
      return
    }
    if (take.kind === 'cell') { setCompare({ key: take.cell.jobId, label: take.cell.label, picture: take.cell.picture, spec: take.cell.spec, kept: Boolean(cellKept(take.cell)) }); return }
    setCompare({ key: take.row.jobId, label: take.row.label, named: true, picture: null, spec: take.row.render_spec, kept: true })
    try {
      const picture = await fetchPicture(take.row.jobId)
      setCompare(current => (current && current.key === take.row.jobId ? { ...current, picture } : current))
    } catch {
      setCompare(current => (current && current.key === take.row.jobId ? { ...current, missing: true } : current))
    }
  }
  useEffect(() => { setCompare(null); setZoom({ fit: true, scale: 1, x: 0, y: 0 }) }, [stageId])
  // WP10 A6: a kept row lacking its prompt/settings (older keeps) takes them from the picture's own record
  // (the Media item: prompt and render_spec from the ledger snapshot). Used by the click and the agent.
  const keptRecorded = (row, item = feed.items.find(entry => entry.id === row.jobId && entry.kind === 'image')) => {
    if (!row || !item) return row
    return { ...row, ...(row.prompt || !item.prompt ? {} : { prompt: item.prompt, sent_prompt: row.sent_prompt || item.prompt }), ...(row.render_spec || !item.spec ? {} : { render_spec: item.spec }) }
  }
  useEffect(() => {
    if (!openRequest) return undefined
    $imageOpenRequest.set(null)
    const item = openRequest.item
    const seq = ++openSeq.current
    const live = () => seq === openSeq.current
    // Entry item 2: in Edit the picture opens on the Edit stage (no compare, no jump to Generate).
    const inEdit = view === 'edit'
    setView(current => keepEditOnOpen(current, 'result'))
    if (running && !inEdit) {
      setCompare({ key: item.id, label: item.keptName || item.label, named: true, picture: null, spec: item.spec, kept: Boolean(item.kept) })
      fetchPicture(item.id)
        .then(picture => { if (live()) setCompare(current => (current && current.key === item.id ? { ...current, picture } : current)) })
        .catch(() => { if (live()) setCompare(current => (current && current.key === item.id ? { ...current, missing: true } : current)) })
    } else if (!inEdit && keptRows.some(row => row.jobId === item.id)) {
      // w4-image (G1): the Kept dock is gone; a kept picture from the Media column opens as kept work (its
      // revision, Add to film, Continue from this), exactly as a click in the old Kept tab did.
      setCompare(null)
      setGridMode(false)
      startFresh()
      // WP10 A6: the kept revision may not carry its prompt/settings (older keeps); the picture's own record
      // (the Media item's prompt and render_spec, read from its ledger snapshot) fills what the row lacks.
      void openKept(keptRecorded(keptRows.find(r => r.jobId === item.id), item))
    } else {
      setCompare(null)
      setGridMode(false)
      fetchPicture(item.id)
        .then(picture => { if (live()) openVaryCell({ jobId: item.id, prompt: item.prompt, spec: item.spec, picture, keptAs: keptJobs[item.id] || item.keptName || '' }) })
        .catch(error => { if (live()) w.setIssue(String((error && error.message) || error)) })
    }
    return undefined
  }, [openRequest])

  const onVaryRunning = useCallback(isRunning => {
    setVaryRunning(isRunning)
    if (isRunning) setView('vary')
  }, [setVaryRunning])

  const presetVariant = w.modelCatalogState === 'ok' ? imageModelVariant(w.modelCatalog, IMAGE_PRESENTATION.family.id, profile) : null
  const presetBlocked = w.imageTarget.descriptor || w.imageTarget.blocked ? w.imageTarget.controlError || (w.imageTarget.missingMedia ? 'No reference picture' : w.imageTarget.blocked ? 'Model or media not ready' : '') : presetVariant && presetVariant.health && (presetVariant.health.selectable === false || (w.modelCatalog && w.modelCatalog.engine && w.modelCatalog.engine.reachable === false)) ? imageModelView(w.modelCatalog, 'ok', profile).health.text : ''
  const canGenerate = !busy && !varyRunning && Boolean(effectivePrompt.trim()) && !presetBlocked
  const varyOff = !effectivePrompt.trim() && !varyRunning && view !== 'vary' && !varyCells.length
  const varyWhy = 'Vary needs a prompt: it reruns the current prompt with one setting changed'
  // T2/G2: the why-line names real blockers only. An empty prompt says itself
  // (placeholder + disabled button); a running take has Stop and the stage.
  const generateWhy = varyRunning ? 'A comparison is running — one run at a time' : busy ? 'Starting…' : presetBlocked ? presetBlocked : ''
  // w39-p2-tester item 2: the model row already shows the preset's reason in full; the line above Generate shows it once, not twice (the disabled button's tooltip still names it).
  const whyShown = generateWhy && generateWhy !== 'Starting…' && (generateWhy !== presetBlocked || w.imageTarget.controlError) ? generateWhy : ''
  const generateTitle = generateWhy || (IS_MAC ? 'Generate (⌘↵)' : 'Generate (Ctrl+Enter)')
  // WP4: a seed that only moved by the seed mode after the run still counts as the run's seed.
  // P3S-6: while a result is shown after a run, the field shows that result's seed.
  // Lane w14-img item 3 (IMG-058, owner decision 2): with a grid of N pictures the field follows the SELECTED one
  // (its own recipe seed, seed + batch index), as Lightroom's metadata panel follows the selected cell.
  const gridPick = w.runJobs.length > 1 ? w.runJobs[Math.min(gridSel, w.runJobs.length - 1)] : null
  const gridPickSeed = !gridPick ? null : gridPick.spec && Number.isSafeInteger(gridPick.spec.seed) ? gridPick.spec.seed : Number.isSafeInteger(gridPick.seed) ? gridPick.seed : null
  const stageSeed = gridPickSeed !== null ? gridPickSeed : stageSpec && Number.isSafeInteger(stageSpec.seed) ? stageSpec.seed : null
  const seedShown = w.seedAuto && stageSeed !== null ? stageSeed : seed
  const seedHeld = w.seedAuto && stageSeed !== null ? stageSeed : w.seedAdvanced && w.seedAdvanced.to === seed ? w.seedAdvanced.from : seed
  const currentSpec = w.imageTarget.descriptor ? { target_id: w.imageTarget.targetId, controls: w.imageTarget.values } : { profile, ...sampling, seed: seedHeld, loras: renderSpec.loras }
  // WP4 S2 / lane panel: W and H always editable; size, MP and seed rows live in panel/generation-panel.js.
  const [aspectLock, setAspectLock] = useState(false)
  const panelSize = w.specV2 ? generationSize(w) : null
  const stageDiff = fimSpecDiff(stageSpec, currentSpec)
  const restoreIsNoop = Boolean(stageDiff && !stageDiff.length && manualEdit && stagePrompt === effectivePrompt.trim())
  const restoreStage = () => (job ? restoreSettings({ prompt: stagePrompt, render_spec: stageSpec }, 'this result') : restoreSettings(opened, opened.label))
  const keepable = Boolean(stagePicture && job && done && !stageKeptAs)

  // Zoom: one readout. Fit shows the computed percentage; the picture is
  // drawn at natural size × scale, so the readout is what is on screen.
  const {
    natW, natH, inset, scale, cropView,
    zoomText, zoomTo, zoomFit, zoomActual,
    zoomBy, zoomFill, viewOf, fitScale, fillScale,
    picW, picH, picLeft, picTop,
    canPan, editOn, editPic, editSha,
    selDoc, selOpts, setSelOpt, setSelOptsMany,
    selTint, setSelTint, quickMask, setQuickMask,
    qmOpts, setQmOptsState, setQmOpt, qmOptsOpen,
    setQmOptsOpen, antsHidden, setAntsHidden, savedName,
    setSavedName, stageApiRef, selBump, selDo,
    selUndo, selRedo, selAll, selNone,
    selInv, selReselect, selNudge, getPixels,
    selSave, selLoad, selDrop, selExportPng,
    selAreaNow, selLine, modify, setModify,
    modOpen, modMask, modOk, xform,
    setXform, xfStart, xfCommit, xfCancel,
    sm, setSm, smOpen, smSet,
    smResult, smCancel, smOk, smView,
    smCycle, smOverride, selShow, menu,
    setMenu, selAgent
  } = useImageSelection({
    get stagePicture() { return stagePicture }, get stageSpec() { return stageSpec }, get box() { return box }, get zoom() { return zoom },
    get view() { return view }, get compare() { return compare }, get stageId() { return stageId }, get setZoom() { return setZoom },
    get stagePrompt() { return stagePrompt }, get stageTitle() { return stageTitle }, get ownerScope() { return w.ownerScope }
  });
  // Lane panel: the agent's panel actions call these (null while Edit or a catalog target shows).
  const createOnRef = useRef(false); createOnRef.current = !editOn // w25-imgfix item 5: settings undo in Create only
  w.panelBridgeRef.current = editOn || w.imageTarget.descriptor ? null : { seedMode: w.seedMode, setSeedMode: w.setSeedMode, specV2: w.specV2, runSize: w.specV2 ? w.runSize : null, sizeNow: w.specV2 ? w.sizeNow : null, setRunSize: w.setRunSize, formats: w.specV2 ? imageFormats(w.specV2) : [],
    setSize: panelSize && panelSize.setSize, setMp: panelSize && panelSize.setMp, mpNow: panelSize && panelSize.mpNow, aspectLock, setAspectLock, mpRange: panelSize ? { min: panelSize.range.min, max: panelSize.reach } : null, mpReachFor: panelSize && panelSize.reachFor }
  // ---- R3 part B: object selection through ComfyUI mask jobs ----------------
  // One job at a time; the result lands as the selection with the mode. The
  // same picture + prompt is answered from the backend cache.
  const {
    objectCanRun, selectSubject, selectBackground, objectBusy,
    objectLine, pickTool, editKey, editBar,
    editEmpty, editStage, menuEl, canvasOverlays,
    editInsp, layersPanel, selHistoryPanel, editInfoPanel, editModes, editMode, devReset, genFoot, cropFoot, boxFoot, upscaleRail
  } = useImageEditWorkspace({
    get editPic() { return editPic }, get selDoc() { return selDoc }, get stageId() { return stageId }, get w() { return w },
    // w15-img item 2: the empty Edit stage's Open… runs the import path (read at click time; imp is made below).
    get canOpenPicture() { return Boolean(w.ownerScope) }, get openPicture() { return () => imp.open() },
    get editOn() { return editOn }, get tool() { return tool }, get picLeft() { return picLeft }, get picTop() { return picTop },
    get scale() { return scale }, get picW() { return picW }, get picH() { return picH }, get box() { return box },
    get selOpts() { return selOpts }, get xform() { return xform }, get sm() { return sm }, get xfCancel() { return xfCancel },
    get xfCommit() { return xfCommit }, get smResult() { return smResult }, get modify() { return modify }, get modMask() { return modMask },
    get selShow() { return selShow }, get selDo() { return selDo }, get stageApiRef() { return stageApiRef }, get smOverride() { return smOverride },
    get getPixels() { return getPixels }, get antsHidden() { return antsHidden }, get menu() { return menu }, get selAreaNow() { return selAreaNow },
    get selNone() { return selNone }, get selInv() { return selInv }, get smOpen() { return smOpen }, get xfStart() { return xfStart },
    get selSave() { return selSave }, get selAll() { return selAll }, get selReselect() { return selReselect }, get modOk() { return modOk },
    get qmOptsOpen() { return qmOptsOpen }, get qmOpts() { return qmOpts }, get smView() { return smView }, get selLine() { return selLine },
    get selTint() { return selTint }, get setSelTint() { return setSelTint }, get quickMask() { return quickMask }, get savedName() { return savedName },
    get editSha() { return editSha }, get inspTab() { return inspTab }, get stageKeptAs() { return stageKeptAs }, get stagePrompt() { return stagePrompt }, get stageTitle() { return stageTitle }, get selBump() { return selBump },
    get natW() { return natW }, get natH() { return natH }, get view() { return view }, get setTool() { return setTool }, get cropView() { return cropView },
    get setView() { return setView }, get setCompare() { return setCompare }, get canvasRef() { return canvasRef }, get typing() { return typing },
    get selRedo() { return selRedo }, get selUndo() { return selUndo }, get smOk() { return smOk }, get smCancel() { return smCancel },
    get setMenu() { return setMenu }, get setModify() { return setModify }, get setQmOptsOpen() { return setQmOptsOpen }, get setXform() { return setXform },
    get smCycle() { return smCycle }, get setSm() { return setSm }, get smSet() { return smSet }, get setSelOpt() { return setSelOpt },
    get setAntsHidden() { return setAntsHidden }, get modOpen() { return modOpen }, get selNudge() { return selNudge }, get setQuickMask() { return setQuickMask },
    get spaceRef() { return spaceRef }, get setSelOptsMany() { return setSelOptsMany }, get selLoad() { return selLoad }, get selExportPng() { return selExportPng },
    get setQmOpt() { return setQmOpt }, get setQmOptsState() { return setQmOptsState }, get setSavedName() { return setSavedName }, get selDrop() { return selDrop },
    get setInspTab() { return setInspTabState }, get selAgent() { return selAgent }
  });
  // Lane compare: Compare (two-up / wipe) and Survey (N-up) on the canvas; agent compare / survey.
  const cmpSurface = useCompareSurface({ get compare() { return compare }, get setCompare() { return setCompare }, get stageId() { return stageId }, get stagePicture() { return stagePicture }, get stageSpec() { return stageSpec }, get stagePrompt() { return stagePrompt }, get stageTitle() { return stageTitle }, get stageKeptAs() { return stageKeptAs }, get keptJobs() { return keptJobs }, get w() { return w }, get prompt() { return prompt }, get sessionTakes() { return sessionTakes }, get keptRows() { return keptRows }, get feed() { return feed }, get fetchPicture() { return fetchPicture }, get setView() { return setView }, get setGridMode() { return setGridMode }, get openVaryCell() { return openVaryCell } })
  const {
    showGrid, steps, canvasBody, caption,
    infoPanel, historyPanel
  } = useImageCanvas({
    get effectivePrompt() { return effectivePrompt }, get running() { return running }, get job() { return job }, get runningFor() { return runningFor },
    get done() { return done }, get opened() { return opened }, get openedPicture() { return openedPicture }, get box() { return box },
    get picW() { return picW }, get picH() { return picH }, get picLeft() { return picLeft }, get picTop() { return picTop },
    get w() { return w }, get view() { return view }, get compare() { return compare }, get gridMode() { return gridMode },
    get liveTarget() { return liveTarget }, get gridSel() { return gridSel }, get stagePicture() { return stagePicture }, get stageId() { return stageId },
    get gridRef() { return gridRef }, get editStage() { return editStage }, get editEmpty() { return editEmpty }, get objectLine() { return objectLine },
    get catalog() { return catalog }, get catalogIssue() { return catalogIssue }, get stagePrompt() { return stagePrompt }, get stageTitle() { return stageTitle }, get stageKeptAs() { return stageKeptAs },
    get stageSpec() { return stageSpec }, get liveSrc() { return liveSrc }, get liveNow() { return liveNow }, get liveWhyText() { return liveWhyText },
    get holdOf() { return holdOf }, get jobId() { return jobId }, get holdDone() { return holdDone }, get startFresh() { return startFresh }, get stageBack() { return stageBack },
    get currentSpec() { return currentSpec }, get keeping() { return keeping }, 
    get onOpenLarge() { return onOpenLarge }, get viewerRef() { return viewerRef }, get feed() { return feed }, 
    get manualEdit() { return manualEdit }, get prompt() { return prompt }, get restoreIsNoop() { return restoreIsNoop }, get restoreStage() { return restoreStage },
    get sessionTakes() { return sessionTakes }, get project() { return project }, get keptRows() { return keptRows }, get inset() { return inset },
    get setGridMode() { return setGridMode }, get setGridSel() { return setGridSel }, get setGridHot() { return setGridHot }, get openVaryCell() { return openVaryCell },
    get keptJobs() { return keptJobs }, get keepJob() { return keepJob }, get gridHot() { return gridHot },
    get restoreSettings() { return restoreSettings }, get setView() { return setView }, get setCompare() { return setCompare }, get keepResult() { return keepResult },
    get continueFrom() { return continueFrom }, get setOpened() { return setOpened }, get setOpenedPicture() { return setOpenedPicture }, get cellKept() { return cellKept },
    get pickTake() { return pickTake }, get thumbs() { return thumbs }, get cmpSurface() { return cmpSurface }
  });

  // Lane import: drop on the canvas / Edit stage, Ctrl+V, Open picture… (src/image/import).
  const imp = useImageImport({ ownerScope: w.ownerScope, visible, rootRef: w.rootRef, wake: onWakeShoot, setIssue: w.setIssue })
  // --- Image's commands: rows of Hermes' own palette (image-palette.js); each one really runs ----
  const workspaceOf = id => (id === 'vary' ? 'compare' : id === 'edit' ? 'edit' : 'generate')
  const commands = imageCommands({ canGenerate, editOn, generateWhy, imp, keepResult, keepable, modOpen, objectBusy, objectCanRun, onOpenJobs, onOpenMedia, profile, restoreIsNoop, restoreStage, selAreaNow, selDoc, selExportPng, selInv, selNone, selReselect, selectBackground, selectSubject, setCompare, setStylesOpen, setView, smOpen, stageKeptAs, stagePicture, stagePrompt: stageTitle, submitGeneration, varyOff, varyWhy, w, xfStart })
  // The rows exist while Image is on screen and read the live list through the ref;
  // the selection commands are rows only in Edit. Commands opens Hermes' palette (Ctrl/⌘+K).
  const commandsRef = useRef(commands)
  commandsRef.current = commands
  const paletteIds = imageCommandList(commands, editOn).map(cmd => cmd.id).join(',')
  // The agent's face of the same list (state.commands, run_command): what the palette shows, run the same way.
  const commandBridge = {
    // Hidden, Image has no rows in the palette, so the agent sees none either.
    list: () => (visible ? imageCommandList(commandsRef.current, editOn).map(cmd => ({ id: cmd.id, label: cmd.label, enabled: !cmd.why, why: cmd.why || '' })) : []),
    run: (id, bridgeActionId) => (visible ? runImageCommand(imageCommandList(commandsRef.current, editOn).find(cmd => cmd.id === id), bridgeActionId) : { ok: false, why: 'Image is not on screen' })
  }
  useEffect(() => {
    if (!visible) return undefined
    return contributeImageCommands(commandsRef, paletteIds.split(','))
  }, [visible, paletteIds])
  useEffect(() => { watchHostKeys() }, [])
  // Focus scope (Hermes keybinds have no `when`): Image's keys act only while the artist works in
  // Image. The last pointer press or focus inside the module puts Image in scope; one outside (the
  // chat beside a split, the sidebar, the Film Suite header) takes it out. Focus that falls back to
  // the page from inside (a removed button) keeps the scope, so R3's Edit keys still work there.
  const inImageRef = useRef(false)
  useEffect(() => {
    inImageRef.current = false
    if (!visible || typeof document === 'undefined') return undefined
    const note = event => { const root = w.rootRef.current; inImageRef.current = Boolean(root && event.target && root.contains(event.target)) }
    document.addEventListener('pointerdown', note, true)
    document.addEventListener('focusin', note, true)
    return () => { document.removeEventListener('pointerdown', note, true); document.removeEventListener('focusin', note, true) }
  }, [visible])
  useSettingsUndo({ w, seed, setSeed, profile, visible, inImageRef, createOnRef }) // w25-imgfix item 5 (PRJ-005)
  // R3: Edit keys also work when focus fell back to the page (a removed button).
  const editKeyRef = useRef(null)
  editKeyRef.current = editKey
  const navKeyRef = useRef(null)
  useEffect(() => {
    if (!visible || typeof document === 'undefined') return undefined
    const onKey = event => {
      if (!(event.target === document.body || event.target === document.documentElement)) return
      // Not while the artist works elsewhere, and never a key Hermes already used (type-to-focus
      // sends a bare letter to the chat in a split; a chord ran its action).
      if (!inImageRef.current || event.defaultPrevented || hostClaimed(event)) return
      if (editKeyRef.current && editKeyRef.current(event)) return
      if (navKeyRef.current) navKeyRef.current(event)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [visible])

  const typing = target => target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
  // ---- canvas navigation (Part B): keys, wheel, presets, Navigator ----
  const navOn = canPan && !showGrid
  // The app owns Ctrl/⌘+0, + and − (window zoom, Electron main) and Ctrl/⌘+1 (Hermes tab and
  // profile slots), so the canvas zooms with the keys design tools use there (Figma):
  // Shift+1 fits, Shift+0 is 100 %, + and − zoom; Ctrl+Alt+0 (Photoshop) stays 100 %.
  const navKey = event => {
    if (!navOn || typing(event.target)) return false
    const zoomKey = navZoomKey(event)
    const run = fn => { event.preventDefault(); fn(); return true }
    if (zoomKey === 'fit') return run(zoomFit)
    if (zoomKey === '100') return run(zoomActual)
    if (zoomKey === 'in') return run(() => zoomBy(NAV_STEP))
    if (zoomKey === 'out') return run(() => zoomBy(1 / NAV_STEP))
    const mod = event.ctrlKey || event.metaKey, k = event.key
    if (!mod && !event.altKey && !event.shiftKey && (k === 'f' || k === 'F')) return run(() => (zoom.fit && !zoom.fill ? zoomFill() : zoomFit()))
    return false
  }
  navKeyRef.current = event => cmpSurface.key(event) || navKey(event)
  // Wheel (Photoshop): Alt or Ctrl zooms around the cursor (a trackpad pinch
  // arrives as Ctrl+wheel); plain wheel pans vertically, Shift+wheel sideways.
  const wheelRef = useRef(null)
  wheelRef.current = { navOn, box, natW, natH, viewOf, zoomBy, setZoom }
  useEffect(() => {
    const node = canvasRef.current
    if (!node) return undefined
    const onWheel = event => {
      const ctx = wheelRef.current
      const zoomKey = event.altKey || event.ctrlKey || event.metaKey
      if (!ctx.navOn) { if (event.ctrlKey) event.preventDefault(); return }
      event.preventDefault()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? ctx.box.h || 800 : 1
      const dx = event.deltaX * unit, dy = event.deltaY * unit
      if (zoomKey) {
        const r = node.getBoundingClientRect()
        ctx.zoomBy(navWheelFactor(dy || dx), { x: event.clientX - r.left - node.clientLeft, y: event.clientY - r.top - node.clientTop })
        return
      }
      ctx.setZoom(current => { const v = ctx.viewOf(current); const next = navWheelPan(v, dx, dy, event.shiftKey, ctx.box, ctx.natW, ctx.natH); return next.x === v.x && next.y === v.y ? current : next })
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [])
  const presetOn = preset => (preset.id === 'fit' ? Boolean(zoom.fit && !zoom.fill) : preset.id === 'fill' ? Boolean(zoom.fit && zoom.fill) : !zoom.fit && Math.abs(scale - preset.scale) < 1e-6)
  const pickPreset = preset => { setZoomMenu(null); if (preset.id === 'fit') zoomFit(); else if (preset.id === 'fill') zoomFill(); else zoomTo(preset.scale); if (zoomBtnRef.current) zoomBtnRef.current.focus({ preventScroll: true }) }
  const openZoomMenu = () => {
    const root = w.rootRef.current, btn = zoomBtnRef.current
    if (!root || !btn) return
    const rr = root.getBoundingClientRect(), br = btn.getBoundingClientRect()
    setZoomMenu({ left: Math.max(4, Math.min(br.left - rr.left, rr.width - 172)), top: br.bottom - rr.top + 4 })
  }
  useEffect(() => { if (!navOn) setZoomMenu(null) }, [navOn])
  // Lane canvas: hand by default, right-button pan, the corner minimap (E11), the full view, set_canvas.
  // Recent marks the picture on the canvas (item 12) while Image is on screen.
  useEffect(() => { $recentCurrent.set(visible && stageId && !showGrid ? stageId : '') }, [visible, stageId, showGrid])
  useEffect(() => () => $recentCurrent.set(''), [])
  const canvasView = useCanvasView({ navOn, editOn, visible, tool, spaceRef, canvasRef, stagePicture, natW, natH, box, zoom, viewOf, setZoom })
  w.canvasBridgeRef.current = { ...canvasView.api, keptRecorded, openRecent: id => { const item = feed.items.find(entry => entry.id === id && entry.kind === 'image'); if (!item) return null; $imageOpenRequest.set({ item, n: Date.now() }); return { label: String(item.keptName || item.label).slice(0, 120) } }, compare: cmpSurface.bridge, commands: commandBridge }
  viewerRef.current = canvasView
  const wsOptions = [
    // w10-image item 1 (G1 approval): the mode row is Create | Edit; ids, testids and agent actions stay.
    { id: 'result', label: 'Create', attrs: { 'data-view': 'result', 'data-ws': 'generate' }, title: 'Make pictures' },
    { id: 'edit', label: 'Edit', attrs: { 'data-view': 'edit', 'data-ws': 'edit' }, title: 'Edit' }
  ]
  // Compare is a view toggle beside the zoom (as Video's Player · Grid · Compare); it opens the Vary view.
  const cmpOn = view === 'vary'
  // w36-disabled GEM-204: off Compare stays focusable and names action + reason on the button itself.
  const cmpOff = varyOff && !cmpOn
  const viewCompare = jsx('span', { className: 'fw-view-cmp', title: cmpOff ? undefined : cmpOn ? 'Back to Create' : 'Vary one setting and compare the takes', children: jsx('button', { type: 'button', className: 'fw-btn fw-btn-ghost fw-view-cmp-b', 'data-testid': 'fw-view-compare', 'data-view': 'vary', 'data-ws': 'compare', 'aria-label': 'Compare', 'aria-pressed': cmpOn ? 'true' : 'false', 'aria-disabled': cmpOff ? 'true' : undefined, title: cmpOff ? 'Compare · No prompt' : undefined, onClick: event => { if (cmpOff) { event.preventDefault(); return } setView(cmpOn ? 'result' : 'vary'); setCompare(null) }, children: [jsx(FwIcon, { name: 'compare' }, 'i'), jsx('span', { className: 'fw-btn-t', children: 'Compare' }, 't')] }) }, 'view-cmp')
  const inspTabs = editOn ? IMAGE_INSP_TABS.edit : IMAGE_INSP_TABS.create
  const genRows = editOn || w.imageTarget.descriptor ? [] : generationRows({ w, sampling, setSampling, catalog, seed, seedShown, setSeed, aspectLock, setAspectLock, size: panelSize, profile })
  const docHead = ImageDocHead({ selDoc, stagePicture, name: stageKeptAs || fimAutoName(stageTitle) || 'Picture', onUndo: selUndo, onRedo: selRedo })
  // w10-image item 6: "Local · about N s" from the measured finished image runs (the frame bar's estimate); no runs, no time.
  const jobsQ = useQuery({ ...filmSuiteJobsQuery(w.ownerScope), enabled: Boolean(visible && w.ownerScope), refetchInterval: false })
  const stepsPanel = useImageStepsPanel(w.ownerScope, (jobsQ.data && jobsQ.data.jobs) || []) // w25-imgfix item 3 (IMG-213)
  const batchSpec = w.specV2 && w.specV2.batch ? w.specV2.batch : null
  const tabShown = inspTabs.some(tab => tab.id === inspTab) ? inspTab : 'controls'
  // Compact (no sheet): the inspector is the prompt + Generate under the canvas; a sheet opens on a tab.
  const bodyTab = narrow && !sheet ? 'controls' : tabShown
  const sheetOptions = inspTabs.map(tab => ({ id: tab.id, label: tab.label }))
  const sheetValue = sheet ? tabShown : ''
  const pickSheet = id => { setInspTab(id); setSheet('controls') }
  // Every tab's panel stays mounted (hidden when another tab is shown), so switching keeps scroll and state.
  const tabPanes = editOn ? [['layers', [layersPanel, editInfoPanel]], ['history', [selHistoryPanel]]] : [['history', [stepsPanel, infoPanel, historyPanel]]]
  const tabPanel = tabPanes.map(([id, kids]) => jsx('div', { className: 'fim-tabpane', 'data-pane': id, 'data-testid': `fim-pane-${id}`, hidden: bodyTab !== id, children: kids }, 'pane-' + id))
  // w15-img item 3 (IMG-117, DESIGN.md §2 Page skeleton; Lightroom mobile panel list): compact = every section a collapsed header, a header opens the sheet.
  const secOpen = open => open && !(narrow && !sheet), secToggle = (open, set) => () => { if (narrow && !sheet) { set(true); pickSheet('controls') } else set(!open) }
  const sheetHead = prefix => jsx(SideSheetHeader, { prefix, options: sheetOptions, value: sheetValue, onChange: pickSheet, onClose: () => setSheet('') })

  useEffect(() => {
    if (!restoreNote) return undefined
    const t = setTimeout(() => setRestoreNote(current => (current === restoreNote ? null : current)), restoreNote.notRecorded.length || restoreNote.notApplied.length ? 6000 : 4000)
    return () => clearTimeout(t)
  }, [restoreNote])

  return jsx('div', { className: 'fim-host', children: jsxs('div', {
    ref: w.rootRef,
    className: cn('fw', 'is-right', 'fim-g1', canvasView.viewer && 'is-viewer', controlsOpen ? 'has-controls' : 'no-controls', 'no-dock', view === 'vary' && 'is-vary', !stagePicture && !job && !opened && !compare && !showGrid && 'is-empty'),
    style: panes.style,
    'data-image-workbench': 'true',
    'data-testid': 'fim',
    'data-ws': workspaceOf(view),
    'data-sheet': sheet || undefined,
    'data-insp-tab': bodyTab,
    onKeyDown: event => {
      // A chord Hermes already ran (its palette, a tab or profile slot, a key the artist bound) is not Image's.
      if (hostClaimed(event)) return
      if (canvasView.viewKey(event)) return
      if (editKey(event)) return
      if (cmpSurface.key(event)) return
      if (navKey(event)) return
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); if (canGenerate) submitGeneration() }
      else if ((event.ctrlKey || event.metaKey) && event.key === '[') { event.preventDefault(); setControlsOpen(!controlsOpen) }
      else if (event.key === 'Escape' && stylesOpen) { event.preventDefault(); setStylesOpen(false) }
      else if (event.key === 'Escape' && sheet) { event.preventDefault(); setSheet('') }
      else if (event.key === 'Escape' && steps.active) { event.preventDefault(); steps.back() }
      else if (event.key === 'Escape' && running && !editOn) { event.preventDefault(); void cancelGeneration() }
      else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && steps.hist && !showGrid && !event.defaultPrevented && !typing(event.target) && !(event.target && event.target.getAttribute && /^(separator|slider|gridcell|tab|option|menuitem)$/.test(event.target.getAttribute('role') || '')) && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); const n = steps.list.length; const v = steps.at >= 0 ? steps.at : n; steps.go(Math.max(0, Math.min(n, v + (event.key === 'ArrowLeft' ? -1 : 1)))) }
      else if (event.key === ' ' && !typing(event.target) && canPan) { if (!event.repeat) spaceRef.current = true; if (event.target === canvasRef.current) event.preventDefault() }
      else if (!event.ctrlKey && !event.metaKey && !event.altKey && !typing(event.target) && (event.key === 'h' || event.key === 'v')) setTool(event.key === 'h' ? 'hand' : 'move')
    },
    onKeyUp: event => { if (event.key === ' ') spaceRef.current = false },
    children: [
      jsx('style', { children: IMAGE_MODULE_CSS }, 'css'),
      // ---- collapsed panes: one icon strip each, one click opens ----
      !controlsOpen && !narrow
        ? jsxs('nav', { className: 'fw-pstrip fw-pstrip-insp', 'aria-label': 'Controls (collapsed)', 'data-testid': 'fw-strip-insp', children: [
            jsx(FwButton, { variant: 'ghost', icon: 'sliders', 'data-testid': 'fw-strip-insp-open', 'aria-label': 'Show controls', title: 'Show controls (Ctrl+[)', onClick: () => setControlsOpen(true) }, 'o'),
            editOn ? null : jsx(FwButton, { variant: 'ghost', icon: 'play', 'aria-label': 'Generate', title: canGenerate ? 'Generate' : generateWhy, disabled: !canGenerate, onClick: () => submitGeneration() }, 'g')
          ] }, 'strip-insp')
        : null,
      ...PaneSplitters({ panes, fwW, inspOpen: controlsOpen, dockOpen: false, flip: true }),
      // ---- inspector ----
      jsxs('aside', { className: 'fw-insp', 'aria-label': 'Image controls', 'data-testid': 'fim-controls', 'data-tab': bodyTab, children: [
        sheetHead('fw-sheet-insp'),
        jsxs('div', { className: 'fw-dtabs fim-itabs', 'data-testid': 'fim-insp-tabs', children: [
          jsx(FwTabs, { label: 'Inspector', tabs: inspTabs, value: tabShown, onChange: id => (narrow && !sheet ? pickSheet(id) : setInspTab(id)) }, 't'),
          jsx('span', { className: 'fw-grow' }, 'g'),
          jsx(FwButton, { variant: 'ghost', icon: 'x', className: 'fw-dock-hide', 'data-testid': 'fim-insp-collapse', 'aria-label': 'Hide the inspector', title: 'Hide the inspector (Ctrl+[)', onClick: () => setControlsOpen(false) }, 'x')
        ] }, 'itabs'),
        ...tabPanel,
        // W-15 (DESIGN.md Inspector 3): every section reserves the action column, so header values end on one x.
        jsx('div', { ref: scrollRef, className: 'fw-insp-b', 'data-testid': 'image-workbench-body', hidden: bodyTab !== 'controls', onScroll: measureMore, children: jsxs(FwSectionColumn().Provider, { value: true, children: [
          ...(editOn && selDoc ? editInsp : []), // w15-img item 2: Edit without a picture has an empty inspector
          editOn ? null : jsx(FimModelHeader, { modelCatalog: w.modelCatalog, imageTarget: w.imageTarget, state: w.modelCatalogState, profile, onPreset: w.applyPreset, onRecheck: w.recheckModels, specV2: w.specV2, specV2Off: w.specV2Off, files: w.effectiveFiles, choice: w.fileChoices[profile] || null, onChooseFile: w.setFileChoice, liveFiles: w.liveFiles, onLoadFiles: w.loadLiveFiles }, 'model'),
          editOn ? null : jsxs(FwSection, { id: 'prompt', testid: 'fim-prompt', className: 'fim-prompt', title: 'Prompt', icon: 'pencil', summary: typed.trim() || 'empty', meta: typed.length ? `${typed.length} ${typed.length === 1 ? 'character' : 'characters'}` : null, metaTestid: 'prompt-count',
            // E3: the prompt folds; the compact (no sheet) layout hides the header, so it always shows there.
            open: promptOpen || (narrow && sheetValue !== 'controls'), onToggle: () => setPromptOpen(!promptOpen), children: [
            // w15-img item 4 (GEM-049): started from a plan slot, one quiet meta line names it; no button, no prose.
            frameContext ? jsx('div', { className: 'fw-faint fim-context', 'data-testid': 'fim-context', children: frameContext }, 'context') : null, w.imageTarget.descriptor && w.imageTarget.promptNote ? jsx('div', { className: 'fw-faint fim-context', 'data-testid': 'fim-prompt-note', children: w.imageTarget.promptNote }, 'pnote') : null, // w34-fix item 5: a JSON-caption model says so
            jsxs('div', { className: cn('fim-pwrap fw-composer', blocks.linked && 'has-style'), children: [
              blocks.linked ? jsx('div', { ref: markRef, className: 'fw-pmark', 'aria-hidden': 'true', children: blocks.markChildren() }, 'mark') : null,
              jsx('textarea', {
                ref: promptRef, rows: 3, value: typed, 'aria-label': 'Prompt', spellCheck: false,
                placeholder: 'Describe the picture…',
                onScroll: event => { if (markRef.current) markRef.current.scrollTop = event.currentTarget.scrollTop },
                onChange: event => setTyped(event.target.value)
              }, 'ta'),
              jsx('div', {
                className: 'fim-pgrip', role: 'separator', tabIndex: 0, 'aria-orientation': 'horizontal', 'aria-label': 'Prompt height', 'data-testid': 'fim-prompt-grip',
                title: 'Resize · Reset (double-click)', onPointerDown: gripDown, onDoubleClick: () => setPromptH(null), onKeyDown: gripKey,
                children: jsx('svg', { viewBox: '0 0 10 10', width: 10, height: 10, 'aria-hidden': true, focusable: 'false', children: jsx('path', { d: 'M9 3L3 9M9 6.5L6.5 9', stroke: 'currentColor', strokeWidth: 1.2, fill: 'none' }) })
              }, 'grip')
            ] }, 'wrap'),
            issue ? jsx('div', { className: dependencyWaiting(issue) ? 'fim-issue is-waiting' : 'fim-issue', role: dependencyWaiting(issue) ? 'status' : 'alert', 'data-testid': 'fim-issue', children: issue }, 'issue') : null
          ] }, 'prompt'),
          editOn ? null : jsxs(FwSection, { id: 'refs', testid: 'fw-refs', title: 'References', icon: 'refs', summary: refsSummary(w.imageTarget), open: secOpen(refsOpen), onToggle: secToggle(refsOpen, setRefsOpen), children: [
            w.imageTarget.descriptor ? jsx(ImageTargetMedia, { target: w.imageTarget, keptRows: w.keptRows, thumbs: w.thumbs, fileDrop: imp.slotDrop }) : jsx(EmptySurface, { skin: 'hint', className: 'fw-faint', 'data-testid': 'fw-refs-empty', children: 'No references' }, 'e')
          ] }, 'refs'),
          !editOn && w.imageTarget.descriptor ? jsx(TargetLoraSection, { target: w.imageTarget, lib: loraLib, open: secOpen(loraOpen), onToggle: secToggle(loraOpen, setLoraOpen), onBrowse: () => { setLoraOpen(true); setLorasOpen(true) } }, 'target-lora') : null,
          // w10-image item 6 (E19 Create): Model · Prompt · References · Generation · Style · LoRAs · Sampling.
          editOn ? null : w.imageTarget.descriptor ? jsx(FwSection, { id: 'sampling', testid: 'fim-sampling', title: 'Generation', icon: 'sliders', open: secOpen(generationOpen), onToggle: secToggle(generationOpen, setGenerationOpen), children: jsx(ImageTargetControls, { target: w.imageTarget }) }, 'sampling') : null,
          editOn || w.imageTarget.descriptor ? null : jsxs(FwSection, { id: 'generation', testid: 'fim-generation', title: 'Generation', icon: 'image', summary: `${panelSize ? `${w.sizeNow.width} × ${w.sizeNow.height}` : '1024 × 1024'} · seed ${seedShown}`, open: secOpen(generationOpen), onToggle: secToggle(generationOpen, setGenerationOpen), children: genRows.slice(3) }, 'generation'),
          editOn ? null : jsx(StyleSection, { FwSection, styles: blocks.styles, onBrowse: () => { setStyleOpen(true); setStylesOpen(true) }, onToggle: blocks.toggleStyle, onRemove: blocks.removeStyle, onReorder: blocks.reorderStyles, open: secOpen(styleOpen), onFold: secToggle(styleOpen, setStyleOpen) }, 'style'),
          // Item 16: LoRA sits under Style (both shape the look; same row component).
          !editOn && !w.imageTarget.descriptor && catalog // w27-catalog: also without catalog LoRA tiles (the browser lists the user's own)
            ? jsxs(FwSection, { id: 'lora', testid: 'fim-lora', title: 'LoRA', icon: 'lora', summary: loraSummary, open: secOpen(loraOpen), onToggle: secToggle(loraOpen, setLoraOpen),
                // WP8 B5: same add pattern as Style: '+' in the header opens the browser.
                action: jsx(FwButton, { variant: 'ghost', icon: 'plus', 'data-testid': 'fim-lora-add', 'aria-label': 'Add LoRA', disabled: w.pickedLoraOptions.length >= LORA_MAX, title: w.pickedLoraOptions.length >= LORA_MAX ? `Up to ${LORA_MAX} LoRAs` : 'Add LoRA', onClick: () => { setLoraOpen(true); setLorasOpen(true) } }),
                children: [
                // WP7: Power Lora Loader rows (WP8: reorderable, shared row component).
                jsx(LoraRows, { picked: w.pickedLoraOptions, off: w.loraOff, onReorder: w.reorderLoras, strengths: loraStrengths, setStrength: (key, n) => setLoraStrengths(current => ({ ...current, [key]: n })),
                  toggle: w.toggleLoraOff, remove: removeLora, lib: loraLib, catalogOptions: loraOptions, typed, onInsert: blocks.insertTrigger,
                  rawTitle: option => (profile === 'raw' && !w.loraOff[option.key] ? `Effective strength ${fimNumberText((renderSpec.loras.find(item => item.file === option.file) || {}).strength)}` : undefined) }, 'rows')
              ] }, 'lora')
            : null,
          editOn || w.imageTarget.descriptor ? null : jsxs(FwSection, { id: 'sampling', testid: 'fim-sampling', title: 'Sampling', icon: 'sliders', summary: `${sampling.steps} steps · CFG ${fimNumberText(sampling.cfg)}`, open: secOpen(samplingOpen), onToggle: secToggle(samplingOpen, setSamplingOpen), children: genRows.slice(0, 3) }, 'sampling'),
        ] }) }, 'body'),
        w.savedJobsNotice ? jsx('div', { className: 'fim-issue is-waiting fim-saved-jobs', role: 'status', 'data-testid': 'fim-saved-jobs-notice', title: w.savedJobsNotice.why, children: w.savedJobsNotice.text }, 'saved-jobs') : null,
        jsxs(InspectorFooter, { skin: 'image', className: 'fw-insp-f fw-insp-f-row', children: [
          jsx('div', { className: cn('fw-cue', !moreBelow && 'is-gone'), 'aria-hidden': 'true', 'data-testid': 'fim-more' }, 'cue'),
          jsx('div', { className: 'fw-sheetbtns', role: 'group', 'aria-label': 'Open a side sheet', children: inspTabs.map(tab =>
            jsx(FwButton, { variant: 'ghost', icon: { controls: 'sliders', layers: 'layers', history: 'history' }[tab.id], 'aria-label': tab.label, title: tab.label, 'data-testid': `fw-sheet-btn-${tab.id}`, 'aria-pressed': sheetValue === tab.id, onClick: () => (sheetValue === tab.id ? setSheet('') : pickSheet(tab.id)) }, tab.id)) }, 'sb'),
          // WP3 C7: Edit's primary action is Save mask (Fill ships with R4); Select and Mask ends with Cancel / OK.
          ...(sm ? [
            jsx('span', { className: 'fw-grow' }, 'g'),
            jsx(FwButton, { large: true, 'data-testid': 'fw-sm-cancel', title: 'Cancel (Esc)', onClick: smCancel, children: 'Cancel' }, 'c'),
            jsx(FwButton, { variant: 'primary', large: true, 'data-testid': 'fw-sm-ok', title: 'OK (Enter)', onClick: smOk, children: 'OK' }, 'o')
          ] : editOn && !selDoc ? [
          ] : editOn && boxFoot ? [
            ...boxFoot
          ] : editOn && editMode === 'adjust' ? [
            ...(devReset || [])
          ] : editOn && editMode === 'generate' ? [
            ...(genFoot || [])
          ] : editOn && editMode === 'crop' ? [
            ...(cropFoot || [])
          ] : editOn ? [
            jsx('span', { className: 'fw-grow' }, 'g'),
            jsx(FwButton, { variant: 'primary', large: true, icon: 'image', 'data-testid': 'fw-edit-export', disabled: !selAreaNow, title: selAreaNow ? 'Save the selection as a mask PNG' : 'Nothing selected', onClick: () => void selExportPng(), children: 'Save mask' }, 'export')
          ] : [
            // WP3 T1: the runs-on chip shared with Shoot; Image renders locally, so it shows nothing.
            jsx(RunsOnChip, { testid: 'fim-meta-line', local: true }, 'meta'),
            // w35-ui GEM-220 (maintainer review): no "Local · about N s" line; the footer is Generate × N like the other pages'.
            jsx('span', { className: 'fim-why fw-why', id: 'fim-generate-why', 'data-testid': 'fim-generate-why', role: 'status', title: whyShown || undefined, children: whyShown }, 'why'),
            // E1: Generate stays Generate; during a run it queues the next one.
            // The run on the stage has its own Stop (Esc); Jobs cancels any run.
            running ? jsx(FwButton, { large: true, icon: 'stop', className: 'fim-stop', 'data-testid': 'fim-stop', 'aria-label': 'Stop this run', title: 'Stop this run (Esc)', onClick: () => void cancelGeneration() }, 's') : null,
            jsxs(GenerateButton, { type: 'button', className: 'fw-btn fw-btn-primary fw-btn-lg fw-generate', 'data-testid': 'fim-generate', disabled: !canGenerate, disabledReason: !canGenerate ? `Generate · ${generateWhy || 'No prompt'}` : undefined, title: running && !generateWhy ? `Queue another run (${IS_MAC ? '⌘↵' : 'Ctrl+Enter'})` : generateTitle, 'aria-describedby': generateWhy ? 'fim-generate-why' : undefined, onClick: event => { if (event && event.detail > 1) return; submitGeneration() }, children: [
              // B7/D5: plain Generate, its shortcut lives in the tooltip.
              jsx('span', { children: busy ? 'Starting…' : 'Generate' }, 'l'),
              queued ? jsx('span', { className: 'fw-kbd fim-queued', 'data-testid': 'fim-queued', children: `${queued} waiting` }, 'q') : null
            ] }, 'g'),
            w.imageTarget.descriptor ? jsx(TargetBatchPicker, { target: w.imageTarget }, 'batch')
              : batchSpec && batchSpec.max > 1 ? jsx('div', { className: 'fw-box-n-sel fim-batch-n', 'data-testid': 'fim-batch-n', title: `Pictures per Generate (${batchSpec.min}–${batchSpec.max})`, children: jsx('select', { className: 'fw-select', 'aria-label': 'Pictures', value: String(w.runSize.batch), onChange: e => w.setRunSize({ batch: Number(e.target.value) }), children: Array.from({ length: batchSpec.max - batchSpec.min + 1 }, (_, i) => batchSpec.min + i).map(n => jsx('option', { value: String(n), children: `× ${n}` }, n)) }) }, 'batch') : null
          ])
        ] }, 'foot')
      ] }, 'insp'),
      // ---- tool rail ----
      jsx('div', { className: 'fw-rail', role: 'toolbar', 'aria-label': 'Tools', 'aria-orientation': 'vertical', 'data-testid': 'fw-rail', 'data-locked': sm ? 'true' : undefined, title: sm ? 'Select and Mask is open' : undefined, children: FW_TOOLS.filter(item => item.sep || item.live).map(item => item.sep
        ? jsx('span', { className: 'fw-rail-sep', 'aria-hidden': 'true' }, item.id)
        : jsx('button', { type: 'button', className: 'fw-btn fw-btn-ghost fw-btn-icon fw-tool', 'data-tool': item.id, 'aria-label': item.label, 'aria-pressed': item.live ? !sm && tool === item.id : undefined, 'aria-disabled': item.live && !sm ? undefined : 'true', title: sm ? undefined : item.title, onClick: () => { if (item.live && !sm) pickTool(item.id) }, children: jsx(FwIcon, { name: item.icon }) }, item.id)).concat(
        [...(editOn && editModes ? [jsx('span', { className: 'fw-rail-sep', 'aria-hidden': 'true' }, 'sep-modes'), editModes] : []), ...(upscaleRail && !sm ? upscaleRail : []), jsx('button', { type: 'button', className: 'fw-btn fw-btn-ghost fw-btn-icon fw-rail-q', 'data-testid': 'fw-rail-quick', 'aria-label': 'Quick mask', 'aria-pressed': quickMask, title: 'Quick mask (Q)', onClick: () => { if (view !== 'edit') { setView('edit'); setCompare(null) } setQuickMask(!quickMask) }, onDoubleClick: () => { if (view !== 'edit') { setView('edit'); setCompare(null) } setQuickMask(true); setQmOptsOpen(true) }, children: jsx(FwIcon, { name: 'quick' }) }, 'quick')]) }, 'rail'),
      // ---- options bar ----
      jsxs('div', { className: 'fim-barwrap', /* w15-img item 1: the bar is one 36 px row (DESIGN.md §2), Edit's tool options a line under it */ children: [jsxs('div', { className: 'fw-bar', 'data-testid': 'fw-bar', children: [
        jsx(FwButton, { variant: 'ghost', icon: 'sliders', className: 'fw-ctl-toggle', 'aria-pressed': controlsOpen, 'aria-label': controlsOpen ? 'Hide controls' : 'Show controls', title: `${controlsOpen ? 'Hide' : 'Show'} controls (Ctrl+[)`, onClick: () => setControlsOpen(!controlsOpen) }, 'ct'),
        jsx(FwSeg, { label: 'Workspace', className: 'fw-ws', testid: 'fw-workspace', options: wsOptions, value: view, onChange: id => { setView(id); setCompare(null) } }, 'ws'),
        docHead,
        agentNote ? jsx('span', { className: 'iwb-agent fw-agent' + (agentNote.refused ? ' is-refused' : ''), role: 'status', 'data-testid': 'agent-note', title: agentNote.title || agentNote.text, children: agentNote.text }, 'agent-' + agentNote.key) : null,
        jsx('span', { className: 'fw-grow' }, 'g'),
        editOn ? null : viewCompare,
        (view === 'result' && !compare && !showGrid) || editOn
          ? jsx(ImageZoomGroup, { on: Boolean(stagePicture), zoom, scale, zoomText, zoomMenu, zoomBtnRef, zoomBy, zoomFit, zoomActual, openZoomMenu, setZoomMenu, step: NAV_STEP }, 'zoom')
          : null,
        // w35-ui GEM-218 (maintainer review): no command-search button in the stage bar; Ctrl+K opens Hermes' palette.
      ] }, 'bar'), editBar] }, 'barwrap'),
      // ---- canvas ----
      jsxs('div', {
        ref: canvasRef, className: cn('fw-canvas', imp.over && 'is-import-over'), 'data-testid': 'fim-stage', 'data-tool': editOn ? tool : 'hand', onContextMenu: editOn ? event => event.preventDefault() : undefined, /* w20-img IMG-204: in Edit the whole stage is the suite's (Photoshop: canvas menus only) */ 'data-pan': canvasView.panAttr ? 'true' : undefined, 'aria-label': 'Picture', tabIndex: -1,
        ...canvasView.handlers,
        ...imp.canvasDrop,
        children: [
          canvasBody,
          ...imp.overlays,
          canvasView.minimap,
          canvasView.viewerClose,
          ...(editOn ? canvasOverlays : []),
          // WP3 T9: restoring settings says so once, as a short toast with Undo.
          restoreNote ? jsxs('div', { className: 'fw-toast', role: 'status', 'data-testid': 'restore-note', children: [
            jsx('span', { className: 'fw-toast-t', title: restoreNote.restored.join(' · '), children: `Settings from ${frameContext && restoreNote.label === frameContext ? 'the shot' : /^Picture (\d+)/.test(restoreNote.label) ? '#' + /^Picture (\d+)/.exec(restoreNote.label)[1] : restoreNote.label}` }, 't'),
            restoreNote.notRecorded.length || restoreNote.notApplied.length ? jsx('span', { className: 'fw-toast-miss', 'data-testid': 'restore-missing', title: [restoreNote.notRecorded.length ? `Not recorded: ${restoreNote.notRecorded.join(', ')}` : '', restoreNote.notApplied.length ? `Not applied: ${restoreNote.notApplied.join(', ')}` : ''].filter(Boolean).join(' · '), children: restoreNote.notRecorded.length ? `Not recorded: ${restoreNote.notRecorded.join(', ')}` : `Not applied: ${restoreNote.notApplied.join(', ')}` }, 'm') : null,
            restoreNote.undo ? jsx(FwButton, { variant: 'ghost', 'data-testid': 'restore-undo', onClick: restoreNote.undo, children: 'Undo' }, 'u') : null
          ] }, 'restore') : null,
          catalog ? jsx('div', { className: 'fw-vary fim-vary', hidden: view !== 'vary', children: jsx(VaryOneSetting, {
            catalog, selectedLoraOptions, manualEdit: true, current: varyCurrent, buildVariant, ownerScope: w.ownerScope,
            fetchPicture, keepJob, onOpen: openVaryCell, blocked: busy || Boolean(running), onRunningChange: onVaryRunning,
            bridgeRef: varyBridgeRef, onBridgeChange: scheduleBridgePublish, onCellsChange: setVaryCells,
            keptJobs, renderKeep: ({ key, ...props }) => jsx(FimKeepToggle, { ...props, small: true, testid: 'vary-cell-keep' }, key)
          }) }, 'vary') : null
        ]
      }, 'canvas'),
      // Create (E19): the takes of this session under the picture, picture + number only.
      !editOn && view === 'result' ? jsxs('div', { className: 'fim-capwrap', children: [jsx(ImageTakesStrip, { takes: takeStrip, current: stageId, onPick: pickStripTake, hermes: w.hermesRuns }, 'takes'), caption] }, 'capwrap') : caption,
      ...(editOn ? menuEl : []),
      zoomMenu ? jsx(FwZoomMenu, { at: zoomMenu, checked: presetOn, onPick: pickPreset, onClose: () => { setZoomMenu(null); if (zoomBtnRef.current) zoomBtnRef.current.focus({ preventScroll: true }) } }, 'zoom-menu') : null,
      // ---- style browser ----
      lorasOpen && !editOn
        ? jsx(LoraBrowser, { lib: loraLib, catalogOptions: w.imageTarget.descriptor ? [] : loraOptions, addedKeys: w.imageTarget.descriptor ? [] : selectedLoras, onAdd: row => (w.imageTarget.descriptor ? targetLoraAdd(w.imageTarget, { name: row.name || row.file, label: row.label }) : addLora(row)), onRemove: row => removeLora(row.keyId), onClose: () => setLorasOpen(false), typed, onInsert: blocks.insertTrigger }, 'loras')
        : null,
      stylesOpen && !editOn
        ? jsx(StyleBrowser, { applied: blocks.styles, onApply: blocks.addStyle, onClose: () => setStylesOpen(false) }, 'styles')
        : null,
    ]
  }) })
}

export { FilmSuiteImageModule };
