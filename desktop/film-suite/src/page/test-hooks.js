// Migrated declarations: original text and comments preserved.
import { migrateStorage, scopedStore, isPreparedPath } from "../shared/api/legacy-plugin-migration.js";
import { rememberGenerationCatalog } from "../catalog/descriptors.js";
import { FLUX_TARGET_BY_MODE, fluxTargetForMode } from "../catalog/legacy-state-migration.js";
import { deriveProviderTarget, generationDestinationLabel, generationIdentityState, generationSubmissionContract, providerLabelFromCatalog, targetSelectorLabel } from "../catalog/targets/derive-provider-target.js";
import { imageRunSettled } from "../image/builder-model/status-poll-limit.js";
import { FW_OBJECT_LIVE } from "../image/feature-flags.js";
import { ImageWorkbenchPane } from "../image/workbench/image-workbench-pane.js";
import { mediaHeading } from "../media/feed/normalize-media-item.js";
import { MusicProIcon, MusicProOverview, MusicProPanel, musicBridgeSnapshot, musicProEnvelope, musicProEventRows, musicProPlaceLabels } from "../music/pro/music-bridge-snapshot.js";
import { musicProTextWidth } from "../music/text-measure.js";
import { MusicTimeline } from "../music/timeline/music-timeline.js";
import { MusicGhost, MusicTimingInspector } from "../music/timing-ui/music-timing-inspector.js";
import { MUSIC_TIMING_BEAT_TOLERANCE, MUSIC_TIMING_BEAT_UNIT_LABELS, MUSIC_TIMING_DOWNBEAT_MODES, MUSIC_TIMING_METER_DENOMINATORS, MUSIC_TIMING_METER_MODES, MUSIC_TIMING_METER_NUMERATOR_MAX, MUSIC_TIMING_METER_NUMERATOR_MIN, MUSIC_TIMING_SONG_TIME_DECIMALS, MUSIC_TIMING_TEMPO_MODES, musicGhostGridEvents, musicTimingAddMeterRegion, musicTimingCanonicalSongTime, musicTimingDetectedAnchorError, musicTimingEditMeterRegion, musicTimingFixedMeterLabel, musicTimingMeterEvidenceStatement, musicTimingNewMeterRegionId, musicTimingRemoveMeterRegion, musicTimingSequenceTimes, musicTimingSnapAnnouncement, musicTimingSnapToSequence, musicTimingValidateMeterRegion } from "../music/timing/music-timing-meter-numerator-min.js";
import { MUSIC_TIMING_BEAT_UNIT_COMPATIBLE, MUSIC_TIMING_BEAT_UNIT_PRIMARY, MUSIC_TIMING_BPM_MAX, MUSIC_TIMING_BPM_MIN, MUSIC_TIMING_MIXED_REGION_LIMIT, MUSIC_TIMING_PREVIEW_DEBOUNCE_MS, fetchMusicEvidence, fetchMusicTimingDraft, musicGhostDraftLayer, musicGhostGridLabel, musicGhostPreviewLabel, musicGhostPreviewShouldCommit, musicGhostRefreshLabel, musicGhostSavedLabel, musicGhostSavedLayer, musicTimingAdoptSaveSuccess, musicTimingBeatUnitChoices, musicTimingCanonicalBody, musicTimingConflictFromSaveError, musicTimingDefaultBody, musicTimingDirtyTransitionAfterSave, musicTimingDirtyTransitionIntent, musicTimingDirtyTransitionResolve, musicTimingDiscardDraft, musicTimingDraftFingerprint, musicTimingDraftValidity, musicTimingEditDraft, musicTimingHalfDoubleBpm, musicTimingInitialDraft, musicTimingMapRefreshPendingLabel, musicTimingParseBpm, musicTimingPostSaveResolveRequest, musicTimingPreviewDispatch, musicTimingPreviewRequest, musicTimingPreviewSchedule, musicTimingPreviewShouldCommit, musicTimingReadShouldCommit, musicTimingReapplyLatest, musicTimingResolveRetryRequest, musicTimingSaveEligibility, musicTimingSaveRequest, musicTimingSaveShouldCommit, musicTimingSaveTarget, musicTimingStableBytes, musicTimingTempoCandidates, musicTimingWriteFence } from "../music/timing/music-timing-preview-debounce-ms.js";
import { formatMusicTime, musicEventTime, musicEventsInRange, musicEvidenceDuration, musicKeyframeSlots, musicObservePhysical, musicSeekLogical, musicSnapEvents, musicTimeRulerTicks, musicTransportContinuePlayback, musicTransportErrorMessage, musicTransportKeyboardAction, musicTransportKeyboardStep, musicTransportMediaOut, musicTransportOverviewStep, musicTransportOwnsSource, musicTransportPlayAttempt, musicTransportPlayPlan, musicTransportPlaybackStep, musicTransportRafStep, musicTransportRevealPlayhead, musicTransportScrubTransition, musicTransportSelectionEdit, musicTransportSourceWiring, musicTransportViewportFollow, musicTransportVisibilityTransition, nearestMusicSnap, parseMusicTime } from "../music/transport/format-music-time.js";
import { musicLengthBounds, musicNormalizeSelection, musicSelectionMutation, musicTransportSelectionSnapshot, musicTransportTransition } from "../music/transport/music-transport-transition.js";
import { FilmSuiteMusicView } from "../music/view/film-suite-music-view.js";
import { MusicOverview, MusicWaveform, drawMusicEnvelope } from "../music/waveform/draw-music-envelope.js";
import { activeWorkBlocker, buildGenerationPayload, contextSwitchBlocked, copyProjectSetup, failClosedShootSession, generationOutputBlocker, managedEntryForContext, musicProjectRef, preChoiceShell, projectContextKey, projectRefForContext, readShootSession, resolveShootSession, resumeHeldEntry, sanitizeProjectState, separateGlobalUiPreferences, validateProjectSession, versionedOutputDestination, writeShootSession } from "../project/context/project-state-keys.js";
import { registerShootDirtyGuard, shootDirtyTransitionGuard, unregisterShootDirtyGuard } from "../project/dirty-guard.js";
import { nextContextEpoch } from "../project/epoch.js";
import { commitGenerationHealth, entryGenerationBlocked, generationGateChanged, generationGateEpoch, generationHealthBlocks, generationHealthLabel, generationHealthMatches, generationHealthQueueDisposition, generationHealthReasonLabel, generationHealthRequest, generationHealthRetryPending, generationHealthRetryable, generationHealthTone, generationRuntimeNote, setGenerationTargetIdentity, writeGenerationGate } from "../shared/api/health/generation-health-request.js";
import { canCancelJob, generationDurationLabel, generationDurationMilliseconds, isActive, isFailed, migrateQueue, normaliseRememberedJob, normalizeStatus } from "../shared/api/jobs/normalize-status.js";
import { cancelRequestBody, pollRequestBody, receiptFields } from "../shared/api/receipts/poll-request-body.js";
import { $shootContext, $shootOwner } from "../shared/api/state.js";
import { GroupLabel, Slider } from "../shared/ui/primitives/slider.js";
import { mediaStreamUrl } from "../shared/ui/thumbnails/media-stream-url.js";
import { DURATION_MAX, DURATION_MIN, MUSIC_HANDLE_GRAB_PX, MUSIC_SNAP_PX } from "../shared/util/constants.js";
import { basename, isUrl } from "../shared/util/paths/is-url.js";
import { ShootWorkspaceView } from "../shoot/classic/shoot-workspace-view.js";
import { continuationDestination, continuationParentAfterPrepare, continuationPreflightMessage, continuationPreparePlan, continuationRangesMatch, continuationSubmissionHash, executeOwnedContinuationPrepare, invalidateContinuationEdit, invalidateContinuationPrepare, prepareOwnedContinuationForEnqueue, releaseOwnedContinuationPrepare } from "../shoot/continuation-prepare/format-media-audit-time.js";
import { ContinuationTimeline } from "../shoot/continuation/continuation-timeline.js";
import { ContinuationFramePreview, continuationPresentedFrame, continuationSeekTime, createContinuationFrameRequester, requestContinuationPresentedFrame } from "../shoot/continuation/format-frame-timecode.js";
import { useShootWorkbench } from "../shoot/workbench.js";
import { ShootWorkspace } from "../shoot/workspace/shoot-workspace.js";
import { ShootPane } from "./context-shell.js";
import { navClampPan, navVisible, navWheelFactor, navWheelPan, navZoomAt, navZoomKey } from "../image/canvas-nav/canvas-nav.js";
import { requestShootContextChange } from "../project/session/project-session.js";


