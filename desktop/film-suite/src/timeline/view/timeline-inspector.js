// The Cut page's inspector (board E5-A, lane w3-cut): Clip · Audio · History, on the right of the page
// (>= 900 px wide); below 900 px the clip's essentials stay in one strip under the tracks (Swap take,
// Sound on/off, Details opens the full inspector over the tracks). Every control sends an agent verb
// (swap_take, set_audio, set_gain, set_fades) or the revision routes (History: restore), so Hermes does
// what the inspector does (continuo_timeline_apply / continuo_timeline_revisions).
import { useEffect, useState } from "../../shared/util/react.js";
import { rest } from "../../shared/api/runtime.js";
import { musicProjectRef } from "../../project/context/project-state-keys.js";
import { FwButton, FwNumber, FwSection, FwSeg, FwSelect } from "../../shared/ui/primitives/slider.js";
import { InspectorFrame, InspectorHead, NameList, PropRow, PropValue } from "../../shared/ui/components/inspector.js";
import { HERMES_MARK_CSS, HermesMark } from "../../shared/ui/hermes-mark.js";
import { HISTORY_ROW_CSS, HistoryRow } from "../../shared/ui/components/history-row.js";
import { jsx, jsxs } from "react/jsx-runtime";
import { durationText, formatTimecode, speedText } from "./timeline-model.js";
import { clipById, selectedIds } from "./timeline-keys.js";
import { linkOps, linkedSound } from "./timeline-sound.js";
import { SpeedLane } from "./timeline-speed-lane.js";
import { clipCountText, lastFrameTc } from "./timeline-readouts.js";
import { PHRASES, wordedLabel } from "../ops/timeline-words.js";
import { WHOLE_TEXT_CSS, WholeText, labelForms } from "../../shared/ui/components/whole-text.js";
import { modChord } from "../../shared/util/constants.js";
import { FITS } from "./timeline-fits.js";
import { FrameRows, frameChanged, frameResetOps, frameSummary } from "./timeline-frame-ui.js";

const TABS = [['clip', 'Clip'], ['audio', 'Audio'], ['history', 'History']]
const CUT_TABS = [['cut', 'Cut'], ['history', 'History']]
const fpsWord = r => { const f = r.num / r.den; return `${Number.isInteger(f) ? f : Math.round(f * 1000) / 1000} fps` }

function useRevisionRows(project, revision, open) {
  const [rows, setRows] = useState(null)
  useEffect(() => {
    if (!open) return undefined
    const projectRef = musicProjectRef(project)
    if (!projectRef) { setRows([]); return undefined }
    let live = true
    rest('/projects/timeline/revisions', { method: 'POST', body: { project_ref: projectRef }, timeoutMs: 30_000 })
      .then(out => { if (live) setRows(out && Array.isArray(out.revisions) ? [...out.revisions].sort((a, b) => b.revision - a.revision) : []) }, () => { if (live) setRows([]) })
    return () => { live = false }
  }, [open, revision, project && project.project_id])
  return rows
}

/** The other takes of a clip's Shoot shot: [{ ref, label, n }] (n = the take's number in its slot, 1-based). */
/** The takes of a clip's place (its Shoot slot), numbered over all of them; a deleted take (shoot/takes/take-delete.js,
 *  `removed`) keeps its number and place, marked, and can no longer be selected. */
function takesOf(state, clip, removed = null) {
  if (!state || !clip) return { slot: null, takes: [] }
  const tl = state.timelines.find(t => t.id === state.active) || state.timelines[0]
  const raw = tl ? tl.tracks.flatMap(t => t.items || []).find(i => i.id === clip.id) : null
  const slotId = raw && raw.source ? raw.source.slot : null
  const slot = slotId ? (state.slots || []).find(s => s.id === slotId) : null
  return { slot, takes: slot ? slot.takes.map((ref, i) => ({ ref, n: i + 1, removed: Boolean(removed && removed.has(ref)) })) : [] }
}

const minus = v => String(v).replace('-', '\u2212')
const gainWord = db => `${db > 0 ? '+' : ''}${Number(db).toFixed(1)} dB`

