// Sound tracks A1-A3 in the Timeline (lane fs-a3): the track headers (name + role, M / S / lock, the
// track gain: drag or scroll on the value, double-click resets to 0 dB, remove an empty track), the
// "+ Sound track" control, "Add sound…" with the role choice, and the waveform peaks of every sound
// source in the cut (/projects/timeline/peaks, cached per ref). Every action is one agent verb.
import { useEffect, useRef, useState } from "../../shared/util/react.js";
import { rest } from "../../shared/api/runtime.js";
import { musicProjectRef } from "../../project/context/project-state-keys.js";
import { pickPaths } from "../../shared/util/paths/is-url.js";
import { jsx, jsxs } from "react/jsx-runtime";
import { FwIcon } from "../../shared/ui/icons.js";
import { SOUND_ROLES } from "./timeline-model.js";
import { addTrackOps, clampGain, gainText, removeTrackOps, trackOps } from "./timeline-sound.js";
import { DuckControl } from "./timeline-duck-ui.js";
import { SEL } from "./sel-look.js";
import { MUTE_SOLO_CSS, MuteSoloPair } from "../../shared/ui/components/mute-solo.js";

const PEAKS_PER_SECOND = 100
const AUDIO_EXTENSIONS = ['wav', 'mp3', 'flac', 'opus', 'ogg', 'oga', 'm4a', 'aac']
const ROLE_LIST = Object.keys(SOUND_ROLES)

/** ref -> { peaks, bucketsPerSecond, samples, sampleRate, channels } of every sound source (and linked take). */
const peaksCache = new Map()
function useSoundPeaks(project, model) {
  const [version, setVersion] = useState(0)
  const projectRef = musicProjectRef(project)
  const pid = projectRef ? projectRef.project_id : ''
  // Sound clips of A1-A3, and (lane w3-cut) every picture clip with its own sound: its waveform is drawn under the clip.
  const refs = model ? [...new Set(model.tracks.flatMap(t => t.items.filter(i => i.type === 'clip' && !i.offline && i.ref && (t.role === 'sound' || (i.hasAudio && !i.still))).map(i => i.ref)))] : []
  const key = refs.join('|')
  useEffect(() => {
    if (!rest || !projectRef) return undefined
    let live = true
    const todo = refs.filter(ref => !peaksCache.has(pid + '|' + ref))
    void (async () => {
      for (const ref of todo) {
        peaksCache.set(pid + '|' + ref, null)
        const out = await rest('/projects/timeline/peaks', { method: 'POST', body: { project_ref: projectRef, ref, buckets_per_second: PEAKS_PER_SECOND }, timeoutMs: 120_000 }).catch(() => null)
        if (out && Array.isArray(out.peaks)) peaksCache.set(pid + '|' + ref, { peaks: out.peaks, bucketsPerSecond: out.buckets_per_second, samples: out.samples, sampleRate: out.sample_rate, channels: out.channels })
        else peaksCache.delete(pid + '|' + ref)
        if (live) setVersion(v => v + 1)
      }
    })()
    return () => { live = false }
  }, [pid, key])
  const map = new Map()
  for (const ref of refs) { const hit = peaksCache.get(pid + '|' + ref); if (hit) map.set(ref, hit) }
  return { map, version }
}

