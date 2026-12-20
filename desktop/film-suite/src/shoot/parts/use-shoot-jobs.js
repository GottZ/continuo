// Stage F3a: useShootJobs; preserve call position and hook order.
import { HISTORICAL_PROVIDER_ID, HISTORICAL_TARGET_ID } from "../../catalog/legacy-state-migration.js";
import { generationIdentityState, providerLabelFromCatalog } from "../../catalog/targets/derive-provider-target.js";
import { canCancelJob, isActive, normaliseRememberedJob, outcomeFor, pollCadence } from "../../shared/api/jobs/normalize-status.js";
import { cancelRequestBody, pollRequestBody, receiptFields, tidyError } from "../../shared/api/receipts/poll-request-body.js";
import { usePluginEvent } from "../../shared/api/plugin-events.js";
import { rest } from "../../shared/api/runtime.js";
import { MAX_AUTO_POLL_MS } from "../../shared/util/constants.js";
import { approvedRootsForPath, mediaPathInRoot, mediaRootLargeReason } from "../../shared/util/media/by-frame.js";
import { basename, pickPaths } from "../../shared/util/paths/is-url.js";
import { useCallback, useEffect, useRef } from "../../shared/util/react.js";
import { haptic, host } from "@hermes/plugin-sdk";
import { requestContext } from "../../project/context/request-context.js";
import { lineTotalOf } from "../../shared/jobs/job-state.js";

