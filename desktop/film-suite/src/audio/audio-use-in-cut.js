// Audio page, Edit: "Use in Cut" (lane w10-audio item 1, board E15 ⑦). The one primary of Edit sits in the inspector
// footer with its source: "Mix · IN–OUT" (the range Music holds) or "Mix · Whole file". It hands the song to the Cut
// page exactly as before (suite.onUseSongInCut -> place_music on the music lane, one undo step there); the button can
// also be dragged onto the lane. The agent places the same song with the timeline's place_music.
import { FwButton } from "../shared/ui/primitives/slider.js";
import { useState } from "../shared/util/react.js";
import { rest } from "../shared/api/runtime.js";
import { requestPage } from "../page/page-request.js";
import { jsx, jsxs } from "react/jsx-runtime";

const SOURCES = [{ id: 'mix-range', label: 'Mix · IN–OUT', whole: false }, { id: 'mix-whole', label: 'Mix · Whole file', whole: true }]
const clock = s => { const t = Math.max(0, Number(s) || 0); return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}` }

// effects: the song's last applied Effects result ({ chain, seconds, track }) or null. Its source puts the processed
// sound on the music lane instead of the dry song (the IN–OUT applies to it alike); onUse gets { effects: true, ... }
// and adds the result to Media first, so the Cut places a project file.
function AudioUseInCut({ song, why = '', onUse, dragType, note = '', effects = null }) {
  const [source, setSource] = useState('mix-range')
  const sources = effects ? [...SOURCES, { id: 'fx', label: `Effects · ${effects.chain}`, whole: false, fx: true }] : SOURCES
  const pick = sources.find(s => s.id === source) || SOURCES[0]
  const hasRange = Boolean(song && song.range && !(song.range.start <= 1e-6 && song.range.end >= song.seconds - 1e-6))
  // Without an IN–OUT the range choice is the whole file (nothing to cut down).
  const whole = (pick.whole || !hasRange)
  const fxRange = !whole && song ? { start: song.range.start, end: Math.min(song.range.end, effects ? effects.seconds : song.range.end) } : null
  const payload = !song ? null : pick.fx
    ? { file: true, effects: true, path: null, seconds: effects.seconds, name: `${song.name || 'song'} · ${effects.chain}`.slice(0, 80), range: fxRange && fxRange.end > fxRange.start ? fxRange : null }
    : { ...song, range: whole ? null : song.range }
  const off = !payload
  const what = !payload ? '' : `${whole ? 'the whole song' : `${clock(song.range.start)}–${clock(song.range.end)} of the song`}${pick.fx ? ` with ${effects.chain}` : ''}`
  return jsxs('div', { className: 'aud-use', 'data-testid': 'aud-use', children: [
    jsx('select', { className: 'fw-select aud-use-src', 'data-testid': 'aud-use-source', 'aria-label': 'Source for the Cut', title: 'What goes to the Cut', value: source, onChange: event => setSource(event.target.value),
      children: sources.map(s => jsx('option', { value: s.id, children: s.label }, s.id)) }, 'src'),
    jsx(FwButton, { variant: 'primary', large: true, 'data-testid': 'aud-use-in-cut', disabled: off, draggable: off || payload.file ? undefined : true,
      title: off ? (why || 'Song not analysed') : `Put ${what} on the Cut's music lane at the start (or drag onto the lane)${song.name ? ` · ${song.name}` : ''}`,
      onDragStart: off || payload.file ? undefined : event => { event.dataTransfer.setData(dragType, JSON.stringify(payload)); event.dataTransfer.effectAllowed = 'copy' },
      onClick: () => { if (!off) onUse(payload) }, children: 'Use in Cut' }, 'go'),
    // p12-audb finding 2: a refused placement is said, never silent (the page stays on Audio because nothing was placed).
    note ? jsx('span', { className: 'aud-use-note', role: 'status', 'data-testid': 'aud-use-note', title: note, children: note }, 'n') : null
  ] })
}

// w17-ainsp item 1 (Tafel 2 D2.s2a `useInCut`, DESIGN.md Inspector 6): the Source select on its own row, then the one
// primary full width at 36 px (fw-btn-lg), its refusal right below it as meta text.
const AUDIO_USE_CSS = `
.aud-use{display:flex;flex-direction:column;gap:8px;align-items:stretch;min-width:0}
.aud-use>.fw-btn-primary{width:100%;border-radius:var(--fw-r1,3px)}
.aud-use>.aud-use-src{width:100%;min-width:0;height:var(--fw-ctl-h,1.75rem);border-radius:var(--fw-r1,3px)}
.aud-use>.aud-use-note{flex:1 1 100%;min-width:0;font-size:var(--fw-fs-meta,.6875rem);color:var(--ui-text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`

// Lane p12-aud item 1 (AUD-003; charter audio maintainer decision 4): a song without a song
// map goes to the Cut as a sound file on the music role through the Cut's own route (/projects/timeline/audio/add,
// called, not changed), the whole file at the start; with a map it keeps place_music (Fit to beats reads the map).
// Lane w20-song (AUD-003/AUD-025; Premiere/Resolve "Insert IN-OUT from source"): the IN-OUT the artist set goes along
// without a map too (before, the file path always placed the whole file).
function songFileOf({ path, seconds, name, selection = null }) {
  const total = Number(seconds)
  if (!path || !(total > 0)) return null
  const s = selection && Number(selection.end) > Number(selection.start) ? { start: Math.max(0, Number(selection.start)), end: Math.min(total, Number(selection.end)) } : null
  return { file: true, path, seconds: total, name: String(name || '').slice(0, 80), range: s && s.end > s.start ? s : null }
}

