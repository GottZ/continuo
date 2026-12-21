// Audio page, Create (lane w3-audio, board E15 Create half): speak one line. Rebuilt on the Continuo frame from the
// fs-voice reference (ebbddcf): a line selector (Line n · Character), a seconds ruler, the line's words, the takes
// stacked on the same time (comping: selected = bar left, kept = flag, running = fills with its %, waiting = flat),
// a drop zone, a transport with "All takes", and an inspector Settings | Take | History. Every action is one
// /voice route, each also an agent tool (continuo_voice_*); keep and stars are the take's Media marks.
import { usePluginEvent } from "../shared/api/plugin-events.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "../shared/util/react.js";
import { FwButton, FwSection, FwSeg, FwSelect, FwTabs } from "../shared/ui/primitives/slider.js";
import { FW_CSS } from "../shared/ui/theme.js";
import { cn, useValue } from "@hermes/plugin-sdk";
import { $shootContext } from "../shared/api/state.js";
import { HISTORY_ROW_CSS, HistoryRow } from "../shared/ui/components/history-row.js";
import { jsx, jsxs } from "react/jsx-runtime";
import { DROP_NO_PATH, droppedFiles, pickPaths, parentPath, pathsFromDrop } from "../shared/util/paths/is-url.js";
import { SOUND_CSS, SoundWave } from "../media/view/media-sound.js";
import { useMediaMarks, writeMediaMarks } from "../media/feed/media-marks.js";
import { imageOwnerScope } from "../image/builder-model/status-poll-limit.js";
import { AUDIO_CSS } from "./audio-css.js";
import { MusicCreate } from "./music-create.js";
import { AudioTakeStopButton } from './audio-take-stop.js';
import { MUSIC_CREATE_CSS } from "./music-create-css.js";
// w18-acre2 (owner decision Q3): the Audio Edit tool row, imported read-only; Create shows its View group only.
import { AUDIO_TOOLROW_CSS, AudioToolRow } from "../music/view/audio-tool-row.js";
import { readMusicTargets } from "./voice-api.js";
import { EMPTY_STATE, addHistory, generateLine, importTake, importVoices, readHistory, readTakeWords, recutTake, joinDirection, listTakes, matchLevel, stopAudioTake, newLineId, newVoiceId, readVoiceState, readVoiceTargets, setTake, splitDirection, takeSoundUrl, takeToCut, transcribeVoice, voiceProjectRef, writeVoiceState } from "./voice-api.js";

const SECTION_TITLE = { delivery: 'Delivery', pauses: 'Pauses', performance: 'Performance' }
// w18-amapc item 5 (AUD-142; board 2c: every section head has its icon): Delivery sliders, Pauses clock; Performance (not
// on the board) the wave of the take it shapes.
const SECTION_ICON = { delivery: 'sliders', pauses: 'clock', performance: 'wave' }
// The backend refuses a line without a character, so a line made before any character exists stores this name; the
// page treats it as "no character" (bar "Line 1", an empty Character field with the placeholder), never as a name.
const NO_CHARACTER = 'Character'
const CREATE_MODEL = new Map() // w35-ui item 1: the Create model per owner scope for the session
const charOf = l => (l && l.character && l.character !== NO_CHARACTER ? l.character : '')
const ZOOMS = [1, 2, 4, 8]
const SOUND_EXT = ['wav', 'mp3', 'flac', 'ogg', 'opus', 'm4a', 'aac']
const SOUND_FILTER = [{ name: 'Sound', extensions: SOUND_EXT }]
const clock = s => { const v = Math.max(0, Number(s) || 0); const m = Math.floor(v / 60); return `${m}:${(v - m * 60).toFixed(3).padStart(6, '0')}` }
const lufsText = l => (l && Number.isFinite(Number(l.integrated_lufs)) ? `${Number(l.integrated_lufs).toFixed(1)} LUFS` : '')
const gainText = g => (Number(g) ? `${Number(g) > 0 ? '+' : ''}${Number(g).toFixed(1)} dB` : '')
const takeStateText = { waiting: 'Waiting', running: 'Running', ready: 'Ready', failed: 'Failed', cancelled: 'Cancelled' }
const hhmm = t => { const d = new Date((Number(t) || 0) * 1000); return Number(t) ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '' }

/** The words of a line as the artist wrote them; {cue:x} shown as a cue. */
// w36-disabled GEM-204: the reason an action waits, from the running action itself.
const BUSY_WHY = { cut: 'Adding to the cut', generate: 'Sending the takes', import: 'Importing voices', match: 'Matching levels', record: 'Recording', recut: 'Re-cutting', takewords: 'Reading the words', words: 'Reading the words' }
const busyReason = (busy, word) => (busy ? `${word} · ${BUSY_WHY[busy] || 'Working'}` : '')

function lineWords(text) {
  return String(text || '').split(/(\{cue:[a-z]+\})/).flatMap(part => {
    const cue = /^\{cue:([a-z]+)\}$/.exec(part)
    return cue ? [{ cue: cue[1] }] : part.split(/\s+/).filter(Boolean).map(word => ({ word }))
  })
}

const controlValue = (control, values) => (Object.prototype.hasOwnProperty.call(values, control.id) ? values[control.id] : control.default)

/** One engine control (only what the engine has). Double-click on the label resets it. */
function ControlField({ control, values, onChange, onReset }) {
  const value = controlValue(control, values)
  const reset = { title: `${control.label} · double-click resets to ${control.default}`, onDoubleClick: () => onReset(control.id) }
  if (control.kind === 'boolean') {
    return jsxs('label', { className: 'aud-check', ...reset, children: [jsx('input', { type: 'checkbox', checked: Boolean(value), 'data-testid': `aud-ctl-${control.id}`, onChange: e => onChange(control.id, e.target.checked) }), control.label] })
  }
  if (control.kind === 'choice' && Array.isArray(control.options)) {
    // w41-audio F17: an optional choice ("" = not set, e.g. OmniVoice voice traits) reads "Any" when empty.
    return jsxs('div', { className: 'aud-f aud-f-row', 'data-testid': `aud-ctl-${control.id}`, children: [jsx('label', { ...reset, children: control.label }), jsx(FwSelect, { label: control.label, value: String(value), options: control.options.map(String), labels: { '': 'Any' }, onChange: v => onChange(control.id, v) })] })
  }
  return jsxs('div', { className: 'aud-f aud-f-row', children: [
    jsx('label', { htmlFor: `aud-ctl-${control.id}`, ...reset, children: control.label }),
    jsx('input', { id: `aud-ctl-${control.id}`, className: 'aud-in', type: 'number', 'data-testid': `aud-ctl-${control.id}`, min: control.min, max: control.max, step: control.step || (control.kind === 'integer' ? 1 : 0.05), value,
      onChange: e => { const n = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(n)) onChange(control.id, control.kind === 'integer' ? Math.round(n) : n) } })
  ] })
}