export function useShootJobs(ctx) {
  const applyPayload = useCallback(
    (id, payload, init) => {
      const existing = ctx.jobsRef.current.find(job => job.id === id)
      if (generationIdentityState(existing) === 'malformed') {
        ctx.setJobs(current =>
          current.map(job => (job.id === id ? normaliseRememberedJob(job) : job))
        )
        return
      }
      if (payload.error) {
        const receipt = receiptFields(payload)
        // A poll error means the remote job had already been accepted. Keep
        // that distinction in the receipt instead of turning it into a local
        // validation failure.
        const outcome = existing && existing.outcome === 'ready' ? 'ready' : 'failed_remote'
        ctx.setJobs(current =>
          current.map(job =>
            job.id === id
              ? {
                  ...job,
                  status: 'Error',
                  message: payload.error,
                  tidiedMessage: receipt.reasonText || tidyError(payload.error),
                  reasonText: receipt.reasonText || job.reasonText || null,
                  rawMessage: payload.error,
                  rawVendorDetail: receipt.rawVendorDetail || payload.error,
                  submitHttpStatus: receipt.submitHttpStatus ?? job.submitHttpStatus ?? null,
                  providerRetryAfter: receipt.providerRetryAfter ?? job.providerRetryAfter ?? null,
                  // When the failure was seen (renderer clock): lets the view
                  // compare it with other jobs' recorded times, nothing more.
                  failedAt: job.failedAt || Date.now(),
                  outcome
                }
              : job
          )
        )
        host.notifyError(new Error(payload.error), 'Generation job failed')
        return
      }

      const details = payload.details || {}
      const entry = (init && init.entry) || (existing && existing.entry) || null
      const savedPath = details.saved_path || (existing && existing.savedPath) || ''
      const status = details.status || 'running' // p13-vid GEM-058: a normalised job state (shared/jobs/job-state.js)
      const receipt = receiptFields(payload)
      const requestedBasename = receipt.requestedBasename || (existing && existing.requestedBasename) || (init && init.name) || ''
      const shouldStamp = Boolean(details.saved_path && entry && !(existing && existing.recipeStampAttempted))
      const next = {
        ...(existing || {
          id,
          // The frozen recipe rides along so a failed job can be replayed
          // verbatim, months of form edits later.
          entry,
          mode: (init && init.mode) || '',
          name: requestedBasename || `Generation · ${id.slice(0, 8)}`,
          prompt: (init && init.prompt) || '',
          startedAt: Date.now()
        }),
        id,
        entry: entry || (existing && existing.entry) || null,
        // Frozen provider/target stamped at the top level so polling routes
        // through the identity the job was submitted against.
        providerId: (entry && entry.providerId) || HISTORICAL_PROVIDER_ID,
        targetId: (entry && entry.targetId) || HISTORICAL_TARGET_ID,
        providerLabel: (entry && entry.providerLabel) || '',
        targetLabel: (entry && entry.targetLabel) || '',
        rowContract: entry && entry.rowContract ? entry.rowContract : existing && existing.rowContract,
        expectedProjectId:
          entry && entry.rowContract === 4
            ? entry.expectedProjectId ?? null
            : existing && existing.expectedProjectId,
        originContextKey: (entry && entry.originContextKey) || (existing && existing.originContextKey) || 'no-project',
        saveTo: (init && init.saveTo) || (existing && existing.saveTo) || '',
        status,
        position: status === 'waiting' && Number.isInteger(details.position) && details.position > 0 ? details.position : null,
        // The engine line's length beside the place (the poll's details.line_total, the jobs list's count), or null.
        lineTotal: status === 'waiting' ? lineTotalOf(details.position, details.line_total) : null,
        // A take whose cancel is kept but not settled (the poll's cancel_pending) will be cancelled: the strip and the
        // stage say so and offer no Stop. Only a poll of a live take carries it; any other answer clears it.
        cancelPending: payload.cancel_pending === true && ['waiting', 'queued', 'running'].includes(status),
        startedAt: existing && existing.status === 'waiting' && status !== 'waiting' ? Date.now() : (existing && existing.startedAt) || Date.now(),
        message: payload.result || (existing && existing.message) || '',
        tidiedMessage: receipt.rawVendorDetail
          ? tidyError(String(receipt.rawVendorDetail))
          : (existing && existing.tidiedMessage) || '',
        rawStatus: status,
        rawMessage: payload.result || (existing && existing.rawMessage) || '',
        rawVendorDetail: receipt.rawVendorDetail || (existing && existing.rawVendorDetail) || '',
        submitHttpStatus: receipt.submitHttpStatus ?? (existing && existing.submitHttpStatus) ?? null,
        providerRetryAfter: receipt.providerRetryAfter ?? (existing && existing.providerRetryAfter) ?? null,
        requestedBasename,
        reasonText: receipt.reasonText || (existing && existing.reasonText) || null,
        // Lane w20-vid (VID-037): the backend's finite reason code of a failed take (generation/contract REASON_CODES).
        reasonCode: typeof payload.reason_code === 'string' && payload.reason_code ? payload.reason_code : (existing && existing.reasonCode) || null,
        providerJobId: receipt.providerJobId ?? (existing && existing.providerJobId) ?? null,
        queuedAt: receipt.queuedAt ?? (existing && existing.queuedAt) ?? null,
        runningAt: receipt.runningAt ?? (existing && existing.runningAt) ?? null,
        completedAt: receipt.completedAt ?? (existing && existing.completedAt) ?? null,
        outcome: outcomeFor(status, savedPath),
        savedPath,
        bytes: details.saved_bytes || (existing && existing.bytes) || null,
        // Measured after publication (local takes): a take that barely moves.
        frozen: typeof details.frozen === 'boolean' ? details.frozen : Boolean(existing && existing.frozen),
        motionActivity: typeof details.motion_activity === 'number' && Number.isFinite(details.motion_activity) ? details.motion_activity : (existing && existing.motionActivity) ?? null,
        // lane fs-obvb: the take's continuation data (paired sidecar) and, for a continuation, motion relative to its source.
        mctxState: typeof details.mctx_state === 'string' ? details.mctx_state : (existing && existing.mctxState) || null,
        mctx: details.mctx && typeof details.mctx === 'object' ? details.mctx : (existing && existing.mctx) || null,
        barelyMoves: typeof details.barely_moves === 'boolean' ? details.barely_moves : (existing && existing.barelyMoves) ?? null,
        recipeStampAttempted: Boolean((existing && existing.recipeStampAttempted) || shouldStamp)
      }
      ctx.setJobs(current => (existing ? current.map(job => (job.id === id ? next : job)) : [next, ...current]))

      if (shouldStamp) {
        void rest('/recipe/stamp', {
          method: 'POST',
          body: {
            path: details.saved_path,
            recipe: entry,
            ...requestContext(approvedRootsForPath(details.saved_path, entry, ctx.approvedRoots, ctx.jobsRef.current), ctx.activeProject),
            job_id: id,
            parent: entry.parent || null
          },
          timeoutMs: 190_000
        })
          .then(result => {
            if (result.error) {
              ctx.setJobs(current => current.map(job => (job.id === id ? { ...job, recipeStampError: result.error } : job)))
              ctx.note(`Recipe annotation failed; the clip itself succeeded. ${tidyError(result.error)}`, 'warn')
              return
            }
            ctx.setJobs(current =>
              current.map(job => (job.id === id ? { ...job, recipeStamped: true, recipeStampError: '' } : job))
            )
          })
          .catch(error => {
            const message = error instanceof Error ? error.message : 'Could not annotate the saved clip.'
            ctx.setJobs(current => current.map(job => (job.id === id ? { ...job, recipeStampError: message } : job)))
            ctx.note(`Recipe annotation failed; the clip itself succeeded. ${tidyError(message)}`, 'warn')
          })
      }

      // Only the outcome reaches the composer. A poll's own prose ("Still
      // generating (status=…). Call bfl_flux3_get_result again with id …") is
      // written for a tool caller and belongs nowhere in the UI — the job's
      // card already carries its status, and the footer carries a live clock.
      if (details.saved_path && !(existing && existing.savedPath)) {
        haptic('success')
        host.notify({ kind: 'success', title: 'Generated clip ready', message: basename(details.saved_path) })
        ctx.note(`Saved ${basename(details.saved_path)}.`)
      }
    },
    [ctx.approvedRoots, ctx.note]
  )

  // A jobs.changed that names a take while this page reads or cancels it is kept, once per take, and read when that read
  // or cancel settles, also when it failed: the event may carry an end the running read started too early to see, and
  // past the auto-poll cap no later read comes by itself.
  const refreshAfter = useRef(new Set())
  const refreshJob = job => {
    if (ctx.inFlight.current.has(job.id) || ctx.cancellingRef.current.has(job.id)) refreshAfter.current.add(job.id)
    else ctx.pollRef.current?.(job)
  }
  const drainRefresh = id => {
    if (!refreshAfter.current.delete(id)) return
    const job = ctx.jobsRef.current.find(item => item.id === id)
    if (job) refreshJob(job)
  }

  const pollJob = useCallback(
    async (jobOrId, target, providerId, targetId) => {
      const job =
        jobOrId && typeof jobOrId === 'object'
          ? jobOrId
          : { id: jobOrId, saveTo: target, providerId, targetId }
      const id = job.id
      if (ctx.inFlight.current.has(id) || ctx.cancellingRef.current.has(id)) return
      ctx.inFlight.current.add(id)
      ctx.setPollingIds([...ctx.inFlight.current])
      ctx.lastPolled.current.set(id, Date.now())
      try {
        // Contract 4 polls use the immutable job field, never active context.
        // Contract 3 keeps its confirmed legacy body; the restored no-row FLUX
        // compatibility path sends exactly {id} and no historical saveTo.
        const body = pollRequestBody(job)
        // Studio poll does not change submit-time destination, basename, or roots.
        applyPayload(id, await rest('/poll', { method: 'POST', body, timeoutMs: 190_000 }))
      } catch (error) {
        ctx.note(error instanceof Error ? error.message : 'Could not reach the generation provider.', 'error')
      } finally {
        ctx.inFlight.current.delete(id)
        ctx.setPollingIds([...ctx.inFlight.current])
        drainRefresh(id)
      }
    },
    [applyPayload, ctx.note]
  )

  const cancelJob = useCallback(
    async job => {
      if (!canCancelJob(job) || ctx.inFlight.current.has(job.id) || ctx.cancellingRef.current.has(job.id)) return
      ctx.cancellingRef.current.add(job.id)
      ctx.setCancellingIds([...ctx.cancellingRef.current])
      try {
        // Cancellation is owned-id-scoped. Legacy (pre-V20) form was: await rest('/cancel', { method: 'POST', body: { id: job.id }, timeoutMs: 30_000 }).
        // V4 rows also require expected_project_id, so cancelRequestBody(job) attaches it (null for no-project) and returns null for an unsupported no-row job.
        const body = cancelRequestBody(job)
        if (!body) {
          ctx.note('This historical no-row generation cannot be cancelled.', 'warn')
          return
        }
        const payload = await rest('/cancel', { method: 'POST', body, timeoutMs: 30_000 })
        if (payload.error) {
          const unsupported = /cancel_unsupported/.test(String(payload.error) + ' ' + String(payload.reason_code || ''))
          ctx.note(unsupported ? `${providerLabelFromCatalog(ctx.catalogRef.current, job.providerId) || 'This model'} cannot stop a take once it started` : tidyError(payload.error), unsupported ? 'warn' : 'error')
          return
        }
        applyPayload(job.id, payload)
        // A take already being sent keeps the cancel and is cancelled once it can be: the note says what is true now.
        ctx.note(`${job.requestedBasename || job.name || 'Generation'} ${payload.cancel_pending === true ? 'will be cancelled' : 'cancelled'}.`)
      } catch (error) {
        ctx.note(error instanceof Error ? error.message : 'Could not cancel the generation job.', 'error')
      } finally {
        ctx.cancellingRef.current.delete(job.id)
        ctx.setCancellingIds([...ctx.cancellingRef.current])
        drainRefresh(job.id)
      }
    },
    [applyPayload, ctx.note]
  )

  useEffect(() => {
    ctx.pollRef.current = pollJob
  }, [pollJob])

  // Weg A1: a pushed jobs.changed naming an active Shoot job reads it now (after a read or cancel of it that runs);
  // the per-job cadence below stays as the safety net.
  usePluginEvent('jobs.changed', payload => {
    const ids = Array.isArray(payload.job_ids) ? payload.job_ids : []
    if (!ids.length) return
    for (const job of ctx.jobsRef.current) {
      if (isActive(job) && ids.includes(job.id)) refreshJob(job)
    }
  })

  // One ticker, per-job cadence: fast while a job is young, slower as it ages,
  // paused while the window is hidden, and capped so nothing ticks forever.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.hidden) return
      const stamp = Date.now()
      for (const job of ctx.jobsRef.current) {
        if (!isActive(job)) continue
        if (ctx.cancellingRef.current.has(job.id)) continue
        const age = stamp - (job.startedAt || stamp)
        // A take waiting in the shared line has not started: the cap counts from when it leaves the line (startedAt is
        // stamped then); while it waits it keeps the slow cadence and a pushed jobs.changed reads it at once.
        // Past the cap the backend follows the take to its end and jobs.changed reads it here; a take this page has not
        // read yet (a reload, a window opened again) is read once, so one that ended meanwhile shows how it ended.
        if (age > MAX_AUTO_POLL_MS && job.status !== 'waiting' && ctx.lastPolled.current.has(job.id)) continue
        const last = ctx.lastPolled.current.get(job.id) || 0
        if (stamp - last >= pollCadence(age)) {
          // Poll through the frozen provider/target the job was submitted
          // against — never the currently selected target.
          ctx.pollRef.current?.(job)
        }
      }
    }, 2_500)
    return () => clearInterval(timer)
  }, [])

  const browseFolder = async () => {
    const [picked] = await pickPaths({ directories: true, defaultPath: ctx.outputFolder, title: 'Choose an output folder' })
    if (!picked) return
    // Lane w11-video item 2 (M-1, owner decision): in a project the chosen folder is approved through the project's
    // roots update (PUT /projects/metadata, the same path as Media's "Add folder"), unless a root already covers it.
    if (ctx.activeProject && !ctx.approvedRoots.some(root => mediaPathInRoot(picked, root))) {
      const why = mediaRootLargeReason(picked, [])
      if (/whole drive|home folder/.test(why)) { ctx.note(`Takes folder too broad (${why})`, 'warn'); return }
      const ok = await ctx.commitApprovedRoots([...ctx.approvedRoots, picked], { audit: () => ctx.recordMediaAudit('added', picked) })
      if (!ok) return
    }
    ctx.setOutputFolder(picked)
  }
  return {
  applyPayload, pollJob, cancelJob, browseFolder
  };
}
