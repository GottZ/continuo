// Audio page, Edit: the chain builder. Effects runs a saved chain of the artist's own VST3 plugins on the engine (the
// comfyui-vst-chain node pack, 0.3 or later); this dialog builds and edits those chains from the plugins installed on
// the engine. Left: the engine's plugins (by name, never a path), filtered to effects by default, plus its built-in
// effects. Right: the chain in order, each stage movable, bypassable and removable; a stage of an edited chain keeps
// every setting it has (the engine copies it by index). Save writes the chain on the engine
// (/audio/effects/chain/save) and Effects selects it. Every action is one /audio/effects route, each also an agent tool.
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, Input, atom, useValue } from "@hermes/plugin-sdk";
import { rest } from "../shared/api/runtime.js";
import { useEffect, useState } from "../shared/util/react.js";
import { FwButton, FwSeg } from "../shared/ui/primitives/slider.js";
import { CHAIN_KNOBS_CSS, StageKnobs } from "./audio-chain-knobs.js";
import { FW_TOKENS } from "../shared/ui/theme.js";
import { jsx, jsxs } from "react/jsx-runtime";

// null = closed; { mode: 'new' } or { mode: 'edit', name } = open.
const $chainBuilder = atom(null)
const CHAIN_NAME = /^[A-Za-z0-9][\w.-]{0,79}$/
const SHOWN = 200
const failure = out => (out && out.error && (out.error.message || out.error)) || (out && out.message) || 'The engine did not answer.'
const openChainBuilder = (open) => $chainBuilder.set(open)
const closeChainBuilder = () => $chainBuilder.set(null)

// The engine's plugin list is read once per session (a cold scan of every VST3 folder can take long on the engine).
let pluginCache = null
let addedCount = 0

/** The plugins and built-ins that match a search and a filter (effects hides instruments; built-in shows only those). */
function matchPlugins(list, query, filter) {
  const q = String(query || '').trim().toLowerCase()
  const has = text => !q || String(text || '').toLowerCase().includes(q)
  if (filter === 'builtin') return (list.builtins || []).filter(name => has(name)).map(name => ({ name, kind: 'builtin', vendor: 'Built-in' }))
  return (list.plugins || []).filter(p => (filter === 'all' || p.kind !== 'instrument') && (has(p.name) || has(p.vendor)))
}

/** A stage as the save route takes it: a kept stage by its index in the edited chain, else a plugin or built-in by name. */
function stageBody(stage) {
  const body = stage.keep != null ? { keep: stage.keep } : stage.kind === 'builtin' ? { builtin: stage.name } : { plugin: stage.name }
  if (stage.bypass) body.bypass = true
  else if (stage.keep != null && stage.wasBypassed) body.bypass = false
  if (stage.knobs && Object.keys(stage.knobs).length) body.knobs = { ...stage.knobs }
  return body
}

const movedText = knobs => { const n = Object.keys(knobs || {}).length; return n ? `${n} knob${n === 1 ? '' : 's'} moved` : null }

/** A typed name as a chain name: spaces become -, characters a chain name cannot hold are dropped. */
const chainName = text => String(text || '').replace(/\s+/g, '-').replace(/[^\w.-]/g, '').replace(/^[^A-Za-z0-9]+/, '').slice(0, 80)

/** Why Save cannot run now (null when it can). */
function saveReason({ name, stages, base, busy }) {
  if (busy) return 'Save · Saving'
  if (base && base.reading) return 'Save · Reading the chain'
  if (base && !base.editable) return 'Save · Chains with file paths can only be edited on the engine'
  if (!stages.length) return 'Save · The chain needs at least one plugin'
  if (!name) return 'Save · The chain needs a name'
  if (!CHAIN_NAME.test(name)) return 'Save · Name: letters, digits, . _ -'
  if (stages.length > 32) return 'Save · At most 32 stages'
  return null
}