/** One section whose open state the inspector keeps (DESIGN.md §2 Inspector 3; empty sections start collapsed). */
function Sec({ id, open, setOpen, start = true, ...rest }) {
  const isOpen = open[id] === undefined ? start : open[id]
  return jsx(FwSection, { id, testid: `tl-insp-sec-${id}`, open: isOpen, onToggle: () => setOpen(o => ({ ...o, [id]: !isOpen })), ...rest })
}
const Val = (testid, text) => jsx(PropValue, { testid, children: text })

// D4.cutClip (Tafel 4a right column): head = clip name · track; Clip (Start, Length · frames, Source In · Out, Rate),
// Speed (the speed lane, value = speed · length, reset only while retimed), Takes (value "n of m").
function ClipTab({ model, state, clip, track, run, edit, posters, speed = null, open, setOpen, readout = '', onReadout = null, removed = null }) {
  const { slot, takes } = takesOf(state, clip, removed)
  const at = takes.find(t => t.ref === clip.ref)
  const rateDiff = !clip.still && clip.sourceRate.num * model.rate.den !== model.rate.num * clip.sourceRate.den
  const used = Math.floor(clip.duration * clip.sourceRate.num * model.rate.den / (clip.sourceRate.den * model.rate.num))
  const len = durationText(clip.duration, model.rate)
  const retimed = Boolean(clip.retime) && !clip.retime.freeze
  const picture = !clip.still && !clip.sound
  const framable = !clip.sound && track.role === 'storyline' && clip.kind !== 'cut'
  return [
    jsx(InspectorHead, { name: clip.label, meta: track.id, testid: 'tl-insp-title' }, 'head'),
    jsx(Sec, { id: 'clip', icon: 'video', title: 'Clip', value: len, open, setOpen, children: [
      jsx(PropRow, { label: 'Start', children: Val('tl-insp-start', formatTimecode(model.startTc + clip.start, model.rate)) }, 's'),
      jsx(PropRow, { label: 'Length', children: Val('tl-insp-length', `${len} · ${clip.duration} f`) }, 'l'),
      clip.still ? null : jsx(PropRow, { label: 'Source', children: Val('tl-insp-source', `In ${clip.sourceIn} · Out ${clip.sourceIn + used - 1}`) }, 'src'),
      clip.still ? null : jsx(PropRow, { label: 'Rate', children: Val('tl-insp-rate', rateDiff ? `${fpsWord(clip.sourceRate)} · real time` : fpsWord(clip.sourceRate)) }, 'r')
    ] }, 'clip'),
    // lane w6-tempo: the speed lane (keys, holds, ramp to beat); every gesture is one agent verb.
    // w17-pcut (CUT-122, Tafel 4 D4.cutClip): the head value is the lane's readout (key, drag, keys · holds); the one
    // reset is the section's reset icon (the lane's set_speed_curve [{0, 100}]: ramps and holds go).
    picture ? jsx(Sec, { id: 'speed', icon: 'speed', title: 'Speed', value: jsx('span', { 'data-testid': 'tl-speed-readout', children: (speed && readout) || `${retimed ? speedText(clip.retime) : '100 %'} · ${clip.duration} f` }), valueTestid: 'tl-insp-speed', open, setOpen,
      changed: retimed, resetLabel: 'Back to 100 % (removes ramps and holds)', onReset: () => run([{ op: 'set_speed_curve', clip: clip.id, keys: [{ frame: 0, percent: 100 }] }], `Speed ${clip.label} 100 %`),
      children: speed ? jsx(SpeedLane, { model, state, clip, edit: speed.edit, run, music: speed.music, snapOn: speed.snapOn, playhead: speed.playhead, onReadout }, 'speed-lane') : null }, 'speed') : null,
    // lane w46-d (issue #4): a V1 picture clip's own framing and push-in (set_frame); V2 and nested cuts have none yet.
    framable ? jsx(Sec, { id: 'frame', icon: 'video', title: 'Frame', value: frameSummary(clip.frame, clip.duration), valueTestid: 'tl-insp-frame', open, setOpen,
      changed: frameChanged(clip), resetLabel: 'Back to the cut\u2019s fit, 100 %, centred, no move', onReset: () => run(frameResetOps(clip), `Frame ${clip.label} reset`),
      children: FrameRows({ clip, run }) }, 'frame') : null,
    slot ? jsx(Sec, { id: 'takes', icon: 'layers', title: 'Takes', value: at ? `${at.n} of ${takes.length}` : `${takes.length}`, open, setOpen, start: takes.length > 1, fixed: takes.length < 2,
      children: takes.length > 1 ? jsx('div', { className: 'tli-takes', role: 'group', 'aria-label': 'Takes of this shot', 'data-testid': 'tl-insp-takes', children: takes.map(t => jsxs('button', {
        type: 'button', className: 'fw-tlbtn tli-take', 'aria-pressed': t.ref === clip.ref, 'data-ref': t.ref, 'data-removed': t.removed ? 'true' : undefined,
        'aria-disabled': t.removed && t.ref !== clip.ref ? 'true' : undefined,
        title: t.ref === clip.ref ? `Take ${t.n} is in the cut` : t.removed ? `Swap to take ${t.n} · The take was deleted` : `Swap to take ${t.n}`,
        onClick: () => { if (t.ref !== clip.ref && !t.removed) void edit.commit([{ op: 'swap_take', clip: clip.id, ref: t.ref }], `Swap ${clip.label} to take ${t.n}`, { remote: true }) },
        children: [posters && posters.urls.get(t.ref) ? jsx('img', { src: posters.urls.get(t.ref), alt: '', draggable: false }, 'i') : null, jsx('span', { children: String(t.n) }, 'n')]
      }, t.ref)) }) : null }, 'takes') : null
  ]
}

