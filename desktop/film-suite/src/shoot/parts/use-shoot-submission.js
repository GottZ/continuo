// Stage F3a: useShootSubmission; preserve call position and hook order.
import { catalogTakesAudioSwitch, generationSubmissionContract, providerLabelFromCatalog, targetLabelFromCatalog } from "../../catalog/targets/derive-provider-target.js";
import { rememberOwnTakes } from "../panel/shot-history.js";
import { imageOwnerScope } from "../../image/builder-model/status-poll-limit.js";
import { buildGenerationPayload, projectRefForContext, versionedOutputDestination } from "../../project/context/project-state-keys.js";
import { generationHealthQueueDisposition, generationHealthRetryPending } from "../../shared/api/health/generation-health-request.js";
import { jobTitle } from "../../shared/api/jobs/normalize-status.js";
import { receiptFields, tidyError } from "../../shared/api/receipts/poll-request-body.js";
import { rest } from "../../shared/api/runtime.js";
import { BUSY, MAX_KEYFRAMES, MAX_RATE_LIMIT_RETRIES, RATE_LIMITED } from "../../shared/util/constants.js";
import { approvedRootsForPath, byFrame } from "../../shared/util/media/by-frame.js";
import { cryptoRandomId, isUrl } from "../../shared/util/paths/is-url.js";
import { useCallback, useEffect } from "../../shared/util/react.js";
import { continuationSubmissionHash } from "../continuation-prepare/format-media-audit-time.js";
import { haptic } from "@hermes/plugin-sdk";
import { samplingArgs } from "./sampling-controls.js";
import { requestContext } from "../../project/context/request-context.js";

// Validation details may contain implementation keys. Keep the raw receipt for
// diagnostics, but translate the known controls before showing it to the artist.
function artistRefusal(text) {
  if (text === 'the first pass adds the noise: passes[0].noise must be true') return 'The first pass must add noise.'
  // w47-q4 item 4 (cold review w47 L2): the pass total in the same words Hermes is answered (h3_controls
  // _control_diagnostic). w47-r2 item 4 (cold review M2): without the parameter name.
  const total = /^the passes add up to (\d+) steps; steps is (\d+)$/.exec(String(text || ''))
  if (total) return `The passes add up to ${total[1]} steps; the shot has ${total[2]}`
  if (!/\b(?:passes|sigmas|s_noise(?:_end)?)\b/i.test(String(text || ''))) return String(text || '')
  const value = String(text || '')
    .replace(/passes\[(\d+)\]\.(s_noise_end|s_noise|noise|steps|sampler)/g, (_, i, field) =>
      `Pass ${Number(i) + 1}: ${{ s_noise_end: 'end noise', s_noise: 'noise amount', noise: 'noise', steps: 'steps', sampler: 'sampler' }[field]}`)
    .replace(/sigmas\[(\d+)\]/g, (_, i) => `Step ${Number(i) + 1}: noise level`)
  // Unrecognised structured fields must not leak through another error shape.
  if (/\b(?:passes|sigmas)\b|\b[a-z]+_[a-z_]+\b|\b\w+\[\d+\]|[{}]/i.test(value)) return 'The generation settings are invalid.'
  return value
}

