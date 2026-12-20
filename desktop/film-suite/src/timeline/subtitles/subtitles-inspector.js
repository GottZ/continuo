// The Cut inspector for the subtitle track (lane w23-subs, CUT-173 / CUT-011). A selected cue shows Subtitle (text,
// In, Out, Duration, reading speed with the QC flags, Split / Merge / Delete); every selection on ST1 shows the track's
// Style (Classic | Social, font, size, colour, highlight, background, outline, position, uppercase, active word) and
// Rules (the readability numbers a new transcription uses). Reference: Resolve Inspector > Caption / Track, Premiere
// Properties (Essential Graphics) + Create captions settings; FCP's inspector per caption. Every field sends the verb
// Hermes sends (continuo_subtitles_apply set_text / set_times / split / merge / delete / set_track).
import { useEffect, useState } from "../../shared/util/react.js";
import { FwButton, FwNumber, FwSection, FwSeg } from "../../shared/ui/primitives/slider.js";
import { InspectorFrame, InspectorHead, PropRow, PropValue } from "../../shared/ui/components/inspector.js";
import { jsx, jsxs } from "react/jsx-runtime";
import { durationText, formatTimecode } from "../view/timeline-model.js";
import { parseTimecode } from "../deliver/deliver-formats.js";
import { room } from "./subtitles-track.js";

const FONTS = [['sans', 'Sans'], ['sans_bold', 'Sans Bold'], ['serif', 'Serif'], ['mono', 'Mono']]
const PRESETS = [{ id: 'classic', label: 'Film', title: 'Film and TV: bottom centre, two lines on a box (Netflix rules)' }, { id: 'social', label: 'Social', title: 'Word by word, the spoken word highlighted, larger, centred' }]
const QC_TEXT = { cps: 'reading speed', chars: 'line length', short: 'too short', long: 'too long' }
const rateFps = r => r.num / r.den
/** One rule breach in words with its numbers (lane w24-rest, subtitles look c). */
function breach(q, { cps, len, rules, rate, lines }) {
  const sec = Math.round(len / rateFps(rate) * 10) / 10
  if (q === 'chars') { const longest = Math.max(0, ...lines.map(l => l.length)); return lines.length > rules.lines ? `${lines.length} lines over the ${rules.lines}-line rule` : `line of ${longest} chars over the ${rules.max_chars}-char rule` }
  if (q === 'cps') return `reading speed ${cps} cps over the ${rules.cps} cps rule`
  if (q === 'short') return `${sec} s, shorter than the ${rules.min_seconds} s rule`
  if (q === 'long') return `${sec} s, longer than the ${rules.max_seconds} s rule`
  return QC_TEXT[q] || q
}

/** A colour value: the native colour well beside its hex (both edit the same value). */
function ColourField({ label, value, testid, onCommit }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => { setDraft(value) }, [value])
  const ok = t => /^#[0-9A-Fa-f]{6}$/.test(t)
  return jsxs('div', { className: 'tlsub-col', 'data-testid': testid, children: [
    jsx('input', { type: 'color', className: 'tlsub-well', 'aria-label': label, value: value.toLowerCase(), onChange: e => onCommit(e.target.value.toUpperCase()) }, 'w'),
    jsx('input', { type: 'text', className: 'fw-input tlsub-hex', 'aria-label': `${label} hex`, maxLength: 7, spellCheck: false, value: draft,
      onChange: e => setDraft(e.target.value), onBlur: () => { const t = draft.startsWith('#') ? draft : '#' + draft; if (ok(t) && t.toUpperCase() !== value.toUpperCase()) onCommit(t.toUpperCase()); setDraft(value) },
      onKeyDown: e => { if (e.key === 'Enter') e.currentTarget.blur() } }, 'h')
  ] })
}

/** In / Out as a timecode field: typed timecode or frame number, Enter writes set_times. */
function TimeField({ label, frame, model, testid, onCommit }) {
  const text = formatTimecode(model.startTc + frame, model.rate)
  const [draft, setDraft] = useState(null)
  return jsx('input', { type: 'text', className: 'fw-input tlsub-tc', 'data-testid': testid, 'aria-label': label, value: draft === null ? text : draft, spellCheck: false,
    onFocus: () => setDraft(text), onChange: e => setDraft(e.target.value),
    onBlur: () => { const f = draft === null ? null : parseTimecode(draft, model); setDraft(null); if (f !== null && f !== frame) onCommit(f) },
    onKeyDown: e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setDraft(null); e.currentTarget.blur() } } })
}