// D4.cutAudio / D4.cutSound: a sound clip (or a picture clip's detached sound) = Sound (Level, Fade in, Fade out; value
// "gain · fade in · fade out", reset while changed); a picture clip with its own sound = Sound (Clip sound Off · On,
// Detach to A1-A3 = link_sound, the clip menu's verb).
function AudioTab({ model, clip, track, run, open, setOpen, detachTo, setDetachTo }) {
  const linked = clip.sound ? null : linkedSound(model, clip.id)
  const sound = clip.sound ? clip : linked ? linked.item : null
  if (!sound) {
    const own = clip.hasAudio && !clip.still
    return [
      jsx(InspectorHead, { name: clip.label, meta: track.id, testid: 'tl-insp-audio-head' }, 'head'),
      jsx(Sec, { id: 'clipsound', icon: 'vol', title: 'Sound', value: own ? (clip.audio === 'on' ? 'On' : 'Off') : 'None', open, setOpen, fixed: !own, start: own, children: own ? [
        jsx(PropRow, { label: 'Clip sound', children: jsx(FwSeg, { label: 'Clip sound', testid: 'tl-insp-sound', value: clip.audio === 'on' ? 'on' : 'off',
          options: [{ id: 'off', label: 'Off', title: 'Clip sound off (the default under music)', attrs: { className: 'fw-seg-b', 'data-v': 'off' } }, { id: 'on', label: 'On', title: 'Clip sound on', attrs: { className: 'fw-seg-b', 'data-v': 'on' } }],
          onChange: v => { if (v !== (clip.audio === 'on' ? 'on' : 'off')) run([{ op: 'set_audio', clip: clip.id, audio: v }], `Sound ${v}: ${clip.label}`) } }) }, 'cs'),
        clip.retime ? null : jsx(PropRow, { label: 'Detach to', children: [
          jsx(FwSelect, { label: 'Detach to track', value: detachTo, options: ['A1', 'A2', 'A3'], onChange: setDetachTo }, 'sel'),
          jsx(FwButton, { variant: 'secondary', 'data-testid': 'tl-insp-detach', title: `Detach the sound to its own clip on ${detachTo}: level and fades there`, onClick: () => { const plan = linkOps(clip, detachTo); void run(plan.ops, plan.label) }, children: 'Detach' }, 'go')
        ] }, 'dt')
      ] : null }, 'clipsound')
    ]
  }
  const soundTrack = clip.sound ? track : linked.track
  const changed = sound.gainDb !== 0 || sound.fadeIn !== 0 || sound.fadeOut !== 0
  return [
    jsx(InspectorHead, { name: sound.label, meta: soundTrack.id, testid: 'tl-insp-audio-head' }, 'head'),
    jsx(Sec, { id: 'sound', icon: 'vol', title: 'Sound', value: `${minus(gainWord(sound.gainDb))} · ${sound.fadeIn} f · ${sound.fadeOut} f`, valueTestid: 'tl-insp-sound-value', open, setOpen,
      changed, resetLabel: 'Reset level and fades', onReset: () => run([{ op: 'set_gain', clip: sound.id, gain_db: 0 }, { op: 'set_fades', clip: sound.id, fade_in_frames: 0, fade_out_frames: 0 }], `Reset sound ${sound.label}`),
      children: [
        jsx(PropRow, { label: 'Level', children: jsx(FwNumber, { label: 'Level (dB)', value: sound.gainDb, min: -60, max: 24, step: 0.5, testid: 'tl-insp-gain', format: gainWord, onCommit: db => { const v = Math.round(db * 10) / 10; if (v !== sound.gainDb) run([{ op: 'set_gain', clip: sound.id, gain_db: v }], `Gain ${sound.label} ${v} dB`) } }) }, 'g'),
        ...['in', 'out'].map(edge => jsx(PropRow, { label: edge === 'in' ? 'Fade in' : 'Fade out', children: jsx(FwNumber, { label: edge === 'in' ? 'Fade in (frames)' : 'Fade out (frames)', value: edge === 'in' ? sound.fadeIn : sound.fadeOut, min: 0, max: sound.duration, step: 1, integer: true, testid: `tl-insp-fade-${edge}`, format: v => `${v} f`,
          onCommit: f => { const key = edge === 'in' ? 'fade_in_frames' : 'fade_out_frames'; if (f !== (edge === 'in' ? sound.fadeIn : sound.fadeOut)) run([{ op: 'set_fades', clip: sound.id, [key]: f }], `Fade ${edge} ${sound.label} ${f} f`) } }) }, edge))
      ] }, 'sound')
  ]
}