export function useShootSubmission(ctx) {
  const buildEntry = useCallback(() => {
    // H3: build the versioned request contract from the catalog controls.
    // The prompt is literal (prompt_policy: "literal"); every control value is
    // read from the catalog schema, never duplicated as a renderer constant.
    if (ctx.targetUsesSamplingState && ctx.selectedTarget) {
      const controls = Array.isArray(ctx.selectedTarget.controls) ? ctx.selectedTarget.controls : []
      const byId = {}
      for (const control of controls) {
        if (control && typeof control.id === 'string') byId[control.id] = control
      }
      const durationControl = byId.duration_seconds || {}
      const aspectControl = byId.aspect_ratio || {}
      const resControl = byId.megapixels || {}
      const parsedDuration = Number(ctx.h3Duration)
      const duration =
        Number.isFinite(parsedDuration) && Number(parsedDuration) === parsedDuration
          ? parsedDuration
          : Number(durationControl.default) || 5
      const args = {
        prompt: ctx.h3Prompt.trim(),
        duration_seconds: duration,
        seed: ctx.h3Seed.trim() === '' ? Number(byId.seed && byId.seed.default) || 0 : Number(ctx.h3Seed),
        aspect_ratio: ctx.h3Aspect || aspectControl.default || '',
        megapixels: ctx.h3Megapixels === '' ? Number(resControl.default) || 1 : Number(ctx.h3Megapixels),
        // Only a target that declares sampling controls gets these keys.
        ...samplingArgs(ctx.selectedTarget, ctx)
      }
      const entry = {
        key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        mode: 'text_to_video',
        args,
        // Lane w11-video item 6: no keyframeSources/keyframeFits here. They are path texts in the project state
        // (project_store _PATH_TEXT_KEYS) and null is refused there: every take saved as null failed "Saving Shoot failed".
        name: jobTitle(ctx.filename, ctx.sequence),
        folder: ctx.outputFolder,
        filename: ctx.filename,
        ...versionedOutputDestination(ctx.outputFolder, ctx.filename),
        attempts: 0,
        providerId: ctx.selectedProviderId,
        targetId: ctx.selectedTargetId,
        providerLabel: providerLabelFromCatalog(ctx.catalog, ctx.selectedProviderId),
        targetLabel: targetLabelFromCatalog(ctx.catalog, ctx.selectedProviderId, ctx.selectedTargetId),
        rowContract: 4,
        expectedProjectId: ctx.activeProject ? ctx.activeProject.project_id : null,
        approvedRoots: [...ctx.approvedRoots],
        projectRef: projectRefForContext(ctx.activeProject) || undefined,
        originContextKey: ctx.contextKey,
        contextEpoch: ctx.contextEpochRef.current,
        clientRequestId: cryptoRandomId()
      }
      return entry
    }

    // Any other catalog target (GMI Cloud …): the args come from the catalog
    // controls (buildCatalogArgs); empty optional fields are left out. Picked
    // media folders were added to the approved folders when they were picked
    // (approveMediaFolder), the same way Music approves a song's folder.
    if (ctx.targetIsCatalog && ctx.selectedTarget && ctx.catalogArgs) {
      return {
        key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        mode: 'text_to_video',
        args: ctx.catalogArgs,
        // Lane w11-video item 6: no keyframeSources/keyframeFits here. They are path texts in the project state
        // (project_store _PATH_TEXT_KEYS) and null is refused there: every take saved as null failed "Saving Shoot failed".
        name: jobTitle(ctx.filename, ctx.sequence),
        folder: ctx.outputFolder,
        filename: ctx.filename,
        ...versionedOutputDestination(ctx.outputFolder, ctx.filename),
        attempts: 0,
        providerId: ctx.selectedProviderId,
        targetId: ctx.selectedTargetId,
        providerLabel: providerLabelFromCatalog(ctx.catalog, ctx.selectedProviderId),
        targetLabel: targetLabelFromCatalog(ctx.catalog, ctx.selectedProviderId, ctx.selectedTargetId),
        rowContract: 4,
        expectedProjectId: ctx.activeProject ? ctx.activeProject.project_id : null,
        approvedRoots: [...ctx.approvedRoots],
        projectRef: projectRefForContext(ctx.activeProject) || undefined,
        originContextKey: ctx.contextKey,
        contextEpoch: ctx.contextEpochRef.current,
        clientRequestId: cryptoRandomId()
      }
    }
    let keyframeSources = null
    let keyframeFits = null
    const args = {
      prompt: ctx.prompt.trim(),
      aspect_ratio: ctx.aspectRatio,
      duration: ctx.durationSeconds === null ? 'auto' : ctx.durationSeconds,
      resolution: '720p',
      ...(catalogTakesAudioSwitch(ctx.selectedTarget) ? { generate_audio: ctx.audio } : {}),
      grounding: ctx.grounding
    }
    if (ctx.seed.trim()) args.seed = Number(ctx.seed)
    if (ctx.version.trim()) args.version = ctx.version.trim()
    if (ctx.mode === 'image_to_video') args.input_image = ctx.image.trim()
    if (ctx.mode === 'video_continuation') args.input_video = ctx.video.trim()
    if (ctx.mode === 'keyframes_to_video') {
      const seenFrames = new Set()
      const kept = ctx.keyframes
        .filter(row => row.source.trim())
        .sort(byFrame)
        .map(row => ({ ...row, frame: Math.min(ctx.maxFrame, Math.max(0, Math.round(Number(row.frame) || 0))) }))
        .filter(row => {
          if (seenFrames.has(row.frame)) return false
          seenFrames.add(row.frame)
          return true
        })
        .slice(0, MAX_KEYFRAMES)
      args.input_images = kept.map(row => {
        const source = row.source.trim()
        const baked = row.fit && row.fit !== 'original' ? ctx.reframed[`${source}|${row.fit}|${ctx.aspectRatio}`] : ''
        return baked || source
      })
      args.keyframe_indices = kept.map(row => Number(row.frame))
      // The paths the artist actually chose ride alongside the baked stills.
      // input_images may hold data: URLs, which are unreadable in a text field
      // and cannot be re-cropped — Edit in Create restores these instead.
      keyframeSources = kept.map(row => row.source.trim())
      keyframeFits = kept.map(row => row.fit || 'original')
    }

    const entry = {
      key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      mode: ctx.mode,
      args,
      keyframeSources,
      keyframeFits,
      name: jobTitle(ctx.filename, ctx.sequence),
      // Folder and filename ride along separately from the joined saveTo so
      // "Edit in Create" can put each back in its own field.
      folder: ctx.outputFolder,
      filename: ctx.filename,
      saveTo: ctx.outputPath,
      attempts: 0,
      // Selected provider/target are frozen into the entry at build time;
      // the form's later selection cannot rewrite a submission that is
      // already waiting its turn.
      providerId: ctx.selectedProviderId,
      targetId: ctx.selectedTargetId,
      providerLabel: providerLabelFromCatalog(ctx.catalog, ctx.selectedProviderId),
      targetLabel: targetLabelFromCatalog(ctx.catalog, ctx.selectedProviderId, ctx.selectedTargetId),
      requestedBasename: ctx.filename.trim(),
      approvedRoots: [...ctx.approvedRoots],
      projectRef: projectRefForContext(ctx.activeProject) || undefined,
      originContextKey: ctx.contextKey,
      contextEpoch: ctx.contextEpochRef.current,
      clientRequestId: cryptoRandomId()
    }
    if (ctx.mode === 'video_continuation' && !isUrl(ctx.video.trim())) {
      if (ctx.parent) entry.parent = ctx.parent
      if (ctx.continuationRange) {
        entry.continuation_selection = {
          ...ctx.continuationRange,
          frame_accurate: true
        }
      }
    } else if (ctx.parent) {
      entry.parent = ctx.parent
    }
    return entry
  }, [
    ctx.activeProject,
    ctx.approvedRoots,
    ctx.aspectRatio,
    ctx.audio,
    ctx.catalog,
    ctx.continuationRange,
    ctx.contextKey,
    ctx.durationSeconds,
    ctx.filename,
    ctx.grounding,
    ctx.h3Aspect,
    ctx.h3Duration,
    ctx.h3Megapixels,
    ctx.h3Prompt,
    ctx.h3Seed,
    ctx.h3Steps,
    ctx.h3Sampler,
    ctx.h3Scheduler,
    ctx.image,
    ctx.keyframes,
    ctx.maxFrame,
    ctx.mode,
    ctx.outputFolder,
    ctx.outputPath,
    ctx.parent,
    ctx.prompt,
    ctx.reframed,
    ctx.seed,
    ctx.selectedProviderId,
    ctx.selectedTarget,
    ctx.selectedTargetId,
    ctx.sequence,
    ctx.targetUsesSamplingState,
    ctx.targetIsCatalog,
    ctx.catalogArgs,
    ctx.version,
    ctx.video
  ])

  const recordOutcome = useCallback((entry, outcome, message, receipt = {}) => {
    const id = `local-${entry.key}`
    const job = {
      id,
      entry,
      mode: entry.mode,
      name: entry.name,
      prompt: entry.args && entry.args.prompt ? entry.args.prompt : '',
      rowContract: entry.rowContract,
      expectedProjectId: entry.rowContract === 4 ? entry.expectedProjectId ?? null : undefined,
      originContextKey: entry.originContextKey || 'no-project',
      saveTo: entry.saveTo || '',
      status: 'Error',
      message,
      tidiedMessage: receipt.tidiedMessage || tidyError(message),
      rawMessage: message,
      rawVendorDetail: receipt.rawVendorDetail || message,
      submitHttpStatus: receipt.submitHttpStatus ?? null,
      providerRetryAfter: receipt.providerRetryAfter ?? null,
      outcome,
      // w35-ui-3 (critic run 3 #19): the backend's own reason and code (a refused path names its item and side); the
      // stage showed a guess from the raw text (which now carries the refused path for Details) instead.
      reasonText: receipt.reasonText || null,
      reasonCode: typeof receipt.reasonCode === 'string' && /^[a-z_]{2,40}$/.test(receipt.reasonCode) ? receipt.reasonCode : null,
      // w24-rest: refused before sending (the backend's named refusal): no job ran, so no failed run, no History row.
      refused: receipt.refused === true,
      savedPath: '',
      bytes: null,
      startedAt: Date.now()
    }
    ctx.setJobs(current => [job, ...current.filter(item => item.id !== id)])
  }, [])

  const send = useCallback(
    async entry => {
      ctx.setSubmitting(true)
      try {
        const inputMediaSha256 = continuationSubmissionHash(entry)
        // Versioned targets submit the studio request contract with their
        // frozen provider/target and a persisted clientRequestId, so a reload
        // may safely retry H3 with the same client ID.  Legacy FLUX keeps the
        // mode/args body because the legacy endpoint is not idempotent.
        const submissionContract = generationSubmissionContract(entry)
        const body =
          submissionContract === 'studio_versioned'
            ? buildGenerationPayload(entry, ctx.activeProject)
            : {
                mode: entry.mode,
                args: entry.args,
                ...(inputMediaSha256
                  ? {
                      input_media_sha256: inputMediaSha256,
                      ...requestContext(approvedRootsForPath(
                        entry.args?.input_video,
                        entry,
                        ctx.approvedRoots,
                        ctx.jobsRef.current
                      ), ctx.activeProject)
                    }
                  : {})
              }
        const payload = await rest('/submit', {
          method: 'POST',
          body,
          timeoutMs: 190_000
        })

        // Waiting IS the fix for the one-per-minute limit, so the entry goes
        // back to the head of the queue rather than surfacing as a failure the
        // user has to re-drive by hand.
        if (payload.error && RATE_LIMITED.test(payload.error) && entry.attempts < MAX_RATE_LIMIT_RETRIES) {
          ctx.setPending(current => [{ ...entry, attempts: entry.attempts + 1 }, ...current])
          ctx.note(`${entry.targetLabel || 'The model'} took another submission first — resent in about a minute.`, 'warn')
          return
        }
        // The account generates one video at a time. A submission sent into a
        // running job comes straight back, and dropping it here is what made a
        // queued clip appear in the list and then vanish. It goes back to the
        // head instead, and no attempt is spent: how long the running clip
        // takes is not something the user got wrong.
        if (payload.error && payload.reason_code === 'provider_busy' && generationSubmissionContract(entry) === 'studio_versioned') {
          ctx.setPending(current => [{ ...entry, providerBusyRetry: true }, ...current])
          ctx.note(`${providerLabelFromCatalog(ctx.catalogRef.current, entry.providerId) || 'The model'} is busy with other takes; this one waits.`, 'warn')
          return
        }
        if (payload.error && BUSY.test(payload.error)) {
          ctx.setPending(current => [{ ...entry, providerBusyRetry: true }, ...current])
          ctx.note(`${entry.targetLabel || 'The model'} runs one clip at a time — waiting behind the current job.`, 'warn')
          return
        }
        // Static-health failures are temporary dispatch gates, not terminal
        // generation outcomes. Keep the frozen entry at the queue head and
        // retry the read-only preflight on a bounded cadence.
        const healthDisposition = payload.error
          ? generationHealthQueueDisposition(payload, Date.now())
          : null
        if (healthDisposition) {
          ctx.healthRetryUntilRef.current = healthDisposition.retryAt
          if (healthDisposition.requeue) ctx.setPending(current => [entry, ...current])
          ctx.note(healthDisposition.message, 'warn')
          return
        }
        if (payload.error) {
          const outcome = /moderated/i.test(payload.error) ? 'moderated' : 'rejected_local'
          // GMI Cloud's credit gate (HTTP 402): one plain sentence, never retried.
          const creditGate = (payload.reason_detail === 'credit_required' || /\b402\b|credit/i.test(String(payload.error) + ' ' + String(payload.reason_code || '')))
          // A validation refusal names its problem: show the finite sentence after the prefix.
          const problemText = payload.problem ? String(payload.error).split(': ').slice(1).join(': ') : ''
          const shown = artistRefusal((typeof payload.reason_text === 'string' && payload.reason_text) || (creditGate ? `${providerLabelFromCatalog(ctx.catalog, entry.providerId)} needs credit on the account` : problemText || tidyError(payload.error)))
          recordOutcome(entry, outcome, payload.error, {
            ...receiptFields(payload),
            reasonText: shown,
            tidiedMessage: shown,
            reasonCode: payload.reason_code, // w35-ui-3 #19
            refused: outcome === 'rejected_local'
          })
          ctx.note(shown, 'error')
          haptic('error')
          return
        }

        const id = payload.details && payload.details.id
        if (!id) {
          const message = 'The generation provider accepted the request but returned no job id.'
          recordOutcome(entry, 'failed_remote', message, {
            ...receiptFields(payload),
            tidiedMessage: tidyError(message)
          })
          ctx.note(message, 'error')
          return
        }
        ctx.applyPayload(id, payload, {
          mode: entry.mode,
          name: entry.name,
          prompt: entry.args.prompt,
          saveTo: entry.saveTo,
          entry
        })
        ctx.lastPolled.current.set(id, Date.now())
        // Generate × N (lane w4-video History): the batch's other takes were sent by this page, not by Hermes.
        if (payload.batch && Array.isArray(payload.batch.takes)) rememberOwnTakes(imageOwnerScope(ctx.activeProject), payload.batch.takes.map(take => take && take.id))
        // Lane p7-vid (VID-032): the takes of the batch the backend sends after this one wait in the strip.
        if (payload.batch && Array.isArray(payload.batch.takes)) {
          const waiting = payload.batch.takes.filter(take => take && take.status === 'waiting').length
          ctx.setJobs(current => current.map(job => (job.id === id ? { ...job, batchWaiting: waiting } : job)))
        }
        haptic('submit')
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Could not submit the generation request.'
        recordOutcome(entry, 'rejected_local', message)
        ctx.note(tidyError(message), 'error')
        haptic('error')
      } finally {
        ctx.setLastSubmitAt(Date.now())
        ctx.setSubmitting(false)
      }
    },
    [ctx.activeProject, ctx.applyPayload, ctx.approvedRoots, ctx.note, recordOutcome]
  )

  // One drain loop, driven by the same clock the cards use: when the cooldown
  // has elapsed the head of the queue goes out. `sending` guards re-entry,
  // because setSubmitting lands a render later than the next tick.
  useEffect(() => {
    if (!ctx.pending.length || ctx.sending.current || ctx.submitting) return
    // The migration hold never auto-drains: on the first upgraded mount any
    // existing pending/outgoing item is held until the artist explicitly
    // reviews and resumes or discards it.
    if (ctx.migrationHold || ctx.heldQueue.length) return
    // Generate goes straight to the backend, which keeps the one shared take line (a take sent while another runs
    // comes back waiting with its place). Only a take a busy provider refused (GMI, older backends) waits here.
    if (ctx.heldByRun && ctx.pending[0].providerBusyRetry) return
    if (generationHealthRetryPending(ctx.now, ctx.healthRetryUntilRef.current)) return
    // The catalog admission drives the interval: FLUX declares 63s, H3
    // declares none (renderer disabling is advisory, backend admission is
    // authoritative).
    if (Date.now() - ctx.lastSubmitAt < ctx.submitIntervalMs) return
    // Not destructured as `rest` — that name is the REST client in this module.
    const [{ providerBusyRetry: _retry, ...head }, ...queued] = ctx.pending
    ctx.sending.current = true
    // Held in its own slot for the whole round-trip: between leaving the queue
    // and the service returning an id there is no job yet, and an entry that
    // vanishes from the list for those seconds reads as "it broke".
    ctx.setOutgoing(head)
    ctx.setPending(queued)
    void send(head).finally(() => {
      ctx.sending.current = false
      ctx.setOutgoing(null)
    })
  }, [ctx.heldByRun, ctx.heldQueue.length, ctx.lastSubmitAt, ctx.migrationHold, ctx.now, ctx.pending, send, ctx.submitIntervalMs, ctx.submitting])
  return {
  buildEntry, recordOutcome, send
  };
}
