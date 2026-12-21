// Stage F3a: useImageGeneration; preserve call position and hook order.
import { IMAGE_PRESENTATION } from "../../../catalog/image-presentation.js";
import { recordImageStep } from "../../history/image-steps.js";
import { imageTileKey } from "../../builder-model/status-poll-limit.js";
import { bridgeOperationId } from "./bridge-operations.js";
import { isEventMode, usePluginEvent } from "../../../shared/api/plugin-events.js";
import { rest } from "../../../shared/api/runtime.js";
// w24-models: the backend's named refusal inside an HTTP error ("422: {\"error\":{code,message}}"), else null.
const imageNamedRefusal = error => {
  const text = String((error && error.message) || error || '')
  const at = text.indexOf('{')
  if (at < 0) return null
  try {
    const e = JSON.parse(text.slice(at)).error
    return e && typeof e.code === 'string' && typeof e.message === 'string' ? { code: e.code, message: e.message, missing: Array.isArray(e.missing) ? e.missing : [] } : null
  } catch { return null }
}
import { storageGet, storageSet } from "../../../shared/api/storage.js";
import { useCallback, useEffect, useRef, useState } from "../../../shared/util/react.js";
import { IMAGE_TERMINAL_STATES, PICTURE_FETCH_BACKOFF_MS, PICTURE_FETCH_RETRIES, PICTURE_LOAD_FAILED, STATUS_POLL_BACKOFF_MAX_MS, STATUS_POLL_INTERVAL_MS, STATUS_POLL_LIMIT, imageJobUnknown, compileKrea2Prompt, countPromptWords, imageRunDone, imageRunSettled, newOperationId } from "../../builder-model/status-poll-limit.js";
import { IMAGE_SPEC_V2, imageSpecOnWire, imageTakesAvoid, imageEffectiveFiles, imageIs422, imageV1Spec } from "../../model/fim-controls-open-key.js";
import { LORA_MAX } from "../../loras/lora-api.js";
import { IMAGE_RUN_STYLES_KEY, runStylesNote } from "../../styles/style-api.js";
import { frameShotBody } from "../../entry/frame-request.js";
import { imageTargetPrompt, imageTargetTitle } from "./use-image-target.js";

// Weg A1: in event mode a status read follows jobs.changed; this slower
// timer is only the safety net. Outside event mode: every 2 s, as before.
const statusEvery = () => (isEventMode() ? 10_000 : STATUS_POLL_INTERVAL_MS)