function Sec({ id, open, setOpen, start = true, ...rest }) {
  const isOpen = open[id] === undefined ? start : open[id]
  return jsx(FwSection, { id, testid: `tl-subs-sec-${id}`, open: isOpen, onToggle: () => setOpen(o => ({ ...o, [id]: !isOpen })), ...rest })
}

function CueSection({ subs, data, cue, model, playhead, open, setOpen, onSelect }) {
  const [text, setText] = useState(cue.text)
  useEffect(() => { setText(cue.text) }, [cue.id, cue.text])
  const i = data.cues.findIndex(c => c.id === cue.id)
  const { lo, hi } = room(data, i)
  const len = cue.end - cue.start
  const chars = cue.lines.join(' ').length
  const cps = Math.round(chars / (len / rateFps(model.rate)) * 10) / 10
  const next = data.cues[i + 1]
  const canSplit = cue.start < playhead && playhead < cue.end && cue.words.length > 1
  const writeText = () => { const t = text.trim(); if (t && t !== cue.text) void subs.apply([{ op: 'set_text', id: cue.id, text: t }], 'Subtitle text'); else setText(cue.text) }
  const times = (key, f) => {
    const v = key === 'start' ? Math.max(lo, Math.min(cue.end - 1, f)) : Math.min(hi, Math.max(cue.start + 1, f))
    if (v !== cue[key]) void subs.apply([{ op: 'set_times', id: cue.id, [key]: v }], `Subtitle ${key === 'start' ? 'in' : 'out'} ${formatTimecode(model.startTc + v, model.rate)}`)
  }
  return jsx(Sec, { id: 'cue', icon: 'type', title: 'Subtitle', value: `${durationText(len, model.rate)} · ${cps} cps`, valueTestid: 'tl-subs-cue-value', open, setOpen, children: [
    jsx(PropRow, { label: 'Text', top: true, children: jsx('textarea', { className: 'fw-input tlsub-text', 'data-testid': 'tl-subs-text', 'aria-label': 'Subtitle text', rows: 3, value: text, spellCheck: true,
      onChange: e => setText(e.target.value), onBlur: writeText, onKeyDown: e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur() } if (e.key === 'Escape') { setText(cue.text); e.currentTarget.blur() } } }) }, 'text'),
    jsx(PropRow, { label: 'In', children: jsx(TimeField, { label: 'Subtitle in', frame: cue.start, model, testid: 'tl-subs-in', onCommit: f => times('start', f) }) }, 'in'),
    jsx(PropRow, { label: 'Out', children: jsx(TimeField, { label: 'Subtitle out', frame: cue.end, model, testid: 'tl-subs-out', onCommit: f => times('end', f) }) }, 'out'),
    jsx(PropRow, { label: 'Duration (f)', children: jsx(FwNumber, { label: 'Subtitle duration (frames)', testid: 'tl-subs-dur', value: len, min: 1, max: Math.max(1, (Number.isFinite(hi) ? hi : cue.start + 100000) - cue.start), step: 1, integer: true, onCommit: v => times('end', cue.start + v) }) }, 'dur'),
    // Lane w24-rest (subtitles look c): a breach is said in words, whole (wraps, never truncated): what and by how much.
    jsx(PropRow, { label: 'Reading', children: jsx(PropValue, { testid: 'tl-subs-qc', wrap: true, title: cue.qc.length ? cue.qc.map(q => QC_TEXT[q] || q).join(', ') : 'Within the rules', children: jsx('span', { className: cue.qc.length ? 'tlsub-qc is-warn' : 'tlsub-qc', children: `${cps} cps · ${chars} chars${cue.qc.length ? ' · ' + cue.qc.map(q => breach(q, { cps, chars, len, rules: data.track.rules, rate: model.rate, lines: cue.lines })).join('; ') : ''}` }) }) }, 'qc'),
    jsx(PropRow, { label: '', children: jsxs('div', { className: 'tlsub-acts', children: [
      jsx(FwButton, { variant: 'ghost', 'data-testid': 'tl-subs-split', disabled: !canSplit || subs.busy, title: canSplit ? 'Split at the playhead: the words before it stay (S)' : 'Playhead inside a subtitle of two words or more', onClick: () => void subs.apply([{ op: 'split', id: cue.id, at_frame: playhead }], 'Split subtitle at the playhead'), children: 'Split' }, 's'),
      jsx(FwButton, { variant: 'ghost', 'data-testid': 'tl-subs-merge', disabled: !next || subs.busy, title: next ? 'Merge with the next subtitle (M)' : 'No next subtitle', onClick: () => void subs.apply([{ op: 'merge', ids: [cue.id, next.id] }], 'Merge subtitle with the next'), children: 'Merge' }, 'm'),
      jsx(FwButton, { variant: 'ghost', 'data-testid': 'tl-subs-delete', title: 'Delete this subtitle (Delete)', children: 'Delete', disabled: subs.busy, onClick: () => void subs.apply([{ op: 'delete', id: cue.id }], 'Delete subtitle').then(r => { if (r) onSelect(null) }) }, 'd')
    ] }) }, 'acts')
  ] }, 'cue')
}