// Runtime-only test seam: importing the built module never relies on source spelling.
export const __filmSuiteTestHooks = {
  migrateStorage, scopedStore, isPreparedPath,
  MUSIC_HANDLE_GRAB_PX,
  MUSIC_SNAP_PX,
  DURATION_MIN,
  DURATION_MAX,
  isUrl,
  get shootDirtyTransitionGuard() { return shootDirtyTransitionGuard },
  normaliseRememberedJob,
  deriveProviderTarget,
  generationIdentityState,
  generationSubmissionContract,
  readShootSession,
  writeShootSession,
  validateProjectSession,
  resolveShootSession,
  failClosedShootSession,
  registerShootDirtyGuard,
  unregisterShootDirtyGuard,
  musicProjectRef,
  generationOutputBlocker,
  generationHealthRequest,
  generationHealthMatches,
  generationHealthBlocks,
  generationHealthReasonLabel,
  generationHealthLabel,
  generationRuntimeNote,
  generationHealthTone,
  generationHealthRetryable,
  generationGateEpoch,
  generationGateChanged,
  generationHealthQueueDisposition,
  generationHealthRetryPending,
  generationDestinationLabel,
  migrateQueue,
  basename,
  continuationPreflightMessage,
  continuationDestination,
  continuationRangesMatch,
  releaseOwnedContinuationPrepare,
  invalidateContinuationPrepare,
  invalidateContinuationEdit,
  executeOwnedContinuationPrepare,
  prepareOwnedContinuationForEnqueue,
  continuationSubmissionHash,
  continuationPreparePlan,
  continuationParentAfterPrepare,
  generationDurationMilliseconds,
  generationDurationLabel,
  mediaStreamUrl,
  Slider,
  GroupLabel,
  continuationSeekTime,
  continuationPresentedFrame,
  ContinuationFramePreview,
  ContinuationTimeline,
  musicTimeRulerTicks,
  musicEventTime,
  musicSnapEvents,
  musicEventsInRange,
  musicKeyframeSlots,
  musicEvidenceDuration,
  musicTransportErrorMessage,
  musicTransportMediaOut,
  musicTransportPlayPlan,
  musicSeekLogical,
  musicObservePhysical,
  musicTransportSourceWiring,
  musicTransportPlayAttempt,
  musicTransportPlaybackStep,
  musicTransportContinuePlayback,
  musicTransportRafStep,
  musicTransportScrubTransition,
  musicTransportSelectionEdit,
  musicTransportKeyboardStep,
  musicTransportKeyboardAction,
  musicTransportOverviewStep,
  musicTransportRevealPlayhead,
  musicTransportViewportFollow,
  musicTransportVisibilityTransition,
  musicTransportOwnsSource,
  musicTransportTransition,
  musicNormalizeSelection,
  musicTransportSelectionSnapshot,
  musicSelectionMutation,
  musicLengthBounds,
  MUSIC_TIMING_PREVIEW_DEBOUNCE_MS,
  musicTimingStableBytes,
  musicTimingCanonicalBody,
  musicTimingDefaultBody,
  musicTimingInitialDraft,
  fetchMusicTimingDraft,
  fetchMusicEvidence,
  musicTimingTempoCandidates,
  musicTimingEditDraft,
  musicTimingDiscardDraft,
  musicTimingPreviewRequest,
  musicTimingDraftFingerprint,
  musicTimingPreviewDispatch,
  musicTimingPreviewShouldCommit,
  musicTimingPreviewSchedule,
  musicTimingReadShouldCommit,
  musicTimingDraftValidity,
  musicTimingSaveEligibility,
  musicTimingSaveTarget,
  musicTimingSaveRequest,
  musicTimingWriteFence,
  musicTimingAdoptSaveSuccess,
  musicTimingPostSaveResolveRequest,
  musicTimingMapRefreshPendingLabel,
  musicTimingResolveRetryRequest,
  musicTimingConflictFromSaveError,
  musicTimingReapplyLatest,
  musicTimingSaveShouldCommit,
  musicTimingDirtyTransitionIntent,
  musicTimingDirtyTransitionResolve,
  musicTimingDirtyTransitionAfterSave,
  musicGhostSavedLayer,
  musicGhostDraftLayer,
  musicGhostPreviewShouldCommit,
  musicGhostGridLabel,
  musicGhostSavedLabel,
  musicGhostPreviewLabel,
  musicGhostRefreshLabel,
  MUSIC_TIMING_BPM_MIN,
  MUSIC_TIMING_BPM_MAX,
  MUSIC_TIMING_BEAT_UNIT_PRIMARY,
  MUSIC_TIMING_BEAT_UNIT_COMPATIBLE,
  musicTimingParseBpm,
  musicTimingBeatUnitChoices,
  musicTimingHalfDoubleBpm,
  MUSIC_TIMING_MIXED_REGION_LIMIT,
  MUSIC_TIMING_METER_NUMERATOR_MIN,
  MUSIC_TIMING_METER_NUMERATOR_MAX,
  MUSIC_TIMING_METER_DENOMINATORS,
  musicTimingMeterEvidenceStatement,
  musicTimingFixedMeterLabel,
  musicTimingNewMeterRegionId,
  musicTimingValidateMeterRegion,
  musicTimingAddMeterRegion,
  musicTimingEditMeterRegion,
  musicTimingRemoveMeterRegion,
  MUSIC_TIMING_BEAT_TOLERANCE,
  MUSIC_TIMING_SONG_TIME_DECIMALS,
  musicTimingSequenceTimes,
  musicTimingSnapToSequence,
  musicTimingSnapAnnouncement,
  musicTimingCanonicalSongTime,
  musicTimingDetectedAnchorError,
  musicGhostGridEvents,
  MUSIC_TIMING_BEAT_UNIT_LABELS,
  MUSIC_TIMING_TEMPO_MODES,
  MUSIC_TIMING_METER_MODES,
  MUSIC_TIMING_DOWNBEAT_MODES,
  MusicTimingInspector,
  MusicGhost,
  MusicOverview,
  MusicWaveform,
  musicBridgeSnapshot,
  musicProTextWidth,
  musicProPlaceLabels,
  musicProEnvelope,
  MusicProIcon,
  musicProEventRows,
  MusicProPanel,
  MusicProOverview,
  MusicTimeline,
  useShootWorkbench,
  ShootWorkspaceView,
  FilmSuiteMusicView,
  $shootContext,
  $shootOwner,
  ShootPane,
  ImageWorkbenchPane,
  FW_OBJECT_LIVE,
  createContinuationFrameRequester,
  drawMusicEnvelope,
  formatMusicTime,
  nearestMusicSnap,
  parseMusicTime,
  requestContinuationPresentedFrame,
  entryGenerationBlocked,
  writeGenerationGate,
  commitGenerationHealth,
  setGenerationTargetIdentity,
  activeWorkBlocker,
  buildGenerationPayload,
  canCancelJob,
  cancelRequestBody,
  contextSwitchBlocked,
  copyProjectSetup,
  fluxTargetForMode,
  isActive,
  isFailed,
  managedEntryForContext,
  nextContextEpoch,
  normalizeStatus,
  pollRequestBody,
  projectContextKey,
  providerLabelFromCatalog,
  resumeHeldEntry,
  sanitizeProjectState,
  versionedOutputDestination,
  ShootWorkspace,
  receiptFields,
  imageRunSettled,
  separateGlobalUiPreferences,
  preChoiceShell,
  projectRefForContext,
  mediaHeading,
  rememberGenerationCatalog,
  targetSelectorLabel,
  FLUX_TARGET_BY_MODE,
  navZoomAt,
  navZoomKey,
  navClampPan,
  navWheelPan,
  navWheelFactor,
  navVisible,
  requestShootContextChange: action => requestShootContextChange?.(action)
}
// lane w16-ui: the shared blocks for page-live DesignGallery, so it renders the BUILT bundle (append-only, one per line).
import { FW_CSS as __galFwCss } from "../shared/ui/theme.js";
import { FwButton as __galFwButton, FwNumber as __galFwNumber, FwSection as __galFwSection, FwSeg as __galFwSeg, FwSelect as __galFwSelect } from "../shared/ui/primitives/slider.js";
import { InspectorFrame as __galInspectorFrame, InspectorHead as __galInspectorHead, NameList as __galNameList, PropRow as __galPropRow, PropValue as __galPropValue } from "../shared/ui/components/inspector.js";
import { HISTORY_ROW_CSS as __galHistoryRowCss, HistoryRow as __galHistoryRow } from "../shared/ui/components/history-row.js";
import { FwIcon as __galFwIcon } from "../shared/ui/icons.js";
import { HERMES_MARK_CSS as __galHermesMarkCss } from "../shared/ui/hermes-mark.js";
__filmSuiteTestHooks.FW_CSS = __galFwCss
__filmSuiteTestHooks.FwButton = __galFwButton
__filmSuiteTestHooks.FwNumber = __galFwNumber
__filmSuiteTestHooks.FwSection = __galFwSection
__filmSuiteTestHooks.FwSeg = __galFwSeg
__filmSuiteTestHooks.FwSelect = __galFwSelect
__filmSuiteTestHooks.InspectorFrame = __galInspectorFrame
__filmSuiteTestHooks.InspectorHead = __galInspectorHead
__filmSuiteTestHooks.NameList = __galNameList
__filmSuiteTestHooks.PropRow = __galPropRow
__filmSuiteTestHooks.PropValue = __galPropValue
__filmSuiteTestHooks.HISTORY_ROW_CSS = __galHistoryRowCss
__filmSuiteTestHooks.HistoryRow = __galHistoryRow
__filmSuiteTestHooks.FwIcon = __galFwIcon
__filmSuiteTestHooks.HERMES_MARK_CSS = __galHermesMarkCss
// lane w17-ainspc: the Audio inspector for music-map-phase3 timing-inspector-controls (its Tempo · Meter · Bar 1 section heads).
import { AudioEditInspector as __ainspcAudioEditInspector } from "../audio/audio-edit-inspector.js";
__filmSuiteTestHooks.AudioEditInspector = __ainspcAudioEditInspector
// lane w20-plan2: the Previz normal-clip seam (contract 5, no UI) and the pure evaluate() for page-live.
import { previzNormalClip as __pvNormalClip } from "../script/page/script-previz-hook.js";
import { evaluate as __pvEvaluate, sampleTimes as __pvSampleTimes } from "../planning/previz-eval.js";
__filmSuiteTestHooks.previzNormalClip = __pvNormalClip
__filmSuiteTestHooks.previzEvaluate = __pvEvaluate
__filmSuiteTestHooks.previzSampleTimes = __pvSampleTimes
// page-live reaches it through the exported hooks (checks/page-live/previz-stage1.cjs reads them via the frame fake's import).
// The one wrapper every page call goes through: a project refused as not open by a backend that started again is
// opened again and the call sent once more (checks/project-reopen.cjs).
import { onProjectReopenFailed as __reopenFailed, requestedProject as __reopenRequested, sentAgain as __reopenSentAgain, shownProjectOf as __reopenShown, withProjectReopen as __reopenWith } from "../shared/api/project-reopen.js";
__filmSuiteTestHooks.withProjectReopen = __reopenWith
__filmSuiteTestHooks.requestedProject = __reopenRequested
__filmSuiteTestHooks.sentAgain = __reopenSentAgain
__filmSuiteTestHooks.shownProjectOf = __reopenShown
__filmSuiteTestHooks.onProjectReopenFailed = __reopenFailed
// The refusal an Image edit shows and the bridge snapshot it reaches the agent in (checks/edit-refusal-text.cjs).
import { editErrText as __editErrText } from "../image/module/parts/use-image-generative.js";
import { imageBridgeSnapshot as __imageBridgeSnapshot } from "../image/bridge/image-bridge-schema.js";
__filmSuiteTestHooks.editErrText = __editErrText
__filmSuiteTestHooks.imageBridgeSnapshot = __imageBridgeSnapshot