export function useImageGeneration(ctx) {
  // A run's own trouble (status lost, picture not home, Stop refused) belongs
  // to that run and is shown on the stage only while that run is shown.
  const [stageIssue, setStageIssue] = useState({ jobId: '', text: '' })
  const stageIssueRef = useRef('')
  const runIssue = (jobId, text) => { stageIssueRef.current = text ? jobId || '' : ''; setStageIssue({ jobId: jobId || '', text: String(text || '') }) }
  // WP2: a picture read that fails is asked again after 1, 2, 4 and 8 s;
  // only then does the stage say so (with Retry). A later answer for another
  // run is dropped.
  const loadPicture = useCallback(async (jobId, attempt = 0) => {
    if (!ctx.ownerScope || !jobId || (attempt === 0 && ctx.pictureJobRef.current === jobId)) return
    if (attempt > 0 && ctx.pictureJobRef.current !== jobId) return
    ctx.pictureJobRef.current = jobId
    const again = () => {
      if (ctx.pictureJobRef.current !== jobId) return false
      if (attempt >= PICTURE_FETCH_BACKOFF_MS.length) return false
      setTimeout(() => void loadPicture(jobId, attempt + 1), PICTURE_FETCH_BACKOFF_MS[attempt])
      return true
    }
    try {
      const payload = await rest('/projects/image-producer/picture', {
        method: 'POST',
        body: {
          schema: 'studio.image-producer-operation/1',
          kind: 'image_producer_picture',
          owner_scope: ctx.ownerScope,
          image_producer_job_id: jobId
        },
        timeoutMs: 60_000
      })
      if (ctx.pictureJobRef.current !== jobId) return
      if (!payload || payload.error || typeof payload.data_base64 !== 'string') {
        if (again()) return
        ctx.pictureJobRef.current = ''
        runIssue(jobId, PICTURE_LOAD_FAILED)
        return
      }
      ctx.setPicture({
        jobId,
        src: `data:${payload.mime_type || 'image/png'};base64,${payload.data_base64}`,
        width: payload.width,
        height: payload.height
      })
    } catch (error) {
      if (ctx.pictureJobRef.current !== jobId) return
      if (again()) return
      ctx.pictureJobRef.current = ''
      runIssue(jobId, PICTURE_LOAD_FAILED)
    }
  }, [ctx.ownerScope])
  // Retry on the stage: read the picture again, or follow the run again.
  const retryStage = useCallback(kind => {
    const jobId = ctx.job && ctx.job.image_producer_job_id
    if (!jobId) return
    runIssue('', '')
    if (kind === 'picture') { ctx.pictureJobRef.current = ''; ctx.pictureRetryRef.current[jobId] = 0; if (ctx.job.picture === 'available' || ctx.job.state === 'published') void loadPicture(jobId); else { followRef.current = jobId; errorsRef.current = 0; void readStatus(jobId, 1) } return }
    if (kind === 'follow') { if (ctx.pollRef.current) { clearTimeout(ctx.pollRef.current); ctx.pollRef.current = null } followRef.current = jobId; errorsRef.current = 0; void readStatus(jobId, 1) }
  }, [ctx.job, loadPicture])

  // The run the stage follows. A status answer for any other run (the stage
  // was cleared, or a Vary cell/kept picture opened meanwhile) is dropped, so
  // a late poll can never put a cleared job back on the stage.
  const followRef = useRef('')
  const stopFollowing = () => {
    followRef.current = ''
    if (ctx.pollRef.current) { clearTimeout(ctx.pollRef.current); ctx.pollRef.current = null }
  }
  // A failed status read (timeout, 5xx, a busy backend) is not the end of the
  // run: the job stays followed and is asked again with backoff. Only the
  // backend saying it does not know the job (job_unknown / 404) is final.
  const errorsRef = useRef(0)
  const statusAttemptRef = useRef(1)
  const runAttemptRef = useRef(1)
  const retryStatus = (jobId, attempt) => {
    errorsRef.current += 1
    const wait = Math.min(STATUS_POLL_BACKOFF_MAX_MS, STATUS_POLL_INTERVAL_MS * 2 ** Math.min(4, errorsRef.current - 1))
    statusAttemptRef.current = attempt + 1
    ctx.pollRef.current = setTimeout(() => readStatus(jobId, attempt + 1), wait)
  }
  const readStatus = useCallback(async (jobId, attempt) => {
    if (!ctx.ownerScope || !jobId || followRef.current !== jobId) return
    let payload
    try {
      payload = await rest('/projects/image-producer/status', {
        method: 'POST',
        body: {
          schema: 'studio.image-producer-operation/1',
          kind: 'image_producer_status',
          owner_scope: ctx.ownerScope,
          image_producer_job_id: jobId
        },
        timeoutMs: 30_000
      })
    } catch (error) {
      if (followRef.current !== jobId) return
      if (imageJobUnknown(error)) { followRef.current = ''; runIssue(jobId, 'This job is no longer known to the backend.'); return }
      if (attempt >= STATUS_POLL_LIMIT) { runIssue(jobId, String((error && error.message) || error)); return }
      retryStatus(jobId, attempt)
      return
    }
    if (followRef.current !== jobId) return
    try {
      if (payload && payload.error) {
        if (imageJobUnknown(payload)) { followRef.current = ''; runIssue(jobId, payload.error.message || 'This job is no longer known to the backend.'); return }
        if (attempt >= STATUS_POLL_LIMIT) { runIssue(jobId, payload.error.message || 'Status unavailable'); return }
        retryStatus(jobId, attempt)
        return
      }
      errorsRef.current = 0
      ctx.setJob(payload)
      if (payload && payload.picture === 'available') {
        void loadPicture(jobId)
        return
      }
      if (imageRunSettled(payload)) return
      if (payload && payload.state === 'ready' && payload.picture === 'unavailable') {
        const tries = (ctx.pictureRetryRef.current[jobId] || 0) + 1
        ctx.pictureRetryRef.current[jobId] = tries
        if (tries > PICTURE_FETCH_RETRIES) {
          runIssue(jobId, 'The run finished, but its picture could not be fetched from ComfyUI.')
          return
        }
      }
      if (attempt >= STATUS_POLL_LIMIT) {
        runIssue(jobId, 'Stopped following this job — it is taking longer than expected.')
        return
      }
      statusAttemptRef.current = attempt + 1
      ctx.pollRef.current = setTimeout(() => readStatus(jobId, attempt + 1), statusEvery())
    } catch (error) {
      runIssue(jobId, String((error && error.message) || error))
    }
  }, [ctx.ownerScope, loadPicture])

  // Re-attach: a reload or a module switch while a run is in flight puts that
  // run back on the stage. The backend's Jobs list (newest first) names the
  // scope's unfinished image jobs; the newest one the status route still
  // calls unfinished is followed again. Never a submit; an empty stage only.
  const attachRef = useRef('')
  useEffect(() => {
    const scope = ctx.ownerScope
    if (!scope || attachRef.current === scope) return
    attachRef.current = scope
    let live = true
    void (async () => {
      try {
        const listed = await rest('/jobs/list', { method: 'POST', body: { schema: 'studio.jobs-list/1', owner_scope: scope, limit: 20 }, timeoutMs: 30_000 })
        const rows = listed && Array.isArray(listed.jobs) ? listed.jobs : []
        const row = rows.find(item => item && item.module === 'image' && (item.state === 'running' || item.state === 'queued') && /^imgjob_[0-9a-f]{32}$/.test(String(item.job_id)))
        if (!row || !live) return
        const payload = await rest('/projects/image-producer/status', { method: 'POST', body: { schema: 'studio.image-producer-operation/1', kind: 'image_producer_status', owner_scope: scope, image_producer_job_id: row.job_id }, timeoutMs: 30_000 })
        if (!live || !payload || payload.error || IMAGE_TERMINAL_STATES.has(payload.state)) return
        if (ctx.ownerScope !== scope || ctx.job || ctx.busy || followRef.current || ctx.picture) return
        followRef.current = row.job_id
        shownRef.current = row.job_id
        errorsRef.current = 0
        ctx.setJob(payload)
        statusAttemptRef.current = 1
        ctx.pollRef.current = setTimeout(() => readStatus(row.job_id, 1), statusEvery())
      } catch {
        // Nothing to re-attach to; the stage stays as it is.
      }
    })()
    return () => { live = false }
  }, [ctx.ownerScope, readStatus])

  // Stop: the backend cancels the store-owned ComfyUI prompt (queue delete or
  // interrupt). The followed job and the unfinished pictures of its take are
  // stopped; the next status read reports the final state.
  const cancelGeneration = useCallback(async () => {
    const jobId = ctx.job && ctx.job.image_producer_job_id
    if (!ctx.ownerScope || !jobId || IMAGE_TERMINAL_STATES.has(ctx.job.state)) return { error: 'Nothing is running.' }
    const others = ctx.runJobsRef.current.filter(item => item.jobId !== jobId && !(item.picture || item.failed) && !IMAGE_TERMINAL_STATES.has(item.state)).map(item => item.jobId)
    const cancel = id => rest('/projects/image-producer/cancel', { method: 'POST', body: { schema: 'studio.image-producer-operation/1', kind: 'image_producer_cancel', owner_scope: ctx.ownerScope, image_producer_job_id: id }, timeoutMs: 30_000 })
    try {
      const payload = await cancel(jobId)
      for (const id of others) { try { await cancel(id) } catch { /* the take's poller reports it */ } }
      if (!payload || payload.error) {
        runIssue(jobId, (payload && payload.error && payload.error.message) || 'Could not stop this job')
        return { error: (payload && payload.error && payload.error.message) || 'Could not stop this job' }
      }
      if (followRef.current === jobId && payload.state) ctx.setJob(current => (current && current.image_producer_job_id === jobId ? { ...current, state: payload.state } : current))
      if (followRef.current === jobId && IMAGE_TERMINAL_STATES.has(payload.state)) stopFollowing()
      return { jobId, state: payload.state }
    } catch (error) {
      runIssue(jobId, String((error && error.message) || error))
      return { error: String((error && error.message) || error) }
    }
  }, [ctx.ownerScope, ctx.job])

  // The other pictures of a v2 run: one status read per unfinished picture
  // per tick, the picture read once when it is home. Picture 0 is the
  // followed job above; this never touches it.
  const readRun = useCallback(async (runId, attempt) => {
    if (!ctx.ownerScope || ctx.runFollowRef.current !== runId) return
    // Picture 0 is read here too once the canvas stopped following it (Open on another picture).
    const pending = item => item.runId === runId && (item.index > 0 || followRef.current !== item.jobId) && !(item.picture || item.failed)
    const open = ctx.runJobsRef.current.filter(pending)
    for (const item of open) {
      try {
        const payload = await rest('/projects/image-producer/status', { method: 'POST', body: { schema: 'studio.image-producer-operation/1', kind: 'image_producer_status', owner_scope: ctx.ownerScope, image_producer_job_id: item.jobId }, timeoutMs: 30_000 })
        if (ctx.runFollowRef.current !== runId) return
        if (!payload || payload.error) continue
        let picture = null
        if (payload.picture === 'available') {
          try { picture = await ctx.fetchPicture(item.jobId) } catch { picture = null }
        }
        const failed = IMAGE_TERMINAL_STATES.has(payload.state) && !imageRunDone(payload.state)
        ctx.setRunJobs(current => current.map(row => (row.jobId === item.jobId ? { ...row, state: payload.state, spec: payload.render_spec || row.spec, picture: picture || row.picture, failed } : row)))
      } catch {
        // The next tick asks again.
      }
    }
    if (ctx.runFollowRef.current !== runId) return
    if (ctx.runJobsRef.current.some(pending) && attempt < STATUS_POLL_LIMIT) {
      runAttemptRef.current = attempt + 1
      ctx.runPollRef.current = setTimeout(() => readRun(runId, attempt + 1), statusEvery())
    }
  }, [ctx.ownerScope, ctx.fetchPicture])

  // w31-fix4 item 0 (P1 IMG-217, maintainer review): a picture Hermes submits directly (continuo_image_workflow_submit / _submit, not
  // through this page) is announced as jobs.changed {reason submitted, by hermes}. Reference: Resolve's render queue and
  // Lightroom's activity bar show every job of the session, whoever started it. An empty stage follows it exactly like
  // a hand run (live steps, time, picture); a stage that shows something keeps it: the run joins the takes strip as a
  // running Hermes tile and opens only on the artist's click. Every open window gets the event, so each one shows it.
  const hermesIdsRef = useRef(new Set())
  const [hermesRuns, setHermesRuns] = useState([])
  const hermesRunsRef = useRef([])
  hermesRunsRef.current = hermesRuns
  const hermesPollRef = useRef(null)
  const readHermes = useCallback(async () => {
    if (hermesPollRef.current) { clearTimeout(hermesPollRef.current); hermesPollRef.current = null }
    const scope = ctx.ownerScope
    if (!scope) return
    for (const run of hermesRunsRef.current.filter(item => !item.picture && !item.failed)) {
      try {
        const payload = await rest('/projects/image-producer/status', { method: 'POST', body: { schema: 'studio.image-producer-operation/1', kind: 'image_producer_status', owner_scope: scope, image_producer_job_id: run.jobId }, timeoutMs: 30_000 })
        if (!payload || payload.error) continue
        let picture = null
        if (payload.picture === 'available') { try { picture = await ctx.fetchPicture(run.jobId) } catch { picture = null } }
        const failed = IMAGE_TERMINAL_STATES.has(payload.state) && !imageRunDone(payload.state)
        setHermesRuns(current => current.map(row => (row.jobId === run.jobId ? { ...row, state: payload.state, spec: payload.render_spec || row.spec, prompt: payload.sent_prompt ?? row.prompt, picture: picture || row.picture, failed } : row)))
        hermesRunsRef.current = hermesRunsRef.current.map(row => (row.jobId === run.jobId ? { ...row, picture: picture || row.picture, failed } : row))
      } catch { /* the next tick asks again */ }
    }
    if (hermesRunsRef.current.some(item => !item.picture && !item.failed)) hermesPollRef.current = setTimeout(() => void readHermes(), statusEvery())
  }, [ctx.ownerScope, ctx.fetchPicture])
  useEffect(() => () => { if (hermesPollRef.current) clearTimeout(hermesPollRef.current) }, [])
  const adoptHermes = async ids => {
    const known = id => hermesIdsRef.current.has(id) || id === followRef.current || ctx.runJobsRef.current.some(row => row.jobId === id) || queueRef.current.some(item => item.payload && item.payload.image_producer_job_id === id)
    const fresh = ids.filter(id => /^imgjob_[0-9a-f]{32}$/.test(String(id)) && !known(id))
    if (!fresh.length) return
    for (const id of fresh) hermesIdsRef.current.add(id)
    const scope = ctx.ownerScope
    const stageFree = !ctx.job && !ctx.picture && !ctx.opened && !ctx.busy && !followRef.current && !queueRef.current.length
    if (stageFree) {
      try {
        const payload = await rest('/projects/image-producer/status', { method: 'POST', body: { schema: 'studio.image-producer-operation/1', kind: 'image_producer_status', owner_scope: scope, image_producer_job_id: fresh[0] }, timeoutMs: 30_000 })
        if (payload && !payload.error && ctx.ownerScope === scope && !ctx.job && !ctx.picture && !ctx.opened && !followRef.current) {
          showRun({ payload: { ...payload, image_producer_job_id: fresh[0] }, members: [], text: payload.sent_prompt || '' }, true)
          fresh.shift() // the other pictures of a Hermes batch go to the strip below
          if (!fresh.length) return
        }
      } catch { /* the strip below still shows it */ }
    }
    setHermesRuns(current => [...current, ...fresh.map(id => ({ jobId: id, by: 'hermes', state: 'queued', spec: null, prompt: '', picture: null, failed: false, at: Date.now() }))].slice(-24))
    hermesRunsRef.current = [...hermesRunsRef.current, ...fresh.map(id => ({ jobId: id, picture: null, failed: false }))]
    void readHermes()
  }
  const isHermesJob = id => Boolean(id) && hermesIdsRef.current.has(id)

  // A pushed jobs.changed naming a run this stage follows reads it now; the
  // pending safety-net timer is replaced, never doubled.
  usePluginEvent('jobs.changed', payload => {
    const ids = Array.isArray(payload.job_ids) ? payload.job_ids : null
    // w39-face 5 (DEMO-FINDINGS row 18): a picture kept elsewhere (Hermes' continuo_image_keep, Media) is in the kept list
    // at once, so the reference strip's check (reference-strip.js, kept pictures only) admits it without a reload.
    if (payload.reason === 'kept' && (!payload.owner_scope || payload.owner_scope === ctx.ownerScope) && ctx.reloadContexts) void ctx.reloadContexts()
    if (payload.reason === 'submitted' && payload.by === 'hermes' && ids && (!payload.owner_scope || payload.owner_scope === ctx.ownerScope)) void adoptHermes(ids)
    else if (ids && hermesRunsRef.current.some(item => !item.picture && !item.failed && ids.includes(item.jobId))) void readHermes()
    const named = id => Boolean(id) && (!ids || ids.includes(id))
    const followed = followRef.current
    if (named(followed) && ctx.pollRef.current) {
      clearTimeout(ctx.pollRef.current)
      ctx.pollRef.current = null
      void readStatus(followed, statusAttemptRef.current)
    }
    const runId = ctx.runFollowRef.current
    if (runId && ctx.runPollRef.current && ctx.runJobsRef.current.some(item => item.runId === runId && named(item.jobId))) {
      clearTimeout(ctx.runPollRef.current)
      ctx.runPollRef.current = null
      void readRun(runId, runAttemptRef.current)
    }
  })

  // E1 queue. Generate during a run sends the run at once (ComfyUI works its
  // queue in order) and keeps it here; the stage stays on the run it shows
  // until that run is settled, then shows the next one with its live preview.
  // A queued run is a whole take (a batch of N counts once).
  const queueRef = useRef([])
  const shownRef = useRef('')
  const [queued, setQueued] = useState(0)
  const dropQueue = () => { queueRef.current = []; setQueued(0) }
  // Settled: nothing on the stage is still on its way (the run, its picture,
  // the other pictures of its take). A run whose trouble the stage already
  // names counts as settled, so a lost status never holds the queue.
  const stageSettled = () => {
    const job = ctx.job
    const id = job && job.image_producer_job_id
    if (!id || shownRef.current !== id) return true
    if (stageIssueRef.current === id) return true
    if (!IMAGE_TERMINAL_STATES.has(job.state)) return false
    if (imageRunDone(job.state) && !(ctx.picture && ctx.picture.jobId === id)) return false
    // Lane w24-rest (IMG-046): the followed picture's row is ctx.job (checked above); its run row is only updated when
    // its picture comes home, so a FAILED followed run kept its row "queued" and held every later Generate in the queue.
    return !ctx.runJobsRef.current.some(item => item.jobId !== id && !(item.picture || item.failed) && !IMAGE_TERMINAL_STATES.has(item.state))
  }
  // Put one accepted run on the stage and follow it.
  const showRun = (item, readNow) => {
    const { payload, members, text } = item
    const jobId = (payload && payload.image_producer_job_id) || ''
    stopFollowing()
    ctx.stopRun()
    ctx.setRunJobs([])
    runIssue('', '')
    ctx.setKeptAs('')
    ctx.setOpened(null)
    ctx.setOpenedPicture(null)
    ctx.setPicture(null)
    ctx.pictureJobRef.current = ''
    ctx.setPrompt(text)
    errorsRef.current = 0
    shownRef.current = jobId
    followRef.current = jobId
    ctx.setJob(payload)
    if (!imageRunSettled(payload)) {
      statusAttemptRef.current = 1
      ctx.pollRef.current = setTimeout(() => readStatus(jobId, 1), readNow ? 0 : statusEvery())
    }
    if (members.length > 1) {
      ctx.setRunJobs(members.map(member => ({ jobId: member.image_producer_job_id, index: member.batch_index, seed: member.seed, state: member.state, spec: null, picture: null, runId: jobId })))
      ctx.runFollowRef.current = jobId
      runAttemptRef.current = 1
      ctx.runPollRef.current = setTimeout(() => readRun(jobId, 1), statusEvery())
    }
  }
  // The next queued run takes the stage once the shown one is settled. A
  // kept picture opened on top is never pushed away; it waits.
  useEffect(() => {
    if (!queueRef.current.length || ctx.busy || ctx.opened || !stageSettled()) return
    const next = queueRef.current.shift()
    setQueued(queueRef.current.length)
    showRun(next, true)
  })

  // Lane w14-img item 4 (GEM-066): one submit in flight at a time, checked synchronously (the busy state only lands on
  // the next render, so two clicks in one frame both passed it).
  const submitFlightRef = useRef(false)
  const submitGeneration = useCallback(async opts => {
    // w45-s9: the agent's run_command Generate names its bridge action on the submit; a click (an event, or nothing) sends none.
    const bridged = opts && typeof opts.bridgeActionId === 'string' && opts.bridgeActionId ? { bridge_action_id: opts.bridgeActionId } : {}
    if (!ctx.ownerScope || ctx.busy || ctx.varyRunning || submitFlightRef.current) return { error: 'A run is already starting.' }
    const text = ctx.imageTarget?.descriptor ? ctx.effectivePrompt : ctx.effectivePrompt.trim()
    if (ctx.imageTarget?.blocked) return { error: ctx.imageTarget.controlError || 'Model or media not ready' }
    if (!text) {
      ctx.setIssue('No prompt')
      return { error: 'No prompt' }
    }
    // E1: while the stage is busy the new run joins the queue; the stage and
    // its prompt stay as they are.
    const queueing = queueRef.current.length > 0 || !stageSettled()
    if (!queueing) ctx.setPrompt(text)
    // Reuse the id of the current attempt so a retry replays instead of
    // starting a second run; only a fresh intent gets a fresh id.
    // w47-q4 item 1: an agent's Generate takes the id the tool allocated for its action (a fresh intent, never a retry).
    if (bridged.bridge_action_id) ctx.operationRef.current = bridgeOperationId(bridged.bridge_action_id, newOperationId)
    if (!ctx.operationRef.current) ctx.operationRef.current = newOperationId()
    submitFlightRef.current = true
    ctx.setBusy(true)
    ctx.setIssue('')
    if (!queueing) {
      runIssue('', '')
      ctx.setKeptAs('')
      ctx.setOpened(null)
      ctx.setOpenedPicture(null)
      ctx.setPicture(null)
      ctx.pictureJobRef.current = ''
      ctx.stopRun()
      ctx.setRunJobs([])
    }
    const sendSpec = ctx.specV2Off ? imageV1Spec(ctx.renderSpec) : ctx.renderSpec
    const body = spec => ({
      schema: 'studio.image-producer-operation/1',
      kind: 'image_producer_submit',
      owner_scope: ctx.ownerScope,
      operation_id: ctx.operationRef.current,
      prompt: text,
      seed: spec.seed, // lane w24-rest (IMG-046): the seed the picture is made with, never a second copy
      width: spec.width,
      height: spec.height,
      render_spec: imageSpecOnWire(ctx.specV2, spec),
      // Lane w6-link: a run for a Script shot names it; Keep assigns the picture from the job's recipe.
      ...frameShotBody(),
      // Naming comes after the work, not before it: an unnamed run builds
      // on the working draft the backend opens on first use. A basis is
      // sent only once the user has chosen to continue from something.
      ...(ctx.imageBasis
        ? {
            context_id: ctx.imageBasis.context_id,
            work_id: ctx.imageBasis.work_id,
            revision_id: ctx.imageBasis.revision_id
          }
        : {}),
      ...bridged
    })
    try {
      let payload
      let sentSpec = sendSpec
      try {
        payload = ctx.imageTarget?.descriptor
          ? await rest('/projects/image-producer/workflow-submit', { method: 'POST', body: { schema: ctx.imageTarget.descriptor.request_schema, owner_scope: ctx.ownerScope, operation_id: ctx.operationRef.current, target_id: ctx.imageTarget.targetId, prompt: imageTargetPrompt(ctx.imageTarget.promptGrammar, text), ...imageTargetTitle(ctx.imageTarget.promptGrammar, text), controls: ctx.imageTarget.requestControls, references: ctx.imageTarget.references, ...frameShotBody(), ...(ctx.imageTarget.run && ctx.imageTarget.batch > 1 ? { batch: ctx.imageTarget.batch } : {}), ...(ctx.imageTarget.loras && ctx.imageTarget.loras.length ? { loras: ctx.imageTarget.loras.map(l => ({ file: l.file, strength: l.strength })) } : {}), ...bridged }, timeoutMs: 60_000 })
          : await rest('/projects/image-producer/submit', { method: 'POST', body: body(sendSpec), timeoutMs: 60_000 })
      } catch (error) {
        // A backend that does not take render spec v2 answers 422: say so
        // once and make the run with the defaults instead of failing.
        // w24-models: a named refusal (model_file_missing, model_file_unknown, lora_unknown) is the answer itself,
        // never a reason to resubmit with other files (ComfyUI refuses a queued workflow naming the missing file).
        // The desktop wraps it ("Error invoking remote method 'hermes:api': Error: 422: {...}"), so it is read first.
        const named = imageNamedRefusal(error)
        if (named) {
          ctx.setIssue(named.message)
          return { error: named.message, reason_code: named.code, missing: named.missing }
        }
        if (sendSpec.schema !== IMAGE_SPEC_V2 || !imageIs422(error)) throw error
        ctx.setSpecV2Off(true)
        sentSpec = imageV1Spec(ctx.renderSpec)
        payload = await rest('/projects/image-producer/submit', { method: 'POST', body: body(sentSpec), timeoutMs: 60_000 })
      }
      if (payload && payload.error) {
        ctx.setIssue(payload.error.message || 'Generation could not start')
        return { error: payload.error.message || 'Generation could not start' }
      }
      // E8: remember which styles made this prompt (for "Use these settings").
      storageSet(IMAGE_RUN_STYLES_KEY, runStylesNote(storageGet(IMAGE_RUN_STYLES_KEY, null), text, ctx.styles))
      // This intent is answered: the next Generate is a new intent with a new id.
      // Keeping the id made a changed spec (Turbo -> Raw) an idempotency conflict.
      ctx.operationRef.current = ''
      // WP4: the run used seed..seed+N-1; now the seed mode picks the next seed.
      // Workflow targets carry their seed in their own controls.
      if (!ctx.imageTarget?.descriptor) ctx.advanceSeed(Math.max(1, Number(sentSpec.batch_size) || 1))
      const members = payload && payload.run && Array.isArray(payload.run.jobs) ? payload.run.jobs.filter(item => item && typeof item.image_producer_job_id === 'string') : []
      const item = { payload, members, text }
      if (queueing) {
        queueRef.current = [...queueRef.current, item]
        setQueued(queueRef.current.length)
      } else showRun(item, false)
      return { jobId: payload && payload.image_producer_job_id, state: payload && payload.state, pictures: Math.max(1, members.length), queued: queueing }
    } catch (error) {
      ctx.setIssue(String((error && error.message) || error))
      return { error: String((error && error.message) || error) }
    } finally {
      // w47-r2 item 2 (cold review H2): the id of a Hermes action is that action's alone. Kept after a failed submit it
      // became the "retry" id of the artist's next click, which then sent a Hermes id under no action.
      if (bridged.bridge_action_id) ctx.operationRef.current = ''
      submitFlightRef.current = false
      ctx.setBusy(false)
    }
  }, [ctx.ownerScope, ctx.effectivePrompt, ctx.seed, ctx.imageBasis, ctx.busy, ctx.varyRunning, readStatus, ctx.renderSpec, ctx.specV2Off, readRun, ctx.imageTarget])

  // The Keep button passes its click event; the agent bridge passes a name.
  const keepResult = useCallback(async nameArg => {
    const name = (typeof nameArg === 'string' ? nameArg : ctx.keepName).trim()
    if (!ctx.ownerScope || !ctx.job || !name || ctx.keeping) return { error: 'Nothing to keep right now.' }
    ctx.setKeeping(true)
    ctx.setIssue('')
    try {
      const payload = await rest('/projects/image-producer/keep', {
        method: 'POST',
        body: {
          schema: 'studio.image-producer-operation/1',
          kind: 'image_producer_keep',
          owner_scope: ctx.ownerScope,
          image_producer_job_id: ctx.job.image_producer_job_id,
          name
        },
        timeoutMs: 30_000
      })
      if (payload && payload.error) {
        ctx.setIssue(payload.error.message || 'Could not keep this result')
        return { error: payload.error.message || 'Could not keep this result' }
      }
      ctx.setKeepName('')
      ctx.setKeptAs(payload && payload.name ? payload.name : name)
      if (typeof nameArg !== 'string') recordImageStep(ctx.ownerScope, 'artist', `Keep · ${payload && payload.name ? payload.name : name}`, { kind: 'keep' }) // w25-imgfix item 3 (Hermes' Keep is noted by the bridge)
      await ctx.reloadContexts()
      return { name: payload && payload.name ? payload.name : name }
    } catch (error) {
      ctx.setIssue(String((error && error.message) || error))
      return { error: String((error && error.message) || error) }
    } finally {
      ctx.setKeeping(false)
    }
  }, [ctx.ownerScope, ctx.job, ctx.keepName, ctx.keeping, ctx.reloadContexts])

  // Vary one setting: a variant is the current state with exactly one
  // setting replaced. Prompt and render_spec are built the same way the
  // Generate path builds them, so a cell differs from a plain run only in
  // the named setting.
  const loraSpec = (options, prof, strengths) => options.map(option => ({ file: option.file, strength: Number(((strengths[option.key] ?? option.strength) * (prof === 'raw' ? 0.6 : 1)).toFixed(3)) }))
  // UX review L4-01: Vary is about the picture on screen. When the seed mode
  // has already moved the field on to the next run's seed, the sweep keeps the
  // seed of the picture it came from (same rule as "Use these settings").
  const varySeed = ctx.seedAdvanced && ctx.seedAdvanced.to === ctx.seed ? ctx.seedAdvanced.from : ctx.seed
  const buildVariant = (variableId, value) => {
    let prof = ctx.profile
    let samp = ctx.samplingByProfile[ctx.profile]
    let loras = loraSpec(ctx.selectedLoraOptions, prof, ctx.loraStrengths)
    let text = ctx.effectivePrompt.trim()
    let seedValue = varySeed
    if (variableId === 'seed') seedValue = value
    else if (variableId === 'steps' || variableId === 'cfg' || variableId === 'sampler' || variableId === 'scheduler') samp = { ...samp, [variableId]: value }
    else if (variableId === 'profile') { prof = value; samp = ctx.samplingByProfile[value]; loras = loraSpec(ctx.selectedLoraOptions, prof, ctx.loraStrengths) }
    else if (variableId && variableId.startsWith('lora:')) {
      const option = ctx.selectedLoraOptions.find(item => 'lora:' + item.key === variableId)
      loras = loras.map(item => (option && item.file === option.file ? { ...item, strength: value } : item))
    } else if (variableId && variableId.startsWith('axis:')) {
      text = compileKrea2Prompt(ctx.catalog, { ...ctx.selections, [variableId.slice(5)]: value }, ctx.intent).prompt.trim()
    }
    const negative = imageTakesAvoid(ctx.specV2, prof) ? samp.negative : ''
    const spec = ctx.specV2
      ? { schema: IMAGE_SPEC_V2, profile: prof, ...samp, negative, seed: seedValue, width: ctx.sizeNow.width, height: ctx.sizeNow.height, batch_size: 1, batch_index: 0, loras, files: imageEffectiveFiles(ctx.specV2, prof, ctx.fileChoices[prof]) }
      : { schema: IMAGE_PRESENTATION.spec_schemas.v1, profile: prof, ...samp, negative, seed: seedValue, width: 1024, height: 1024, batch_size: 1, loras }
    return { prompt: text, render_spec: imageSpecOnWire(ctx.specV2, spec) }
  }
  const varyCurrent = { seed: varySeed, profile: ctx.profile, ...ctx.sampling, selections: ctx.selections, loras: Object.fromEntries(ctx.renderSpec.loras.map(item => [item.file, item.strength])) }
  const keepJob = useCallback(async (jobId, name) => {
    const payload = await rest('/projects/image-producer/keep', {
      method: 'POST',
      body: { schema: 'studio.image-producer-operation/1', kind: 'image_producer_keep', owner_scope: ctx.ownerScope, image_producer_job_id: jobId, name },
      timeoutMs: 30_000
    })
    if (!payload || payload.error) throw new Error((payload && payload.error && payload.error.message) || 'Could not keep this result')
    await ctx.reloadContexts()
    return payload.name || name
  }, [ctx.ownerScope, ctx.reloadContexts])
  // A cell opens large in the ordinary result view, with its own prompt and
  // the spec the backend echoed; Keep there works as for any run.
  const openVaryCell = useCallback(cell => {
    ctx.reveal('result')
    // Opening a cell leaves the live stream: queued runs go on in ComfyUI
    // and stay listed in Jobs; the stage no longer brings them in.
    dropQueue()
    stopFollowing()
    ctx.operationRef.current = ''
    ctx.pictureJobRef.current = cell.jobId
    ctx.setOpened(null)
    ctx.setOpenedPicture(null)
    ctx.setKeptAs(cell.keptAs || '')
    ctx.setPrompt(cell.prompt)
    ctx.setJob({ image_producer_job_id: cell.jobId, state: 'published', picture: 'available', render_spec: cell.spec })
    ctx.setPicture(cell.picture)
    requestAnimationFrame(() => {
      const node = ctx.inRoot('[data-testid="image-result"]')
      if (node && node.scrollIntoView) node.scrollIntoView({ block: 'nearest' })
    })
  }, [])

  const startFresh = useCallback(() => {
    dropQueue()
    stopFollowing()
    ctx.stopRun()
    ctx.setRunJobs([])
    ctx.operationRef.current = ''
    ctx.pictureJobRef.current = ''
    // Free-prompt-first keeps the typed words: New clears the result, not
    // the idea. The classic pane returns to the builder as before.
    if (!ctx.freePromptFirst) {
      ctx.setManualEdit(false)
      ctx.setManualPrompt('')
    }
    ctx.setPicture(null)
    ctx.setJob(null)
    ctx.setIssue('')
    runIssue('', '')
    ctx.setKeepName('')
    ctx.setKeptAs('')
    ctx.setOpened(null)
    ctx.setOpenedPicture(null)
  }, [ctx.freePromptFirst])

  const state = ctx.job && typeof ctx.job.state === 'string' ? ctx.job.state : ''
  const running = state && !IMAGE_TERMINAL_STATES.has(state)
  const done = imageRunDone(state)
  const shownPicture = ctx.picture && ctx.job && ctx.picture.jobId === ctx.job.image_producer_job_id ? ctx.picture : null
  const stageIssueText = ctx.job && stageIssue.jobId && stageIssue.jobId === ctx.job.image_producer_job_id ? stageIssue.text : ''
  // Picture 0 of a run reaches the grid the moment the canvas has it.
  useEffect(() => {
    const first = ctx.runJobsRef.current[0]
    if (ctx.picture && first && first.jobId === ctx.picture.jobId && !first.picture) ctx.setRunJobs(current => current.map((row, i) => (i === 0 ? { ...row, picture: ctx.picture, spec: (ctx.job && ctx.job.image_producer_job_id === row.jobId && ctx.job.render_spec) || row.spec, state: ctx.job && ctx.job.image_producer_job_id === row.jobId ? ctx.job.state : row.state } : row)))
  }, [ctx.picture])
  const keptAsShown = ctx.keptAs || (ctx.job && ctx.job.image_producer_job_id && ctx.keptJobs[ctx.job.image_producer_job_id]) || ''
  const pickBuilderOption = (axis, keyIn) => ctx.setSelectionsByScope(current => {
    const key = imageTileKey(ctx.catalog, axis, keyIn) // w27-model: an old tile key picks its renamed tile
    const base = current[ctx.ownerScope] || ctx.builderDefaults
    if (axis !== 'lora') return { ...current, [ctx.ownerScope]: { ...base, [axis]: key } }
    // LoRA is multi-select like the source builder (S.loras): None clears,
    // any other tile toggles, and triggers join in pick order.
    const loras = Array.isArray(base.loras) ? base.loras : []
    const next = key === 'none' ? [] : loras.includes(key) ? loras.filter(item => item !== key) : [...loras, key]
    if (next.length > LORA_MAX) { ctx.setIssue(`Up to ${LORA_MAX} LoRAs can be stacked.`); return current }
    return { ...current, [ctx.ownerScope]: { ...base, loras: next } }
  })
  // One mode switch for the button, the page and the agent. The classic pane
  // carries the compiled prompt into manual text; the free-prompt-first page
  // carries only the user's own words both ways (templates add around them).
  const setMode = useCallback(mode => {
    if (mode === 'manual') {
      if (!ctx.manualEdit) ctx.setManualPrompt(ctx.freePromptFirst ? ctx.intent : ctx.compiled.prompt)
      ctx.setManualEdit(true)
    } else {
      if (ctx.manualEdit && ctx.freePromptFirst) ctx.setIntent(ctx.manualPrompt)
      ctx.setManualEdit(false)
    }
  }, [ctx.manualEdit, ctx.freePromptFirst, ctx.intent, ctx.compiled.prompt, ctx.manualPrompt])
  // Picking a template tile on the free-prompt-first page turns templates on
  // (keeping the typed words); the classic pane only sets the tile.
  const pickTemplate = (axis, key) => {
    if (ctx.freePromptFirst && axis !== 'lora') {
      if (ctx.manualEdit) setMode('builder')
      // Clicking the picked tile again takes it back out (Character too:
      // on this surface nothing is required).
      else if (ctx.selections[axis] === key) {
        const neutral = axis === 'character' ? null : (ctx.catalog && ctx.catalog.options.find(option => option.axis === axis && (option.neutral || option.key === 'none' || option.key === 'free')) || {}).key
        pickBuilderOption(axis, neutral === undefined ? null : neutral)
        return
      }
    }
    pickBuilderOption(axis, key)
  }
  const copyCompiledPrompt = async () => {
    try {
      await navigator.clipboard.writeText(ctx.effectivePrompt)
      ctx.setCopiedPrompt(true)
      setTimeout(() => ctx.setCopiedPrompt(false), 1200)
    } catch { ctx.setIssue('Could not copy the prompt from this window.') }
  }
  const selectedLoras = Array.isArray(ctx.selections.loras) ? ctx.selections.loras : []
  const axisOptions = axis => (ctx.catalog ? ctx.catalog.options.filter(option => option.axis === axis) : [])
  const axisValue = (axis, options) => {
    if (axis === 'lora') {
      if (!selectedLoras.length) return 'None'
      const names = selectedLoras.map(key => (options.find(option => option.key === key) || {}).label || key)
      return names.length > 2 ? `${names.length} selected` : names.join(' + ')
    }
    const option = options.find(item => item.key === ctx.selections[axis])
    return option ? (option.neutral ? 'None' : option.label) : 'None'
  }
  const wordCount = countPromptWords(ctx.effectivePrompt)
  const presentAxes = new Set(ctx.compiled.segments.map(segment => segment.axis))
  return {
  stopFollowing, submitGeneration, cancelGeneration, retryStage, keepResult, buildVariant,
  varyCurrent, keepJob, openVaryCell, startFresh, queued, hermesRuns, isHermesJob,
  state, running, done, shownPicture, stageIssueText,
  keptAsShown, pickBuilderOption, setMode, pickTemplate,
  copyCompiledPrompt, selectedLoras, axisOptions, axisValue,
  wordCount, presentAxes
  };
}