/** The header of one sound track: "A1 Dialogue" (click: role), M, S, lock, the gain value, remove when empty. */
function SoundHead({ track, edit }) {
  const [roleOpen, setRoleOpen] = useState(false)
  const [gain, setGain] = useState(null) // the value while dragging / scrolling (committed on release / after a pause)
  const drag = useRef(null)
  const wheel = useRef(null)
  const run = (plan, done) => { if (edit && edit.commit) void edit.commit(plan.ops, plan.label).then(done) }
  const set = patch => run(trackOps(track, patch))
  const shown = gain === null ? track.gainDb : gain
  const commitGain = value => { setGain(null); if (clampGain(value) !== clampGain(track.gainDb)) set({ gain_db: clampGain(value) }) }
  // w39-face 4 (GEM-227): the one shared M / S pair (shared/ui/components/mute-solo.js), the same as Audio's stems.
  const side = (field, on, title, label) => ({ on, title, label, testid: `tl-${field}-${track.id}`, run: () => set({ [field]: !on }) })
  return jsxs('div', { className: 'tlv-shead', 'data-testid': `tl-shead-${track.id}`, children: [
    jsxs('span', { className: 'tlv-shead-top', children: [
      jsx('button', { type: 'button', className: 'fw-tlb tlv-srole', 'data-testid': `tl-role-${track.id}`, 'aria-haspopup': 'menu', 'aria-expanded': roleOpen,
        title: `${track.id}: ${SOUND_ROLES[track.soundRole]} stem · Change role`, onPointerDown: e => e.stopPropagation(), onClick: () => setRoleOpen(o => !o),
        children: [jsx('b', { children: track.id }, 'i'), ' ' + SOUND_ROLES[track.soundRole]] }, 'r'),
      // Duck under dialogue (lane fs-duck): on a music track only (the verb ducks by role).
      track.soundRole === 'music' && edit && edit.commit ? jsx(DuckControl, { track, edit }, 'duck') : null
    ] }, 't'),
    jsxs('span', { className: 'tlv-togs', children: [
      // w39-p2-icons3 item 1: one tooltip form with Audio's stems ("Mute <name>" / "Solo <name>"; aria-pressed carries the state).
      jsx(MuteSoloPair, { mute: side('mute', track.mute, `Mute ${track.id}`, `Mute ${track.id}`),
        solo: side('solo', track.solo, `Solo ${track.id}`, `Solo ${track.id}`) }, 'ms'),
      jsx('button', { type: 'button', className: 'tlv-tog fw-b', 'aria-pressed': track.locked, 'data-testid': `tl-locked-${track.id}`, title: track.locked ? `Unlock ${track.id}` : `Lock ${track.id} (no edits)`,
        'aria-label': track.locked ? `Unlock ${track.id}` : `Lock ${track.id}`, onPointerDown: e => e.stopPropagation(), onClick: e => { e.stopPropagation(); set({ locked: !track.locked }) },
        children: jsx(FwIcon, { name: track.locked ? 'lock' : 'unlock' }) }, 'l')
    ] }, 'g'),
    jsx('span', {
      className: 'tlv-sgain', role: 'slider', tabIndex: 0, 'data-testid': `tl-gain-${track.id}`, 'aria-label': `${track.id} gain`, 'aria-valuemin': -60, 'aria-valuemax': 24,
      'aria-valuenow': clampGain(shown), 'aria-valuetext': gainText(shown), title: `${track.id} gain (↑ ↓, Shift: fine) · Reset to 0 dB (double-click)`,
      onPointerDown: e => { e.stopPropagation(); if (e.button !== 0) return; e.currentTarget.setPointerCapture && e.currentTarget.setPointerCapture(e.pointerId); drag.current = { y: e.clientY, from: track.gainDb, moved: false } },
      onPointerMove: e => { const d = drag.current; if (!d) return; const dy = e.clientY - d.y; if (!d.moved && Math.abs(dy) < 2) return; d.moved = true; setGain(clampGain(d.from - dy * (e.shiftKey ? 0.1 : 0.5))) },
      onPointerUp: () => { const d = drag.current; drag.current = null; if (d && d.moved && gain !== null) commitGain(gain) },
      onPointerCancel: () => { drag.current = null; setGain(null) },
      onDoubleClick: () => { setGain(null); if (track.gainDb !== 0) set({ gain_db: 0 }) },
      onWheel: e => { e.preventDefault(); e.stopPropagation(); const base = gain === null ? track.gainDb : gain; const next = clampGain(base + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.1 : 0.5)); setGain(next); clearTimeout(wheel.current); wheel.current = setTimeout(() => commitGain(next), 400) },
      onKeyDown: e => { if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return; e.preventDefault(); e.stopPropagation(); set({ gain_db: clampGain(track.gainDb + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 0.1 : 0.5)) }) },
      children: gainText(shown)
    }, 'v'),
    roleOpen ? jsx('div', { className: 'fw-menu tlv-menu tlv-rolemenu', role: 'menu', 'aria-label': `${track.id} role`, 'data-testid': `tl-rolemenu-${track.id}`, children: ROLE_LIST.map(role => jsx('button', {
      type: 'button', role: 'menuitemradio', 'aria-checked': role === track.soundRole, className: 'fw-menu-i', 'data-role': role,
      onPointerDown: e => e.stopPropagation(), onClick: () => { setRoleOpen(false); if (role !== track.soundRole) set({ role }) }, children: SOUND_ROLES[role]
    }, role)).concat([
      jsx('div', { className: 'fw-menu-sep', role: 'separator' }, 'sep'),
      jsx('button', { type: 'button', role: 'menuitem', className: 'fw-menu-i is-danger', 'data-testid': `tl-remove-${track.id}`, 'aria-disabled': track.items.length ? 'true' : undefined,
        title: track.items.length ? `${track.id} still holds sound` : `Remove ${track.id}`, onPointerDown: e => e.stopPropagation(),
        onClick: () => { if (track.items.length) return; setRoleOpen(false); run(removeTrackOps(track)) }, children: `Remove ${track.id}` }, 'rm')
    ]) }, 'm') : null
  ] })
}