// D4.cutNoneProps (Tafel 4b; DESIGN.md §2 Inspector 7): nothing selected = the cut's properties. Format (Size, Rate,
// Fit · Fill · Stretch = set_format), Timing (Start, End; no op sets the start timecode, so it is read-only), Markers
// (collapsed, value = count, + = add_marker at the playhead). Premiere shows the sequence in Properties the same way.
const SIZES = [[1280, 704, '1280 × 704'], [1920, 1080, 'HD 1080'], [3840, 2160, 'UHD'], [2560, 1080, 'Scope'], [1080, 1920, 'Vertical'], [1080, 1080, 'Square']]
const RATES = [[24000, 1001, '23.976 fps'], [24, 1, '24 fps'], [25, 1, '25 fps'], [30000, 1001, '29.97 fps'], [30, 1, '30 fps'], [48, 1, '48 fps'], [50, 1, '50 fps'], [60, 1, '60 fps']]
function CutTab({ model, run, playhead, open, setOpen }) {
  const fmt = model.format
  const sizeId = `${fmt.width}x${fmt.height}`
  const sizes = SIZES.some(([w, h]) => w === fmt.width && h === fmt.height) ? SIZES : [[fmt.width, fmt.height, `${fmt.width} × ${fmt.height}`], ...SIZES]
  const rateId = `${model.rate.num}/${model.rate.den}`
  const rates = RATES.some(([n, d]) => `${n}/${d}` === rateId) ? RATES : [[model.rate.num, model.rate.den, fpsWord(model.rate)], ...RATES]
  const filled = model.clipCount > 0 || Boolean(model.music && !model.music.empty)
  const len = durationText(model.length, model.rate)
  const markers = [...model.markers].sort((a, b) => a.frame - b.frame)
  const tc = f => formatTimecode(model.startTc + f, model.rate)
  return [
    jsx(InspectorHead, { name: model.name, meta: clipCountText(model), testid: 'tl-insp-cut-head' }, 'head'),
    jsx(Sec, { id: 'format', icon: 'video', title: 'Format', value: `${fmt.width} × ${fmt.height} · ${fpsWord(model.rate)}`, open, setOpen, children: [
      jsx(PropRow, { label: 'Size', children: jsx('select', { className: 'fw-select', 'aria-label': 'Size', 'data-testid': 'tl-insp-size', value: sizeId,
        onChange: e => { const [w, h] = e.target.value.split('x').map(Number); if (w !== fmt.width || h !== fmt.height) run([{ op: 'set_format', width: w, height: h }], `Format ${w}×${h}`) },
        children: sizes.map(([w, h, word]) => jsx('option', { value: `${w}x${h}`, children: word }, `${w}x${h}`)) }) }, 'size'),
      jsx(PropRow, { label: 'Rate', title: filled ? 'Rate fixed once clips are in' : 'Rate', children: jsx('select', { className: 'fw-select', 'aria-label': 'Frame rate', 'data-testid': 'tl-insp-rate-pick', value: rateId, title: filled ? 'Rate fixed once clips are in' : undefined,
        onChange: e => { const [num, den] = e.target.value.split('/').map(Number); if (e.target.value !== rateId) run([{ op: 'set_format', rate: { num, den } }], `Rate ${e.target.value}`) },
        children: rates.map(([n, d, word]) => jsx('option', { value: `${n}/${d}`, disabled: filled && `${n}/${d}` !== rateId, children: word }, `${n}/${d}`)) }) }, 'rate'),
      jsx(PropRow, { label: 'Fit', children: jsx(FwSeg, { label: 'Fit', testid: 'tl-insp-fit', value: fmt.fit, options: FITS.map(f => ({ ...f, attrs: { className: 'fw-seg-b', 'data-fit': f.id } })),
        onChange: fit => { if (fit !== fmt.fit) run([{ op: 'set_format', fit }], `Fit ${fit}`) } }) }, 'fit')
    ] }, 'format'),
    jsx(Sec, { id: 'tc', icon: 'clock', title: 'Timing', value: len, open, setOpen, children: [
      jsx(PropRow, { label: 'Start', children: jsx(PropValue, { testid: 'tl-insp-cut-start', locked: true, lockTitle: 'Start timecode', children: tc(0) }) }, 's'),
      jsx(PropRow, { label: 'End', children: Val('tl-insp-cut-end', lastFrameTc(model, model.length)) }, 'e')
    ] }, 'tc'),
    jsx(Sec, { id: 'markers', icon: 'markers', title: 'Markers', value: markers.length ? String(markers.length) : 'none', open, setOpen, start: false,
      action: jsx(FwButton, { variant: 'ghost', icon: 'plus', 'data-testid': 'tl-insp-marker-add', 'aria-label': 'Add marker', title: 'Marker at the playhead (M)', onClick: () => run([{ op: 'add_marker', frame: playhead, by: 'artist' }], `Marker at ${tc(playhead)}`) }),
      children: markers.length ? jsx(NameList, { label: 'Markers', testid: 'tl-insp-markers', rows: markers.map(m => ({ id: m.id, name: tc(m.frame), text: m.name || '', testid: 'tl-insp-marker' })) }) : null }, 'markers')
  ]
}

