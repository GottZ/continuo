// Audio page, Create for music (lane w17-acre, Tafel 2d / kit D2.s2d1-3). Reference: Logic's take folders (takes
// stacked on one time, comped by ear) on the Continuo Time view block (DESIGN.md: head 88, ruler 28, curve lane 32,
// take row 52, transport 36). Model-agnostic: every control is drawn from the target's own `controls` list
// (/music/gen/targets); no per-model form. Long text controls get their own section with a composer, short text the
// Sound section, everything else the Music section. YuE2 notes (ABC) are drawn as a 32 px Notes lane (melody dashes at
// pitch height, chords above) and edited as text; an edited ABC goes back as values.notes with stages "song".
// Every action is one /music/gen route, each also an agent tool (continuo_music_gen_*).
import { usePluginEvent } from "../shared/api/plugin-events.js";
import { useCallback, useEffect, useRef, useState } from "../shared/util/react.js";
import { FwButton, FwSection, FwSeg, FwTabs } from "../shared/ui/primitives/slider.js";
import { FwIcon } from "../shared/ui/icons.js";
import { cn } from "@hermes/plugin-sdk";
import { HISTORY_ROW_CSS, HistoryRow } from "../shared/ui/components/history-row.js";
import { jsx, jsxs } from "react/jsx-runtime";
import { SoundWave } from "../media/view/media-sound.js";
import { mediaStreamUrl } from "../shared/ui/thumbnails/media-stream-url.js";
import { AudioTakeStopButton } from './audio-take-stop.js';
import { generateMusic, listMusicTakes, stopAudioTake } from "./voice-api.js";

const MUSIC_TAKES_MAX = 4 // the backend's limit per request (routes/music/generate_1.py _MUSIC_GEN_TAKES_MAX)
const LONG_TEXT = 600 // a text control this long or longer is a section of its own (prompt, style, lyrics, notes)
const clock = s => { const v = Math.max(0, Number(s) || 0); const m = Math.floor(v / 60); return `${m}:${(v - m * 60).toFixed(3).padStart(6, '0')}` }
const minus = n => String(n).replace('-', '−')
const stateWord = { waiting: 'Waiting', running: 'Running', ready: 'Ready', failed: 'Failed', cancelled: 'Cancelled' }

