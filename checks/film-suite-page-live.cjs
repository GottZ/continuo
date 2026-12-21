/**
 * film-suite-page-live.cjs — render the REAL plugin.js Film Suite page in
 * Chromium with a stand-in SDK and a fake backend, and drive it:
 * registration (route + sidebar nav + palette), module switch + persistence,
 * the shared Jobs panel (all states, mixed Image + Shoot, toggle persists),
 * the filmstrip (items + empty state), Shoot single-owner lease, no
 * horizontal scroll at 560x900, layout at 1600x1000, and the Shoot canvas
 * (step 4a): literal prompt in the captured /submit body, stage states, rail,
 * lease (a second mount neither renders the workbench nor polls).
 *
 *   node checks/film-suite-page-live.cjs <plugin.js> [--shots DIR] [--only 4c,Wan,...]
 *
 * Needs esbuild + react + react-dom + @tanstack/react-query + playwright from
 * Hermes' node_modules (NODE_PATH / HERMES_NODE_MODULES) and CHROME_EXE.
 * Proves flow and layout in a stub: the real app (theme, SDK components,
 * router, route tile) must still be checked by hand.
 *
 * Layout: this file is the harness (SDK stand-in, fake backend, install(),
 * shot(), vocabulary gate, run order). Every section lives in its own file in
 * checks/page-live/<name>.cjs as `module.exports = PL => async () => {...}` and
 * reaches harness state only through PL (live getters; setters for the shared
 * lets). New checks go into the section file of their area, never back here.
 * Files are LF (pinned in .gitattributes), so plain edit tools work on them.
 */
const fs = require('fs')
const path = require('path')
const { createHash } = require('node:crypto')
const evidenceStart = performance.now()
const ZONE = require('./lib/fixed-zone.cjs') // first: fixed TZ for Node-side date math; locale + timezoneId for the page
const TYPE_SCALE = require('./lib/type-scale.cjs') // also sets globalThis.__typeFloor for Node-side asserts
const os = require('os')

const FILE = process.argv[2]
if (!FILE) { console.error('usage: film-suite-page-live.cjs <plugin.js> [--shots DIR]'); process.exit(2) }
const shotsAt = process.argv.indexOf('--shots')
const SHOTS = shotsAt > 0 ? process.argv[shotsAt + 1] : null
const onlyAt = process.argv.indexOf('--only')
const ONLY = onlyAt > 0 ? new Set(process.argv[onlyAt + 1].split(',').map(s => s.trim().toLowerCase()).filter(Boolean)) : null
const evidenceJob = onlyAt > 0 ? process.argv[onlyAt + 1] : 'full'
const report = process.env.CONTINUO_GATE_EVENTS === '1'
  ? row => fs.writeSync(1, 'RECHECK ' + JSON.stringify({ ...row, elapsed_ms: performance.now() - evidenceStart }) + '\n')
  : null
report?.({ event: 'start', job: evidenceJob })
const want = name => !ONLY || ONLY.has(name.toLowerCase())
// The core walk-through plus the whole-run gates (empty state, vocabulary coverage, C21 identity).
// `--only core` runs exactly that, so the release gate can shard the sections over browsers.
const CORE = !ONLY || ONLY.has('core')
// R3 part B (object selection) switches the Object tool on in the rail.
const R3_OBJECT = require('./music-bridge.cjs').loadRuntime(FILE).hooks.FW_OBJECT_LIVE
const NM = require('../tools/node-packages.cjs').checkModules()
const esbuild = require(path.join(NM, 'esbuild'))
const { chromium } = require(path.join(NM, 'playwright'))
const work = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'film-suite-page-'))

// SDK stand-in: real React Query (the app's own client semantics), a real
// nanostores-like atom, plain elements for UI, and a relativeTime that throws
// exactly like the app's (Intl.RelativeTimeFormat on a non-finite number).
// The SDK's OS and folder doors (ctx.os, ctx.files) as the host ships them (w39-p4-sdk).
const SDK_DOORS = require('./lib/sdk-doors.cjs')
const SDK = `
import React from 'react'
import { createPortal } from 'react-dom'
import { useQuery as rqUseQuery } from '@tanstack/react-query'
const h = React.createElement
const el = tag => ({ className, children, size, variant, ...rest }) => h(tag, { className, ...rest }, children)
export const atom = value => { const a = { value, subs: new Set(), get: () => a.value, set: v => { a.value = v; a.subs.forEach(f => f()) }, listen: f => { a.subs.add(f); return () => a.subs.delete(f) } }; return a }
export const useValue = a => { const [, force] = React.useReducer(x => x + 1, 0); React.useEffect(() => a ? a.listen(force) : undefined, [a]); return a ? a.value : null }
export const useQuery = opts => rqUseQuery(opts)
export const Badge = el('span'), EmptyState = ({ title, className }) => h('div', { className, 'data-empty': '1' }, title)
export const Button = ({ children, onClick, disabled, className, title, variant, type, size, ...rest }) => h('button', { ...rest, onClick, disabled, className, title, type: type || 'button', 'data-variant': variant || 'default' }, children)
export const Input = ({ value, onChange, placeholder, className, ...rest }) => h('input', { value, onChange, placeholder, className, 'aria-label': rest['aria-label'], 'data-testid': rest['data-testid'], readOnly: rest.readOnly, title: rest.title, onKeyDown: rest.onKeyDown, spellCheck: rest.spellCheck, style: rest.style })
export const Textarea = ({ value, onChange, placeholder, rows }) => h('textarea', { value, onChange, placeholder, rows })
export const GlyphSpinner = () => h('span', { 'data-spinner': '1' }, '◌')
export const StatusDot = ({ tone }) => h('span', { 'data-dot': tone }, '●')
export const Select = ({ children, value }) => h('div', { 'data-select': value }, children)
export const SelectTrigger = ({ children }) => h('div', null, children)
export const SelectValue = ({ placeholder }) => h('span', null, placeholder)
export const SelectContent = ({ children }) => h('div', { hidden: true }, children)
export const SelectItem = ({ children }) => h('div', null, children)
export const relativeTime = (targetMs, nowMs = Date.now()) => {
  if (typeof targetMs !== 'number' || !Number.isFinite(targetMs)) throw new RangeError('Value need to be finite number for Intl.RelativeTimeFormat.prototype.format()')
  const s = Math.round((targetMs - nowMs) / 1000)
  return new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(Math.abs(s) < 60 ? s : Math.round(s / 60), Math.abs(s) < 60 ? 'second' : 'minute')
}
export const cn = (...a) => a.filter(Boolean).join(' ')
export const KbdGroup = ({ keys }) => h('span', { 'data-kbd': '1' }, (keys || []).map(k => h('kbd', { key: k }, k)))
export const SegmentedControl = ({ options, value, onChange, className }) => h('div', { className: 'seg ' + (className || ''), role: 'group' },
  options.map(o => h('button', { key: o.id, type: 'button', 'aria-pressed': value === o.id, 'data-seg': o.id, onClick: () => onChange(o.id) }, o.label)))
export const Codicon = () => null, CopyButton = () => null, Switch = () => null
export const Tip = ({ children }) => children
export const DropdownMenu = ({ children }) => h('div', { 'data-menu': '1', style: { display: 'contents' } }, children)
export const DropdownMenuTrigger = ({ children }) => children
export const DropdownMenuContent = ({ children }) => h('div', { role: 'menu', hidden: true }, children)
export const DropdownMenuItem = ({ children, onSelect }) => h('button', { type: 'button', role: 'menuitem', onClick: () => onSelect && onSelect() }, children)
export const DropdownMenuSeparator = () => h('hr', { role: 'separator' })
// Dialog stand-in shaped like the app's Radix Dialog: portals to body, Esc and an outside pointerdown go through onEscapeKeyDown / onPointerDownOutside first and close via onOpenChange(false) unless prevented.
const DialogCtx = React.createContext(null)
export const Dialog = ({ open, onOpenChange, children }) => open ? h(DialogCtx.Provider, { value: { onOpenChange: onOpenChange || (() => {}) } }, children) : null
export const DialogContent = ({ children, className, showCloseButton = true, onEscapeKeyDown, onPointerDownOutside, onInteractOutside, onOpenAutoFocus, overlayClassName, bodyClassName, fitContent, blurBackdrop, banner, bannerTone, chrome, ...rest }) => {
  const ctx = React.useContext(DialogCtx); const ref = React.useRef(null)
  React.useEffect(() => {
    const node = ref.current
    const first = node && node.querySelector('input,button:not([disabled]),[tabindex]')
    if (first && !node.contains(document.activeElement)) first.focus()
    const key = e => { if (e.key !== 'Escape') return; let prevented = false; const ev = { preventDefault: () => { prevented = true }, key: e.key }; if (onEscapeKeyDown) onEscapeKeyDown(ev); if (!prevented) ctx.onOpenChange(false) }
    const down = e => { if (!node || node.contains(e.target)) return; let prevented = false; const ev = { preventDefault: () => { prevented = true }, target: e.target }; if (onPointerDownOutside) onPointerDownOutside(ev); if (!prevented && onInteractOutside) onInteractOutside(ev); if (!prevented) ctx.onOpenChange(false) }
    document.addEventListener('keydown', key, true); document.addEventListener('pointerdown', down, true)
    return () => { document.removeEventListener('keydown', key, true); document.removeEventListener('pointerdown', down, true) }
  }, [ctx, onEscapeKeyDown, onPointerDownOutside, onInteractOutside])
  return createPortal(h(React.Fragment, null,
    h('div', { 'data-slot': 'dialog-overlay', style: { position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(0,0,0,.22)' } }),
    h('div', { ...rest, ref, role: 'dialog', 'aria-modal': 'true', 'data-slot': 'dialog-content', className: 'fsp-sdk-dialog ' + (className || ''), style: { position: 'fixed', left: '50%', top: '50%', transform: 'translate(-50%,-50%)', zIndex: 51, ...(fitContent ? { maxWidth: '92vw' } : { width: '100%', maxWidth: 512 }), maxHeight: '85vh', boxSizing: 'border-box', display: 'grid', gap: 12, padding: 16, borderRadius: 12, border: '1px solid #3b3e40', background: '#1f2225', color: '#e9e7e4', font: '13px/1.4 ui-sans-serif,system-ui,sans-serif', boxShadow: '0 10px 40px rgba(0,0,0,.5)' } },
      children, showCloseButton ? h('button', { type: 'button', 'aria-label': 'Close', 'data-slot': 'dialog-close-button', onClick: () => ctx.onOpenChange(false), style: { position: 'absolute', right: 10, top: 10 } }, '×') : null)), document.body)
}
export const DialogHeader = ({ children, className }) => h('div', { className, 'data-slot': 'dialog-header', style: { display: 'flex', flexDirection: 'column', gap: 4 } }, children)
export const DialogFooter = ({ children, className }) => h('div', { className, 'data-slot': 'dialog-footer', style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } }, children)
export const DialogTitle = ({ children, className }) => h('h2', { className, 'data-slot': 'dialog-title', style: { margin: 0, fontSize: 15, fontWeight: 600 } }, children)
export const DialogDescription = ({ children, className }) => h('p', { className, 'data-slot': 'dialog-description' }, children)
// Settings primitives (lane w41-settings): ListRow like app/settings/primitives.tsx (label + description, control beside).
export const ListRow = ({ title, description, action, below, className }) => h('div', { className, 'data-slot': 'list-row', style: { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(15rem,22rem)', gap: 12, padding: '12px 0', alignItems: 'center' } }, h('div', { style: { minWidth: 0 } }, h('div', { 'data-slot': 'list-row-title', style: { fontWeight: 500, color: 'var(--ui-text-primary)' } }, title), description ? h('div', { 'data-slot': 'list-row-description', style: { marginTop: 4, color: 'var(--ui-text-tertiary)' } }, description) : null, below || null), action ? h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', justifySelf: 'end', width: '100%' } }, action) : null)
// ConfirmDialog like components/ui/confirm-dialog.tsx: title, description, Cancel and Confirm (Enter confirms); onConfirm may throw.
export const ConfirmDialog = ({ open, onClose, onConfirm, title, description, confirmLabel, cancelLabel, dismissOnConfirm }) => open ? h(Dialog, { open, onOpenChange: o => { if (!o) onClose() } }, h(DialogContent, { 'data-testid': 'confirm-dialog' }, h(DialogHeader, null, h(DialogTitle, null, title), description ? h(DialogDescription, null, description) : null), h(DialogFooter, null, h('button', { type: 'button', 'data-variant': 'ghost', 'data-confirm': 'cancel', onClick: onClose }, cancelLabel || 'Cancel'), h('button', { type: 'button', 'data-variant': 'default', 'data-confirm': 'confirm', onClick: async () => { await onConfirm(); onClose() } }, confirmLabel || 'Confirm')))) : null
export const haptic = () => {}
// Weg A1: host.onEvent like the app's (contrib/events.ts): listeners by type, a
// disposer back, the gateway event { type, payload }. window.__emit(name, payload)
// plays the backend's broadcast_plugin_event('film-suite', name, payload).
const __hostListeners = new Map()
export const host = { navigate: p => { window.__navigated.push(p) }, notify: m => window.__notes.push(m), notifyError: (e, title) => window.__notes.push({ kind: 'error', title, message: String(e && e.message) }),
  onEvent: (type, listener) => { const set = __hostListeners.get(type) || new Set(); set.add(listener); __hostListeners.set(type, set); return () => { set.delete(listener) } } }
window.__emit = (name, payload) => { const type = 'plugin.film-suite.' + name; (window.__emitted = window.__emitted || []).push({ name, at: Date.now() })
  for (const listener of [...(__hostListeners.get(type) || [])]) listener({ type, payload: { v: 1, at: Date.now(), ...(payload || {}) } }) }
window.__hostListenerCount = type => (__hostListeners.get('plugin.film-suite.' + type) || new Set()).size
export const icons = new Proxy({}, { get: () => () => null })
export const PALETTE_AREA = 'palette', ROUTES_AREA = 'routes', SIDEBAR_NAV_AREA = 'sidebar.nav', KEYBINDS_AREA = 'keybinds'
// Lane w46-eg G-b: like contrib/settings-pages.ts pluginSettingsHref (window.__noSettingsHref plays a host without it).
export const pluginSettingsHref = (plugin, page) => (typeof window !== 'undefined' && window.__noSettingsHref) ? '' : '/settings?' + new URLSearchParams({ tab: 'plugins', ...(plugin ? { plugin } : {}), ...(page ? { ppage: page } : {}) })
`
fs.writeFileSync(path.join(work, 'sdk.js'), SDK)
// Copy module bytes unchanged; only the exported runtime seam is used.
fs.copyFileSync(FILE, path.join(work, 'plugin.js'))
fs.writeFileSync(path.join(work, 'entry.js'), `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import plugin, { __filmSuiteTestHooks as hooks } from './plugin.js'
const { $shootContext: __shootContext, $shootOwner: __shootOwner, ShootPane: __ShootPane, requestShootContextChange: __requestShootContextChange } = hooks
// Emulate the desktop protocol at the DOM boundary, not in candidate text.
// Both the attribute path (React props) and the IDL src property (imperative
// audio/video/img elements) are routed, so every media load reaches the
// routed test origin exactly as hermes-media:// would in the desktop host.
const mediaUrl = value => typeof value === 'string' ? value.replace('hermes-media://', 'http://fsh.local/') : value
const nativeSetAttribute = Element.prototype.setAttribute
Element.prototype.setAttribute = function(name, value) {
  return nativeSetAttribute.call(this, name, name === 'src' || name === 'poster' ? mediaUrl(value) : value)
}
for (const Ctor of [HTMLMediaElement, HTMLImageElement, HTMLSourceElement, HTMLVideoElement]) {
  for (const prop of ['src', 'poster']) {
    const desc = Object.getOwnPropertyDescriptor(Ctor.prototype, prop)
    if (!desc || !desc.set) continue
    Object.defineProperty(Ctor.prototype, prop, { ...desc, set(value) { desc.set.call(this, mediaUrl(value)) } })
  }
}
window.__navigated = []; window.__notes = []; window.__revealed = []; window.__sdkRevealed = []
window.hermesDesktop = { revealPath: p => { window.__revealed.push(p) } }
${SDK_DOORS}
const mem = window.__storage = window.__seedStorage || {}
const storage = { get: (k, f) => (k in mem ? mem[k] : f), set: (k, v) => { mem[k] = v }, remove: k => { delete mem[k] } }
const registered = window.__registered = []
// fs-inout (E18): opening a song is /music/open (no analysis). By default the fake answers it with the stored
// analysis the section's /music/analyze fake describes (the "analysed earlier, reused" path, so the older sections keep
// their songs); window.__fake.unanalysed = true answers "not analysed yet" and the analyse job routes run on a timer.
const fsInoutRest = async (url, opts = {}) => {
  if (url === '/projects/image-producer/session') {
    ;(window.__sessionCalls = window.__sessionCalls || []).push(opts)
    throw new Error('session fixture refusal')
  }
  const F = window.__fake || {}
  const body = opts.body || {}
  // lane p13b-aud: a section may post-process /music/open and /music/analyse/status (per-engine stored results).
  if (F.engineHook && !opts.rawEngine && (url === '/music/open' || url === '/music/analyse/status')) return F.engineHook(url, opts, await fsInoutRest(url, { ...opts, rawEngine: true }))
  if (url === '/music/open') {
    const a = await window.fakeRest('/music/analyze', opts)
    if (!a || a.error) return a
    const p = await window.fakeRest('/music/peaks', opts)
    F.openCalls = (F.openCalls || 0) + 1
    const sha = a.source_sha256, dur = a.decoded_audio ? a.decoded_audio.duration_seconds : a.duration
    const engines = [{ id: 'beat_this', label: 'Beat This!', installed: true, default: true }, { id: 'librosa', label: 'librosa', installed: true, default: false }]
    if (F.unanalysed && !(F.analysedSha || {})[sha]) { F.musicAnalyzeCalls = Math.max(0, (F.musicAnalyzeCalls || 1) - 1); return { ok: true, track_sha256: sha, duration: dur, proxy_path: a.proxy_path, peaks: p.peaks, buckets_per_sec: p.buckets_per_sec, analysed: false, analysis: null, engines, default_engine: 'beat_this' } }
    return { ok: true, track_sha256: sha, duration: dur, proxy_path: a.proxy_path, peaks: p.peaks, buckets_per_sec: p.buckets_per_sec, analysed: true, analysis: a, engines, default_engine: 'beat_this' }
  }
  if (url === '/music/analyse/start') {
    (F.analyseStarts = F.analyseStarts || []).push({ ...body })
    const id = 'man_' + String(F.analyseStarts.length).padStart(32, '0')
    const job = { job_id: id, path: body.path, engine: body.engine || 'beat_this', t0: Date.now(), stopped: false, opts }
    ;(F.jobs = F.jobs || {})[id] = job
    return { ok: true, job_id: id, track_sha256: 'x'.repeat(64), engine: job.engine, status: 'running', progress: 0, stage: 'starting' }
  }
  if (url === '/music/analyse/status' || url === '/music/analyse/stop') {
    const job = (F.jobs || {})[body.job_id]
    if (!job) return { ok: false, reason_code: 'music_analysis_job_unknown' }
    if (url.endsWith('stop')) { job.stopped = true; F.analyseStops = (F.analyseStops || 0) + 1 }
    const ms = F.analyseMs || 2500, frac = Math.min(1, (Date.now() - job.t0) / ms)
    const base = { ok: true, job_id: job.job_id, track_sha256: 'x'.repeat(64), engine: job.engine }
    if (job.stopped) return { ...base, status: 'stopped', progress: frac, stage: 'stopped' }
    if (frac < 1 || F.analyseHold) return { ...base, status: 'running', progress: Math.min(0.99, frac), stage: frac < 0.5 ? 'beats' : 'sections' }
    const a = await window.fakeRest('/music/analyze', { ...job.opts, body: { path: job.path } })
    ;(F.analysedSha = F.analysedSha || {})[a.source_sha256] = true
    return { ...base, status: 'done', progress: 1, stage: 'done', analysis: a }
  }
  return window.fakeRest(url, opts)
}
// The host registry: registerMany hands back a disposer that really removes the batch
// (contrib/registry.ts), so rows a module adds while it is on screen leave with it.
const unregister = list => () => { for (const c of list) { const i = registered.indexOf(c); if (i >= 0) registered.splice(i, 1) } }
// Stand-in for the app actions a plugin may run (ctx.runAction, PLUGIN_APP_ACTIONS).
window.__actions = []
// Stand-ins for the window's key owners, in the order the real app runs them:
// 1. Electron main (before-input-event) takes Ctrl/⌘+0, + / =, − for the window zoom and
//    Ctrl+Shift+I for DevTools; the page never sees those keys (window-accelerator.ts, main.ts).
// 2. Hermes' dispatcher (window, capture phase) runs its built-ins and contributed keybinds
//    first and marks the key handled (use-keybinds.ts): Ctrl/⌘+K palette, Ctrl/⌘+1..9 tab or
//    profile slot, Ctrl/⌘+D default profile.
window.__appKeys = []
// window.__electronKeys = false lets the window-zoom / DevTools chords reach the page (as if main did not
// claim them), so a check can see whether the PLUGIN itself acts on or preventDefaults them.
window.__electronKeys = true
const HOST_KEYS = { 'mod+k': 'nav.commandPalette', 'mod+1': 'view.tabSlot.1', 'mod+d': 'profile.default' }
const comboOf = e => { const base = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : /^Digit\d$/.test(e.code) ? e.code.slice(5) : String(e.key).toLowerCase(); return [(e.ctrlKey || e.metaKey) && 'mod', e.altKey && 'alt', e.shiftKey && 'shift', base].filter(Boolean).join('+') }
const editable = t => Boolean(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '')))
window.addEventListener('keydown', e => {
  const mod = e.ctrlKey || e.metaKey
  const zoom = mod && !e.altKey && ((e.key === '0' && !e.shiftKey) || e.key === '=' || e.key === '+' || (e.key === '-' && !e.shiftKey))
  if (window.__electronKeys && (zoom || (e.ctrlKey && e.shiftKey && String(e.key).toLowerCase() === 'i'))) { e.preventDefault(); e.stopImmediatePropagation(); window.__appKeys.push(zoom ? 'window-zoom' : 'devtools'); return }
  const combo = comboOf(e)
  const own = registered.find(c => c.area === 'keybinds' && c.data && (c.data.defaults || []).includes(combo))
  const host = HOST_KEYS[combo]
  // A modified chord fires from text fields too (actionAllowedInInput); a bare one does not.
  if (!own && !host) return
  if (editable(e.target) && !mod && !e.altKey) return
  e.preventDefault()
  if (own) { window.__appKeys.push(own.data.id); own.data.run() } else window.__appKeys.push(host)
}, true)
// Lane w41-settings: the settings door (ctx.registerSettingsPage, contrib/settings-pages.ts) as the host registers it.
window.__settingsPages = []
plugin.register({ rest: (...a) => fsInoutRest(...a), storage, os: window.__sdkDoors.os, files: window.__sdkDoors.files, registerMany: list => { registered.push(...list); return unregister(list) }, register: c => { registered.push(c); return unregister([c]) }, runAction: id => { window.__actions.push(id); return { ok: true } }, on: () => () => {}, registerSettingsPage: p => { window.__settingsPages.push(p); return () => { const i = window.__settingsPages.indexOf(p); if (i >= 0) window.__settingsPages.splice(i, 1) } } })
// The palette rows a user would see under Ctrl/⌘+K right now, and running one.
window.__paletteRows = () => registered.filter(c => c.area === 'palette' && c.data && c.data.label && c.data.run).map(c => ({ id: c.data.id, label: c.data.label, action: c.data.action || '', detail: c.data.detail ? c.data.detail() : '', icon: Boolean(c.data.icon) }))
window.__runPalette = label => { const c = registered.find(r => r.area === 'palette' && r.data && r.data.label === label); if (!c) return false; c.data.run(); return true }
window.__shootContext = __shootContext; window.__shootOwner = __shootOwner
window.__previzNormalClip = hooks.previzNormalClip // lane w20-plan2: the hidden normal-clip seam (W20Plan2B)
window.__changeShootContext = action => __requestShootContextChange(action)
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const route = registered.find(c => c.area === 'routes')
function App() {
  const [withPane, setWithPane] = React.useState(false)
  const [split, setSplit] = React.useState(() => window.__split || null)
  window.__setSplit = setSplit
  window.__setWithPane = setWithPane
  // window.__frame = { w, h }: mount the page like Hermes' "Open in split"
  // tile: a pane of exactly that size at the right of a stand-in chat, whose
  // body is the host's own wrapper (absolute, inset 0, overflow auto).
  const fr = window.__frame
  return React.createElement(QueryClientProvider, { client },
    React.createElement('div', { style: { display: 'flex', height: '100%', justifyContent: fr ? 'flex-end' : undefined, alignItems: fr ? 'flex-start' : undefined } },
      fr ? React.createElement('div', { id: 'chat', style: { flex: '1 1 auto', minWidth: 0, height: '100%', background: '#101113' } }) : null,
      fr
        ? React.createElement('div', { id: 'page', style: { flex: '0 0 ' + fr.w + 'px', width: fr.w + 'px', height: fr.h + 'px', minWidth: 0, position: 'relative', overflow: 'hidden' } },
            React.createElement('div', { id: 'pane-body', style: { position: 'absolute', inset: 0, overflow: 'auto' } }, route.render()))
        : React.createElement('div', { id: 'page', style: { flex: '1 1 auto', minWidth: 0, height: '100%' } }, route.render()),
      // P3S-8: window.__split mounts a second suite instance beside the main page (Hermes' main page + Open in split).
      split ? React.createElement('div', { id: 'split', style: { flex: '0 0 ' + (split.w || 560) + 'px', height: '100%', position: 'relative', overflow: 'hidden' } }, route.render()) : null,
      withPane ? React.createElement('div', { id: 'side', style: { flex: '0 0 430px', height: '100%', borderLeft: '1px solid #333' } }, React.createElement(__ShootPane, {})) : null))
}
createRoot(document.getElementById('root')).render(React.createElement(App))
// Lane w41-settings: mount the registered settings page as Hermes' Settings > Plugins pane does (its own root, beside the page).
window.__mountSettings = () => { const p = window.__settingsPages[0]; if (!p) return false; let el = document.getElementById('settings-host'); if (el) return true
  el = document.createElement('div'); el.id = 'settings-host'; el.style.cssText = 'position:fixed;inset:0;z-index:40;overflow:auto;padding:24px 32px;background:var(--ui-bg-tertiary);color:var(--ui-text-secondary);font:13px/1.45 ui-sans-serif,system-ui,sans-serif'
  document.body.appendChild(el); createRoot(el).render(React.createElement(QueryClientProvider, { client }, React.createElement('div', { style: { maxWidth: 760 } }, React.createElement('h2', { style: { margin: '0 0 8px', fontSize: 15, color: 'var(--ui-text-primary)' } }, p.title), p.render()))); return true }
`)

