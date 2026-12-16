import { EmptySurface, FieldRow, GenerateButton, InspectorFooter, SideSheetHeader, Spinner, ToolbarButton } from "../../shared/ui/components/workstation.js";
// Migrated declarations: original text and comments preserved.
import { providerDescriptor, targetDescriptor, targetForMode, controlSummary } from "../../catalog/descriptors.js";
import { catalogControlLabel, catalogControls, catalogMediaControls, catalogOptionText, providerLabelFromCatalog, targetOptionLabel } from "../../catalog/targets/derive-provider-target.js";
import { countPromptWords, imageOwnerScope, wordCountLabel } from "../../image/builder-model/status-poll-limit.js";
import { mediaSubline } from "../../media/feed/normalize-media-item.js";
import { JOB_MODULE_LABEL, filmSuiteJobsQuery, plainFailure } from "../../page/jobs/film-suite-path.js";
import { generationHealthBlocks, generationHealthTone, generationRuntimeNote } from "../../shared/api/health/generation-health-request.js";
import { canCancelJob, elapsedClock, generationDurationMilliseconds } from "../../shared/api/jobs/normalize-status.js";
import { tidyError } from "../../shared/api/receipts/poll-request-body.js";
import { $shootContext, $shootStageTake, $shootTakeLabels } from "../../shared/api/state.js";
import { storageGet, storageSet } from "../../shared/api/storage.js";
import { FwIcon } from "../../shared/ui/icons.js";
import { FimBlock, FwButton, FwSection, FwSeg, FwTabs } from "../../shared/ui/primitives/slider.js";
import { UNDO_REDO_CSS, UndoRedoPair } from "../../shared/ui/components/undo-redo.js";
import { FIM_CSS, FW_CSS } from "../../shared/ui/theme.js";
import { dropHasMedia, mediaStreamUrl } from "../../shared/ui/thumbnails/media-stream-url.js";
import { MAX_KEYFRAMES, MAX_QUEUED, MODES, REASON_LABELS, SUBMIT_KEYS } from "../../shared/util/constants.js";
import { basename, desktopShell } from "../../shared/util/paths/is-url.js";
import { useEffect, useMemo, useRef, useState } from "../../shared/util/react.js";
import { MediaPreview } from "../cards/pending-row.js";
import { shootEntryReplayable } from "../classic/shoot-entry-replayable.js";
import { FSH_DOCK_TAB_KEY, FSH_PROMPT_MAX, FSH_SAFE_KEY } from "../composer/fsh-prompt-max.js";
import { FshCameraField, FshCount, FshPresetSeg, FshShotContext, FshShotSections, h3xFromArgs, isH3x } from "../panel/shot-sections.js";
import { FSH_STRIP_CSS, FshShotStrip } from "../panel/shot-strip.js";
import { FSH_TAKE_CSS, FshFinish, FshHistory, FshTakeMarks } from "../panel/take-panel.js";
import { FSH_MFILES_CSS, FshModelFiles } from "../panel/model-files.js";
import { continuationPreflightMessage } from "../continuation-prepare/format-media-audit-time.js";
import { ContinuationTimeline } from "../continuation/continuation-timeline.js";
import { TAKE_CONTINUATION_CSS, TakeContinuation, continuationTargets, lineageRows, relationLine, sameProviderContinuation, startContinuation, takeOffersContinuation } from "../continuation/take-continuation.js";
import { continueFacts, continueRefusal, footFacts, takeInWindowNode } from "../continuation/take-in-window.js";
import { AssetField } from "../keyframes/asset-field.js";
import { KeyframeEditor } from "../keyframes/keyframe-editor.js";
import { catalogRatioKey } from "../../catalog/targets/catalog-keyframes.js";
import { FshFadeScroll, FshMediaSlots } from "../media-slots/fsh-bin-drag.js";
import { fshFailureLine, fshLiveLine, fshMeasured, FSH_OOM, FSH_STRIP_MAX, FSH_TAKES_LIMIT, FshField, FshPlayer, FshPoster, FshQueueRow, FshTake, fshArgs, fshOrdinal, fshClip, fshConcurrentJobs, fshControlsMatch, fshEntry, fshMs, fshPrompt, fshRatio, fshTakeLine, fshTakeState, fshStateWord, useFshPoster } from "../takes/fsh-takes-limit.js"; import { useRemovedTakes } from "../takes/take-delete.js";
import { FSH_CSS } from "./fsh-css.js"; import { useFieldFocusLanding } from "./field-focus.js"; import { argsSeconds, keptFromArgs, secondsText } from "../parts/take-length.js";
import { FshNextLine, binDropHintFor, fshModelHead } from "./fsh-model-head.js";
import { useKeyframeFolders } from "./use-keyframe-folders.js";
import { failedTakeLevers, selectedModel, shootModelGroups } from "./shoot-model-groups.js";
import { $reviewOpen, closeReview } from "../review/take-review.js";
import { FSS_CSS, FshSoundSection } from "../sound/fsh-sound-section.js";
import { frameToKeyframe } from "../panel/frame-keyframe.js";
import { addTakeToCut, cutBlock } from "../panel/take-to-cut.js";
import { useShotHistory } from "../panel/shot-history.js";
import { $shootShotContext } from "../parts/use-shoot-actions.js"; import { useLedgerTakes } from "../parts/use-ledger-takes.js"; // w24-rest VID-030/035
import { useShotChain } from "../chain/use-shot-chain.js"; import { CHAIN_VIEW_CSS, ChainShootButton, ChainTakeCamera, chainToCut } from "../chain/chain-view.js";
import { PaneSplitters, useFrameWidth, usePaneWidths } from "../../shared/ui/components/panes.js";

const FSH_INSP_W_KEY = 'filmSuite.shoot.inspectorWidth'
const FSH_DOCK_W_KEY = 'filmSuite.shoot.dockWidth'
import { cn, useQuery, useValue } from "@hermes/plugin-sdk";
import { canRevealPath, revealPath } from "../../shared/api/runtime.js";
import { jsx, jsxs } from "react/jsx-runtime";


