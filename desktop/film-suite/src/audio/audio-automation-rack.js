// Audio page, timeline: the effect rack. One small card per stage of the chosen chain, so its values are in front of
// you without opening the plugin: whether the stage is a built-in effect or a VST3, a bypass switch, the stage's Mix
// and its main knobs with the plugin's own value text. Any knob can join the card (More), and its lane button makes
// (or opens) the automation lane for it. Moved values wait until Save writes them to the chain on the engine
// (/audio/effects/chain/save, keeping every other setting); an example chain is saved as the artist's own copy, its
// lanes going with it. Revert drops the moved values.
import { Tip, atom, useValue } from "@hermes/plugin-sdk";
import { rest } from "../shared/api/runtime.js";
import { useEffect, useState } from "../shared/util/react.js";
import { FwSlider } from "../shared/ui/primitives/slider.js";
import { editLanes, laneColor, laneId, laneKey, lanesOf, setAutomationUi, setLanes, useLanes } from "./audio-automation.js";
import { forgetKnobs, knobText, readKnobs } from "./audio-chain-knobs.js";
import { jsx, jsxs } from "react/jsx-runtime";

const RACK_H = 150
const SHOWN = 3   // knobs a card shows besides Mix until more are added
const press = run => ({ role: 'button', tabIndex: 0, onClick: run, onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); run() } } })
const tip = (label, el) => (label ? jsx(Tip, { label, children: el }) : el)
const failure = out => (out && out.error && (out.error.message || out.error)) || (out && out.message) || 'The engine did not answer.'

// Moved values and added knobs, per chain (so hiding the rack keeps them): { [chain]: { edits, bypass, pins } }.
const $rack = atom({})
const rackOf = chain => $rack.get()[chain] || { edits: {}, bypass: {}, pins: {} }
const setRack = (chain, fn) => $rack.set({ ...$rack.get(), [chain]: fn(rackOf(chain)) })

/** The knob a stage is played with, when it is not Mix: a filter is swept by its cutoff. */
function mainKnob(stage, knobs) {
  if (!stage || !/filter/i.test(String(stage.name || ''))) return null
  return (knobs || []).find(k => /cutoff/i.test(k.param)) || null
}

/** A new lane for a knob of a stage, starting where the knob rests. */
function laneFor(stage, knob, position = knob.position) {
  const spec = { param: knob.param, label: knob.label, ...(knob.table ? { table: knob.table } : {}), ...(knob.steps ? { steps: knob.steps } : {}),
    ...(knob.range ? { range: knob.range, scale: knob.scale } : {}) }
  return { stage: stage.index, stageName: stage.name, param: knob.param, label: knob.label, knob: spec, points: [[0, position]] }
}

/** Opens the knob's lane on the waveform, making it first when it has none. */
function openLane(ctx, lanes, stage, knob, position) {
  const id = `${stage.index}:${knob.param}`
  if (!lanes.some(l => laneId(l) === id)) editLanes(ctx.key, [...lanes, laneFor(stage, knob, position)], `Add ${knob.label}`)
  setAutomationUi({ armed: id, shown: true })
}

/** Every stage's knobs ({ [index]: knobs | null while reading | [] when refused }), read once per chain revision. */
function useRackKnobs(ctx, stages) {
  const [knobs, setKnobs] = useState({})
  const key = ctx && stages ? `${ctx.chain}|${ctx.revision}|${stages.map(s => s.index).join(',')}` : ''
  useEffect(() => {
    if (!key) { setKnobs({}); return undefined }
    let live = true
    setKnobs({})
    for (const st of stages) {
      void readKnobs({ chain: ctx.chain, stage: st.index }).then(out => {
        if (!live) return
        let list = out && out.ok !== false ? out.knobs.filter(k => !k.locked) : []
        // Mix is a knob of every stage; the engine may list it, else it comes from the chain's own stage.
        if (!list.some(k => k.param === 'stage_mix')) list = [{ param: 'stage_mix', label: 'Mix', position: Number.isFinite(st.stage_mix) ? st.stage_mix : 1, range: [0, 1], scale: 'linear' }, ...list]
        setKnobs(cur => ({ ...cur, [st.index]: list }))
      })
    }
    return () => { live = false }
  }, [key])
  return knobs
}