/** One take row: label, the waveform on the shared time, its facts. */
function TakeRow({ take, index, scale, gridStep, ownerScope, marks, selected, onSelect, onPlay, onStop, playing }) {
  const ready = take.state === 'ready'
  const stoppable = onStop && Boolean(take.studio_job_id || take.request_id) && (take.state === 'waiting' || take.state === 'running')
  const width = ready && take.seconds ? Math.min(100, (take.seconds / scale) * 100) : 100
  const kept = Boolean(take.kept || (marks[take.studio_job_id] && marks[take.studio_job_id].kept))
  const pct = Math.round((take.progress || 0) * 100)
  const lane = take.state === 'waiting'
    ? jsx('span', { className: 'aud-wait' })
    : take.state === 'running'
      ? jsxs('span', { className: 'aud-run', children: [jsx('span', { className: 'aud-fill', style: { width: `${pct}%` } }), jsx('span', { className: 'aud-pct', 'data-testid': 'aud-take-pct', children: `${pct} %` })] })
      : ready
        ? jsx('span', { style: { position: 'absolute', left: 0, top: 0, bottom: 0, width: `${width}%` }, children: jsx(SoundWave, { source: { owner_scope: ownerScope, studio_job_id: take.studio_job_id }, testid: 'aud-take-wave' }) })
        : null
  return jsxs('div', {
    className: cn('aud-row', 'is-take', selected && 'is-selected', take.state === 'failed' && 'is-failed'),
    role: stoppable ? 'group' : 'button', tabIndex: 0, 'data-testid': 'aud-take', 'data-state': take.state, 'data-selected': selected ? 'true' : 'false', 'data-kept': kept ? 'true' : 'false', 'data-id': take.studio_job_id || take.request_id || '',
    title: take.error || (ready ? `Take ${index + 1} · click selects, double-click or Space plays` : undefined),
    onClick: () => onSelect(take), onDoubleClick: () => ready && onPlay(take),
    onKeyDown: e => { if (e.key === 'Enter') onSelect(take); if (e.key === ' ' && ready) { e.preventDefault(); onPlay(take) } },
    children: [
      jsxs('span', { className: 'aud-lbl', children: [`Take ${index + 1}`, kept ? jsx('span', { className: 'aud-flag', 'aria-label': 'Kept', title: 'Kept', children: '⚑' }) : null, playing ? jsx('span', { 'aria-label': 'Playing', children: '▸' }) : null] }),
      jsxs('span', { className: 'aud-lane', children: [jsx('span', { className: 'aud-grid', style: { '--aud-step': `${(gridStep / scale) * 100}%` } }), lane] }),
      jsxs('span', { className: 'aud-facts', 'data-testid': 'aud-take-facts', children: [
        ready ? jsx('b', { children: `${Number(take.seconds || 0).toFixed(1)} s` }) : jsx('b', { children: takeStateText[take.state] || take.state }),
        ready ? jsx('span', { children: lufsText(take.loudness) }) : null,
        stoppable ? jsx(AudioTakeStopButton, { index, stop: () => onStop(take) }) : ready ? jsx('span', { children: gainText(take.gain_db) || `seed ${take.seed}` }) : take.state === 'failed' ? jsx('span', { className: 'aud-err', children: 'see Take' }) : jsx('span', { children: `seed ${take.seed}` })
      ] })
    ]
  })
}

/** The character's voice as rows (board 2c): Character · From (Clip | Text | Seed) · Voice · Clip · Words. */
function VoiceRows({ voice, voices, character, hasLine, characters, busy, missing, onBind, onEdit, onDescribe, onCharacter, onImport, onReadWords }) {
  const [from, setFrom] = useState(voice ? (voice.source === 'description' ? 'description' : 'clip') : 'clip')
  useEffect(() => { if (voice) setFrom(f => (f === 'seed' ? f : voice.source === 'description' ? 'description' : 'clip')) }, [voice && voice.id])
  const choices = voices.filter(v => from === 'seed' || v.source === from)
  return jsxs('div', { className: 'aud-sec-b', 'data-testid': 'aud-voice', children: [
    prow('Character', [jsx('input', { className: 'aud-in', 'aria-label': 'Character', 'data-testid': 'aud-character', placeholder: 'Character', readOnly: !hasLine, 'aria-disabled': hasLine ? undefined : 'true', title: hasLine ? 'Character of this line' : 'Character · No line', defaultValue: character, key: character, list: 'aud-characters', onBlur: e => { const v = e.target.value.trim(); if (v && v !== character) onCharacter(v.slice(0, 60)) } }, 'i'),
      jsx('datalist', { id: 'aud-characters', children: characters.map(c => jsx('option', { value: c }, c)) }, 'd')]),
    prow('From', jsx(FwSeg, { label: 'From', testid: 'aud-voice-source', value: from, onChange: setFrom, fill: true, options: [{ id: 'clip', label: 'Clip', title: 'Clone from a clip' }, { id: 'description', label: 'Text', title: 'Describe the voice' }, { id: 'seed', label: 'Seed', title: 'Voice from a seed' }].map(o => ({ ...o, attrs: { className: 'fw-seg-b' } })) })),
    prow('Voice', jsx('select', { className: 'fw-select', 'aria-label': 'Voice', 'data-testid': 'aud-voice-select', 'aria-invalid': missing === 'voice' ? 'true' : undefined, title: 'Voice', value: voice && choices.includes(voice) ? voice.id : '', onChange: e => e.target.value && onBind(e.target.value),
      children: [jsx('option', { value: '', children: '—' }, ''), ...choices.map(v => jsx('option', { value: v.id, children: v.name }, v.id))] }), { missing: missing === 'voice' }),
    from === 'clip' ? prow('Clip', jsx('span', { className: 'aud-v', 'data-testid': 'aud-voice-clip', title: voice && voice.clip ? voice.clip.name : '', children: voice && voice.source === 'clip' && voice.clip ? `${voice.clip.name}${voice.clip.out ? ` · ${voice.clip.in}–${voice.clip.out} s` : ''}` : '—' })) : null,
    from === 'clip' ? prow('Words', [
      voice && voice.source === 'clip' ? jsx('textarea', { className: 'aud-ta aud-ta-s', 'aria-label': 'Words of the clip', 'data-testid': 'aud-voice-words', 'aria-invalid': missing === 'words' ? 'true' : undefined, key: voice.id + voice.words, defaultValue: voice.words, onBlur: e => { if (e.target.value !== voice.words) onEdit(voice.id, { words: e.target.value.slice(0, 4000) }) } }, 't') : null,
      jsxs('div', { className: 'aud-words-act', children: [
        jsx(FwButton, { variant: 'secondary', disabled: Boolean(busy) || !voice || voice.source !== 'clip', disabledReason: busy ? busyReason(busy, 'Read words') : !voice ? 'Read words · No voice for this character' : voice.source !== 'clip' ? 'Read words · The voice has no clip' : '', onClick: onReadWords, 'data-testid': 'aud-read-words', title: 'Read the words of the clip (local)', children: 'Read words' }),
        jsx(FwButton, { variant: 'ghost', icon: 'folder', disabled: Boolean(busy), disabledReason: busyReason(busy, 'Import voices'), onClick: onImport, 'data-testid': 'aud-import', 'aria-label': 'Import voices…', title: 'Import voices…' })] }, 'a')
    ], { top: true, missing: missing === 'words' }) : null,
    // w35-ui item A (critic run 3, OmniVoice Design): Text always has its description field. Without a description voice
    // for this character, a typed description makes one and casts it (one /voice/state/write); 400 characters as stored.
    from === 'description' ? prow('Text', voice && voice.source === 'description'
      ? jsx('textarea', { className: 'aud-ta aud-ta-s', 'aria-label': 'Description', 'data-testid': 'aud-voice-description', key: voice.id, defaultValue: voice.description, maxLength: 400, onBlur: e => { const v = e.target.value.slice(0, 400); if (v.trim() && v !== voice.description) onEdit(voice.id, { description: v }) } })
      : jsx('textarea', { className: 'aud-ta aud-ta-s', 'aria-label': 'Description', 'data-testid': 'aud-voice-description', key: 'new-' + character, defaultValue: '', maxLength: 400, readOnly: !character, 'aria-disabled': character ? undefined : 'true', placeholder: character ? 'Describe the voice' : '', title: character ? `Describe the voice of ${character}` : 'Description · No character', onBlur: e => { const v = e.target.value.trim(); if (v && character) onDescribe(v.slice(0, 400)) } }), { top: true }) : null,
    from === 'seed' && voice ? prow('Seed', jsx('input', { id: 'aud-voice-seed', className: 'aud-in', type: 'number', 'aria-label': 'Seed', 'data-testid': 'aud-voice-seed', title: 'Seed of this voice', key: voice.id + String(voice.seed), defaultValue: voice.seed ?? '', onBlur: e => { const n = e.target.value === '' ? null : Math.round(Number(e.target.value)); if (n === null || Number.isFinite(n)) onEdit(voice.id, { seed: n }) } })) : null
  ] })
}