function ChainBuilder({ onSaved }) {
  const open = useValue($chainBuilder)
  const [list, setList] = useState(pluginCache)
  const [base, setBase] = useState(null)
  const [stages, setStages] = useState([])
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('effect')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState(null)   // the stage (by key) whose knobs show

  useEffect(() => {
    if (!open) return undefined
    let live = true
    setNote(''); setQuery(''); setBusy(false); setBase(null); setStages([]); setDescription(''); setPicked(null)
    setName(open.mode === 'edit' ? open.name : '')
    if (!pluginCache) {
      void rest('/audio/effects/plugins', { method: 'POST', body: {}, timeoutMs: 180_000 }).catch(() => null).then(out => {
        if (!live) return
        if (out && out.ok) { pluginCache = { plugins: out.plugins || [], builtins: out.builtins || [] }; setList(pluginCache) } else setNote(failure(out))
      })
    }
    if (open.mode === 'edit' && open.name) {
      void rest('/audio/effects/chain', { method: 'POST', body: { name: open.name }, timeoutMs: 30_000 }).catch(() => null).then(out => {
        if (!live) return
        if (!out || !out.ok) { setNote(failure(out)); return }
        const chain = out.chain
        setBase(chain)
        setDescription(chain.description || '')
        // An example chain is never overwritten here: its edit is saved as the artist's own copy.
        if (chain.example) setName(`${chain.name}-mine`.slice(0, 80))
        setStages(chain.stages.map(s => ({ key: `k${s.index}`, keep: s.index, kind: s.kind, name: s.name, bypass: s.bypass, wasBypassed: s.bypass, settings: s.settings, knobs: {} })))
      })
    }
    return () => { live = false }
  }, [open && open.mode, open && open.name])

  if (!open) return null
  const add = item => {
    addedCount += 1
    const key = `n${addedCount}`
    setStages(list_ => [...list_, { key, keep: null, kind: item.kind === 'builtin' ? 'builtin' : 'plugin', name: item.name, bypass: false, settings: '', knobs: {} }])
    setPicked(key)
  }
  // A knob moved (position) or put back to the stage's own (null) on the picked stage; it travels with the stage.
  const editKnob = (param, pos) => setStages(list_ => list_.map(s => {
    if (s.key !== picked) return s
    const knobs = { ...s.knobs }
    if (pos == null) delete knobs[param]; else knobs[param] = pos
    return { ...s, knobs }
  }))
  const pickedStage = stages.find(s => s.key === picked) || null
  const move = (i, by) => setStages(list_ => {
    const j = i + by
    if (j < 0 || j >= list_.length) return list_
    const next = [...list_]; [next[i], next[j]] = [next[j], next[i]]; return next
  })
  const toggle = i => setStages(list_ => list_.map((s, k) => (k === i ? { ...s, bypass: !s.bypass } : s)))
  const remove = i => {
    if (stages[i] && stages[i].key === picked) setPicked(null)
    setStages(list_ => list_.filter((_s, k) => k !== i))
  }
  const why = saveReason({ name, stages, base: open.mode === 'edit' ? base || (note ? { editable: false } : { reading: true }) : null, busy })
  const save = async () => {
    if (why) return
    setBusy(true); setNote('')
    const editing = open.mode === 'edit' && base
    const body = { name, stages: stages.map(stageBody), ...(description ? { description } : {}),
      ...(editing ? { base: { name: base.name, revision: base.revision }, replace: name === base.name } : {}) }
    const out = await rest('/audio/effects/chain/save', { method: 'POST', body, timeoutMs: 60_000 }).catch(() => null)
    setBusy(false)
    if (!out || !out.ok) { setNote(failure(out)); return }
    closeChainBuilder()
    if (onSaved) onSaved(out.saved)
  }

  const found = list ? matchPlugins(list, query, filter) : []
  const browse = jsxs('div', { className: 'aei-cb-col', 'data-testid': 'aud-cb-browse', children: [
    jsx(Input, { 'data-testid': 'aud-cb-search', 'aria-label': 'Search plugins', placeholder: 'Search plugins or vendors', value: query, spellCheck: false,
      onChange: event => setQuery(event.target.value) }, 'q'),
    jsx('div', { className: 'aei-cb-filter', children: jsx(FwSeg, { label: 'Show', testid: 'aud-cb-filter', value: filter, onChange: setFilter, fill: true,
      options: [{ id: 'effect', label: 'Effects' }, { id: 'all', label: 'All' }, { id: 'builtin', label: 'Built-in' }] }) }, 'f'),
    jsx('div', { className: 'aei-cb-count', 'data-testid': 'aud-cb-count', children: list ? `${found.length}` : 'Reading the engine' }, 'n'),
    jsx('ul', { className: 'aei-cb-list', 'data-testid': 'aud-cb-plugins', children: found.slice(0, SHOWN).map(p => jsx('li', { children:
      jsxs('button', { type: 'button', className: 'aei-cb-plugin', 'data-testid': 'aud-cb-plugin', 'data-name': p.name, 'data-kind': p.kind, onClick: () => add(p), children: [
        jsx('span', { className: 'aei-cb-pname', children: p.name }, 'n'),
        jsx('span', { className: 'aei-cb-meta', children: [p.vendor, p.kind === 'instrument' ? 'Instrument' : null].filter(Boolean).join(' · ') }, 'v')
      ] }) }, p.name)) }, 'l')
  ] })
  const chain = jsxs('div', { className: 'aei-cb-col', 'data-testid': 'aud-cb-chain', children: [
    jsxs('div', { className: 'fw-dlg-row', children: [jsx('span', { className: 'fw-lbl', children: 'Name' }, 'l'),
      jsx(Input, { 'data-testid': 'aud-cb-name', 'aria-label': 'Chain name', value: name, placeholder: 'warm-vocal', spellCheck: false, maxLength: 80, onChange: event => setName(chainName(event.target.value)) }, 'i')] }, 'name'),
    jsxs('div', { className: 'fw-dlg-row', children: [jsx('span', { className: 'fw-lbl', children: 'About' }, 'l'),
      jsx(Input, { 'data-testid': 'aud-cb-about', 'aria-label': 'What the chain does', value: description, maxLength: 300, onChange: event => setDescription(event.target.value) }, 'i')] }, 'about'),
    stages.length
      ? jsx('ol', { className: 'aei-cb-stages', 'data-testid': 'aud-cb-stages', children: stages.map((s, i) => jsxs('li', { className: 'aei-cb-stage', 'data-testid': 'aud-cb-stage',
          'data-name': s.name, 'data-bypass': s.bypass ? 'true' : 'false', 'data-picked': s.key === picked ? 'true' : 'false', children: [
            jsx('span', { className: 'aei-cb-idx', children: String(i + 1) }, 'i'),
            jsxs('span', { className: 'aei-cb-sname', children: [jsx('span', { className: 'aei-cb-pname', children: s.name }, 'n'),
              jsx('span', { className: 'aei-cb-meta', children: [s.kind === 'builtin' ? 'Built-in' : null, s.settings || (s.keep == null ? 'Default settings' : null),
                movedText(s.knobs)].filter(Boolean).join(' · ') }, 'm')] }, 'n'),
            jsx(FwButton, { icon: 'sliders', 'aria-label': 'Knobs', title: 'Knobs', 'aria-pressed': s.key === picked, onClick: () => setPicked(s.key === picked ? null : s.key), 'data-testid': 'aud-cb-knobs-open' }, 'k'),
            jsx(FwButton, { icon: 'chev-up', 'aria-label': 'Move up', title: 'Move up', disabledReason: i === 0 ? 'Move up · first' : '', disabled: i === 0, onClick: () => move(i, -1), 'data-testid': 'aud-cb-up' }, 'u'),
            jsx(FwButton, { icon: 'chev', 'aria-label': 'Move down', title: 'Move down', disabledReason: i === stages.length - 1 ? 'Move down · last' : '', disabled: i === stages.length - 1, onClick: () => move(i, 1), 'data-testid': 'aud-cb-down' }, 'd'),
            jsx(FwButton, { icon: 'eye', 'aria-label': 'Bypass', title: s.bypass ? 'Turn on' : 'Bypass', 'aria-pressed': s.bypass, onClick: () => toggle(i), 'data-testid': 'aud-cb-bypass' }, 'b'),
            jsx(FwButton, { icon: 'x', 'aria-label': 'Remove', title: 'Remove', onClick: () => remove(i), 'data-testid': 'aud-cb-remove' }, 'x')
          ] }, s.key)) }, 'stages')
      : jsx('div', { className: 'aei-cb-empty', 'data-testid': 'aud-cb-empty', children: 'No plugins' }, 'empty')
  ] })
  return jsx(Dialog, { open: true, onOpenChange: next => { if (!next) closeChainBuilder() }, children:
    jsxs(DialogContent, { className: 'aei-cb', 'data-testid': 'aud-cb', fitContent: true, children: [
      jsx(DialogHeader, { children: jsx(DialogTitle, { children: open.mode === 'edit' ? `Edit chain · ${open.name}` : 'New chain' }) }, 'h'),
      jsxs('div', { className: 'aei-cb-body', children: [browse, chain,
        pickedStage
          ? jsx(StageKnobs, { stage: pickedStage, baseName: base && base.name, edits: pickedStage.knobs, onEdit: editKnob }, pickedStage.key)
          : jsx('div', { className: 'aei-cb-col aei-cb-empty', 'data-testid': 'aud-cb-noknobs', children: 'No stage chosen' }, 'k')] }, 'b'),
      note ? jsx('p', { className: 'aei-note', role: 'status', 'data-testid': 'aud-cb-note', children: note }, 'note') : null,
      jsxs(DialogFooter, { children: [
        why ? jsx('span', { className: 'aei-cb-why', 'data-testid': 'aud-cb-why', children: why.replace(/^Save · /, '') }, 'w') : null,
        jsx(FwButton, { variant: 'secondary', onClick: closeChainBuilder, 'data-testid': 'aud-cb-cancel', children: 'Cancel' }, 'c'),
        jsx(FwButton, { variant: 'primary', disabled: Boolean(why), disabledReason: why || '', onClick: () => void save(), 'data-testid': 'aud-cb-save', children: 'Save chain' }, 's')
      ] }, 'f')
    ] }) })
}