// The IN-OUT of a sound file as one place_audio op (source frames at the cut rate, as timeline_audio_1.py reads a
// sound file): the file is registered through the Cut's route without placing, then placed with its range in ONE apply.
function rangeOps(timeline, entry, range) {
  const rate = timeline && timeline.rate
  const fps = rate ? rate.num / rate.den : 0
  const frames = fps > 0 ? Math.floor(Number(entry.samples) * rate.num / (Number(entry.sample_rate) * rate.den)) : 0
  if (!(frames > 0)) return null
  // Whole files use the measured sample count; the displayed seconds can be rounded down.
  const sourceIn = range ? Math.min(frames - 1, Math.max(0, Math.round(range.start * fps))) : 0
  const duration = range ? Math.max(1, Math.min(frames, Math.floor(range.end * fps)) - sourceIn) : frames
  return [{ op: 'place_audio', at_frame: 0, role: 'music', clip: { source: { kind: 'media', ref: entry.ref }, source_rate: { num: rate.num, den: rate.den }, label: String(entry.name || '').slice(0, 200),
    media_info: { frames, sample_rate: entry.sample_rate, channels: entry.channels }, source_in_frame: sourceIn, duration_frames: duration } }]
}

// A name is only a hint to register a normal import before placing it. Only refs can select clips for deletion.
function musicClips(timeline) {
  return ((timeline && timeline.tracks) || []).filter(t => t.kind === 'audio' && t.role === 'music' && !t.locked)
    .flatMap(t => t.items || []).filter(i => i.type === 'clip' && i.source)
}

async function useSongFileInCut(project, payload) {
  const projectRef = project && project.project_id ? { project_id: project.project_id } : null
  if (!projectRef || !payload || !payload.path) return { ok: false, reason: 'no_project' }
  const read = await rest('/projects/timeline/read', { method: 'POST', body: { project_ref: projectRef, resolve: false }, timeoutMs: 30_000 })
  const revision = read && Number.isInteger(read.revision) ? read.revision : 0
  const st = read && read.state
  const timeline = st && Array.isArray(st.timelines) ? st.timelines.find(t => t.id === st.active) || st.timelines[0] : null
  // CUT-021 (one representation; as place_music replaces the song lane): the song already on a music sound track is
  // replaced in the same apply (one undo step), never refused as an overlap with itself.
  const clips = musicClips(timeline)
  const name = String(payload.path).split(/[\\/]/).pop()
  const stem = name.replace(/\.[^.]+$/, '')
  if (payload.effects || payload.range || clips.some(i => i.label === name || i.label === stem)) {
    const reg = await rest('/projects/timeline/audio/add', { method: 'POST', body: { project_ref: projectRef, paths: [payload.path] }, timeoutMs: 300_000 })
    const entry = reg && !reg.error && Array.isArray(reg.audio) ? reg.audio[0] : null
    if (!entry) return { ok: false, reason: (reg && reg.error && reg.error.code) || (reg && reg.errors && reg.errors[0] && reg.errors[0].code) || 'not_placed' }
    if (payload.effects && (!entry.ref || entry.ref !== payload.wetRef)) return { ok: false, reason: 'effects_result_not_confirmed' }
    const range = payload.range || (payload.effects ? null : { start: 0, end: payload.seconds })
    // A new Cut has no saved frame rate. The first apply resolves the whole file at the project's default rate.
    const firstWhole = payload.effects && !payload.range && read && read.exists === false && read.revision === 0 && read.state === null
    const placed = firstWhole
      ? [{ op: 'place_audio', at_frame: 0, role: 'music', clip: { source: { kind: 'media', ref: entry.ref } } }]
      : rangeOps(timeline, entry, range)
    if (!placed) return { ok: false, reason: 'not_placed' }
    const same = clips.filter(i => i.source.kind === 'media' && i.source.ref &&
      (i.source.ref === entry.ref || (payload.effects && i.source.ref === payload.dryRef))).map(i => i.id)
    const ops = [...(same.length ? [{ op: 'delete', clips: same }] : []), ...placed]
    const what = payload.range ? `${clock(range.start)}–${clock(range.end)} of ${payload.name || 'the song'}` : (payload.name || 'the song')
    const out = await rest('/projects/timeline/apply', { method: 'POST', body: { project_ref: projectRef, expected_revision: revision, ops, label: `${same.length ? 'Replace' : 'Add'} ${what}`.slice(0, 120), by: 'artist' }, timeoutMs: 30_000 })
    if (!out || out.error || !Number.isInteger(out.revision)) return { ok: false, reason: (out && out.error && out.error.code) || 'not_placed' }
    requestPage('timeline')
    return { ok: true, placed: { revision: out.revision, created: out.created || [] } }
  }
  const out = await rest('/projects/timeline/audio/add', { method: 'POST', body: { project_ref: projectRef, paths: [payload.path], place: { expected_revision: revision, at_frame: 0, by: 'artist', role: 'music' } }, timeoutMs: 300_000 })
  if (!out || out.error || !out.placed) return { ok: false, reason: (out && out.error && out.error.code) || (out && out.errors && out.errors[0] && out.errors[0].code) || 'not_placed' }
  requestPage('timeline')
  return { ok: true, placed: out.placed }
}

// The refusal as the artist reads it (reason code from the Cut's route, kept for Hermes in the title).
function useInCutRefusal(result) {
  const code = (result && result.reason) || 'not_placed'
  if (code === 'overlap') return 'Not placed · The music lane already has a clip at the start'
  if (code === 'timeline_conflict') return 'Not placed · The Cut changed meanwhile'
  if (code === 'no_project') return 'Not placed · No project'
  const words = code.replace(/_/g, ' ')
  return `Not placed · ${words[0].toUpperCase()}${words.slice(1)}`
}

export { AUDIO_USE_CSS, AudioUseInCut, songFileOf, useInCutRefusal, useSongFileInCut }