/**
 * "+ Sound track" (add_audio_track, max 3) and "Add sound…" (files of the project's folders through the
 * native picker -> /projects/timeline/audio/add with place {role, at_frame: playhead}), each with the role
 * choice. Sits in the ruler row's header.
 */
function SoundAdd({ model, edit, project, playhead }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const sound = model.tracks.filter(t => t.role === 'sound')
  const full = sound.length >= 3
  useEffect(() => {
    if (!open) return undefined
    const down = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    document.addEventListener('pointerdown', down, true); document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key, true) }
  }, [open])
  const addTrack = role => { setOpen(false); const plan = addTrackOps(role); void edit.commit(plan.ops, plan.label) }
  const addFiles = async role => {
    setOpen(false)
    const paths = await pickPaths({ multiple: true, title: `Add sound to ${SOUND_ROLES[role]}`, filters: [{ name: 'Sound', extensions: AUDIO_EXTENSIONS }] })
    if (paths && paths.length) await edit.addSound(paths, { role, at: playhead })
  }
  return jsxs('span', { ref, className: 'tlv-sadd', children: [
    jsx('button', { type: 'button', className: 'tlv-tog fw-b', 'data-testid': 'tl-add-sound', 'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-label': 'Sound',
      title: full ? 'Add sound files to A1-A3' : 'Add a sound track (A1-A3) or sound files', onPointerDown: e => e.stopPropagation(), onClick: () => setOpen(o => !o),
      children: [jsx(FwIcon, { name: 'plus' }, 'p'), jsx(FwIcon, { name: 'vol' }, 'v')] }),
    open ? jsxs('div', { className: 'fw-menu tlv-menu tlv-soundmenu', role: 'menu', 'aria-label': 'Sound', 'data-testid': 'tl-sound-menu', children: [
      jsx('div', { className: 'fw-menu-h', children: 'Add sound…' }, 'h1'),
      ...ROLE_LIST.map(role => jsx('button', { type: 'button', role: 'menuitem', className: 'fw-menu-i', 'data-cmd': 'files:' + role, title: `Pick sound files; they land on the ${SOUND_ROLES[role]} track at the playhead`,
        onClick: () => void addFiles(role), children: SOUND_ROLES[role] }, 'f' + role)),
      jsx('div', { className: 'fw-menu-sep', role: 'separator' }, 's'),
      jsx('div', { className: 'fw-menu-h', children: '+ Sound track' }, 'h2'),
      ...ROLE_LIST.map(role => jsx('button', { type: 'button', role: 'menuitem', className: 'fw-menu-i', 'data-cmd': 'track:' + role, 'aria-disabled': full ? 'true' : undefined,
        title: full ? 'A cut holds three sound tracks (A1-A3)' : `A new ${SOUND_ROLES[role]} track`, onClick: () => { if (!full) addTrack(role) }, children: SOUND_ROLES[role] }, 't' + role))
    ] }, 'm') : null
  ] })
}