function FilmSuiteShootView({ wb, suite }) {
  // The page's project (the frame's context); the workbench's own decision first.
  const pageContext = useValue($shootContext)
  const project = wb.activeProject || (pageContext && pageContext.project) || null
  const ownerScope = imageOwnerScope(project)
  const now = wb.now
  const [stageId, setStageId] = useState(null)
  const [focusItem, setFocusItem] = useState(null)
  // Workstation frame: one side sheet at a time when the pane is narrow;
  // the dock shows the shown take (Take) or the media list (Bin).
  const [sheet, setSheet] = useState('')
  // Take continuation: the take whose "Bridge to" chooser is open in the Take tab.
  const [bridgeFor, setBridgeFor] = useState(null)
  // Shoot P1b: no saved choice -> Take while a take is shown, otherwise Bin (see dockShown below).
  // Video page (lane w3-video): Shot · Take · History on the right. The old Bin tab is gone (media has one
  // place, the Media column); a stored 'bin' reads as 'take'.
  const [dockTab, setDockTabState] = useState(() => { const saved = storageGet(FSH_DOCK_TAB_KEY, ''); return saved === 'bin' ? 'take' : ['shot', 'take', 'history'].includes(saved) ? saved : 'shot' })
  const setDockTab = next => { setDockTabState(next); storageSet(FSH_DOCK_TAB_KEY, next) }
  const [safeArea, setSafeAreaState] = useState(() => storageGet(FSH_SAFE_KEY, false) === true)
  const setSafeArea = next => { setSafeAreaState(next); storageSet(FSH_SAFE_KEY, next) }
  const promptRef = useRef(null)
  // "More": the last classic-only Shoot features. Collapsed until the user opens it; remembered like other page prefs.
  const [moreOpen, setMoreOpenState] = useState(() => storageGet(FSH_MORE_OPEN_KEY, false) === true)
  const setMoreOpen = next => { setMoreOpenState(next); storageSet(FSH_MORE_OPEN_KEY, next) }
  const [backfillLine, setBackfillLine] = useState(null)
  const moreRef = useRef(null)
  const [videoFailed, setVideoFailed] = useState('')
  const [copyNote, setCopyNote] = useState('')
  // Keyframes / Continue: the stage shows the classic editor (the SAME component
  // on the SAME workbench state) or the latest take. Entering a mode shows the editor.
  const [workView, setWorkView] = useState('editor')
  useEffect(() => { setWorkView('editor') }, [wb.mode])
  const generateRef = useRef(null)
  const frameRef = useRef(null)
  const frameW = useFrameWidth(frameRef)
  // Read the page's Jobs list from the shared cache; this view never fetches
  // it itself (no second poll).
  const listed = useQuery({ ...filmSuiteJobsQuery(ownerScope), enabled: false })
  const listedJobs = listed.data && Array.isArray(listed.data.jobs) ? listed.data.jobs : []; useLedgerTakes(wb, listedJobs, (wb.activeProject && wb.activeProject.project_id) || null, suite.focusRequest ? suite.focusRequest.id : '') // w24-rest VID-030
  const isH3 = wb.targetUsesSamplingState, chain = useShotChain(wb, project) // lane w9-chain-ui: the shot chain (guide, marks, Shoot again)
  // History (board E12): settings changes of this shot, per project, with Undo.
  const shotHistory = useShotHistory(wb, ownerScope)
  // Every non-FLUX target (H3, GMI Cloud …) renders from its catalog record.
  const isCat = wb.targetIsCatalog
  const typed = isCat ? wb.catalogPrompt : wb.prompt
  const setTyped = isCat ? wb.setCatalogPrompt : wb.setPrompt

  // Takes, newest first: what waits, what is being sent, what ran. "Take N" counts the whole list: a deleted take keeps
  // its place in the count and leaves every view (take-delete.js), so no other take is renumbered.
  const removed = useRemovedTakes(ownerScope), counted = useMemo(() => {
    const list = [
      ...wb.pending.map((entry, index) => ({ id: 'queued:' + entry.key, kind: 'queued', entry, position: index + 1 })).reverse(),
      ...(wb.outgoing ? [{ id: 'sending:' + wb.outgoing.key, kind: 'sending', entry: wb.outgoing }] : []),
      ...wb.jobs.map(job => ({ id: job.id, kind: 'job', job }))
    ]
    return list.map((take, index) => ({ ...take, label: `Take ${list.length - index}` }))
  }, [wb.pending, wb.outgoing, wb.jobs]), takes = useMemo(() => counted.filter(take => take.kind !== 'job' || !removed.has(take.id)), [counted, removed])
  useEffect(() => {
    const labels = {}
    for (const take of takes) labels[take.id] = take.label
    $shootTakeLabels.set(labels)
  }, [takes])

  // Open in Shoot (Media): put that clip on the stage.
  const focusN = suite.focusRequest ? suite.focusRequest.n : 0
  useEffect(() => {
    if (!suite.focusRequest) return
    setStageId(suite.focusRequest.id)
    setFocusItem(suite.focusRequest.item || null)
    setWorkView('take')
  }, [focusN])
  useEffect(() => { setCopyNote('') }, [stageId]); useFieldFocusLanding(frameRef, setDockTab, setSheet) // p13-vid GEM-054

  const picked = stageId ? takes.find(take => take.id === stageId) : null
  const stage = picked || (stageId && focusItem && focusItem.id === stageId ? null : takes[0] || null)
  const foreign = !picked && stageId && focusItem && focusItem.id === stageId ? focusItem : null
  const state = foreign ? 'media' : fshTakeState(stage)
  const stagePrompt = foreign ? foreign.prompt : fshPrompt(stage)
  const stageArgs = foreign ? {} : fshArgs(stage)
  const stageEntry = foreign ? null : fshEntry(stage)
  const ratio = fshRatio(stage ? (stageArgs.aspect_ratio || stageArgs.ratio) : isH3 ? wb.h3Aspect : isCat ? wb.catalogValue('ratio') || wb.catalogValue('aspect_ratio') : wb.aspectRatio)
  const stageJob = stage && stage.kind === 'job' ? stage.job : null
  const modelFps = Math.round(Number(wb.selectedTarget && wb.selectedTarget.output && wb.selectedTarget.output.fps) || 24)
  const shotCtx = useValue($shootShotContext)
  const canPlay = Boolean(stageJob && stageJob.savedPath && desktopShell()) && videoFailed !== stageJob.savedPath
  const posterSrc = useFshPoster(ownerScope, stageJob && stageJob.savedPath ? stageJob.id : '')
  const shownTakes = takes.slice(0, FSH_TAKES_LIMIT)
  const layout = 'none'
  // What a queued take waits behind: the take just ahead of it.
  const aheadOf = take => {
    if (!take || take.kind !== 'queued') return null
    const index = takes.indexOf(take)
    return index >= 0 && index + 1 < takes.length ? takes.slice(index + 1).find(other => ['queued', 'sending', 'running'].includes(fshTakeState(other))) || null : null
  }

  // Lane w30-fix3 item 1 (VID-168): keyframe folders join on the artist's action, never on open (use-keyframe-folders.js).
  const { kfFolders, kfAdding, kfGenerate, addKeyframeFolders, setKeyframesByHand } = useKeyframeFolders(wb)
  useEffect(() => { if (kfGenerate.current && !kfFolders.length && !kfAdding) { kfGenerate.current = false; generate() } }, [wb.approvedRoots, kfAdding])
  const contWhy = isCat ? continueRefusal(continueFacts(wb, takes, modelFps, fshArgs), modelFps) : '' // p9-vid VID-112: OUT in the held window
  const why = wb.targetUnavailable
    ? (wb.catalogLoading ? 'Loading models…' : 'This model is not available')
    : wb.outputBlock
      ? wb.outputBlock
      : wb.generationHealth && wb.generationHealth.reason_code === 'unreachable' && generationHealthBlocks(wb.generationHealth, wb.selectedProviderId, wb.selectedTargetId)
      ? wb.healthLabel // w39-p2-tester item 2: no engine is the true blocker, before an empty prompt (tester2: also before a catalog model's own empty-prompt block)
      : isCat && (wb.catalogBlock || contWhy)
      ? wb.catalogBlock || contWhy
      : kfAdding
      ? 'Adding the keyframe folders…'
      : !isCat && !typed.trim()
      ? 'No prompt'
      : wb.directedBlocker
        ? wb.directedBlocker
        : generationHealthBlocks(wb.generationHealth, wb.selectedProviderId, wb.selectedTargetId)
          ? wb.healthLabel
          : wb.preparingSource || wb.preparingContinuation || wb.preparingSelection
            ? 'Preparing the source clip…'
            : wb.pending.length >= MAX_QUEUED
              ? `The queue holds ${MAX_QUEUED} clips`
              : ''
  const canGenerate = !why && !wb.generateDisabled
  // p0-fix item 2: the missing input itself is not written out (the disabled primary says enough); facts stay.
  const whyShown = /^No prompt( or picture)?$/.test(why) ? '' : why
  const busyNow = wb.activeJobs.length || wb.pending.length || wb.outgoing
  const generate = () => {
    if (!canGenerate) return
    // The keyframe folders join first; the take is sent once the roots that hold them are in (effect below).
    if (kfFolders.length) { kfGenerate.current = true; void addKeyframeFolders(kfFolders).then(ok => { if (!ok) kfGenerate.current = false }); return }
    setStageId(null)
    setFocusItem(null)
    setWorkView('take')
    void wb.runSubmit()
  }
  const issue = wb.status.tone === 'error' || wb.status.tone === 'warn' ? wb.status.text : ''
  // Keyframes / Continue are offered exactly where the classic view offers them: FLUX targets
  // (never H3), and only when the catalog lists the target of that mode.
  const modeOffered = id => !isCat && Boolean(targetForMode(wb.catalog, wb.selectedProviderId, id))
  const modeOptions = FSH_MODES.filter(([id]) => modeOffered(id) || wb.mode === id)
  const workMode = Boolean(wb.selectedTarget?.capabilities?.keyframes || wb.selectedTarget?.capabilities?.continuation)
  // P3S-1 (VISION Never 5): Continue from this take stays on the take's provider (take-continuation.js).
  const continuationTarget = sameProviderContinuation(wb.catalog, wb.selectedTarget, stageJob)
  // Lane p6-vid (decision 6): a paired local H3 take continues inline through its own provider's Extend target.
  const mctxContinue = Boolean(takeOffersContinuation(stageJob) && continuationTargets(wb.catalog, stageJob.providerId).extend)
  const continueOffered = Boolean(continuationTarget) || mctxContinue
  const showWork = workMode && (takes.length === 0 || workView === 'editor'); const viewTake = Boolean(showWork && stageJob && state === 'done' && canPlay) // w26-player VID-030: the open track sits under the playing take (Resolve)
  const keyframeCount = wb.keyframes.filter(row => row.source && row.source.trim()).length
  // A file from Media ("Your folders") was applied: show the editor of its mode.
  useEffect(() => { if (suite.editorRequest) setWorkView('editor') }, [suite.editorRequest])

  const targets = (wb.catalog || []).filter(target => target.provider_id === wb.selectedProviderId)
  const pickProvider = value => {
    const first = targets.length && value === wb.selectedProviderId ? targets[0] : (wb.catalog || []).find(target => target.provider_id === value)
    if (!first) return
    wb.selectTarget(value, first.form_kind === 'directed' ? targetForMode(wb.catalog, value, wb.mode)?.id || first.id : first.id)
  }
  
  // Model list (like Hermes' model picker): Local first, then one group per provider (catalog names).
  const modelGroups = shootModelGroups(wb)
  const model = selectedModel(modelGroups)
  const reviewOpen = useValue($reviewOpen)
  const catSummary = () => {
    const parts = []
    for (const control of catalogControls(wb.selectedTarget)) {
      const summary = controlSummary({ ...control, label: catalogControlLabel(wb.selectedTarget, control) }, wb.catalogValue(control.id))
      if (summary) parts.push(summary)
    }
    return parts.join(' · ')
  }
  const settingsSummary = isCat ? catSummary()
    : [wb.durationRaw ? `${wb.durationSeconds} s` : 'Auto length', wb.aspectRatio === 'auto' ? 'Auto aspect' : wb.aspectRatio, wb.audio ? 'audio' : 'no audio', wb.seed ? `seed ${wb.seed}` : ''].filter(Boolean).join(' · ')
  const healthTone = generationHealthTone(wb.generationHealth, wb.selectedProviderId, wb.selectedTargetId)
  const healthText = wb.healthLabel
  const runtimeNote = generationRuntimeNote(wb.generationHealth, wb.selectedProviderId, wb.selectedTargetId)
  const providerName = (l => (l === wb.selectedProviderId ? '' : l))(providerLabelFromCatalog(wb.catalog, wb.selectedProviderId)) // VID-119: never the id while the catalog loads
  const healthTitle = healthTone === 'good'
    ? isH3
      ? 'Model, nodes and files checked · not rendered · video memory not checked'
      : isCat
        ? `${providerName} answered · not rendered`
        : `${wb.selectedTarget?.display_label || providerName || 'The model'} answered a check · not rendered`
    : wb.healthLabel
  const catMedia = isCat && !isH3 ? catalogMediaControls(wb.selectedTarget) : []

  // Failed take: the reason, a copy of it, and a real way back.
  const failReason = stageJob ? stageJob.tidiedMessage || tidyError(stageJob.message || '') || '' : ''
  const failRaw = stageJob ? String(stageJob.rawVendorDetail || stageJob.rawMessage || stageJob.message || failReason) : ''
  const oom = state === 'failed' && FSH_OOM.test(failRaw)
  const failNamed = stageJob ? fshFailureLine(stageJob.reasonCode, stageJob) : null, copyText = stageJob && stageJob.reasonText ? String(stageJob.reasonText) : failNamed || failRaw.replace(/^\s*(?:Generation (?:submission failed|request is invalid|request was refused)\s*:\s*)+/i, '')
  const concurrent = oom ? fshConcurrentJobs(stageJob, listedJobs) : []
  const levers = failedTakeLevers(stageEntry, wb.catalog)
  const replayable = state === 'failed' && shootEntryReplayable(stageEntry)
  const sameTarget = replayable && stageEntry.providerId === wb.selectedProviderId && stageEntry.targetId === wb.selectedTargetId
  const retryBlocked = sameTarget && generationHealthBlocks(wb.generationHealth, wb.selectedProviderId, wb.selectedTargetId) ? wb.healthLabel
    : sameTarget && wb.pending.length >= MAX_QUEUED ? `The queue holds ${MAX_QUEUED} clips` : ''
  // A finished take that barely moves (the backend measured its motion). A continuation is judged relative to its source
  // take (barelyMoves), every other take by its own motion. w35-ui GEM-222: not shown on the stage; published for Hermes
  // (continuo_suite_state video.take), who re-rolls the seed with continuo_video_submit.
  const barely = state === 'done' && Boolean(stageJob && (typeof stageJob.barelyMoves === 'boolean' ? stageJob.barelyMoves : stageJob.frozen))
  const takeFact = stageJob && state === 'done' ? { take_id: String(stageJob.id || ''), barely_moves: barely, motion_activity: Number.isFinite(Number(stageJob.motionActivity)) && stageJob.motionActivity !== null ? Number(stageJob.motionActivity) : null } : null
  const takeFactKey = takeFact ? JSON.stringify(takeFact) : ''
  useEffect(() => { $shootStageTake.set(takeFact); return undefined }, [takeFactKey])
  useEffect(() => () => $shootStageTake.set(null), [])
  const retry = async () => {
    if (!sameTarget || retryBlocked) return
    const queued = await wb.retryJob(stageJob)
    if (queued) { setStageId(null); setFocusItem(null) }
  }
  const loadAndFocus = () => {
    wb.editInCreate(stageJob)
    setTimeout(() => { if (generateRef.current) generateRef.current.focus() }, 0)
  }
  const copyError = async () => {
    try {
      const clip = typeof navigator !== 'undefined' ? navigator.clipboard : null
      if (!clip || typeof clip.writeText !== 'function') throw new Error('the clipboard is not available here')
      // Lane w12-o-shoot-cut item 6 (M-204): the reason (reason_text, else the named cause), never the
      // "Generation request is invalid:" prefix; an unnamed failure keeps its raw words.
      await clip.writeText(copyText)
      setCopyNote('Copied')
    } catch (error) {
      setCopyNote(`Copy failed: ${error && error.message ? error.message : 'unknown reason'}`)
    }
  }
  const matches = stageEntry ? fshControlsMatch(wb, stageEntry) : false
  // Use these settings: a take sent with its frames (a length on the model's grid) brings that length back too.
  const useSettings = job => { wb.editInCreate(job); if (job && job.entry && isH3x({ provider_id: job.entry.providerId, id: job.entry.targetId })) setTimeout(() => { wb.setH3x(h3xFromArgs(job.entry.args || {})); const kept = keptFromArgs(job.entry.args, modelFps); if (kept) wb.setTakeLength(kept) }, 0) }

  // "More": every item reuses the workbench state and handlers the classic pane uses.
  // An item is drawn only where classic would offer it.
  const heldN = wb.heldQueue.length, queuedN = wb.pending.length
  const moreSummary = [queuedN ? `${queuedN} waiting` : '', heldN ? `${heldN} need${heldN === 1 ? 's' : ''} your OK` : ''].filter(Boolean).join(' · ')
  const takeLabelOf = key => { const hit = takes.find(take => take.id === 'queued:' + key); return hit ? hit.label : '' }
  const moveQueued = (key, delta) => wb.setPending(current => {
    const from = current.findIndex(item => item.key === key), to = from + delta
    if (from < 0 || to < 0 || to >= current.length) return current
    const next = [...current]
    ;[next[from], next[to]] = [next[to], next[from]]
    return next
  })
  const dropQueued = key => wb.setPending(current => current.filter(item => item.key !== key))
  const runBackfill = async () => { setBackfillLine(null); const result = await wb.backfillRecipes(); if (result) setBackfillLine(result) }
  const moreBody = jsxs('div', { className: 'fsh-stack fsh-more-body', children: [
    // Lane p5c-frm (VID-057/061, Project charter decision 2): no Output folder / Browse… / File name here: every page writes
    // into the project's one output folder (Project settings); a project-less take goes to Downloads as before.
    wb.selectedTarget?.capabilities?.version
      ? jsxs('div', { className: 'fsh-more-grp', 'data-testid': 'fsh-more-version', children: [
          jsx(FshField, { label: 'Model version', children: jsx('input', { type: 'text', 'aria-label': 'Model version', 'data-testid': 'fsh-version', value: wb.version, placeholder: 'Latest', spellCheck: false, onChange: event => wb.setVersion(event.target.value) }) }, 'v')
        ] }, 'ver')
      : null,
    !isCat
      ? jsxs('div', { className: 'fsh-more-grp', 'data-testid': 'fsh-more-recipe', children: [
          jsx('div', { className: 'fim-label', children: 'Settings from a video' }, 'l'),
          jsxs('div', {
            role: 'button', tabIndex: 0, 'aria-label': 'Settings from a video', 'data-testid': 'fsh-recipe-drop', 'data-over': wb.recipeDropOver ? '1' : '0',
            className: cn('fsh-drop', wb.recipeDropOver && 'is-over'),
            onDragOver: event => { if (!dropHasMedia(event)) return; event.preventDefault(); wb.setRecipeDropOver(true) },
            onDragLeave: () => wb.setRecipeDropOver(false),
            onDrop: wb.restoreFromDrop,
            onKeyDown: event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void wb.restoreFromFile() } },
            children: [wb.recipeDropOver ? 'Release to use its settings' : '']
          }, 'drop'),
          jsx(ToolbarButton, { type: 'button', className: 'fim-btn', 'data-testid': 'fsh-recipe-pick', title: 'Read the prompt and settings a video was made with and put them back into the controls', onClick: () => void wb.restoreFromFile(), children: 'Use settings from a file…' }, 'pick')
        ] }, 'rec')
      : null,
    heldN
      ? jsxs('div', { className: 'fsh-more-grp', 'data-testid': 'fsh-more-held', children: [
          jsxs('div', { className: 'fsh-more-h', children: [
            jsx('span', { className: 'fim-label', title: 'From before the update · not sent automatically', children: `Needs your OK · ${heldN}` }, 'l'),
            heldN > 1 ? jsx(ToolbarButton, { type: 'button', className: 'fim-btn', 'data-testid': 'fsh-held-discard-all', title: 'Remove all of them without sending any', onClick: () => wb.discardHeld(), children: 'Remove all' }, 'd') : null
          ] }, 'h'),
          ...wb.heldQueue.map(entry => jsxs(FshQueueRow, { entry, kind: 'held', children: [
            jsx(ToolbarButton, { type: 'button', className: 'fim-btn', 'data-testid': 'fsh-held-resume', 'aria-label': `Send: ${(entry.args && entry.args.prompt) || 'this take'}`, onClick: () => wb.resumeHeld(entry.key), children: 'Send' }, 'r'),
            jsx(ToolbarButton, { type: 'button', className: 'fim-btn', 'data-testid': 'fsh-held-discard', 'aria-label': `Remove: ${(entry.args && entry.args.prompt) || 'this take'}`, onClick: () => wb.discardHeld(entry.key), children: 'Remove' }, 'x')
          ] }, entry.key))
        ] }, 'held')
      : null,
    queuedN
      ? jsxs('div', { className: 'fsh-more-grp', 'data-testid': 'fsh-more-queue', children: [
          jsxs('div', { className: 'fsh-more-h', children: [
            jsx('span', { className: 'fim-label', children: `Waiting · ${queuedN}` }, 'l'),
            jsx(ToolbarButton, { type: 'button', className: 'fim-btn', 'data-testid': 'fsh-queue-clear', title: 'Remove every waiting take without sending it', onClick: () => wb.setPending([]), children: 'Remove all' }, 'c')
          ] }, 'h'),
          ...wb.pending.map((entry, index) => jsxs(FshQueueRow, { entry, kind: 'queued', label: takeLabelOf(entry.key), children: [
            queuedN > 1 ? jsx(ToolbarButton, { type: 'button', className: 'fim-btn', 'data-testid': 'fsh-queue-up', 'aria-label': `Send ${takeLabelOf(entry.key) || 'this take'} earlier`, disabled: index === 0, onClick: () => moveQueued(entry.key, -1), children: '↑ Earlier' }, 'u') : null,
            queuedN > 1 ? jsx(ToolbarButton, { type: 'button', className: 'fim-btn', 'data-testid': 'fsh-queue-down', 'aria-label': `Send ${takeLabelOf(entry.key) || 'this take'} later`, disabled: index === queuedN - 1, onClick: () => moveQueued(entry.key, 1), children: '↓ Later' }, 'd') : null,
            jsx(ToolbarButton, { type: 'button', className: 'fim-btn', 'data-testid': 'fsh-queue-remove', 'aria-label': `Remove ${takeLabelOf(entry.key) || 'this take'} from the waiting list`, onClick: () => dropQueued(entry.key), children: 'Remove' }, 'x')
          ] }, entry.key))
        ] }, 'queue')
      : null,
    wb.jobs.length
      ? jsxs('div', { className: 'fsh-more-grp', 'data-testid': 'fsh-more-backfill', children: [
          jsx('div', { className: 'fim-label', children: 'Older videos' }, 'l'),
          jsx(ToolbarButton, { type: 'button', className: 'fim-btn', 'data-testid': 'fsh-backfill', title: backfillLine ? backfillLine.text : 'Write the prompt and settings into earlier finished videos that do not carry them', 'data-result': backfillLine ? backfillLine.tone : undefined, disabled: wb.backfilling, onClick: () => void runBackfill(), children: wb.backfilling ? 'Adding settings…' : 'Add settings to older videos' }, 'b'),
          // Lane p5b-vid (VID-056): the result is a fact in the button's tooltip, not a status line.
        ] }, 'bf')
      : null
  ] })
  // The classic components, unchanged, on the shared workbench state (no copy kept here).
  // A catalog keyframe track: last frame from the take's real frame count, the
  // catalog's fit note instead of a per-row fit, and (keyframes-to-video) the
  // first and last position named as the opening and closing frame.
  const kfControl = wb.keyframesControl
  const kfEnds = Boolean(kfControl && wb.selectedTarget?.mode === 'keyframes_to_video')
  const kfDuration = catalogControls(wb.selectedTarget).find(control => control.id === 'duration_seconds')
  const binScope = (suite.openingFrame && suite.openingFrame.ownerScope) || ownerScope
  // R-12: no instruction lines; the track shows First / Last / Guide on the pictures and the
  const binDropHint = binDropHintFor(wb, catMedia, isCat)
  // model's fit note sits in the track's title.
  const keyframePane = jsxs('div', { className: 'fsh-work-in', children: [
    jsx(KeyframeEditor, kfControl
      ? { value: wb.keyframes, onChange: setKeyframesByHand, maxFrame: wb.catalogMaxFrame, invalidIds: wb.catalogInvalidKeyframeIds, onNotice: text => wb.note(text, 'warn'),
          aspectRatio: catalogRatioKey(wb.catalogValue('aspect_ratio')), onAspectRatio: () => {}, durationCap: Number(kfDuration && kfDuration.max) || 15,
          onDuration: seconds => wb.setCatalogValue('duration_seconds', String(seconds)), fitNote: kfControl.note || 'fitted by the model',
          roles: kfEnds ? 'ends' : 'guides', ownerScope: binScope, hint: binDropHint, chain: chain.active ? { ...chain, max: Number(chain.manifest.keyframes && chain.manifest.keyframes.max) || MAX_KEYFRAMES, placement: chain.manifest.keyframes && chain.manifest.keyframes.placement, approvedRoots: [...(wb.approvedRoots || [])] } : null }
      : { value: wb.keyframes, onChange: wb.setKeyframes, maxFrame: wb.maxFrame, invalidIds: wb.invalidKeyframeIds, onNotice: text => wb.note(text, 'warn'),
          aspectRatio: wb.aspectRatio, onAspectRatio: wb.setAspectRatio, durationCap: wb.durationCap, onDuration: seconds => wb.setDurationText(String(seconds)), ownerScope: binScope, hint: binDropHint }, 'kf')
  ] })
  const continuePane = jsxs('div', { className: 'fsh-work-in is-continue', children: [
    jsx('p', { className: 'fsh-wnote', children: MODES.video_continuation.detail }, 'n'),
    wb.video
      ? jsx(ContinuationTimeline, { source: wb.video, approvedRoots: wb.approvedRoots, preparing: wb.preparingSelection, playing: wb.preparingPlayback, onPrepare: range => void wb.prepareSelectedContinuation(range), onPlay: range => void wb.playContinuationSelection(range), onRangeChange: wb.setContinuationRange }, 'tl')
      : jsx('p', { className: 'fsh-wnote', 'data-testid': 'fsh-cont-empty', children: 'No source clip' }, 'e')
  ] })
  const workPane = wb.selectedTarget?.capabilities?.keyframes ? keyframePane : wb.selectedTarget?.capabilities?.continuation ? continuePane : null
  const continueFrom = job => {
    if (takeOffersContinuation(job) && continuationTargets(wb.catalog, job.providerId).extend) { startContinuation(wb, 'extend', job); setWorkView('take'); return }
    const args = fshArgs({ kind: 'job', job })
    if (!continuationTarget || continuationTarget.provider_id !== job.providerId) return
    wb.selectTarget(continuationTarget.provider_id, continuationTarget.id)
    wb.useMediaContinuation({ path: job.savedPath, name: basename(job.savedPath), duration: Number(args.duration_seconds ?? args.duration) || 0, bytes: Number(job.bytes) || 0 })
    setWorkView('editor')
  }

  // Lane w11-fixa (M-18): the local default (a keyframe model) opens in work mode; its idle viewer says what will appear
  // there too, as the empty stage always did (it was a blank box on a fresh Video page).
  const stageBox = (() => {
    if (state === 'empty') {
      return jsx('div', { className: 'fim-rbox fsh-box', 'data-testid': 'fsh-box', 'data-state': state, children: jsx(EmptySurface, { skin: 'result', className: 'fim-rbox-empty', children: null }) })
    }
    if (state === 'media') {
      return jsx('div', { className: 'fim-rbox fsh-box', 'data-testid': 'fsh-box', 'data-state': state, children: jsxs('div', { className: 'fsh-media', children: [
        jsx(FshPoster, { ownerScope, id: foreign.id, alt: foreign.label }, 'p'),
        jsx('span', { className: 'fsh-note', 'data-testid': 'fsh-foreign-note', children: 'This clip was made outside this Video history, so only its poster frame is shown.' }, 'n')
      ] }) })
    }
    if (state === 'queued' || state === 'sending' || state === 'running') {
      return jsx('div', { className: cn('fim-rbox fsh-box', state !== 'queued' && 'is-running'), 'data-testid': 'fsh-box', 'data-state': state, children: jsxs('div', { className: 'fim-wait fsh-wait', role: 'status', children: [
        state === 'queued'
          ? jsx('span', { className: 'fsh-glyph', 'data-glyph': 'clock', 'aria-hidden': true, children: '◷' }, 'g')
          : jsx('span', { className: 'fsh-glyph', 'data-glyph': 'spinner', 'aria-hidden': true, children: jsx(Spinner, { label: 'Running', size: 'lg' }) }, 'g'),
        jsx('span', { 'data-testid': 'fsh-stage-line', 'data-surface': 'stage-line', title: state === 'queued' && stageJob ? 'Place in the shared line' : 'The clock runs from when Generate was pressed.', children: fshTakeLine(stage, now, wb, aheadOf(stage)) }, 't')
      ] }) })
    }
    if (state === 'failed') {
      return jsx('div', { className: 'fim-rbox fsh-box', 'data-testid': 'fsh-box', 'data-state': state, children: jsxs('div', { className: 'fsh-failed', role: 'alert', children: [
        jsx('b', { className: 'fim-fail', children: `✕ ${REASON_LABELS[stageJob.outcome] || 'Generation failed'}` }, 'b'),
        jsx('p', { className: 'fsh-reason', 'data-testid': 'fsh-fail-plain', children: stageJob.reasonText ? stageJob.reasonText : failNamed || (failRaw ? plainFailure(failRaw) : 'No reason was given.') }, 'r'),
        failReason ? jsxs('details', { className: 'fsh-fail-details', 'data-diagnostic': 'true', children: [jsx('summary', { children: 'Details' }, 's'), jsx('p', { className: 'fsh-reason select-text', 'data-testid': 'fsh-fail-reason', children: failReason }, 'r')] }, 'det') : null,
        oom
          ? jsxs('p', { className: 'fsh-hint', 'data-testid': 'fsh-oom-hint', children: [
              'What to try: ',
              concurrent.length
                ? jsx('span', { 'data-testid': 'fsh-oom-concurrent', children: `The Jobs list records ${concurrent.length === 1 ? 'another job' : `${concurrent.length} other jobs`} running while this take ran: ${concurrent.map(other => `${JOB_MODULE_LABEL[other.module] || other.module} “${fshClip(other.label, 40)}”`).join(', ')}. They share the video memory. ` }, 'c')
                : null,
              levers.length ? `A lower ${levers.join(' or a lower ')} needs less memory.` : ''
            ] }, 'h')
          : null,
        jsxs('div', { className: 'fsh-fail-actions', children: [
          replayable && sameTarget
            ? jsx('button', { type: 'button', className: 'fim-generate fsh-retry', 'data-testid': 'fsh-retry', disabled: Boolean(retryBlocked), title: retryBlocked || 'Retry as a new take', onClick: () => void retry(), children: 'Retry' }, 'retry')
            : stageJob.entry
              ? jsx('button', { type: 'button', className: 'fim-generate fsh-retry', 'data-testid': 'fsh-load-retry', title: replayable ? 'Load settings (the take used another model)' : 'Load settings (the take cannot be resent as it was)', onClick: loadAndFocus, children: 'Load settings' }, 'load')
              : null,
          jsx(ToolbarButton, { type: 'button', className: 'fim-btn', 'data-diagnostic': 'true', 'data-testid': 'fsh-copy-error', title: 'Copy the full error text', onClick: () => void copyError(), children: 'Copy error' }, 'copy'),
          retryBlocked ? jsx('span', { className: 'fsh-why', children: retryBlocked }, 'why') : null,
          copyNote ? jsx('span', { className: 'fsh-why', role: 'status', 'data-testid': 'fsh-copy-note', children: copyNote }, 'cn') : null
        ] }, 'a')
      ] }) })
    }
    if (canPlay) {
      return jsx(FshPlayer, { src: mediaStreamUrl(stageJob.savedPath), poster: posterSrc, label: stagePrompt || 'Clip', fps: fshMs(Number(stageArgs.fps)), frames: stageJob.mctx && Number.isInteger(stageJob.mctx.delivered_frames) ? stageJob.mctx.delivered_frames : null, onError: () => setVideoFailed(stageJob.savedPath) })
    }
    return jsx('div', { className: 'fim-rbox fsh-box', 'data-testid': 'fsh-box', 'data-state': state, children: jsxs('div', { className: 'fsh-media', children: [
      jsx(FshPoster, { ownerScope, id: stageJob.id, alt: stagePrompt }, 'p'),
      jsx('span', { className: 'fsh-note', 'data-testid': 'fsh-noplay', children: desktopShell() ? 'The clip file could not be opened here. Show it in its folder instead.' : 'Playback needs the Hermes desktop app.' }, 'n')
    ] }) })
  })()

  const stageActions = stageJob
    ? [
        (state === 'running' || state === 'queued') && canCancelJob(stageJob)
          ? jsx(ToolbarButton, { type: 'button', className: 'fim-btn', 'data-testid': 'fsh-cancel', disabled: wb.cancellingIds.includes(stageJob.id), onClick: () => void wb.cancelJob(stageJob), children: wb.cancellingIds.includes(stageJob.id) ? 'Cancelling…' : 'Cancel' }, 'cancel')
          : null,
      ].filter(Boolean)
    : []
  // Take tab (lane w3-video): the take's own actions.
  const takeActions = stageJob
    ? [
        stageJob.entry && matches ? jsx('span', { className: 'fsh-match', 'data-testid': 'fsh-matches', children: 'The controls hold these settings' }, 'match') : null,
        (stageJob.entry && !matches) || (state === 'done' && stageJob.savedPath && continueOffered) ? jsx('div', { className: 'fsh-tk-row', role: 'group', 'aria-label': 'Take settings', children: [
          stageJob.entry && !matches ? jsx(FwButton, { 'data-testid': 'fsh-reuse', title: 'Put this take’s prompt and settings back into the controls', onClick: () => useSettings(stageJob), children: 'Use these settings' }, 'reuse') : null,
          state === 'done' && stageJob.savedPath && continueOffered ? jsx(FwButton, { 'data-testid': 'fsh-continue-take', title: 'Continue from this take', onClick: () => continueFrom(stageJob), children: 'Continue from this take' }, 'cont') : null
        ] }, 'row-a') : null,
        state === 'done' ? jsx(FshFinish, { wb, job: stageJob }, 'finish') : null
      ].filter(Boolean)
    : []
  const kfLaneOn = Boolean(wb.keyframesControl || wb.selectedTarget?.capabilities?.keyframes)
  const [kfBusy, setKfBusy] = useState(false)
  const grabKeyframe = async () => {
    if (!kfLaneOn || kfBusy || !stageJob || !canPlay) return
    setKfBusy(true)
    try {
      const done = await frameToKeyframe({ wb, video: frameRef.current && frameRef.current.querySelector('[data-testid="fsh-video"]'), job: stageJob, label: stage ? stage.label : 'Take',
        fps: fshMs(Number(stageArgs.fps)) || 24, ownerScope, maxFrame: Number(wb.keyframesControl ? wb.catalogMaxFrame : wb.maxFrame) || 0,
        max: Number(wb.keyframesControl && wb.keyframesControl.max) || MAX_KEYFRAMES })
      if (done) say(done.text, done.tone)
    } finally { setKfBusy(false) }
  }
  // A finished tool action says what it did (the footer line shows only problems).
  const [doneNote, setDoneNote] = useState(null)
  useEffect(() => { if (!doneNote) return undefined; const t = setTimeout(() => setDoneNote(null), 8000); return () => clearTimeout(t) }, [doneNote])
  useEffect(() => { if (wb.status.tone === 'done' && wb.status.text) setDoneNote({ text: wb.status.text, n: Date.now() }) }, [wb.status]) // a hand-off's note (Use as blockout)
  const say = (text, tone) => { if (tone === 'warn' || tone === 'error') wb.note(text, tone); else setDoneNote({ text, n: Date.now() }) }
  // Take tab primary (board E12): Add to cut.
  const [cutBusy, setCutBusy] = useState(false)
  const cutWhy = cutBlock(project, stageJob, state), chainTake = Boolean(stageJob && chain.active && chain.takeOf(stageJob.id))
  const addToCut = async () => {
    if (cutWhy || cutBusy) return
    setCutBusy(true)
    try { const out = chainTake ? await chainToCut(project, chain, stageJob, stage ? stage.label : 'Take') : await addTakeToCut(project, stageJob, stage ? stage.label : 'Take'); say(out.text, out.ok ? 'ok' : 'warn') } finally { setCutBusy(false) }
  }
  // Tools under the viewer (icons; the same handlers the caption buttons had).
  // Lane w10-video item 4 (board E12): the tool row is always there; a tool that does not apply now is
  // disabled and its tooltip says why (disable, never hide the row).
  const takeDone = Boolean(stageJob && state === 'done')
  const lastOwn = (shotHistory.changes || []).find(row => row && row.who === 'you' && row.kind === 'settings' && !row.undone && row.before)
  const tools = [
    { icon: 'safe', testid: 'fsh-safe', label: 'Safe area', title: safeArea ? 'Hide the safe area (action 90 %, title 80 %)' : 'Show the safe area (action 90 %, title 80 %)', pressed: safeArea, run: () => setSafeArea(!safeArea) },
    { icon: 'kf-track', testid: 'fsh-tool-editor', label: 'Keyframe track', title: workMode ? (showWork ? (takes.length ? 'Hide the keyframe track' : 'Hide the keyframe track · No take to show instead') : 'Edit the keyframe track') : 'Keyframe track · This model has none', // w36-disabled GEM-204: with no take the editor is the only view, so the tool is off (40 %, reason), not a pressed toggle.
      pressed: workMode && !(showWork && !takes.length) ? showWork : undefined, disabled: !workMode || (showWork && !takes.length),
      run: () => { if (showWork) { setStageId(null); setWorkView('take') } else setWorkView('editor') } },
    { icon: 'reveal', testid: 'fsh-reveal', label: 'Show in folder', title: takeDone && canRevealPath() ? 'Show in folder' : 'Show in folder · No take shown', disabled: !(takeDone && canRevealPath()), run: () => void revealPath(stageJob.savedPath) },
    { icon: 'expand', testid: 'fsh-open-large', label: 'Open large', title: takeDone && suite.onOpenLarge && suite.hasItem && suite.hasItem(stageJob.id) ? 'Big view of this clip' : 'Open large · No take shown', disabled: !(takeDone && suite.onOpenLarge && suite.hasItem && suite.hasItem(stageJob.id)), run: event => suite.onOpenLarge(stageJob.id, null, event && event.currentTarget) },
    { icon: 'library', testid: 'fsh-open-media', label: 'Open in Media', title: takeDone && suite.onOpenMedia ? 'Open in Media' : 'Open in Media · No take shown', disabled: !(takeDone && suite.onOpenMedia), run: () => suite.onOpenMedia(stageJob.id) },
    // Board E12 (lane w4-video): the frame of the shown take at the playhead becomes a keyframe at the
    // same frame of the shot's keyframe track (the agent's chain: media frame -> image import -> stage).
    { icon: 'kf', testid: 'fsh-frame-kf', label: 'Frame at playhead → Keyframe',
      disabled: !(canPlay && state === 'done') || !kfLaneOn || kfBusy, title: !(canPlay && state === 'done') ? 'Frame at playhead → Keyframe · No take shown' : !kfLaneOn ? 'Frame at playhead → Keyframe · This model has no keyframe track' : kfBusy ? 'Frame at playhead → Keyframe · Working…' : 'Frame at playhead → Keyframe (K)',
      run: () => void grabKeyframe() }
  ]

  const recorded = foreign
    ? mediaSubline(foreign)
    : [
        stageEntry && stageEntry.targetLabel,
        relationLine(stageJob, takes),
        state === 'done' && fshMeasured(stage) ? fshMeasured(stage).text : argsSeconds(stageArgs, modelFps) !== null ? `${state === 'done' ? '' : 'requested '}${secondsText(argsSeconds(stageArgs, modelFps))} s` : '',
        stageJob && generationDurationMilliseconds(stageJob) !== null ? `took ${elapsedClock(generationDurationMilliseconds(stageJob))}` : ''
      ].filter(Boolean).join(' · ')
  // Shoot P1b: the caption keeps only the actions (P2 redoes takes); the shown take's
  // name and recorded line sit in the viewer bar, its prompt and settings in the dock.
  // w35-ui GEM-222 (maintainer review): "This take barely moves" and New seed left the stage (the artist sees it when it
  // plays); Hermes reads the fact in continuo_suite_state video.take and re-rolls the seed itself. The take card keeps its mark.
  // Lane w4-video item 5: the caption is drawn (and its height reserved) only when it holds something.
  const capFull = Boolean(stageActions.length)
  const caption = state !== 'empty'
    ? jsx('div', { className: 'fsh-caption', 'data-testid': 'fsh-caption', children: [stageActions.length ? jsx('div', { className: 'fsh-actions', children: stageActions }, 'a') : null] }, 'cap')
    : null
  // Lane p5e-vid (charter Video 11): with no take the viewer head is the shot and its spec, like Resolve's viewer title.
  const numOr = (v, unit) => v !== '' && v !== null && v !== undefined && Number(v) > 0 ? `${Number(v)} ${unit}` : ''
  const shotSpec = [wb.takeLength ? `${secondsText(wb.takeLength.seconds)} s` : numOr(isCat ? wb.catalogValue('duration_seconds') : wb.durationRaw ? wb.durationSeconds : '', 's'), String((isCat ? wb.catalogValue('aspect_ratio') || wb.catalogValue('ratio') : wb.aspectRatio !== 'auto' && wb.aspectRatio) || '').replace(/\s*\(.*\)$/, ''), numOr(isCat ? wb.catalogValue('megapixels') : '', 'MP')].filter(Boolean).join(' · ')
  const shotHead = state === 'empty' ? jsxs('span', { className: 'fsh-vtitle', 'data-testid': 'fsh-vhead', 'data-doc-title': '', children: [jsx('span', { className: 'fsh-showing', 'data-testid': 'fsh-vhead-shot', title: (shotCtx && shotCtx.label) || 'Shot', children: (shotCtx && shotCtx.label) || 'Shot' }, 's'),
    shotSpec ? jsx('span', { className: 'fsh-recorded', 'data-testid': 'fsh-vhead-spec', title: `${shotSpec} · ${modelFps} fps${wb.takeLength ? ` · ${wb.takeLength.frames} frames${wb.takeLength.note ? '. ' + wb.takeLength.note : ''}` : ''}`, children: shotSpec }, 'p') : null] }) : null
  // w39-face 3 (GEM-221, maintainer review; DESIGN.md Bar): the viewer bar names the take
  // only; its recorded line (model · relation · length · took) is the name's tooltip. The Take tab lists the same facts.
  const showName = foreign ? 'Video from Media' : stage && stage.label
  const showing = state !== 'empty' && (stage || foreign)
    ? jsxs('span', { className: 'fsh-vtitle', 'data-doc-title': '', children: [
        jsx('span', { className: 'fsh-showing', 'data-testid': 'fsh-showing', 'data-job-id': foreign ? undefined : stage.id, 'data-take': foreign ? undefined : stage.label, 'data-surface': 'stage', 'data-recorded': recorded || undefined, title: recorded ? `${showName} · ${recorded}` : showName, children: showName }, 'l')
      ] })
    : null

  // F3b D-C: what Generate makes next — a placeholder card where the take
  // lands (same card as K-B) and a block on top of the Take dock.
  const nextLabel = `Take ${counted.length + 1}` // a deleted take still counts: the next take never reuses its number
  const nextPlace = wb.pending.length + (wb.outgoing ? 1 : 0) + (wb.activeJobs.length ? 1 : 0)
  const nextShown = canGenerate && Boolean(String(typed || '').trim())
  const nextWhen = nextPlace ? `waits · ${fshOrdinal(nextPlace)} in line` : 'next'
  const nextCard = nextShown ? jsxs('div', { className: 'fim-take fsh-take is-next', 'data-testid': 'fsh-next-card', 'aria-label': `${nextLabel}: made by Generate`, title: `${nextLabel} is made when you press Generate`, children: [
    jsx('span', { className: 'fsh-take-pic', children: jsx('span', { className: 'fsh-take-state', children: jsx('span', { className: 'fsh-take-word', children: nextWhen }) }) }, 'pic'),
    jsx('span', { className: 'fsh-take-cap', children: jsx('span', { className: 'fsh-take-label', children: nextLabel }) }, 'cap')
  ] }, 'next') : null

  // ---- Workstation frame (Shoot P1a) -------------------------------------
  // Footer: why Generate is off plus one click that fixes it, the cost and
  // the usual time on ONE line, and the GMI note that a take cannot be stopped.
  const ctlFocus = testid => setTimeout(() => {
    const frame = frameRef.current, node = frame && (frame.closest('.fsp-slot') || frame).querySelector(`[data-testid="${testid}"]`) // our root, never document
    if (node) { node.scrollIntoView({ block: 'nearest' }); node.focus() }
  }, 0)
  const openControls = () => { if (sheet !== 'controls') setSheet('controls') }
  // p0-fix item 2 (VISION Never 2): no next-step buttons ("Write a prompt" only focused the field, "Choose a folder",
  // "Open the queue", "Edit <control>" only pointed); the reason stays as a fact, the controls are where they are.
  const fix = (() => {
    return null
    // eslint-disable-next-line no-unreachable
    if (!why) return null
    if (/^Write a prompt/.test(why)) return { label: 'Write a prompt', run: () => { openControls(); setTimeout(() => { if (promptRef.current) promptRef.current.focus() }, 0) } }
    if (/output folder/.test(why)) return { label: 'Choose a folder', run: () => { openControls(); setMoreOpen(true); ctlFocus('fsh-output-folder') } }
    if (/^The queue holds/.test(why)) return { label: 'Open the queue', run: () => { openControls(); setMoreOpen(true); setTimeout(() => { if (moreRef.current) moreRef.current.scrollIntoView({ block: 'nearest' }) }, 0) } }
    if (isCat) {
      const control = catalogControls(wb.selectedTarget).find(item => item.id !== 'prompt' && why.startsWith(catalogControlLabel(wb.selectedTarget, item) + ' '))
      if (control) return { label: `Edit ${catalogControlLabel(wb.selectedTarget, control).replace(/\s*\(s\)$/, '')}`, run: () => { openControls(); ctlFocus('fsh-ctl-' + control.id) } }
    }
    return null
  })()
  const timeHint = wb.selectedTarget?.eta_label || ''
  const cost = wb.selectedTarget?.cost || {}
  // Shoot P1b: cost and time fit one line at 288 px; the full words are the line's tooltip.
  // WP3 T1: the shared runs-on chip names a remote provider (local: nothing) and never says "free".
  const runsLocal = providerDescriptor(wb.selectedProviderId, wb.catalog).location === 'local'
  const costText = cost.label || ''
  const costFull = cost.full_label || costText
  const etaText = busyNow ? 'after the current take' : timeHint ? '~' + timeHint.replace(/^about\s+/, '').replace(/(\d)-(\d)/, '$1–$2') : ''
  const etaFull = busyNow ? 'Starts when the current take is done' : timeHint ? `Usually ${timeHint}` : ''
  const cancelNotice = wb.selectedTarget?.cancel_notice || (state === 'running' && stageJob ? targetDescriptor(stageJob.providerId, stageJob.targetId, wb.catalog)?.cancel_notice : '')
  const noStop = Boolean(cancelNotice)
  const counter = FSH_PROMPT_MAX(wb.selectedTarget)
    ? `${typed.length} / ${FSH_PROMPT_MAX(wb.selectedTarget)}`
    : countPromptWords(typed) > 0 ? wordCountLabel(countPromptWords(typed)) : ''

  // Narrow pane: Controls, Take or Bin open as ONE side sheet (as in Image).
  // One right column, three tabs. Narrow (< 900 px): the prompt stays under the viewer and a tab opens as ONE side sheet;
  // 'controls' is the Shot sheet (its old id), 'dock' the Take or History sheet.
  const dockShown = dockTab
  const narrowNow = frameW > 0 && frameW < 900
  const bodyTab = narrowNow && !sheet ? 'shot' : dockShown
  const sheetValue = sheet === 'controls' ? 'controls' : sheet === 'dock' ? dockShown : ''
  const pickSheet = id => { if (id === 'controls' || id === 'shot') { setDockTab('shot'); setSheet('controls') } else { setDockTab(id); setSheet('dock') } }
  // One primary per surface: on the Take tab with a take shown, Add to cut; elsewhere Generate.
  const takeFoot = bodyTab === 'take' && Boolean(stageJob)
  const sheetHead = prefix => jsx(SideSheetHeader, { prefix, options: [['controls', 'Shot'], ['take', 'Take'], ['history', 'History']].map(([id, label]) => ({ id, label })), value: sheetValue, onChange: pickSheet, onClose: () => setSheet('') })

  // Dock · Take: what the shown take was made with. Read only.
  const stateWord = { queued: 'Waiting', sending: 'Sending', running: 'Running', failed: 'Failed', done: 'Done', media: 'From Media' }
  const metaRows = foreign
    ? [['Made', mediaSubline(foreign)]]
    : stage
      ? [
          ['State', state === 'media' ? stateWord.media : fshStateWord(stage) || stateWord[state] || ''],
          stageEntry && stageEntry.targetLabel ? ['Model', stageEntry.targetLabel] : null,
          fshMeasured(stage) ? ['Length', `${fshMeasured(stage).text} · ${fshMeasured(stage).frames} f`] : argsSeconds(stageArgs, modelFps) !== null && (stageArgs.duration_seconds ?? stageArgs.duration) !== '' ? ['Length', `${secondsText(argsSeconds(stageArgs, modelFps))} s`] : null,
          stageArgs.resolution ? ['Resolution', String(stageArgs.resolution)] : null,
          stageArgs.aspect_ratio || stageArgs.ratio ? ['Aspect', catalogOptionText({ id: 'ratio' }, String(stageArgs.aspect_ratio || stageArgs.ratio))] : null,
          stageArgs.seed !== undefined && stageArgs.seed !== null && String(stageArgs.seed) !== '' ? ['Seed', String(stageArgs.seed)] : null,
          stageJob && generationDurationMilliseconds(stageJob) !== null ? ['Took', elapsedClock(generationDurationMilliseconds(stageJob))] : null,
          stageJob && stageJob.savedPath ? ['File', basename(stageJob.savedPath)] : null,
          ...lineageRows(stageJob, takes)
        ].filter(row => row && row[1])
      : []
  // Same resizable pane frame as Image (shared component); Shoot has no tool rail.
  const panes = usePaneWidths({ fwW: frameW, dockOpen: false, keys: { insp: FSH_INSP_W_KEY, dock: FSH_DOCK_W_KEY }, defaults: width => ({ insp: width >= 1800 ? 340 : 320, dock: 200 }) })
  const nextModel = (wb.selectedTarget && (wb.selectedTarget.display_label || wb.selectedTarget.label)) || providerName || ''
  const nextBlock = nextShown ? jsxs('section', { className: 'fsh-next', 'data-testid': 'fsh-next', 'aria-label': 'Next take', children: [
    jsxs('p', { className: 'fsh-next-h', children: [jsx('span', { children: `Next: ${nextLabel}` }, 'l'), jsx('span', { className: 'fsh-next-w', children: nextPlace ? `${fshOrdinal(nextPlace)} in line` : '' }, 'w')] }, 'h'),
    jsx('p', { className: 'fsh-next-p', title: String(typed || '').trim(), children: String(typed || '').trim() }, 'p'),
    jsx('p', { className: 'fsh-next-m', children: [nextModel, settingsSummary, etaText].filter(Boolean).join(' · ') }, 'm')
  ] }, 'next') : null
  const takePanel = jsxs('div', { className: 'fw-dbody fsh-dock-take', 'data-testid': 'fsh-dock-take', children: stage || foreign
    ? [nextBlock, nextBlock ? jsx('p', { className: 'fsh-next-sep', children: 'Shown' }, 'sep-l') : null,
        jsx('p', { className: 'fw-info-title', children: foreign ? 'Video from Media' : stage.label }, 't'),
        stageJob && state === 'done' ? jsx(FshTakeMarks, { scope: ownerScope, id: stageJob.id }, 'marks') : null, stageJob && chain.active ? jsx(ChainTakeCamera, { chain, jobId: stageJob.id, done: state === 'done' }, 'cam-chain') : null,
        // w39-p2-video: the take's actions sit in whole rows that share one right edge (FSH_TAKE_CSS .fsh-tk-row).
        takeActions.length ? jsx('div', { className: 'fsh-tk-acts', 'data-testid': 'fsh-take-actions', children: takeActions }, 'acts') : null,
        jsx('dl', { className: 'fw-meta', 'data-testid': 'fsh-take-meta', children: metaRows.flatMap(([k, v]) => [jsx('dt', { children: k }, k + '-t'), jsx('dd', { title: v, children: v }, k + '-d')]) }, 'm'),
        stagePrompt ? jsx('p', { className: 'fw-prompt-read', 'data-testid': 'fsh-take-prompt', children: stagePrompt }, 'p') : null,
        // Take continuation (lane fs-obvb): in the Take tab, beside the lineage, so the viewer row stays as it was.
        stageJob ? jsx(TakeContinuation, { wb, job: stageJob, takes, state, open: bridgeFor === stageJob.id, onOpen: () => setBridgeFor(stageJob.id), onClose: () => setBridgeFor(null), onPlace: suite.onPlaceWithParent || null }, 'cont') : null,
        isH3x(wb.selectedTarget) ? jsx('div', { className: 'fsh-chips fsh-tk-camera', children: jsx(FshCameraField, { wb, target: wb.selectedTarget }) }, 'cam') : null
      ]
    : [nextBlock, jsx('p', { className: 'fw-faint', children: 'No take.' }, 'e'), isH3x(wb.selectedTarget) ? jsx('div', { className: 'fsh-chips fsh-tk-camera', children: jsx(FshCameraField, { wb, target: wb.selectedTarget }) }, 'cam') : null] })
  const etaSeconds = (() => { const m = String(wb.selectedTarget?.eta_label || '').match(/(\d+)(?:-(\d+))?\s*min/); return m ? Number(m[2] || m[1]) * 60 : providerDescriptor(wb.selectedProviderId, wb.catalog).location === 'local' ? 120 : 0 })()
  const soundTrack = wb.catalogSound && wb.catalogSound.track ? wb.catalogSound.track : null
  // Lane w10-video item 4: without a playing take the transport is still under the viewer (idle), and the
  // keyframe editor sits in the track under the tools, so the viewer keeps the space above it.
  const idleTransport = !(canPlay && state === 'done' && !showWork) && !viewTake
  const workNode = workMode ? jsx('div', { className: 'fsh-work', 'data-testid': 'fsh-work', 'data-work': wb.mode, hidden: !showWork, children: workPane }, 'work') : null
  const inNode = takeInWindowNode(wb, takes, modelFps, fshArgs)
  // Lane p7-vid (VID-096/032): the Continue line, the Generate × N count and the batch's waiting takes.
  const { contLine, genCount, batchWaiting } = footFacts(wb, takes, modelFps, fshArgs, isCat, isH3x(wb.selectedTarget))
  const strip = jsx(FshShotStrip, { wb, takes, stage, ownerScope, now, tools, soundTrack, etaSeconds, waitingExtra: batchWaiting, kfHint: binDropHint, idleTransport, middle: inNode || workNode, takeShown: takeDone ? stageJob : null, fps: modelFps, editorOpen: Boolean(workMode && showWork),
    onPick: id => { setStageId(id); if (workMode) setWorkView('take') } }, 'strip')
  const historyPanel = jsx('div', { className: 'fw-dbody fsh-dock-history', 'data-testid': 'fsh-dock-history', children: jsx(FshHistory, { takes, ledger: listedJobs, changes: shotHistory.changes, onUndo: shotHistory.undo, ownIds: shotHistory.own, since: shotHistory.since, catalog: wb.catalog }) })

  return jsx('div', { className: 'fim-host', children: jsxs('div', {
    ref: frameRef,
    className: cn('fw fsh', state === 'empty' && !showWork && 'is-empty', capFull && 'has-cap', canPlay && state === 'done' && 'has-bar', showWork && 'is-work', layout === 'rail' && 'has-rail', layout === 'strip' && 'has-strip', safeArea && 'is-safe'),
    'data-testid': 'fsh', 'data-stage-state': state, 'data-sheet': sheet || undefined,
    style: { '--fsh-ar': String(ratio), ...(panes.style || {}) },
    onKeyDown: event => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); if (chain.active) void chain.shoot(); else generate() }
      else if ((event.key === 'k' || event.key === 'K') && !event.ctrlKey && !event.metaKey && !event.altKey && event.target && event.target.closest && event.target.closest('[data-testid="fsh-player"]')) { event.preventDefault(); void grabKeyframe() }
      else if (event.key === 'Escape' && bridgeFor) { event.preventDefault(); setBridgeFor(null) }
      else if (event.key === 'Escape' && sheet) { event.preventDefault(); setSheet('') }
    },
    children: [
      jsx('style', { children: FIM_CSS + FW_CSS + FSH_CSS + FSS_CSS + TAKE_CONTINUATION_CSS + FSH_STRIP_CSS + FSH_TAKE_CSS + FSH_MFILES_CSS + CHAIN_VIEW_CSS + UNDO_REDO_CSS }, 'css'),
      ...PaneSplitters({ panes, fwW: frameW, dockOpen: false, flip: true }),
      // ---- inspector ----
      jsxs('aside', { className: 'fw-insp', 'aria-label': 'Shot, take and history', 'data-testid': 'fsh-controls', 'data-tab': bodyTab, children: [
        sheetHead('fsh-sheet-insp'),
        jsx('div', { className: 'fw-dtabs fsh-rtabs', children: jsx(FwTabs, { label: 'Panels', testid: 'fsh-dock-tabs', tabs: [{ id: 'shot', label: 'Shot' }, { id: 'take', label: 'Take' }, { id: 'history', label: 'History' }], value: dockShown, onChange: setDockTab }) }, 'tabs'),
        bodyTab === 'take' ? takePanel : bodyTab === 'history' ? historyPanel : null,
        // Shoot P1b: the body scrolls with edge fades; the media section scrolls on its own first (CSS).
        bodyTab !== 'shot' ? null : jsx(FshFadeScroll, { className: 'fw-insp-b fim-ctl-scroll', testid: 'fsh-body', wrapClass: 'fsh-insp-fs', children: [
          wb.projectSaveIssue
            ? jsxs('div', { className: 'fsh-banner', role: 'alert', children: [
                jsx('span', { children: wb.projectSaveIssue.kind === 'conflict' ? 'Project changed elsewhere. Your local changes are kept.' : 'Saving Video failed. Your local changes are kept.' }, 't'),
                wb.projectSaveIssue.kind === 'conflict' ? jsx(ToolbarButton, { type: 'button', className: 'fim-btn', onClick: wb.reloadProjectState, children: 'Reload' }, 'r') : null,
                jsx(ToolbarButton, { type: 'button', className: 'fim-btn', onClick: wb.retryProjectSave, children: 'Retry' }, 'y')
              ] }, 'save')
            : null,
          wb.heldQueue.length
            ? jsxs('div', { className: 'fsh-banner', role: 'status', 'data-testid': 'fsh-held', children: [
                jsx('span', { children: `${wb.heldQueue.length} ${wb.heldQueue.length === 1 ? 'take' : 'takes'} from before the update ${wb.heldQueue.length === 1 ? 'needs' : 'need'} your OK; nothing is sent automatically.` }, 't'),
                jsx(ToolbarButton, { type: 'button', className: 'fim-btn', 'data-testid': 'fsh-held-review', onClick: () => { setMoreOpen(true); setTimeout(() => { if (moreRef.current) moreRef.current.scrollIntoView({ block: 'nearest' }) }, 0) }, children: 'Review' }, 'b')
              ] }, 'held')
            : null,
          ...fshModelHead({ wb, model, modelGroups, pickProvider, healthTone, healthTitle, healthText, runtimeNote, isCat, modeOptions, continueShown: target => Boolean(mctxContinue && target && target.provider_id === stageJob.providerId && startContinuation(wb, target.continuation_role === 'prepend' ? 'prepend' : 'extend', stageJob) && (setWorkView('take'), true)) }), // p8-vid VID-108
          jsx(FshPresetSeg, { wb, target: wb.selectedTarget }, 'preset'), // w35-ui GEM-224: Turbo | Raw under the model, as on Image
          // Composer: grows with the text (CSS field-sizing), at most 360 px.
          jsxs(FwSection, { id: 'prompt', testid: 'fsh-prompt', className: 'fim-prompt', title: 'Prompt', icon: 'pencil', fixed: true, children: [jsx(FshShotContext, {}, 'ctx'), // P3S-4: the + Frame shot's context line
            jsx('div', { className: 'fw-composer fsh-composer', children: jsx('textarea', {
              ref: promptRef, rows: 4, value: typed, 'aria-label': 'Video prompt', spellCheck: false, 'data-testid': 'fsh-prompt-input',
              maxLength: FSH_PROMPT_MAX(wb.selectedTarget) || undefined,
              placeholder: 'Describe the shot: subject, action, camera, light, sound…',
              onChange: event => setTyped(event.target.value)
            }) }, 'w'),
            // Shoot P1b: a rewrite is a real state and shows on the counter row; the literal promise is only a tooltip.
            jsxs(FieldRow, { className: 'fw-row fsh-pmeta', 'data-testid': 'image-action-bar', children: [
              isCat && wb.catalogValue('prompt_extend') === true
                ? jsx('span', { className: 'fw-faint fsh-literal is-rewrite', 'data-testid': 'fsh-literal', title: `${providerName || 'The model'} may rewrite this prompt (Rewrite prompt for the model is on).`, children: `${providerName} may rewrite it` }, 'lit')
                : null,
              jsx('span', { className: 'fw-grow' }, 'g'),
              // F3b correction 4: the word-for-word promise is the counter's tooltip, not copy.
              counter ? jsx('span', { className: 'fw-faint fsh-count', 'data-testid': 'fsh-count', title: isCat && wb.catalogValue('prompt_extend') === true ? undefined : 'Sent word for word', children: counter }, 'c') : null
            ] }, 'meta')
          ] }, 'prompt'),
          catMedia.length
            ? jsx(FshMediaSlots, { wb, target: wb.selectedTarget, providerLabel: providerName, ownerScope: (suite.openingFrame && suite.openingFrame.ownerScope) || ownerScope, takeOf: path => { const t = takes.find(x => x.kind === 'job' && x.job && x.job.savedPath === path); const m = t && t.job.mctx; return t ? { label: t.label, id: t.job.id, aspect: m && Number(m.width) > 0 && Number(m.height) > 0 ? `${Number(m.width)} / ${Number(m.height)}` : '' } : null } }, 'media')
            : null,
          isCat && !isH3 ? jsx(FshSoundSection, { wb, target: wb.selectedTarget }, 'sound') : null,
          // Board E11: the collapsible sections, fed from the catalog and /generation/h3/controls.
          jsx(FshShotSections, { wb, target: wb.selectedTarget, steps: chain.steps, chainActive: chain.active }, 'sections'),
          !isCat && wb.mode !== 'text_to_video'
            ? jsxs(FwSection, { id: 'start', testid: 'fsh-start', title: wb.mode === 'image_to_video' ? 'Picture' : wb.mode === 'keyframes_to_video' ? 'Keyframes' : 'Source clip', icon: wb.mode === 'image_to_video' ? 'image' : wb.mode === 'keyframes_to_video' ? 'kf' : 'film', fixed: true, children: [
                wb.mode === 'image_to_video'
                  ? jsx(AssetField, { id: 'fsh-image', label: 'Opening frame', hint: 'PNG · JPEG · WebP · 10 MB', kind: 'image', value: wb.image, onChange: wb.setImage, onNotice: text => wb.note(text, 'warn') }, 'img')
                  : null,
                wb.mode === 'keyframes_to_video'
                  ? jsxs('p', { className: 'fim-hint fsh-more', 'data-testid': 'fsh-kf-line', children: [
                      keyframeCount + ' of ' + MAX_KEYFRAMES + ' keyframes have an image.' + (showWork ? '' : ' '),
                      showWork ? null : jsx('button', { type: 'button', className: 'fim-link', 'data-testid': 'fsh-kf-edit', onClick: () => setWorkView('editor'), children: 'Edit keyframes' }, 'e')
                    ] }, 'kf')
                  : null,
                wb.mode === 'video_continuation'
                  ? jsxs('div', { className: 'fsh-stack', 'data-testid': 'fsh-cont-src', children: [
                      jsx(AssetField, { id: 'fsh-video', label: 'Source clip', hint: 'MP4 · 50 MB · 15 s', kind: 'video', value: wb.video, onChange: value => { wb.setContinuationVideo(value); wb.setContinuationRange(null); wb.setParent(null); wb.setContinuationPreflight(null); wb.setPreviewAsset(null) }, onNotice: text => wb.note(text, 'warn') }, 'vid'),
                      wb.continuationPreflight
                        ? jsxs('div', { className: 'fsh-banner', role: 'status', 'data-testid': 'fsh-preflight', children: [jsx('span', { children: continuationPreflightMessage(wb.continuationPreflight) }, 't'), jsx(ToolbarButton, { type: 'button', className: 'fim-btn', 'data-testid': 'fsh-trim-last', disabled: wb.preparingContinuation, onClick: () => void wb.prepareContinuation(), children: wb.preparingContinuation ? 'Preparing…' : 'Trim last 15 s' }, 'b')] }, 'pf')
                        : null,
                      jsx('p', { className: 'fim-hint fsh-more', children: wb.video ? 'Range in the editor' : 'No source clip' }, 'h')
                    ] }, 'cont')
                  : null
              ] }, 'start')
            : null,
          jsx('div', { ref: moreRef, className: 'fsh-more-wrap', children: jsx(FimBlock, { id: 'more', testid: 'fsh-more', title: 'More', summary: moreSummary || 'Output folder, recipes, queue', open: moreOpen, onToggle: () => setMoreOpen(!moreOpen), children: moreBody }) }, 'more')
        ] }, 'body'),
        jsxs(InspectorFooter, { skin: 'shoot', className: 'fw-insp-f fsh-foot', 'data-testid': 'fsh-foot', children: [
          jsx('div', { className: 'fw-sheetbtns', role: 'group', 'aria-label': 'Open a side sheet', children: [['controls', 'sliders', 'Shot'], ['take', 'film', 'Take'], ['history', 'history', 'History']].map(([id, icon, label]) =>
            jsx(FwButton, { icon, 'aria-label': label, title: label, 'data-testid': `fsh-sheet-btn-${id}`, 'aria-pressed': sheetValue === id, onClick: () => (sheetValue === id ? setSheet('') : pickSheet(id)) }, id)) }, 'sb'),
          issue ? jsx('div', { className: 'fim-issue fsh-issue', role: 'alert', 'data-testid': 'fsh-issue', children: issue }, 'issue') : null,
          doneNote ? jsx('div', { className: 'fw-faint fsh-done-note', role: 'status', 'data-testid': 'fsh-done-note', title: doneNote.text, children: doneNote.text }, 'done') : null,
          // Lane p5b-vid (VID-056, charter Video decision 4): the footer holds only Generate × N; the reason is a fact in
          // Generate's tooltip, and this row is its screen-reader description only (aria-describedby), never on screen.
          jsxs('div', { className: cn('fsh-why-row fw-sr', !why && 'is-empty'), 'data-testid': 'fsh-why-row', children: [
            // A missing input (no prompt / picture) is no sentence: Generate is just disabled (p0-fix item 2).
            jsx('span', { className: 'fim-why fw-why', id: 'fsh-generate-why', 'data-testid': 'fsh-generate-why', role: 'status', title: whyShown || undefined, children: whyShown }, 'why'),
            fix ? jsx(FwButton, { variant: 'ghost', className: 'fsh-fix', 'data-testid': 'fsh-fix', title: fix.label, onClick: fix.run, children: fix.label }, 'fix') : null
          ] }, 'whyrow'),
          // G-B: one fixed meta line above Generate (cost shortens; time and the no-stop lock keep their width).

          takeFoot
            ? jsx(FwButton, { variant: 'primary', large: true, className: 'fsh-cut', 'data-testid': 'fsh-add-cut', disabled: Boolean(cutWhy) || cutBusy, 'aria-describedby': cutWhy ? 'fsh-cut-why' : undefined,
                title: cutWhy || (chainTake ? 'Use in cut: this take at the end of V1, its guide on the track above at the same start' : 'Add to cut: append this take at the end of V1'), onClick: () => void addToCut(), children: cutBusy ? 'Adding…' : chainTake ? 'Use in cut' : 'Add to cut' }, 'cut')
            : null,
          takeFoot && cutWhy ? jsx('span', { className: 'fim-why fw-why fsh-cut-why', id: 'fsh-cut-why', 'data-testid': 'fsh-cut-why', children: cutWhy }, 'cutwhy') : null,
          chain.active && !takeFoot ? jsx(ChainShootButton, { chain, short: frameW > 0 && frameW < 600 }, 'chain-shoot') : jsxs(GenerateButton, { ref: generateRef, type: 'button', className: takeFoot ? 'fw-btn fw-btn-secondary fw-generate is-quiet' : 'fw-btn fw-btn-primary fw-btn-lg fw-generate', 'data-testid': 'fsh-generate', disabled: !canGenerate, disabledReason: why ? `Generate · ${why}` : undefined, title: whyShown || (busyNow ? 'Generate: this take waits and starts when the current one is done' : genCount > 1 ? `Generate ${genCount} takes, seeds n to n+${genCount - 1} (Ctrl+Enter)` : 'Generate (Ctrl+Enter)'), 'aria-describedby': whyShown ? 'fsh-generate-why' : undefined, onClick: generate, children: [
            jsx('span', { children: wb.submitting ? 'Sending…' : 'Generate' }, 'l'),
            jsx('span', { className: 'fw-kbd fim-kbd', 'aria-hidden': 'true', children: SUBMIT_KEYS.join(' ') }, 'k')
          ] }, 'g'),
          jsx(FshCount, { wb, target: wb.selectedTarget }, 'n'),
          // Lane w10-video item 5 (board E12): under Generate × N one line "Local · about 2 min · Take 7"
          // (where it runs, the usual time, the next take number); what is unknown is left out.
          takeFoot ? null : jsx(FshNextLine, { where: model ? (model.group === 'Local' ? 'Local' : model.where) : providerName, price: runsLocal ? '' : (cost.kind !== 'free' && !/\bfree\b/i.test(costText) ? costText : ''), priceTitle: costFull,
            eta: busyNow ? 'after the current take' : timeHint ? timeHint.replace(/(\d)-(\d)/, '$1–$2') : etaSeconds ? `~${Math.round(etaSeconds / 60)} min` : '', etaTitle: etaFull || (etaSeconds ? `Usually about ${Math.round(etaSeconds / 60)} min` : ''), next: contLine || (genCount > 1 ? `Takes ${counted.length + 1}–${counted.length + genCount}` : `Take ${counted.length + 1}`), lock: noStop ? cancelNotice : '' }, 'line'),
        ] }, 'foot')
      ] }, 'insp'),
      // ---- viewer bar ----
      jsxs('div', { className: 'fw-bar fsh-vbar', 'data-testid': 'fsh-vbar', children: [
        showing || shotHead,
        // w33-design GEM-201 point 2: Undo / Redo directly after the document name (the shared pair; Video's settings history)
        jsx(UndoRedoPair, { undo: { can: Boolean(lastOwn), what: lastOwn ? lastOwn.what || 'the last change' : '', run: () => shotHistory.undo(lastOwn), testid: 'fsh-tool-undo' }, redo: { can: false, testid: 'fsh-tool-redo' } }, 'undo'),
        jsx('span', { className: 'fw-faint fsh-live', 'data-testid': 'fsh-live', children: fshLiveLine(wb) }, 'live'),
        jsx('span', { className: 'fw-grow' }, 'g'),
        workMode && takes.length
          ? jsx(FwSeg, { label: 'Show', testid: 'fsh-work-toggle', value: showWork ? 'editor' : 'take', onChange: id => { if (id === 'take') setStageId(null); setWorkView(id) },
              options: [['editor', wb.mode === 'video_continuation' ? 'Source & range' : 'Editor'], ['take', 'Latest take']].map(([id, label]) => ({ id, label, attrs: { 'data-view': id } })) }, 'tog')
          : null,
        jsx(FwSeg, { label: 'View', testid: 'fsh-view', value: reviewOpen ? 'compare' : 'player', onChange: id => { if (id === 'player' && reviewOpen) closeReview() }, options: [
          { id: 'player', label: 'Player', icon: 'player' },
          // w35-ui item C (artist): no Grid placeholder ("Grid · Next update"): nothing that does not exist is shown
          { id: 'compare', label: 'Compare', icon: 'compare', disabled: !reviewOpen, disabledReason: reviewOpen ? '' : 'Compare · Start Compare… on the Take tab', wrapTitle: reviewOpen ? 'Take A/B is open' : 'Compare… on the Take tab' }
        ] }, 'view')
      ] }, 'bar'),
      // ---- canvas: the take, its transport, caption and takes strip (unchanged) ----
      jsx('div', { className: 'fw-canvas fsh-canvas', 'data-testid': 'fsh-canvas', children: jsx('div', { className: 'fsh-stage', 'data-testid': 'fsh-stage', children: jsxs('div', { className: 'fsh-stage-in', children: [
        jsxs('div', { className: 'fsh-main', children: [
          jsx('div', { className: cn('fsh-playarea', showWork && !viewTake && 'is-idle'), children: jsxs('div', { className: 'fsh-frame', children: [showWork && !viewTake ? jsx('div', { className: 'fim-rbox fsh-box', 'data-testid': 'fsh-box', 'data-state': 'empty', children: takes.length === 0 ? jsx(EmptySurface, { skin: 'result', className: 'fim-rbox-empty', children: null }) : null }) : stageBox, showWork ? null : caption] }) }, 'play'),
          strip
        ] }, 'main')
      ] }) }) }, 'canvas'),
      wb.previewAsset ? jsx(MediaPreview, { asset: wb.previewAsset, onClose: () => wb.setPreviewAsset(null) }, 'preview') : null
    ]
  }) })
}

// Board E10 (lane w4-video): short Mode words; the tooltip says what each takes.
const FSH_MODES = [['text_to_video', 'Text', 'Text: the prompt only'], ['image_to_video', 'Picture', 'Picture: the opening frame of the clip'], ['keyframes_to_video', 'Keyframes', 'Keyframes: pictures on frames of the shot'], ['video_continuation', 'Continue', 'Continue: a clip continued from a range of it']]
const FSH_MORE_OPEN_KEY = 'filmSuite.shoot.moreOpen'


export { FSH_MODES, FSH_MORE_OPEN_KEY, FilmSuiteShootView };