// w14-scr (GEM-086 / CUT-118, board D-1 Tafel 1 H1): the shared HistoryRow, the same row as Script's History: Hermes'
// mark or the artist's icon in one 14 px column (the text starts at one x), the whole label in the tooltip, Restore
// on hover/focus.
function HistoryTab({ rows, doc, edit }) {
  if (rows === null) return jsx('div', { className: 'tli-none', children: 'Reading…' })
  return jsx('ul', { className: 'fw-hist tli-hist', 'data-testid': 'tl-insp-history', children: rows.slice(0, 50).map(r => {
    // Lane w39-words: a label stored before the phrase table ("Hermes: fit_to_fill, ...") reads in the editor's words;
    // the row shows whole phrases (+N) or whole words (…) as its width holds, the tooltip the whole label.
    const label = wordedLabel(String(r.label || 'Edit')).replace(/^Hermes:\s*/, '')
    const now = r.revision === (doc ? doc.revision : 0)
    return jsx(HistoryRow, { by: r.by === 'hermes' ? 'hermes' : 'artist', what: jsx(WholeText, { forms: labelForms(label, PHRASES), testid: 'tl-insp-history-what' }), whatClass: 'tli-hl', at: r.updated_at, revision: r.revision, now, tip: `${label} · Version ${r.revision}`,
      action: now ? null : { word: 'Restore', title: `Bring this version back (${modChord('Z')} undoes it)`, testid: 'tl-insp-restore', onClick: () => void edit.restoreTo(r.revision, `Back to version ${r.revision}${r.label ? ': ' + r.label : ''}`) } }, r.revision)
  }) })
}

