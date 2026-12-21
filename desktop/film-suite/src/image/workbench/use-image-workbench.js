import { useImageTarget } from "./parts/use-image-target.js";
import { useImageState } from "./parts/use-image-state.js";
import { useImageGeneration } from "./parts/use-image-generation.js";
import { useImageBridge } from "./parts/use-image-bridge.js";
import { useEffect, useRef } from "../../shared/util/react.js";
// Migrated declarations: original text and comments preserved.















function useImageWorkbench(options = {}) {
  const {
    freePromptFirst, surfaceVisible, builderDefaults, rootRef,
    reveal, inRoot, project, ownerScope,
    contextKey, prompt, setPrompt, intent,
    setIntent, catalog, catalogIssue, setSelectionsByScope,
    selections, manualEdit, setManualEdit, manualPrompt,
    setManualPrompt, copiedPrompt, setCopiedPrompt, litAxis,
    setLitAxis, compiled, effectivePrompt, seed,
    setSeed, seedMode, setSeedMode, advanceSeed, seedAdvanced, seedAuto, profile, setProfile, samplingOpen,
    setSamplingOpen, samplingByProfile, setSamplingByProfile, loraStrengths,
    setLoraStrengths, sampling, setSampling, selectedLoraOptions, pickedLoraOptions, addCustomLora, loraOff, toggleLoraOff,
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
    styles, setStyles, reorderLoras
  } = useImageState({
    get options() { return options }, get stopFollowing() { return stopFollowing }
  });

  // The first key, click or typed text in Image ends the default model's fallback choice (use-image-target.js). A ref,
  // not state: a render in the middle of the typing event would reset the controlled prompt field.
  const touchedRef = useRef(false);
  useEffect(() => {
    const root = rootRef && rootRef.current;
    if (touchedRef.current || !root) return undefined;
    const mark = () => { touchedRef.current = true; };
    const events = ['pointerdown', 'keydown', 'input'];
    for (const name of events) root.addEventListener(name, mark, true);
    return () => { for (const name of events) root.removeEventListener(name, mark, true); };
  });
  const imageTarget = useImageTarget(modelCatalog, profile, ownerScope, touchedRef);

  // The picture is read once per run and kept in memory as a data URL: the
  // renderer never learns where the file lives, only the bytes of a run it
  // owns. A later poll of the same run does not read it again.
  const {
    stopFollowing, submitGeneration, cancelGeneration, retryStage, keepResult, buildVariant,
    varyCurrent, keepJob, openVaryCell, startFresh, queued, hermesRuns, isHermesJob,
    state, running, done, shownPicture, stageIssueText,
    keptAsShown, pickBuilderOption, setMode, pickTemplate,
    copyCompiledPrompt, selectedLoras, axisOptions, axisValue,
    wordCount, presentAxes
  } = useImageGeneration({
    get imageTarget() { return imageTarget }, get styles() { return styles },
    get ownerScope() { return ownerScope }, get fetchPicture() { return fetchPicture }, get effectivePrompt() { return effectivePrompt }, get seed() { return seed }, get seedAdvanced() { return seedAdvanced },
    get imageBasis() { return imageBasis }, get busy() { return busy }, get varyRunning() { return varyRunning }, get renderSpec() { return renderSpec },
    get specV2Off() { return specV2Off }, get job() { return job }, get keepName() { return keepName }, get keeping() { return keeping },
    get reloadContexts() { return reloadContexts }, get profile() { return profile }, get sampling() { return sampling }, get selections() { return selections },
    get freePromptFirst() { return freePromptFirst }, get picture() { return picture }, get opened() { return opened }, get keptAs() { return keptAs }, get keptJobs() { return keptJobs },
    get manualEdit() { return manualEdit }, get intent() { return intent }, get compiled() { return compiled }, get manualPrompt() { return manualPrompt },
    get pictureJobRef() { return pictureJobRef }, get setPicture() { return setPicture }, get setIssue() { return setIssue }, get pollRef() { return pollRef },
    get setJob() { return setJob }, get pictureRetryRef() { return pictureRetryRef }, get runFollowRef() { return runFollowRef }, get runJobsRef() { return runJobsRef },
    get setRunJobs() { return setRunJobs }, get runPollRef() { return runPollRef }, get setPrompt() { return setPrompt }, get operationRef() { return operationRef },
    get setBusy() { return setBusy }, get setKeptAs() { return setKeptAs }, get setOpened() { return setOpened }, get setOpenedPicture() { return setOpenedPicture },
    get stopRun() { return stopRun }, get setSpecV2Off() { return setSpecV2Off }, get setKeeping() { return setKeeping }, get setKeepName() { return setKeepName },
    get samplingByProfile() { return samplingByProfile }, get selectedLoraOptions() { return selectedLoraOptions }, get loraStrengths() { return loraStrengths }, get specV2() { return specV2 },
    get sizeNow() { return sizeNow }, get fileChoices() { return fileChoices }, get catalog() { return catalog }, get reveal() { return reveal },
    get inRoot() { return inRoot }, get setManualEdit() { return setManualEdit }, get setManualPrompt() { return setManualPrompt }, get setSelectionsByScope() { return setSelectionsByScope },
    get builderDefaults() { return builderDefaults }, get setIntent() { return setIntent }, get setCopiedPrompt() { return setCopiedPrompt },
    get advanceSeed() { return advanceSeed }
  });

  // --- Agent bridge (see imageBridgeSnapshot). Every action below calls the
  // handler the matching control calls; there is no second implementation.
  const {
    agentNote, varyBridgeRef, developBridgeRef, canvasBridgeRef, panelBridgeRef, scheduleBridgePublish
  } = useImageBridge({
    get job() { return job }, get contextKey() { return contextKey }, get ownerScope() { return ownerScope }, get catalog() { return catalog },
    get selections() { return selections }, get selectedLoraOptions() { return selectedLoraOptions }, get loraStrengths() { return loraStrengths }, get intent() { return intent },
    get manualEdit() { return manualEdit }, get manualPrompt() { return manualPrompt }, get compiled() { return compiled }, get effectivePrompt() { return effectivePrompt },
    get renderSpec() { return renderSpec }, get busy() { return busy }, get running() { return running }, get done() { return done },
    get varyRunning() { return varyRunning }, get issue() { return issue }, get shownPicture() { return shownPicture }, get keptAsShown() { return keptAsShown },
    get keptRows() { return keptRows }, get profile() { return profile }, get samplingByProfile() { return samplingByProfile }, get surfaceVisible() { return surfaceVisible },
    get freePromptFirst() { return freePromptFirst }, get options() { return options }, get pickBuilderOption() { return pickBuilderOption }, get pickTemplate() { return pickTemplate },
    get setMode() { return setMode }, get submitGeneration() { return submitGeneration }, get keepResult() { return keepResult }, get restoreSettings() { return restoreSettings },
    get openKept() { return openKept }, get openVaryCell() { return openVaryCell }, get startFresh() { return startFresh }, get setIntent() { return setIntent },
    get setManualPrompt() { return setManualPrompt }, get setManualEdit() { return setManualEdit }, get setProfile() { return setProfile }, get setSamplingByProfile() { return setSamplingByProfile },
    get setLoraStrengths() { return setLoraStrengths }, get setSeed() { return setSeed },
    get imageTarget() { return imageTarget },
    get modelCatalog() { return modelCatalog }, get specV2() { return specV2 }, get liveFiles() { return liveFiles }, get setFileChoice() { return setFileChoice }, get applyPreset() { return applyPreset } // w27-model HER-013
  });

  return {
    rootRef,
    imageTarget,
    keptJobs,
    modelCatalog,
    modelCatalogState,
    recheckModels,
    applyPreset,
    project,
    ownerScope,
    prompt,
    intent,
    setIntent,
    catalog,
    catalogIssue,
    selections,
    manualEdit,
    setManualEdit,
    manualPrompt,
    setManualPrompt,
    copiedPrompt,
    litAxis,
    setLitAxis,
    compiled,
    effectivePrompt,
    seed,
    setSeed,
    seedMode,
    setSeedMode,
    seedAdvanced,
    seedAuto,
    profile,
    setProfile,
    samplingOpen,
    setSamplingOpen,
    sampling,
    setSampling,
    loraStrengths,
    setLoraStrengths,
    selectedLoraOptions,
    pickedLoraOptions,
    addCustomLora,
    loraOff,
    toggleLoraOff,
    renderSpec,
    imageBasis,
    setImageBasis,
    job,
    issue,
    savedJobsNotice,
    busy,
    varyRunning,
    setVaryRunning,
    keepName,
    setKeepName,
    keeping,
    keptAs: keptAsShown,
    opened,
    setOpened,
    openedPicture,
    setOpenedPicture,
    thumbs,
    basisChoices,
    keptRows,
    reloadContexts,
    fetchPicture,
    openKept,
    continueFrom,
    restoreNote,
    setRestoreNote,
    restoreSettings,
    submitGeneration,
    cancelGeneration,
    retryStage,
    stageIssueText,
    keepResult,
    buildVariant,
    varyCurrent,
    keepJob,
    openVaryCell,
    startFresh,
    queued,
    hermesRuns, // w31-fix4 item 0 (IMG-217)
    isHermesJob,
    state,
    running,
    done,
    shownPicture,
    pickBuilderOption,
    copyCompiledPrompt,
    selectedLoras,
    axisOptions,
    axisValue,
    wordCount,
    presentAxes,
    agentNote,
    varyBridgeRef,
    developBridgeRef,
    canvasBridgeRef,
    panelBridgeRef,
    scheduleBridgePublish,
    setMode,
    pickTemplate,
    contextKey,
    setIssue,
    samplingByProfile,
    setSamplingByProfile,
    loadingContexts,
    freePromptFirst,
    specV2,
    specV2Offered,
    specV2Off,
    fileChoices,
    setFileChoice,
    effectiveFiles,
    liveFiles,
    loadLiveFiles,
    runSize,
    setRunSize,
    sizeNow,
    runJobs,
    styles,
    setStyles,
    reorderLoras,
  }
}

export { useImageWorkbench };