function RackKnob({ ctx, lanes, stage, knob, value, moved, onMove, main = false }) {
  const id = `${stage.index}:${knob.param}`
  const lane = lanes.find(l => laneId(l) === id)
  const step = knob.steps ? 1 / (knob.steps - 1) : 0.001
  const label = knob.param === 'stage_mix' ? 'Mix' : knob.label
  return jsxs('div', { className: 'fxr-knob', 'data-testid': 'fxr-knob', 'data-param': knob.param, 'data-moved': moved ? 'true' : 'false', 'data-main': main ? 'true' : undefined, children: [
    tip(knob.label, jsx('span', { className: 'fxr-kl', children: label })),
    jsx(FwSlider, { label: `${stage.name} ${label}`, value, min: 0, max: 1, step, onChange: onMove }),
    jsx('span', { className: 'fxr-kv', 'data-testid': 'fxr-value', children: knobText(knob, value) }),
    tip(lane ? `${label} has a lane: on render it follows the lane, not this value. Click to edit it on the waveform.` : `Automate ${label}: a lane under the waveform`,
      jsx('span', { className: 'fxr-lane', 'data-testid': 'fxr-lane', 'aria-label': `${lane ? 'Edit' : 'Add'} the ${label} lane`, 'aria-pressed': Boolean(lane),
        ...press(() => openLane(ctx, lanes, stage, knob, value)), children: '〰\uFE0E' }))
  ] })
}

function RackCard({ ctx, lanes, stage, knobs, rack }) {
  const edits = rack.edits[stage.index] || {}
  const bypass = Object.prototype.hasOwnProperty.call(rack.bypass, stage.index) ? rack.bypass[stage.index] : Boolean(stage.bypass)
  const all = knobs || []
  const pins = rack.pins[stage.index] || []
  const mix = all.find(k => k.param === 'stage_mix')
  const main = mainKnob(stage, all)
  const rest_ = all.filter(k => k.param !== 'stage_mix' && k !== main)
  // The knob the stage is played with comes first (a filter's cutoff), then Mix, then the others.
  const shown = [...(main ? [main] : []), ...(mix ? [mix] : []), ...rest_.slice(0, SHOWN - (main ? 1 : 0)), ...rest_.slice(SHOWN - (main ? 1 : 0)).filter(k => pins.includes(k.param))]
  const more = rest_.slice(SHOWN - (main ? 1 : 0)).filter(k => !pins.includes(k.param))
  const move = param => v => setRack(ctx.chain, r => ({ ...r, edits: { ...r.edits, [stage.index]: { ...(r.edits[stage.index] || {}), [param]: v } } }))
  const kind = stage.kind === 'builtin' ? 'Built-in' : 'VST3'
  return jsxs('section', { className: `fxr-card${bypass ? ' is-off' : ''}`, 'data-testid': 'fxr-card', 'data-stage': String(stage.index), 'data-kind': stage.kind, style: { '--fxa-c': laneColor(stage.index) }, children: [
    jsxs('header', { className: 'fxr-head', children: [
      jsx('i', { className: 'fxa-dot', 'aria-hidden': 'true' }, 'd'),
      tip(`Effect ${stage.index + 1} of ${ctx.chain}`, jsx('b', { className: 'fxr-name', children: stage.name })),
      tip(stage.kind === 'builtin' ? 'An effect built into the engine (no plugin needed)' : 'A VST3 plugin installed on the engine',
        jsx('span', { className: 'fxr-kind', 'data-testid': 'fxr-kind', children: kind })),
      tip(bypass ? `Turn ${stage.name} on` : `Bypass ${stage.name}`, jsx('span', { className: 'fxr-pow', 'data-testid': 'fxr-bypass', 'aria-label': `${stage.name} on`, 'aria-pressed': !bypass,
        ...press(() => setRack(ctx.chain, r => ({ ...r, bypass: { ...r.bypass, [stage.index]: !bypass } }))), children: '⏻' }))
    ] }, 'h'),
    knobs == null ? jsx('span', { className: 'fxr-note', children: 'Reading the knobs' }, 'r')
      : shown.map(k => jsx(RackKnob, { ctx, lanes, stage, knob: k, value: Object.prototype.hasOwnProperty.call(edits, k.param) ? edits[k.param] : k.position,
        moved: Object.prototype.hasOwnProperty.call(edits, k.param), onMove: move(k.param), main: k === main }, k.param)),
    more.length ? jsxs('select', { className: 'fw-select fxr-more', 'data-testid': 'fxr-more', 'aria-label': `More knobs of ${stage.name}`, value: '',
      onChange: e => { const p = e.target.value; if (p) setRack(ctx.chain, r => ({ ...r, pins: { ...r.pins, [stage.index]: [...(r.pins[stage.index] || []), p] } })) }, children: [
        jsx('option', { value: '', children: `+ Knob (${more.length})` }, ''), ...more.map(k => jsx('option', { value: k.param, children: k.label }, k.param))] }, 'more') : null
  ] })
}