// w18-acre (board 2c, kit D2.s2c1): the words a line speaks (direction and cues not counted), for the Text header.
const spokenWords = text => lineWords(text).filter(w => w.word).length
/** One inspector row on the Tafel 4 grammar (68 px label column, control fills the rest); `missing` marks the field
 * that keeps Generate off (the mark is the reason, never a footer sentence). */
const prow = (label, children, { key, missing = false, top = false, testid } = {}) => jsxs('div', { className: cn('fw-prow', top && 'fw-prow-2'), 'data-missing': missing ? 'true' : undefined, 'data-testid': testid, children: [jsx('span', { className: 'fw-lbl', children: label }), jsx('div', { className: 'fw-pctl', children })] }, key || label)

const clockShort = v => { const t = Math.max(0, Math.round(Number(v) || 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}` }

function AudioCreate({ visible = true, project: given = null, lead = null }) {
  // The open project as the frame holds it (the same context Media and Cut read).
  const context = useValue($shootContext)
  const project = (context && context.project) || given
  // Narrow below 720 px of its own width (the 496 pane, a docked Media column at 1024): one column.
  const rootRef = useRef(null)
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const node = rootRef.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(entries => setNarrow((entries[0] ? entries[0].contentRect.width : node.clientWidth) < 720))
    ro.observe(node)
    return () => ro.disconnect()
  }, [])
  const ownerScope = imageOwnerScope(project)
  const ref = useMemo(() => voiceProjectRef(project), [project && project.project_id, project && project.directory])
  const [state, setState] = useState(EMPTY_STATE)
  const [targets, setTargets] = useState([])
  // w17-acre: the local music targets (/music/gen/targets) share the one Model select (Tafel 2d: Voice · Local | Music · Local).
  const [musicTargets, setMusicTargets] = useState([])
  const [filesOpen, setFilesOpen] = useState(false)
  const [lineId, setLineId] = useState('')
  // w35-ui item 1 (critic run 3 #1): the chosen model outlives Create -> Edit -> Create (the view unmounts), per project
  const [targetId, setTargetId0] = useState(() => CREATE_MODEL.get(ownerScope || '') || '')
  const setTargetId = id => { CREATE_MODEL.set(ownerScope || '', id); setTargetId0(id) }
  const [values, setValues] = useState({})
  const [count, setCount] = useState(3)
  const [takes, setTakes] = useState([])
  const [tab, setTab] = useState('settings')
  const [focusTake, setFocusTake] = useState('')
  const [open, setOpen] = useState({ text: true, voice: true, delivery: false, pauses: false, performance: false })
  const [zoom, setZoom] = useState(1)
  const [hideWords, setHideWords] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const busyWhy = word => busyReason(busy, word)
  const [draft, setDraft] = useState(null)
  const [dropOver, setDropOver] = useState(false)
  const [history, setHistory] = useState([])
  const [playing, setPlaying] = useState({ id: '', at: 0, length: 0, all: false })
  const audio = useRef(null)
  const [loopOn, setLoopOn] = useState(false)
  useEffect(() => { if (audio.current) audio.current.loop = loopOn && !playing.all }, [loopOn, playing.all])
  const marks = useMediaMarks(ownerScope)
  const markItems = (marks && marks.items) || {}
  // History (E15): kept with the project (/voice/history, you and Hermes); the backend adds its own lines (recording, re-cut).
  const log = text => { setHistory(h => [{ who: 'You', text, at: Date.now() / 1000 }, ...h].slice(0, 60)); if (ref) void addHistory(ref, text) }
  const [kept, setKept] = useState([])
  const reloadHistory = useCallback(async () => { if (!ref) { setKept([]); return } try { setKept(await readHistory(ref)) } catch { setKept([]) } }, [ref])

  const reload = useCallback(async () => {
    if (!ref) return
    try { setState(await readVoiceState(ref)) } catch (error) { setNote(error.message) }
  }, [ref])
  useEffect(() => { setState(EMPTY_STATE); setTakes([]); setLineId(''); setHistory([]); if (ref && visible) { void reload(); void reloadHistory() } }, [ref && ref.project_id, visible && 'v'])
  useEffect(() => { if (visible && !targets.length) readVoiceTargets().then(setTargets, error => setNote(error.message)) }, [visible])
  useEffect(() => { if (visible && !musicTargets.length) readMusicTargets().then(setMusicTargets, error => setNote(error.message)) }, [visible])
  useEffect(() => { if (!lineId && state.lines.length) setLineId(state.lines[0].id) }, [state.lines.length])

  const line = state.lines.find(item => item.id === lineId) || null
  // Without a line the Voice section shows the character a new line would get (the first one cast).
  const charName = line ? charOf(line) : (Object.keys(state.characters)[0] || '')
  const voiceId = charName ? state.characters[charName] : ''
  const voice = state.voices.find(item => item.id === voiceId) || null
  const usable = targets.filter(t => !voice || t.voice_from === voice.source)
  const target = usable.find(t => t.id === targetId) || usable[0] || null
  const musicTarget = musicTargets.find(t => t.id === targetId) || null
  // w35-ui item 1: a kept music model is not replaced while the music targets are still loading (remount after Edit)
  useEffect(() => { if (!musicTarget && target && target.id !== targetId && !(targetId && !musicTargets.length && !targets.some(t => t.id === targetId))) setTargetId(target.id) }, [target && target.id, musicTarget && musicTarget.id, musicTargets.length])

  // The takes of the line: polled while any is waiting or running; media.changed says one finished.
  const refreshTakes = useCallback(async () => {
    if (!ref || !lineId) { setTakes([]); return }
    try { setTakes(await listTakes(ref, lineId)) } catch (error) { setNote(error.message) }
  }, [ref, lineId])
  useEffect(() => { void refreshTakes() }, [refreshTakes])
  const active = takes.some(t => t.state === 'waiting' || t.state === 'running')
  useEffect(() => {
    if (!active || !visible) return undefined
    const timer = setInterval(() => { void refreshTakes() }, 1500)
    return () => clearInterval(timer)
  }, [active, visible, refreshTakes])
  usePluginEvent('media.changed', payload => { if (!payload || !payload.owner_scope || payload.owner_scope === ownerScope) void refreshTakes() })

  const stopTake = async take => {
    setNote('')
    try {
      const answer = await stopAudioTake('voice', ref, take.studio_job_id || take.request_id)
      if (answer.state !== 'cancelled' || !answer.engine_stopped) setNote(answer.message)
    } catch (error) { setNote(error.message) }
    await refreshTakes()
  }

  const save = async change => {
    if (!ref) return null
    try { const next = await writeVoiceState(ref, state, change); setState(next); return next } catch (error) {
      setNote(error.code === 'voice_state_conflict' ? 'Changed elsewhere; showing the latest' : error.message)
      await reload(); return null
    }
  }

  // --- lines, text, voices ------------------------------------------------------
  // w18-acre item 1 (ElevenLabs Studio / Descript: an empty document invites typing): a line starts from the bar's
  // "+" or from typing into Text while there is none; both are one /voice/state/write.
  const addLine = async (value = '') => {
    const character = Object.keys(state.characters)[0] || NO_CHARACTER
    const id = newLineId()
    const { direction, text } = splitDirection(value)
    const next = await save(body => ({ ...body, lines: [...body.lines, { id, character, text: text.slice(0, 2000), direction: direction.slice(0, 200) }] }))
    if (next) { setLineId(id); setTab('settings'); log(`Line ${next.lines.length} added`) }
  }
  const commitText = async value => {
    setDraft(null)
    if (!line) { if (String(value || '').trim()) await addLine(value); return }
    const { direction, text } = splitDirection(value)
    if (direction === line.direction && text === line.text) return
    await save(body => ({ ...body, lines: body.lines.map(item => (item.id === line.id ? { ...item, text: text.slice(0, 2000), direction: direction.slice(0, 200) } : item)) }))
  }
  const setCharacter = name => line && save(body => ({ ...body, lines: body.lines.map(item => (item.id === line.id ? { ...item, character: name } : item)) }))
  const bindVoice = id => charName && save(body => ({ ...body, characters: { ...body.characters, [charName]: id } }))
  const editVoice = (id, fields) => save(body => ({ ...body, voices: body.voices.map(item => (item.id === id ? { ...item, ...fields } : item)) }))
  // w35-ui item A: a description voice for the character (OmniVoice Design speaks from it), cast at once
  const describeVoice = text => charName && save(body => { const id = newVoiceId(); return { ...body, voices: [...body.voices, { id, name: charName.slice(0, 80), source: 'description', clip: null, words: '', description: text, seed: null, profile: {} }], characters: { ...body.characters, [charName]: id } } })
  const importClips = async paths => {
    if (!ref) return
    const chosen = paths && paths.length ? paths : await pickPaths({ filters: SOUND_FILTER, multiple: true, title: 'Choose reference voices' })
    if (!chosen.length) return
    setBusy('import'); setNote('Copying the clips and reading their words…')
    try {
      const roots = [...new Set(chosen.map(p => parentPath(p)).filter(Boolean))]
      const out = await importVoices(ref, chosen, roots)
      setNote(`${out.voices.length} voice${out.voices.length === 1 ? '' : 's'} added${out.errors.length ? ` · ${out.errors.length} skipped` : ''}`)
      log(`Imported ${out.voices.length} voice${out.voices.length === 1 ? '' : 's'}`)
      await reload()
    } catch (error) { setNote(error.message) } finally { setBusy('') }
  }
  const readWords = async () => {
    if (!voice) return
    setBusy('words'); setNote('Reading the clip’s words…')
    try { const out = await transcribeVoice(ref, voice.id); setNote(out.words ? 'Words read from the clip.' : out.message); await reload() } catch (error) { setNote(error.message) } finally { setBusy('') }
  }

  // --- generate x N ---------------------------------------------------------------
  const why = !ref ? 'No project open' : !line ? 'No line' : !line.text.trim() ? 'Line empty' : !voice ? (charName ? `No voice for ${charName}` : 'No character')
    : !target ? 'No local model speaks this kind of voice.' : target.health && target.health.ready === false ? (target.health.reasons || [])[0] || 'The model is not ready.'
      : target.words && target.words.required && !String(voice.words || '').trim() ? 'This model needs the exact words of the clip.' : ''
  // Which field carries the mark while Generate is off (board 2c: the reason is the marked field, not prose).
  const missingField = !ref ? '' : !line || !line.text.trim() ? 'text' : !voice ? 'voice' : !target || (target.health && target.health.ready === false) ? 'model' : why ? 'words' : ''
  const generate = async () => {
    if (why || busy) return
    setBusy('generate'); setNote('')
    try {
      const out = await generateLine(ref, line.id, target.id, count, values)
      if (out.warnings && out.warnings.length) setNote(out.warnings.join(' '))
      log(`Generate × ${count} · ${target.engine_label || target.label}`)
      await refreshTakes()
    } catch (error) { setNote(error.message) } finally { setBusy('') }
  }
  useEffect(() => {
    if (!visible) return undefined
    const key = e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void generate() } }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  // --- takes ------------------------------------------------------------------------
  const selectTake = async take => {
    setFocusTake(take.studio_job_id || take.request_id || '')
    if (take.state !== 'ready') return
    try { await setTake(ref, take.studio_job_id, { selected: true }); await refreshTakes() } catch (error) { setNote(error.message) }
  }
  const stop = () => { if (audio.current) { audio.current.pause(); if (audio.current.src) URL.revokeObjectURL(audio.current.src) } audio.current = null; setPlaying({ id: '', at: 0, length: 0, all: false }) }
  useEffect(() => stop, [])
  useEffect(() => { if (!visible) stop() }, [visible])
  const play = async (take, then = null) => {
    if (!then && playing.id === take.studio_job_id) { stop(); return }
    stop()
    try {
      const url = await takeSoundUrl(ref, take.studio_job_id)
      const el = new Audio(url)
      el.loop = loopOn && !then
      audio.current = el
      el.addEventListener('timeupdate', () => setPlaying(p => ({ ...p, at: el.currentTime, length: el.duration || take.seconds || 0 })))
      el.addEventListener('ended', () => { if (then) then(); else stop() })
      setPlaying({ id: take.studio_job_id, at: 0, length: take.seconds || 0, all: Boolean(then) })
      await el.play()
    } catch (error) { setNote(error.message || 'The take could not be played.'); stop() }
  }
  const ready = takes.filter(t => t.state === 'ready')
  // "All takes": every finished take of the line, one after another (comping by ear).
  const playAll = () => {
    if (playing.all) { stop(); return }
    const list = ready.slice()
    const next = i => { if (i >= list.length) { stop(); return } void play(list[i], () => next(i + 1)) }
    next(0)
  }
  const match = async reset => {
    if (!line) return
    setBusy('match')
    try { await matchLevel(ref, line.id, reset); await refreshTakes(); setNote(reset ? 'Gains reset to 0 dB.' : 'Takes matched to one level (gain only).'); log(reset ? 'Levels reset' : 'Match level') } catch (error) { setNote(error.message) } finally { setBusy('') }
  }
  const addToCut = async take => {
    setBusy('cut')
    try { await takeToCut(ref, take.studio_job_id); setNote('Added to the cut on Dialogue (A1).'); log(`Take ${takes.indexOf(take) + 1} added to Cut`) } catch (error) { setNote(error.message) } finally { setBusy('') }
  }
  const mark = (take, fields) => writeMediaMarks(ownerScope, [{ item_id: take.studio_job_id, ...fields }])
  // Use these settings: the take's model and seed back into Settings. Save as voice: the character's voice keeps the take's seed.
  const useSettings = take => { if (take.target_id) setTargetId(take.target_id); setValues(v => ({ ...v, seed: take.seed })); setTab('settings'); log(`Settings of take ${takes.indexOf(take) + 1}`) }
  const saveAsVoice = async take => { if (!voice) return; const next = await editVoice(voice.id, { seed: take.seed }); if (next) { setNote(`${voice.name} now starts from seed ${take.seed}.`); log(`Saved seed ${take.seed} as ${voice.name}`) } }
  // A dropped (or chosen) recording becomes a take of this line: /voice/take/import (agent tool continuo_voice_take_import).
  const addRecordings = async paths => {
    if (!ref || !line) return
    const chosen = paths && paths.length ? paths : await pickPaths({ filters: SOUND_FILTER, multiple: true, title: 'Choose recordings' })
    if (!chosen.length) return
    setBusy('record')
    let made = 0, last = ''
    for (const path of chosen) {
      try { const out = await importTake(ref, line.id, path, [parentPath(path)].filter(Boolean)); made += 1; last = out.studio_job_id } catch (error) { setNote(error.message) }
    }
    if (made) { setNote(`${made} recording${made === 1 ? '' : 's'} added as take${made === 1 ? '' : 's'}`); log(`Recording as take${made === 1 ? '' : 's'} (${made})`); setFocusTake(last) }
    setBusy(''); await refreshTakes()
  }
  // Re-cut pauses (E15 ⑭): the focused take's pauses set without re-speaking (a NEW take; the source stays).
  const [pauseMax, setPauseMax] = useState('')
  const [pauseEnd, setPauseEnd] = useState('')
  const recut = async take => {
    if (!take || !Array.isArray(take.words) || !take.words.length) return
    const maxPause = pauseMax === '' ? null : Number(pauseMax), endPause = pauseEnd === '' ? null : Number(pauseEnd)
    setBusy('recut')
    try {
      const out = await recutTake(ref, take.studio_job_id, { maxPause, endPause })
      const d = Math.round((out.seconds_before - out.seconds) * 100) / 100
      setNote(`New take · ${Math.abs(d).toFixed(2)} s ${d >= 0 ? 'shorter' : 'longer'}`); setFocusTake(out.studio_job_id); await refreshTakes(); await reloadHistory()
    } catch (error) { setNote(error.message) } finally { setBusy('') }
  }
  // Words on the time axis (E15 ⑩): the focused take's words with their times, read once by the local recognizer.
  const readWords4 = async take => {
    if (!take || take.state !== 'ready') return
    setBusy('takewords'); setNote('Reading the take’s words…')
    try { const out = await readTakeWords(ref, take.studio_job_id); setNote(out.words ? `${out.words.length} words placed on the time` : out.message); if (out.words) log(`Words of take ${takes.indexOf(take) + 1}`); await refreshTakes() } catch (error) { setNote(error.message) } finally { setBusy('') }
  }
  const onDrop = event => {
    event.preventDefault(); setDropOver(false)
    const paths = pathsFromDrop(event).filter(p => SOUND_EXT.includes(String(p).split('.').pop().toLowerCase()))
    if (!paths.length) { setNote(droppedFiles(event).length && !pathsFromDrop(event).length ? DROP_NO_PATH : 'No sound file (wav, mp3, flac, ogg, m4a)'); return }
    void addRecordings(paths)
  }

  const scale = Math.max(2, ...ready.map(t => Number(t.seconds) || 0))
  const selected = takes.find(t => t.selected) || null
  const focused = takes.find(t => (t.studio_job_id || t.request_id) === focusTake) || selected || ready[ready.length - 1] || null
  const running = takes.filter(t => t.state === 'running').length
  const waiting = takes.filter(t => t.state === 'waiting').length
  // Board 2c bar: "6 takes" (running and waiting show in their lanes).
  const status = line ? `${takes.length} take${takes.length === 1 ? '' : 's'}` : ''
  const characters = [...new Set([...Object.keys(state.characters), ...state.lines.map(l => l.character)])]

  // --- centre -----------------------------------------------------------------------------
  const ticks = []
  const step = scale > 8 ? 1 : 0.5
  for (let t = 0; t <= scale + 1e-6; t += step) ticks.push(jsx('span', { className: 'aud-tick', style: { left: `${(t / scale) * 100}%` }, children: jsx('span', { children: `${t.toFixed(1)} s` }) }, t))
  // The words lane: placed on the time of the focused take when it has timed words, else the line's words in order.
  const timed = focused && Array.isArray(focused.words) && focused.words.length ? focused.words : null
  const wordsRow = jsxs('div', { className: 'aud-row is-words', 'data-testid': 'aud-words', 'data-timed': timed ? 'true' : 'false', children: [
    jsx('span', { className: 'aud-lbl', title: timed ? `Words of take ${takes.indexOf(focused) + 1}` : 'Words of the line', children: timed ? `Words · ${takes.indexOf(focused) + 1}` : 'Words' }),
    timed
      ? jsx('span', { className: 'aud-words is-timed', children: timed.map((w, i) => jsx('span', { className: 'aud-word', 'data-start': w.start, 'data-end': w.end, title: `${w.w} · ${w.start.toFixed(2)}–${w.end.toFixed(2)} s`, style: { left: `${(w.start / scale) * 100}%`, width: `${(Math.max(0.05, w.end - w.start) / scale) * 100}%` }, children: w.w }, i)) })
      : jsx('span', { className: 'aud-words', children: lineWords(line ? line.text : '').map((w, i) => jsx('span', { className: w.cue ? 'aud-cue' : 'aud-word', children: w.cue ? `(${w.cue})` : w.word }, i)) }),
    focused && focused.state === 'ready' && !timed ? jsx(FwButton, { variant: 'ghost', disabled: Boolean(busy), disabledReason: busyWhy('Read words'), onClick: () => void readWords4(focused), 'data-testid': 'aud-take-words', title: 'Place the words of this take on the time (local recognizer)', children: busy === 'takewords' ? 'Reading…' : 'Read words' }) : jsx('span', {})
  ] })
  const drop = jsx('div', { className: cn('aud-drop', dropOver && 'is-over'), 'data-testid': 'aud-drop', role: 'button', tabIndex: 0, title: 'Add recording (Enter)', 'aria-label': 'Add recording', onKeyDown: e => { if (e.key === 'Enter') void addRecordings() }, onDoubleClick: () => void addRecordings(), onDragOver: e => { e.preventDefault(); setDropOver(true) }, onDragLeave: () => setDropOver(false), onDrop, children: busy === 'record' ? 'Adding the recording…' : dropOver ? 'Drop to add a take' : '' })
  const centre = !ref
    ? jsx('div', { className: 'aud-empty', 'data-testid': 'aud-no-project', children: null })
    : !line
      ? jsx('div', { className: 'aud-empty', 'data-testid': 'aud-no-line', children: null })
      : jsxs('div', { 'data-testid': 'aud-takes', 'data-zoom': zoom, style: zoom > 1 ? { width: `${zoom * 100}%` } : undefined, children: [
          jsxs('div', { className: 'aud-ruler', children: [jsx('span', {}), jsx('span', { className: 'aud-ticks', 'data-testid': 'aud-ruler', children: ticks }), jsx('span', {})] }),
          hideWords ? null : wordsRow,
          takes.map((take, i) => jsx(TakeRow, { take, index: i, scale, gridStep: step, ownerScope, marks: markItems, selected: Boolean(take.selected), onSelect: selectTake, onPlay: play, onStop: ref ? stopTake : null, playing: playing.id === take.studio_job_id }, take.studio_job_id || take.request_id)),
          takes.length ? null : jsx('div', { className: 'aud-empty', 'data-testid': 'aud-no-takes', children: null }),
          drop
        ] })

  // --- inspector ---------------------------------------------------------------------------
  const sections = target ? Object.keys(SECTION_TITLE).filter(id => target.controls.some(c => c.section === id)) : []
  const summary = id => target.controls.filter(c => c.section === id && !(c.kind === 'choice' && controlValue(c, values) === '')).slice(0, 2).map(c => { const v = controlValue(c, values); return c.kind === 'boolean' ? `${c.label} ${v ? 'on' : 'off'}` : `${c.label} ${v}` }).join(' · ')
  const setValue = (id, v) => setValues(current => ({ ...current, [id]: v }))
  const resetValue = id => setValues(current => { const next = { ...current }; delete next[id]; return next })
  const health = target && target.health
  // Re-cut pauses (E15 ⑭): Inside = longest pause between words, End = after the last word (empty = as the take has it).
  const timedTake = focused && focused.state === 'ready' && Array.isArray(focused.words) && focused.words.length > 1 ? focused : null
  const recutWhy = !timedTake ? 'No take with read words' : pauseMax === '' && pauseEnd === '' ? 'Inside and End empty' : ''
  // w18-amapc item 5 (AUD-142): Pauses reads its values in its head like Delivery and Performance (board 2c "Shorten · on").
  const pauseSummary = `Inside ${pauseMax === '' ? 'as is' : `${pauseMax} s`} · End ${pauseEnd === '' ? 'as is' : `${pauseEnd} s`}`
  const pauseField = (id, label, value, set, title) => jsxs('div', { className: 'aud-f aud-f-row', children: [
    jsx('label', { htmlFor: `aud-pause-${id}`, title: `${title} · double-click resets`, onDoubleClick: () => set(''), children: label }),
    jsx('input', { id: `aud-pause-${id}`, className: 'aud-in', type: 'number', min: 0, max: 10, step: 0.05, placeholder: 'as is', 'data-testid': `aud-pause-${id}`, value, onChange: e => set(e.target.value === '' ? '' : e.target.value) })] })
  const recutBox = jsxs('div', { className: 'aud-f', 'data-testid': 'aud-recut', children: [
    pauseField('max', 'Inside (s)', pauseMax, setPauseMax, 'Longest pause between words'),
    pauseField('end', 'End (s)', pauseEnd, setPauseEnd, 'Sound after the last word'),
    jsx(FwButton, { variant: 'secondary', disabled: Boolean(recutWhy) || Boolean(busy), disabledReason: recutWhy ? `Re-cut · ${recutWhy}` : busyWhy('Re-cut'), onClick: () => void recut(timedTake), 'data-testid': 'aud-recut-go', title: recutWhy || `Re-cut the pauses of take ${takes.indexOf(timedTake) + 1} (a new take; no re-speaking)`, children: busy === 'recut' ? 'Re-cutting…' : 'Re-cut pauses' })
  ] })
  // The one Model select (Tafel 2d modelSel): optgroups Voice · Local and Music · Local, then the Model files button.
  const modelSection = (current, music) => {
    const h = current && current.health
    const filesText = !h || h.ready === null ? 'Not checked' : h.ready ? 'Installed' : (h.reasons || []).join(' ')
    // w18-acre2 (board 2c/2d): a bare dropdown + folder, no "Model" heading; the files row only when files are missing
    // (or opened by the folder).
    return jsxs('section', { className: 'fw-sec aud-model-b', 'data-blk': 'model', 'data-testid': 'aud-sec-model', children: [
      jsxs('div', { className: 'mus-model', children: [
        jsx('select', { className: 'fw-select', 'aria-label': 'Model', 'data-testid': 'aud-model', 'aria-invalid': !music && missingField === 'model' ? 'true' : undefined, value: current ? current.id : '', onChange: e => { setTargetId(e.target.value); setValues({}) }, children: [
          jsx('optgroup', { label: 'Voice · Local', children: usable.map(t => jsx('option', { value: t.id, children: `${t.label} · Local` }, t.id)) }, 'v'),
          musicTargets.length ? jsx('optgroup', { label: 'Music · Local', children: musicTargets.map(t => jsx('option', { value: t.id, children: t.engine_label || t.label }, t.id)) }, 'm') : null
        ] }),
        jsx(FwButton, { variant: 'ghost', icon: 'folder', 'aria-label': 'Model files', 'aria-expanded': filesOpen, title: `Model files · ${filesText}`, 'data-testid': 'aud-model-files-btn', onClick: () => setFilesOpen(o => !o) })
      ] }),
      (h && h.ready === false) || filesOpen ? jsxs('div', { className: 'aud-kv', 'data-testid': 'aud-model-files', children: [jsx('span', { children: 'Model files' }), jsx('span', { className: h && h.ready === false ? 'aud-why' : '', 'data-testid': 'aud-model-why', children: filesText })] }) : null
    ] })
  }
  const settings = jsxs('div', { children: [
    modelSection(target, false),
    // w18-acre item 1 (board 2c): Text is always a composer (header "n words"); Voice is a section of rows
    // Character · From (Clip | Text | Seed) · Voice · Clip · Words, no popover.
    jsx(FwSection, { id: 'text', title: 'Text', icon: 'pencil', open: open.text, onToggle: () => setOpen(o => ({ ...o, text: !o.text })), testid: 'aud-sec-text', value: line && spokenWords(line.text) ? `${spokenWords(line.text)} words` : null, children: ref ? jsx('div', { className: 'aud-sec-b', 'data-missing': missingField === 'text' ? 'true' : undefined, children: jsx('textarea', { className: 'aud-ta', 'aria-label': 'Text with [direction]', 'data-testid': 'aud-text', 'aria-invalid': missingField === 'text' ? 'true' : undefined, value: draft !== null ? draft : line ? joinDirection(line) : '', placeholder: '[softer, to himself] The line…', onChange: e => setDraft(e.target.value), onBlur: e => void commitText(e.target.value) }) }) : null }),
    jsx(FwSection, { id: 'voice', title: 'Voice', icon: 'users', open: open.voice, onToggle: () => setOpen(o => ({ ...o, voice: !o.voice })), testid: 'aud-sec-voice', value: voice && charName ? `${charName} · ${voice.source === 'clip' ? 'Clip' : 'Text'}` : null, children: ref ? jsx(VoiceRows, { voice, voices: state.voices, character: charName, hasLine: Boolean(line), characters, busy, missing: missingField, onBind: id => void bindVoice(id), onEdit: (id, f) => void editVoice(id, f), onDescribe: text => void describeVoice(text), onCharacter: n => void setCharacter(n), onImport: () => void importClips(), onReadWords: readWords }) : null }),
    ...sections.map(id => jsx(FwSection, { id, title: SECTION_TITLE[id], icon: SECTION_ICON[id], testid: `aud-sec-${id}`, open: open[id], onToggle: () => setOpen(o => ({ ...o, [id]: !o[id] })), summary: id === 'pauses' ? [summary(id), pauseSummary].filter(Boolean).join(' · ') : summary(id),
      children: [...target.controls.filter(c => c.section === id).map(c => jsx(ControlField, { control: c, values, onChange: setValue, onReset: resetValue }, c.id)), id === 'pauses' ? recutBox : null] }, id)),
    sections.includes('pauses') ? null : jsx(FwSection, { id: 'pauses', title: 'Pauses', icon: SECTION_ICON.pauses, testid: 'aud-sec-pauses', open: open.pauses, onToggle: () => setOpen(o => ({ ...o, pauses: !o.pauses })), summary: pauseSummary, children: recutBox }, 'pauses-recut')
  ] })

  const focusedKept = focused && Boolean(focused.kept || (markItems[focused.studio_job_id] && markItems[focused.studio_job_id].kept))
  const focusedRating = focused ? Number(focused.rating || (markItems[focused.studio_job_id] && markItems[focused.studio_job_id].rating) || 0) : 0
  const focusedTarget = focused ? targets.find(t => t.id === focused.target_id) : null
  const takeTab = !focused ? jsx('div', { className: 'aud-empty' }) : jsx(FwSection, { id: 'take', title: `Take ${takes.indexOf(focused) + 1}${line ? ` · Line ${state.lines.indexOf(line) + 1}` : ''}${focused.seconds ? ` · ${Number(focused.seconds).toFixed(1)} s` : ''}`, fixed: true, testid: 'aud-take-detail',
    children: jsxs('div', { className: 'aud-f', children: [
      focused.state === 'ready' ? jsxs('div', { className: 'fw-row', children: [
        jsx(FwButton, { variant: 'secondary', 'aria-pressed': focusedKept, 'data-testid': 'aud-keep', title: 'Keep (K)', onClick: () => mark(focused, { kept: !focusedKept }), children: focusedKept ? '⚑ Kept' : 'Keep' }),
        jsx('span', { className: 'aud-stars', role: 'group', 'aria-label': 'Rating', children: [1, 2, 3, 4, 5].map(n => jsx('button', { type: 'button', 'aria-label': `${n} star${n === 1 ? '' : 's'}`, 'aria-pressed': focusedRating >= n, onClick: () => mark(focused, { rating: focusedRating === n ? 0 : n }), children: '★' }, n)) })
      ] }) : null,
      line ? jsx('p', { className: 'aud-take-text', 'data-testid': 'aud-take-text', children: joinDirection(line) }) : null,
      jsxs('div', { className: 'aud-kv', 'data-testid': 'aud-take-kv', children: [
        jsx('span', { children: 'State' }), jsx('span', { children: takeStateText[focused.state] || focused.state }),
        jsx('span', { children: 'Model' }), jsx('span', { children: focusedTarget ? focusedTarget.engine_label || focusedTarget.label : '' }),
        jsx('span', { children: 'Voice' }), jsx('span', { children: voice ? [charOf(line), voice.name].filter(Boolean).join(' · ') : '' }),
        jsx('span', { children: 'Seed' }), jsx('span', { 'data-testid': 'aud-take-seed', children: String(focused.seed ?? '') }),
        jsx('span', { children: 'Loudness' }), jsx('span', { 'data-testid': 'aud-take-lufs', children: focused.loudness && focused.loudness.integrated_lufs != null ? `${focused.loudness.integrated_lufs} LUFS · peak ${focused.loudness.true_peak_dbtp} dBTP` : '—' }),
        jsx('span', { children: 'Gain' }), jsx('span', { children: `${Number(focused.gain_db || 0).toFixed(1)} dB` }),
        jsx('span', { children: 'Took' }), jsx('span', { children: focused.took_seconds ? `0:${String(Math.round(focused.took_seconds)).padStart(2, '0')}` : '—' }),
        jsx('span', { children: 'Made' }), jsx('span', { children: hhmm(focused.created_at) || '—' }),
        ...(focused.error ? [jsx('span', { children: 'Why' }, 'w'), jsx('span', { className: 'aud-err', 'data-testid': 'aud-take-error', children: focused.error }, 'e')] : []),
        ...((focused.warnings || []).length ? [jsx('span', { children: 'Note' }, 'n'), jsx('span', { children: focused.warnings.join(' ') }, 'm')] : [])
      ] }),
      focused.state === 'ready' ? jsxs('div', { className: 'fw-row', children: [
        jsx(FwButton, { variant: 'secondary', onClick: () => play(focused), 'data-testid': 'aud-take-play', children: playing.id === focused.studio_job_id ? 'Stop' : 'Play' }),
        jsx(FwButton, { variant: 'secondary', onClick: () => useSettings(focused), 'data-testid': 'aud-use-settings', title: 'Model and seed of this take into Settings', children: 'Use these settings' }),
        jsx(FwButton, { variant: 'secondary', disabled: !voice, disabledReason: voice ? '' : 'Save as voice · No voice for this character', onClick: () => void saveAsVoice(focused), 'data-testid': 'aud-save-voice', title: 'The character’s voice keeps this take’s seed', children: 'Save as voice' })
      ] }) : null,
      focused.state === 'ready' ? jsx(FwButton, { variant: 'primary', disabled: Boolean(busy), disabledReason: busyWhy('Add to Cut'), onClick: () => addToCut(focused), 'data-testid': 'aud-to-cut', title: 'On Dialogue (A1) of the cut', children: 'Add to Cut' }) : null
    ] }) })
  const takeHistory = takes.filter(t => t.created_at).map(t => ({ who: 'Take', text: `Take ${takes.indexOf(t) + 1} · ${takeStateText[t.state]}${t.seed != null ? ` · seed ${t.seed}` : ''}`, at: t.created_at }))
  // Kept lines (project) plus this session's not yet echoed back; the same text at the same second is one line.
  const keptRows = kept.map(k => ({ who: k.by === 'hermes' ? 'Hermes' : 'You', text: k.text, at: k.at }))
  const seen = new Set(keptRows.map(k => `${k.text}|${Math.round(k.at)}`))
  const historyRows = [...keptRows, ...history.filter(h => !seen.has(`${h.text}|${Math.round(h.at)}`)), ...takeHistory]
  // w33-design GEM-231: the shared History row (Hermes' mark, the artist's icon; a take row names itself "Take").
  const historyTab = jsx('ol', { className: 'aud-hist fw-hist', 'data-testid': 'aud-history', children: historyRows.sort((a, b) => b.at - a.at).map((h, i) =>
    jsx(HistoryRow, { by: h.who === 'Hermes' ? 'hermes' : 'artist', whoWord: h.who === 'Take' ? 'Take' : '', what: h.text, at: hhmm(h.at), className: 'aud-hist-r', attrs: { 'data-who': h.who.toLowerCase() } }, i)) })

  const lineOptions = state.lines.map(l => l.id)
  const lineLabels = Object.fromEntries(state.lines.map((l, i) => [l.id, charOf(l) ? `Line ${i + 1} · ${charOf(l)}` : `Line ${i + 1}`]))
  const nextTake = takes.length + 1
  // w18-acre2 (owner decision Q3, board 2c/2d tool row): the Audio Edit tool row above the ruler, its View group only
  // (Lanes ▾ · Zoom out · Zoom in · Whole); Edit's Tool and Snapping groups have no meaning on takes and stay out.
  const toolRow = lanes => jsx(AudioToolRow, { tool: 'select', onTool: () => {}, snap: false, onSnap: null, beatHereWhy: 'Edit only', lanes,
    zoom: { canIn: zoom < ZOOMS[ZOOMS.length - 1], canOut: zoom > 1, onIn: () => setZoom(z => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + 1)]), onOut: () => setZoom(z => ZOOMS[Math.max(0, ZOOMS.indexOf(z) - 1)]), canFit: false, onFit: null, canWhole: zoom > 1, onWhole: () => setZoom(1) } }, 'toolrow')
  // Seconds one take took on this line's model (median of the finished takes' took_seconds); null when none was measured.
  const tookList = takes.filter(t => t.state === 'ready' && Number(t.took_seconds) > 0 && (!target || !t.target_id || t.target_id === target.id)).map(t => Number(t.took_seconds)).sort((x, y) => x - y)
  const took = tookList.length ? tookList[Math.floor(tookList.length / 2)] : null
  if (musicTarget) {
    return jsxs('div', { ref: rootRef, className: cn('fw-scope', 'aud', 'is-music', narrow && 'is-narrow'), 'data-testid': 'aud', 'data-state': ref ? 'ready' : 'no-project', children: [
      jsx('style', { children: FW_CSS + SOUND_CSS + AUDIO_CSS + MUSIC_CREATE_CSS + AUDIO_TOOLROW_CSS }),
      jsx(MusicCreate, { target: musicTarget, modelRow: modelSection(musicTarget, true), projectRef: ref, ownerScope, lead, visible, zoom, toolRow })
    ] })
  }
  return jsxs('div', { ref: rootRef, className: cn('fw-scope', 'aud', narrow && 'is-narrow'), 'data-testid': 'aud', 'data-state': ref ? 'ready' : 'no-project', children: [
    jsx('style', { children: FW_CSS + SOUND_CSS + AUDIO_CSS + MUSIC_CREATE_CSS + AUDIO_TOOLROW_CSS }),
    jsxs('div', { className: 'aud-main', children: [
      jsxs('div', { className: 'aud-head', children: [
        lead,
        state.lines.length ? jsx('span', { className: 'aud-line', 'data-testid': 'aud-line', children: jsx(FwSelect, { label: 'Line', value: lineId, options: lineOptions, labels: lineLabels, onChange: id => { setLineId(id); setFocusTake(''); setDraft(null) } }) }) : null,
        ref ? jsx(FwButton, { variant: 'ghost', icon: 'plus', onClick: () => void addLine(), 'data-testid': 'aud-add-line', 'aria-label': 'Add a line', title: 'Add a line' }) : null,
        jsx('span', { className: 'aud-status', 'data-testid': 'aud-status', children: status })
      ] }),
      line ? toolRow([{ id: 'words', name: 'Words', shown: !hideWords, toggle: () => setHideWords(v => !v) }]) : null,
      jsx('div', { className: 'aud-body', children: centre }),
      // w18-acre (board 2c transport, DESIGN Time view Audio Create): time left, To start · Play/Pause · Play all takes in
      // turn · Loop as ghost icons in the middle, the length at the right end. Match level stays beside it (gain moves to
      // the Take tab's Sound section with board 2c's Take state).
      jsxs('div', { className: 'mus-tp aud-transport', 'data-testid': 'aud-transport', children: [
        jsx('span', { className: 'mus-tp-clock', 'data-testid': 'aud-clock', children: clock(playing.at) }),
        jsxs('span', { className: 'mus-tp-btns', children: [
          jsx(FwButton, { variant: 'ghost', icon: 'to-start', 'aria-label': 'To start', title: 'To start (Home)', disabled: !playing.id, disabledReason: playing.id ? '' : 'To start · Nothing is playing', onClick: () => { if (audio.current) audio.current.currentTime = 0 } }),
          jsx(FwButton, { variant: 'ghost', icon: playing.id && !playing.all ? 'pause' : 'play', disabled: !focused || focused.state !== 'ready', disabledReason: !focused ? 'Play · No take selected' : focused.state !== 'ready' ? 'Play · The take is not finished' : '', onClick: () => focused && play(focused), 'data-testid': 'aud-play', 'aria-label': playing.id ? 'Stop' : 'Play', title: 'Play/Pause (Space on a take)' }),
          jsx(FwButton, { variant: 'ghost', icon: 'layers', disabled: !ready.length, disabledReason: ready.length ? '' : 'Play all takes · No finished take', 'aria-pressed': playing.all, onClick: playAll, 'data-testid': 'aud-all-takes', 'aria-label': 'Play all takes in turn', title: 'Play all takes in turn' }),
          jsx(FwButton, { variant: 'ghost', icon: 'loop', 'aria-pressed': loopOn, onClick: () => setLoopOn(v => !v), 'data-testid': 'aud-loop', 'aria-label': 'Loop', title: 'Loop' })
        ] }),
        ready.length > 1 ? jsx(FwButton, { variant: 'ghost', disabled: Boolean(busy), disabledReason: busyWhy('Match level'), onClick: () => match(false), 'data-testid': 'aud-match', title: 'Give each take a gain so they sit at one loudness (files unchanged)', children: 'Match level' }) : null,
        ready.some(t => Number(t.gain_db)) ? jsx(FwButton, { variant: 'ghost', disabled: Boolean(busy), disabledReason: busyWhy('Reset levels'), onClick: () => match(true), 'data-testid': 'aud-match-reset', title: 'Every gain back to 0 dB', children: 'Reset levels' }) : null,
        // w18-amapc item 5 (AUD-142): nothing to play, no length (was the 2 s scale floor, "0:02.000").
        jsx('span', { className: 'mus-tp-total', 'data-testid': 'aud-total', title: 'Length', children: playing.length || (focused && focused.seconds) || ready.length ? clock(playing.length || (focused && focused.seconds) || scale) : '' })
      ] })
    ] }),
    jsxs('aside', { className: 'aud-insp', 'data-testid': 'aud-insp', children: [
      jsx(FwTabs, { label: 'Inspector', value: tab, onChange: setTab, tabTestid: 'aud-tab-', tabs: [{ id: 'settings', label: 'Settings' }, { id: 'take', label: 'Take' }, { id: 'history', label: 'History' }] }),
      jsx('div', { className: 'aud-insp-b', children: tab === 'settings' ? settings : tab === 'take' ? takeTab : historyTab }),
      jsxs('div', { className: 'aud-foot', children: [
        note ? jsx('span', { className: 'aud-note', 'data-testid': 'aud-note', role: 'status', children: note }) : null,
        // w10-audio item 7 (E15 ⑭, as Image / Video): the time line "Local · about 0:15 · Takes 7–9" (the time from the
        // finished takes' own measured time, omitted without one) and Generate × N as one control.
        // w18-acre item 1 (board 2c footer): place · time and the next takes always; a disabled Generate names its reason
        // in its tooltip and on the marked field, never as a sentence here.
        jsxs('span', { className: 'aud-foot-i', 'data-testid': 'aud-time-line', children: [jsx('span', { 'data-testid': 'aud-time', children: ['Local', took ? `about ${clockShort(took)}` : '', waiting ? `+${waiting} waiting` : ''].filter(Boolean).join(' · ') }), jsx('span', { 'data-testid': 'aud-next-takes', children: count > 1 ? `Takes ${nextTake}–${nextTake + count - 1}` : `Take ${nextTake}` })] }),
        jsxs('div', { className: 'aud-gen', children: [
          jsx(FwButton, { variant: 'primary', large: true, disabled: Boolean(why) || busy === 'generate', disabledReason: why ? `Generate · ${why}` : busy === 'generate' ? 'Generate · Sending the takes' : '', onClick: generate, 'data-testid': 'aud-generate', title: why ? `Generate · ${why}` : `Generate ${count} take${count === 1 ? '' : 's'} (Ctrl+Enter)`, children: 'Generate' }),
          jsx('select', { className: 'fw-select', 'aria-label': 'Takes per run', title: 'Takes per run', 'data-testid': 'aud-count', value: String(count), onChange: e => setCount(Number(e.target.value)), children: [1, 2, 3, 4, 5, 6, 7, 8].map(n => jsx('option', { value: String(n), children: `× ${n}` }, n)) })
        ] })
      ] })
    ] })
  ] })
}

export { AudioCreate, lineWords }