function StyleSection({ subs, data, open, setOpen }) {
  const st = data.track.style
  const set = (patch, label) => void subs.apply([{ op: 'set_track', style: patch }], label)
  const num = (key, label, min, max, step, unit, testid) => jsx(PropRow, { label: unit.trim() ? `${label} (${unit.trim()})` : label, children: jsx(FwNumber, { label: `${label} (${unit.trim() || 'value'})`, testid, value: st[key], min, max, step, format: v => String(Math.round(v * 100) / 100), onCommit: v => { if (v !== st[key]) set({ [key]: v }, `Subtitles ${label.toLowerCase()} ${v}${unit}`) } }) }, key)
  return jsx(Sec, { id: 'style', icon: 'type', title: 'Style', value: `${st.preset === 'social' ? 'Social' : 'Film'} · ${(FONTS.find(f => f[0] === st.font) || FONTS[0])[1]} ${st.size} %`, valueTestid: 'tl-subs-style-value', open, setOpen, children: [
    jsx(PropRow, { label: 'Preset', children: jsx(FwSeg, { label: 'Subtitle preset', testid: 'tl-subs-preset', value: st.preset, options: PRESETS.map(p => ({ ...p, attrs: { className: 'fw-seg-b', 'data-preset': p.id } })),
      onChange: id => { if (id !== st.preset) void subs.apply([{ op: 'set_track', preset: id }, { op: 'resplit' }], `Subtitles ${id === 'social' ? 'Social' : 'Film'}`) } }) }, 'preset'),
    jsx(PropRow, { label: 'Font', children: jsx('select', { className: 'fw-select', 'aria-label': 'Font', 'data-testid': 'tl-subs-font', value: st.font, onChange: e => set({ font: e.target.value }, `Subtitles font ${e.target.value}`), children: FONTS.map(([id, word]) => jsx('option', { value: id, children: word }, id)) }) }, 'font'),
    num('size', 'Size', 1, 20, 0.5, ' %', 'tl-subs-size'),
    jsx(PropRow, { label: 'Colour', children: jsx(ColourField, { label: 'Text colour', value: st.color, testid: 'tl-subs-color', onCommit: v => set({ color: v }, `Subtitles colour ${v}`) }) }, 'color'),
    jsx(PropRow, { label: 'Highlight', children: jsx(ColourField, { label: 'Spoken word colour', value: st.highlight, testid: 'tl-subs-highlight', onCommit: v => set({ highlight: v }, `Subtitles highlight ${v}`) }) }, 'hl'),
    // Lane w24-rest (subtitles look e): opacity first; at 0 there is no box, so its colour is not offered (it would draw nothing).
    num('background_opacity', 'Box opacity', 0, 1, 0.05, '', 'tl-subs-bg-opacity'),
    st.background_opacity > 0 ? jsx(PropRow, { label: 'Box', children: jsx(ColourField, { label: 'Background colour', value: st.background, testid: 'tl-subs-bg', onCommit: v => set({ background: v }, `Subtitles box ${v}`) }) }, 'bg') : null,
    num('outline', 'Outline', 0, 40, 1, ' %', 'tl-subs-outline'),
    num('x', 'Position X', 0, 100, 1, ' %', 'tl-subs-x'),
    num('y', 'Position Y', 0, 100, 1, ' %', 'tl-subs-y'),
    jsx(PropRow, { label: 'Case', children: jsx(FwSeg, { label: 'Case', testid: 'tl-subs-case', value: st.uppercase ? 'upper' : 'as', options: [{ id: 'as', label: 'As typed', attrs: { className: 'fw-seg-b' } }, { id: 'upper', label: 'UPPER', attrs: { className: 'fw-seg-b' } }],
      onChange: v => set({ uppercase: v === 'upper' }, v === 'upper' ? 'Subtitles upper case' : 'Subtitles as typed') }) }, 'case'),
    jsx(PropRow, { label: 'Word', children: jsx(FwSeg, { label: 'Spoken word', testid: 'tl-subs-active', value: st.active_word ? 'on' : 'off', options: [{ id: 'off', label: 'Off', attrs: { className: 'fw-seg-b' } }, { id: 'on', label: 'Highlight', attrs: { className: 'fw-seg-b' } }],
      onChange: v => set({ active_word: v === 'on' }, v === 'on' ? 'Subtitles: spoken word highlighted' : 'Subtitles: no word highlight') }) }, 'word')
  ] }, 'style')
}