/** The inspector (D-1 Tafel 4: InspectorFrame tabs Clip · Audio · History, Hide ✕ when it lies over the tracks).
 *  `tab` / `onTab` are kept by the module (a view preference). */
function CutInspector({ model, state, doc, project, selection, edit, run, posters, tab, onTab, onClose = null, hideTitle = 'Hide the inspector (Esc)', speed = null, removed = null }) {
  const ids = selectedIds(selection)
  const found = ids.length === 1 ? clipById(model, ids[0]) : null
  const rows = useRevisionRows(project, doc ? doc.revision : 0, tab === 'history')
  const [open, setOpen] = useState({})
  const [detachTo, setDetachTo] = useState('A1')
  const [readout, setReadout] = useState('')
  const clip = found ? found.item : null
  const body = tab === 'history' ? jsx(HistoryTab, { rows, doc, edit })
    : !clip ? CutTab({ model, run, playhead: speed ? speed.playhead : 0, open, setOpen })
      : tab === 'audio' ? AudioTab({ model, clip, track: found.track, run, open, setOpen, detachTo, setDetachTo })
        : ClipTab({ model, state, clip, track: found.track, run, edit, posters, speed, open, setOpen, readout, onReadout: setReadout, removed })
  return jsx('div', { className: 'tli', 'data-testid': 'tl-inspector', 'data-tab': tab, children: jsx(InspectorFrame, {
    testid: 'tl-insp', label: 'Inspector', tabs: (clip ? TABS : CUT_TABS).map(([id, word]) => ({ id, label: word, title: word })),
    tab: clip || tab === 'history' ? tab : 'cut', onTab: id => onTab(id === 'cut' ? 'clip' : id),
    onHide: onClose || undefined, hideTitle, children: body }) })
}

/** Below 900 px: one strip with the selected clip's essentials (board E5-A, 496). */
function ClipStrip({ model, state, selection, edit, run, onDetails, removed = null }) {
  const ids = selectedIds(selection)
  const found = ids.length === 1 ? clipById(model, ids[0]) : null
  if (!found || found.item.sound) return null
  const clip = found.item
  const { takes } = takesOf(state, clip, removed)
  const at = takes.find(t => t.ref === clip.ref)
  // The next take that can be selected (a deleted one is passed over, its number stays).
  const next = takes.length > 1 && at ? [...takes.slice(at.n), ...takes.slice(0, at.n - 1)].find(t => !t.removed) || null : null
  return jsxs('div', { className: 'tli-strip', 'data-testid': 'tl-clipstrip', children: [
    jsx('span', { className: 'tli-strip-t', title: clip.label, children: `${clip.label}${at ? ` · take ${at.n} of ${takes.length}` : ''} · ${durationText(clip.duration, model.rate)}` }, 't'),
    // Board E5-A 496 clip sheet: Swap take always stands there; without another take it says why (lane w10-cut item 7).
    jsx(FwButton, { variant: 'ghost', 'data-testid': 'tl-strip-swap', disabled: !next, title: next ? `Swap to take ${next.n}` : 'No other takes of this shot', onClick: () => { if (next) void edit.commit([{ op: 'swap_take', clip: clip.id, ref: next.ref }], `Swap ${clip.label} to take ${next.n}`, { remote: true }) }, children: 'Swap take' }, 's'),
    clip.hasAudio && !clip.still ? jsx(FwButton, { variant: 'ghost', 'data-testid': 'tl-strip-sound', 'aria-pressed': clip.audio === 'on', title: clip.audio === 'on' ? 'Turn clip sound off' : 'Turn clip sound on', onClick: () => run([{ op: 'set_audio', clip: clip.id, audio: clip.audio === 'on' ? 'off' : 'on' }], `Sound ${clip.audio === 'on' ? 'off' : 'on'}: ${clip.label}`), children: clip.audio === 'on' ? 'Sound on' : 'Sound off' }, 'a') : null,
    jsx(FwButton, { variant: 'ghost', 'data-testid': 'tl-strip-details', title: 'Clip · Audio · History', onClick: onDetails, children: 'Details' }, 'd')
  ] })
}