const CHAIN_BUILDER_CSS = CHAIN_KNOBS_CSS + `
[data-slot="dialog-content"].aei-cb{width:min(1240px,95vw);max-width:95vw}
.aei-cb{${FW_TOKENS};--aei-cb-body-h:min(460px,60vh);--aei-cb-stage-h:32px}
.aei-cb-filter{display:flex;flex:none}
.aei-cb-why{margin-right:auto;align-self:center;color:var(--fw-t3,var(--ui-text-secondary))}
.aei-cb-body{display:grid;grid-template-columns:minmax(0,0.9fr) minmax(0,1fr) minmax(0,1.3fr);gap:16px;min-height:var(--aei-cb-body-h)}
.aei-cb-stage[data-picked=true]{outline:1px solid var(--fw-accent,var(--ui-accent,currentColor))}
.aei-cb-col{display:flex;flex-direction:column;gap:8px;min-width:0;min-height:0}
.aei-cb-count{color:var(--fw-t3,var(--ui-text-secondary));font-size:var(--fw-fs-meta,.6875rem)}
.aei-cb-list,.aei-cb-stages{list-style:none;margin:0;padding:0;overflow:auto;max-height:min(380px,50vh);display:flex;flex-direction:column;gap:2px}
.aei-cb-plugin{display:flex;align-items:baseline;gap:8px;width:100%;min-height:var(--fw-ctl-h);padding:4px 8px;border:0;border-radius:var(--fw-r1,4px);background:transparent;color:inherit;text-align:left;cursor:pointer}
.aei-cb-plugin:hover,.aei-cb-plugin:focus-visible{background:var(--fw-s2,var(--chrome-action-hover))}
.aei-cb-pname{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aei-cb-meta{flex:none;max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--fw-t3,var(--ui-text-secondary));font-size:var(--fw-fs-meta,.6875rem)}
.aei-cb-stage{display:flex;align-items:center;gap:4px;min-height:var(--aei-cb-stage-h);padding:2px 4px;border-radius:var(--fw-r1,4px);background:var(--fw-s2,transparent)}
.aei-cb-stage[data-bypass=true] .aei-cb-sname{opacity:.5}
.aei-cb-idx{flex:none;width:18px;text-align:right;color:var(--fw-t3,var(--ui-text-secondary));font-size:var(--fw-fs-meta,.6875rem)}
.aei-cb-sname{flex:1 1 auto;min-width:0;display:flex;flex-direction:column}
.aei-cb-sname .aei-cb-meta{max-width:100%}
.aei-cb-empty{color:var(--fw-t3,var(--ui-text-secondary));padding:8px}
`

export { $chainBuilder, CHAIN_BUILDER_CSS, ChainBuilder, chainName, closeChainBuilder, matchPlugins, openChainBuilder, saveReason, stageBody }
