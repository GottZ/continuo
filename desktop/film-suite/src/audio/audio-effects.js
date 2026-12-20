// Audio page, Edit: effects. A saved chain of the artist's own VST3 plugins (the comfyui-vst-chain node pack on the local
// engine) runs on the open sound file. The state lives here (AudioEffects renders nothing); the inspector's Effects
// section shows and drives it with the same functions the agent's bridge action `effects` calls. Every action is one
// /audio/effects route, each also an agent tool (continuo_audio_effects_*). The source is never changed; Play and Add act
// on the exact result that was heard (its result_id).
import { Tip, atom, useValue } from "@hermes/plugin-sdk";
import { rest } from "../shared/api/runtime.js";
import { frameJob } from "../page/frame/frame-jobs.js";
import { useEffect, useRef, useState } from "../shared/util/react.js";
import { FwButton, FwSelect, FwSeg } from "../shared/ui/primitives/slider.js";
import { $shootContext } from "../shared/api/state.js";
import { jsx, jsxs } from "react/jsx-runtime";
import { requestContext } from "../project/context/request-context.js";
import { CHAIN_BUILDER_CSS, ChainBuilder, openChainBuilder } from "./audio-chain-builder.js";
import { shootMediaApi } from "../shoot/workbench.js";
import { $automation, $automationUi, laneKey, lanesForEngine, lanesOf, setAutomationUi, useLanes } from "./audio-automation.js";
import { $hear, useLiveVoice } from "./audio-effects-live.js";

// What the inspector's Effects section reads (null = no sound file open in Edit).
const $audioEffectsView = atom(null)
// The last applied result of the song open in Audio, for Use in Cut ("Effects · <chain>"): its chain, length and the
// Add to Media that makes it a project file the Cut can place. Kept while the Effects section is closed too.
const $audioEffectsResult = atom(null)
const TARGETS = [-14, -16, -23]
const failure = out => (out && out.error && (out.error.message || out.error)) || (out && out.message) || 'Effects are unavailable.'
const minus = n => String(n).replace('-', '−')
const fileName = path => String(path || '').split(/[\\/]/).pop()

/** The loudness choices: Off, then the three targets and the chain's own target (when it is none of them), loudest first. */
function loudnessOptions(chainTarget) {
  const targets = typeof chainTarget === 'number' && !TARGETS.includes(chainTarget) ? [...TARGETS, chainTarget] : TARGETS
  const ids = ['off', ...[...targets].sort((a, b) => b - a).map(String)]
  return ids.map(id => ({ id, label: id === 'off' ? 'Off' : minus(id) }))
}
/** The selected choice of a setting ({loudness, target}) for a chain whose own target is chainTarget. */
function loudnessId(setting, chainTarget) {
  if (setting.loudness === 'off') return 'off'
  if (setting.loudness === 'target') return String(setting.target)
  return typeof chainTarget === 'number' ? String(chainTarget) : 'off'
}
/** A choice back to a setting: the chain's own value stays "chain default", so the same sound is the same result. */
function loudnessSetting(id, chainTarget) {
  if (id === loudnessId({ loudness: 'chain' }, chainTarget)) return { loudness: 'chain', target: null }
  if (id === 'off') return { loudness: 'off', target: null }
  const n = Number(id)
  return TARGETS.includes(n) ? { loudness: 'target', target: n } : { loudness: 'chain', target: null }
}
/** The measured facts of a result as one value: loudness (or "not measurable"), true peak, channels, length.
 *  A number and its unit are joined by a no-break space, so a narrow row never leaves a unit alone on a line. */
function measuredText(m) {
  if (!m) return ''
  const loud = m.lufs == null ? 'not measurable' : `${minus(m.lufs.toFixed(1))}\u00a0LUFS`
  const peak = m.true_peak_dbtp == null ? '' : ` · ${minus(m.true_peak_dbtp.toFixed(1))}\u00a0dBTP`
  const longer = m.longer_by_seconds > 0.05 ? ` · +${m.longer_by_seconds.toFixed(1)}\u00a0s` : ''
  return `${loud}${peak} · ${m.channels === 1 ? 'mono' : 'stereo'}${longer}`
}