const INSPECTOR_CSS = `
.tlv-main{--tli-who:18px;--tli-hbtn:26px;display:flex;flex:1 1 auto;min-height:0;min-width:0}
.tlv-col{display:flex;flex-direction:column;flex:1 1 auto;min-width:0;min-height:0}
.tli{flex:0 0 var(--tl-insp-w,272px);display:flex;flex-direction:column;min-height:0;min-width:0;border-left:1px solid var(--fw-line);background:var(--fw-s2);overflow:hidden}
.tli>.fw-ins{flex:1 1 auto}
.tli .fw-ins-b{flex:1 1 auto;overflow-y:auto;overflow-x:hidden}
/* Every Cut section has at most one header action (reset or +), so the reserved action column is one 28 px slot: the
   header values keep one right edge and "1280 × 704 · 24 fps" stays whole at the 272 px default width. */
.tli .fw-ins .fw-sec-gap{width:32px}
.tli-takes{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}
.tlv .tli-take{position:relative;aspect-ratio:16/9;min-height:var(--fw-ctl-h,1.75rem);padding:0;border:1px solid var(--fw-line);border-radius:0;background:var(--fw-s0);color:var(--fw-t1);cursor:pointer;overflow:hidden}
.tlv .tli-take img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.tlv .tli-take[aria-disabled=true]{opacity:.4;cursor:default} /* a deleted take keeps its place and number, not selectable */
.tlv .tli-take span{position:absolute;left:2px;bottom:2px;padding:0 4px;background:var(--fw-s0);color:var(--fw-t1);font-size:var(--fw-fs,.75rem)}
.tlv .tli-take[aria-pressed=true]{outline:2px solid var(--ui-text-primary);outline-offset:-2px}
.tlv .tli-take:focus-visible{outline:2px solid var(--fw-accent);outline-offset:1px}
.tli .fw-ins-ctl>.fw-num{flex:1 1 auto;min-width:0}
.tli .fw-ins-ctl>.fw-select{flex:1 1 auto}
.tli-none{color:var(--fw-t2);padding:8px 12px}
.tli-hist{align-self:stretch;padding:4px 8px}
/* CUT-118: one time edge on every row: the row is the HistoryRow grid (the shared .fw-hist > li flex rule outranks .fw-hrow), it spans the panel, and the Restore slot keeps its width when a row has none (Photoshop's History keeps its columns). */
.tli-hist>.fw-hrow{display:grid;width:100%;grid-template-columns:.875rem minmax(0,1fr) auto 4.25rem}
.tli-hist .fw-hrow-act{justify-self:end}
.tli-hl{color:var(--fw-t1)}
/* w39-words: the label takes the row's room, so its whole-text fit measures the width it may use. */
.tli-hist .fw-hrow-what.tli-hl{flex:1 1 auto}
${WHOLE_TEXT_CSS}
${HISTORY_ROW_CSS}
.tli-strip{display:flex;align-items:center;gap:4px;flex:0 0 auto;min-height:var(--fw-bar-h,2.25rem);padding:0 6px;border-top:1px solid var(--fw-line);background:var(--fw-s2)}
.tli-strip-t{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--fw-t1)}
.tli-strip .fw-btn{flex:none;height:var(--fw-ctl-h,1.75rem)}
` + HERMES_MARK_CSS

export { ClipStrip, CutInspector, INSPECTOR_CSS, takesOf }