function RulesSection({ subs, data, open, setOpen }) {
  const r = data.track.rules
  const n = (key, label, min, max, step, unit, integer = false) => jsx(PropRow, { label: unit.trim() ? `${label} (${unit.trim()})` : label, children: jsx(FwNumber, { label: `${label}${unit ? ` (${unit.trim()})` : ''}`, testid: `tl-subs-rule-${key}`, value: r[key], min, max, step, integer,
    onCommit: v => { if (v !== r[key]) void subs.apply([{ op: 'set_track', rules: { [key]: v } }, { op: 'resplit' }], `Subtitle rule ${label.toLowerCase()} ${v}${unit}`) } }) }, key)
  return jsx(Sec, { id: 'rules', icon: 'sliders', title: 'Rules', value: `${r.max_chars} chars · ${r.lines} ${r.lines === 1 ? 'line' : 'lines'} · ${r.cps} cps`, valueTestid: 'tl-subs-rules-value', open, setOpen, start: false, children: [
    n('max_chars', 'Chars / line', 8, 80, 1, '', true), n('lines', 'Lines', 1, 3, 1, '', true), n('max_words', 'Words', 0, 20, 1, '', true),
    n('min_seconds', 'Min', 0.1, 10, 0.1, ' s'), n('max_seconds', 'Max', 0.5, 20, 0.5, ' s'), n('cps', 'Reading', 5, 60, 1, ' cps'), n('gap_frames', 'Gap', 0, 24, 1, ' f', true)
  ] }, 'rules')
}

/** The inspector for ST1 (a selected cue, or the track itself). */
function SubtitleInspector({ subs, model, selection, playhead, onSelect, onClose = null, hideTitle }) {
  const [open, setOpen] = useState({})
  const data = subs.data
  if (!data) return null
  const cue = selection && selection.id ? data.cues.find(c => c.id === selection.id) : null
  return jsx('div', { className: 'tli', 'data-testid': 'tl-inspector', 'data-tab': 'subtitles', children: jsx(InspectorFrame, { testid: 'tl-insp', label: 'Inspector', tabs: [{ id: 'subtitles', label: 'Subtitles', title: 'Subtitles' }], tab: 'subtitles', onTab: () => {},
    onHide: onClose || undefined, hideTitle, children: [
      // Lane w24-rest (subtitles look e): the head names the object (Subtitle n), the text lives in its field below.
      jsx(InspectorHead, { name: cue ? `Subtitle ${data.cues.findIndex(c => c.id === cue.id) + 1}` : 'Subtitles', meta: cue ? `ST1 · ${formatTimecode(model.startTc + cue.start, model.rate)}` : `ST1 · ${data.cues.length} ${data.cues.length === 1 ? 'line' : 'lines'}`, testid: 'tl-subs-insp-head' }, 'head'),
      cue ? jsx(CueSection, { subs, data, cue, model, playhead, open, setOpen, onSelect }, 'cue') : null,
      jsx(StyleSection, { subs, data, open, setOpen }, subs.scope),
      jsx(RulesSection, { subs, data, open, setOpen }, 'rules')
    ] }) })
}

const SUBS_INSP_CSS = `
.tli .tlsub-text{width:100%;min-height:calc(var(--fw-ctl-h) * 2);resize:vertical;box-sizing:border-box;font:inherit;line-height:1.35}
.tli .tlsub-tc{width:100%;box-sizing:border-box;font-variant-numeric:tabular-nums}
.tli .tlsub-col{display:flex;align-items:center;gap:6px;flex:1 1 auto;min-width:0}
.tli .tlsub-well{flex:none;width:var(--fw-ctl-h);height:var(--fw-ctl-h);padding:0;border:1px solid var(--fw-line-2);border-radius:var(--fw-r1);background:transparent;cursor:pointer}
.tli .tlsub-hex{flex:1 1 auto;min-width:0;font-variant-numeric:tabular-nums}
.tli .tlsub-qc.is-warn{color:var(--fw-warn)}
.tli .tlsub-acts{display:flex;gap:4px;flex-wrap:wrap}
`

export { SUBS_INSP_CSS, SubtitleInspector }
