// Stage F3a: useShootMediaSlots; preserve call position and hook order.
import { CATALOG_MEDIA_KINDS, catalogControlLabel, catalogMediaControls, catalogMediaMax, catalogWrongKind } from "../../catalog/targets/derive-provider-target.js";
import { musicTimingWriteFence } from "../../music/timing/music-timing-preview-debounce-ms.js";
import { projectRefForContext } from "../../project/context/project-state-keys.js";
import { tidyError } from "../../shared/api/receipts/poll-request-body.js";
import { rest } from "../../shared/api/runtime.js";
import { isPreparedPath } from "../../shared/api/legacy-plugin-migration.js";
import { storageSet } from "../../shared/api/storage.js";
import { CONTINUATION_MAX_SECONDS, MAX_CONTINUATION_BYTES, MEDIA_AUDIT_LIMIT } from "../../shared/util/constants.js";
import { MEDIA_MUSIC_ROOTS_KEY, mediaPathInRoot, mediaRootLargeReason } from "../../shared/util/media/by-frame.js";
import { basename, isUrl, parentPath, pickPaths } from "../../shared/util/paths/is-url.js";
import { useCallback, useMemo } from "../../shared/util/react.js";
import { haptic } from "@hermes/plugin-sdk";
import { requestContext } from "../../project/context/request-context.js";