/** The rack row: a card per stage, then Save / Revert once a value moved. */
function AutomationRack({ ctx, stages }) {
  const all = useValue($rack)
  const lanes = useLanes(ctx.key)
  const knobs = useRackKnobs(ctx, stages)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const rack = all[ctx.chain] || { edits: {}, bypass: {}, pins: {} }
  const moved = Object.values(rack.edits).reduce((n, e) => n + Object.keys(e).length, 0) + Object.keys(rack.bypass).filter(i => {
    const st = (stages || []).find(s => String(s.index) === String(i)); return st && Boolean(st.bypass) !== rack.bypass[i] }).length
  const example = Boolean(ctx.example)
  const target = example ? `${ctx.chain}-mine`.slice(0, 80) : ctx.chain
  const save = async () => {
    if (!moved || busy || !stages) return
    setBusy(true); setNote('')
    const body = { name: target, base: { name: ctx.chain, revision: ctx.revision }, replace: !example || (ctx.names || []).includes(target),
      stages: stages.map(st => {
        const e = { ...(rack.edits[st.index] || {}) }
        const out = { keep: st.index }
        if (Object.prototype.hasOwnProperty.call(e, 'stage_mix')) { out.stage_mix = e.stage_mix; delete e.stage_mix }
        if (Object.keys(e).length) out.knobs = e
        if (Object.prototype.hasOwnProperty.call(rack.bypass, st.index)) out.bypass = rack.bypass[st.index]
        return out
      }) }
    const out = await rest('/audio/effects/chain/save', { method: 'POST', body, timeoutMs: 60_000 }).catch(() => null)
    setBusy(false)
    if (!out || !out.ok) { setNote(failure(out)); return }
    forgetKnobs(ctx.chain); forgetKnobs(target)
    if (target !== ctx.chain && !lanesOf(laneKey(ctx.project, ctx.track, target)).length && lanes.length) setLanes(laneKey(ctx.project, ctx.track, target), lanes)
    setRack(ctx.chain, r => ({ ...r, edits: {}, bypass: {} }))
    if (target !== ctx.chain) setRack(target, () => ({ edits: {}, bypass: {}, pins: rack.pins }))
    if (ctx.saved) ctx.saved(out.saved || target)
  }
  return jsxs('div', { className: 'mpro-trk fxa-row is-rack', 'data-testid': 'fxr-row', children: [
    jsxs('div', { className: 'mpro-hd fxr-hd', children: [
      jsx('span', { className: 'mpro-hd-name', children: jsx('span', { className: 'mpro-hd-full', children: 'Rack' }) }, 'n'),
      jsx('small', { className: 'fxr-moved', 'data-testid': 'fxr-moved', children: moved ? `${moved} moved` : ctx.chain }, 'm'),
      moved ? tip(example ? `Save as ${target} (the example stays as it is)` : `Save into ${ctx.chain}`, jsx('button', { type: 'button', className: 'fw-btn fw-btn-primary fxa-btn', 'data-testid': 'fxr-save',
        'aria-disabled': busy ? 'true' : undefined, onClick: () => void save(), children: busy ? 'Saving' : example ? 'Save copy' : 'Save' })) : null,
      moved ? jsx('button', { type: 'button', className: 'fw-btn fw-btn-ghost fxa-btn', 'data-testid': 'fxr-revert', onClick: () => { setNote(''); setRack(ctx.chain, r => ({ ...r, edits: {}, bypass: {} })) }, children: 'Revert' }, 'rv') : null
    ] }, 'hd'),
    jsxs('div', { className: 'fxr-cards', 'data-testid': 'fxr-cards', children: [
      note ? jsx('p', { className: 'fxr-err', role: 'alert', 'data-testid': 'fxr-note', children: note }, 'note') : null,
      ...(stages || []).map(st => jsx(RackCard, { ctx, lanes, stage: st, knobs: knobs[st.index], rack }, `${st.index}${st.name}`))
    ] }, 'c')
  ] })
}