const THEME = `
  :root{--ui-base:#e9e7e4;--ui-text-primary:#e9e7e4f0;--ui-text-secondary:#e9e7e4bd;--ui-text-tertiary:#e9e7e48a;--ui-text-quaternary:#e9e7e45c;
    --ui-stroke-primary:#4a4e52;--ui-stroke-secondary:#3b3e40;--ui-stroke-tertiary:#2e3235;--ui-accent:#d9ae6b;--ui-bg-secondary:#26292c;--ui-bg-tertiary:#1f2225;
    --ui-bg-quinary:#ffffff05;--ui-bg-chrome:#15171a;--ui-cyan:#6f9ba6;--ui-purple:#9e94d5;--ui-orange:#db704b;--ui-green:#55a583;--ui-yellow:#c08532;--ui-red:#e75e78;--ui-bg-sidebar:#010409;--ui-control-hover-background:#86acfa19;--ui-control-active-background:#83aafa20;--dt-primary-solid:#3b6acb;--dt-ring:#4a84fe;--dt-primary-solid-foreground:#fcfcfc;--dt-input-inset:inset 0 1px 1px color-mix(in srgb,#000 38%,transparent);--shadow-md:0 0 0 1px color-mix(in srgb,#e9e7e4 8%,transparent),0 4px 16px color-mix(in srgb,#000 8%,transparent)}
  html,body{margin:0;height:100%;background:#15171a}
  #root{height:100vh;overflow:hidden;background:#17191b;font:12px/1.4 ui-sans-serif,system-ui,sans-serif;color:#e9e7e4bd}
  /* Stand-in for app button chrome. It must not override the page module's
     own fim-* buttons (Generate, Keep, toolbar): the real app has no ID-level
     button rule, so doing so would test a look the user never sees. The
     same holds for the Media screen and its header tab (fsp-m-*). */
  /* Shoot P1a: the keyframe/continue editor (.fsh-work) keeps the host's Tailwind button and input
     chrome inside the Shoot fw frame, so the stand-in still applies there. */
  #root button:not(.fsp-film-btn):not(.iwb-tile):not(.iwb-arrow):not(.iwb-key):not(.fsp-project):not(.fsp-indicator):not(.fsp-icon-btn):not([class*="fim-"]):not(.fsp-media-tab):not(.fsp-media *):not(.fsp-lb *):not([class*="fsh-"]):not([class*="mpro-"]):not(.fim-seg *):not([class*="fw-"]):not(.fw *:not(.fsh-work *)):not(.fsp-jobs *):not(.fsp-strip-head *):not(.fsp-modules *):not(.fss *){cursor:pointer;border:1px solid #2e3235;background:#1f2225;color:#e9e7e4bd;padding:3px 9px;border-radius:3px;font:inherit;font-size:11px;white-space:nowrap}
  /* Host Button chrome inside the SDK dialog stand-in (portalled to body, outside #root); size comes from the product CSS. */
  .fsp-sdk-dialog button:not(.fspc-recent){cursor:pointer;border:1px solid #3b3e40;background:#26292c;color:#e9e7e4;padding:5px 12px;border-radius:6px;font-family:inherit;white-space:nowrap}
  .fsp-sdk-dialog button[data-variant=ghost]{background:transparent;border-color:transparent;color:#e9e7e4bd}
  /* Host Input / Button chrome on the settings host (lane w41-settings; outside #root like the host's Settings pane). */
  #settings-host input{flex:1 1 auto;min-width:0;height:32px;box-sizing:border-box;background:#1f2225;color:#e9e7e4;border:1px solid #3b3e40;border-radius:6px;padding:0 8px;font:inherit}
  #settings-host button{cursor:pointer;height:32px;border:1px solid #3b3e40;background:#26292c;color:#e9e7e4;padding:0 12px;border-radius:6px;font:inherit;white-space:nowrap}
  #settings-host button[data-variant=default]{background:#e9e7e4;color:#15171a;border-color:#e9e7e4}
  #settings-host button:disabled{opacity:.5;cursor:default}
  .fsp-sdk-dialog button[data-variant=default]{background:#e9e7e4;color:#15171a}
  /* Host Button chrome on the project start screen, without a font size (the product CSS sets it). The product's own
     primary (.fss-primary, w39-p2-wins) carries its accent fill itself, as on the host. */
  #root .fss button:not(.fss-row):not(.fss-tile):not(.fss-all):not(.fss-primary):not(.fss-gear){cursor:pointer;border:1px solid #3b3e40;background:#26292c;color:#e9e7e4;padding:5px 12px;border-radius:6px;font-family:inherit;white-space:nowrap}
  #root .fss button[data-variant=ghost]{background:transparent;border-color:transparent;color:var(--ui-text-secondary,#e9e7e4bd)}
  #root .fss button[data-variant=default]:not(.fss-primary){background:#e9e7e4;color:#15171a;border-color:#e9e7e4}
  #root .fss input:not([type=checkbox]){background:#1f2225;color:#e9e7e4;border:1px solid #3b3e40;border-radius:6px;height:32px;padding:0 8px;font-family:inherit}
  #root .seg{display:inline-grid;grid-auto-flow:column;gap:2px;background:#1f2225;border-radius:5px;padding:2px}
  /* Host Button chrome for the strip and Jobs buttons, without a font size:
     the page's own CSS sets that (the host's text-xs class loses to it). */
  #root .fsp-strip-head button,#root .fsp-jobs button:not(.fsp-icon-btn):not(.fsp-jobs-expand){cursor:pointer;border:1px solid #2e3235;background:#1f2225;color:#e9e7e4bd;padding:3px 9px;border-radius:3px;font-family:inherit;white-space:nowrap}
  #root .seg button{border:0 !important;background:transparent !important;padding:2px 10px !important}
  #root .seg button[aria-pressed=true]{background:#15171a !important;color:#e9e7e4 !important}
  /* Shoot P1b: textareas inside the fw frame keep their own 13 px look (the input rule already skips .fw). */
  #root textarea:not(.fim-pwrap textarea):not(.fsh-cat *):not(.fw *:not(.fsh-work *)),#root input:not([class*="mpro-"]):not(.fss *):not(.fw *:not(.fsh-work *)):not(.fsh-cat *):not(.fsh-slots *){background:#1f2225;color:#e9e7e4;border:1px solid #2e3235;border-radius:3px;font:inherit;font-size:11px}
  /* The few Tailwind utilities the old Music timeline relies on (the real app ships Tailwind). */
  #root .flex{display:flex}#root .flex-col{flex-direction:column}#root .items-center{align-items:center}#root .gap-1{gap:4px}#root .gap-2{gap:8px}#root .gap-x-3{column-gap:12px}#root .gap-y-1{row-gap:4px}
  #root .grid{display:grid}#root .grid-cols-2{grid-template-columns:repeat(2,minmax(0,1fr))}#root .min-w-0{min-width:0}#root .flex-1{flex:1 1 0%}#root .truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #root .relative{position:relative}#root .absolute{position:absolute}#root .inset-0{inset:0}#root .block{display:block}#root .h-full{height:100%}#root .top-0{top:0}#root .left-0{left:0}#root .z-10{z-index:10}#root .z-20{z-index:20}#root .pointer-events-none{pointer-events:none}#root .cursor-crosshair{cursor:crosshair}#root .h-32{height:8rem}#root .w-full{width:100%}#root .hidden{display:none}#root .shrink-0{flex-shrink:0}#root .text-xs{font-size:12px}#root .pt-2{padding-top:8px}#root .border-t{border-top:1px solid #2e3235}
  #root [data-empty]{display:flex;align-items:center;justify-content:center;min-height:80px;border:1px dashed #2e3235;border-radius:4px;color:#e9e7e45c}
`

