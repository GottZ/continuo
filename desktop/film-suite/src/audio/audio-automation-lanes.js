// Audio page, Edit: the automation lanes on the timeline. Under the waveform: an Automation row (add a lane by effect
// and knob, the Points / Draw tool, the snap) and one row per lane, on the timeline's own clock and zoom, coloured by
// its effect. Over the waveform: every lane's curve, and the lane chosen by its name (the "armed" lane) is edited right
// there, on top of the sound it shapes; Esc or its name again ends that. The chain comes from Effects ($automation).
import { Tip, useValue } from "@hermes/plugin-sdk";
import { rest } from "../shared/api/runtime.js";
import { useEffect, useState } from "../shared/util/react.js";
import { $automation, $automationUi, AUTOMATION_CURVE_CSS, AutomationCurve, editLanes, laneColor, laneId, setAutomationUi, snapChoices, snapGrid, useLanes } from "./audio-automation.js";
import { readKnobs } from "./audio-chain-knobs.js";
import { copyRange, fillPattern, pasteAt, removeRange } from "./audio-automation-edit.js";
import { AUTOMATION_RACK_CSS, AutomationRack, RACK_H, laneFor, mainKnob } from "./audio-automation-rack.js";
import { jsx, jsxs } from "react/jsx-runtime";

