// Stage F3a: useShootDirtyDecision; preserve call position and hook order.
import { createMusicBridgeWindowId } from "../../music/pro/music-bridge-snapshot.js";
import { musicTimingDirtyTransitionAfterSave, musicTimingDirtyTransitionIntent, musicTimingDirtyTransitionResolve } from "../../music/timing/music-timing-preview-debounce-ms.js";
import { commitShootContextChange } from "../../project/session/project-session.js";
import { registerShootDirtyGuard, shootDirtyTransitionGuard, unregisterShootDirtyGuard } from "../../project/dirty-guard.js";
import { nextContextEpoch } from "../../project/epoch.js";
import { migrateQueue } from "../../shared/api/jobs/normalize-status.js";
import { readContextStored } from "../../shared/api/storage.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "../../shared/util/react.js";
import { Button } from "@hermes/plugin-sdk";
import { jsx, jsxs } from "react/jsx-runtime";

export function useShootDirtyDecision(ctx) {
  const saved = useMemo(() => readContextStored(ctx.activeProject), [ctx.activeProject])
  const migrated = useMemo(() => migrateQueue(saved), [saved])
  const contextEpochRef = useRef(ctx.contextEpoch || nextContextEpoch())
  const [musicBridgeWindowId] = useState(() => createMusicBridgeWindowId())
  // Pending dirty-transition decision. The parent consults this before any
  // change while the timing draft is dirty is blocked before identity or
  // approved-root mutation and owns exactly one pending record; a later
  // request replaces it. Resolution (Stay/Discard/Save-then-switch) lands in
  // later Task-13 cycles; until then a pending decision defers the switch.
  const musicDirtyTransitionRef = useRef(null)
  // resolveMusicDirtyDecision below is memoised with [] (it must keep one
  // identity for the guard registration), so it would otherwise call the
  // first render's requestTimingSave, whose eligibility is frozen at "empty
  // draft". The ref always holds the latest save request.
  const latestTimingSaveRef = useRef(null)
  const musicDirtyTransitionTokenRef = useRef(0)
  const [musicDirtyDecision, setMusicDirtyDecision] = useState(null)
  const requestMusicDirtyDecision = useCallback((kind, target) => {
    const draft = ctx.musicTimingDraftRef.current
    musicDirtyTransitionTokenRef.current += 1
    const pending = musicTimingDirtyTransitionIntent({
      dirty: Boolean(draft && draft.dirty === true),
      kind,
      target,
      token: musicDirtyTransitionTokenRef.current
    })
    if (!pending) return null
    musicDirtyTransitionRef.current = pending
    setMusicDirtyDecision({ ...pending })
    return pending
  }, [])
  // Stay here mutates no roots, session, or identity: the pending decision is
  // cleared and editing continues. Discard continues the current-token target
  // only; anything else stays. Save-then-switch freezes the exact pending
  // target first, completes Save, then applies the frozen target only when the
  // live token is still current and this workspace still owns the guard.
  const resolveMusicDirtyDecision = useCallback(choice => {
    const pending = musicDirtyTransitionRef.current
    if (!pending) return
    if (choice === 'save-then-switch') {
      const frozen = { ...pending }
      musicDirtyTransitionRef.current = null
      setMusicDirtyDecision(null)
      const requestTimingSave = () => (latestTimingSaveRef.current ? latestTimingSaveRef.current() : Promise.resolve(null))
      void requestTimingSave().then(
        saved => {
          const saveOk = saved != null && saved.dirty === false
          const liveToken = musicDirtyTransitionTokenRef.current
          const decision = musicTimingDirtyTransitionAfterSave(frozen, liveToken, saveOk)
          if (decision.effect !== 'switch') return
          if (shootDirtyTransitionGuard !== requestMusicDirtyDecision) return
          if (decision.kind === 'track') {
            void ctx.commitMusicTrackSelection(decision.target)
          } else if (decision.kind === 'no-project' || decision.kind === 'open-project') {
            if (commitShootContextChange) commitShootContextChange(decision.kind)
          }
        },
        () => {}
      )
      return
    }
    const resolution = musicTimingDirtyTransitionResolve(pending, musicDirtyTransitionTokenRef.current, choice)
    if (resolution.effect === 'stay') {
      musicDirtyTransitionRef.current = null
      setMusicDirtyDecision(null)
      return
    }
    if (resolution.effect === 'switch') {
      musicDirtyTransitionRef.current = null
      setMusicDirtyDecision(null)
      if (resolution.kind === 'track') {
        void ctx.commitMusicTrackSelection(resolution.target)
      } else if (resolution.kind === 'no-project' || resolution.kind === 'open-project') {
        if (commitShootContextChange) commitShootContextChange(resolution.kind)
      }
      return
    }
  }, [])
  const musicDirtyDecisionDialog = !musicDirtyDecision
    ? null
    : jsxs('div', {
        role: 'alertdialog',
        'aria-label': 'Unsaved timing changes',
        className: 'flex flex-col gap-1 border border-(--fw-line) bg-(--fw-track) p-2 text-[0.6875rem]',
        children: [
          jsx('div', { children: 'Unsaved timing changes' }),
          jsxs('div', {
            className: 'flex gap-1',
            children: [
              jsx(Button, { type: 'button', variant: 'ghost', onClick: () => resolveMusicDirtyDecision('stay'), children: 'Stay here' }),
              jsx(Button, { type: 'button', variant: 'ghost', onClick: () => resolveMusicDirtyDecision('save-then-switch'), children: 'Save and switch' }),
              jsx(Button, { type: 'button', variant: 'ghost', onClick: () => resolveMusicDirtyDecision('discard'), children: 'Discard and switch' })
            ]
          })
        ]
      })
  // Mount-bound dirty-transition guard: the parent consults this before any
  // Track or Shoot context change while the timing draft is dirty. The cleanup
  // removes exactly this registration so no stale guard survives unmount.
  // With it, whether the draft holds unsaved changes, read without a question (a project that is gone; Start says so).
  const musicDraftUnsaved = useCallback(() => Boolean(ctx.musicTimingDraftRef.current && ctx.musicTimingDraftRef.current.dirty === true), [])
  useEffect(() => {
    registerShootDirtyGuard(requestMusicDirtyDecision, musicDraftUnsaved)
    return () => unregisterShootDirtyGuard(requestMusicDirtyDecision)
  }, [requestMusicDirtyDecision, musicDraftUnsaved])
  return {
  saved, migrated, contextEpochRef, musicBridgeWindowId,
  musicDirtyTransitionRef, latestTimingSaveRef, musicDirtyTransitionTokenRef, musicDirtyDecision,
  setMusicDirtyDecision, requestMusicDirtyDecision, resolveMusicDirtyDecision, musicDirtyDecisionDialog
  };
}