const clockText = s => { const t = Math.max(0, Number(s) || 0); return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}` }

/** The effects state of the open file. `api` (a ref) receives the same functions for the agent bridge. */
function AudioEffects({ track, approvedRoots, project: given = null, visible = true, api = null, seconds: songSeconds = 0, beats = null, range = null, playheadRef = null, beatsPerBar = 4 }) {
  const context = useValue($shootContext)
  const project = (context && context.project) || given
  const [chain, setChainState] = useState(null)
  const [setting, setSetting] = useState({ loudness: 'chain', target: null })
  const [info, setInfo] = useState(null)
  const [result, setResult] = useState(null)
  const [preview, setPreview] = useState(null)  // the last preview rendered (IN -> OUT), played looped
  const [job, setJob] = useState(null)
  const [note, setNote] = useState('')
  const [playing, setPlaying] = useState('')
  const [reread, setReread] = useState(0)  // a chain saved in the chain builder: read the list again
  const [heard, setHeard] = useState(null)  // the latest render of this song and chain: the timeline's Play hears it
  const [readSig, setReadSig] = useState('')  // the settings the last read answered for
  const failedSig = useRef('')  // an automatic render refused for these settings is not tried again
  const hear = useValue($hear)
  const audio = useRef(null)
  // The Jobs list entry of the run in progress: settled whenever the run leaves this page's view, never left open.
  const settleRef = useRef(null)
  const settle = () => { const fn = settleRef.current; settleRef.current = null; if (fn) fn() }
  const base = { path: track, ...requestContext(approvedRoots || [], project) }
  const body = { ...base, ...(chain ? { chain } : {}), loudness: setting.loudness, ...(setting.loudness === 'target' ? { target_lufs: setting.target } : {}) }
  const chains = (info && info.chains) || []
  const row = chains.find(c => c.name === chain) || null
  const savedRef = useRef(() => {})
  // Automation lanes of this song and chain: sent with the read (the kept render of this drawing) and with Apply.
  const lanes = useLanes(track && chain ? laneKey(project, track, chain) : null)
  const automation = lanesForEngine(lanes, row ? row.stages : null)
  const autoSig = automation ? JSON.stringify(automation) : ''
  const fileSeconds = Number(info && info.source && info.source.seconds) || Number(songSeconds) || 0
  if (automation) body.automation = automation
  // Everything a render depends on: a render for other settings is older, never shown as this one's result.
  const sig = [track, chain, row ? row.revision : '', setting.loudness, setting.target, autoSig].join('|')

  const read = async () => {
    if (!track) return
    const asked = sig
    const out = await rest('/audio/effects/read', { method: 'POST', body, timeoutMs: 30_000 }).catch(() => null)
    if (!out || !out.ok) {  // the reason stays on Apply, never an endless "reading"
      const message = failure(out)
      setNote(message)
      setInfo(prev => ({ ...(prev || { chains: [] }), readiness: { ready: false, state: 'refused', reason: message } }))
      return
    }
    setInfo(out)
    setResult(out.result || null)
    setReadSig(asked)
    if (!chain) { const first = (out.chains || []).find(c => c.runnable) || (out.chains || [])[0]; if (first) setChainState(first.name) }
  }
  const stopSound = () => { if (audio.current) { audio.current.pause(); URL.revokeObjectURL(audio.current.src) } audio.current = null; setPlaying('') }
  // An automatic render for the same song and chain keeps running through an edit: it is heard until the next is in.
  const keepJob = j => Boolean(j && j.status === 'running' && j.auto && j.sig.startsWith(`${track}|${chain}|`))
  useEffect(() => { if (!keepJob(jobRef.current)) { settle(); setJob(null) } setResult(null); setPreview(null); setNote(''); stopSound(); if (track && visible) void read() }, [track, chain, setting.loudness, setting.target, visible && 'v', reread, autoSig])
  // The lanes on the timeline edit this song and chain.
  useEffect(() => {
    $automation.set(track && chain && row && visible && fileSeconds > 0 ? { key: laneKey(project, track, chain), chain, revision: row.revision, seconds: fileSeconds, beats: beats || [], beatsPerBar, playheadRef,
      project, track, names: chains.map(c => c.name), saved: name => savedRef.current(name) } : null)
  }, [track, chain, row ? row.revision : '', visible, fileSeconds, beats ? beats.length : 0, project ? project.project_id : '', beatsPerBar, chains.map(c => c.name).join('|')])
  useEffect(() => () => $automation.set(null), [])
  useEffect(() => () => { stopSound(); settle() }, [])
  useEffect(() => { if (!visible) stopSound() }, [visible])
  useEffect(() => {
    if (!job || job.status !== 'running') return undefined
    let live = true
    const t = setInterval(async () => {
      const out = await rest('/audio/effects/status', { method: 'POST', body: { job_id: job.job_id }, timeoutMs: 15_000 }).catch(() => null)
      if (!live || !out) return
      if (!out.ok) { setJob(null); settle(); return }
      setJob(j => ({ ...j, ...out }))
      if (out.status === 'done') {
        if (job.kind === 'preview') { setPreview(out.result); void loop(out.result) }
        else if (job.sig === sigRef.current) setResult(out.result)
        else if (job.sig.startsWith(`${sigRef.current.split('|').slice(0, 2).join('|')}|`)) setHeard(out.result)  // older settings: heard until the newer render is in
        settle()
      }
      if (out.status === 'error') { setNote(failure(out)); if (job.auto) failedSig.current = job.sig; settle() }
      if (out.status === 'stopped') { setNote('Stopped; nothing was kept.'); settle() }
    }, 1000)
    return () => { live = false; clearInterval(t) }
  }, [job && job.job_id, job && job.status])

  const sigRef = useRef(sig)
  sigRef.current = sig
  const jobRef = useRef(job)
  jobRef.current = job
  // What the timeline's Play hears: the latest render of this song and chain (kept while a newer one renders).
  useEffect(() => { setHeard(null) }, [track, chain])
  useEffect(() => { if (result) setHeard(result) }, [result ? result.result_id : ''])
  useLiveVoice({ key: visible && heard ? heard.result_id : null, on: hear === 'effects', load: async () => {
    const out = await rest('/audio/effects/sound', { method: 'POST', body: { ...base, result_id: heard.result_id, which: 'result' }, timeoutMs: 120_000 }).catch(() => null)
    return out && out.ok ? new Blob([Uint8Array.from(atob(out.data_b64), c => c.charCodeAt(0))], { type: out.mime }) : null
  } })
  // Live: once the song has effects to hear (a render, or lanes), settings with no render of their own render by
  // themselves after a short quiet, so drawing a lane or moving a rack knob is heard without pressing Apply.
  const busy = Boolean(job && job.status === 'running')
  useEffect(() => {
    if (hear !== 'effects' || !visible || !track || !row || !row.runnable || busy || result || readSig !== sig || failedSig.current === sig) return undefined
    if (!heard && !lanes.length) return undefined
    const t = setTimeout(() => { void kitRef.current.apply({ auto: true }) }, 1200)
    return () => clearTimeout(t)
  }, [sig, readSig, busy, result ? result.result_id : '', hear, visible, heard ? heard.result_id : '', lanes.length])

  // The bridge may choose a chain or loudness in the same call: those arrive here, never through not-yet-rendered state.
  const apply = async (over = {}) => {
    if (!track) return { ok: false, reason_code: 'effects_no_file', message: 'No sound file open' }
    if (job && job.status === 'running') return { ok: false, reason_code: 'effects_running', message: 'Already running' }
    const use = chains.find(c => c.name === (over.chain || chain)) || null
    if (!use) return { ok: false, reason_code: 'effects_no_chain', message: 'No chain chosen' }
    const set = over.loudness ? loudnessSetting(over.loudness, use.defaults ? use.defaults.target_lufs : null) : setting
    setNote('')
    const lanesUsed = use.name === chain ? automation : lanesForEngine(lanesOf(laneKey(project, track, use.name)), use.stages)
    const sent = { ...base, chain: use.name, revision: use.revision, loudness: set.loudness, ...(set.loudness === 'target' ? { target_lufs: set.target } : {}), ...(lanesUsed ? { automation: lanesUsed } : {}),
      ...(over.preview ? { preview: over.preview } : {}) }
    const kind = over.preview ? 'preview' : 'apply'
    const out = await rest('/audio/effects/start', { method: 'POST', body: sent, timeoutMs: 60_000 }).catch(() => null)
    if (!out || !out.ok) {
      const message = failure(out)
      setNote(message)
      if (over.auto) failedSig.current = sig
      if (out && out.error && out.error.code === 'effects_chain_changed') void read()  // show the chain as it is now
      return { ok: false, reason_code: (out && out.error && out.error.code) || 'effects_unavailable', message }
    }
    if (out.status === 'done') {
      if (kind === 'preview') { setPreview(out.result); void loop(out.result) } else setResult(out.result)
      return { ok: true, status: 'done', job_id: null, result_id: out.result.result_id }
    }
    settle()
    if (!over.auto) frameJob('music', kind === 'preview' ? 'Effects preview' : 'Effects', () => new Promise(resolve => { settleRef.current = resolve })).catch(() => {})
    setJob({ ...out, kind, sig, auto: Boolean(over.auto) })
    return { ok: true, status: out.status, job_id: out.job_id }
  }
  const stop = async () => {
    if (!job || job.status !== 'running') return { ok: false, reason_code: 'effects_not_running', message: 'Nothing is running' }
    const out = await rest('/audio/effects/stop', { method: 'POST', body: { job_id: job.job_id }, timeoutMs: 15_000 }).catch(() => null)
    return out && out.ok ? { ok: true, status: out.status, job_id: job.job_id } : { ok: false, reason_code: 'effects_stop_failed', message: 'Could not stop' }
  }
  const play = async (which = 'result') => {
    if (audio.current) { const was = playing; stopSound(); if (was === which) return { ok: true, playing: false } }
    if (!result) return { ok: false, reason_code: 'effects_no_result', message: 'Nothing applied' }
    const out = await rest('/audio/effects/sound', { method: 'POST', body: { ...base, result_id: result.result_id, which }, timeoutMs: 120_000 }).catch(() => null)
    if (!out || !out.ok) { setNote(failure(out)); return { ok: false, reason_code: 'effects_sound_failed', message: failure(out) } }
    const bytes = Uint8Array.from(atob(out.data_b64), c => c.charCodeAt(0))
    const el = new Audio(URL.createObjectURL(new Blob([bytes], { type: out.mime })))
    audio.current = el
    setPlaying(which)
    el.addEventListener('ended', stopSound)
    await el.play().catch(() => {})
    return { ok: true, playing: which, result_id: result.result_id }
  }
  // Preview: IN -> OUT (up to a minute), or 15 s from the playhead without IN-OUT, rendered alone and played looped.
  const previewWindow = () => {
    const end0 = fileSeconds > 0 ? fileSeconds : Infinity
    if (range && range.end > range.start) return { start: Math.round(range.start * 1000) / 1000, end: Math.round(Math.min(range.end, range.start + 60, end0) * 1000) / 1000 }
    const at = Math.max(0, Number(playheadRef && playheadRef.current) || 0)
    const start = at >= end0 - 0.5 ? 0 : at
    return { start: Math.round(start * 1000) / 1000, end: Math.round(Math.min(start + 15, end0) * 1000) / 1000 }
  }
  const loop = async res => {
    stopSound()
    const out = await rest('/audio/effects/sound', { method: 'POST', body: { ...base, result_id: res.result_id, which: 'result' }, timeoutMs: 120_000 }).catch(() => null)
    if (!out || !out.ok) { setNote(failure(out)); return { ok: false, reason_code: 'effects_sound_failed', message: failure(out) } }
    const bytes = Uint8Array.from(atob(out.data_b64), c => c.charCodeAt(0))
    const el = new Audio(URL.createObjectURL(new Blob([bytes], { type: out.mime })))
    el.loop = true
    audio.current = el
    setPlaying('preview')
    const w = res.settings && res.settings.preview
    setNote(w ? `Preview · ${clockText(w.start)}–${clockText(w.end)} looping · loudness off` : 'Preview looping')
    await el.play().catch(() => {})
    return { ok: true, playing: 'preview', result_id: res.result_id }
  }
  const previewRun = async () => {
    if (playing === 'preview') { stopSound(); setNote(''); return { ok: true, playing: false } }
    return apply({ preview: previewWindow() })
  }
  const toMedia = async (forCut = false) => {
    if (!project || !project.project_id) return { ok: false, reason_code: 'effects_no_project', message: 'No project open' }
    if (!result) return { ok: false, reason_code: 'effects_no_result', message: 'Nothing applied' }
    if (forCut && (typeof result.source_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(result.source_sha256))) return { ok: false, message: 'Could not identify the original audio' }
    const out = await rest('/audio/effects/to-media', { method: 'POST', body: { ...base, project_ref: { project_id: project.project_id }, result_id: result.result_id }, timeoutMs: 120_000 }).catch(() => null)
    if (!out || !out.ok) { setNote(failure(out)); return { ok: false, reason_code: 'effects_to_media_failed', message: failure(out) } }
    if (forCut && (!out.added || !result.result_id || out.added.result_id !== result.result_id)) return { ok: false, message: 'Could not match the processed audio' }
    setNote(`In Media · ${out.folder}`)
    // Media lists folder files from its last read: read again so the new file shows in the column now.
    try { if (shootMediaApi) void Promise.resolve(shootMediaApi.refresh()).catch(() => {}) } catch { /* the column reads again when shown */ }
    return { ok: true, added: out.added.item_id, name: out.added.name, path: out.added.path || null, ...(forCut ? { dryRef: `file:${result.source_sha256}` } : {}) }
  }
  // While a run is in progress the choice stays put: a new choice would leave the run unseen.
  const setChain = name => {
    if (job && job.status === 'running') return { ok: false, reason_code: 'effects_running', message: 'You can change the chain once you stop the effects run.' }
    if (!chains.some(c => c.name === name)) return { ok: false, reason_code: 'effects_chain_unknown', message: 'No such chain' }
    setChainState(name)
    return { ok: true, chain: name }
  }
  const setLoudness = id => {
    if (job && job.status === 'running') return { ok: false, reason_code: 'effects_running', message: 'You can change loudness once you stop the effects run.' }
    const target = row && row.defaults ? row.defaults.target_lufs : null
    if (!loudnessOptions(target).some(o => o.id === id) && !['chain', ...TARGETS.map(String)].includes(id)) return { ok: false, reason_code: 'effects_loudness_invalid', message: 'Loudness is Off, −14, −16 or −23' }
    setSetting(id === 'chain' ? { loudness: 'chain', target: null } : loudnessSetting(id, target))
    return { ok: true, loudness: id }
  }
  const readiness = (info && info.readiness) || null
  const running = Boolean(job && job.status === 'running')
  const state = { chain, loudness: setting.loudness, target_lufs: setting.target, status: job ? job.status : result ? 'done' : 'none', progress: job ? job.progress : result ? 1 : 0,
    result_id: result ? result.result_id : null, measured: result ? result.measured : null, ready: readiness ? readiness.ready : null, state: readiness ? readiness.state : null }
  // A chain the builder just saved is chosen even before the list is read again (the read follows the choice).
  const chainSaved = name => { if (job && job.status === 'running') return; setChainState(name); setReread(n => n + 1) }
  savedRef.current = chainSaved  // the rack saves a chain from the timeline; Effects then reads the chains again
  const kit = { apply, stop, play: () => play('result'), playSource: () => play('source'), preview: previewRun, toMedia: () => toMedia(), setChain, setLoudness, chainSaved, state }
  if (api) api.current = kit
  const kitRef = useRef(kit)
  kitRef.current = kit
  // Bind Cut to this render and its source, not a later track in kitRef.current.
  const seconds = result && result.measured ? Number(result.measured.seconds) : 0
  useEffect(() => {
    $audioEffectsResult.set(track && result && seconds > 0 ? { track, chain: result.chain, seconds, resultId: result.result_id, project: project && project.project_id ? { project_id: project.project_id } : null, toMedia: () => toMedia(true) } : null)
  }, [track, result ? result.result_id : '', result ? result.source_sha256 : '', seconds, project ? project.project_id : ''])
  useEffect(() => () => $audioEffectsResult.set(null), [])

  const viewKey = `${track}|${chain}|${setting.loudness}|${setting.target}|${job ? job.status : ''}|${job ? Math.round((job.progress || 0) * 100) : ''}|${result ? result.result_id : ''}|${note}|${playing}|${readiness ? readiness.state : ''}|${chains.map(c => c.name + c.revision).join()}`
  useEffect(() => {
    const w = previewWindow()
    $audioEffectsView.set(track && visible ? { track, chain, row, chains, setting, info, result, running, runKind: job ? job.kind : '', pct: running ? Math.round((job.progress || 0) * 100) : 0, note, playing, kit,
      previewText: range && range.end > range.start ? `IN–OUT · ${clockText(w.start)}–${clockText(w.end)}` : `${clockText(w.start)}–${clockText(w.end)} from the playhead`,
      automation: { lanes: automation ? automation.length : 0, drawn: lanes.length, seconds: fileSeconds },
      live: { hear, heard: Boolean(heard), auto: Boolean(job && job.auto && job.status === 'running') } } : null)
  }, [viewKey, visible, autoSig, lanes.length, fileSeconds, range ? `${range.start}-${range.end}` : '', hear, heard ? heard.result_id : ''])
  useEffect(() => () => $audioEffectsView.set(null), [])
  return null
}

/** Why Apply cannot run now, as "Apply chain · reason" (null when it can). */
function applyReason(view) {
  if (!view.track) return 'Apply chain · No file open'
  const readiness = view.info && view.info.readiness
  if (!readiness) return 'Apply chain · Reading the engine'
  if (!readiness.ready && readiness.state !== 'chain_unavailable') return `Apply chain · ${readiness.reason || 'The engine is not ready'}`
  if (!view.row) return 'Apply chain · No chain'
  if (!view.row.runnable) return `Apply chain · ${view.row.reason || 'This chain cannot run on the engine'}`
  if (view.running) return 'Apply chain · Already running'
  return null
}

/** The inspector's Effects section (File · Engine · Chain · Loudness · Ceiling, Apply, the result row, Add to Media). */
function EffectsSection() {
  const view = useValue($audioEffectsView)
  if (!view) return null
  const { track, chain, row, chains, setting, info, result, running, runKind, pct, note, playing, kit, automation, previewText, live } = view
  const lanesShown = useValue($automationUi).shown
  const file = fileName(track)
  const readiness = info && info.readiness
  const engine = info && info.engine
  const notReady = readiness && !readiness.ready && readiness.state !== 'chain_unavailable'
  const target = row && row.defaults ? row.defaults.target_lufs : null
  const why = applyReason(view)
  // Building needs the pack on a reachable engine; a chain list with nothing runnable yet is exactly when it helps.
  const canBuild = Boolean(readiness && ['ready', 'chain_unavailable', 'no_chains'].includes(readiness.state))
  // The inspector's one row grammar (label column, control column), as Analysis and Markers.
  const prow = (label, ctl, key, testid) => jsxs('div', { className: 'fw-prow', children: [jsx('span', { className: 'fw-lbl', children: label }, 'l'),
    jsx('div', { className: 'fw-pctl aei-fx-ctl', 'data-testid': testid, children: ctl }, 'c')] }, key)
  return jsxs('div', { className: 'aei-fx', 'data-testid': 'aud-insp-effects', 'data-state': running ? 'running' : result ? 'done' : 'none', 'data-ready': readiness ? readiness.state : 'reading', children: [
    prow('File', file || '—', 'file', 'aud-fx-file'),
    prow('Engine', engine ? `${engine.label}${engine.local ? ' · Local' : ''}${notReady ? ' · not ready' : ''}` : '—', 'engine', 'aud-fx-engine'),
    notReady ? prow('Reason', readiness.reason, 'reason', 'aud-fx-reason') : null,
    prow('Chain', chains.length ? jsx(FwSelect, { label: 'Chain', value: chain || '', options: chains.map(c => c.name), onChange: name => kit.setChain(name) }) : 'No chains', 'chain', chains.length ? 'aud-fx-chain' : 'aud-fx-chain-none'),
    // The chain builder: a new chain from the engine's plugins, or the chosen one edited (the dialog saves on the engine).
    prow('Build', [
      jsx(FwButton, { variant: 'secondary', icon: 'plus', disabled: !canBuild, disabledReason: !canBuild ? 'New chain · the engine is not ready' : '', onClick: () => openChainBuilder({ mode: 'new' }), 'data-testid': 'aud-fx-new-chain', children: 'New chain' }, 'n'),
      jsx(FwButton, { variant: 'secondary', icon: 'pencil', disabled: notReady || !row, disabledReason: notReady || !row ? 'Edit chain · no chain chosen' : '', onClick: () => openChainBuilder({ mode: 'edit', name: chain }), 'data-testid': 'aud-fx-edit-chain', children: 'Edit' }, 'e')
    ], 'build', 'aud-fx-build'),
    // Automation: knobs of the chosen chain moving over the song (lanes kept per song and chain, sent with Apply).
    // The lanes themselves live on the timeline, under and over the waveform; this shows or hides them.
    prow('Automate', [
      jsx(FwButton, { variant: 'secondary', icon: 'kf-track', 'aria-pressed': lanesShown, disabled: notReady || !row || !(automation.seconds > 0),
        disabledReason: notReady || !row ? 'Lanes · no chain chosen' : !(automation.seconds > 0) ? 'Lanes · song length unknown' : '',
        onClick: () => setAutomationUi({ shown: !lanesShown, armed: null }), 'data-testid': 'aud-fx-automate', children: lanesShown ? 'Hide lanes' : 'Show lanes' }, 'a'),
      jsx('span', { className: 'aei-fx-meta', 'data-testid': 'aud-fx-lanes', children: automation.lanes ? `${automation.lanes} lane${automation.lanes === 1 ? '' : 's'}${automation.drawn > automation.lanes ? ` · ${automation.drawn - automation.lanes} for stages that moved` : ''}` : 'None' }, 'n')
    ], 'automate', 'aud-fx-automate-row'),
    // What the timeline's Play hears: the effects (the latest render, made again by itself after each edit) or the song.
    prow('Hear', [
      jsx(FwSeg, { label: 'Hear on the timeline', testid: 'aud-fx-hear', value: live.hear, onChange: id => $hear.set(id), options: [{ id: 'effects', label: 'Effects' }, { id: 'original', label: 'Original' }] }, 's'),
      jsx('span', { className: 'aei-fx-meta', role: 'status', 'data-testid': 'aud-fx-hear-state', children: live.hear !== 'effects' ? 'The song as it is'
        : live.auto ? `Rendering · ${pct} %` : result ? 'Up to date' : live.heard ? 'The last render' : 'No render' }, 't')
    ], 'hear', 'aud-fx-hear-row'),
    jsx(ChainBuilder, { onSaved: name => kit.chainSaved(name) }, 'builder'),
    // The full name, what it does and its stages stay visible (no tooltip carries them).
    row ? jsx('p', { className: 'aei-fx-about', 'data-testid': 'aud-fx-about', children: [row.name, row.description, row.stages.join(' → ')].filter(Boolean).join(' · ') }, 'about') : null,
    prow('Loudness', jsx(FwSeg, { label: 'Loudness', testid: 'aud-fx-loudness', value: loudnessId(setting, target), onChange: id => kit.setLoudness(id), fill: true,
      options: loudnessOptions(target).map(o => ({ ...o, attrs: { 'data-chain': o.id === loudnessId({ loudness: 'chain' }, target) ? 'true' : undefined } })) }), 'loud'),
    prow('Ceiling', `${minus(((info && info.contract && info.contract.ceiling_dbtp) ?? -1).toFixed(1))} dBTP`, 'ceiling', 'aud-fx-ceiling'),
    result && !running ? prow('Result', jsx('span', { className: 'aei-fx-name', 'data-testid': 'aud-fx-result', 'data-id': result.result_id, children: `${file.replace(/\.[^.]+$/, '')} · ${result.chain}${result.settings && result.settings.automation ? ` · ${result.settings.automation.lanes} lane${result.settings.automation.lanes === 1 ? '' : 's'}` : ''}` }), 'result') : null,
    // A/B: the result that was heard against its untouched source, at the same place in the inspector.
    result && !running ? prow('Listen', [
      jsx(FwButton, { variant: 'secondary', 'aria-pressed': playing === 'result', onClick: () => void kit.play(), 'data-testid': 'aud-fx-play', children: playing === 'result' ? 'Stop' : 'Play' }, 'p'),
      jsx(FwButton, { variant: 'secondary', 'aria-pressed': playing === 'source', onClick: () => void kit.playSource(), 'data-testid': 'aud-fx-source', children: playing === 'source' ? 'Stop' : 'Source' }, 's')
    ], 'listen') : null,
    result && !running ? prow('Check', measuredText(result.measured), 'check', 'aud-fx-measured') : null,
    prow('Run', running
      ? [jsx(FwButton, { variant: 'secondary', onClick: () => void kit.stop(), 'data-testid': 'aud-fx-stop', children: 'Stop' }, 's'),
         jsx('span', { className: 'mti-meta', role: 'status', 'data-testid': 'aud-fx-status', children: `${runKind === 'preview' ? 'Previewing' : 'Applying'} · ${pct} %` }, 't')]
      : [jsx(FwButton, { variant: 'secondary', className: 'mti-fill', disabled: Boolean(why), disabledReason: why || undefined, onClick: () => void kit.apply(), 'data-testid': 'aud-fx-apply', children: result ? 'Apply again' : 'Apply chain' }, 'a'),
         // Preview: hear the chain and its lanes on a short stretch before the whole song is rendered.
         why && playing !== 'preview'
           ? jsx(FwButton, { variant: 'secondary', icon: 'play', disabled: true, disabledReason: why.replace('Apply chain', 'Preview'), 'data-testid': 'aud-fx-preview', children: 'Preview' }, 'pv')
           : jsx(Tip, { label: playing === 'preview' ? 'Stop the preview' : `Preview ${previewText}, looped · loudness off`, children: jsx(FwButton, { variant: 'secondary', icon: playing === 'preview' ? 'stop' : 'play',
               'aria-pressed': playing === 'preview', onClick: () => void kit.preview(), 'data-testid': 'aud-fx-preview', children: playing === 'preview' ? 'Stop' : 'Preview' }) }, 'pv')], 'run'),
    // Its own row: beside Apply and Preview it ran past the inspector's edge.
    result && !running ? prow('Media', jsx(FwButton, { variant: 'secondary', className: 'mti-fill', onClick: () => void kit.toMedia(), 'data-testid': 'aud-fx-to-media', children: 'Add to Media' }), 'media') : null,
    note ? jsx('p', { className: 'aei-note', role: 'status', 'data-testid': 'aud-fx-note', children: note }, 'note') : null
  ] })
}

/** The section's head value: % while running, the result's chain when there is one, else none. */
function effectsValue(view) {
  if (!view) return 'none'
  if (view.running) return `${view.pct} %`
  return view.result ? view.result.chain : 'none'
}

const AUDIO_EFFECTS_CSS = CHAIN_BUILDER_CSS + `
.aei-fx-meta{color:var(--fw-t3,var(--ui-text-secondary));font-size:var(--fw-fs-meta,.6875rem);align-self:center}
.aei-fx{display:flex;flex-direction:column;gap:8px;min-width:0;padding:4px 12px 12px}
.aei-fx-ctl{display:flex;align-items:center;gap:4px;min-width:0}
.aei-fx-ctl .fw-select,.aei-fx-ctl .fw-seg{flex:1 1 auto;min-width:0;max-width:100%}
.aei-fx-ctl>.fw-btn,.aei-fx-ctl>*>.fw-btn{flex:none}
.aei-fx-about{margin:-4px 0 0;padding-left:76px;color:var(--fw-t3,var(--ui-text-secondary));font-size:var(--fw-fs-meta,.6875rem);overflow-wrap:anywhere}
.aei-fx-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`

export { $audioEffectsResult, $audioEffectsView, AUDIO_EFFECTS_CSS, AudioEffects, EffectsSection, applyReason, effectsValue, loudnessId, loudnessOptions, loudnessSetting, measuredText }