export function useShootMediaSlots(ctx) {
  const recordMediaAudit = useCallback((action, root) => {
    const entry = { at: new Date().toISOString(), action, root }
    ctx.setMediaAudit(current => [entry, ...current].slice(0, MEDIA_AUDIT_LIMIT))
  }, [])

  // Apply an approved-roots change durably. In a project, project.json's
  // approved_roots is authoritative: push the change through PUT
  // /projects/metadata under project-CAS first, and only mirror it into the
  // renderer + Shoot state after the manifest confirms it (Spec: the manifest
  // is the authority; the Shoot mirror must never diverge). With No Project the
  // console.approvedRoots semantics are unchanged and applied directly.
  //
  // Metadata CAS is its OWN domain, distinct from the Shoot-state save/Reload/
  // Retry flow: an add/remove is a single confirmed operation, so a metadata
  // revision conflict is self-healed here (re-read the authoritative manifest
  // revision via /projects/open and retry once) instead of being routed into
  // the Shoot-state projectSaveIssue conflict UI. A genuine failure surfaces a
  // clear inline message and never poisons the Shoot save issue or its revision.
  const commitApprovedRoots = useCallback(
    async (nextRoots, { audit } = {}) => {
      if (ctx.activeProject) {
        const projectRef = projectRefForContext(ctx.activeProject)
        if (!projectRef || !rest) return false
        // Metadata CAS is its own domain and self-heals its own revision
        // conflicts, so it is NOT gated on the Shoot-state conflict: an
        // unrelated Shoot save conflict must not block approving media folders.
        const putRoots = async () =>
          rest('/projects/metadata', {
            method: 'PUT',
            body: {
              project_ref: projectRef,
              expected_revision: ctx.projectMetadataRevisionRef.current,
              name: ctx.activeProject.name,
              approved_roots: nextRoots
            },
            timeoutMs: 30_000
          })
        try {
          let payload = await putRoots()
          // Self-heal a stale metadata revision: re-read the authoritative
          // manifest revision once and retry, so a background metadata bump
          // never strands the artist in an unrecoverable folder change.
          if (payload?.error?.code === 'project_conflict') {
            const fresh = projectRef.directory
              ? await rest('/projects/open', {
                  method: 'POST',
                  body: { directory: projectRef.directory, bind_subtitles: true },
                  timeoutMs: 30_000
                })
              : await rest('/projects/open-recent', {
                  method: 'POST',
                  body: { project_id: projectRef.project_id, bind_subtitles: true },
                  timeoutMs: 30_000
                })
            const freshRevision = Number(fresh?.project?.revision)
            if (!fresh?.error && Number.isInteger(freshRevision) && freshRevision >= 1) {
              ctx.projectMetadataRevisionRef.current = freshRevision
              payload = await putRoots()
            }
          }
          if (payload?.error) {
            ctx.note('Media folders could not be updated (the project changed)', 'warn')
            return false
          }
          const revision = Number(payload?.revision)
          if (!Number.isInteger(revision) || revision < 1) {
            ctx.note('Media folders could not be updated', 'warn')
            return false
          }
          ctx.projectMetadataRevisionRef.current = revision
          ctx.setApprovedRoots(nextRoots)
          if (audit) audit()
          return true
        } catch (error) {
          ctx.note('Media folders could not be updated', 'warn')
          return false
        }
      }
      // No project: the Loose-work folders live server-side (lane p5-prj); the backend is the authority.
      // An older backend without the route (404) keeps the direct semantics.
      if (rest) {
        try {
          const payload = await rest('/projects/loose/folders', { method: 'PUT', body: { expected_revision: null, approved_roots: nextRoots }, timeoutMs: 30_000 })
          if (payload?.error || payload?.reason_code) {
            ctx.note('Media folders could not be updated', 'warn')
            return false
          }
        } catch (error) {
          if (Number(error?.statusCode) !== 404) {
            ctx.note('Media folders could not be updated', 'warn')
            return false
          }
        }
      }
      ctx.setApprovedRoots(nextRoots)
      if (audit) audit()
      return true
    },
    [ctx.activeProject, ctx.note]
  )

  const addMediaRoots = useCallback(async (chosen = null) => {
    // chosen: folders the artist already confirmed in Media (large-folder
    // question answered); otherwise ask the native picker.
    const confirmed = Array.isArray(chosen)
    const picked = confirmed ? chosen : await pickPaths({ directories: true, title: 'Add approved media folder' })
    const clean = [...new Set(picked.filter(root => typeof root === 'string' && root.trim()))]
    const added = clean.filter(root => !ctx.approvedRoots.includes(root))
    if (!added.length) return 0
    if (!confirmed) {
      const large = added.map(root => ({ root, why: mediaRootLargeReason(root, ctx.approvedRoots) })).filter(entry => entry.why)
      if (large.length) return { ask: added, large }
    }
    const nextRoots = [...new Set([...ctx.approvedRoots, ...added])]
    const ok = await commitApprovedRoots(nextRoots, {
      audit: () => added.forEach(root => recordMediaAudit('added', root))
    })
    if (ok) ctx.note(`${added.length} media folder${added.length === 1 ? '' : 's'} added by the Artist.`)
    // How many folders were added (the page's Media screen opens them).
    return ok ? added.length : 0
  }, [ctx.approvedRoots, ctx.note, recordMediaAudit, commitApprovedRoots])

  // Media slots of a catalog target (Opening frame, References, Sound …).
  // A local file's folder becomes an approved folder when it is placed, like
  // Music does for a song, so the backend may read it; the artist sees it in
  // Media › Your folders. Pictures staged from Image already sit in the
  // backend's prepared folder, which needs no approval.
  const catalogFolderApproved = useCallback(path =>
    !path || isUrl(path) || isPreparedPath(path) || ctx.approvedRoots.some(root => mediaPathInRoot(path, root)),
  [ctx.approvedRoots])
  const placeCatalogMedia = useCallback(async (id, paths, { label = '' } = {}) => {
    const control = catalogMediaControls(ctx.selectedTarget).find(item => item.id === id)
    if (!control || ctx.targetUsesSamplingState) return false
    const clean = (Array.isArray(paths) ? paths : [paths]).map(item => String(item || '').trim()).filter(Boolean)
    if (!clean.length) return false
    const refused = clean.map(item => catalogWrongKind(item, control.kind)).find(Boolean)
    if (refused) { ctx.note(refused, 'warn'); haptic('error'); return false }
    const roots = [...new Set(clean.filter(item => !catalogFolderApproved(item)).map(item => parentPath(item)).filter(Boolean))].filter(root => !ctx.approvedRoots.includes(root))
    // Never approve a whole drive or the home folder for one file (a huge
    // approved folder once froze the app when its files were listed).
    const tooWide = roots.find(root => /whole drive|home folder/.test(mediaRootLargeReason(root, [])))
    if (tooWide) { ctx.note(`${basename(clean[0])} is not inside a folder of its own (${mediaRootLargeReason(tooWide, [])})`, 'warn'); haptic('error'); return false }
    if (roots.length) {
      const ok = await commitApprovedRoots([...ctx.approvedRoots, ...roots], { audit: () => roots.forEach(root => recordMediaAudit('added', root)) })
      if (!ok) return false
    }
    const max = catalogMediaMax(control)
    const current = Array.isArray(ctx.catalogMedia[id]) ? ctx.catalogMedia[id] : []
    const merged = max === 1 ? clean.slice(-1) : [...current, ...clean.filter(item => !current.includes(item))]
    const dropped = Math.max(0, merged.length - max)
    ctx.updateCatalogDraft(ctx.catalogKey, before => ({ media: { ...(before.media || {}), [id]: merged.slice(0, max) } }))
    const slot = catalogControlLabel(ctx.selectedTarget, control)
    const folderLine = roots.length ? ` Added the folder ${basename(roots[0]) || roots[0]}${roots.length > 1 ? ` and ${roots.length - 1} more` : ''} to your folders so Video can send it.` : ''
    ctx.note(dropped ? `${slot} hold at most ${max}; ${dropped} not added.${folderLine}` : `${label || basename(clean[0])} → ${slot}.${folderLine}`, dropped ? 'warn' : 'info')
    haptic('selection')
    return true
  }, [ctx.approvedRoots, catalogFolderApproved, ctx.catalogKey, ctx.catalogMedia, commitApprovedRoots, ctx.note, recordMediaAudit, ctx.selectedTarget, ctx.targetUsesSamplingState, ctx.updateCatalogDraft])
  // Give a picture (or clip) another role: References -> Opening frame and so
  // on. A one-picture slot that is taken hands its picture back to where the
  // moved one came from, so nothing the artist placed disappears.
  const moveCatalogMedia = useCallback((fromId, index, toId) => {
    const controls = catalogMediaControls(ctx.selectedTarget)
    const from = controls.find(item => item.id === fromId), to = controls.find(item => item.id === toId)
    if (!from || !to || fromId === toId || from.kind !== to.kind) return
    ctx.updateCatalogDraft(ctx.catalogKey, before => {
      const media = { ...(before.media || {}) }
      const source = [...(media[fromId] || [])]
      const [item] = source.splice(index, 1)
      if (!item) return {}
      let target = [...(media[toId] || [])].filter(other => other !== item)
      if (catalogMediaMax(to) === 1) {
        const previous = target[0]
        target = [item]
        if (previous) source.splice(Math.min(index, source.length), 0, previous)
      } else {
        if (target.length >= catalogMediaMax(to)) { ctx.note(`${catalogControlLabel(ctx.selectedTarget, to)} hold at most ${catalogMediaMax(to)}.`, 'warn'); return {} }
        target.push(item)
      }
      media[fromId] = source.slice(0, catalogMediaMax(from))
      media[toId] = target
      return { media }
    })
    haptic('selection')
  }, [ctx.catalogKey, ctx.note, ctx.selectedTarget, ctx.updateCatalogDraft])
  const pickCatalogMedia = useCallback(async id => {
    const control = catalogMediaControls(ctx.selectedTarget).find(item => item.id === id)
    if (!control) return
    const multiple = catalogMediaMax(control) > 1
    const current = Array.isArray(ctx.catalogMedia[id]) ? ctx.catalogMedia[id].length : 0
    const picked = await pickPaths({
      filters: [{ name: control.kind === 'image' ? 'Pictures' : control.kind === 'video' ? 'Clips' : 'Sound', extensions: CATALOG_MEDIA_KINDS[control.kind] }],
      multiple,
      max: Math.max(1, catalogMediaMax(control) - current),
      title: `Choose ${multiple ? 'files' : 'a file'} for ${catalogControlLabel(ctx.selectedTarget, control)}`
    })
    if (picked && picked.length) await placeCatalogMedia(id, picked)
  }, [placeCatalogMedia, ctx.catalogMedia, ctx.selectedTarget])

  const removeMediaRoot = useCallback(
    async root => {
      if (!ctx.approvedRoots.includes(root)) return
      const nextRoots = ctx.approvedRoots.filter(item => item !== root)
      const ok = await commitApprovedRoots(nextRoots, {
        audit: () => recordMediaAudit('removed', root)
      })
      if (ok) {
        ctx.note(`Removed ${basename(root)} from approved media folders.`)
        ctx.setMediaMusicRoots(current => {
          if (!(root in current)) return current
          const next = { ...current }
          delete next[root]
          storageSet(MEDIA_MUSIC_ROOTS_KEY, next)
          return next
        })
        // Files already in memory of that folder go; nothing is read again.
        const gone = path => mediaPathInRoot(path, root)
        ctx.setMediaAssets(current => current.filter(asset => !gone(asset.path)))
        ctx.setMediaListedRoots(current => (current ? current.filter(item => item !== root) : current))
      }
    },
    [ctx.approvedRoots, ctx.note, recordMediaAudit, commitApprovedRoots]
  )

  const visibleMediaAssets = useMemo(() => {
    const continuationOnly = ctx.mediaContinuationFilter === 'usable'
    return ctx.mediaAssets
      .filter(asset => ctx.mediaType === 'all' || asset.kind === ctx.mediaType)
      .filter(
        asset =>
          !continuationOnly ||
          (asset.kind === 'video' &&
            Number(asset.duration) <= CONTINUATION_MAX_SECONDS &&
            Number(asset.bytes) <= MAX_CONTINUATION_BYTES)
      )
      .sort((a, b) => Number(b.modified || 0) - Number(a.modified || 0))
  }, [ctx.mediaAssets, ctx.mediaContinuationFilter, ctx.mediaType])

  const mediaFolderAddedAt = useMemo(() => {
    const addedAt = new Map()
    for (const entry of ctx.mediaAudit) {
      if (entry.action === 'added' && entry.root && !addedAt.has(entry.root)) addedAt.set(entry.root, entry.at)
    }
    return addedAt
  }, [ctx.mediaAudit])

  const removedMediaFolders = useMemo(
    () => ctx.mediaAudit.filter(entry => entry.action === 'removed').slice(0, 8),
    [ctx.mediaAudit]
  )

  const refreshMedia = useCallback(async () => {
    if (!ctx.approvedRoots.length) {
      ctx.setMediaAssets([])
      ctx.setMediaError('')
      ctx.setMediaListedRoots(null)
      return
    }
    const seq = ++ctx.mediaListSeqRef.current
    const roots = [...ctx.approvedRoots]
    ctx.setMediaLoading(true)
    ctx.setMediaLoadingSince(Date.now())
    ctx.setMediaError('')
    try {
      const payload = await rest('/media/list', {
        method: 'POST',
        body: requestContext(roots, ctx.activeProject),
        timeoutMs: 190_000
      })
      if (seq !== ctx.mediaListSeqRef.current) return
      if (payload.error) {
        ctx.setMediaError(tidyError(payload.error))
        ctx.setMediaAssets([])
        ctx.setMediaSummary(null)
      } else {
        ctx.setMediaAssets(Array.isArray(payload.assets) ? payload.assets : [])
        ctx.setMediaError(Array.isArray(payload.errors) && payload.errors.length ? payload.errors[0] : '')
        ctx.setMediaSummary(payload.summary && typeof payload.summary === 'object' && !Array.isArray(payload.summary) ? payload.summary : null)
      }
      ctx.setMediaListedRoots(roots)
    } catch (error) {
      if (seq !== ctx.mediaListSeqRef.current) return
      ctx.setMediaError(error instanceof Error ? error.message : 'Could not list approved media folders.')
      ctx.setMediaAssets([])
      ctx.setMediaSummary(null)
      ctx.setMediaListedRoots(null)
    } finally {
      if (seq === ctx.mediaListSeqRef.current) ctx.setMediaLoading(false)
    }
  }, [ctx.approvedRoots])

  // Cancel a running "Show files": the late reply is ignored when it arrives.
  const cancelMediaList = useCallback(() => {
    ctx.mediaListSeqRef.current += 1
    ctx.setMediaLoading(false)
  }, [])

  // Commits an already-guard-approved track candidate: approved-root CAS first,
  // then the track selection. Both the native picker and a discard-and-switch
  // continuation funnel through here so approval always precedes selection.
  const commitMusicTrackSelection = useCallback(async picked => {
    if (!picked) return false
    const root = parentPath(picked)
    // Approving the track's parent folder is an approved-root mutation, so in a
    // project it must go through the metadata-CAS path (never a direct mirror);
    // No-Project keeps the direct semantics inside commitApprovedRoots. Do the
    // approval FIRST and only commit the track selection if it succeeds, so a
    // metadata conflict or backend failure never leaves an unapproved track
    // selected while the UI reports success.
    // The approval is never silent: the folder shows in Media's folder bar
    // with a Music tag and the song's name, and the Music screen says so.
    let addedForMusic = ''
    // Lane w30-fix3 item 1 (VID-168, Audio): a song inside an approved folder (Sample film 2/sound/song-a.mp3 under
    // Sample film 2) is already reachable; only a song outside every approved folder adds its folder.
    if (root && !ctx.approvedRoots.some(approved => mediaPathInRoot(picked, approved))) {
      const approved = await commitApprovedRoots([...ctx.approvedRoots, root], {
        audit: () => recordMediaAudit('added', root)
      })
      if (!approved) return false
      addedForMusic = root
      ctx.setMediaMusicRoots(current => {
        const next = { ...current, [root]: basename(picked) }
        storageSet(MEDIA_MUSIC_ROOTS_KEY, next)
        return next
      })
    }
    ctx.setMusicFolderNote(addedForMusic ? { root: addedForMusic, song: basename(picked) } : null)
    ctx.setMusicTrack(picked)
    ctx.musicMapRequestRef.current += 1
    ctx.setMusicAnalysis(null)
    ctx.setMusicPeaks(null)
    ctx.setMusicMapIdentity(null)
    ctx.setMusicMap(null)
    ctx.setMusicMapPreview(null)
    ctx.setMusicPreviewPending(false)
    ctx.setMusicEvidence(null)
    ctx.setMusicMapDiagnostic('')
    ctx.musicPreviewFingerprintRef.current = null
    ctx.musicTimingDraftRef.current = null
    ctx.setMusicTimingDraft(null)
    ctx.setMusicSelection(null)
    ctx.setTab('music')
    ctx.note(addedForMusic
      ? 'Folder added'
      : `Selected ${basename(picked)} for the Music tab.`)
    return true
  }, [ctx.note, ctx.approvedRoots, commitApprovedRoots, recordMediaAudit])

  const chooseMusicTrack = useCallback(async () => {
    const [picked] = await pickPaths({
      filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'flac', 'aac', 'ogg'] }],
      title: 'Choose music track'
    })
    if (!picked) return
    if (musicTimingWriteFence({ saveInFlight: ctx.musicSaveInFlightRef.current !== null }).transitionsBlocked) return
    // Dirty guard: the native candidate exists, but the track selection commits
    // only after the pending dirty decision resolves.
    if (ctx.requestMusicDirtyDecision('track', picked)) return
    if (!(await commitMusicTrackSelection(picked))) return
    // Chooser-owned map reset for the approved selection: a fresh request
    // generation plus cleared identity and diagnostic, firing no loads or
    // effects. The shared commit funnel above re-applies the same idempotent
    // reset for discard/save continuations that never pass through the picker.
    ctx.musicMapRequestRef.current += 1
    ctx.setMusicMapIdentity(null)
    ctx.setMusicMapDiagnostic('')
  }, [commitMusicTrackSelection, ctx.requestMusicDirtyDecision])
  return {
  recordMediaAudit, commitApprovedRoots, addMediaRoots, placeCatalogMedia,
  moveCatalogMedia, pickCatalogMedia, removeMediaRoot, visibleMediaAssets,
  mediaFolderAddedAt, removedMediaFolders, refreshMedia, cancelMediaList,
  commitMusicTrackSelection, chooseMusicTrack
  };
}