// --- ABC (the notes YuE2 writes and sings) -----------------------------------------------------------------------------
const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
const fraction = (text, fallback) => { const m = /^\s*(\d+)\s*\/\s*(\d+)/.exec(String(text || '')); return m && Number(m[2]) ? Number(m[1]) / Number(m[2]) : fallback }
// w18-acre item 3 (Logic: bar ruler, arrangement and chord tracks over the regions): the plan is read per voice. The
// first voice YuE2 writes is the vocal melody with the chords; its bar lines give the bars, `% name` comments the
// sections, `Z n` rests whole bars. Other voices (the instrument line) only count towards nothing shown.
/** The melody (time, length, MIDI pitch), chords (where they change), bars, sections and header facts of one ABC tune. Times in seconds. */
function abcNotes(abc) {
  const head = {}, voices = [], lines = []
  for (const raw of String(abc || '').split(/\r?\n/)) {
    const comment = /^\s*%\s*([A-Za-z][\w -]*)\s*$/.exec(raw)
    if (comment) { lines.push({ section: comment[1].trim() }); continue }
    const line = raw.replace(/%.*$/, '')
    const m = /^([A-Za-z]):(.*)$/.exec(line.trim())
    if (m && !/^\s*[|"[]/.test(line)) {
      if (m[1] === 'V') { const id = m[2].trim().split(/\s+/)[0]; if (!voices.includes(id)) voices.push(id); lines.push({ voice: id }) } else if (!(m[1] in head)) head[m[1]] = m[2].trim()
    } else if (line.trim()) lines.push({ body: line })
  }
  const unit = fraction(head.L, 1 / 8)
  const q = /(?:(\d+\s*\/\s*\d+)\s*=\s*)?(\d+(?:\.\d+)?)\s*$/.exec(head.Q || '')
  const bpm = q ? Number(q[2]) : 120
  const beat = q && q[1] ? fraction(q[1], 1 / 4) : 1 / 4
  const unitSec = unit / beat * 60 / bpm
  const meterFrac = fraction(head.M === 'C' ? '4/4' : head.M, 1)
  const barSec = meterFrac / beat * 60 / bpm
  const lead = voices[0] || ''
  const notes = [], chords = [], bars = [0], sections = []
  let t = 0, voice = lead, chordCount = 0, last = ''
  const re = /"([^"]*)"|!([^!]*)!|\[[A-Za-z]:[^\]]*\]|Z(\d*)|(\|+\]?|:\|\]?|\|:)|([_^=]*)([A-Ga-gxz])([,']*)(\d*)(\/*)(\d*)/g
  for (const item of lines) {
    if (item.voice !== undefined) { voice = item.voice; continue }
    if (item.section !== undefined) { const name = item.section.charAt(0).toUpperCase() + item.section.slice(1), prev = sections[sections.length - 1]; if (!prev || prev.name !== name || Math.abs(prev.t - t) > 1e-6) sections.push({ t, name }); continue }
    if (voice !== lead) continue
    let m
    re.lastIndex = 0
    while ((m = re.exec(item.body))) {
      if (m[1] !== undefined) { if (!/^[_^<>@]/.test(m[1])) { chordCount += 1; if (m[1] !== last) chords.push({ t, name: m[1] }); last = m[1] } continue }
      if (m[3] !== undefined) { const n = Math.max(1, Number(m[3]) || 1); for (let i = 0; i < n; i += 1) { t += barSec; bars.push(t) } continue }
      if (m[4] !== undefined) { if (t - bars[bars.length - 1] > 1e-6) bars.push(t); continue }
      if (!m[6]) continue
      const num = m[8] ? Number(m[8]) : 1
      const den = m[9] ? (m[10] ? Number(m[10]) : 2 ** m[9].length) : 1
      const d = num / den * unitSec
      if (!/[zx]/.test(m[6])) {
        const upper = m[6] === m[6].toUpperCase()
        let midi = (upper ? 60 : 72) + STEP[m[6].toUpperCase()]
        for (const c of m[7]) midi += c === ',' ? -12 : 12
        for (const c of m[5]) midi += c === '^' ? 1 : c === '_' ? -1 : 0
        notes.push({ t, d, midi })
      }
      t += d
    }
  }
  if (bars.length > 1 && t - bars[bars.length - 1] < 1e-6) bars.pop()
  return { notes, chords, chordCount, bars, barSec, sections, total: t, key: head.K || '', bpm: q ? bpm : null, meter: head.M || '' }
}
/** The plan with one header field set (K: or Q:), the rest untouched. */
function abcSet(abc, field, value) {
  const lines = String(abc || '').split('\n')
  const at = lines.findIndex(l => new RegExp(`^${field}:`).test(l.trim()))
  if (at >= 0) lines[at] = `${field}:${value}`
  else { const k = lines.findIndex(l => /^K:/.test(l.trim())); lines.splice(k >= 0 ? k : lines.length, 0, `${field}:${value}`) }
  return lines.join('\n')
}
const ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
/** ABC key (\"Bb\", \"Dm\", \"Ebmaj\", \"F#min\") as words (\"Bb major\", \"D minor\"). */
const keyWords = k => { const m = /^\s*([A-G][b#]?)\s*(m(?:in(?:or)?)?|maj(?:or)?)?/.exec(String(k || '')); return m ? `${m[1]} ${m[2] && /^m(in|$)/.test(m[2]) ? 'minor' : 'major'}` : String(k || '') }
const keyAbc = words => { const [root, mode] = String(words).split(' '); return mode === 'minor' ? `${root}m` : root }
const KEY_CHOICES = [...ROOTS.map(r => `${r} major`), ...ROOTS.map(r => `${r} minor`)]

const textW = s => String(s).length * 7 + 8 // label width at 12 px tabular, for the fit rule
/** The plan lanes over the takes (DESIGN Time view: event lanes 22 px, curve lane 32 px, numbers only on the Bars lane,
 * a number every 2^n-th bar so labels keep >= 28 px; a chord label only where it changes and where it fits). */
function PlanLanes({ plan, scale, laneW, hide = new Set() }) {
  const px = s => (s / scale) * laneW
  const pct = s => `${(s / scale) * 100}%`
  const inside = s => s < scale - 1e-6
  let every = 1
  while (plan.barSec > 0 && px(plan.barSec * every) < 28) every *= 2
  const bars = plan.bars.map((t, i) => ({ t, n: i + 1 })).filter(b => inside(b.t) && (b.n - 1) % every === 0 && px(scale - b.t) >= 20)
  const secs = plan.sections.filter(s => inside(s.t)).map((s, i, all) => ({ ...s, end: Math.min(scale, i + 1 < all.length ? all[i + 1].t : Math.max(plan.total, s.t)) }))
  const chords = []
  for (const c of plan.chords) {
    if (!inside(c.t)) continue
    const prev = chords[chords.length - 1]
    if (prev && (px(c.t) < px(prev.t) + textW(prev.name) || c.name === prev.name)) continue
    if (px(scale - c.t) < textW(c.name)) continue
    chords.push(c)
  }
  const pitches = plan.notes.map(n => n.midi)
  const lo = Math.min(...pitches), hi = Math.max(...pitches)
  const y = midi => (hi === lo ? 50 : 100 - ((midi - lo) / (hi - lo)) * 100)
  const head = (name, title) => jsx('span', { className: 'mus-head', title, children: jsx('b', { children: name }) })
  return [
    hide.has('bars') ? null : jsxs('div', { className: 'mus-row is-event', 'data-testid': 'mus-bars-lane', children: [head('Bars', `Bars · ${plan.meter || '4/4'} · every ${every === 1 ? 'bar' : `${every} bars`}`), jsx('span', { className: 'mus-lane', children: bars.map(b => jsx('span', { className: 'mus-bar', 'data-x': b.t, style: { left: pct(b.t) }, children: String(b.n) }, b.n)) })] }, 'bars'),
    secs.length && !hide.has('sections') ? jsxs('div', { className: 'mus-row is-event', 'data-testid': 'mus-sections-lane', children: [head('Sections', 'Sections of the note plan'), jsx('span', { className: 'mus-lane', children: secs.map((s, i) => jsx('span', { className: 'mus-secb', 'data-x': s.t, title: `${s.name} · ${clock(s.t)}`, style: { left: pct(s.t), width: pct(s.end - s.t) }, children: s.name }, i)) })] }, 'secs') : null,
    hide.has('notes') ? null : jsxs('div', { className: 'mus-row is-notes', 'data-testid': 'mus-notes-lane', children: [
      head('Notes', `Notes · ${[keyWords(plan.key), plan.bpm ? `${plan.bpm} BPM` : '', plan.meter].filter(Boolean).join(' · ')}`),
      jsxs('span', { className: 'mus-lane', children: [
        ...chords.map((c, i) => jsx('span', { className: 'mus-chord', 'data-x': c.t, style: { left: pct(c.t) }, children: c.name }, `c${i}`)),
        ...plan.notes.filter(n => inside(n.t)).map((n, i) => jsx('span', { className: 'mus-note', 'data-midi': n.midi, style: { left: pct(n.t), width: `${Math.max(0.2, (n.d / scale) * 100 - 0.15)}%`, top: `calc(16px + ${y(n.midi) * 0.12}px)` } }, `n${i}`))
      ] })
    ] }, 'notes')
  ]
}

/** One take lane: head (name + duration, or its state), the wave on the shared time, loudness caption in the lane.
 * w18-acre2 (owner review, board 2d): the selected take keeps the sound colour (selection is the row's neutral fill);
 * the caption is the loudness alone, the peak goes into its tooltip. A notes-only take (YuE2 stage 1) draws its melody
 * as the Notes lane's dashes across its row (Logic: a MIDI region shows its notes), head "Take n · Notes", meta "Notes only". */
function TakeLane({ take, index, scale, ownerScope, selected, onSelect, onPlay, onStop }) {
  const ready = take.state === 'ready'
  const stoppable = onStop && (take.state === 'waiting' || take.state === 'running')
  const pct = Math.round((Number(take.progress) || 0) * 100)
  const lufs = take.loudness && Number.isFinite(Number(take.loudness.integrated_lufs)) ? `${minus(Number(take.loudness.integrated_lufs).toFixed(1))} LUFS` : ''
  const peak = take.peak != null ? `peak ${Number(take.peak).toFixed(2)}` : ''
  const width = ready && take.seconds ? Math.min(100, (take.seconds / scale) * 100) : 100
  const notesOnly = ready && !take.seconds && Boolean(take.notes)
  const plan = notesOnly ? abcNotes(take.notes) : null
  const name = notesOnly ? `Take ${index + 1} · Notes` : `Take ${index + 1}`
  // Board 2c/2d: a take's length in the head is seconds with one decimal ("30.0 s"); the clock format is the transport's.
  const sub = notesOnly ? null : ready ? jsx('span', { 'data-testid': 'mus-take-dur', children: `${Number(take.seconds).toFixed(1)} s` }) : jsx('span', { children: take.state === 'running' ? `Running ${pct} %` : stateWord[take.state] || take.state })
  let dashes = []
  if (plan && plan.notes.length) {
    const pitches = plan.notes.map(n => n.midi), lo = Math.min(...pitches), hi = Math.max(...pitches)
    const y = midi => (hi === lo ? 50 : 100 - ((midi - lo) / (hi - lo)) * 100)
    dashes = plan.notes.filter(n => n.t < scale - 1e-6).map((n, i) => jsx('span', { className: 'mus-note', 'data-midi': n.midi, style: { left: `${(n.t / scale) * 100}%`, width: `${Math.max(0.2, (n.d / scale) * 100 - 0.15)}%`, top: `calc(20px + ${y(n.midi) * 0.24}px)` } }, `n${i}`))
  }
  return jsxs('div', {
    className: cn('mus-row', selected && 'is-selected', take.state === 'failed' && 'is-failed', notesOnly && 'is-notes-take'), role: stoppable ? 'group' : 'button', tabIndex: 0,
    'data-testid': 'mus-take', 'data-state': take.state, 'data-id': take.take_id, 'data-selected': selected ? 'true' : 'false',
    onClick: () => onSelect(take), onDoubleClick: () => ready && onPlay(take),
    onKeyDown: e => { if (e.key === 'Enter') onSelect(take); if (e.key === ' ' && ready) { e.preventDefault(); onPlay(take) } },
    children: [
      jsxs('span', { className: 'mus-head', 'data-testid': 'mus-take-head', title: [take.error || (notesOnly ? `${name} · ${plan.notes.length} notes` : ready ? `Take ${index + 1} · ${clock(take.seconds)}` : stateWord[take.state]), ...(take.warnings || []).map(w => w.message)].filter(Boolean).join(' · '), children: [jsx('b', { children: name }), sub] }),
      jsxs('span', { className: 'mus-lane', children: [
        ready && take.studio_job_id ? jsx('span', { style: { position: 'absolute', left: 0, top: 0, bottom: 0, width: `${width}%` }, children: jsx(SoundWave, { source: { owner_scope: ownerScope, studio_job_id: take.studio_job_id }, testid: 'mus-take-wave' }) }) : null,
        ...dashes,
        stoppable ? jsx('span', { className: 'mus-stop', children: jsx(AudioTakeStopButton, { index, stop: () => onStop(take) }) }) : null,
        take.state === 'running' ? jsx('span', { className: 'mus-fill', style: { width: `${pct}%` } }) : null,
        jsx('span', { className: 'mus-cap', 'data-testid': 'mus-take-cap', title: ready && !notesOnly ? [lufs, peak].filter(Boolean).join(' · ') || undefined : undefined, children: notesOnly ? 'Notes only' : ready ? lufs : '' })
      ] })
    ]
  })
}

const controlValue = (control, values) => (Object.prototype.hasOwnProperty.call(values, control.id) ? values[control.id] : control.default)
const words = text => String(text || '').trim().split(/\s+/).filter(Boolean).length

// w18-acre item 2 (AUD-079; Logic / Suno panels: a length carries its unit, a tempo is BPM): the unit a control's
// number is written in, by its id (model-agnostic: every target that names a length in seconds or a tempo).
const UNIT = { length: 's', max_length: 's', bpm: 'BPM', seconds: 's', duration: 's' }
const MODEL_DEFAULT = { length: 'Model length' } // 0 = the model chooses (YuE2 length 0)
/** A number with its unit and − / + inside the frame (DESIGN Field: unit and steppers inside). */
function NumField({ id, control, value, onChange, label = control.label, testid }) {
  const auto = MODEL_DEFAULT[control.id] && Number(value) === 0 && control.min === 0
  const step = control.step || 1
  const clamp = n => Math.min(control.max ?? Infinity, Math.max(control.min ?? -Infinity, control.kind === 'integer' ? Math.round(n) : Number(n.toFixed(4))))
  const nudge = d => onChange(clamp((Number(value) || 0) + d))
  return jsxs('span', { className: 'fw-num mus-num', 'data-testid': testid, children: [
    // 0 = the model chooses: the field reads "Model" (the header says "Model length"), without a unit.
    jsx('input', { id, inputMode: 'decimal', 'aria-label': label, title: auto ? `${label} · ${MODEL_DEFAULT[control.id]}` : label, value: auto ? '' : String(value), placeholder: auto ? 'Model' : undefined,
      onChange: e => { const t = e.target.value.trim(); if (t === '' && MODEL_DEFAULT[control.id] && control.min === 0) { onChange(0); return } const n = Number(t.replace(',', '.')); if (t !== '' && Number.isFinite(n)) onChange(clamp(n)) } }, 'i'),
    UNIT[control.id] && !auto ? jsx('span', { className: 'fw-num-u', 'aria-hidden': 'true', children: UNIT[control.id] }, 'u') : null,
    jsx('button', { type: 'button', tabIndex: -1, 'aria-label': `Lower ${label}`, title: `Lower ${label}`, onClick: () => nudge(-step), children: jsx(FwIcon, { name: 'minus' }) }, 'm'),
    jsx('button', { type: 'button', tabIndex: -1, 'aria-label': `Raise ${label}`, title: `Raise ${label}`, onClick: () => nudge(step), children: jsx(FwIcon, { name: 'plus' }) }, 'p')
  ] })
}
/** A control's value as the header shows it: unit, words, never a raw 0 or id. */
const shownValue = (c, v) => (c.kind === 'boolean' ? (v ? c.label : '') : MODEL_DEFAULT[c.id] && Number(v) === 0 ? MODEL_DEFAULT[c.id] : v === '' || v == null ? '' : UNIT[c.id] ? `${minus(v)} ${UNIT[c.id]}` : String(v))
// The stage words name the target's own text control for its notes ("Notes", "Score"); never a model name.
const stageWords = (noun = 'Notes') => ({ both: `${noun}, then song`, notes: `${noun} only`, song: `Song from the ${noun.toLowerCase()}` })
const median = list => { const s = list.slice().sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null }
const clockShort = v => { const t = Math.max(0, Math.round(Number(v) || 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}` }

/** One control row (68 px label column), drawn from the control's kind. Double-click on the label resets it. */
// w41-audio F9: a value outside what the model was trained on stays allowed; the row's tooltip names it as a fact.
const BAR_SECONDS = (bars, bpm) => (Number(bars) * 4 * 60) / Number(bpm)
function trainedNote(control, values, controls) {
  const value = controlValue(control, values)
  if (control.trained_min != null && (value < control.trained_min || value > control.trained_max)) return `${value} is outside the trained ${control.trained_min}–${control.trained_max} ${UNIT[control.id] || ''}`.trim()
  if (control.trained_seconds != null) {
    const bpm = controls.find(c => c.id === 'bpm')
    const seconds = bpm ? BAR_SECONDS(value, controlValue(bpm, values)) : 0
    if (seconds > control.trained_seconds + 1e-6) return `${value} bars last ${(Math.floor(seconds * 10) / 10).toFixed(1)} s, longer than the trained ${control.trained_seconds} s`
  }
  return ''
}
function ControlRow({ control, values, onChange, onReset, missing = false, controls = [], stageNames = stageWords() }) {
  const value = controlValue(control, values)
  const id = `mus-in-${control.id}`
  const fact = [trainedNote(control, values, controls), control.hint || ''].filter(Boolean).join(' · ')
  const label = jsx('label', { htmlFor: id, title: [`${control.label} · double-click resets`, fact].filter(Boolean).join(' · '), onDoubleClick: () => onReset(control.id), children: control.label })
  let field
  if (control.kind === 'boolean') {
    field = jsx(FwSeg, { label: control.label, value: value ? 'on' : 'off', onChange: v => onChange(control.id, v === 'on'), options: [{ id: 'off', label: 'Off' }, { id: 'on', label: 'On' }] })
  } else if (control.kind === 'choice') {
    const opts = control.options || []
    field = jsx('select', { id, className: 'fw-select', 'aria-label': control.label, value: String(value), onChange: e => { const hit = opts.find(o => String(o) === e.target.value); onChange(control.id, hit === undefined ? e.target.value : hit) },
      children: opts.map(o => jsx('option', { value: String(o), children: o === '' ? 'Any' : control.id === 'stages' && stageNames[o] ? stageNames[o] : String(o) }, String(o))) })
  } else if (control.kind === 'text') {
    // w18-acre2: a missing short text (Foundation-1 Instrument) carries the same mark as Style and Prompt (AUD-081).
    field = jsx('input', { id, className: 'aud-in', type: 'text', value, maxLength: control.max_chars, 'aria-invalid': missing ? 'true' : undefined, onChange: e => onChange(control.id, e.target.value) })
  } else {
    field = NumField({ id, control, value, onChange: v => onChange(control.id, v) })
  }
  return jsxs('div', { className: 'mus-prow', 'data-testid': `mus-ctl-${control.id}`, children: [label, field] })
}

// w35-ui item 1 (critic run 3 #1, P1): the composer's draft (Style, Lyrics, every value per model) outlives the view:
// Create -> Edit -> Create unmounts MusicCreate, so the draft is kept per project (owner scope) for the session.
const MUSIC_DRAFTS = new Map()
function MusicCreate({ target, modelRow, projectRef, ownerScope, lead, visible = true, zoom = 1, toolRow = null }) {
  const [valuesBy, setValuesBy0] = useState(() => MUSIC_DRAFTS.get(ownerScope || '') || {})
  const setValuesBy = change => setValuesBy0(all => { const next = typeof change === 'function' ? change(all) : change; MUSIC_DRAFTS.set(ownerScope || '', next); return next })
  useEffect(() => { setValuesBy0(MUSIC_DRAFTS.get(ownerScope || '') || {}) }, [ownerScope])
  const values = valuesBy[target.id] || {}
  const setValues = change => setValuesBy(all => ({ ...all, [target.id]: change(all[target.id] || {}) }))
  const [count, setCount] = useState(1)
  const [takes, setTakes] = useState([])
  const [focusId, setFocusId] = useState('')
  const [tab, setTab] = useState('settings')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [playing, setPlaying] = useState({ id: '', at: 0, all: false })
  const [loop, setLoop] = useState(false)
  const [editAbc, setEditAbc] = useState(false)
  const [stagesOpen, setStagesOpen] = useState(false)
  // w18-acre2 (board 2d): Style, Lyrics and Notes collapse by their caret, as Stages does.
  const [shut, setShut] = useState({})
  // Controls with a `group` (a model's sampling values) form their own sections, collapsed until opened.
  const [openGroups, setOpenGroups] = useState({})
  const [hideLanes, setHideLanes] = useState(() => new Set())
  const audio = useRef(null)
  // The lane column's width in px: the plan lanes thin bar numbers and chord labels by pixels (DESIGN grid thinning).
  const sheetRef = useRef(null)
  const [laneW, setLaneW] = useState(0)
  useEffect(() => {
    const node = sheetRef.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    const measure = () => setLaneW(Math.max(0, node.clientWidth - 88))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(node)
    return () => ro.disconnect()
  }, [Boolean(visible)])

  const refresh = useCallback(async () => {
    if (!projectRef) { setTakes([]); return }
    try { setTakes(await listMusicTakes(projectRef)) } catch (error) { setNote(error.message) }
  }, [projectRef && projectRef.project_id])
  useEffect(() => { if (visible) void refresh() }, [refresh, visible])
  const active = takes.some(t => t.state === 'waiting' || t.state === 'running')
  useEffect(() => {
    if (!active || !visible) return undefined
    const timer = setInterval(() => { void refresh() }, 1500)
    return () => clearInterval(timer)
  }, [active, visible, refresh])
  usePluginEvent('media.changed', payload => { if (!payload || !payload.owner_scope || payload.owner_scope === ownerScope) void refresh() })

  const stopTake = async take => {
    setNote('')
    try {
      const answer = await stopAudioTake('music', projectRef, take.take_id)
      if (answer.state !== 'cancelled' || !answer.engine_stopped) setNote(answer.message)
    } catch (error) { setNote(error.message) }
    await refresh()
  }

  const mine = takes.filter(t => t.target_id === target.id)
  const ready = mine.filter(t => t.state === 'ready')
  const focused = mine.find(t => t.take_id === focusId) || ready[ready.length - 1] || mine[mine.length - 1] || null
  const scale = Math.max(1, ...mine.map(t => Number(t.seconds) || Number(t.expected_seconds) || 0))
  const controls = Array.isArray(target.controls) ? target.controls : []
  const hasNotes = controls.some(c => c.id === 'notes' && c.kind === 'text' && c.max_chars >= LONG_TEXT)
  const words4 = stageWords((controls.find(c => c.id === 'notes') || {}).label || 'Notes')
  const takeNotes = (focused && focused.notes) || ((mine.filter(t => t.notes).slice(-1)[0] || {}).notes) || ''
  const notesText = Object.prototype.hasOwnProperty.call(values, 'notes') ? values.notes : takeNotes
  // A text a take writes back (`take_text`, e.g. a plan) shows the focused or last take's until edited.
  const takeText = id => (id === 'notes' ? takeNotes : String((focused && focused[id]) || ((mine.filter(t => t[id]).slice(-1)[0] || {})[id]) || ''))
  const shownText = id => (Object.prototype.hasOwnProperty.call(values, id) ? String(values[id] ?? '') : takeText(id))

  // --- playback: one element, To start · Play/Pause · Play all takes in turn · Loop ------------------------------------
  const stop = () => { if (audio.current) audio.current.pause(); audio.current = null; setPlaying({ id: '', at: 0, all: false }) }
  useEffect(() => stop, [])
  useEffect(() => { if (!visible) stop() }, [visible])
  useEffect(() => { if (audio.current) audio.current.loop = loop && !playing.all }, [loop, playing.all])
  const play = (take, then = null) => {
    if (!take || !take.file) return
    stop()
    const el = new Audio(mediaStreamUrl(take.file))
    el.loop = loop && !then
    audio.current = el
    el.addEventListener('timeupdate', () => setPlaying(p => ({ ...p, at: el.currentTime })))
    el.addEventListener('ended', () => { if (then) then(); else stop() })
    setPlaying({ id: take.take_id, at: 0, all: Boolean(then) })
    el.play().catch(() => { setNote('The take could not be played.'); stop() })
  }
  const toggle = () => { if (playing.id) stop(); else if (focused && focused.state === 'ready') play(focused) }
  const playAll = () => {
    if (playing.all) { stop(); return }
    const list = ready.slice()
    const next = i => { if (i >= list.length) { stop(); return } setFocusId(list[i].take_id); play(list[i], () => next(i + 1)) }
    next(0)
  }
  const toStart = () => { if (audio.current) audio.current.currentTime = 0; setPlaying(p => ({ ...p, at: 0 })) }

  // --- generate ------------------------------------------------------------------------------------------------------
  const missing = controls.find(c => c.kind === 'text' && c.required && !String(controlValue(c, values) || '').trim())
  const health = target.health || {}
  const why = !projectRef ? 'No project open' : health.ready === false ? (health.reasons || [])[0] || 'The model is not ready' : missing ? `${missing.label} is empty` : ''
  // Footer (board 2d): where it runs and about how long one take takes on this model (median of its finished takes).
  const took = median(ready.map(t => Number(t.took_seconds)).filter(n => n > 0))
  const generate = async () => {
    if (why || busy) return
    setBusy(true); setNote('')
    try {
      // The song sings the notes the Notes section shows (the last take's, or the edited ones): a song stage without
      // values.notes would be refused notes_required, so the shown notes go with it.
      const stage = controls.some(c => c.id === 'stages') ? String(controlValue(controls.find(c => c.id === 'stages'), values)) : ''
      let payload = hasNotes && stage === 'song' && !Object.prototype.hasOwnProperty.call(values, 'notes') && notesText.trim() ? { ...values, notes: notesText } : values
      // The song from the shown take texts (the plan the shown score was written on) unless edited.
      for (const c of controls) if (c.take_text && c.id !== 'notes' && stage === 'song' && !Object.prototype.hasOwnProperty.call(payload, c.id) && takeText(c.id).trim()) payload = { ...payload, [c.id]: takeText(c.id) }
      const out = await generateMusic(projectRef, target.id, payload, count)
      const first = out && Array.isArray(out.takes) && out.takes[0]
      if (first) setFocusId(first.take_id)
      await refresh()
    } catch (error) { setNote(error.message) } finally { setBusy(false) }
  }
  useEffect(() => {
    if (!visible) return undefined
    const key = e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void generate() } }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const setValue = (id, v) => setValues(current => ({ ...current, [id]: v }))
  const resetValue = id => setValues(current => { const next = { ...current }; delete next[id]; return next })
  // Edited notes are sung as they stand: values.notes with stages "song" (charta decision on the two YuE2 stages).
  const editNotes = text => setValues(current => ({ ...current, notes: text, ...(controls.some(c => c.id === 'stages') ? { stages: text.trim() ? 'song' : 'both' } : {}) }))
  const rewriteNotes = () => setValues(current => { const next = { ...current }; delete next.notes; delete next.stages; return next })

  // --- centre: ruler, Notes lane, take lanes ---------------------------------------------------------------------------
  const step = scale > 60 ? 10 : scale > 20 ? 5 : scale > 8 ? 2 : 1
  const ticks = []
  for (let t = 0; t <= scale + 1e-6; t += step) ticks.push(jsx('span', { className: 'mus-tick', style: { left: `${(t / scale) * 100}%` }, children: `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}` }, t))
  const plan = hasNotes && notesText.trim() ? abcNotes(notesText) : null
  const sheet = jsxs('div', { className: 'mus-sheet', 'data-testid': 'mus-sheet', ref: sheetRef, 'data-zoom': zoom, style: zoom > 1 ? { width: `${zoom * 100}%` } : undefined, children: [
    jsxs('div', { className: 'mus-ruler', children: [jsx('span', {}), jsx('span', { className: 'mus-ticks', 'data-testid': 'mus-ruler', children: ticks })] }),
    ...(plan && laneW ? PlanLanes({ plan, scale, laneW, hide: hideLanes }) : []),
    ...mine.map((take, i) => jsx(TakeLane, { take, index: i, scale, ownerScope, selected: focused === take, onSelect: t => setFocusId(t.take_id), onPlay: play, onStop: projectRef ? stopTake : null }, take.take_id))
  ] })

  // --- inspector -----------------------------------------------------------------------------------------------------
  const long = controls.filter(c => c.kind === 'text' && c.max_chars >= LONG_TEXT)
  const sound = controls.filter(c => c.kind === 'text' && c.max_chars < LONG_TEXT)
  const stagesCtl = controls.find(c => c.id === 'stages' && c.kind === 'choice')
  const music = controls.filter(c => c.kind !== 'text' && c !== stagesCtl && !c.group)
  const groups = [...new Set(controls.filter(c => c.group).map(c => c.group))]
  const parsed = plan
  const notesFrom = (() => { const t = focused && focused.notes ? focused : mine.filter(x => x.notes).slice(-1)[0]; return t ? `${target.engine_label || target.label} · seed ${t.seed}` : '' })()
  const edited = Object.prototype.hasOwnProperty.call(values, 'notes')
  const fieldRow = (label, child, key) => jsxs('div', { className: 'fw-prow', children: [jsx('span', { className: 'fw-lbl', children: label }), jsx('div', { className: 'fw-pctl', children: child })] }, key || label)
  // w18-acre item 2 (AUD-078, board 2d): the notes YuE2 wrote as fields; Key and Tempo write K: and Q: of the plan
  // (the song then sings the edited plan, stages "song"); the raw ABC only under "Edit notes".
  const notesBody = () => {
    const keys = parsed ? [...new Set([keyWords(parsed.key), ...KEY_CHOICES])] : KEY_CHOICES
    const rows = parsed ? [
      fieldRow('Key', jsx('select', { className: 'fw-select', 'aria-label': 'Key of the notes', title: 'Key of the notes', 'data-testid': 'mus-notes-key', value: keyWords(parsed.key), onChange: e => editNotes(abcSet(notesText, 'K', keyAbc(e.target.value))), children: keys.map(k => jsx('option', { value: k, children: k }, k)) })),
      fieldRow('Tempo', NumField({ id: 'mus-notes-tempo-in', control: { id: 'bpm', label: 'Tempo', kind: 'integer', min: 20, max: 300, step: 1 }, label: 'Tempo', testid: 'mus-notes-tempo', value: parsed.bpm || 120,
        onChange: n => editNotes(abcSet(notesText, 'Q', /=/.test((/^Q:(.*)$/m.exec(notesText) || [])[1] || '') ? (/^Q:(.*)$/m.exec(notesText)[1].trim()).replace(/[\d.]+\s*$/, String(n)) : `1/4=${n}`)) })),
      fieldRow('Meter', jsx('span', { className: 'aud-v', children: parsed.meter || '4/4' })),
      fieldRow('Notes', jsx('span', { className: 'aud-v', children: `${parsed.notes.length} notes · ${parsed.chordCount} chords` })),
      // w18-acre2: one line (no wrap at 1600 / 1456); a narrow inspector truncates it, the tooltip holds it whole.
      fieldRow('From', jsxs('span', { className: 'aud-v mus-lock', title: edited ? 'Edited by you' : `${notesFrom || '—'} · written by the model`, children: [jsx('span', { className: 'mus-lock-t', children: edited ? 'Edited' : notesFrom || '—' }, 't'), jsx(FwIcon, { name: 'lock' }, 'l')] }))
    ] : []
    return jsxs('div', { className: 'mus-sec-b', 'data-testid': 'mus-ctl-notes', children: [
      ...rows,
      jsx(FwButton, { variant: 'ghost', className: 'mus-edit', 'aria-pressed': editAbc, 'data-testid': 'mus-edit-notes', title: 'Edit the notes as ABC', onClick: () => setEditAbc(v => !v), children: 'Edit notes' }),
      editAbc ? jsx('textarea', { className: 'aud-ta mus-ta', rows: 8, 'aria-label': 'Notes (ABC)', value: notesText, maxLength: (controls.find(c => c.id === 'notes') || {}).max_chars, spellCheck: false, onChange: e => editNotes(e.target.value) }) : null
    ] })
  }
  const longSection = c => {
    const isNotes = c.id === 'notes' && hasNotes
    if (c.take_text && !isNotes) return takeTextSection(c)
    const text = isNotes ? notesText : String(controlValue(c, values) || '')
    const isMissing = missing === c
    const value = isNotes ? (parsed ? [parsed.key, parsed.bpm ? `${parsed.bpm} BPM` : '', parsed.meter].filter(Boolean).join(' · ') : '') : c.id === 'lyrics' ? `${text.split('\n').filter(l => l.trim()).length} lines` : `${words(text)} words`
    return jsx(FwSection, { id: c.id, title: c.label, icon: isNotes ? 'music' : c.id === 'lyrics' ? 'focus-text' : 'pencil', open: !shut[c.id], onToggle: () => setShut(o => ({ ...o, [c.id]: !o[c.id] })), value, testid: `mus-sec-${c.id}`,
      action: isNotes && edited ? jsx(FwButton, { variant: 'ghost', icon: 'restore', 'aria-label': 'Write the notes again', title: 'Write the notes again', onClick: rewriteNotes }) : null,
      children: isNotes ? notesBody() : jsx('div', { className: 'mus-sec-b', 'data-testid': `mus-ctl-${c.id}`, 'data-missing': isMissing ? 'true' : undefined, children: jsx('textarea', { className: 'aud-ta mus-ta', rows: c.id === 'lyrics' ? 8 : 4, 'aria-label': c.label, 'aria-invalid': isMissing ? 'true' : undefined, value: text, maxLength: c.max_chars,
        spellCheck: true, onChange: e => setValue(c.id, e.target.value) }) }) }, c.id)
  }
  // A take's own text (the plan), editable; the restore action drops the edit and shows the take's again.
  function takeTextSection(c) {
    const text = shownText(c.id)
    const edited = Object.prototype.hasOwnProperty.call(values, c.id)
    const lines = text.split('\n').filter(l => l.trim()).length
    return jsx(FwSection, { id: c.id, title: c.label, icon: 'pencil', open: !shut[c.id], onToggle: () => setShut(o => ({ ...o, [c.id]: !o[c.id] })), testid: `mus-sec-${c.id}`,
      value: edited ? 'Edited' : lines ? `${lines} lines` : '',
      action: edited ? jsx(FwButton, { variant: 'ghost', icon: 'restore', 'aria-label': `Use the take's ${c.label.toLowerCase()}`, title: `Use the take's ${c.label.toLowerCase()}`, onClick: () => resetValue(c.id) }) : null,
      children: jsx('div', { className: 'mus-sec-b', 'data-testid': `mus-ctl-${c.id}`, children: jsx('textarea', { className: 'aud-ta mus-ta', rows: Math.min(10, Math.max(4, text.split('\n').length + 1)), 'aria-label': c.label, value: text, maxLength: c.max_chars,
        placeholder: 'Written by the model', spellCheck: false, onChange: e => setValue(c.id, e.target.value) }) }) }, c.id)
  }
  const slug = name => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const groupSection = name => {
    const list = controls.filter(c => c.group === name)
    const changed = list.filter(c => Object.prototype.hasOwnProperty.call(values, c.id) && values[c.id] !== c.default)
    return jsx(FwSection, { id: `grp-${slug(name)}`, title: name, icon: 'sliders', open: Boolean(openGroups[name]), onToggle: () => setOpenGroups(o => ({ ...o, [name]: !o[name] })),
      testid: `mus-sec-${slug(name)}`, value: changed.length ? 'Edited' : 'Default', valueTestid: `mus-sec-${slug(name)}-value`, changed: changed.length > 0, resetLabel: `Reset ${name}`,
      onReset: () => setValues(current => { const next = { ...current }; for (const c of list) delete next[c.id]; return next }),
      children: jsx('div', { className: 'mus-sec-b', children: list.map(c => jsx(ControlRow, { control: c, values, onChange: setValue, onReset: resetValue, controls }, c.id)) }) }, `grp-${name}`)
  }
  // Header value: the length, key and tempo as written (\"30 s · 96 BPM\", \"D minor · 100 BPM\"), never raw values.
  const headline = list => { const pick = ['length', 'key', 'bpm'].map(id => list.find(c => c.id === id)).filter(Boolean).map(c => shownValue(c, controlValue(c, values))).filter(Boolean).slice(0, 2); return pick.length ? pick.join(' · ') : list.slice(0, 1).map(c => shownValue(c, controlValue(c, values))).filter(Boolean).join('') }
  const rowSection = (id, title, list, icon) => (list.length ? jsx(FwSection, { id, title, icon, fixed: true, testid: `mus-sec-${id}`, value: id === 'sound' ? list.slice(0, 1).map(c => String(controlValue(c, values) || '')).filter(Boolean).join('') : headline(list),
    children: jsx('div', { className: 'mus-sec-b', 'data-missing': list.includes(missing) ? 'true' : undefined, children: list.map(c => jsx(ControlRow, { control: c, values, onChange: setValue, onReset: resetValue, missing: missing === c, controls }, c.id)) }) }, id) : null)
  const stagesSection = stagesCtl ? jsx(FwSection, { id: 'stages', title: 'Stages', icon: 'layers', open: stagesOpen, onToggle: () => setStagesOpen(o => !o), testid: 'mus-sec-stages', summary: words4[controlValue(stagesCtl, values)] || String(controlValue(stagesCtl, values)),
    children: jsx('div', { className: 'mus-sec-b', children: jsx(ControlRow, { control: stagesCtl, values, onChange: setValue, onReset: resetValue, stageNames: words4 }) }) }, 'stages') : null
  const settings = jsxs('div', { children: [modelRow, ...long.map(longSection), rowSection('sound', 'Sound', sound, 'music'), stagesSection, rowSection('music', 'Music', music, 'grid'), ...groups.map(groupSection)] })
  const kv = (k, v) => [jsx('span', { children: k }, `k${k}`), jsx('span', { children: v }, `v${k}`)]
  const takeTab = !focused ? jsx('div', { className: 'aud-empty' }) : jsx(FwSection, { id: 'take', title: `Take ${mine.indexOf(focused) + 1}`, fixed: true, value: focused.seconds ? clock(focused.seconds) : stateWord[focused.state], testid: 'mus-take-detail',
    children: jsxs('div', { className: 'mus-kv', 'data-testid': 'mus-take-kv', children: [
      ...kv('State', focused.state === 'running' ? `Running ${Math.round((focused.progress || 0) * 100)} %` : stateWord[focused.state] || focused.state),
      ...kv('Model', target.engine_label || target.label), ...kv('Seed', String(focused.seed ?? '')),
      ...kv('Length', focused.seconds ? clock(focused.seconds) : '—'),
      // A model that ends the song itself: the ceiling asked; the format the file holds.
      ...(focused.max_seconds ? kv('Max length', clock(focused.max_seconds)) : []),
      ...(focused.sample_rate ? kv('Format', `${Number(focused.sample_rate) / 1000} kHz · ${focused.channels === 2 ? 'stereo' : focused.channels === 1 ? 'mono' : `${focused.channels} channels`}`) : []),
      ...kv('Peak', focused.peak != null ? Number(focused.peak).toFixed(3) : '—'),
      ...kv('Clipped', focused.clipped_samples != null ? String(focused.clipped_samples) : '—'),
      ...kv('Loudness', focused.loudness && focused.loudness.integrated_lufs != null ? `${minus(focused.loudness.integrated_lufs)} LUFS` : '—'),
      ...kv('Took', focused.took_seconds ? `${Math.round(focused.took_seconds)} s` : '—'), ...kv('By', focused.by === 'hermes' ? 'Hermes' : 'You'),
      ...(focused.error ? kv('Why', focused.error) : [])
    ] }) })
  // w33-design GEM-231: the shared History row (Hermes' mark / the artist's icon).
  const historyTab = jsx('ol', { className: 'aud-hist fw-hist', 'data-testid': 'mus-history', children: mine.slice().reverse().map(t => jsx(HistoryRow, { by: t.by === 'hermes' ? 'hermes' : 'artist', what: `Take ${mine.indexOf(t) + 1} · ${stateWord[t.state] || t.state}${t.seed != null ? ` · seed ${t.seed}` : ''}`, at: '', className: 'aud-hist-r' }, t.take_id)) })
  const next = mine.length + 1

  return jsxs('div', { className: 'mus-create', 'data-testid': 'mus-create', 'data-target': target.id, children: [
    jsxs('div', { className: 'aud-main', children: [
      jsxs('div', { className: 'aud-head', children: [lead, jsx('span', { className: 'aud-status', 'data-testid': 'mus-status', children: `${mine.length} take${mine.length === 1 ? '' : 's'}` })] }),
      toolRow ? toolRow(plan ? [{ id: 'bars', name: 'Bars' }, { id: 'sections', name: 'Sections' }, { id: 'notes', name: 'Notes' }].map(l => ({ ...l, shown: !hideLanes.has(l.id), toggle: () => setHideLanes(h => { const n = new Set(h); if (n.has(l.id)) n.delete(l.id); else n.add(l.id); return n }) })) : []) : null,
      jsx('div', { className: 'aud-body', children: sheet }),
      jsxs('div', { className: 'mus-tp', 'data-testid': 'mus-transport', children: [
        jsx('span', { className: 'mus-tp-clock', 'data-testid': 'mus-clock', children: clock(playing.at) }),
        jsxs('span', { className: 'mus-tp-btns', children: [
          jsx(FwButton, { variant: 'ghost', icon: 'to-start', 'aria-label': 'To start', title: 'To start (Home)', onClick: toStart }),
          jsx(FwButton, { variant: 'ghost', icon: playing.id && !playing.all ? 'pause' : 'play', 'aria-label': playing.id && !playing.all ? 'Pause' : 'Play', title: 'Play/Pause (Space)', disabled: !focused || focused.state !== 'ready', disabledReason: !focused ? 'Play · No take selected' : focused.state !== 'ready' ? 'Play · The take is not finished' : '', onClick: toggle }),
          jsx(FwButton, { variant: 'ghost', icon: 'layers', 'aria-label': 'Play all takes in turn', 'aria-pressed': playing.all, title: 'Play all takes in turn', disabled: !ready.length, disabledReason: ready.length ? '' : 'Play all takes · No finished take', onClick: playAll }),
          jsx(FwButton, { variant: 'ghost', icon: 'loop', 'aria-label': 'Loop', 'aria-pressed': loop, title: 'Loop (L)', onClick: () => setLoop(v => !v) })
        ] }),
        jsx('span', { className: 'mus-tp-total', 'data-testid': 'mus-total', title: 'Total length', children: clock(scale) })
      ] })
    ] }),
    jsxs('aside', { className: 'aud-insp', 'data-testid': 'aud-insp', children: [
      jsx(FwTabs, { label: 'Inspector', value: tab, onChange: setTab, tabTestid: 'mus-tab-', tabs: [{ id: 'settings', label: 'Settings' }, { id: 'take', label: 'Take' }, { id: 'history', label: 'History' }] }),
      jsx('div', { className: 'aud-insp-b', children: tab === 'settings' ? settings : tab === 'take' ? takeTab : historyTab }),
      jsxs('div', { className: 'aud-foot', children: [
        note ? jsx('span', { className: 'aud-note', 'data-testid': 'mus-note', role: 'status', children: note }) : null,
        // w18-acre item 2 (AUD-081, board 2d): place and time always; a missing input is marked on its field and named
        // in Generate's tooltip, never as a footer sentence.
        jsxs('span', { className: 'aud-foot-i', 'data-testid': 'mus-time-line', children: [jsx('span', { children: ['Local', took ? `about ${clockShort(took)}` : '', active ? `${takes.filter(t => t.state === 'waiting').length} waiting` : ''].filter(Boolean).join(' · ') }), jsx('span', { 'data-testid': 'mus-next-takes', children: count > 1 ? `Takes ${next}–${next + count - 1}` : `Take ${next}` })] }),
        jsxs('div', { className: 'mus-gen', children: [
          jsx(FwButton, { variant: 'primary', large: true, disabled: Boolean(why) || busy, disabledReason: why ? `Generate · ${why}` : busy ? 'Generate · Sending the takes' : '', onClick: generate, 'data-testid': 'mus-generate', title: why ? `Generate · ${why}` : `Generate ${count === 1 ? 'one take' : `${count} takes`} (Ctrl+Enter)`, children: 'Generate' }),
          jsx('select', { className: 'fw-select', 'aria-label': 'Takes per run', title: 'Takes per run', 'data-testid': 'mus-count', value: String(count), onChange: e => setCount(Number(e.target.value)),
            children: Array.from({ length: MUSIC_TAKES_MAX }, (_, i) => jsx('option', { value: String(i + 1), children: `× ${i + 1}` }, i)) })
        ] })
      ] })
    ] })
  ] })
}

export { MusicCreate, abcNotes }