const AUTOMATION_RACK_CSS = `
.fxa-row.is-rack{height:${RACK_H}px}
.fxr-hd{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:4px}
.fxr-moved{color:var(--ui-text-secondary);font-size:.6875rem;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fxr-cards{flex:1 1 auto;min-width:0;display:flex;gap:6px;padding:6px;overflow-x:auto;overflow-y:hidden;align-items:stretch}
.fxr-card{flex:none;width:208px;display:flex;flex-direction:column;gap:2px;padding:4px 6px;border-radius:var(--fw-r2,4px);border:1px solid color-mix(in srgb,var(--fxa-c) 35%,transparent);background:color-mix(in srgb,var(--fxa-c) 6%,var(--ui-bg-chrome));overflow:hidden}
.fxr-card.is-off{opacity:.55}
.fxr-head{display:flex;align-items:center;gap:6px;min-height:var(--fxa-ctl)}
.fxr-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.75rem}
.fxr-kind{flex:none;padding:0 5px;border-radius:var(--fw-r1,3px);font-size:.625rem;line-height:var(--fxa-tag-lh);border:1px solid color-mix(in srgb,var(--ui-text-secondary) 40%,transparent);color:var(--ui-text-secondary)}
.fxr-card[data-kind=plugin] .fxr-kind{color:var(--fxa-c);border-color:color-mix(in srgb,var(--fxa-c) 60%,transparent)}
.fxr-pow{flex:none;display:inline-grid;place-items:center;width:var(--fxa-ctl);height:var(--fxa-btn);padding:0;border:0;border-radius:var(--fw-r1,3px);background:transparent;color:var(--ui-text-secondary);cursor:pointer;font-size:.75rem}
.fxr-pow[aria-pressed=true]{color:var(--fxa-c)}
.fxr-knob{display:grid;grid-template-columns:52px minmax(0,1fr) 52px 18px;align-items:center;gap:4px;min-height:var(--fxa-ctl)}
.fxr-card input.fw-slider{-webkit-appearance:none;appearance:none;min-width:0;width:100%;height:var(--fxa-slider);margin:0;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;outline-offset:2px}
.fxr-card input.fw-slider::-webkit-slider-runnable-track{height:var(--fxa-track);border-radius:var(--fw-r0,2px);background:linear-gradient(90deg,var(--fxa-c) var(--v),color-mix(in srgb,var(--ui-text-secondary) 30%,transparent) var(--v))}
.fxr-card input.fw-slider::-webkit-slider-thumb{-webkit-appearance:none;width:var(--fxa-pt);height:var(--fxa-pt);margin-top:-3.5px;border-radius:var(--fxa-round);background:var(--ui-text-primary);border:0;box-shadow:0 0 0 1px var(--fw-cast,color-mix(in srgb,#000 40%,transparent))}
.fxr-knob[data-main=true] .fxr-kl{color:var(--fxa-c);font-weight:600}
.fxr-knob[data-moved=true] .fxr-kl{font-weight:600;color:var(--ui-text-primary)}
.fxr-kl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.6875rem;color:var(--ui-text-secondary)}
.fxr-kv{text-align:right;font-variant-numeric:tabular-nums;font-size:.6875rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fxr-lane{display:inline-grid;place-items:center;width:var(--fxa-btn);height:var(--fxa-btn);padding:0;border:0;border-radius:var(--fw-r1,3px);background:transparent;color:var(--ui-text-secondary);cursor:pointer;font-size:.6875rem;line-height:var(--fxa-btn)}
.fxr-lane:hover{background:var(--chrome-action-hover,rgba(127,127,127,.2))}
.fxr-lane[aria-pressed=true]{color:var(--fxa-c);background:color-mix(in srgb,var(--fxa-c) 18%,transparent)}
.fxa-bar .fxr-more,.fxr-card .fxr-more{height:var(--fxa-ctl);min-height:var(--fxa-ctl);margin-top:auto;padding:0 20px 0 6px;font-size:.6875rem}
.fxr-note{color:var(--ui-text-secondary);font-size:.6875rem}
.fxr-err{flex:none;align-self:center;max-width:280px;margin:0;color:var(--ui-danger,#e5484d);font-size:.75rem}
`

export { $rack, AUTOMATION_RACK_CSS, AutomationRack, RACK_H, laneFor, mainKnob, openLane }