const HEAD_ROW_H = 30, SUB_ROW_H = 28, LANE_ROW_H = 44
const clockText = s => { const t = Math.max(0, Number(s) || 0); return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}` }
// Pattern fill: one cycle every N beats (with the song's beats), else every N seconds.
const FILL_EVERY_BEATS = [{ id: '1', label: '1 beat', beats: 1 }, { id: 'half', label: '½ bar', bars: 0.5 }, { id: 'bar', label: '1 bar', bars: 1 }, { id: '2bar', label: '2 bars', bars: 2 }]
const FILL_EVERY_SECONDS = [{ id: '0.5', label: '½ s', beats: 0.5 }, { id: '1', label: '1 s', beats: 1 }, { id: '2', label: '2 s', beats: 2 }, { id: '4', label: '4 s', beats: 4 }]
const isField = t => { const tag = t && typeof t.tagName === 'string' ? t.tagName.toUpperCase() : ''; return ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || (t && t.isContentEditable) }
// The Hermes tooltip, never the native title (DESIGN.md: tooltips).
const tip = (label, el) => (label ? jsx(Tip, { label, children: el }) : el)

/** The height the lanes take under the waveform (the waveform gives it up, down to its own minimum). */
function useAutomationHeight() {
  const ctx = useValue($automation), ui = useValue($automationUi)
  const lanes = useLanes(ctx && ui.shown ? ctx.key : null)
  const sub = Boolean(lanes.find(l => laneId(l) === ui.armed) || (ui.sel && lanes.some(l => laneId(l) === ui.sel.lane)))
  return ctx && ui.shown ? HEAD_ROW_H + (ui.rack ? RACK_H : 0) + (sub ? SUB_ROW_H : 0) + lanes.length * LANE_ROW_H : 0
}

/** The chosen chain ({ stages: [{ index, name, kind, bypass, stage_mix }], example }), read once per chain revision. */
function useChain(ctx) {
  const [stages, setStages] = useState(null)
  useEffect(() => {
    if (!ctx || !ctx.chain) { setStages(null); return undefined }
    let live = true
    void rest('/audio/effects/chain', { method: 'POST', body: { name: ctx.chain }, timeoutMs: 30_000 }).catch(() => null)
      .then(out => { if (live) setStages(out && out.ok ? out.chain : { stages: [] }) })
    return () => { live = false }
  }, [ctx && ctx.chain, ctx && ctx.revision])
  return stages
}

function AddLane({ ctx, lanes, stages }) {
  const usable = (stages || []).filter(s => !s.bypass)
  const [stage, setStage] = useState('')
  const [knobs, setKnobs] = useState(null)
  const [param, setParam] = useState('')
  const pick = stage !== '' && usable.some(s => String(s.index) === stage) ? stage : (usable[0] ? String(usable[0].index) : '')
  useEffect(() => {
    if (pick === '' || !ctx) { setKnobs(null); return undefined }
    let live = true
    setKnobs(null); setParam('')
    void readKnobs({ chain: ctx.chain, stage: Number(pick) }).then(out => { if (live) setKnobs(out && out.ok !== false ? out.knobs.filter(k => !k.locked) : []) })
    return () => { live = false }
  }, [pick, ctx && ctx.chain, ctx && ctx.revision])
  const taken = new Set(lanes.filter(l => String(l.stage) === pick).map(l => l.param))
  const choices = (knobs || []).filter(k => !taken.has(k.param))
  // A filter's lane is its cutoff unless another knob is picked: that is how a filter is played.
  const chosen = choices.find(k => k.param === param) || mainKnob(usable.find(s => String(s.index) === pick), choices) || choices[0] || null
  const add = () => {
    const st = usable.find(s => String(s.index) === pick)
    if (!chosen || !st) return
    editLanes(ctx.key, [...lanes, laneFor(st, chosen)], `Add ${chosen.label}`)
    setAutomationUi({ armed: `${st.index}:${chosen.param}` })
  }
  const why = !usable.length ? 'Add lane · no effect to automate' : !knobs ? 'Add lane · reading the knobs' : !chosen ? 'Add lane · every knob of this effect has a lane' : ''
  return jsxs('span', { className: 'fxa-add', children: [
    jsx('i', { className: 'fxa-dot', style: { '--fxa-c': laneColor(Number(pick)) }, 'aria-hidden': 'true' }, 'dot'),
    jsx('select', { className: 'fw-select fxa-sel', 'aria-label': 'Effect', 'data-testid': 'fxa-stage', value: pick, onChange: e => setStage(e.target.value),
      children: usable.map(s => jsx('option', { value: String(s.index), children: `${s.index + 1} · ${s.name}` }, s.index)) }, 's'),
    jsx('select', { className: 'fw-select fxa-sel', 'aria-label': 'Knob', 'data-testid': 'fxa-knob', value: chosen ? chosen.param : '', disabled: !choices.length, onChange: e => setParam(e.target.value),
      children: choices.map(k => jsx('option', { value: k.param, children: k.label }, k.param)) }, 'k'),
    tip(why || 'Add a lane for this knob', jsx('button', { type: 'button', className: 'fw-btn fw-btn-secondary fxa-btn fxa-cta', 'data-testid': 'fxa-add', 'aria-disabled': why ? 'true' : undefined, onClick: () => { if (!why) add() }, children: '+ Lane' }))
  ] })
}

const seg = (testid, value, options, onPick) => jsx('span', { className: 'fxa-seg', role: 'group', 'data-testid': testid, children: options.map(o =>
  jsx(Tip, { label: o.title || o.label, children: jsx('button', { type: 'button', className: 'fxa-segb', 'aria-pressed': value === o.id, 'data-id': o.id, onClick: () => onPick(o.id), children: o.label }) }, o.id)) })

/** The range of the lane being edited: its points run from min to max of the knob's travel (in %). */
function RangeFields({ ctx, lanes, lane }) {
  const pct = v => Math.round((Number.isFinite(v) ? v : 0) * 1000) / 10
  const set = (which, value) => {
    const v = Math.max(0, Math.min(100, Number(value))) / 100
    if (!Number.isFinite(v)) return
    const min = which === 'min' ? Math.min(v, Number.isFinite(lane.max) ? lane.max : 1) : (Number.isFinite(lane.min) ? lane.min : 0)
    const max = which === 'max' ? Math.max(v, Number.isFinite(lane.min) ? lane.min : 0) : (Number.isFinite(lane.max) ? lane.max : 1)
    editLanes(ctx.key, lanes.map(l => (l === lane ? { ...l, min, max } : l)), `${lane.label} range`)
  }
  const field = (which, value) => jsx('input', { type: 'number', className: 'fw-num fxa-num', 'data-testid': `fxa-range-${which}`, 'aria-label': `${lane.label} range ${which === 'min' ? 'low' : 'high'} end (%)`,
    min: 0, max: 100, step: 1, defaultValue: pct(value), key: `${which}${pct(value)}`,
    onBlur: e => set(which, e.target.value), onKeyDown: e => { if (e.key === 'Enter') e.currentTarget.blur() } })
  return jsxs('span', { className: 'fxa-range', children: [
    jsx('i', { className: 'fxa-dot', style: { '--fxa-c': laneColor(lane.stage) }, 'aria-hidden': 'true' }, 'd'),
    jsx('span', { children: `${lane.label} range` }, 'l'), field('min', Number.isFinite(lane.min) ? lane.min : 0), jsx('span', { children: '–' }, 's'), field('max', Number.isFinite(lane.max) ? lane.max : 1), jsx('span', { children: '%' }, 'u')
  ] })
}

/** What can be done with a chosen stretch (or the copied one): copy, paste at the playhead, repeat, remove, pattern fill. */
function useLaneTools(ctx, lanes, ui) {
  const target = (ui.sel && lanes.find(l => laneId(l) === ui.sel.lane)) || lanes.find(l => laneId(l) === ui.armed) || null
  const seconds = Math.max(0.1, Number(ctx && ctx.seconds) || 0)
  const change = (next, label) => editLanes(ctx.key, lanes.map(l => (l === target ? { ...l, points: next } : l)), `${target.label} · ${label}`)
  const sel = ui.sel && target && ui.sel.lane === laneId(target) ? ui.sel : null
  const playhead = () => Math.max(0, Math.min(seconds, Number(ctx && ctx.playheadRef && ctx.playheadRef.current) || 0))
  const tools = {
    target, sel,
    copy: () => { if (sel) setAutomationUi({ clip: copyRange(target.points, sel.from, sel.to) }) },
    paste: () => {
      const clip = $automationUi.get().clip
      if (!target || !clip) return
      const at = Math.round(playhead() * 1000) / 1000
      change(pasteAt(target.points, clip, at, seconds), 'Paste')
      setAutomationUi({ sel: { lane: laneId(target), from: at, to: Math.min(seconds, at + clip.span), lo: 0, hi: 1 } })
    },
    repeat: () => {  // the stretch again right after itself; again and again builds a repeating move
      if (!sel || sel.to >= seconds) return
      const clip = copyRange(target.points, sel.from, sel.to)
      change(pasteAt(target.points, clip, sel.to, seconds), 'Repeat')
      setAutomationUi({ sel: { ...sel, from: sel.to, to: Math.min(seconds, Math.round((sel.to + clip.span) * 1000) / 1000) }, clip })
    },
    remove: () => { if (sel) { change(removeRange(target.points, sel.from, sel.to), 'Remove stretch'); setAutomationUi({ sel: null }) } },
    fill: kind => {
      if (!sel) return
      const choices = ctx.beats && ctx.beats.length > 1 ? FILL_EVERY_BEATS : FILL_EVERY_SECONDS
      const every = choices.find(c => c.id === ui.every) || choices[ctx.beats && ctx.beats.length > 1 ? 2 : 1]
      const beats = every.beats || every.bars * (ctx.beatsPerBar || 4)
      change(fillPattern(target.points, sel, kind, beats, ctx.beats), `${kind[0].toUpperCase()}${kind.slice(1)} fill`)
    }
  }
  return tools
}

/** Ctrl+C / Ctrl+V / Ctrl+B (repeat, as FL Studio's duplicate; Ctrl+D is the host's), Delete and Esc for the chosen
 * stretch (never while typing in a field). */
function useLaneKeys(tools, on) {
  useEffect(() => {
    if (!on) return undefined
    const onKey = e => {
      if (e.defaultPrevented || isField(e.target)) return
      const k = String(e.key || '').toLowerCase(), mod = e.ctrlKey || e.metaKey
      const run = fn => { e.preventDefault(); e.stopPropagation(); fn() }  // the chosen stretch has these keys first, not the page's own
      if (mod && k === 'c' && tools.sel) run(tools.copy)
      else if (mod && k === 'v' && $automationUi.get().clip && tools.target) run(tools.paste)
      else if (mod && k === 'b' && tools.sel) run(tools.repeat)
      else if ((k === 'delete' || k === 'backspace') && tools.sel) run(tools.remove)
      else if (k === 'escape' && tools.sel) run(() => setAutomationUi({ sel: null }))
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })
}

/** The rows under the waveform (timing.underWave): the Automation row and one row per lane. */
function AutomationLanes({ viewStart = 0, viewEnd = 0 }) {
  const ctx = useValue($automation), ui = useValue($automationUi)
  const lanes = useLanes(ctx && ui.shown ? ctx.key : null)
  const info = useChain(ui.shown ? ctx : null)
  const stages = info ? info.stages : null
  const tools = useLaneTools(ctx, lanes, ui)
  useLaneKeys(tools, Boolean(ctx && ui.shown && (tools.sel || ui.clip)))
  if (!ctx || !ui.shown) return null
  const seconds = Math.max(0.1, Number(ctx.seconds) || 0)
  const choices = snapChoices(ctx.beats)
  const snap = choices.some(c => c.id === ui.snap) ? ui.snap : choices[0].id
  const grid = snapGrid(ctx.beats, snap, seconds)
  const names = stages ? Object.fromEntries(stages.map(s => [s.index, s.name])) : null
  const commit = (idx, label) => (points, what) => editLanes(ctx.key, lanes.map((l, k) => (k === idx ? { ...l, points } : l)), `${label} · ${what}`)
  const armedLane = lanes.find(l => laneId(l) === ui.armed) || null
  const everyChoices = ctx.beats && ctx.beats.length > 1 ? FILL_EVERY_BEATS : FILL_EVERY_SECONDS
  const every = everyChoices.some(c => c.id === ui.every) ? ui.every : everyChoices[ctx.beats && ctx.beats.length > 1 ? 2 : 1].id
  const small = (testid, label, run, why = '') => tip(why || label, jsx('button', { type: 'button', className: 'fw-btn fw-btn-ghost fxa-btn', 'data-testid': testid, 'aria-disabled': why ? 'true' : undefined, onClick: () => { if (!why) run() }, children: label.split(' (')[0] }))
  return jsxs('section', { className: 'fxa-group', 'data-testid': 'fxa-group', 'aria-label': 'Automation', children: [
    jsxs('div', { className: 'mpro-trk fxa-row is-head', children: [
      jsx('div', { className: 'mpro-hd', 'data-testid': 'trk-head', 'data-id': 'automation', 'aria-label': `Automation · ${ctx.chain}`, children: jsx('span', { className: 'mpro-hd-name', children: jsx('span', { className: 'mpro-hd-full', children: 'Automation' }) }) }, 'hd'),
      jsxs('div', { className: 'fxa-bar', children: [
        tip(ui.rack ? 'Hide the rack' : 'Show the rack: every effect of the chain with its values, its Mix and a lane button per knob',
          jsx('button', { type: 'button', className: 'fw-btn fw-btn-secondary fxa-btn fxa-cta', 'data-testid': 'fxa-rack', 'aria-pressed': Boolean(ui.rack), onClick: () => setAutomationUi({ rack: !ui.rack }), children: ui.rack ? '▾ Rack' : '▸ Rack' })),
        jsx(AddLane, { ctx, lanes, stages }, 'add'),
        seg('fxa-tool', ui.tool, [{ id: 'point', label: 'Points', title: 'Click adds a point, drag moves it · Ctrl+drag chooses a stretch' },
          { id: 'select', label: 'Select', title: 'Range selection for copy, repeat, remove or fill (drag a rectangle)' }, { id: 'draw', label: 'Draw', title: 'Paint the curve' }], id => setAutomationUi({ tool: id })),
        seg('fxa-snap', snap, choices.map(c => ({ ...c, title: c.id === 'off' ? 'No snap' : `Snap to ${c.label}` })), id => setAutomationUi({ snap: id })),
        jsx('span', { className: 'fxa-hint', children: lanes.length ? 'Clicking a lane name opens it on the waveform · Dragging the round center handle bends the curve · Right-click removes a point or changes the curve shape · Shift disables snapping' : `Knobs of ${ctx.chain} that move over the song` }, 'h')
      ] }, 'bar')
    ] }, 'head'),
    ui.rack ? jsx(AutomationRack, { ctx: { ...ctx, example: Boolean(info && info.example) }, stages }, 'rack') : null,
    // The second line: the edited lane's range, and what can be done with the chosen stretch.
    armedLane || tools.sel ? jsxs('div', { className: 'mpro-trk fxa-row is-sub', 'data-testid': 'fxa-sub', children: [
      jsx('div', { className: 'mpro-hd', 'aria-hidden': 'true' }, 'hd'),
      jsxs('div', { className: 'fxa-bar', children: [
        armedLane ? jsx(RangeFields, { ctx, lanes, lane: armedLane }, `r${laneId(armedLane)}`) : null,
        tools.sel ? jsxs('span', { className: 'fxa-seltools', 'data-testid': 'fxa-seltools', style: { '--fxa-c': laneColor(tools.target.stage) }, children: [
          jsx('span', { className: 'fxa-selt', 'data-testid': 'fxa-sel-text', children: `${tools.target.label} · ${clockText(tools.sel.from)}–${clockText(tools.sel.to)}` }, 't'),
          small('fxa-copy', 'Copy (Ctrl+C)', tools.copy),
          small('fxa-paste', 'Paste at the playhead (Ctrl+V)', tools.paste, ui.clip ? '' : 'Paste · nothing copied'),
          small('fxa-repeat', 'Repeat after itself (Ctrl+B)', tools.repeat),
          small('fxa-remove', 'Remove the points (Delete)', tools.remove),
          jsx('span', { className: 'fxa-fill-l', children: 'Fill' }, 'fl'),
          seg('fxa-fill', '', [{ id: 'sine', label: '∿ Sine', title: 'Smooth swings inside the box' }, { id: 'saw', label: '⩘ Saw', title: 'Gradual rise, sharp drop' }, { id: 'square', label: '⊓ Square', title: 'Alternates between high and low' }], id => tools.fill(id)),
          seg('fxa-every', every, everyChoices.map(c => ({ ...c, title: `One cycle every ${c.label}` })), id => setAutomationUi({ every: id }))
        ] }, 'sel')
          : ui.clip && armedLane ? small('fxa-paste', 'Paste at the playhead (Ctrl+V)', tools.paste) : jsx('span', { className: 'fxa-hint', children: 'With Select or Ctrl+drag, you can mark a range to copy, repeat or fill.' }, 'h')
      ] }, 'bar')
    ] }, 'sub') : null,
    ...lanes.map((lane, i) => {
      const id = laneId(lane), armed = ui.armed === id
      const stale = names && names[lane.stage] !== lane.stageName
      const color = laneColor(lane.stage)
      return jsxs('div', { className: `mpro-trk fxa-row${armed ? ' is-armed' : ''}${stale ? ' is-stale' : ''}`, 'data-testid': 'fxa-lane', 'data-param': lane.param, 'data-stage': String(lane.stage), style: { '--fxa-c': color }, children: [
        tip(stale ? `${lane.stageName} is no longer effect ${lane.stage + 1} of ${ctx.chain}: this lane is not sent` : armed ? `Editing ${lane.label} on the waveform (Esc ends)` : `${lane.stageName} · ${lane.label} · edit on the waveform`,
          jsxs('div', { className: 'mpro-hd fxa-hd', role: 'button', tabIndex: 0, 'aria-pressed': armed, 'data-testid': 'fxa-lane-head',
          onClick: () => setAutomationUi({ armed: armed ? null : id }), onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setAutomationUi({ armed: armed ? null : id }) } }, children: [
            jsx('i', { className: 'fxa-dot', 'aria-hidden': 'true' }, 'd'),
            jsxs('span', { className: 'fxa-hd-t', children: [jsx('b', { children: lane.label }, 'l'), jsx('small', { children: lane.stageName }, 's')] }, 't'),
            jsx('button', { type: 'button', className: 'fxa-x', 'data-testid': 'fxa-lane-remove', 'aria-label': `Remove the ${lane.label} lane`,
              onClick: e => { e.stopPropagation(); if (armed) setAutomationUi({ armed: null }); editLanes(ctx.key, lanes.filter((_l, k) => k !== i), `Remove ${lane.label}`) }, children: '×' }, 'x')
          ] })),
        jsx('div', { className: 'fxa-body', children: jsx(AutomationCurve, { lane, viewStart, viewEnd, seconds, grid, tool: ui.tool, color, onCommit: commit(i, lane.label),
          sel: ui.sel && ui.sel.lane === id ? ui.sel : null, onSelect: next => setAutomationUi({ sel: next }) }) }, 'b')
      ] }, id)
    })
  ] })
}

/** Over the waveform (timing.overWave): every lane's curve, the armed one editable on top of the sound. */
function AutomationOverlay({ viewStart = 0, viewEnd = 0 }) {
  const ctx = useValue($automation), ui = useValue($automationUi)
  const lanes = useLanes(ctx && ui.shown ? ctx.key : null)
  const armedLane = lanes.find(l => laneId(l) === ui.armed) || null
  useEffect(() => {
    if (!armedLane) return undefined
    const onKey = e => { if (e.key === 'Escape') setAutomationUi({ armed: null }) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [Boolean(armedLane)])
  if (!ctx || !ui.shown || !lanes.length) return null
  const seconds = Math.max(0.1, Number(ctx.seconds) || 0)
  const choices = snapChoices(ctx.beats)
  const grid = snapGrid(ctx.beats, choices.some(c => c.id === ui.snap) ? ui.snap : choices[0].id, seconds)
  const idx = armedLane ? lanes.indexOf(armedLane) : -1
  return jsxs('div', { className: `fxa-over${armedLane ? ' is-armed' : ''}`, 'data-testid': 'fxa-over', children: [
    ...lanes.filter(l => l !== armedLane).map(l => jsx(AutomationCurve, { lane: l, viewStart, viewEnd, seconds, editable: false, faint: true, color: laneColor(l.stage), testid: 'fxa-over-curve' }, laneId(l))),
    armedLane ? jsx(AutomationCurve, { lane: armedLane, viewStart, viewEnd, seconds, grid, tool: ui.tool, color: laneColor(armedLane.stage), testid: 'fxa-over-area',
      sel: ui.sel && ui.sel.lane === laneId(armedLane) ? ui.sel : null, onSelect: next => setAutomationUi({ sel: next }),
      onCommit: (points, what) => editLanes(ctx.key, lanes.map((l, k) => (k === idx ? { ...l, points } : l)), `${armedLane.label} · ${what}`) }, 'armed') : null,
    armedLane ? jsxs('span', { className: 'fxa-chip', style: { '--fxa-c': laneColor(armedLane.stage) }, 'data-testid': 'fxa-over-chip', children: [
      jsx('i', { className: 'fxa-dot', 'aria-hidden': 'true' }, 'd'),
      `${armedLane.stageName} · ${armedLane.label}`,
      tip('Stop editing on the waveform (Esc). The lane stays in its row under the waveform; click its name to edit it again.', jsx('button', { type: 'button', className: 'fxa-done', 'data-testid': 'fxa-over-done', onClick: () => setAutomationUi({ armed: null }), children: 'Done' }))
    ] }, 'chip') : null
  ] })
}

const AUTOMATION_LANES_CSS = AUTOMATION_CURVE_CSS + AUTOMATION_RACK_CSS + `
.fxa-group{display:block}
.fxa-row{height:${LANE_ROW_H}px;border-bottom:1px solid var(--fw-line);background:var(--ui-bg-editor,var(--ui-bg-chrome))}
.fxa-done{margin-left:4px;padding:0 6px;height:var(--fxa-btn);border:1px solid color-mix(in srgb,var(--fxa-c,#fff) 50%,transparent);border-radius:var(--fw-r2,4px);background:transparent;color:inherit;font:inherit;font-size:.6875rem;cursor:pointer}
.fxa-row.is-sub{height:${SUB_ROW_H}px;background:color-mix(in srgb,var(--ui-bg-chrome) 40%,var(--ui-bg-editor,var(--ui-bg-chrome)))}
.fxa-range,.fxa-seltools{display:inline-flex;align-items:center;gap:6px;flex:none}
.fxa-bar .fxa-num{flex:none;width:54px;min-width:54px;max-width:54px;height:var(--fxa-ctl);padding:0 4px;font-size:.75rem}
.fxa-selt{font-variant-numeric:tabular-nums;color:var(--ui-text-primary)}
.fxa-fill-l{margin-left:6px;color:var(--ui-text-secondary)}
.fxa-row.is-head{height:${HEAD_ROW_H}px;background:color-mix(in srgb,var(--ui-bg-chrome) 60%,var(--ui-bg-editor,var(--ui-bg-chrome)))}
.fxa-row.is-stale{opacity:.45}
.fxa-row.is-armed{background:color-mix(in srgb,var(--fxa-c) 7%,var(--ui-bg-editor,var(--ui-bg-chrome)))}
.fxa-body{position:absolute;inset:5px 0}
.fxa-hd{display:flex;align-items:center;gap:6px;cursor:pointer;padding-right:2px}
.fxa-hd:hover{background:var(--fw-hover,rgba(255,255,255,.04))}
.fxa-row.is-armed>.fxa-hd{box-shadow:inset 3px 0 0 var(--fxa-c);color:var(--ui-text-primary)}
.fxa-hd-t{display:flex;flex-direction:column;min-width:0;flex:1 1 auto;line-height:1.15}
.fxa-hd-t>b,.fxa-hd-t>small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fxa-hd-t>b{font-weight:600}
.fxa-hd-t>small{font-weight:400;font-size:.6875rem!important;color:var(--ui-text-tertiary,var(--ui-text-secondary))}
.fxa-dot{flex:none;width:var(--fxa-dot);height:var(--fxa-dot);border-radius:var(--fxa-round);background:var(--fxa-c)}
.fxa-x{flex:none;width:var(--fxa-btn);height:var(--fxa-btn);padding:0;border:0;border-radius:var(--fw-r1,3px);background:none;color:var(--ui-text-secondary);font-size:var(--fw-fs-title,.875rem);line-height:1;cursor:pointer;opacity:.6}
.fxa-x:hover{opacity:1;background:var(--fw-hover,rgba(255,255,255,.06))}
.fxa-bar{position:absolute;inset:0;display:flex;align-items:center;gap:10px;padding:0 8px;font-size:.75rem;min-width:0;overflow:hidden}
.fxa-add{display:inline-flex;align-items:center;gap:4px;flex:none;min-width:max-content}
.fxa-bar .fxa-sel{flex:none;width:132px;min-width:132px;max-width:132px;height:var(--fxa-row);min-height:var(--fxa-row);padding:0 20px 0 6px;font-size:.75rem}
.fxa-btn{height:var(--fxa-row);min-height:var(--fxa-row);padding:0 8px;font-size:.75rem}
/* + Lane and Rack read as buttons at a glance: a filled face and a border, lit while the rack is open. */
.fxa-bar .fxa-cta{flex:none;padding:0 10px;font-weight:600;border:1px solid color-mix(in srgb,var(--ui-text-primary,#fff) 28%,transparent);background:color-mix(in srgb,var(--ui-text-primary,#fff) 10%,transparent);color:var(--ui-text-primary,inherit);border-radius:var(--fw-r2,4px);cursor:pointer}
.fxa-bar .fxa-cta:hover{background:color-mix(in srgb,var(--ui-text-primary,#fff) 18%,transparent);border-color:color-mix(in srgb,var(--ui-text-primary,#fff) 45%,transparent)}
.fxa-bar .fxa-cta[aria-pressed=true]{border-color:var(--ui-accent,#4c8dff);background:color-mix(in srgb,var(--ui-accent,#4c8dff) 22%,transparent)}
.fxa-bar .fxa-cta[aria-disabled=true]{opacity:.5;cursor:default}
.fxa-seg{display:inline-flex;flex:none;border:1px solid var(--fw-line);border-radius:var(--fw-r2,4px);overflow:hidden}
.fxa-segb{height:var(--fxa-ctl);padding:0 8px;border:0;background:none;color:var(--ui-text-secondary);font-size:.75rem;cursor:pointer}
.fxa-segb+.fxa-segb{border-left:1px solid var(--fw-line)}
.fxa-segb[aria-pressed=true]{background:var(--fw-row-sel,rgba(255,255,255,.08));color:var(--ui-text-primary)}
.fxa-hint{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ui-text-tertiary,var(--ui-text-secondary))}
.fxa-over{position:absolute;inset:8px 0;z-index:2;pointer-events:none}
.fxa-over.is-armed::before{content:'';position:absolute;inset:-8px 0;background:color-mix(in srgb,var(--ui-bg-editor,#16181c) 35%,transparent);pointer-events:none}
.fxa-over>.fxa-area{position:absolute;inset:0}
.fxa-over>.fxa-area.is-editable{pointer-events:auto}
.fxa-over.is-armed>.fxa-area.is-faint{opacity:.5}
.fxa-chip{position:absolute;left:6px;top:-2px;z-index:3;display:inline-flex;align-items:center;gap:6px;padding:1px 2px 1px 7px;border-radius:var(--fw-r2,4px);pointer-events:auto;font-size:.6875rem;color:var(--ui-text-primary);background:color-mix(in srgb,var(--ui-bg-chrome,#111) 85%,transparent);border:1px solid color-mix(in srgb,var(--fxa-c) 55%,transparent)}
`

export { FILL_EVERY_BEATS, AUTOMATION_LANES_CSS, AutomationLanes, AutomationOverlay, useAutomationHeight }