;(async () => {
  let failed = false
  let steps = 0
  let section = 'Setup'
  const occurrences = new Map(), sources = new Map()
  const callSite = frame => {
    const loc = /^\s*at (?:.*? \()?(.*):(\d+):\d+\)?$/.exec(frame || '')
    if (!loc || !path.isAbsolute(loc[1])) return 'unlocated'
    const file = path.relative(__dirname, loc[1])
    if (file.startsWith('..') || path.isAbsolute(file)) return 'unlocated'
    if (!sources.has(file)) {
      try { sources.set(file, fs.readFileSync(loc[1], 'utf8').split(/\r?\n/)) }
      catch { return 'unlocated' }
    }
    // Use the source text, not its line number or the runtime measurement, as the legacy step anchor.
    const anchor = (sources.get(file)[Number(loc[2]) - 1] || '').trim()
    return `${file.split(path.sep).join('/')}:${createHash('sha256').update(anchor).digest('hex').slice(0, 16)}`
  }
  const step = (ok, msg, evidence) => {
    steps += 1
    console.log(`${ok ? 'ok' : 'FAIL'}: ${msg}`)
    if (!ok) failed = true
    if (!report) return
    const key = `${section}/${evidence?.id ?? callSite(new Error().stack?.split('\n')[2])}`
    const occurrence = (occurrences.get(key) || 0) + 1
    occurrences.set(key, occurrence)
    report({ event: 'step', section, id: occurrence === 1 ? key : `${key}#${occurrence}`,
      state: ok ? 'pass' : 'fail', reason: ok ? null : evidence?.reason ?? 'assertion failed',
      observed: evidence && 'observed' in evidence ? evidence.observed : String(msg) })
  }
  const scoped = async (name, fn) => {
    const previous = section
    section = name
    try { await fn() } finally { section = previous }
  }
  // Harness context for the split section files (checks/page-live/*.cjs): live getters,
  // setters for the shared lets, so a section sees exactly what its old closure saw.
  const PL = {
    get FILE() { return FILE },
    get LAYOUT_SIZES() { return LAYOUT_SIZES },
    get NM() { return NM },
    get R3_OBJECT() { return R3_OBJECT },
    get SHOTS() { return SHOTS },
    get builderRoot() { return builderRoot },
    get catalogHasAxes() { return Array.isArray(catalog.axes) && catalog.axes.length > 0 },
    get imageCatalog() { return catalog },  // the served builder catalog; a section may add synthetic tiles and restore them
    get decideNoProject() { return decideNoProject },
    get errors() { return errors },
    get frame() { return frame }, set frame(v) { frame = v },
    get fs() { return fs },
    get install() { return install },
    get layoutMeasure() { return layoutMeasure },
    get liveMode() { return liveMode }, set liveMode(v) { liveMode = v },
    get pushEvents() { return pushEvents }, set pushEvents(v) { pushEvents = v },
    get modelCatalogs() { return modelCatalogs },
    get modelMode() { return modelMode }, set modelMode(v) { modelMode = v },
    get healthBadAtInstall() { return healthBadAtInstall }, set healthBadAtInstall(v) { healthBadAtInstall = v }, // w39-p2-tester2: [provider, reason] the next install() starts with
    get noHScroll() { return noHScroll },
    get page() { return page },
    get path() { return path },
    get savedStorage() { return savedStorage }, set savedStorage(v) { savedStorage = v },
    get savedEdits() { return savedEdits }, set savedEdits(v) { savedEdits = v },
    get sectionR3B() { return sectionR3B },
    get sectionR3P() { return sectionR3P },
    get sectionDev() { return sectionDev },
    get sectionTat() { return sectionTat },
    get sectionHist() { return sectionHist },
    get sectionMask() { return sectionMask },
    get sectionMaskB() { return sectionMaskB },
    get sectionGen() { return sectionGen },
    get sectionGenB() { return sectionGenB },
    get sectionCrop() { return sectionCrop },
    get sectionRelight() { return sectionRelight },
    get sectionCropB() { return sectionCropB },
    get sectionSel() { return sectionSel },
    get sectionAdj() { return sectionAdj },
    get sectionNr() { return sectionNr },
    get sectionComp() { return sectionComp },
    get shootLive() { return shootLive }, set shootLive(v) { shootLive = v },
    get paidCatalog() { return paidCatalog }, set paidCatalog(v) { paidCatalog = v }, // lane p5-vid
    get shot() { return shot },
    get step() { return step },
    get v2Mode() { return v2Mode }, set v2Mode(v) { v2Mode = v },
    get vocabRecord() { return vocabRecord },
    get work() { return work },
  }
  const built = await esbuild.build({
    entryPoints: [path.join(work, 'entry.js')], bundle: true, write: false, format: 'iife',
    nodePaths: [NM], logLevel: 'silent', define: { 'process.env.NODE_ENV': '"development"' },
    alias: { '@hermes/plugin-sdk': path.join(work, 'sdk.js') }, jsx: 'automatic'
  })
  const bundle = built.outputFiles[0].text
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXE, headless: true })
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, ...ZONE.CONTEXT })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  // React dev-mode warnings (pre-existing key/controlled-input notes in the
  // Shoot pane) are reported, not failed; real errors fail the run.
  const reactWarnings = new Set()
  page.on('console', m => { if (m.type() !== 'error') return
    const t = m.text()
    if (/react\.dev\/link|unique "key" prop|"key" prop is being spread|without an `onChange` handler/.test(t)) reactWarnings.add(t.split('\n')[0].slice(0, 90))
    else errors.push(t) })
  const builderRoot = path.resolve(__dirname, '..')
  const catalog = JSON.parse(fs.readFileSync(path.join(builderRoot, 'backend/film-suite/dashboard/image_builder/krea2-builder-catalog.v1.json'), 'utf8'))
  catalog.sampling = { samplers: ['euler'], schedulers: ['simple'], batch_max: 1 }
  // Shoot reads the REAL generation catalog (backend registry), not a copy.
  // One Python start per gate run, shared with checks/lib/mount.cjs (lane w8-gate).
  const generationCatalog = require('./lib/mount.cjs').generationCatalog()
  // Lane p5-vid (VID-020): the product catalog is local only. Sections that test the KEPT FLUX / GMI renderer logic set
  // PL.paidCatalog = true before PL.install and get the test-only paid fixture (checks/lib/paid-fixture.cjs, the same
  // backend registry with the paid targets registered explicitly). The fake /submit refuses a provider the served
  // catalog does not list, exactly like the backend (paid_target_not_offered).
  const paidGenerationCatalog = require('./lib/paid-fixture.cjs').paidGenerationCatalog()
  let paidCatalog = false
  // POST /models/catalog: the REAL projection (model_catalog.public_catalog)
  // over a fake folder scan, so the stub has the exact response shape of
  // tests/backend/test_models_catalog_route.py. Turbo files present, Raw's
  // model file missing; 'ready' = every node found, 'unchecked' = the image
  // engine is off (classes None). Nothing scans a real disk or contacts ComfyUI.
  // One Python start per gate run (checks/lib/py-once.cjs), not one per shard.
  const modelCatalogs = require('./lib/py-once.cjs').pyJson('model catalog fixture', ['-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('mc', sys.argv[1]); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
cat = m.load_catalog()
found = {k: {'names': [], 'truncated': False} for k in m.FOLDER_KINDS}
found['diffusion_models']['names'] = ['krea2_turbo_int8_convrot.safetensors', 'anima-base-v1.0.safetensors']
found['text_encoders']['names'] = ['qwen3vl_4b_fp8_scaled.safetensors', 'qwen_3_06b_base.safetensors']
found['vae']['names'] = ['qwen_image_vae.safetensors']
# Registered descriptor targets are healthy in this fixture, without a model-name allowlist;
# Raw's model file stays missing (the Raw preset checks name it).
for family in cat['families']:
    for variant in family['variants']:
        if variant.get('workflow') and family['id'] in m.IMAGE_WORKFLOW_ADAPTERS:
            for role in variant['files'].values():
                found[role['folder']]['names'].extend(n for n in role['names'] if n != 'krea2_raw_int8_convrot.safetensors')
classes = set(m.required_classes(cat))
out = {'ready': m.public_catalog(cat, found, classes, '2026-10-05T10:00:00Z'), 'unchecked': m.public_catalog(cat, found, None, '2026-10-05T10:00:00Z')}
# w39-p2-tester2: an engine that answers but lacks Krea 2's text encoder ('some'), one that lists none of our files ('none').
some = {k: {'names': [n for n in v['names'] if n != 'qwen3vl_4b_fp8_scaled.safetensors'], 'truncated': False} for k, v in found.items()}
out['some'] = m.public_catalog(cat, some, classes, '2026-10-05T10:00:00Z')
out['none'] = m.public_catalog(cat, {k: {'names': [], 'truncated': False} for k in m.FOLDER_KINDS}, classes, '2026-10-05T10:00:00Z')
# img-models: the same projection with Ideogram 4 never rendered, MOSS failed and FLUX.2 Klein T2I's model file missing.
if hasattr(m, 'load_evidence'):
    ev = m.load_evidence(); ev['variants'].pop('ideogram4/create', None)
    ev['variants']['moss_image/sft'] = {'state': 'failed', 'date': '2026-10-21', 'error': 'out of memory'}
    gone = dict(found); gone['diffusion_models'] = {'names': [n for n in found['diffusion_models']['names'] if n != 'flux-2-klein-9b-kv-fp8.safetensors'], 'truncated': False}
    out['evidence'] = m.public_catalog(cat, gone, classes, '2026-10-05T10:00:00Z', ev)
else:
    out['evidence'] = None
print(json.dumps(out))
`, path.join(builderRoot, 'backend/film-suite/dashboard/generation/model_catalog.py')])
  const CLIP = fs.readFileSync(path.join(__dirname, 'fixtures', 'shoot-test-clip.webm'))
  for (const option of catalog.options) option.thumb_data_url = null

  // Fake backend: the page's own route (/jobs/list) and the reads Image,
  // Shoot and the filmstrip make. Nothing here submits anything.
  let savedStorage = {}
  // Once the Shoot canvas is in use, the Jobs list's Shoot rows are read from
  // the same fake ledger /submit and /poll write, so the Jobs panel and the
  // Shoot stage never contradict each other. The ledger survives a reload.
  let shootLive = false, savedShoot = null
  // Image edits kept with the scope (lane img-persist): the fake /image/edits/* backend survives install()
  // like the Shoot ledger (a restart is a fresh page over the same backend); a section may reset it.
  let savedEdits = null
  let savedGrants = []
  // Which /models/catalog answer the next install() serves (see the stub).
  let modelMode = 'ready'
  let healthBadAtInstall = null
  // R2: which render spec the fake catalog offers: null (v1 only, as before), 'v2', or 'reject' (v2 offered, submit answers 422).
  let v2Mode = null
  // R2 part B: what the fake live preview route answers: null (404, before the restart), 'kj', 'node_missing';
  // w46-eg E-b: 'native' (the engine's own frames, no node) and 'none' (steps advance, no picture: no_preview).
  let liveMode = null
  // Weg A1: false = a backend before the restart (POST /events/ping answers 404,
  // the renderer polls exactly as before); true = event mode (ping ok + hello).
  let pushEvents = false
  // The LAYOUT section mounts the page in a pane of this size (null = whole viewport).
  let frame = null
  // The project start screen is the page's first view (Image too). Every install
  // decides "Continue without a project" unless a step studies the start screen.
  const decideNoProject = async () => { const gate = page.locator('[data-testid="project-start"] [data-testid="project-loose"]').or(page.locator('[data-testid="project-start"] button', { hasText: 'Continue without a project' })); // B-S1: the Loose work tile (was the button)
  if (await gate.count()) { await gate.first().click(); await page.waitForTimeout(300) } }
  const install = async (scenario, opts = {}) => {
    savedShoot = (await page.evaluate(() => window.__fake && window.__fake.shootJobs ? { jobs: window.__fake.shootJobs, subs: window.__fake.shootSubmits } : null).catch(() => null)) || savedShoot
    savedEdits = (await page.evaluate(() => window.__fake && window.__fake.edits ? window.__fake.edits : null).catch(() => null)) || savedEdits
    // The folders the person granted Continuo (ctx.files) outlive a reload, as the host's grants.json does (w39-p4-sdk).
    savedGrants = (await page.evaluate(() => Array.isArray(window.__grants) ? window.__grants : null).catch(() => null)) || savedGrants
    if (page.url() !== 'about:blank') savedStorage = await page.evaluate(() => window.__storage || {}).catch(() => savedStorage)
    else savedStorage = (await page.evaluate(() => window.__storage).catch(() => null)) || savedStorage
    await page.goto('about:blank')
    await page.setContent('<html><body><div id="root"></div></body></html>')
    await page.addStyleTag({ content: THEME })
    await page.evaluate(([f, d]) => { window.__frame = f; window.__layoutDebug = d }, [frame, Boolean(process.env.LAYOUT_DEBUG)])
    await page.evaluate(TYPE_SCALE.INIT_SCRIPT)
    await page.evaluate(g => { window.__grants = g }, savedGrants)
    await page.evaluate(({ catalog, generationCatalog, modelCatalogs, modelMode, healthBadAtInstall, v2Mode, liveMode, pushEvents, scenario, seed, shootLive, savedShoot, savedEdits }) => {
      window.__seedStorage = seed
      const png = (hue, size = 128) => { const c = document.createElement('canvas'); c.width = c.height = size
        const g = c.getContext('2d'); g.fillStyle = `hsl(${hue},55%,50%)`; g.fillRect(0, 0, size, size); return c.toDataURL('image/png').split(',')[1] }
      const now = Date.now() / 1000
      const S = window.__fake = { calls: [], callAt: [], pushEvents, pings: 0, jobsCalls: 0, scenario, shootLive, modelMode, v2Mode, healthBad: healthBadAtInstall ? healthBadAtInstall[0] : null, healthReason: healthBadAtInstall ? healthBadAtInstall[1] : null, rejected: [], live: liveMode ? { mode: liveMode, total: 8, at: {}, served: {} } : null, holdAll: false }
      // The v2 part of the catalog, shaped like plugin_api._render_spec_v2_catalog (sizes from krea2_render_spec.aspect_preset_sizes).
      const V2F = { diffusion_model: 'krea2_turbo_int8_convrot.safetensors', text_encoder: 'qwen3vl_4b_fp8_scaled.safetensors', vae: 'qwen_image_vae.safetensors' }
      S.v2cat = { schema: 'studio.krea2-render-spec/2',
        files: { diffusion_model: [{ name: 'krea2_turbo_int8_convrot.safetensors', variant: 'turbo', installed: true }, { name: 'krea2_raw_int8_convrot.safetensors', variant: 'raw', installed: true }, { name: 'krea2_turbo_bf16.safetensors', variant: 'turbo', installed: false }],
          text_encoder: [{ name: 'qwen3vl_4b_fp8_scaled.safetensors', variant: 'turbo', installed: true }], vae: [{ name: 'qwen_image_vae.safetensors', variant: 'turbo', installed: true }] },
        profiles: { turbo: { values: { steps: 8, cfg: 1.0, sampler: 'euler', scheduler: 'simple' }, files: { ...V2F }, negative_allowed: false }, raw: { values: { steps: 52, cfg: 3.5, sampler: 'euler', scheduler: 'simple' }, files: { ...V2F, diffusion_model: 'krea2_raw_int8_convrot.safetensors' }, negative_allowed: true } },
        batch: { min: 1, max: 8 }, size: { min_px: 512, max_px: 2048, step: 16, max_pixels: 4194304 },
        aspect_presets: [['1:1', 1024, 1024], ['4:5', 912, 1152], ['3:4', 880, 1184], ['2:3', 832, 1248], ['9:16', 768, 1360], ['16:9', 1360, 768], ['3:2', 1248, 832], ['21:9', 1568, 672]].map(([id, width, height]) => ({ id, ratio: id.split(':').map(Number), width, height })),
        steps: { min: 1, max: 100 }, cfg: { min: 0.1, max: 20 }, lora_max: 32, lora_strength: { min: 0, max: 2 }, samplers: ['euler'], schedulers: ['simple'] }
      const STATIC = scenario === 'empty' ? [] : [
        { module: 'image', job_id: 'imgjob_' + 'a'.repeat(32), state: 'running', raw_state: 'running', label: 'Lighthouse on the cliff at night', created_at: null, started_at: null, finished_at: null, error: null },
        { module: 'shoot', job_id: 'studio:clip-queued', state: 'queued', raw_state: 'queued', label: 'The diver turns to camera (10 s)', created_at: now - 42, started_at: null, finished_at: null, error: null },
        { module: 'shoot', job_id: 'studio:clip-failed', state: 'failed', raw_state: 'failed', label: 'Apple slow turn v2', created_at: now - 900, started_at: now - 880, finished_at: now - 700, error: 'ComfyUI: out of VRAM at frame 61' },
        { module: 'shoot', job_id: 'studio:clip-running', state: 'running', raw_state: 'running', label: 'Night bus pan', created_at: now - 100, started_at: now - 75, finished_at: null, error: null },
        { module: 'image', job_id: 'imgjob_' + 'b'.repeat(32), state: 'done', raw_state: 'published', label: 'Vending machine, direct flash', created_at: null, started_at: null, finished_at: null, error: null },
        { module: 'image', job_id: 'imgjob_' + 'c'.repeat(32), state: 'done', raw_state: 'published', label: 'Apple study cfg 2', created_at: null, started_at: null, finished_at: null, error: null },
        { module: 'image', job_id: 'imgjob_' + 'd'.repeat(32), state: 'cancelled', raw_state: 'cancelled', label: 'Cancelled take', created_at: null, started_at: null, finished_at: null, error: null },
        { module: 'image', job_id: 'imgjob_' + 'f'.repeat(32), state: 'done', raw_state: 'ready', label: 'Harbour at dawn (not loaded)', created_at: null, started_at: null, finished_at: null, error: null }
      ]
      const shootRows = () => Object.entries(S.shootJobs).map(([id, j]) => ({ module: 'shoot', job_id: id, state: j.state === 'waiting' ? 'queued' : j.state, raw_state: j.state, position: j.state === 'waiting' ? Object.values(S.shootJobs).filter(o => o.state === 'waiting' && o.seq <= j.seq).length : undefined, label: j.prompt.length > 60 ? j.prompt.slice(0, 59) + '…' : j.prompt, created_at: j.createdAt, started_at: j.startedAt, finished_at: j.finishedAt, error: j.error }))
      // S.extraJobs: rows a step adds on top (a failed picture, a queued job, a
      // failed clip the Shoot workbench never held), nothing else changes.
      S.extraJobs = []
      const JOBS_BASE = () => scenario === 'empty' ? [] : S.shootLive ? [...STATIC.filter(j => j.module !== 'shoot' && !(S.noOthers && j.state === 'running')), ...shootRows()] : STATIC
      const JOBS_NOW = () => scenario === 'empty' ? [] : [...JOBS_BASE(), ...S.extraJobs]
      const KEPT = scenario === 'empty' ? [] : [{ work_id: 'imgwork_' + '1'.repeat(32), title: 'Kept apple', saved_revisions: [{ revision_id: 'imgrev_' + '1'.repeat(32), saved_at: '2026-09-24T10:00:00Z', image_producer_job_id: 'imgjob_' + 'e'.repeat(32) }] },
        { work_id: 'imgwork_' + '2'.repeat(32), title: 'Vending keep', saved_revisions: [{ revision_id: 'imgrev_' + '2'.repeat(32), saved_at: '2026-09-24T11:00:00Z', image_producer_job_id: 'imgjob_' + 'b'.repeat(32) }] }]
      const hue = { a: 10, b: 200, c: 120, d: 300, e: 30 }
      // Image producer: submit -> running -> published on the 2nd poll, a
      // coloured PNG per run, keep adds a kept revision. Nothing real runs.
      S.runs = {}; S.submits = []; S.keeps = []; S.hold = null
      S.shootSubmits = savedShoot ? savedShoot.subs : []; S.media = []; S.shootJobs = savedShoot ? savedShoot.jobs : {}; S.shootPolls = []; S.shootHold = false
      // POST /image/edits/read|write like routes/image/edits_1.py: per scope, per picture (sha256), its own revision;
      // 409 + current revision on conflict, 422 on a malformed body (extra=forbid). S.editsMode 'offline' answers 503.
      S.edits = savedEdits || {}; S.editsCalls = []
      // The kept develop values of every scope as { sha256: { dev } } (the shape of the release before's local store).
      // The kept entry (revision, develop, history) of one picture, whichever scope holds it.
      window.__keptEntry = sha => { for (const scope of Object.values(S.edits)) if (scope[sha]) return scope[sha]; return null }
      window.__keptDev = () => { const out = {}; for (const scope of Object.values(S.edits)) for (const [sha, e] of Object.entries(scope)) if (e && e.develop) out[sha] = { dev: e.develop }; return out }
      let n = 0
      const B = S.bridge = { windows: new Set(), window: null, state: null, revision: 0, posts: 0, states: [], pending: [], acks: {}, ackLog: [], views: {} }
      const semantic = state => JSON.stringify({ ...state, job: state.job ? { ...state.job, elapsed_seconds: 0 } : null })
      window.fakeRest = async (url, opts = {}) => {
        const body = opts.body || {}
        S.calls.push(url); S.callAt.push(Date.now())
        if (url === '/events/ping') { S.pings += 1
          if (!S.pushEvents) { const e = new Error('404: {"detail":"Not Found"}'); e.statusCode = 404; throw e }
          setTimeout(() => window.__emit('hello', { events: ['jobs.changed', 'media.changed', 'bridge.action', 'preview.frame', 'hello'] }), 30)
          return { ok: true, v: 1, events: ['jobs.changed', 'media.changed', 'bridge.action', 'preview.frame', 'hello'] } }
        // lane p13-med (MED-023): /projects/references/* like routes/projects/references_1.py (name key = casefolded,
        // spaces collapsed; same name = one reference; an item once per name; refusals with reason_code; media.changed).
        if (url === '/projects/references/read' || url === '/projects/references/use') {
          const R = S.references = S.references || { revision: 0, references: [], uses: [] }
          const pub = () => ({ schema: 'studio.references/1', revision: R.revision, references: JSON.parse(JSON.stringify(R.references)) })
          if (!body.project_ref || !/^prj_[0-9a-f]{32}$/.test(body.project_ref.project_id || '')) { const e = new Error('422: {"detail":"project_ref"}'); e.statusCode = 422; throw e }
          if (url === '/projects/references/read') return { ok: true, reason_code: null, message: null, ...pub() }
          const item = body.item || {}
          if (!/^(imgjob_[0-9a-f]{32}|file:[0-9a-f]{64}|folder:[0-9a-f]{32}|studio:(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))$/.test(item.id || '') || !['image', 'audio', 'video'].includes(item.kind)) { const e = new Error('422: {"detail":"item"}'); e.statusCode = 422; throw e }
          const raw = String(body.name || '')
          if (/[\x00-\x1f\x7f]/.test(raw)) return { ok: false, reason_code: 'name_invalid', message: 'A name is one line without control characters.' }
          const name = raw.split(/\s+/).filter(Boolean).join(' ')
          if (!name) return { ok: false, reason_code: 'name_empty', message: 'A reference needs a name.' }
          if (name.length > 60) return { ok: false, reason_code: 'name_too_long', message: 'A name has at most 60 characters.' }
          const key = name.toLowerCase()
          R.uses.push({ name, item: { ...item } })
          let ref = R.references.find(r => r.key === key); const created = !ref
          if (!ref) { ref = { name, key, items: [] }; R.references.push(ref) }
          const added = !ref.items.some(i => i.id === item.id)
          if (added) { ref.items.push({ id: item.id, kind: item.kind, label: String(item.label || '').slice(0, 200), by: 'artist', at: '2026-11-01T12:00:00Z' }); R.revision += 1; setTimeout(() => window.__emit('media.changed', { owner_scope: 'film_owner:' + body.project_ref.project_id }), 0) }
          const p2 = pub()
          return { ok: true, reason_code: null, message: null, created, added, reference: p2.references.find(r => r.key === key), ...p2 }
        }
        // "Add to film": the accepted /projects/film-image/* routes, stubbed from the
        // real contracts (plugin_api.py FilmImage*Request models: extra=forbid,
        // strict, exact patterns; responses shaped like preview_authority.py and the
        // tests/fixtures/image-contract examples). A request that the real
        // model would reject throws like the SDK does on a 422 and is recorded.
        if (url.startsWith('/projects/film-image/')) {
          const F = S.film = S.film || { revision: 0, bindings: [], previews: {}, ops: {}, calls: [], invalid: [], seq: 0 }
          F.calls.push({ url, body: JSON.parse(JSON.stringify(body)) })
          const RX = { prj: /^prj_[0-9a-f]{32}$/, ctx: /^imgctx_[0-9a-f]{32}$/, work: /^imgwork_[0-9a-f]{32}$/, rev: /^imgrev_[0-9a-f]{32}$/, bind: /^imgbind_[0-9a-f]{32}$/, fref: /^filmref_[0-9a-f]{32}$/, hex: /^[0-9a-f]{64}$/, token: /^[A-Za-z0-9_-]{43}$/, owner: /^film_owner:(scratch|prj_[0-9a-f]{32})$/, op: /^imgop_[0-9a-f]{32}$/, ts: /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/ }
          const str = (rx, lo, hi) => v => typeof v === 'string' && (!rx || rx.test(v)) && (lo == null || (v.length >= lo && v.length <= hi))
          const lit = x => v => v === x
          const int0 = v => Number.isInteger(v) && v >= 0
          const closed = spec => v => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).sort().join() === Object.keys(spec).sort().join() && Object.entries(spec).every(([k, f]) => f(v[k]))
          const assigned = closed({ scope_kind: lit('film_binding'), project_id: str(RX.prj), binding_id: str(RX.bind), film_reference_id: str(RX.fref) })
          const intent = closed({ branch_version: lit('new_reference/1'), target_scope: assigned, expected_revision: int0, label: str(null, 1, 160), source_context_id: str(RX.ctx), source_work_id: str(RX.work), source_revision_id: str(RX.rev), snapshot_sha256: str(RX.hex) })
          const V2 = { schema: lit('studio.image-operation/2'), branch_version: lit('new_reference/1') }
          const sameIdentity = b => JSON.stringify(b.target_scope) === JSON.stringify(b.operation_intent.target_scope) && b.expected_revision === b.operation_intent.expected_revision && b.context_id === b.operation_intent.source_context_id && b.owner_scope === 'film_owner:' + b.target_scope.project_id
          const MODELS = {
            '/projects/film-image/inspect': closed({ schema: lit('studio.image-operation/1'), kind: lit('film_image_inspect'), project_id: str(RX.prj), binding_id: v => v === null || str(RX.bind)(v), film_reference_id: str(RX.fref) }),
            '/projects/film-image/preview': closed({ ...V2, kind: lit('film_image_preview_new_reference'), expected_revision: int0, target_scope: closed({ scope_kind: lit('film_binding_new_reference'), project_id: str(RX.prj), binding_id: lit(null), film_reference_id: lit(null) }), label: str(null, 1, 160), source_context_id: str(RX.ctx), source_work_id: str(RX.work), source_revision_id: str(RX.rev) }),
            '/projects/film-image/preview/cancel': closed({ ...V2, kind: lit('film_image_preview_cancel'), owner_scope: str(RX.owner), expected_revision: int0, target_scope: assigned, operation_intent: intent, preview_token: str(RX.token) }),
            '/projects/film-image/prepare': b => closed({ ...V2, kind: lit('image_prepare_operation'), owner_scope: str(RX.owner), context_id: str(RX.ctx), target_kind: lit('film_image_adopt_new_reference'), expected_revision: int0, target_scope: assigned, operation_intent: intent, payload: closed({ preview_token: str(RX.token) }) })(b) && sameIdentity(b),
            '/projects/film-image/execute': b => closed({ ...V2, kind: lit('film_image_adopt_new_reference'), owner_scope: str(RX.owner), context_id: str(RX.ctx), operation_id: str(RX.op), issued_at: str(RX.ts), expected_revision: int0, target_scope: assigned, operation_intent: intent, payload: closed({ preview_token: str(RX.token) }) })(b) && sameIdentity(b),
            '/projects/film-image/status': closed({ ...V2, kind: lit('image_operation_status'), owner_scope: str(RX.owner), operation_id: str(RX.op), operation_kind: lit('film_image_adopt_new_reference') })
          }
          if (!MODELS[url] || !MODELS[url](body)) { F.invalid.push({ url, body }); const e = new Error('422: {"error":{"code":"invalid_project","message":"Project request is invalid"}}'); e.statusCode = 422; throw e }
          const hex = (n, w) => n.toString(16).padStart(w, '0')
          const iso = sec => new Date(sec * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z')
          const nowS = Math.floor(Date.now() / 1000)
          const owner = pid => 'film_owner:' + pid
          const err = (kind, reason, status, pid, scope, opId = null) => ({ schema: 'studio.image-operation/2', kind: 'image_operation_error', branch_version: 'new_reference/1', owner_scope: owner(pid), operation_kind: kind, status, reason_code: reason, operation_id: opId, target_scope: scope || { scope_kind: 'film_binding_new_reference', project_id: pid, binding_id: null, film_reference_id: null } })
          const injected = F.fail && F.fail.route === url ? F.fail : null
          if (injected) F.fail = null
          if (url === '/projects/film-image/inspect') {
            const b = F.bindings.find(x => x.binding.film_reference_id === body.film_reference_id && (body.binding_id === null || x.binding.binding_id === body.binding_id))
            if (!b) return { error: { code: 'binding-missing', message: 'The Image binding was not found' } }
            return { schema: 'studio.image-binding-inspect/1', project_id: body.project_id, bindings_revision: F.revision, binding: b.binding, active_adoption: b.binding.adoptions[0], snapshot: b.binding.adoptions[0].snapshot, availability: 'available', use_allowed: true }
          }
          if (url === '/projects/film-image/preview') {
            const pid = body.target_scope.project_id
            if (injected) return err('film_image_preview_new_reference', injected.reason, injected.status || 'failed', pid)
            const open = Object.values(F.previews).find(r => r.state === 'open')
            if (open) { if (JSON.stringify(open.request) === JSON.stringify(body)) return open.response; return err('film_image_preview_new_reference', 'image_operation_conflict', 'conflict', pid) }
            if (body.expected_revision !== F.revision) return err('film_image_preview_new_reference', 'image_conflict', 'conflict', pid)
            F.seq += 1
            const scope = { scope_kind: 'film_binding', project_id: pid, binding_id: 'imgbind_' + hex(F.seq, 32), film_reference_id: 'filmref_' + hex(0xf000 + F.seq, 32) }
            const snapshot = { revision: { revision_id: body.source_revision_id, work_id: body.source_work_id, parent_revision_id: null, saved_at: '2026-09-24T10:00:00Z', content: { intent: 'A kept picture', intent_sha256: 'a'.repeat(64), notes: '', references: [], alternatives: [] }, selected_artifact: 'imgmat_' + 'd'.repeat(32), material_ids: ['imgmat_' + 'd'.repeat(32)] }, materials: [{ material_id: 'imgmat_' + 'd'.repeat(32), sha256: '1'.repeat(64), media_type: 'image', label: 'picture.png', availability: 'available' }] }
            const sha = hex(F.seq, 64)
            const it = { branch_version: 'new_reference/1', target_scope: scope, expected_revision: body.expected_revision, label: body.label, source_context_id: body.source_context_id, source_work_id: body.source_work_id, source_revision_id: body.source_revision_id, snapshot_sha256: sha }
            const token = ('T' + hex(F.seq, 8) + 'x'.repeat(43)).slice(0, 43)
            const response = { schema: 'studio.image-operation/2', kind: 'film_image_preview_new_reference_ready', branch_version: 'new_reference/1', owner_scope: owner(pid), expected_revision: body.expected_revision, target_scope: scope, operation_intent: it, preview_token: token, expires_at: iso(nowS + 600), label: body.label, source_context_id: body.source_context_id, source_work_id: body.source_work_id, source_revision_id: body.source_revision_id, snapshot_sha256: sha, snapshot }
            F.previews[token] = { state: 'open', request: JSON.parse(JSON.stringify(body)), response, snapshot }
            return response
          }
          const rec = body.preview_token ? F.previews[body.preview_token] : body.payload ? F.previews[body.payload.preview_token] : null
          if (url === '/projects/film-image/preview/cancel') {
            const pid = body.target_scope.project_id
            if (!rec) return err('film_image_preview_cancel', 'image_preview_expired', 'expired', pid, body.target_scope)
            if (rec.state === 'consumed') return err('film_image_preview_cancel', 'image_preview_consumed', 'no_effect', pid, body.target_scope)
            rec.state = 'cancelled'
            return { schema: 'studio.image-operation/2', kind: 'film_image_preview_cancelled', branch_version: 'new_reference/1', owner_scope: body.owner_scope, expected_revision: body.expected_revision, target_scope: body.target_scope, operation_intent: body.operation_intent, preview_token: body.preview_token, status: 'cancelled', writes: false }
          }
          if (url === '/projects/film-image/prepare') {
            const pid = body.target_scope.project_id
            if (injected) return err('image_prepare_operation', injected.reason, injected.status || 'conflict', pid, body.target_scope)
            if (!rec) return err('image_prepare_operation', 'image_preview_expired', 'expired', pid, body.target_scope)
            if (rec.state === 'cancelled') return err('image_prepare_operation', 'image_preview_cancelled', 'no_effect', pid, body.target_scope)
            if (rec.state === 'consumed') return err('image_prepare_operation', 'image_preview_consumed', 'no_effect', pid, body.target_scope)
            if (JSON.stringify(body.operation_intent) !== JSON.stringify(rec.response.operation_intent) || body.expected_revision !== rec.response.expected_revision) return err('image_prepare_operation', 'image_operation_conflict', 'conflict', pid, body.target_scope)
            if (body.expected_revision !== F.revision) return err('image_prepare_operation', 'image_conflict', 'conflict', pid, body.target_scope)
            const opId = rec.opId || ('imgop_' + hex(nowS, 16) + hex(F.seq, 16))
            rec.opId = opId
            F.ops[opId] = F.ops[opId] || { state: 'prepared', token: body.payload.preview_token, issued_at: iso(nowS), receipt: null }
            return { schema: 'studio.image-operation/2', kind: 'image_operation_prepared', branch_version: 'new_reference/1', owner_scope: body.owner_scope, context_id: body.context_id, target_kind: 'film_image_adopt_new_reference', operation_id: opId, issued_at: F.ops[opId].issued_at, expires_at: iso(nowS + 86400), expected_revision: body.expected_revision, target_scope: body.target_scope, operation_intent: body.operation_intent, payload_sha256: '3'.repeat(64) }
          }
          if (url === '/projects/film-image/execute') {
            const pid = body.target_scope.project_id
            if (F.execDelay) await new Promise(r => setTimeout(r, F.execDelay))
            const op = F.ops[body.operation_id]
            if (op && op.receipt) return op.receipt
            if (injected) return err('film_image_adopt_new_reference', injected.reason, injected.status || 'conflict', pid, body.target_scope, body.operation_id)
            if (!op || !rec || rec.state !== 'open' || body.issued_at !== op.issued_at) return err('film_image_adopt_new_reference', 'image_operation_conflict', 'conflict', pid, body.target_scope, body.operation_id)
            if (body.expected_revision !== F.revision) return err('film_image_adopt_new_reference', 'image_conflict', 'conflict', pid, body.target_scope, body.operation_id)
            F.revision += 1; rec.state = 'consumed'
            const adoptionId = 'imgadopt_' + hex(F.seq, 32)
            F.bindings.push({ binding: { binding_id: body.target_scope.binding_id, label: body.operation_intent.label, film_reference_id: body.target_scope.film_reference_id, active_adoption_id: adoptionId, adoptions: [{ adoption_id: adoptionId, source_context_id: body.operation_intent.source_context_id, source_work_id: body.operation_intent.source_work_id, source_revision_id: body.operation_intent.source_revision_id, snapshot: rec.snapshot, adopted_at: iso(nowS), operation_id: body.operation_id }] } })
            op.receipt = { schema: 'studio.image-operation/2', kind: 'image_operation_receipt', branch_version: 'new_reference/1', owner_scope: body.owner_scope, operation_id: body.operation_id, operation_kind: 'film_image_adopt_new_reference', issued_at: op.issued_at, expires_at: iso(nowS + 86400), payload_sha256: '3'.repeat(64), expected_revision: body.expected_revision, target_scope: body.target_scope, operation_intent: body.operation_intent, status: 'committed', committed_revision: F.revision, result: { context_id: body.context_id, work_id: body.operation_intent.source_work_id, revision_id: body.operation_intent.source_revision_id, material_id: null, binding_id: body.target_scope.binding_id, adoption_id: adoptionId } }
            op.state = 'committed'
            return op.receipt
          }
          if (url === '/projects/film-image/status') {
            const op = F.ops[body.operation_id]
            const base = { schema: 'studio.image-operation/2', kind: 'image_operation_status_result', branch_version: 'new_reference/1', owner_scope: body.owner_scope, operation_id: body.operation_id, operation_kind: 'film_image_adopt_new_reference' }
            if (!op) return { ...base, status: 'unknown', reason_code: 'image_operation_unknown', receipt: null }
            if (!op.receipt) return { ...base, status: 'pending', reason_code: 'image_operation_pending', receipt: null }
            return { ...base, status: 'committed', reason_code: null, receipt: op.receipt }
          }
        }
        if (url === '/image/bridge/state') { B.posts += 1; B.windows.add(body.window_id); B.window = body.window_id
          if (!B.state || semantic(B.state) !== semantic(body.state)) { B.revision += 1; B.states.push(body.state) }
          B.state = body.state
          return { ok: true, schema: 'studio.image-ui-state/1', window_id: body.window_id, revision: B.revision, observed_at: Date.now() / 1000 } }
        if (url === '/image/bridge/actions') return { ok: true, actions: B.pending.filter(a => a.window_id === body.window_id && a.created_at >= body.since) }
        if (url === '/image/bridge/view') {
          const live = B.pending.find(a => a.action_id === body.action_id && a.action === 'view_edit')
          if (!live || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(body.data_url)) return { ok: false, reason_code: 'invalid_image_bridge_request' }
          B.views[body.action_id] = { data_url: body.data_url, width: body.width, height: body.height }; return { ok: true } }
        if (url === '/image/bridge/ack') { B.pending = B.pending.filter(a => a.action_id !== body.action_id); B.acks[body.action_id] = body.ack; B.ackLog.push(body.ack); return { ok: true } }
        // lane w24-models: S.w24 = { live: [diffusion files the engine lists], missing: [files ComfyUI cannot load] }.
        // Like the backend: model-files lists what the engine lists; a submit naming a missing file is the named 422.
        if (S.w24 && url === '/projects/image-producer/model-files') return { schema: 'studio.image-model-files/1', state: 'ready', roles: {
          diffusion_model: S.w24.live.map(name => ({ name, known: /^krea2_/.test(name), ...(/^krea2_/.test(name) ? { variant: /raw/.test(name) ? 'raw' : 'turbo' } : {}) })),
          text_encoder: [{ name: 'qwen3vl_4b_fp8_scaled.safetensors', known: true, variant: 'turbo' }], vae: [{ name: 'qwen_image_vae.safetensors', known: true, variant: 'turbo' }] } }
        if (S.w24 && url === '/projects/image-producer/submit' && body.render_spec && body.render_spec.files) {
          const gone = Object.entries(body.render_spec.files).filter(([, name]) => S.w24.missing.includes(name))
          if (gone.length) { S.w24.refused.push(body); const missing = gone.map(([role, name]) => ({ role, name, folder: role === 'diffusion_model' ? 'diffusion_models' : role === 'vae' ? 'vae' : 'text_encoders' }))
            // As the desktop IPC delivers it (bench, Install 129): the SDK error is wrapped by Electron's invoke text.
            const e = new Error("Error invoking remote method 'hermes:api': Error: 422: " + JSON.stringify({ error: { code: 'model_file_missing', message: `Model file missing: ${missing[0].name} (${missing[0].folder})`, missing } })); throw e }
        }
        if (url === '/projects/image-producer/submit') {
          const spec = body.render_spec
          if (spec && spec.schema === 'studio.krea2-render-spec/2' && S.v2Mode !== 'v2') { S.rejected.push(body); const e = new Error('422: {"detail":[{"type":"value_error","msg":"render_spec invalid"}]}'); e.statusCode = 422; throw e }
          S.submits.push(body)
          const count = spec && spec.schema === 'studio.krea2-render-spec/2' ? spec.batch_size : 1
          const members = []
          for (let i = 0; i < count; i++) { n += 1; const id = 'imgjob_' + (n.toString(16)).padStart(32, '0')
            const ms = count > 1 ? { ...spec, seed: spec.seed + i, batch_index: i } : spec
            const sd = (count > 1 ? ms.seed : body.seed); S.runs[id] = { prompt: body.prompt, seed: sd, render_spec: ms, polls: 0, hue: (n * 67) % 360 }; members.push({ image_producer_job_id: id, batch_index: i, seed: sd, state: 'queued' }) } // w24-rest: member i is made with render_spec.seed + i, like producer_1.py
          const first = members[0].image_producer_job_id
          return { image_producer_job_id: first, state: 'queued', render_spec: S.runs[first].render_spec, ...(count > 1 ? { run: { batch_size: count, jobs: members } } : {}) } }
        // R2d: GET /image/steps, a take's stored step history. S.stepsMode 'off' plays a backend before the restart.
        if (url.startsWith('/image/steps')) {
          const q = new URLSearchParams(url.split('?')[1] || ''); (S.stepsCalls = S.stepsCalls || []).push({ job: q.get('job'), scope: q.get('scope'), step: q.get('step'), method: opts.method })
          if (S.stepsMode === 'off') { const e = new Error('404: {"detail":"Not Found"}'); e.statusCode = 404; throw e }
          const job = q.get('job'), r = S.runs[job], T = 8
          const head = { schema: 'studio.image-step-history/1', image_producer_job_id: job, owner_scope: q.get('scope') }
          if (!r || !S.live || S.live.mode !== 'kj') return { ...head, source: 'none', total: null, w: null, h: null, sigmas: [], deltas: [], step_times: [], frames: [] }
          const TT = [null, 3900, 3050, 3000, 3020, 2980, 3070, 3200], sig = Array.from({ length: T + 1 }, (_, i) => Math.round((1 - i / T) * 1000) / 1000)
          const frames = Array.from({ length: T + 1 }, (_, k) => ({ step: k, mime: 'image/jpeg', sigma: sig[Math.max(0, k - 1)], delta: k ? Math.round(500 / k) / 1000 : null, step_ms: k >= 1 ? TT[k - 1] : null, bytes: 900 }))
          const out = { ...head, source: 'stored', total: T, w: 768, h: 432, sigmas: sig, deltas: Array.from({ length: T }, (_, i) => Math.round(500 / (i + 1)) / 1000), step_times: TT, frames }
          if (q.get('step') != null) { const k = Number(q.get('step')); if (!(k >= 0 && k <= T)) { const e = new Error('404: {"error":{"code":"step_unknown"}}'); e.statusCode = 404; throw e }
            const c = document.createElement('canvas'); c.width = 96; c.height = 54; const g = c.getContext('2d'); g.fillStyle = 'hsl(' + ((k * 40 + r.hue) % 360) + ',60%,45%)'; g.fillRect(0, 0, 96, 54)
            out.frame = { step: k, mime: 'image/jpeg', image_b64: c.toDataURL('image/jpeg', 0.9).split(',')[1] } }
          return out }
        if (url.startsWith('/image/preview/live')) {
          const q = new URLSearchParams(url.split('?')[1] || ''); (S.liveCalls = S.liveCalls || []).push({ job: q.get('job'), scope: q.get('scope'), since: q.get('since'), method: opts.method })
          if (!S.live || !S.runs[q.get('job')]) { const e = new Error('404: {"detail":"Not Found"}'); e.statusCode = 404; throw e }
          const L = S.live, job = q.get('job'), r = S.runs[job], st = (L.at[job] = L.at[job] || { step: -1, rev: 0 })
          const done = !(S.holdAll || S.hold === job) && r.polls >= 2
          const head = { schema: 'studio.image-preview-live/1', image_producer_job_id: job, owner_scope: q.get('scope'), state: done ? 'done' : L.mode === 'none' && st.step >= 1 ? 'no_preview' : 'running', preview: L.mode === 'kj' ? 'on' : L.mode === 'native' ? 'native' : L.mode === 'none' ? 'unknown' : 'node_missing' }
          if (!done && st.step < L.total) { st.step += 1; st.rev += 16; (L.served[job] = L.served[job] || []).push(st.step) }
          else if (done && !st.done) { st.done = true; st.rev += 16 }
          else if (q.get('since') === String(st.rev)) return { ...head, rev: st.rev, unchanged: true }
          const k = st.step, T = L.total, kj = L.mode === 'kj', pic = kj || L.mode === 'native', TT = [null, 3900, 3050, 3000, 3020, 2980, 3070, 3200], known = TT.slice(0, Math.max(0, k)).filter(v => v != null), avg = known.length ? Math.round(known.reduce((a, b) => a + b, 0) / known.length) : null
          const sig = Array.from({ length: T + 1 }, (_, i) => Math.round((1 - i / T) * 1000) / 1000)
          const img = pic && !done ? (() => { const c = document.createElement('canvas'); c.width = 96; c.height = 54; const g = c.getContext('2d'); g.fillStyle = 'hsl(' + (k * 40) + ',60%,45%)'; g.fillRect(0, 0, 96, 54); g.fillStyle = '#fff'; g.fillRect(8 + k * 8, 20, 10, 14); return c.toDataURL('image/jpeg', 0.8).split(',')[1] })() : null
          return { ...head, rev: st.rev, unchanged: false, source: kj ? 'kj' : 'progress', step: k, total: T, w: kj ? 768 : null, h: kj ? 432 : null,
            sigma: kj ? sig[Math.max(0, k - 1)] : null, delta: kj && k ? Math.round(500 / k) / 1000 : null, step_ms: k >= 1 && TT[k - 1] != null ? TT[k - 1] : null, avg_step_ms: avg, eta_ms: avg != null ? avg * (T - k) : null,
            sigmas: kj ? sig : [], deltas: kj ? Array.from({ length: k }, (_, i) => Math.round(500 / (i + 1)) / 1000) : [], step_times: TT.slice(0, Math.max(0, k)), image_b64: img, mime: img ? 'image/jpeg' : null }
        }
        if (url === '/projects/image-producer/status') { const r = S.runs[body.image_producer_job_id]; r.polls += 1
          if (S.holdAll || S.hold === body.image_producer_job_id || r.polls < 2) return { image_producer_job_id: body.image_producer_job_id, state: 'running', render_spec: r.render_spec }
          if (S.failRun) return { image_producer_job_id: body.image_producer_job_id, state: 'failed', failure_reason: S.failRun, render_spec: r.render_spec }
          return { image_producer_job_id: body.image_producer_job_id, state: 'published', picture: 'available', render_spec: r.render_spec } }
        if (url === '/projects/image-producer/keep') { const r = S.runs[body.image_producer_job_id] || { prompt: '', seed: 1, render_spec: null }; S.keeps.push(body)
          KEPT.push({ work_id: 'imgwork_' + S.keeps.length.toString(16).padStart(32, '0'), title: body.name, saved_revisions: [{ revision_id: 'imgrev_' + body.image_producer_job_id.slice(7), saved_at: '2026-09-27T10:00:0' + S.keeps.length + 'Z', image_producer_job_id: body.image_producer_job_id, prompt: r.prompt, seed: r.seed, width: 1024, height: 1024, render_spec: r.render_spec }] })
          return { name: body.name, revision_id: 'imgrev_x', work_id: 'w', context_id: 'c' } }
        if (url === '/projects/image-producer/picture' && S.pictureDelay) await new Promise(r => setTimeout(r, S.pictureDelay))
        if (url === '/projects/image-producer/picture' && S.editPicture && S.runs[body.image_producer_job_id]) return { ...S.editPicture }
        if (url === '/projects/image-producer/picture' && S.runs[body.image_producer_job_id]) { const sp = S.runs[body.image_producer_job_id].render_spec; return sp && sp.schema === 'studio.krea2-render-spec/2' ? (() => { const c = document.createElement('canvas'); c.width = Math.round(sp.width / 8); c.height = Math.round(sp.height / 8); const g = c.getContext('2d'); g.fillStyle = 'hsl(' + S.runs[body.image_producer_job_id].hue + ',55%,50%)'; g.fillRect(0, 0, c.width, c.height); return { mime_type: 'image/png', width: c.width, height: c.height, data_base64: c.toDataURL('image/png').split(',')[1] } })() : { mime_type: 'image/png', width: 128, height: 128, data_base64: png(S.runs[body.image_producer_job_id].hue) } }
        if (url === '/jobs/list') { S.jobsCalls += 1; S.lastJobsBody = body
          return { schema: 'studio.jobs-list/1', owner_scope: body.owner_scope, jobs: JOBS_NOW(), sources: { image: 'ok', shoot: 'ok' } } }
        if (url.startsWith('/music/bridge/')) {
          const M = S.music = S.music || { windows: new Set(), states: [], posts: 0 }
          if (url.endsWith('state')) { M.posts += 1; M.windows.add(body.window_id); M.states.push(body.state); return { ok: true, revision: M.states.length } }
          return url.endsWith('actions') ? { ok: true, actions: [] } : { ok: true, revision: 1 }
        }
        if (url === '/music/analyze' && String(body.path).includes('long-song')) { S.musicAnalyzeCalls = (S.musicAnalyzeCalls || 0) + 1
          return { proxy_path: 'C:/proxy/long-song.webm', source_sha256: 'b'.repeat(64), decoded_audio: { duration_seconds: 30 },
            beats: Array.from({ length: 59 }, (_, i) => (i + 1) * 0.5), downbeats: Array.from({ length: 15 }, (_, i) => i * 2), sections: [{ time: 0, label: 'Intro' }, { time: 8, label: 'Verse' }, { time: 16, label: 'Chorus' }, { time: 24, label: 'Outro' }], accents: [],
            tempo_global: { bpm: 120, confidence: 0.35, status: 'fixed' }, meter: { value: 4, status: 'fixed' } } }
        if (url === '/music/peaks' && String(body.path).includes('long-song')) return { peaks: Array.from({ length: 1500 }, (_, i) => { const a = 0.12 + 0.75 * Math.abs(Math.sin(i / 23)) * (0.55 + 0.45 * Math.sin(i / 7 + 1)); return [-a, a * 0.9] }), buckets_per_sec: 50 }
        if (url === '/music/analyze') { S.musicAnalyzeCalls = (S.musicAnalyzeCalls || 0) + 1
          return { proxy_path: 'C:/proxy/night-drive.webm', source_sha256: 'a'.repeat(64), decoded_audio: { duration_seconds: 5 },
            beats: [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5], downbeats: [0, 2, 4], sections: [{ time: 0, label: 'Intro' }, { time: 2.5, label: 'Verse' }], accents: [],
            tempo_global: { bpm: 120, confidence: 0.9, status: 'fixed' }, meter: { value: 4, status: 'fixed' } } }
        if (url === '/music/peaks') return { peaks: Array.from({ length: 250 }, (_, i) => { const a = 0.15 + 0.7 * Math.abs(Math.sin(i / 9)) * (0.6 + 0.4 * Math.sin(i / 3)); return [-a, a] }), buckets_per_sec: 50 }
        // Timing-map stubs (step 4c-2). Off by default (S.tm = null): the map service
        // is "unavailable", as before. A step turns it on with S.tm = { ... }.
        if (url.startsWith('/music/') && S.tm && url !== '/music/analyze' && url !== '/music/peaks') {
          const T = S.tm; T.calls.push({ url, method: opts.method || 'POST', body })
          const grid = (src, bpm) => ({ tempo: { grid_source: src, bpm }, beats: [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5], downbeats: [0, 2, 4], bars: [0, 2, 4] })
          if (url === '/music/evidence/import-v6') return { ok: true, evidence_id: 'e'.repeat(64) }
          if (url === '/music/evidence/read') return { ok: true, evidence: { schema: 'studio.music-evidence/1', families: { tempo: { candidates: [{ candidate_id: 'cand1', bpm: 120, source: 'beat tracker', relation: 'none', confidence: 0.9 }] }, meter: { candidates: [{ beats_per_bar: 4 }] } } } }
          const R = T.by[body.track_sha256] || { exists: false, revision: 0, body: null }
          if (url === '/music/map/resolve') return { ok: true, map: { schema: 'studio.music-map/1', map_id: 'd'.repeat(64), interpretation: { scope: R.exists ? { kind: 'scratch' } : { kind: 'default' }, revision: R.exists ? R.revision : 0 }, ...grid(R.exists && R.body && R.body.tempo.mode === 'fixed' ? 'regular_grid' : 'detected_beats', R.exists && R.body && R.body.tempo.mode === 'fixed' ? R.body.tempo.bpm : 120) } }
          if (url === '/music/interpretation/read') return R.exists ? { ok: true, exists: true, revision: R.revision, interpretation: R.body } : { ok: true, exists: false }
          if (url === '/music/map/preview') return { ok: true, preview: { schema: 'studio.music-map-preview/1', track_sha256: body.track_sha256, evidence_id: body.evidence_id, ...grid(body.value.tempo.mode === 'fixed' ? 'regular_grid' : 'detected_beats', body.value.tempo.mode === 'fixed' ? body.value.tempo.bpm : 120) } }
          if (url === '/music/interpretation' && opts.method === 'PUT') {
            if (T.conflict) return { ok: false, reason_code: 'music_conflict' }
            T.by[body.track_sha256] = { exists: true, revision: R.revision + 1, body: body.value }
            return { ok: true, revision: R.revision + 1, interpretation: body.value }
          }
        }
        if (url === '/music/evidence/import-v6') return { ok: false }
        if (url === '/media/feed') { S.feedCalls = (S.feedCalls || 0) + 1; S.lastFeedBody = body
          if (scenario === 'empty') return { schema: 'studio.media-feed/1', owner_scope: body.owner_scope, items: [], sources: { image: 'ok', shoot: 'ok' } }
          const keptIds = new Set(KEPT.flatMap(w => w.saved_revisions.map(r => r.image_producer_job_id)))
          const keptName = id => { const w = KEPT.find(x => x.saved_revisions.some(r => r.image_producer_job_id === id)); return w ? w.title : null }
          const spec = (seed, cfg) => ({ schema: 'studio.krea2-render-spec/1', profile: 'turbo', steps: 8, cfg, sampler: 'euler', scheduler: 'simple', negative: '', seed, width: 1024, height: 1024, batch_size: 1, loras: [] })
          const img = (id, prompt, at, sp) => ({ kind: 'image', module: 'image', item_id: id, label: keptName(id) || prompt, prompt, render_spec: sp, width: 1024, height: 1024, target_id: 'krea2-turbo-t2i-create', finished_at: at, kept: keptIds.has(id), kept_name: keptName(id), kept_at: keptIds.has(id) ? now - 50 : null })
          const session = Object.entries(S.runs).filter(([, r]) => r.polls >= 2).map(([id, r], i) => img(id, r.prompt, now - 5 + i * 0.01, r.render_spec)).reverse()
          const items = [...session,
            img('imgjob_' + '9'.repeat(32), 'Apple study, vary take cfg 1.6', now - 30, spec(7, 1.6)),
            { kind: 'video', module: 'shoot', item_id: 'studio:11111111-2222-3333-4444-555555555555', label: 'The diver turns to camera', prompt: 'The diver turns to camera, soft window light', settings: { duration_seconds: 6, seed: 3 }, target_id: 'minimax-h3-t2v', finished_at: now - 60, has_file: true, kept: false, kept_name: null, kept_at: null },
            img('imgjob_' + 'b'.repeat(32), 'Vending machine, direct flash', now - 120, spec(42, 1)),
            img('imgjob_' + 'c'.repeat(32), 'Apple study cfg 2', now - 200, spec(11, 2)),
            img('imgjob_' + 'e'.repeat(32), 'A kept apple on linen', null, null)]
          if (Array.isArray(S.feedExtra)) items.push(...S.feedExtra)
          return { schema: 'studio.media-feed/1', owner_scope: body.owner_scope, items, sources: { image: 'ok', shoot: 'ok' } } }
        if (url === '/media/feed/poster') { S.posterCalls = (S.posterCalls || 0) + 1; return { schema: 'studio.media-feed/1', mime_type: 'image/png', data_base64: png(260) } }
        if (url === '/projects/image-producer/catalog') return S.v2Mode ? { ...catalog, render_spec_v2: S.v2cat } : catalog
        // WP6 M2: plugin_api image_producer_model_files (live /object_info loader lists, fake here).
        if (url === '/projects/image-producer/model-files') { S.modelFilesCalls = (S.modelFilesCalls || 0) + 1; return { schema: 'studio.image-model-files/1', state: 'ready', roles: {
          diffusion_model: [{ name: 'krea2_raw_int8_convrot.safetensors', known: true, variant: 'raw' }, { name: 'krea2_turbo_int8_convrot.safetensors', known: true, variant: 'turbo' }, { name: 'my_finetune_v3.safetensors', known: false }],
          text_encoder: [{ name: 'qwen3vl_4b_fp8_scaled.safetensors', known: true, variant: 'turbo' }], vae: [{ name: 'other_vae.safetensors', known: false }, { name: 'qwen_image_vae.safetensors', known: true, variant: 'turbo' }] } } }
        // POST /models/catalog (plugin_api ModelCatalogRequest: extra=forbid,
        // strict bool). S.modelMode: 'ready' | 'unchecked' | '404' (a backend
        // before the restart, the SDK throws "404: ...") | '503'.
        if (url === '/models/catalog') { (S.modelCalls = S.modelCalls || []).push(body)
          const keys = Object.keys(body)
          if (Array.isArray(body) || keys.some(k => k !== 'check_classes') || (keys.length && typeof body.check_classes !== 'boolean')) { const e = new Error('422: {"error":{"code":"invalid_model_catalog_request","message":"Model catalog request is invalid"}}'); e.statusCode = 422; throw e }
          if (S.modelMode === '404') { const e = new Error('404: {"detail":"Not Found"}'); e.statusCode = 404; throw e }
          if (S.modelMode === '503') { const e = new Error('503: {"error":{"code":"model_catalog_unavailable","message":"Model catalog is unavailable"}}'); e.statusCode = 503; throw e }
          if (S.modelMode === 'evidence' && modelCatalogs.evidence) return JSON.parse(JSON.stringify(modelCatalogs.evidence))
          // w39-p2-tester2: the engine fact the backend adds ('some' / 'none': an engine answers; 'down': none answers).
          if (S.modelMode === 'some' || S.modelMode === 'none') return { ...JSON.parse(JSON.stringify(modelCatalogs[S.modelMode])), engine: { reachable: true, address: '127.0.0.1:8000', tried: ['127.0.0.1:8188', '127.0.0.1:8000'], reason: null } }
          if (S.modelMode === 'down') return { ...JSON.parse(JSON.stringify(modelCatalogs.none)), engine: { reachable: false, address: '127.0.0.1:8188', tried: ['127.0.0.1:8188', '127.0.0.1:8000'], reason: 'No ComfyUI answers at 127.0.0.1:8188 or 127.0.0.1:8000' } }
          return JSON.parse(JSON.stringify(body.check_classes === false || S.modelMode === 'unchecked' ? modelCatalogs.unchecked : modelCatalogs.ready)) }
        if (url === '/projects/image-producer/contexts') return { contexts: [{ context_id: 'imgctx_' + 'a'.repeat(32), works: KEPT }] }
        if (url === '/projects/image-producer/picture') return body.image_producer_job_id[7] === 'c' ? { mime_type: 'image/png', width: 1600, height: 1600, data_base64: png(120, 1600) } : { mime_type: 'image/png', width: 128, height: 128, data_base64: png(hue[body.image_producer_job_id[7]] || 60) }
        if (url === '/projects/recent') return { projects: [] }
        if (url === '/generation/catalog') return generationCatalog
        if (url === '/generation/health') return S.healthBad && S.healthBad === body.provider_id ? { provider_id: body.provider_id, target_id: body.target_id, state: 'unreachable', checks: {}, inference_tested: false, reason_code: 'unreachable', ...(S.healthReason ? { reason: S.healthReason } : {}) } : { provider_id: body.provider_id, target_id: body.target_id, state: 'ready_static', checks: {}, inference_tested: false }
        // GMI submit rules of the backend (gmi_cloud_provider.validate_args + _v4_destination): closed keys,
        // reference lists as arrays, other media as single strings, basename ending in .mp4.
        // Lane p5-vid (VID-020): like routes/generation/lifecycle_1.py, a paid provider the catalog does not list is refused.
        if (url === '/submit' && ['flux3-managed', 'gmi-cloud'].includes(body.provider_id) && !generationCatalog.providers.some(p => p.id === body.provider_id)) { (S.paidRefused = S.paidRefused || []).push(body.provider_id); return { error: 'Paid models are not offered.', reason_code: 'paid_target_not_offered', reason_text: 'Paid models are not offered.' } }
        if (url === '/submit' && body.provider_id === 'gmi-cloud') { const a = body.args || {}, why = []
          const KEYS = ['prompt', 'negative_prompt', 'first_frame', 'last_frame', 'reference_images', 'reference_videos', 'input_video', 'audio', 'duration_seconds', 'resolution', 'ratio', 'seed', 'prompt_extend']
          for (const k of Object.keys(a)) if (!KEYS.includes(k)) why.push('unknown ' + k)
          for (const k of ['reference_images', 'reference_videos']) if (k in a && !(Array.isArray(a[k]) && a[k].length && a[k].every(v => typeof v === 'string' && v))) why.push(k + ' not a list')
          for (const k of ['first_frame', 'last_frame', 'input_video', 'audio', 'negative_prompt']) if (k in a && !(typeof a[k] === 'string' && a[k])) why.push(k + ' not a string')
          if (typeof a.prompt !== 'string' || !Number.isInteger(a.duration_seconds) || typeof a.resolution !== 'string' || typeof a.ratio !== 'string' || typeof a.prompt_extend !== 'boolean' || ('seed' in a && !Number.isInteger(a.seed))) why.push('types')
          if (body.requested_basename && !/\.mp4$/i.test(body.requested_basename)) why.push('basename')
          if (why.length) { (S.wanInvalid = S.wanInvalid || []).push({ why, args: a }); return { error: 'Generation request is invalid: The settings are not in the expected form.', reason_code: 'invalid_request', problem: 'args' } } }
        // Shoot: /submit is captured, never sent anywhere. Take 1 runs while
        // S.shootHold is set, then saves; later takes fail with a reason.
        // Lane w47-p2: like routes/generation/video_line_1.py, a local take sent while another local take is held running
        // enters the shared line: the receipt is {status: 'waiting', position, provider_job_id: null}; /poll answers it
        // waiting with its live place until the takes ahead end, then it runs; /cancel removes a waiting take.
        // A running take of an earlier step that nobody polls any more (no poll for 30 s) does not hold the line.
        S.lineRuns = j => j.state === 'running' && Date.now() - (j.polledAt || j.createdAt * 1000) < 30000
        const lineOf = () => Object.entries(S.shootJobs).filter(([, j]) => j.state === 'waiting').sort((a, b) => a[1].seq - b[1].seq).map(([id]) => id)
        if (url === '/submit') { const k = S.shootSubmits.push(body); const id = k === 1 ? 'studio:11111111-2222-3333-4444-555555555555' : 'studio:' + String(k).padStart(8, '0') + '-0000-0000-0000-000000000000'
          const waits = body.provider_id === 'comfyui-local' && Object.values(S.shootJobs).some(j => S.lineRuns(j) || j.state === 'waiting')
          S.shootJobs[id] = { polls: 0, fail: k > 1, prompt: body.args.prompt, createdAt: Date.now() / 1000, startedAt: waits ? null : Date.now() / 1000, finishedAt: null, state: waits ? 'waiting' : 'running', seq: k, error: null }
          if (waits) return { details: { id, status: 'waiting', position: lineOf().indexOf(id) + 1, provider_job_id: null, queued_at: null } }
          return { details: { id, status: 'queued', provider_job_id: 'prompt-' + k, queued_at: S.shootJobs[id].createdAt } } }
        if (url === '/cancel' && S.shootJobs[body.id] && S.shootJobs[body.id].state === 'waiting') { const j = S.shootJobs[body.id]; j.state = 'cancelled'; j.finishedAt = Date.now() / 1000; (S.shootCancels = S.shootCancels || []).push(body)
          return { result: null, details: { id: body.id, status: 'cancelled', provider_job_id: null }, reason_code: 'cancelled', retry_after: null } }
        if (url === '/poll') { S.shootPolls.push({ id: body.id, at: Date.now(), body }); const j = S.shootJobs[body.id]
          if (!j) return { details: { status: 'running' } }
          j.polledAt = Date.now()
          if (j.state === 'cancelled') return { result: null, details: { id: body.id, status: 'cancelled', provider_job_id: null }, reason_code: 'cancelled' }
          if (j.state === 'waiting') {
            const line = lineOf()
            if (Object.values(S.shootJobs).some(S.lineRuns) || line[0] !== body.id) return { details: { id: body.id, status: 'waiting', position: line.indexOf(body.id) + 1, provider_job_id: null } }
            j.state = 'running'; j.startedAt = Date.now() / 1000; j.polls = 0
          }
          j.polls += 1
          if (S.shootHold || j.polls < 2) return { details: { status: 'running', provider_job_id: 'p', running_at: j.startedAt } }
          j.finishedAt = j.finishedAt || Date.now() / 1000
          if (j.fail) { j.state = 'failed'; j.error = 'ComfyUI: out of VRAM at frame 61'; return { error: 'ComfyUI: out of VRAM at frame 61' } }
          j.state = 'done'
          return { details: { status: 'ready', saved_path: 'C:/clips/' + body.id.slice(7, 15) + '.mp4', saved_bytes: 50664, completed_at: Date.now() / 1000 } } }
        // Your folders, two backend generations (S.mediaGen): 'old' has no summary and
        // no /media/thumb (404); 'new' (bounded list) sends a summary, no durations,
        // thumbnails and probes one file; 'new-raw' answers /media/thumb with a raw
        // JPEG the JSON-only plugin door cannot carry (the host rejects it).
        if (url === '/media/thumb') { const T = S.thumb = S.thumb || { calls: [], active: 0, max: 0 }; T.calls.push(body)
          if (S.mediaGen === 'new') { T.active += 1; T.max = Math.max(T.max, T.active); await new Promise(r => setTimeout(r, 40)); T.active -= 1
            if (/\.mp4$/i.test(String(body.path))) { const e = new Error('404: {"error":"thumbnail unavailable"}'); e.statusCode = 404; throw e }
            const c = document.createElement('canvas'); c.width = c.height = Math.min(64, body.size || 64); const g = c.getContext('2d'); g.fillStyle = '#a73'; g.fillRect(0, 0, c.width, c.height)
            return { data_url: c.toDataURL('image/jpeg') } }
          if (S.mediaGen === 'new-raw') throw new Error('Invalid JSON from http://127.0.0.1:9119/api/plugins/film-suite/media/thumb (status 200): \ufffd\ufffd\ufffd\ufffdJFIF')
          const e = new Error('404: {"detail":"Not Found"}'); e.statusCode = 404; throw e }
        if (url === '/media/probe' && /^D:\/big-/.test(String(body.path || ''))) { (S.probeCalls = S.probeCalls || []).push(body.path)
          if (S.probeDelay) await new Promise(r => setTimeout(r, S.probeDelay))
          if (S.probeFail) return { error: 'Media probe failed: ffprobe exited 1' }
          return { path: body.path, bytes: 3 * 1048576, duration: /-long/.test(body.path) ? 40 : 6, fps: 24, frame_count: 144, stream_count: 1 } }
        if (url === '/media/probe') { S.media.push({ url, body }); const p = String(body.path || ''); const m = /-f(\d+)-(\d+)\.mp4$/.exec(p)
          if (p.includes('long-source')) return { fps: 24, frame_count: 480, duration: 20, bytes: 70 * 1048576 }
          if (m) { const n = Number(m[2]) - Number(m[1]) + 1; return { fps: 24, frame_count: n, duration: n / 24, bytes: 40000 } }
          return { fps: 24, frame_count: 120, duration: 5, bytes: 50664 } }
        if (url === '/media/prepare') { S.media.push({ url, body }); const inF = Number.isInteger(body.in_frame) ? body.in_frame : Math.round(body.start * 24), outF = Number.isInteger(body.out_frame) ? body.out_frame : Math.round(body.end * 24) - 1
          const stem = String(body.src).split('/').pop().replace(/\.[^.]+$/, ''); const dest = 'C:/prepared/' + stem + '-f' + inF + '-' + outF + '.mp4'
          return { prepared_path: dest, dest, start: body.start, end: body.end, in_frame: inF, out_frame: outF, fps: 24, duration: body.end - body.start, bytes: 40000, prepared_sha256: 'c'.repeat(64), frame_count: outF - inF + 1 } }
        if (url === '/recipe/stamp') return { ok: true }
        // Step 4c-3 stubs: nothing real is read or written.
        if (url === '/recipe/read') { (S.recipeReads = S.recipeReads || []).push(body); return S.recipeReply || { error: 'no recipe in this stub' } }
        if (url === '/recipe/backfill') { (S.backfills = S.backfills || []).push(body); await new Promise(r => setTimeout(r, 450)); return { stamped: 2, skipped: 1, failed: 0 } }
        if (url === '/health') return { ok: true }
        // Your folders: /media/list over S.mediaFiles (root -> assets), every call recorded.
        // Lane p11-med item 1 (MED-053): the backend gives every asset its path-free ref folder:<32 hex> (stable per path).
        const p11Refs = out => { const hex = p => { let a = 0x811c9dc5, o = ''; for (let k = 0; k < 4; k++) { for (const ch of k + '|' + p) a = Math.imul(a ^ ch.charCodeAt(0), 0x01000193) >>> 0; o += a.toString(16).padStart(8, '0') } return o }
          if (out && Array.isArray(out.assets)) out.assets = out.assets.map(x => x && typeof x.path === 'string' && !x.ref ? { ...x, ref: 'folder:' + hex(x.path) } : x)
          return out }
        if (url === '/media/list') { (S.mediaListCalls = S.mediaListCalls || []).push(body)
          if (S.mediaListDelay) await new Promise(r => setTimeout(r, S.mediaListDelay))
          if (S.mediaListErrors) return p11Refs({ assets: (body.approved_roots || []).flatMap(r => (S.mediaFiles || {})[r] || []), errors: S.mediaListErrors })
          if (S.mediaGen === 'new' || S.mediaGen === 'new-raw') { const all = (body.approved_roots || []).flatMap(r => (S.mediaFiles || {})[r] || [])
            const kept = [...all].sort((x, y) => y.modified - x.modified).slice(0, 500).map(({ duration, fps, frame_count, stream_count, ...rest }) => rest)
            return p11Refs({ assets: kept, errors: [], summary: S.mediaSummary || { files_found: all.length, files_returned: kept.length, truncated: all.length > 500, truncated_reason: all.length > 500 ? 'file_cap' : null, max_depth: 2, per_root: (body.approved_roots || []).map(r => ({ root: r, files_found: ((S.mediaFiles || {})[r] || []).length, dirs_skipped: 0 })) } }) }
          return p11Refs({ assets: (body.approved_roots || []).flatMap(r => (S.mediaFiles || {})[r] || []), errors: [] }) }
        // "Use as opening frame": the stage route. S.frameMode '404' plays an older
        // backend without the route (the real SDK throws "404: ..." with statusCode).
        if (url === '/projects/image-producer/stage-opening-frame') { (S.frameCalls = S.frameCalls || []).push(body)
          if (S.frameMode === '404') { const e = new Error('404: {"detail":"Not Found"}'); e.statusCode = 404; throw e }
          if (S.frameDelay) await new Promise(r => setTimeout(r, S.frameDelay))
          const sha = (body.image_producer_job_id.slice(7) + body.image_producer_job_id.slice(7)).slice(0, 64)
          return { schema: 'studio.image-producer-operation/1', kind: 'image_producer_opening_frame_result', owner_scope: body.owner_scope, image_producer_job_id: body.image_producer_job_id,
            path: 'C:/Users/artist/AppData/Local/hermes/film-suite/prepared/opening-frames/' + sha + '.png', sha256: sha, width: 1024, height: 1024 } }
        if (url === '/image/edits/read' || url === '/image/edits/write') {
          const fail = (status, body) => { const e = new Error(status + ': ' + JSON.stringify(body)); e.statusCode = status; throw e }
          S.editsCalls.push({ url, body: JSON.parse(JSON.stringify(body)), at: Date.now() })
          if (S.editsMode === 'offline') fail(503, { error: { code: 'image_edits_unavailable', message: 'The edits could not be read or saved.' } })
          const sha = /^[0-9a-f]{64}$/, scopeOk = /^film_owner:(scratch|prj_[0-9a-f]{32})$/.test(body.owner_scope)
          const keys = Object.keys(body).sort().join()
          const scope = S.edits[body.owner_scope] = S.edits[body.owner_scope] || {}
          if (url === '/image/edits/read') {
            if (body.schema !== 'studio.image-edits/1' || !scopeOk || !['owner_scope,schema', 'owner_scope,schema,sha256s'].includes(keys) || ('sha256s' in body && !(Array.isArray(body.sha256s) && body.sha256s.length >= 1 && body.sha256s.length <= 16 && body.sha256s.every(s => sha.test(s))))) fail(422, { detail: 'invalid' })
            const head = { schema: 'studio.image-edits/1', owner_scope: body.owner_scope, count: Object.keys(scope).length, bytes: JSON.stringify(scope).length, limits: { picture_bytes: 524288, pictures: 5000, scope_bytes: 268435456 } }
            if (!body.sha256s) return { ...head, index: Object.keys(scope).sort() }
            const pictures = {}, missing = []
            for (const s of body.sha256s) { if (scope[s]) pictures[s] = JSON.parse(JSON.stringify(scope[s])); else missing.push(s) }
            return { ...head, pictures, missing }
          }
          if (body.schema !== 'studio.image-edits/1' || !scopeOk || keys !== 'develop,expected_revision,history,owner_scope,schema,sha256' || !sha.test(body.sha256) || !Number.isInteger(body.expected_revision) || body.expected_revision < 0) fail(422, { detail: 'invalid' })
          const h = body.history
          if (h !== null && !(h && h.schema === 'studio.image-history/1' && h.sha === body.sha256 && Array.isArray(h.rows) && h.rows.length >= 1 && h.rows.length <= 61 && Number.isInteger(h.at) && h.at >= 0 && h.at < h.rows.length)) fail(422, { error: { code: 'invalid_image_edits', message: 'The History must be a studio.image-history/1 entry of this picture.' } })
          if (body.develop !== null && (typeof body.develop !== 'object' || Array.isArray(body.develop))) fail(422, { error: { code: 'invalid_image_edits', message: 'Develop values must be an object or null.' } })
          const cur = scope[body.sha256], rev = cur ? cur.revision : 0
          if (rev !== body.expected_revision) fail(409, { error: { code: 'image_edits_conflict', message: 'The edits of this picture changed meanwhile.' }, revision: rev })
          if (JSON.stringify(body).length > 524288) fail(413, { error: { code: 'image_edits_too_large', message: 'too large' } })
          scope[body.sha256] = { revision: rev + 1, updated_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), develop: JSON.parse(JSON.stringify(body.develop)), history: JSON.parse(JSON.stringify(body.history)) }
          return { schema: 'studio.image-edits/1', owner_scope: body.owner_scope, sha256: body.sha256, revision: rev + 1, updated_at: scope[body.sha256].updated_at, bytes: JSON.stringify(scope[body.sha256]).length, scope_pictures: Object.keys(scope).length, scope_bytes: JSON.stringify(scope).length }
        }
        // Loose-work approved folders (lane p5-prj): PUT /projects/loose/folders, the page-only writer, shaped
        // like the route (extra keys or a non-text root are refused as invalid_project; revision counts up).
        if (url === '/projects/loose/folders' && opts.method === 'PUT') {
          const keys = Object.keys(body).sort().join()
          if (!['approved_roots', 'approved_roots,expected_revision'].includes(keys) || !Array.isArray(body.approved_roots) || body.approved_roots.length > 64 || !body.approved_roots.every(r => typeof r === 'string' && r.trim())) return { error: { code: 'invalid_project', message: 'Project request is invalid' } }
          const L = S.loose = S.loose || { revision: 0, roots: [] }
          if (Number.isInteger(body.expected_revision) && body.expected_revision !== L.revision) return { error: { code: 'project_conflict', message: 'Project changed since this revision' }, revision: L.revision }
          L.revision += 1; L.roots = [...new Set(body.approved_roots.map(r => r.trim()))]
          return { revision: L.revision, approved_roots: [...L.roots] }
        }
        // Lane w41-safe (MED-102): PUT /projects/folder-grants, the page's report of the host's grants (page only).
        if (url === '/projects/folder-grants' && opts.method === 'PUT') {
          if (Object.keys(body).join() !== 'granted' || !Array.isArray(body.granted)) return { error: { code: 'invalid_project', message: 'Project request is invalid' } }
          const G = S.grants = S.grants || { granted: [], revoked: [], reports: [] }
          const now = [...new Set(body.granted)]
          G.revoked = [...new Set([...G.revoked, ...G.granted].filter(g => !now.includes(g)))]
          G.granted = now; G.reports.push(now)
          return { granted: [...G.granted], revoked: [...G.revoked] }
        }
        // Lane w41-settings: GET/PUT /settings and POST /settings/test, shaped like routes/shared/settings_1.py. The
        // engine is S.settings.engines { 'host:port': version }; S.settings.variable = 'host:port' plays FILM_SUITE_COMFY_URL.
        if (url === '/settings' || url === '/settings/test') {
          const T = S.settings = S.settings || { value: '', variable: null, engines: { '127.0.0.1:8188': '0.3.75' }, writes: [], tests: [] }
          const httpFail = (status, code, message) => { const e = new Error(status + ': ' + JSON.stringify({ error: { code, message } })); e.statusCode = status; throw e }
          const norm = v => { const m = /^(https?|wss?):\/\/([A-Za-z0-9.\-]+|\[[0-9a-f:]+\]):(\d{1,5})\/?$/i.exec(String(v || '')); if (!m || !Number(m[3])) return null; return (/^ws/i.test(m[1]) ? (m[1].toLowerCase() === 'wss' ? 'https' : 'http') : m[1].toLowerCase()) + '://' + m[2].toLowerCase() + ':' + m[3] }
          const label = o => o.replace(/^https?:\/\//, '')
          const ask = o => T.engines[label(o)] ? { ok: true, address: label(o), version: T.engines[label(o)], reason: null } : { ok: false, address: label(o), version: null, reason: 'No ComfyUI answers at ' + label(o) }
          // Lane w41-folders: comfy_root / comfy_models like generation/comfy_root.py describe(). T.dirs { path: 'comfy' |
          // 'models' | 'plain' } is the disk; T.folders[key] = { value, variable } (variable plays FILM_SUITE_COMFY_ROOT/_MODELS).
          T.dirs = T.dirs || { 'C:/Users/artist/Documents/ComfyUI-Easy-Install/ComfyUI': 'comfy', 'C:/Users/artist/Documents/ComfyUI-Easy-Install/ComfyUI/models': 'models' }
          T.folders = T.folders || { comfy_root: { value: '', variable: null }, comfy_models: { value: '', variable: null } }
          const FV = { comfy_root: 'FILM_SUITE_COMFY_ROOT', comfy_models: 'FILM_SUITE_COMFY_MODELS' }
          const FL = { comfy_root: 'ComfyUI folder', comfy_models: 'models folder' }
          const folderReason = (key, text) => {
            if (/^[\\/]{2}/.test(text)) return `The ${FL[key]} setting is a network (UNC) or device path`
            if (!/^([A-Za-z]:[\\/]|\/)/.test(text)) return `The ${FL[key]} setting is not an absolute path`
            return T.dirs[text] ? null : `The ${FL[key]} setting names a folder that does not exist`
          }
          const describe = key => {
            const F = T.folders[key]
            const field = { key, value: F.value, variable: FV[key], variable_set: Boolean(F.variable), variable_value: F.variable || null, source: 'default', folder: null, exists: false, looks_like: false, reason: null }
            const rootF = T.folders.comfy_root
            const rootBad = !rootF.variable && rootF.value ? folderReason('comfy_root', rootF.value) : null
            const root = rootF.variable || rootF.value || 'C:/Users/artist/Documents/ComfyUI-Easy-Install/ComfyUI'
            const ownBad = !F.variable && F.value ? folderReason(key, F.value) : null
            if (ownBad) return { ...field, source: 'setting', folder: F.value, reason: ownBad }
            const source = F.variable ? 'variable' : F.value ? 'setting' : 'default'
            if (key === 'comfy_models' && source === 'default' && rootBad) return { ...field, folders: [], reason: rootBad }
            const folder = F.variable || F.value || (key === 'comfy_root' ? root : root + '/models')
            const kind = T.dirs[folder]
            const looks = key === 'comfy_root' ? kind === 'comfy' : kind === 'models'
            const reason = looks ? null : kind ? (key === 'comfy_root' ? 'The ComfyUI folder holds no models folder' : "The models folder holds none of ComfyUI's model folders (checkpoints, diffusion_models, loras, vae, ...)") : 'No folder at ' + folder
            // Lane w46-eg G-a: comfy_models.folders like comfy_root.model_folders (elsewhere first, <root>/models, T.extra).
            const listed = key === 'comfy_models' ? { folders: [...(F.variable || F.value ? [{ path: folder, kinds: ['diffusion_models', 'loras', 'vae'] }] : []), { path: root + '/models', kinds: ['diffusion_models', 'text_encoders', 'vae', 'loras'] }, ...(T.extra || [])] } : {}
            return { ...field, ...listed, source, folder, exists: Boolean(kind), looks_like: looks, reason }
          }
          const read = () => {
            const field = { key: 'comfy_url', value: T.value, variable: 'FILM_SUITE_COMFY_URL', variable_set: Boolean(T.variable), variable_value: T.variable }
            const origin = T.variable ? 'http://' + T.variable : T.value || 'http://127.0.0.1:8188'
            const a = ask(origin)
            const source = T.variable ? 'variable' : T.value ? 'setting' : a.ok ? 'local' : 'none'
            return { plugin: 'film-suite', settings: { comfy_url: { ...field, source, address: label(origin), reachable: a.ok, version: a.version, tried: T.value || T.variable ? [label(origin)] : ['127.0.0.1:8188', '127.0.0.1:8000'], reason: a.ok ? null : source === 'none' ? 'No ComfyUI answers at 127.0.0.1:8188 or 127.0.0.1:8000' : a.reason },
              comfy_root: describe('comfy_root'), comfy_models: describe('comfy_models') } }
          }
          if (url === '/settings/test') {
            T.tests.push(body.comfy_url)
            const o = norm(String(body.comfy_url || '').trim())
            if (!o) httpFail(422, 'settings_invalid', 'Not a valid address (scheme://host:port)')
            return ask(o)
          }
          if (opts.method === 'PUT' && !('comfy_url' in body)) {
            T.writes.push(body)
            const written = []
            for (const key of ['comfy_root', 'comfy_models']) {
              if (!(key in body)) continue
              const v = String(body[key] || '').trim()
              const bad = v ? folderReason(key, v) : null
              if (bad) httpFail(422, 'settings_invalid', bad)
              if (T.folders[key].variable) httpFail(409, 'settings_overridden', FV[key] + ' is set and overrides this setting')
              T.folders[key].value = v; written.push(key)
            }
            return { written, ...read() }
          }
          if (opts.method === 'PUT') {
            T.writes.push(body)
            const v = String(body.comfy_url || '').trim()
            const o = v ? norm(v) : ''
            if (o === null) httpFail(422, 'settings_invalid', 'Not a valid address (scheme://host:port)')
            if (T.variable) httpFail(409, 'settings_overridden', 'FILM_SUITE_COMFY_URL is set and overrides this setting')
            T.value = o
            return { written: ['comfy_url'], ...read() }
          }
          return read()
        }
        return { error: 'not faked in this harness: ' + url }
      }
    }, { catalog, generationCatalog: paidCatalog ? paidGenerationCatalog : generationCatalog, modelCatalogs, modelMode, healthBadAtInstall, v2Mode, liveMode, pushEvents, scenario, seed: savedStorage, shootLive: shootLive && scenario !== 'empty', savedShoot: scenario === 'empty' ? null : savedShoot, savedEdits })
    // Byte ranges like a real media server, so the player can seek (frame step).
  const LONG = fs.readFileSync(path.join(__dirname, 'fixtures', 'music-test-30s.wav'))
  await page.route('http://fsh.local/**', route => { const m = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || '')
    if (decodeURIComponent(route.request().url()).includes('long-song')) { if (!m) return route.fulfill({ status: 200, contentType: 'audio/wav', headers: { 'accept-ranges': 'bytes' }, body: LONG }); const st = Number(m[1]), en = m[2] ? Math.min(Number(m[2]), LONG.length - 1) : LONG.length - 1; return route.fulfill({ status: 206, contentType: 'audio/wav', headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${st}-${en}/${LONG.length}` }, body: LONG.subarray(st, en + 1) }) }
    if (!m) return route.fulfill({ status: 200, contentType: 'video/webm', headers: { 'accept-ranges': 'bytes' }, body: CLIP })
    const start = Number(m[1]), end = m[2] ? Math.min(Number(m[2]), CLIP.length - 1) : CLIP.length - 1
    return route.fulfill({ status: 206, contentType: 'video/webm', headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${CLIP.length}` }, body: CLIP.subarray(start, end + 1) }) })
    // opts.session: a browser-shaped session store (about:blank has none) seeded before the plugin runs.
    if (opts.session !== undefined) await page.evaluate(seed => { const session = new Map(seed ? [['hermes.film-suite.shoot-context/v1', seed]] : [])
      Object.defineProperty(window, 'sessionStorage', { configurable: true, value: { getItem: k => session.has(k) ? session.get(k) : null, setItem: (k, v) => session.set(k, String(v)), removeItem: k => session.delete(k) } }) }, opts.session)
    for (const fn of [].concat(opts.before || [])) await page.evaluate(fn)
    await page.addScriptTag({ content: bundle })
    await page.waitForSelector('[data-testid="film-suite-page"]', { timeout: 8000 }).catch(e => { console.error('page errors:', errors.join('\n')); throw e })
    await page.waitForTimeout(400)
    if (!opts.keepChooser) await decideNoProject()
  }
  // Step 4: the old Shoot layout is gone (approved folders moved to Media -> Your folders).
  // ---- Vocabulary gate (FILM-SUITE-UI-STANDARD §2.2, C7/C23) + name identity (C21) ----
  // Scans every captured state: visible text nodes, title, aria-label and placeholder.
  // Not scanned: <style>/<script>, hidden elements, anything inside [data-diagnostic]
  // (Details / Copy error), and user-authored words (prompts, names typed by the artist:
  // inputs, textareas and the elements that print a prompt or a given name).
  const VOCAB_DENY = ['evidence', 'ghost', 'interpretation', 'signal', 'candidate', 'denominator', 'confirmed', 'as artist', 'artist grid', 'scratch',
    'revision', 'r\\d+', 'recipe', 'held', 'backfill', 'legacy', 'classic', 'collected', 'frozen', 'target', 'slot', 'anchor', 'stage', 'payload', 'request',
    'ledger', 'queue key', 'client id', 'job id', 'workflow', 'ComfyUI', 'VRAM', 'managed', 'service', 'reachable', 'endpoint', 'bridge', 'snapshot', 'lease',
    'owner', 'modules?', 'auto-drain', 'sent again', 'null', 'undefined', 'NaN', 'flux3', 'pane', 'side panel', 'queued', 'in progress', 'generating',
    // lane w10-shared item 1 (principle 6: "Local", never "This PC"; the Audio page is not "Music")
    'this pc', 'so music can',
    // lane w33-design GEM-206 (DESIGN.md §1 principle 5 banned words: Generating, queued, pane, yet)
    'yet']
  const VOCAB_RX = '(?:^|[^A-Za-z0-9_])(' + VOCAB_DENY.map(w => w.replace(/ /g, '\\s+')).join('|') + ')(?![A-Za-z0-9_])|(empty\\s*=)|([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*-(?:t2v|i2v))\\b|(confidence\\s+0\\.)'
  const vocabHits = new Map(), takeIdentity = new Map()
  const vocabScan = () => page.evaluate(src => {
    const rx = new RegExp(src, 'gi')
    const USER = 'textarea, input, select, option, .fsh-qrow-p, .fsp-job-label, .fsp-m-name, [data-testid="media-tile-caption"], [data-testid="media-title"], [data-testid="media-prompt-block"], [data-testid="lb-prompt"], .fsp-lb-title, .fsp-m-ccap, .fsp-m-prompt, [data-kept-row], [data-testid="fsh-caption"] .fsh-cap-prompt, .fsh-take-prompt, .iwb-prompt-text, .fim-recent, [data-user-text]'
    const root = document.querySelector('[data-testid="film-suite-page"]')
    if (!root) return { hits: [], takes: [] }
    const user = new Set()
    for (const el of root.querySelectorAll(USER)) { const t = ('value' in el && el.tagName !== 'OPTION' ? el.value : el.textContent || '').trim(); if (t.length >= 4) user.add(t) }
    const strip = t => { let s = String(t || ''); for (const u of user) if (s.includes(u)) s = s.split(u).join(' '); return s }
    const skip = el => !el || el.closest('style, script, [data-diagnostic], [hidden]') || el.closest(USER)
    const hits = []
    const test = (text, where) => { rx.lastIndex = 0; let m; const s = strip(text); while ((m = rx.exec(s))) { hits.push({ word: (m[1] || m[2] || m[3] || m[4] || '').trim(), where, text: s.trim().slice(0, 80) }); if (hits.length > 60) return } }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement
      if (!n.textContent.trim() || skip(el) || !el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') continue
      test(n.textContent, 'text')
    }
    for (const el of root.querySelectorAll('[title], [aria-label], [placeholder]')) {
      if (el.closest('style, script, [data-diagnostic], [hidden]') || !el.getClientRects().length) continue
      for (const a of ['title', 'aria-label', 'placeholder']) if (el.hasAttribute(a)) test(el.getAttribute(a), a)
    }
    const takes = [...root.querySelectorAll('[data-job-id][data-surface]')].filter(el => !el.closest('[hidden]') && el.getClientRects().length)
      .map(el => ({ id: el.dataset.jobId, surface: el.dataset.surface, take: el.dataset.take || '', shown: [el.textContent, el.getAttribute('title'), el.getAttribute('aria-label')].join(' ') }))
    return { hits, takes }
  }, VOCAB_RX)
  const vocabRecord = async name => {
    const r = await vocabScan().catch(e => ({ hits: [{ word: 'scan failed', where: String(e).slice(0, 80), text: '' }], takes: [] }))
    vocabHits.set(name, r.hits)
    const byId = new Map()
    for (const t of r.takes) (byId.get(t.id) || byId.set(t.id, []).get(t.id)).push(t)
    const bad = []
    for (const [id, list] of byId) {
      if (new Set(list.map(t => t.surface)).size < 2) continue
      const names = new Set(list.map(t => t.take || '(none)'))
      const missing = list.filter(t => t.take && !t.shown.includes(t.take)).map(t => t.surface)
      if (names.size > 1 || missing.length) bad.push({ id, names: [...names], missing, surfaces: list.map(t => t.surface) })
    }
    takeIdentity.set(name, { multi: [...byId.values()].filter(l => new Set(l.map(t => t.surface)).size > 1).length, bad })
  }
  const shot = async name => { await vocabRecord(name); if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, name + '.png') }) } }
  const noHScroll = () => page.evaluate(() => {
    const offenders = []
    for (const el of document.querySelectorAll('[data-testid="film-suite-page"], [data-testid="film-suite-page"] *')) {
      if (el.closest('[hidden]')) continue
      const r = el.getBoundingClientRect(); if (!r.width) continue
      // Content inside a horizontally clipping/scrolling container is fine.
      let clipped = false
      for (let p = el.parentElement; p && !clipped; p = p.parentElement) { const ox = getComputedStyle(p).overflowX; if (ox !== 'visible' && p.getBoundingClientRect().right <= window.innerWidth + 1) clipped = true }
      if (!clipped && r.right > window.innerWidth + 1) offenders.push((el.className && String(el.className).slice(0, 40)) || el.tagName)
    }
    return { scroll: document.documentElement.scrollWidth <= window.innerWidth, page: document.querySelector('[data-testid="film-suite-page"]').scrollWidth <= window.innerWidth, offenders: offenders.slice(0, 5) }
  })

  await install('full')
  // 5c. Shoot Keyframes and Continue a clip (step 4c): the classic components
  // on the SAME workbench state. Runs on a fresh Shoot workspace (empty storage
  // and ledger) so the one-per-minute FLUX interval cannot delay the stub submit.
  // Nothing reaches a provider: /submit, /media/probe and /media/prepare are stubs.
  const section4c = require('./page-live/4c.cjs')(PL)
  // 5d. Music timing-map editing in the page module (step 4c part 2): the
  // classic MusicTimingInspector + MusicGhost on the SAME workbench state.
  // /music/* map routes are stubbed (S.tm): nothing real is read or written.
  const section4c2 = require('./page-live/4c2.cjs')(PL)
  // 5e. Shoot "More" (step 4c part 3): output folder, version, recipe restore, held legacy
  // queue, queued list management and recipe backfill, all on the SAME workbench state.
  // /submit, /recipe/read and /recipe/backfill are stubs; the persisted legacy queue is a seeded fixture.
  const section4c3 = require('./page-live/4c3.cjs')(PL)
  // 16. "Use as opening frame" (Image stage, Image kept rail, Media detail,
  // lightbox): one stage route, one click, lands in Shoot with mode Opening
  // frame and the staged path; the Shoot prompt is never touched; nothing is
  // submitted. The stage route is a stub (S.frameCalls); 404 = older backend.
  const sectionFrame = require('./page-live/frame.cjs')(PL)
  // 17. Media -> Your folders (step 4d): approved folders, /media/list files and the old
  // Media tab's actions, all through the page's ONE Shoot workbench. /media/list and the
  // native folder picker are stubs; nothing is submitted.
  const sectionFolders = require('./page-live/folders.cjs')(PL)
  const sectionPrjLoose = require('./page-live/prj-loose.cjs')(PL) // lane p5-prj: Loose-work folders written to the backend
  const sectionPrjRef = require('./page-live/prj-ref.cjs')(PL) // lane p5b-prj: every rootful request names its project
  const sectionP5cFrame = require('./page-live/p5c-frame.cjs')(PL) // lane p5c-frm: failed jobs dismissable, project menu + settings
  const sectionP5dFrame = require('./page-live/p5d-frame.cjs')(PL) // lane p5d-frm: Continuo tab title, project menu + settings, Start tiles
  const sectionP5eFrame = require('./page-live/p5e-frame.cjs')(PL) // lane p5e-frm: act labels, scene-number lock, project menu check + counts, settings sheet, Start tiles
  // 18. LOAD: "Your folders" with huge folders (the large-folder crash). 4,000 stub files in
  // 2 folders; /media/list and the picture reader are stubs that count every call.
  const sectionLoad = require('./page-live/load.cjs')(PL)

  // 19. Your folders on both backend generations (old: no summary, no /media/thumb;
  // new: bounded list with summary, small thumbnails, one probe per selected video).
  const sectionMedia2 = require('./page-live/media2.cjs')(PL)
  const sectionMusic = require('./page-live/music.cjs')(PL)
  const sectionMedia3 = require('./page-live/media3.cjs')(PL) // Media as a library: facets, marks, paging, one key one meaning
  const sectionMediaSound = require('./page-live/media-sound.cjs')(PL) // lane fs-msnd: Media knows sound files
  const sectionAudioCreate = require('./page-live/audio-create.cjs')(PL) // lane w3-audio: Audio page, Create (E15)
  const sectionAudioEdit = require('./page-live/audio-edit.cjs')(PL) // lane w3-audio: Audio page, Edit header (E15/E18)
  const sectionAudioStems = require('./page-live/audio-stems.cjs')(PL) // lane w3-audio: Audio Edit stems (E15)
  const sectionAudioEffects = require('./page-live/audio-effects.cjs')(PL) // Audio Edit effects: a saved VST3 chain on the open file
  const sectionAudioEditTabs = require('./page-live/audio-edit-tabs.cjs')(PL) // lane w4-audio: Audio Edit tools + Timing · Stems · History (E15)
  const sectionMusicMap = require('./page-live/music-map.cjs')(PL) // lane w6-song: song map rows under the Music waveform
  const sectionW10Audio = require('./page-live/audio-page-boards.cjs')(PL) // lane w10-audio: Audio page to its boards (E15/E17/E18)
  const sectionP12Audio = require('./page-live/p12-audio.cjs')(PL) // lane p12-aud: Audio works before/without analysis, whole song, range kept, BPM once
  const sectionP13Project = require('./page-live/p13-project.cjs')(PL) // lane p13-prj: one project output folder (Deliver Location, Video)
  const sectionMediaControl = require('./page-live/media-control.cjs')(PL) // lane fs-ctrl: control layers in Media, hand-off to Shoot
  // 20. Add to film: a kept Image picture becomes a new reference picture in the
  // open project's film through the accepted /projects/film-image/* routes. The
  // stubs (fakeRest above) check every body like the backend's Pydantic models.
  const sectionFilm = require('./page-live/film.cjs')(PL)
  // 27. Wan 3.0 on GMI Cloud (contract the GMI provider contract):
  // one catalog-driven renderer for every non-FLUX target, media slots from the
  // catalog, Use in Shoot -> References, the exact /submit args. /submit, /poll
  // and /generation/health are stubs; nothing reaches GMI.
  const sectionWan = require('./page-live/wan.cjs')(PL)
  const sectionH3 = require('./page-live/h3.cjs')(PL) // lane fs-h3u0: local H3 sampling-v2 target in Shoot
  // 31. Timeline module (T1, read-only + preview A): fixture documents, faked timeline routes, H.264 fixtures.
  const sectionTl = require('./page-live/timeline.cjs')(PL)
  const sectionTlEdit = require('./page-live/timeline-edit.cjs')(PL) // hand editing: trim/roll/slip, snapping, undo, view fixes
  const sectionTlDeliver = require('./page-live/timeline-deliver.cjs')(PL) // t3: Deliver sheet (Ctrl+M), agent-parity requests
  const sectionTlPro = require('./page-live/timeline-pro.cjs')(PL) // fs-tlpro: Cut sheet, speed, freeze, transitions
  const sectionTlHand = require('./page-live/timeline-hand.cjs')(PL) // t3c: empty cut = editor, Add to cut from Media, take ids, folder files
  const sectionTlFoot = require('./page-live/timeline-footage.cjs')(PL) // t4: own footage into the cut, source monitor, pick-mode polish
  const sectionTlSound = require('./page-live/timeline-sound.cjs')(PL) // a3: sound tracks A1-A3, preview mix, meters, Deliver sound
  const sectionTlDuck = require('./page-live/timeline-duck.cjs')(PL) // fs-duck: Duck under dialogue + volume keys
  const sectionTlCut = require('./page-live/timeline-cut.cjs')(PL) // w3-cut: Lift/Extract IN-OUT, Slide, copy/paste, Match frame, tool row, viewer
  const sectionTlCutDel = require('./page-live/timeline-cutdel.cjs')(PL) // w4-cutdel: Cut at 496, Hermes dashed, A1 row, Deliver 496 sticky, source request, export push
  const sectionTlSpeed = require('./page-live/timeline-speed.cjs')(PL) // w6-tempo: speed lane (keys, holds, ramp to beat) in the Cut inspector
  const sectionW10Cut = require('./page-live/cut-boards.cjs')(PL) // w10-cut: Cut + Deliver to boards E5-A / E7 (transport, tools, TC, filmstrip, music lane, source, 496)
  const sectionW11Cut = require('./page-live/cut-fixes.cjs')(PL) // w11-cut: razor chord reaches the page (M-101), folder clips -> Source (M-100), one song (M-99)
  const sectionW14Cut = require('./page-live/cut-media.cjs')(PL) // w14-cut: draggable Cut panels (GEM-087), media column counts the cut (CUT-086), head after Use in cut (CUT-023), Cut buttons (GEM-003/002/001)
  if (process.argv.includes('--only-wan')) {
    await sectionWan()
    for (const [name, hits] of [...vocabHits]) step(hits.length === 0, `vocabulary (${name}): no deny-listed word${hits.length ? ' ' + JSON.stringify(hits.slice(0, 6)) : ''}`)
    step(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''))
    await browser.close(); console.log(`film-suite-page-live (wan only): ${steps} steps, ${failed ? 'FAILED' : 'all passed'}`); process.exit(failed ? 1 : 0)
  }
  if (process.argv.includes('--only-film')) {
    await sectionFilm()
    for (const [name, hits] of [...vocabHits]) step(hits.length === 0, `vocabulary (${name}): no deny-listed word${hits.length ? ' ' + JSON.stringify(hits.slice(0, 6)) : ''}`)
    step(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''))
    await browser.close(); console.log(`film-suite-page-live (film only): ${steps} steps, ${failed ? 'FAILED' : 'all passed'}`); process.exit(failed ? 1 : 0)
  }
  if (process.argv.includes('--only-media2')) {
    await sectionMedia2()
    for (const [name, hits] of [...vocabHits]) step(hits.length === 0, `vocabulary (${name}): no deny-listed word${hits.length ? ' ' + JSON.stringify(hits.slice(0, 6)) : ''}`)
    step(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''))
    await browser.close(); console.log(`film-suite-page-live (media2 only): ${steps} steps, ${failed ? 'FAILED' : 'all passed'}`); process.exit(failed ? 1 : 0)
  }
  if (process.argv.includes('--only-load')) {
    await sectionLoad()
    for (const [name, hits] of [...vocabHits]) step(hits.length === 0, `vocabulary (${name}): no deny-listed word${hits.length ? ' ' + JSON.stringify(hits.slice(0, 6)) : ''}`)
    step(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''))
    await browser.close(); console.log(`film-suite-page-live (load only): ${steps} steps, ${failed ? 'FAILED' : 'all passed'}`); process.exit(failed ? 1 : 0)
  }
  if (process.argv.includes('--only-folders')) {
    await sectionFolders()
    for (const [name, hits] of [...vocabHits]) step(hits.length === 0, `vocabulary (${name}): no deny-listed word${hits.length ? ' ' + JSON.stringify(hits.slice(0, 6)) : ''}`)
    step(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''))
    await browser.close(); console.log(`film-suite-page-live (folders only): ${steps} steps, ${failed ? 'FAILED' : 'all passed'}`); process.exit(failed ? 1 : 0)
  }
  if (process.argv.includes('--only-frame')) {
    await sectionFrame()
    step(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''))
    await browser.close(); console.log(`film-suite-page-live (opening frame only): ${steps} steps, ${failed ? 'FAILED' : 'all passed'}`); process.exit(failed ? 1 : 0)
  }
  if (process.argv.includes('--only-4c3')) {
    await section4c3()
    step(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''))
    await browser.close(); console.log(`film-suite-page-live (4c-3 only): ${steps} steps, ${failed ? 'FAILED' : 'all passed'}`); process.exit(failed ? 1 : 0)
  }
  if (process.argv.includes('--only-4c2')) {
    await section4c2()
    step(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''))
    await browser.close(); console.log(`film-suite-page-live (4c-2 only): ${steps} steps, ${failed ? 'FAILED' : 'all passed'}`); process.exit(failed ? 1 : 0)
  }
  if (process.argv.includes('--only-4c')) {
    await section4c()
    step(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''))
    await browser.close(); console.log(`film-suite-page-live (4c only): ${steps} steps, ${failed ? 'FAILED' : 'all passed'}`); process.exit(failed ? 1 : 0)
  }

  // 21. LAYOUT: the page sized by its CONTAINER, picture first. Hermes' "Open in
  // split" puts the page in a ~500 px pane beside the chat (window 1456x791 ->
  // pane 496x790); the full window is the long-term primary workspace. Every
  // module is measured at every size: text cut at the left/right (by the pane
  // or a clipping box), truncation without a tooltip, the largest empty band
  // inside the module, the work share, the stage height and the thumbnails.
  const LAYOUT_ALL = [
    { tag: 'split496', w: 496, h: 790 }, { tag: 'split420', w: 420, h: 700 }, { tag: 'split560', w: 560, h: 900 },
    { tag: 'page1600', w: 1600, h: 1000, page: true }, { tag: 'page1920', w: 1920, h: 1080, page: true }]
  // LAYOUT_SIZES=split496,page1600 narrows a local run; the gate always runs all.
  const LAYOUT_SIZES = process.env.LAYOUT_SIZES ? LAYOUT_ALL.filter(s => process.env.LAYOUT_SIZES.split(',').includes(s.tag)) : LAYOUT_ALL
  const LAYOUT_WORK = { image: '[data-testid="fim-stage"]', shoot: '[data-testid="fsh-stage"]', music: '[data-testid="fmu-main"] canvas, [data-testid="fmu-empty"]', media: null }
  const LAYOUT_SHARE = { image: '[data-testid="fim-stage"]', shoot: '[data-testid="fsh-stage"]', music: '[data-testid="fmu-main"]', media: '[data-testid="media-grid"]' }
  const layoutMeasure = (mod) => page.evaluate(([work, shareSel, mod]) => {
    const P = document.querySelector('[data-testid="film-suite-page"]'), pr = P.getBoundingClientRect()
    const M = mod === 'media' ? document.querySelector('[data-slot="media"]') : document.querySelector('[data-testid="film-suite-module"]'), mr = M.getBoundingClientRect()
    const vis = e => e.getClientRects().length && !e.closest('[hidden]') && getComputedStyle(e).visibility !== 'hidden'
    const hasText = e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())
    const clipBox = e => { const r = e.getBoundingClientRect(); const b = { l: r.left, t: r.top, r: r.right, b: r.bottom }
      for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const cs = getComputedStyle(p); const q = p.getBoundingClientRect()
        if (cs.overflowX !== 'visible') { b.l = Math.max(b.l, q.left); b.r = Math.min(b.r, q.right) }
        if (cs.overflowY !== 'visible') { b.t = Math.max(b.t, q.top); b.b = Math.min(b.b, q.bottom) } }
      return b }
    const scrollerOf = e => { for (let p = e.parentElement; p && p !== P; p = p.parentElement) { const ox = getComputedStyle(p).overflowX; if (ox === 'auto' || ox === 'scroll') return p } return null }
    const clipped = [], trunc = [], headTrunc = [], small = []
    let minPx = 99
    for (const e of P.querySelectorAll('*')) {
      if (!vis(e) || !hasText(e) || e.closest('style, script, option, select, [data-diagnostic]')) continue
      const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue
      const t = e.textContent.trim().slice(0, 28), cs = getComputedStyle(e), b = clipBox(e)
      if (b.b <= b.t) continue
      if (!scrollerOf(e) && (r.left < b.l - 1 || r.right > b.r + 1)) clipped.push(`${t} [${Math.round(r.left - pr.left)}..${Math.round(r.right - pr.left)}/${Math.round(pr.width)}]`)
      const cut = e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && cs.overflowX !== 'visible' && cs.overflowX !== 'auto' && cs.overflowX !== 'scroll'
      if (cut && !e.closest('[title]')) trunc.push(t)
      if (cut && e.closest('.fsp-head')) headTrunc.push(t)
      if (e.closest('.fsp-head') && r.right > pr.right + 1) headTrunc.push(t + ' (outside)')
      const px = parseFloat(cs.fontSize); minPx = Math.min(minPx, px)
      if (px < __typeFloor && !(px >= 12 && Number(cs.fontWeight) >= 600)) small.push(window.__layoutDebug ? `${String(e.className || e.tagName).slice(0, 40)} ${px}` : `${t} ${px}`)
    }
    // Largest empty band: rows of the module no content covers (text, media,
    // controls, the work surface), each content box cut to what is visible.
    const CONTENT = 'img, canvas, video, svg, input, textarea, select, button, [role="slider"]'
    const MA = mr.width * mr.height
    const painted = e => { const cs = getComputedStyle(e); const r = e.getBoundingClientRect(); if (r.width * r.height > MA * 0.3) return false
      const bg = cs.backgroundColor; return (bg && bg !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(bg)) || parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none' && parseFloat(cs.borderLeftWidth) > 0 }
    const boxes = []
    for (const e of M.querySelectorAll('*')) { if (!vis(e)) continue
      if (hasText(e) || e.matches(CONTENT) || (work && e.matches(work)) || painted(e)) { const b = clipBox(e); if (b.r > b.l && b.b > b.t) boxes.push(b) } }
    // Media: the rows under the last tile are the end of the list (fewer
    // results than room), not a layout gap; they end at the last tile.
    let H = Math.max(0, Math.round(mr.height))
    if (mod === 'media') { const tiles = [...M.querySelectorAll('[data-testid="media-grid"] > li')].filter(vis); if (tiles.length) H = Math.min(H, Math.round(Math.max(...tiles.map(t => t.getBoundingClientRect().bottom)) - mr.top)) }
    const cov = new Uint8Array(H)
    for (const b of boxes) for (let y = Math.max(0, Math.floor(b.t - mr.top)); y < Math.min(H, Math.ceil(b.b - mr.top)); y++) cov[y] = 1
    let gap = 0, gapAt = 0, run = 0
    for (let y = 0; y < H; y++) { if (cov[y]) run = 0; else { run += 1; if (run > gap) { gap = run; gapAt = y - run + 1 } } }
    // C13 void: the largest empty rectangle on a 10 px grid.
    const G = 10, cols = Math.ceil(mr.width / G), rows = Math.ceil(mr.height / G), hist = new Array(cols).fill(0)
    const grid = Array.from({ length: rows }, () => new Uint8Array(cols))
    for (const b of boxes) for (let y = Math.max(0, Math.floor((b.t - mr.top) / G)); y < Math.min(rows, Math.ceil((b.b - mr.top) / G)); y++) for (let x = Math.max(0, Math.floor((b.l - mr.left) / G)); x < Math.min(cols, Math.ceil((b.r - mr.left) / G)); x++) grid[y][x] = 1
    let voidA = 0, voidWH = [0, 0]
    for (let y = 0; y < rows; y++) { for (let x = 0; x < cols; x++) hist[x] = grid[y][x] ? 0 : hist[x] + 1
      const st = []; for (let x = 0; x <= cols; x++) { const hh = x < cols ? hist[x] : 0; let s = x
        while (st.length && st[st.length - 1][1] >= hh) { const [sx, sh] = st.pop(); const a = sh * (x - sx); if (a > voidA) { voidA = a; voidWH = [(x - sx) * G, sh * G] } s = sx }
        st.push([s, hh]) } }
    const share = shareSel && document.querySelector(shareSel), sr = share && vis(share) ? share.getBoundingClientRect() : null
    const res = document.querySelector('[data-slot="image"]:not([hidden]) [data-testid="image-result"]'), rr = res ? res.getBoundingClientRect() : null
    const ctl = document.querySelector('[data-slot="image"]:not([hidden]) [data-testid="fim-controls"]'), cr = ctl ? ctl.getBoundingClientRect() : null
    const th = [...document.querySelectorAll('[data-testid="media-col-frame"]')].find(vis), tr = th ? th.getBoundingClientRect() : null
    const fim = document.querySelector('[data-slot="image"]:not([hidden]) [data-testid="fim"]')
    return { pane: [Math.round(pr.width), Math.round(pr.height)], module: [Math.round(mr.width), Math.round(mr.height)], hscroll: P.scrollWidth > P.clientWidth + 1,
      clipped: clipped.slice(0, 6), nClipped: clipped.length, trunc: trunc.slice(0, 6), headTrunc: headTrunc.slice(0, 6), small: window.__layoutDebug ? [...new Set(small)] : small.slice(0, 8), nSmall: small.length, minPx,
      gap, gapAt: Math.round(gapAt), voidWH, share: sr ? Math.round((sr.width * sr.height) / (mr.width * mr.height) * 100) : null,
      stageH: rr ? Math.round(rr.height) : null, stagePct: rr ? Math.round(rr.height / pr.height * 100) : null, stageW: rr ? Math.round(rr.width) : null,
      ctlSide: cr && sr ? cr.left >= sr.right - 1 : null, thumb: tr ? [Math.round(tr.width), Math.round(tr.height)] : null,
      headH: Math.round(document.querySelector('.fsp-head').getBoundingClientRect().height), state: fim ? (fim.classList.contains('is-empty') ? 'empty' : 'picture') : null,
      parts: Object.fromEntries([['jobs', '[data-testid="film-suite-jobs"]'], ['strip', '[data-testid="media-column"]'], ['tb', '[data-slot="image"]:not([hidden]) .fim-toolbar'], ['cap', '[data-slot="image"]:not([hidden]) [data-testid="fim-caption"]'], ['ctl', '[data-slot="image"]:not([hidden]) [data-testid="fim-controls"]'], ['stage', '[data-slot="image"]:not([hidden]) [data-testid="fim-stage"]']].map(([k, s]) => { const x = document.querySelector(s); return [k, x && vis(x) ? Math.round(x.getBoundingClientRect().height) : 0] })) }
  }, [LAYOUT_WORK[mod], LAYOUT_SHARE[mod], mod])
  const sectionLayout = require('./page-live/layout.cjs')(PL)
  // 22. R1 FRAME (workstation rebuild): structure, one style per component,
  // selected-state contrast, zoom readout = computed scale, pan, every palette
  // entry runs, Kept in the dock, Use in Shoot, no "opening frame" in Image.
  // Screenshots r1-{1920,1600,split}-{generate,results,vary,kept-dock,palette}.
  const sectionR1 = require('./page-live/r1.cjs')(PL)

  // 23. R1.5 + R2 (Part A): resizable/collapsible panes, model file choice,
  // pictures per run + format, results grid. Screenshots r2-{1920,1600,split}-{resize,model-file,batch-grid}.
  // WP1 job truth. The backend reconciles an owned "running" image row with
  // ComfyUI on the Jobs-list call (tests/backend/test_image_job_truth.py);
  // here the page must drop a ghost the moment the list says so, and the
  // Image pane's Stop must reach the cancel route.
  const sectionJT = require('./page-live/jt.cjs')(PL)

  const sectionR2A = require('./page-live/r2a.cjs')(PL)

  // WP4: seed after each run (Fixed / Increment / Decrement / Random, ComfyUI
  // control_after_generate) and W × H always editable with swap and aspect lock.
  const sectionSeed = require('./page-live/seed.cjs')(PL)
  // Lane panel: the Generate tab control panel (sections, size, seed, styles, LoRA).
  const sectionPanel = require('./page-live/panel.cjs')(PL)

  // 24. R2 part B: live step preview like KJNodes' Model Preview Override.
  // A fake /image/preview/live feeds one step per poll; the canvas shows the
  // frames in order, the line matches, the graphs have N points, the final
  // picture replaces the preview. Screenshots r2-{1920,1600,split}-live-preview.
  const sectionR2B = require('./page-live/r2b.cjs')(PL)
  // 25. R2d: the take keeps its diffusion steps (Info: graphs + scrubber, the
  // canvas shows the chosen step), and the last live frame stays on the canvas
  // until the final picture has decoded (sampled every 30 ms). Screenshots r2d-*.
  const sectionR2D = require('./page-live/r2d.cjs')(PL)
  // ---- R3 part B: object selection via mask jobs (fake /image/mask-job) ----
  const sectionR3B = require('./page-live/r3b.cjs')(PL)
  // ---- Selection parity (the selection parity plan): every built row measured ----
  const sectionR3P = require('./page-live/r3p.cjs')(PL)
  // ---- Edit > Light: develop render, history and agent actions (page-live/dev.cjs) ----
  const sectionDev = require('./page-live/dev.cjs')(PL)
  // ---- Edit > Adjust: targeted adjustment on Tone Curve / Color Mixer, Mixer All (page-live/tat.cjs) ----
  const sectionTat = require('./page-live/tat.cjs')(PL)
  // ---- Edit History across a restart, presets (lane history; page-live/hist.cjs) ----
  const sectionHist = require('./page-live/hist.cjs')(PL)
  // ---- Edit > Masks: list, shapes on the canvas, local sliders, agent (page-live/mask.cjs) ----
  const sectionMask = require('./page-live/mask.cjs')(PL)
  // ---- Edit > Masks lane B: brush, range masks, pins, overlay modes, handles (page-live/maskb.cjs) ----
  const sectionMaskB = require('./page-live/maskb.cjs')(PL)
  // ---- Edit > Generative: fake /image/edit*, layers under develop, variants, agent (page-live/gen.cjs) ----
  const sectionGen = require('./page-live/gen.cjs')(PL)
  // ---- Edit > Generative, lane generative: Remove background, stale layers, references (page-live/genb.cjs) ----
  const sectionGenB = require('./page-live/genb.cjs')(PL)
  // ---- Edit > Crop: frame, aspects, cover, agent (page-live/crop.cjs) ----
  const sectionCrop = require('./page-live/crop.cjs')(PL)
  // ---- Edit > Generative > Relight stage 1b: lights, colour, shadows, background (page-live/relight.cjs) ----
  const sectionRelight = require('./page-live/relight.cjs')(PL)
  // ---- Edit > Crop P3b: straighten, rotate, flip, W/H, crop everywhere, Outpaint by drag (page-live/cropb.cjs) ----
  const sectionCropB = require('./page-live/cropb.cjs')(PL)
  // ---- Edit selection: tools keep the edit mode, selection agent actions with pixel parity (page-live/sel.cjs) ----
  const sectionSel = require('./page-live/sel.cjs')(PL)
  // ---- Edit > Adjust (lane adjust): Grading 3-Way view, grading polish, Auto tone, WB presets (page-live/adj.cjs) ----
  const sectionAdj = require('./page-live/adj.cjs')(PL)
  // ---- Edit > Adjust > Detail (lane nr): noise reduction on the GPU, exact while dragging, agent parity (page-live/nr.cjs) ----
  const sectionNr = require('./page-live/nr.cjs')(PL)
  // ---- Edit, lane composite: AI edits work on what the artist sees (page-live/comp.cjs) ----
  const sectionComp = require('./page-live/comp.cjs')(PL)
  // ---- R3: picture document + selection (spec: the interaction spec) ----
  const sectionR3 = require('./page-live/r3.cjs')(PL)
  // Part B canvas navigation: zoom around the cursor (Alt / Ctrl+wheel), wheel pan,
  // zoom presets, shortcuts, Navigator; Generate, a picture from a batch grid, and Edit.
  const sectionCanvas = require('./page-live/canvas.cjs')(PL)
  // Lane canvas: Generate tab canvas and app (hand, rail, minimap, full view, Recent, dock, caption, Starred).
  const sectionCanvasB = require('./page-live/canvasb.cjs')(PL)
  // Lane compare: Compare view (two-up / wipe slider, linked zoom, swap) and Survey view (N-up), agent compare / survey.
  const sectionCmp = require('./page-live/compare.cjs')(PL)
  // Lane keys: one command palette (Hermes'), canvas zoom keys that leave the app's chords alone, focus scope.
  const sectionImageKeys = require('./page-live/image-keys.cjs')(PL)
  if (process.argv.includes('--only-r3')) {
    await sectionR3()
    for (const [name, hits] of [...vocabHits]) step(hits.length === 0, `vocabulary (${name}): no deny-listed word${hits.length ? ' ' + JSON.stringify(hits.slice(0, 6)) : ''}`)
    step(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''))
    await browser.close(); console.log(`film-suite-page-live (r3 only): ${steps} steps, ${failed ? 'FAILED' : 'all passed'}`); process.exit(failed ? 1 : 0)
  }
  if (process.argv.includes('--only-r2')) {
    await sectionR2A()
    if (typeof sectionR2B === 'function') await sectionR2B()
    await sectionR2D()
    for (const [name, hits] of [...vocabHits]) step(hits.length === 0, `vocabulary (${name}): no deny-listed word${hits.length ? ' ' + JSON.stringify(hits.slice(0, 6)) : ''}`)
    step(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''))
    await browser.close(); console.log(`film-suite-page-live (r2 only): ${steps} steps, ${failed ? 'FAILED' : 'all passed'}`); process.exit(failed ? 1 : 0)
  }
  if (process.argv.includes('--only-r1')) {
    await sectionR1()
    for (const [name, hits] of [...vocabHits]) step(hits.length === 0, `vocabulary (${name}): no deny-listed word${hits.length ? ' ' + JSON.stringify(hits.slice(0, 6)) : ''}`)
    step(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''))
    await browser.close(); console.log(`film-suite-page-live (r1 only): ${steps} steps, ${failed ? 'FAILED' : 'all passed'}`); process.exit(failed ? 1 : 0)
  }
  if (process.argv.includes('--only-layout')) {
    await sectionLayout()
    step(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''))
    await browser.close(); console.log(`film-suite-page-live (layout only): ${steps} steps, ${failed ? 'FAILED' : 'all passed'}`); process.exit(failed ? 1 : 0)
  }

  // --only <names>: run just those sections (comma list, e.g. --only 4c,Wan). The
  // core walk-through and the whole-run gates are skipped; a full run stays the release gate.
  const timed = async (name, fn) => { const t = Date.now(); await scoped(name, fn); console.log(`section ${name}: ${((Date.now() - t) / 1000).toFixed(1)} s`) }
  if (CORE) await timed('core', require('./page-live/core.cjs')(PL))

  // 28. Project start screen (retargeted from the old modal dialog: the chooser
  // is now the page's own first view, inside the plugin area, never over Hermes).
  // Before a decision ONLY the start screen renders (no header, tabs, jobs or
  // module); the header project name returns to it; Esc / Back return to the
  // current project; a persisted project re-opens without showing "No project".
  const sectionChooser = require('./page-live/chooser.cjs')(PL)

  // 13. Shoot Keyframes / Continue a clip (step 4c)
  if (want('4c')) await timed('4c', section4c)
  // 14. Music timing-map editing in the page module (step 4c part 2)
  if (want('4c2')) await timed('4c2', section4c2)
  // 15. Shoot More (step 4c part 3)
  if (want('4c3')) await timed('4c3', section4c3)
  // 16. Use as opening frame (Image -> Shoot)
  if (want('Frame')) await timed('Frame', sectionFrame)
  // 17. Media -> Your folders (step 4d)
  if (want('Folders')) await timed('Folders', sectionFolders)
  if (want('PrjLoose')) await timed('PrjLoose', sectionPrjLoose)
  if (want('PrjRef')) await timed('PrjRef', sectionPrjRef)
  if (want('P5cFrame')) await timed('P5cFrame', sectionP5cFrame)
  if (want('P5dFrame')) await timed('P5dFrame', sectionP5dFrame)
  if (want('P5eFrame')) await timed('P5eFrame', sectionP5eFrame)
  // 18. LOAD: huge folders (4,000 stub files)
  if (want('Load')) await timed('Load', sectionLoad)
  // 19. Your folders on old and new backends (thumbs, probe, truncation, source switch)
  if (want('Media2')) await timed('Media2', sectionMedia2)
  if (want('Music')) await timed('Music', sectionMusic)
  if (want('Media3')) await timed('Media3', sectionMedia3)
  if (want('MediaSound')) await timed('MediaSound', sectionMediaSound)
  if (want('AudioCreate')) await timed('AudioCreate', sectionAudioCreate)
  if (want('AudioEdit')) await timed('AudioEdit', sectionAudioEdit)
  if (want('AudioStems')) await timed('AudioStems', sectionAudioStems)
  if (want('AudioEffects')) await timed('AudioEffects', sectionAudioEffects)
  if (want('AudioEditTabs')) await timed('AudioEditTabs', sectionAudioEditTabs)
  if (want('MusicMap')) await timed('MusicMap', sectionMusicMap)
  if (want('W10Audio')) await timed('W10Audio', sectionW10Audio)
  if (want('P12Audio')) await timed('P12Audio', sectionP12Audio)
  if (want('P13Project')) await timed('P13Project', sectionP13Project)
  if (want('InOut')) await timed('InOut', require('./page-live/inout.cjs')(PL))
  if (want('MusicLive')) await timed('MusicLive', require('./page-live/music-live.cjs')(PL)) // P3S-10 Audio: publish on change, ack after publish
  if (want('Analyse')) await timed('Analyse', require('./page-live/analyse.cjs')(PL)) // lane fs-inout: one IN/OUT sign (E17)
  if (want('MediaControl')) await timed('MediaControl', sectionMediaControl)
  // 20. Add to film (kept Image picture -> project film, accepted routes)
  if (want('Film')) await timed('Film', sectionFilm)
  // 22. R1 frame: structure, one style per component, zoom, palette, Kept dock, Use in Shoot
  if (want('R1')) await timed('R1', sectionR1)
  // 23. R1.5 + R2: panes, model file, batch grid (+ live preview when present)
  if (want('R2A')) await timed('R2A', sectionR2A)
  if (want('R2B') && typeof sectionR2B === 'function') await scoped('R2B', sectionR2B)
  if (want('R2A') || want('Seed')) await scoped('Seed', sectionSeed)
  if (want('R2D')) await timed('R2D', sectionR2D)
  // 23b. WP1 job truth: ghost rows leave after one jobs poll; Stop calls cancel
  if (want('JT')) await timed('JT', sectionJT)
  // 26. R3 picture document + selection (+ mask jobs when present)
  // R3 and Dev share the picture set-up; a full run (no --only) runs both parts in one pass.
  if (!ONLY) await timed('R3', () => sectionR3('both'))
  else {
    if (want('R3')) await timed('R3', () => sectionR3('selection'))
    if (want('Dev')) await timed('Dev', () => sectionR3('develop'))
    if (want('Tat')) await timed('Tat', () => sectionR3('tat'))
    if (want('Hist')) await timed('Hist', () => sectionR3('hist'))
    if (want('Relight')) await timed('Relight', () => sectionR3('relight'))
    if (want('Mask')) await timed('Mask', () => sectionR3('masks'))
    if (want('MaskB')) await timed('MaskB', () => sectionR3('maskb'))
    if (want('Gen')) await timed('Gen', () => sectionR3('generative'))
    if (want('GenB')) await timed('GenB', () => sectionR3('genb'))
    if (want('Crop')) await timed('Crop', () => sectionR3('crop'))
    if (want('CropB')) await timed('CropB', () => sectionR3('cropb'))
    if (want('Sel')) await timed('Sel', () => sectionR3('sel'))
    if (want('Adj')) await timed('Adj', () => sectionR3('adj'))
    if (want('Nr')) await timed('Nr', () => sectionR3('nr'))
    if (want('Comp')) await timed('Comp', () => sectionR3('comp'))
    if (want('Box')) await timed('Box', () => sectionR3('box')) // lane w3-image: Image Box (page-live/box.cjs)
    if (want('ImgOut')) await timed('ImgOut', () => sectionR3('imgout')) // lane w3-image: Upscale + Export (page-live/imgout.cjs)
    if (want('W11Image')) await timed('W11Image', () => sectionR3('w11image')) // lane w11-image: export = screen, popovers close on Esc (page-live/image-fixes.cjs)
  }
  // 26b. Part B canvas navigation: wheel zoom / pan, presets, keys, Navigator
  if (want('Canvas')) await timed('Canvas', sectionCanvas)
  if (want('CanvasB')) await timed('CanvasB', sectionCanvasB)
  if (want('ImageKeys')) await timed('ImageKeys', sectionImageKeys)
  if (want('Entry')) await timed('Entry', require('./page-live/entry.cjs')(PL)) // lane entry: Edit stays Edit when a picture is opened
  if (want('Cmp')) await timed('Cmp', sectionCmp)
  // 27. Wan 3.0 on GMI Cloud: catalog-driven settings and media, Use in Shoot -> References, submit shape
  if (want('Wan')) await timed('Wan', sectionWan)
  if (want('H3')) await timed('H3', sectionH3)
  if (want('KF')) await timed('KF', require('./page-live/kf.cjs')(PL)) // lane fs-kf: the keyframe track (R-12)
  if (want('H3S')) await timed('H3S', require('./page-live/h3s.cjs')(PL)) // lane fs-h3aud: H3 sound in Shoot
  if (want('ShootContinue')) await timed('ShootContinue', require('./page-live/shoot-continue.cjs')(PL)) // lane fs-obvb: extend / prepend / bridge a take
  if (want('ShootPlace')) await timed('ShootPlace', require('./page-live/shoot-place.cjs')(PL)) // lane fs-obvb: a continuation take into the cut at its parent's join
  if (want('Video')) await timed('Video', require('./page-live/video.cjs')(PL)) // lane w3-video: the Video page to the boards E12/E11/E10
  if (want('VideoE12')) await timed('VideoE12', require('./page-live/video-e12.cjs')(PL)) // lane w4-video: Frame -> Keyframe, Add to cut, History, FLUX Mode, band
  if (want('W10Video')) await timed('W10Video', require('./page-live/video-page-boards.cjs')(PL)) // lane w10-video: Video page to E12/E10/E11 (Model/Mode, sections, under the viewer, footer, polish)
  if (want('W11Video')) await timed('W11Video', require('./page-live/video-fixes.cjs')(PL)) // lane w11-video: P1 Video bugs (paid default, output folder, H3 picture/prompt, agent write)
  if (want('P5Vid')) await timed('P5Vid', require('./page-live/p5-vid.cjs')(PL)) // lane p5-vid: Video runs local only (VID-020)
  if (want('P5bVid')) await timed('P5bVid', require('./page-live/p5b-vid.cjs')(PL)) // lane p5b-vid: one Mode switch, no status prose, no "Shoot" (VID-058/016/056/054)
  if (want('W12ShootCut')) await timed('W12ShootCut', require('./page-live/shoot-to-cut.cjs')(PL)) // lane w12-o-shoot-cut: Video/Cut/Deliver optics (M-115, M-116, M-92, M-96), Continue never paid (M-203)
  if (want('Chain')) await timed('Chain', require('./page-live/chain.cjs')(PL)) // lane w9-chain-ui: guide + marks on the keyframe track, Refine, Shoot again, camera line, Use in cut
  if (want('Review')) await timed('Review', require('./page-live/review.cjs')(PL)) // lane w5-review: Take A/B (one clock, blind, decisions, notes)
  if (want('DeliverQc')) await timed('DeliverQc', require('./page-live/deliver-qc.cjs')(PL)) // lane w5-review: file QC of the written movie in Deliver
  if (want('TakeSync')) await timed('TakeSync', require('./page-live/take-sync.cjs')(PL)) // lane w6-scene: the Sync row in the Video Take tab
  if (want('Tl')) await timed('Tl', sectionTl)
  if (want('TlEdit')) await timed('TlEdit', sectionTlEdit)
  if (want('TlDeliver')) await timed('TlDeliver', sectionTlDeliver)
  if (want('TlPro')) await timed('TlPro', sectionTlPro)
  if (want('TlSpeed')) await timed('TlSpeed', sectionTlSpeed)
  if (want('TlHand')) await timed('TlHand', sectionTlHand)
  if (want('TlFoot')) await timed('TlFoot', sectionTlFoot)
  if (want('TlSound')) await timed('TlSound', sectionTlSound)
  if (want('TlDuck')) await timed('TlDuck', sectionTlDuck)
  if (want('TlCut')) await timed('TlCut', sectionTlCut)
  if (want('TlCutDel')) await timed('TlCutDel', sectionTlCutDel)
  if (want('W10Cut')) await timed('W10Cut', sectionW10Cut)
  if (want('W11Cut')) await timed('W11Cut', sectionW11Cut)
  if (want('W14Cut')) await timed('W14Cut', sectionW14Cut)
  // 21. LAYOUT: split pane (496/420/560) and full window (1600/1920), all four modules
  if (want('Layout')) await timed('Layout', sectionLayout)
  if (want('Panel')) await timed('Panel', sectionPanel)
  // 28. Project start screen (the page's own first view)
  if (want('Chooser')) await timed('Chooser', sectionChooser)
  // 29. WP10: action bar without layout jump (A1), Recent opens in Image (A6)
  if (want('WP10')) await timed('WP10', require('./page-live/wp10.cjs')(PL))
  if (want('Import')) await timed('Import', require('./page-live/import.cjs')(PL))
  if (want('ImageSavedJobs')) await timed('ImageSavedJobs', require('./page-live/image-saved-jobs.cjs')(PL))
  if (want('ImageKeep')) await timed('ImageKeep', require('./page-live/image-keep.cjs')(PL)) // lane img-persist: Image edits kept with the project
  if (want('EngineReasons')) await timed('EngineReasons', require('./page-live/engine-reasons.cjs')(PL)) // w39-p2-tester2: one true reason (no engine, missing files), never "in place" over a missing file
  if (want('ImageModels')) await timed('ImageModels', require('./page-live/image-models.cjs')(PL)) // lane img-models: only what rendered is offered
  if (want('ImageOptics')) await timed('ImageOptics', require('./page-live/image-optics.cjs')(PL)) // lane w12-o-shared: Hermes selection look, text tiers, section heads, narrow inspector
  if (want('ImageGpt')) await timed('ImageGpt', require('./page-live/image-gpt.cjs')(PL)) // lane w6-gptimage: GPT Image (ChatGPT (Codex) subscription) with a fake provider
  if (want('ImageMatrix')) await timed('ImageMatrix', require('./page-live/image-matrix.cjs')(PL)) // lane w4-image: Image measured at 5 sizes, light and dark
  if (want('W10Image')) await timed('W10Image', require('./page-live/image-page-boards.cjs')(PL)) // lane w10-image: Image (Create, Edit + Box) to the board E19 / G1
  if (want('MediaColumn')) await timed('MediaColumn', require('./page-live/media-column.cjs')(PL)) // lane w2-shell: the G1 Media column on Image, Video, Cut, Audio + the 496 drawer
  if (want('Settings')) await timed('Settings', require('./page-live/settings.cjs')(PL)) // lane w41-settings: Continuo's page in Hermes Settings > Plugins
  for (const [n, f] of [['FrameBar', 'frame-bar'], ['Start', 'start'], ['Jobs', 'jobs'], ['ScriptShell', 'script-shell']]) if (want(n)) await timed(n, require('./page-live/' + f + '.cjs')(PL)) // lane w1-frame: want('FrameBar') want('Start') want('Jobs') want('ScriptShell')
  if (want('WindowControls')) await timed('WindowControls', require('./page-live/window-controls.cjs')(PL)) // lane 1.2.6 (issue #18): nothing of Continuo under Hermes' self-drawn window buttons; classic unchanged
  if (want('WindowControlsOverlays')) await timed('WindowControlsOverlays', require('./page-live/window-controls-overlays.cjs')(PL)) // Media library + large view under the window buttons; no second room under Hermes' own band (Hermes 2026.8429)
  if (want('ScriptWrite')) await timed('ScriptWrite', require('./page-live/script-write.cjs')(PL)) // lane w2-script: the Script page Write on the editor core
  if (want('ScriptShots')) await timed('ScriptShots', require('./page-live/script-shots.cjs')(PL)) // lane w5-script: shots at the margin, + Frame
  if (want('W10Shared')) await timed('W10Shared', require('./page-live/shared-parts.cjs')(PL)) // lane w10-shared: vocabulary, counters, prose, pictures, AA, running card, Start mosaic
  if (want('StartBridge')) await timed('StartBridge', require('./page-live/start-bridge.cjs')(PL)) // FRM-028: Hermes sees and drives Start before any project decision
  if (want('W11Shell')) await timed('W11Shell', require('./page-live/shell-a.cjs')(PL)) // lane w11-shell: project chip/Start never locked when idle, Media library, failed jobs, agent bridge idle
  if (want('W12Frame')) await timed('W12Frame', require('./page-live/frame-open.cjs')(PL)) // lane w12-o-frame: frame bar, Start, Media library + column, Jobs to the wave-12 optics rules (section 9 A)
  if (want('W41Safe')) await timed('W41Safe', require('./page-live/files-safe.cjs')(PL)) // lane w41-safe: files and folders (MED-102 grant reports, MED-101, VID-173/174/175)
  if (want('ScriptBoard')) await timed('ScriptBoard', require('./page-live/script-board.cjs')(PL)) // lane w10-script: Script to board E21 (strip, top bar, Scene | History, Shots, Lines)
  if (want('ScriptTruth')) await timed('ScriptTruth', require('./page-live/script-truth.cjs')(PL)) // lane p5b-scr: title, toolbar + View menu, one page engine Letter/A4 (editor = PDF = Hermes)
  if (want('P5cScript')) await timed('P5cScript', require('./page-live/p5c-script.cjs')(PL)) // lane p5c-scr: Script Write to ship standard (toolbar, preamble, sheet, list, strip)
  if (want('P5dScript')) await timed('P5dScript', require('./page-live/p5d-script.cjs')(PL)) // lane p5d-scr: Script Write at every width (sheet sweep, numbers, strip, inspector, acts, bar)
  if (want('P5dMedia')) await timed('P5dMedia', require('./page-live/p5d-media.cjs')(PL)) // lane p5d-med: folder files in the column, poster frames, library toolbar, one count, sound opens in Audio
  if (want('P5eCut')) await timed('P5eCut', require('./page-live/p5e-cut.cjs')(PL)) // lane p5e-cut: Cut + Deliver to ship level (icon tool row + More, head, Deliver presets + facts)
  if (want('SplitTwo')) await timed('SplitTwo', require('./page-live/split-two.cjs')(PL)) // lane p3fix-sc: two suite instances in one document (main + split), no React #185
  if (want('P5eVideo')) await timed('P5eVideo', require('./page-live/p5e-video.cjs')(PL)) // lane p5e-vid: Video page calm viewer, icon transport, lanes with content, keyframe slots, no More, fact line
  if (want('P6Cut')) await timed('P6Cut', require('./page-live/p6-cut.cjs')(PL)) // lane p6-cut: F5, End = timeline end, black tail, filmstrip + waveform, tools walked
  if (want('P8Cut')) await timed('P8Cut', require('./page-live/p8-cut.cjs')(PL)) // lane p8-cut: Range: picture is an action that names the black, clip body (CUT-102/103)
  if (want('P6Name')) await timed('P6Name', require('./page-live/p6-name.cjs')(PL)) // lane p6-name: one naming rule (Jobs row name, Project settings File names, rename, relative folders)
  if (want('P7Jobs')) await timed('P7Jobs', require('./page-live/p7-jobs.cjs')(PL)) // lane p7-jobs: cancelled is not failed, one name per job, Image run without a stray bar
  if (want('P6Video')) await timed('P6Video', require('./page-live/p6-video.cjs')(PL)) // lane p6-vid: F3 end to end (folder pictures on the keyframe lane, refusal at the drop spot, one time notation, Continue inline, Generate x N)
  if (want('P7Cut')) await timed('P7Cut', require('./page-live/p7-cut.cjs')(PL)) // lane p7-cut: F5 gaps (Cut opens readable, tools re-walked, takes keep their shot, Deliver named by the rule)
  if (want('P7Video')) await timed('P7Video', require('./page-live/p7-video.cjs')(PL)) // lane p7-vid: F3 gaps (transport length, Hermes keyframes on the open page, Continue names take + frame, Keep by tile, x N)
  if (want('P8Video')) await timed('P8Video', require('./page-live/p8-video.cjs')(PL)) // lane p8-vid: F3 closes (saves never conflict with themselves, Continue takes the shown take, one end notation)
  if (want('P9Video')) await timed('P9Video', require('./page-live/p9-video.cjs')(PL)) // lane p9-vid: OUT refused before Generate (one window rule), the source slot shows its take, no slot prose
  if (want('P10Video')) await timed('P10Video', require('./page-live/p10-video.cjs')(PL)) // lane p10-vid: prompt survives a reload, Use in Shoot -> H3 keyframe 1
  if (want('P9Cut')) await timed('P9Cut', require('./page-live/p9-cut.cjs')(PL)) // lane p9-cut: body-high picture at every tile width, Deliver blocks what it cannot render, Writes shows the rule name
  if (want('P10Image')) await timed('P10Image', require('./page-live/p10-image.cjs')(PL)) // lane p10-img: Strength in Generative (defaults per operation, disabled with the reason, request + layer + Hermes)
  if (want('P11Media')) await timed('P11Media', require('./page-live/p11-media.cjs')(PL)) // lane p11-med: a folder picture never disconnects Hermes (path-free ref), opens on Image by hand and by Hermes
  if (want('P11Image')) await timed('P11Image', require('./page-live/p11-image.cjs')(PL)) // lane p11-img: Replace defaults to 100 % (page + Hermes)
  if (want('P13Image')) await timed('P13Image', require('./page-live/p13-image.cjs')(PL)) // lane p13-img: Image prompt + Edit draft survive a page switch and a renderer reload (GEM-043)
  if (want('P13bImage')) await timed('P13bImage', require('./page-live/p13b-image.cjs')(PL)) // lane p13b-img: a Hermes Replace reaches its layer on a picture with an unknown older layer
  if (want('P12Video')) await timed('P12Video', require('./page-live/p12-video.cjs')(PL)) // lane p12-vid: A/B keys per MAI (Shift 12, F flicker, loop reset, Enter verdict kept after reload), Continue IN poster, H3 official sizes
  if (want('P13Video')) await timed('P13Video', require('./page-live/p13-video.cjs')(PL)) // lane p13-vid: IN window says IN, GEM-058 words, hints focus the field, A/B icons/timecode/portrait
  if (want('P13bVideo')) await timed('P13bVideo', require('./page-live/p13b-video.cjs')(PL)) // lane p13b-vid: reopen and live-follow Hermes' saved state (VID-062), take strip whole with posters
  if (want('P12Script')) await timed('P12Script', require('./page-live/p12-script.cjs')(PL)) // lane p12-scr: element-flow table, strip by page length + multi-move, toolbar = E21, scene numbers 3A
  if (want('P13Script')) await timed('P13Script', require('./page-live/p13-script.cjs')(PL)) // lane p13-scr: characters recognised + highlighted, In this scene, Hermes did in Script
  if (want('P13bScript')) await timed('P13bScript', require('./page-live/p13b-script.cjs')(PL)) // lane p13b-scr: the H mark on the scene Hermes changed, the Hermes line width sweep
  if (want('W14Script')) await timed('W14Script', require('./page-live/script-a.cjs')(PL)) // lane w14-scr: Hermes' changes reviewed in the sheet (SCR-071), History H1, panels, bar
  if (want('W15Script')) await timed('W15Script', require('./page-live/script-b.cjs')(PL)) // lane w15-scr: Hermes stays Hermes (SCR-072), ✕/✓ never covers text (SCR-074), Script panels (GEM-087), Script bar (GEM-084)
  if (want('W16Scr')) await timed('W16Scr', require('./page-live/script-c.cjs')(PL)) // lane w16-scr: Script inspector on the Tafel 4 blocks (GEM-088), History row (GEM-086)
  if (want('P12Jobs')) await timed('P12Jobs', require('./page-live/p12-jobs.cjs')(PL)) // lane p12-shl: each failure names its code and offers one remedy; one job vocabulary in Jobs + Media
  if (want('P12Media')) await timed('P12Media', require('./page-live/p12-media.cjs')(PL)) // lane p12-med: a moved project's Media counts every file; a mark survives a 409 and a reload, Hermes marks show live
  if (want('P13Media')) await timed('P13Media', require('./page-live/p13-media.cjs')(PL)) // lane p13-med: Keep on a copied take's tile = the Take tab's Keep; Use as reference names one reference
  if (want('P13bMedia')) await timed('P13bMedia', require('./page-live/p13b-media.cjs')(PL)) // lane p13b-med: an unplugged approved folder shows offline in Your folders, its files no read error
  if (want('P12Cut')) await timed('P12Cut', require('./page-live/p12-cut.cjs')(PL)) // lane p12-cut: Deliver shows the cut read-only (one strip, one offline line), no silent fps rounding, the queue survives a restart
  if (want('P13Cut')) await timed('P13Cut', require('./page-live/p13-cut.cjs')(PL)) // lane p13-cut: Deliver holds still at OUT, the Duck key reads on in both themes, Cut and Deliver without a project
  if (want('P13bCut')) await timed('P13bCut', require('./page-live/p13b-cut.cjs')(PL)) // lane p13b-cut: Deliver fit with a pad, the Duck key lit in both themes, the width sweep
  if (want('P13Audio')) await timed('P13Audio', require('./page-live/p13-audio.cjs')(PL)) // lane p13-aud: Bar 1 by B and the meter (by hand and Hermes) re-resolve the bars and survive a reload; the tempo shows a number
  if (want('P13bAudio')) await timed('P13bAudio', require('./page-live/p13b-audio.cjs')(PL)) // lane p13b-aud: the artist's meter and bars are what toolbar, header, counts and events say; the engine select decides the analysis shown
  if (want('W14Dlv')) await timed('W14Dlv', require('./page-live/deliver-standards.cjs')(PL)) // lane w14-dlv: one job per click (GEM-066), Deliver panels (GEM-087)
  if (want('W16Dlv')) await timed('W16Dlv', require('./page-live/deliver-board.cjs')(PL)) // lane w16-dlv: Deliver without preset tiles + CUT-005 checklist (CUT-087/005), Tafel 4c blocks (GEM-088), one job state word (CUT-070)
  if (want('W14Img')) await timed('W14Img', require('./page-live/image-a.cjs')(PL)) // lane w14-img: Image makes and keeps, never assigns; seed truth; keep/rate; styles in the prompt; bar, empty Edit, Create at 496
  if (want('W15Img')) await timed('W15Img', require('./page-live/image-b.cjs')(PL)) // lane w15-img: Image bar (doc name, Undo/Redo icons), empty Edit, Create at 496, + Frame context line
  if (want('W16Img')) await timed('W16Img', require('./page-live/image-c.cjs')(PL)) // lane w16-img: Image zoom off without a picture, 496 count chip, project name ellipsis
  if (want('W16Tv')) await timed('W16Tv', require('./page-live/audio-edit-tv.cjs')(PL)) // lane w16-tv: Audio Edit work surface after Tafel 2 (bar 36, tool row 36, overview, ruler m:ss + Bars lane, head 88, Lanes menu, transport 36)
  if (want('W17Ainsp')) await timed('W17Ainsp', require('./page-live/audio-inspector.cjs')(PL)) // lane w17-ainsp: Audio inspector on the Tafel 4 grammar after Tafel 2 (Song · History, hide ✕ / Ctrl+[ / set_inspector, sections, footer)
  if (want('W17Aedit')) await timed('W17Aedit', require('./page-live/audio-edit-surface.cjs')(PL)) // lane w17-aedit: Audio Edit on a song-a-shaped song: grid thinned on the narrowest interval, lane area fills the column, one bar count, one separator
  if (want('W18Aedit')) await timed('W18Aedit', require('./page-live/audio-edit-board.cjs')(PL)) // lane w18-aedit: Audio Edit as board 2a on the real song-a.mp3 / song B maps: Bars lane, one grid, named parts, header, Key, Analysis, Length
  if (want('W14Rules')) await timed('W14Rules', require('./page-live/shell-rules.cjs')(PL)) // lane w14-shell: one measured rule check for every page (status prose, disabled without reason, navigation-only buttons) -> $TMPDIR/rules.json
  if (want('W14Shell')) await timed('W14Shell', require('./page-live/shell-b.cjs')(PL)) // lane w14-shell: one count (Start = Media), one job name, Continuo findable, Start + lightbox polish
  if (want('DesignGallery')) await timed('DesignGallery', require('./page-live/design-gallery.cjs')(PL)) // lane w15-ui: every DESIGN.md block in every state (Tafel 4 inspector grammar measured), the grammar probe of today's inspectors
  if (want('W16Cut')) await timed('W16Cut', require('./page-live/cut-inspector.cjs')(PL)) // lane w16-cut: the Cut inspector on the Tafel 4 blocks (clip, audio, sound, nothing selected, History edges)
  if (want('W15Shell')) await timed('W15Shell', require('./page-live/shell-c.cjs')(PL)) // lane w15-shell: Continuo findable (FRM-009), Start centred (FRM-039), lightbox ghost icons (MED-051), project name (FRM-041)
  if (want('W16Ui')) await timed('W16Ui', require('./page-live/ui-polish.cjs')(PL)) // lane w16-ui: lightbox arrows and action icons >= 3:1 at rest and >= 28 px, icon row flush with the meta line (MED-055)
  if (want('W17Acre')) await timed('W17Acre', require('./page-live/audio-create-music.cjs')(PL)) // lane w17-acre: Audio Create for music after Tafel 2d (model groups, controls from the target, take lanes, transport, YuE2 notes)
  if (want('Ace129')) await timed('Ace129', require('./page-live/audio-create-ace129.cjs')(PL)) // a fourth music target drawn from its own controls (caption, take texts score + plan, sampling groups with reset, ceiling hint), hand = agent body
  if (want('AudioStop')) await timed('AudioStop', require('./page-live/audio-create-voice.cjs')(PL, true))
  if (want('W18Acre')) await timed('W18Acre', require('./page-live/audio-create-voice.cjs')(PL)) // lane w18-acre: Audio Create as boards 2c/2d (no-line state, Voice rows, one Generate, YuE2 note fields, Bars/Sections/chords lanes)
  if (want('W17Pcut')) await timed('W17Pcut', require('./page-live/cut-deliver-rows.cjs')(PL)) // lane w17-pcut: one time notation (CUT-120), hide the Cut inspector (CUT-121), Speed + one clip count (CUT-122/124), Writes as a list (CUT-107/115/090/008)
  if (want('W17Pgem')) await timed('W17Pgem', require('./page-live/project-gem.cjs')(PL)) // lane w17-pgem: Script inspector hide at every width (SCR-075), N · M place (SCR-076), disabled ink, footer shadow
  if (want('W18Amapc')) await timed('W18Amapc', require('./page-live/audio-map-parts.cjs')(PL)) // lane w18-amapc: old song maps get their words (the read's words job), part labels, drum density, voice Create empty state
  if (want('W18Amap')) await timed('W18Amap', require('./page-live/audio-map-words.cjs')(PL)) // lane w18-amap: the Words lane (lines and words at their time, a press seeks, no grid through the text), Melody and Words in the Lanes menu
  if (want('W18Amapd')) await timed('W18Amapd', require('./page-live/audio-map-whole-song.cjs')(PL)) // lane w18-amapd: Audio Edit at whole song on song-a / song B: drum envelopes, narrow part chips, words text, line starts
  if (want('W38Session')) await timed('W38Session', require('./page-live/session.cjs')(PL))
  if (want('W39Words')) await timed('W39Words', require('./page-live/hermes-words.cjs')(PL)) // lane w39-words: the Hermes line and History in the editor's words, never a cut word or value
  if (want('W19G1fresh')) await timed('W19G1fresh', require('./page-live/fresh-install.cjs')(PL)) // lane w19-g1fresh: fresh-machine dependency states are a calm status line, not a red alert
  if (want('W19G2rel')) await timed('W19G2rel', require('./page-live/release-gate.cjs')(PL)) // lane w19-g2rel: nothing gets lost, nothing crashes (recent after restart, split crash, image state, per-project drafts)
  if (want('W20Vid')) await timed('W20Vid', require('./page-live/video-chain.cjs')(PL)) // lane w20-vid: the F3 chain on a fresh project (Media picture -> keyframe 1, project output, H3 take, continue, Use in Cut)
  if (want('W20Song')) await timed('W20Song', require('./page-live/song-to-cut.cjs')(PL)) // lane w20-song: song to cut (Use in Cut IN-OUT without analysis, tempo, lyrics lines, drop on V1, Source keys)
  if (want('W20SongCut')) await timed('W20SongCut', require('./page-live/song-cut-fit.cjs')(PL)) // lane w20-song: the Cut side (Source arrows, library drop on V1)
  if (want('CutMusicSource')) await timed('CutMusicSource', require('./page-live/cut-music-source.cjs')(PL))
  if (want('W20Plan')) await timed('W20Plan', require('./page-live/planning-base.cjs')(PL)) // lane w20-plan: planning layer base (shot list, Board, shot details, elements with versions)
  if (want('W20Plan2')) await timed('W20Plan2', require('./page-live/planning-review.cjs')(PL)) // lane w20-plan2: planning polish (Part A) + Previz stage 1 (Part B)
  if (want('W20Plan2B')) await timed('W20Plan2B', require('./page-live/previz-stage1.cjs')(PL)) // lane w20-plan2 Part B: Previz stage 1
  if (want('W49Blockout')) await timed('W49Blockout', require('./page-live/previz-blockout.cjs')(PL)) // VID-214: Previz > More > Use as blockout and script_previz_blockout
  if (want('W21Pv')) await timed('W21Pv', require('./page-live/previz-a.cjs')(PL)) // lane w21-pv: Previz up to board 6a/6b/6c
  if (want('W17Img073')) await timed('W17Img073', require('./page-live/image-enhancer-switch.cjs')(PL)) // lane w17-img073: Enhance prompt is a manual checkbox, off by default in Edit > Generative and Box (IMG-073)
  if (want('W20Dlv')) await timed('W20Dlv', require('./page-live/deliver-queue.cjs')(PL)) // lane w20-dlv: Deliver jobs of every process in the Jobs list (export rows, Stop through export/cancel)
  if (want('W20Img')) await timed('W20Img', require('./page-live/image-d.cjs')(PL)) // lane w20-img: one menu on an Image stage right-click, Select inverse by click (IMG-204, IMG-007)
  if (want('W21Pkg')) await timed('W21Pkg', require('./page-live/package-deps.cjs')(PL)) // lane w21-pkg: Start offers the Sample film on the very first start and opens a copy (BCK-212)
  if (want('W22Pv')) await timed('W22Pv', require('./page-live/previz-b.cjs')(PL)) // lane w22-pv: Previz polish (board 6a) and one ferryman in the Sample film (SCR-078)
  if (want('W22Cut')) await timed('W22Cut', require('./page-live/cut-queue.cjs')(PL)) // lane w22-cut: folder stills in Cut (CUT-177), Start re-checks a returned folder (PRJ-062)
  if (want('W22Dlv')) await timed('W22Dlv', require('./page-live/deliver-polish.cjs')(PL)) // lane w22-dlv: a new Sample film lands on Cut; a missing ffmpeg is named on the tile (BCK-214, BCK-213)
  if (want('W23Vsr')) await timed('W23Vsr', require('./page-live/video-upscale.cjs')(PL)) // lane w23-vsr: Upscale… on the Video page's Take tab, RelayVSR, every setting free (VID-153)
  if (want('W23Bins')) await timed('W23Bins', require('./page-live/cut-bins.cjs')(PL)) // lane w23-bins: cuts as Media items, nested cuts (CUT-180)
  if (want('W23BinsKeys')) await timed('W23BinsKeys', require('./page-live/cut-bins-keys.cjs')(PL)) // lane w23-bins: Media drop on V1 (CUT-027), Source arrows (CUT-076)
  if (want('W23First')) await timed('W23First', require('./page-live/first-publish.cjs')(PL)) // lane w23-first: Hermes' open_project of a new Sample film lands on Cut (BCK-216)
  if (want('W23Img')) await timed('W23Img', require('./page-live/image-e.cjs')(PL)) // lane w23-img: magic wand tool, modifiers, Reselect, Hermes selection ops, Replace size hint + Room for reflection, Box Find… (IMG-007, IMG-010, IMG-129)
  if (want('W23Pvlook')) await timed('W23Pvlook', require('./page-live/previz-look-board.cjs')(PL)) // lane w23-pvlook: Previz look to board 6a (VID-049): light, matte, mannequin, headroom, tags
  if (want('W39Previz')) await timed('W39Previz', require('./page-live/previz-icons.cjs')(PL)) // lane w39-p2-previz: the set kit, set-hidden tags, seats of the set
  if (want('W23Subs')) await timed('W23Subs', require('./page-live/subtitles.cjs')(PL)) // lane w23-subs: subtitle track ST1 (one-click create, hand edits, styles, viewer = burn PNG, Hermes, Deliver SRT/VTT/burn)
  if (want('W24Models')) await timed('W24Models', require('./page-live/image-model-files.cjs')(PL)) // lane w24-models: a missing model never blocks a project; picker marks it, Generate refuses named, history marks the recipe
  if (want('W24Media')) await timed('W24Media', require('./page-live/media-polish.cjs')(PL)) // lane w24-media: cut tiles read as cuts, stills under their clip, Name sort (CUT-180 polish, BCK-216 follow-up)
  if (want('W24Rest')) await timed('W24Rest', require('./page-live/rest-a.cjs')(PL)) // lane w24-rest: HER-016 Hermes add/remove references (Create strip, Box refusal)
  if (want('W24RestPv')) await timed('W24RestPv', require('./page-live/rest-previz.cjs')(PL)) // lane w24-rest: Previz follows the clicked scene (P1)
  if (want('W24RestDlv')) await timed('W24RestDlv', require('./page-live/rest-deliver.cjs')(PL)) // lane w24-rest: Deliver card size + identical repeats folded (CUT-006)
  if (want('W24RestSubs')) await timed('W24RestSubs', require('./page-live/rest-subs.cjs')(PL)) // lane w24-rest: ST1 follows the shown cut (CUT-181)
  if (want('W24RestAudio')) await timed('W24RestAudio', require('./page-live/rest-audio.cjs')(PL)) // lane w24-rest: Audio markers / IN-OUT History + Undo, IN edge press
  if (want('W24RestLinked')) await timed('W24RestLinked', require('./page-live/rest-linked.cjs')(PL)) // lane w24-rest: Cut Linked off keeps the A1 song whole; pressed toggles read
  if (want('W24RestSong')) await timed('W24RestSong', require('./page-live/rest-song.cjs')(PL)) // lane w24-rest: the A1 song (Use in Cut) is the Music lane: Beats snap + Fit to beats
  if (want('W24RestSubsLook')) await timed('W24RestSubsLook', require('./page-live/rest-subslook.cjs')(PL)) // lane w24-rest: subtitles look b-e (cue words, breach said whole, 496 sheet, head)
  if (want('W24Edit')) await timed('W24Edit', require('./page-live/image-edit-a.cjs')(PL)) // lane w24-edit: per-operation edit model list from the matrix (IMG-009), quiet Replace panel
  if (want('W24Edit2')) await timed('W24Edit2', require('./page-live/image-edit-b.cjs')(PL)) // lane w24-edit2: measured-bad models offered with a mark + warning, Restyle in a Sky mask sends the Sky Replacement settings
  if (want('W24RestRefused')) await timed('W24RestRefused', require('./page-live/rest-refused.cjs')(PL)) // lane w24-rest: a request refused before sending is Refused, never a History Generate row or a failed count
  if (want('W24RestVid')) await timed('W24RestVid', require('./page-live/rest-video.cjs')(PL)) // lane w24-rest: VID-030/035 a Hermes take selected in Media plays on the Video page, Take tab shows it
  if (want('W25CutfixOffline')) await timed('W25CutfixOffline', require('./page-live/cut-offline.cjs')(PL)) // lane w25-cutfix: CUT-182 Deliver's check follows offline sources (never all online), refuses offline in range
  if (want('W25CutfixSwitch')) await timed('W25CutfixSwitch', require('./page-live/cut-offline.cjs').switch(PL)) // lane w25-cutfix: CUT-183 Hermes' cut switch is no edit (label only, nothing marked)
  if (want('W25CutfixDupes')) await timed('W25CutfixDupes', require('./page-live/cut-dupes.cjs')(PL)) // lane w25-cutfix: a folder copy of an imported picture (same bytes) is one Media item
  if (want('W25CutfixRefused')) await timed('W25CutfixRefused', require('./page-live/cut-refused.cjs')(PL)) // lane w25-cutfix: a request refused before sending makes no Media tile (Jobs row only)
  if (want('W25CutfixAudioImport')) await timed('W25CutfixAudioImport', require('./page-live/cut-audio-import.cjs')(PL)) // lane w25-cutfix: AUD-150 Import… on Audio asks for a sound; folder sounds list on page show
  if (want('W25CutfixRecentNames')) await timed('W25CutfixRecentNames', require('./page-live/cut-recent.cjs')(PL)) // lane w25-cutfix: PRJ-063 equal Recent names show their folder
  if (want('W25Imgfix')) await timed('W25Imgfix', require('./page-live/image-fixes-b.cjs')(PL)) // lane w25-imgfix: IMG-212 Jobs rows name the run, stale failed; IMG-213 Image History who; Hermes chip words
  if (want('W25Sky')) await timed('W25Sky', require('./page-live/image-sky.cjs')(PL)) // lane w25-sky: Restyle in a Sky mask shows Match light %, sent as options.sky; Hermes parity for haze/reflect
  if (want('W25Audio2')) await timed('W25Audio2', require('./page-live/audio-board2.cjs')(PL)) // lane w25-audio2: Audio board 2 (AUD-067) on song-a.mp3: layout, waveform, meter, Bar.Beat, numbered sections, pickup, M/S, sticky Use in Cut
  if (want('W25Audio2Vid')) await timed('W25Audio2Vid', require('./page-live/audio-board2-video.cjs')(PL)) // lane w25-audio2: VID-154 opening Video on a fresh Sample film writes no keyframes or music selection
  if (want('W26Player')) await timed('W26Player', require('./page-live/player.cjs')(PL)) // lane w26-player: VID-030 the Video viewer shows and plays the stage take (first frame, Play/Space, its own length), also with the keyframe track open
  if (want('W26Jobs')) await timed('W26Jobs', require('./page-live/player-jobs.cjs')(PL)) // lane w26-player: GEM-056 the Jobs popover scrolls to every job (wheel, scrollbar), fits 496-1920 dark + light
  if (want('W26Model')) await timed('W26Model', require('./page-live/player-model.cjs')(PL)) // lane w26-player: HER-089 Hermes set_* write the hand-picked model's visible fields; state.model names it
  if (want('W26Refs')) await timed('W26Refs', require('./page-live/image-references.cjs')(PL)) // lane w26-player: IMG-215 the collapsed References row shows the strip's count
  if (want('W27Model')) await timed('W27Model', require('./page-live/hermes-model.cjs')(PL)) // lane w27-model: HER-013 Hermes chooses the Image model (set_model) as the picker does; Ctrl+K Choose model…
  if (want('W27RowsVid')) await timed('W27RowsVid', require('./page-live/video-rows.cjs')(PL)) // lane w27-rows: VID-154 rest, opening Video on the exact fresh Sample state writes no revision
  if (want('W29Fix2')) await timed('W29Fix2', require('./page-live/fixes-a.cjs')(PL)) // lane w29-fix2: CUT-184 edit notes after Fit to beats / Undo stay visible
  if (want('W30Fix3')) await timed('W30Fix3', require('./page-live/fixes-b.cjs')(PL)) // lane w30-fix3: VID-168 opening Video/Audio writes nothing; Generate approves only real folders
  if (want('W31Fix4')) await timed('W31Fix4', require('./page-live/fixes-c.cjs')(PL)) // lane w31-fix4: IMG-217 Hermes direct jobs on Image
  if (want('W46H3Image')) await timed('W46H3Image', require('./page-live/image-h3.cjs')(PL)) // lane w46-c: IMG-228 MiniMax-H3-Image reference softness line
  if (want('W46Queue')) await timed('W46Queue', require('./page-live/video-queue.cjs')(PL)) // lane w46-a7: VID-172 waiting takes of the backend line in Jobs ("Waiting · N", Stop)
  if (want('W47Line')) await timed('W47Line', require('./page-live/video-generate-line.cjs')(PL)) // lane w47-p2: Generate into the shared take line (receipts "Waiting · N", Cancel from Video, no second queue)
  if (want('W47Publication')) await timed('W47Publication', require('./page-live/overdue-publication.cjs')(PL))
  if (want('W47Authors')) await timed('W47Authors', require('./page-live/image-job-authors.cjs')(PL)) // lane w47-q4 item 1: the pane submits exactly the operation ids the Hermes tool allocated
  if (want('W47Strip')) await timed('W47Strip', require('./page-live/video-take-strip.cjs')(PL)) // lane w47-q4 item 5: the running take tile's word + clock; the house fade at the strip's cut edge
  if (want('VideoTakeDelete')) await timed('VideoTakeDelete', require('./page-live/video-take-delete.cjs')(PL)) // Delete a take from its right-click menu: own files to the OS trash, the take recorded; no other take renumbered
  if (want('W32Fix5')) await timed('W32Fix5', require('./page-live/fixes-d.cjs')(PL)) // lane w32-fix5: IMG-216b P-H3 Edit Steps, AUD-151, GEM-203, GEM-202
  if (want('W39Face')) await timed('W39Face', require('./page-live/decided-notes.cjs')(PL))
  if (want('W39Ms')) await timed('W39Ms', require('./page-live/mute-solo.cjs')(PL)) // lane w39-p2-icons3: one Mute / Solo look on Cut and Audio
  if (want('W34Fix')) await timed('W34Fix', require('./page-live/fixes-e.cjs')(PL)) // lane w34-fix: CUT-200 Writes name holds still, AUD-155 beats not bars, BCK-226 reason, VID-037 refused order
  if (want('W35Ui')) await timed('W35Ui', require('./page-live/review-sheets.cjs')(PL))
  if (want('W35Crit')) await timed('W35Crit', require('./page-live/review-critic.cjs')(PL)) // lane w35-ui items 8+: critic run 2/3 measured defects (critic-terra-2-REPORT.md) // lane w35-ui: review screenshots: Image panel GEM-218/219/220, Video GEM-222/224 VID-171, Cut/Deliver GEM-225 CUT-201, Script GEM-208/214, Home/Audio GEM-213/216
  if (want('W36Audio')) await timed('W36Audio', require('./page-live/audio-cut-seam.cjs')(PL)) // lane w36-audio: a placed song is analysed by itself (Fit to beats); a Media sound click opens it in Audio Edit
  if (want('W36Media')) await timed('W36Media', require('./page-live/media-library.cjs')(PL)) // lane w36-media: the Media library redesign (GEM-232: one count, location once, one toolbar row, inspector only with a selection, video length, middle-cut names, nothing over Hermes)
  if (want('LateTakeThumb')) await timed('LateTakeThumb', () => require('./page-live/media-library.cjs')(PL)({ lateThumb: true }))
  if (want('W39Video')) await timed('W39Video', require('./page-live/video-circles.cjs')(PL)) // lane w39-p2-video: Take panel action grid, the player's transport in Cut's language
  if (want('DesignGate')) await timed('DesignGate', require('./page-live/design-gate.cjs')(PL)) // lane w33-design: the design gate GEM-205 (DESIGN.md 13 lines + GEM-207 Hermes mark), every inventory page 1456/496 dark+light, 3 samples over 1.5 s
  // 30. Weg A1 push: requests per minute, old backend vs event mode, hidden modules, fallback
  const sectionPush = require('./page-live/push.cjs')(PL)
  if (want('push')) await timed('push', sectionPush)

  // 8. Empty state
  if (CORE) {
  section = 'Empty'
  await page.setViewportSize({ width: 1600, height: 1000 })
  await install('empty')
  // w2-shell: the Media column replaces the filmstrip; same honest empty state.
  // p0-fix item 2: the empty well has no text, so it has no height: wait for it to exist, then prove it stays empty and the column says nothing.
  await page.waitForSelector('[data-testid="media-col-empty"]', { state: 'attached' })
  // w33-design (DESIGN.md Shared components 11, approved Q6 A): the quiet well holds one button naming the next step
  // (Import…) and no other text; still no "Nothing here yet" and no instruction sentence.
  const emptyCol = await page.evaluate(() => { const e = document.querySelector('[data-testid="media-col-empty"]'), c = e.closest('[data-testid="film-suite-media"]') || e.parentElement; const btns = [...e.querySelectorAll('button')]; return { text: e.textContent, buttons: btns.map(b => b.textContent), col: c ? c.innerText.replace(/\s+/g, ' ').trim() : null } })
  step(emptyCol.buttons.length === 1 && emptyCol.buttons[0] === 'Import…' && emptyCol.text === 'Import…' && !/nothing here|drop |choose/i.test(emptyCol.col || ''), `Media column empty = a quiet empty well with one Import… button, no "Nothing here yet" and no instruction (p0-fix item 2, DESIGN.md Shared components 11) ${JSON.stringify(emptyCol)}`)
  if (!(await page.locator('[data-testid="film-suite-jobs"]').count())) await page.click('[data-testid="film-suite-jobs-toggle"]')
  await page.waitForSelector('[data-testid="film-suite-jobs-empty"]', { timeout: 5000 }).catch(() => {})
  // lane w14-shell (GEM-001): the empty state is an empty list (data-count 0), no status sentence ("No jobs yet").
  step(await page.locator('[data-testid="film-suite-jobs-empty"][data-count="0"]').count() === 1 && (await page.textContent('[data-testid="film-suite-jobs-empty"]')).trim() === '' && (await page.textContent('[data-testid="film-suite-jobs-toggle"]')).trim() === 'Jobs', 'jobs panel and indicator have an empty state (an empty list, no sentence)')
  await page.click('[data-seg="image"]')
  await page.waitForTimeout(300)
  await shot('page-empty-wide')
  await page.click('[data-testid="film-suite-media-tab"]')
  await page.waitForSelector('[data-testid="media-empty"]', { timeout: 4000 }).catch(() => {})
  // Design change w35-ui item 7 (not a weakened check): since w33-design (GEM-201 point 11) the empty detail is the shared
  // EmptyWell with ONE named step, "Add folder…"; no item action. The old count 0 was red since then; the button was blank.
  // Design change w36-media (GEM-232 "the inspector only with a selection", GEM-217): no detail without an item; the
  // empty grid is the one EmptyWell naming its step (Import…); Add folder… is the sidebar's last row.
  const mdBtns = await page.evaluate(() => [...document.querySelectorAll('[data-testid="media-empty"] button')].map(b => b.textContent.trim()))
  const noDetail = await page.locator('[data-testid="film-suite-media"] [data-testid="media-detail"], [data-testid="film-suite-media"] [data-testid="media-inspector"]').count() === 0
  step(noDetail && mdBtns.length === 1 && mdBtns[0] === 'Import…' && await page.locator('[data-testid="film-suite-media"] [data-testid="media-add-folder"]').count() === 1, `Media has an honest empty state and no item actions without an item: one well button naming its step ${JSON.stringify({ mdBtns, noDetail })}`)
  }

  // Vocabulary gate: one step per captured state (C7/C23), then the name-identity step (C21).
  section = 'Vocabulary'
  for (const [name, hits] of [...vocabHits].sort((a, b) => a[0].localeCompare(b[0]))) {
    step(hits.length === 0, `vocabulary (${name}): no deny-listed word in visible text, title, aria-label or placeholder${hits.length ? ' ' + JSON.stringify(hits.slice(0, 6)) : ''}`,
      { id: `state:${name}`, reason: 'deny-listed words', observed: { count: hits.length, sample: hits.slice(0, 6) } })
  }
  if (CORE) step(vocabHits.size >= 40, `the vocabulary gate scanned every captured state (${vocabHits.size})`,
    { id: 'coverage', reason: 'fewer than 40 captured states', observed: vocabHits.size })
  const idBad = [...takeIdentity].filter(([, v]) => v.bad.length)
  const idMulti = [...takeIdentity].reduce((n, [, v]) => n + v.multi, 0)
  section = 'C21'
  if (CORE) step(idBad.length === 0 && idMulti > 0, `C21 name identity: every job seen on more than one surface carries the same "Take N" and shows it (${idMulti} multi-surface sightings)${idBad.length ? ' ' + JSON.stringify(idBad.slice(0, 4)) : ''}`,
    { id: 'take-name', reason: 'inconsistent or missing multi-surface names', observed: { idMulti, bad: idBad.slice(0, 4) } })
  if (reactWarnings.size) console.log('note: React dev warnings (not failed): ' + [...reactWarnings].join(' | '))
  section = 'Errors'
  step(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''),
    { id: 'page-errors', reason: 'page errors', observed: errors.slice(0, 3) })
  await browser.close()
  console.log(`film-suite-page-live: ${steps} steps, ${failed ? 'FAILED' : 'all passed'}`)
  report?.({ event: 'finish', job: evidenceJob, steps, exit: Number(failed) })
  process.exit(failed ? 1 : 0)
})().catch(e => {
  report?.({ event: 'abort', job: evidenceJob, reason: String(e) })
  console.error(e); process.exit(1)
})