async function pickReplacementSound(project) {
  const [path] = await pickPaths({ title: 'Replace sound file', filters: [{ name: 'Sound', extensions: AUDIO_EXTENSIONS }] })
  if (!path) return null
  const out = await rest('/projects/timeline/audio/add', { method: 'POST', body: { project_ref: musicProjectRef(project), paths: [path] }, timeoutMs: 300_000 })
  if (out && out.audio && out.audio[0] && out.audio[0].ref) return out.audio[0].ref
  throw new Error(out?.error?.message || out?.errors?.[0]?.message || 'Sound file unavailable')
}

/** Register sound files and place them (one apply): the agent's continuo_timeline_audio_add with place. */
async function addSoundFiles(project, { paths, role, track, at, expectedRevision }) {
  const projectRef = musicProjectRef(project)
  if (!projectRef) throw new Error('No project open')
  const place = { expected_revision: expectedRevision, at_frame: Math.max(0, Math.round(at || 0)), by: 'artist', ...(track ? { track } : { role: role || 'dialogue' }) }
  const out = await rest('/projects/timeline/audio/add', { method: 'POST', body: { project_ref: projectRef, paths, place }, timeoutMs: 300_000 })
  if (!out || out.error) { const e = new Error((out && out.error && out.error.message) || 'The sound could not be added.'); e.code = out && out.error && out.error.code; throw e }
  return out
}

const SOUND_CSS = MUTE_SOLO_CSS + `
.tlv-shead{position:relative;display:flex;flex-direction:column;justify-content:center;gap:1px;min-width:0;width:100%}
.tlv-shead-top{display:flex;align-items:center;gap:2px;min-width:0;height:var(--fw-ctl-h)}
.tlv .tlv-srole{flex:1 1 auto;min-width:0;height:var(--fw-ctl-h);padding:0 1px;border:0;border-radius:var(--fw-r1);background:transparent;color:var(--fw-t2);font:inherit;font-weight:400;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
.tlv .tlv-srole b{color:var(--fw-t1);font-weight:600}
.tlv .tlv-srole:hover{background:var(--fw-s3)}
.tlv-sgain{display:block;height:var(--fw-ctl-h);line-height:var(--fw-ctl-h);padding:0 2px;border-radius:var(--fw-r1);color:var(--fw-t2);font-weight:400;cursor:ns-resize;outline:none;touch-action:none;white-space:nowrap}
.tlv-sgain:hover,.tlv-sgain:focus-visible{background:var(--fw-s3);color:var(--fw-t1)}
.tlv-head[data-sound="1"]{align-items:stretch;padding:0 1px 0 4px}
.tlv-shead .tlv-tog{width:1.625rem;height:1.625rem}
.tlv .tlv-shead .tlv-srole,.tlv .tlv-shead .tlv-sgain{font-size:var(--fw-fs,.75rem)}
.tlv-shead-top,.tlv .tlv-srole,.tlv-sgain{height:1.5rem;line-height:1.5rem}
.tlv-sadd{position:relative;display:flex}
.tlv-sadd .tlv-tog{width:auto;padding:0 2px;gap:0;display:inline-flex}
.tlv-soundmenu,.tlv-rolemenu{position:absolute;left:0;top:calc(100% + 2px);z-index:8;min-width:180px}
.tlv-rolemenu{top:auto;bottom:calc(100% - 22px);left:calc(100% - 4px)}
.tlv-head[data-sound="1"],.tlv-head[data-row=ruler]{overflow:visible}
.tlv-heads{position:relative;z-index:4}
`

export { AUDIO_EXTENSIONS, SOUND_CSS, SoundAdd, SoundHead, addSoundFiles, peaksCache, pickReplacementSound, useSoundPeaks }
