// Image picker: load a model's missing files, all of them or one by one. With ComfyUI on this computer the backend
// fetches each file from its pinned source into a folder the engine reads (the dialog names it) and puts it in place
// only with the size and sha256 on record; with ComfyUI on another computer that computer's ComfyUI-Manager fetches it
// and only the size is compared. This page sends a family id and file keys, never an address (/models/download/start).
// One read answers everything: /models/download (the downloads) and with plan=1 per family the missing files, each with
// size, licence and whether Continuo can load it, else why. The downloads live in the backend, so a reload of the page
// finds them again; while one runs the page reads every 2 s and, once a file arrived, reads the model lists again so
// the model can be picked.
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@hermes/plugin-sdk";
import { rest } from "../../shared/api/runtime.js";
import { useCallback, useEffect, useRef, useState } from "../../shared/util/react.js";
import { FwButton } from "../../shared/ui/primitives/slider.js";
import { FW_TOKENS } from "../../shared/ui/theme.js";
import { jsx, jsxs } from "react/jsx-runtime";

const MODEL_DL_POLL_MS = 2000
const MODEL_DL_ACTIVE = new Set(['waiting', 'running'])
// Sizes in the unit of the whole: GB from 1 GB, MB from 1 MB, else KB; a count "a of b" takes the unit of b.
const modelDlUnit = bytes => (bytes >= 1e9 ? [1e9, 'GB', 1] : bytes >= 1e6 ? [1e6, 'MB', 0] : [1e3, 'KB', 0])
const modelDlNumber = (bytes, total) => { const [div, , digits] = modelDlUnit(Number(total) || 0); return (Math.max(0, Number(bytes) || 0) / div).toFixed(digits) }
const modelDlGb = bytes => `${modelDlNumber(bytes, bytes)} ${modelDlUnit(Number(bytes) || 0)[1]}`
const modelDlOf = (done, total) => `${modelDlNumber(done, total)} of ${modelDlGb(total)}`
const modelDlActive = task => Boolean(task && MODEL_DL_ACTIVE.has(task.state))
const modelDlFailure = error => {
  const text = String((error && error.message) || error || '')
  const m = /^\d{3}: ([\s\S]*)$/.exec(text)
  try { const body = error && error.body ? error.body : m ? JSON.parse(m[1]) : null; if (body && body.error && body.error.message) return body.error.message } catch { /* not JSON */ }
  return 'The download state could not be read'
}

/** The downloads of the engine in use: always the downloads, the per-family plan once asked for. */
function useModelDownloads(onArrived) {
  const [plan, setPlan] = useState(null)
  const [tasks, setTasks] = useState({})
  const [issue, setIssue] = useState('')
  const [busy, setBusy] = useState(false)
  const doneRef = useRef(null)
  const activeRef = useRef(new Set())
  const arrivedRef = useRef(onArrived)
  arrivedRef.current = onArrived
  const take = useCallback((answer, withPlan) => {
    if (!answer || typeof answer !== 'object') return false
    const next = answer.tasks && typeof answer.tasks === 'object' ? answer.tasks : {}
    const done = Object.keys(next).filter(key => next[key].state === 'done')
    const fresh = doneRef.current && done.some(key => !doneRef.current.has(key))
    doneRef.current = new Set(done)
    // A download through the ComfyUI-Manager that ended (loaded, failed, stopped) can change what the engine has: the
    // plan is read again, so a part it left behind on another computer shows as the fact it is.
    const active = Object.keys(next).filter(key => modelDlActive(next[key]))
    const ended = [...activeRef.current].some(key => !active.includes(key) && next[key] && next[key].how === 'manager')
    activeRef.current = new Set(active)
    setTasks(next)
    if (withPlan) setPlan(answer)
    else setPlan(current => (current ? { ...current, engine: answer.engine || current.engine } : current))
    if (fresh && arrivedRef.current) arrivedRef.current()
    return fresh || ended
  }, [])
  const read = useCallback(async withPlan => {
    try {
      const answer = await rest(`/models/download${withPlan ? '?plan=1' : ''}`, { method: 'GET', timeoutMs: 45_000 })
      setIssue('')
      if (take(answer, withPlan) && !withPlan) await read(true)
    } catch (error) { setIssue(modelDlFailure(error)) }
  }, [take])
  useEffect(() => { void read(false) }, [read])
  const active = Object.values(tasks).some(modelDlActive)
  useEffect(() => {
    if (!active) return undefined
    const timer = setTimeout(() => { if (document.visibilityState !== 'hidden') void read(false); else setTasks(t => ({ ...t })) }, MODEL_DL_POLL_MS)
    return () => clearTimeout(timer)
  }, [active, tasks, read])
  const send = useCallback(async (path, body) => {
    setBusy(true)
    try {
      const answer = await rest(path, { method: 'POST', body, timeoutMs: 60_000 })
      setIssue('')
      take(answer, false)
    } catch (error) { setIssue(modelDlFailure(error)) } finally { setBusy(false) }
    void read(true)
  }, [take, read])
  return {
    plan, tasks, issue, busy,
    loadPlan: () => read(true),
    start: (family, files) => send('/models/download/start', { family, files }),
    stop: files => send('/models/download/stop', { files })
  }
}

/** What one family row shows: its missing files with their download, what Continuo can load, size and progress. */
function familyDownload(downloads, familyId) {
  const plan = downloads.plan
  const entry = plan && plan.families ? plan.families[familyId] : null
  if (!entry) return null
  const files = (entry.missing || []).map(key => ({ key, ...(plan.files[key] || {}), task: downloads.tasks[key] || null }))
  const active = files.filter(file => modelDlActive(file.task))
  // A file the plan names as missing is loadable, also one loaded earlier and since moved or deleted.
  const loadable = files.filter(file => file.can && !modelDlActive(file.task))
  const byHand = files.filter(file => !file.can)
  const sum = list => list.reduce((total, file) => total + (Number(file.bytes) || 0), 0)
  const offReason = byHand.length ? byHand[0].why.text : 'Nothing to load'
  return {
    files, active, loadable, byHand, bytes: sum(loadable), runBytes: sum(active),
    runDone: active.reduce((total, file) => total + Math.min(Number(file.task.done_bytes) || 0, Number(file.bytes) || 0), 0),
    off: loadable.length || active.length ? '' : offReason,
    nodes: Array.isArray(entry.nodes_missing) ? entry.nodes_missing : [],
    unsourced: entry.unsourced || [],
    on: plan.engine && plan.engine.on ? plan.engine.on : '',
    check: plan.check || ''
  }
}

const modelDlPct = (done, total) => (total > 0 ? Math.floor((done / total) * 100) : 0)

/** The row's button in "Not available": Download with the size, or the progress while it loads. */
function ModelDownloadButton({ info, familyLabel, onOpen }) {
  if (!info) return null
  const running = info.active.length > 0
  const label = running ? `Downloading ${modelDlPct(info.runDone, info.runBytes)} %` : info.bytes > 0 ? `Download ${modelDlGb(info.bytes)}` : 'Download'
  const where = info.on === 'this computer' ? 'on this computer' : info.on ? `on ${info.on}` : ''
  return jsx(FwButton, { variant: 'secondary', className: 'fim-model-dl', 'data-testid': 'fim-model-dl', 'data-state': running ? 'running' : info.off ? 'off' : 'ready',
    disabled: Boolean(info.off), disabledReason: info.off ? `Download · ${info.off}` : '', title: running ? `${familyLabel} · ${label}` : `Download ${familyLabel} ${where}`.trim(),
    onClick: event => { event.stopPropagation(); onOpen() }, children: label })
}

function modelDlFileState(file) {
  const task = file.task
  if (task && task.state === 'waiting') return 'Waiting'
  if (task && task.state === 'running') {
    const shown = task.checking_bytes != null ? `Checking what is on disk · ${modelDlOf(task.checking_bytes, file.bytes)}` : modelDlOf(task.done_bytes, file.bytes)
    return `${task.engine_answers === false ? 'Engine not answering · ' : ''}${shown}`
  }
  if (task && task.state === 'failed') return `Failed · ${task.reason || 'The download failed'}`
  // Through the Manager the file is on another computer, whose disk Continuo does not read: the reason, not bytes on disk.
  if (task && task.state === 'stopped') return task.how === 'manager' ? `Stopped${task.reason ? ` · ${task.reason}` : ''}` : `Stopped · ${modelDlOf(task.done_bytes, file.bytes)} on disk`
  if (!file.can) return file.why.text
  return file.part_bytes ? `Missing · ${modelDlOf(file.part_bytes, file.bytes)} on disk` : 'Missing'
}

const modelDlOneLabel = file => (file.part_bytes || (file.task && file.task.state !== 'done' && file.task.how !== 'manager' && Number(file.task.done_bytes) > 0) ? 'Resume'
  : file.task && (file.task.state === 'failed' || (file.task.state === 'stopped' && file.task.how === 'manager')) ? 'Retry' : 'Download')

/** Confirm, then follow: the files, their size, licence and where they go; one file or all; progress, stop, failure. */
function ModelDownloadDialog({ familyId, familyLabel, downloads, onClose }) {
  const info = familyDownload(downloads, familyId)
  const finished = Object.entries(downloads.tasks).filter(([, task]) => task.family === familyId && task.state === 'done')
  if (!info && !finished.length) return null
  const files = info ? info.files : []
  const active = info ? info.active : []
  const loadable = info ? info.loadable : []
  const where = !info || !info.on ? '' : info.on === 'this computer' ? 'on this computer' : `on ${info.on}`
  const count = loadable.length + active.length
  const meta = [count ? `${count} ${count === 1 ? 'file' : 'files'}` : '', count ? modelDlGb(info.bytes + info.runBytes) : '', where].filter(Boolean).join(' · ')
  const row = file => jsxs('li', { className: 'fmd-file', 'data-testid': 'fim-dl-file', 'data-key': file.key, 'data-state': file.task ? file.task.state : file.can ? 'missing' : 'by_hand', children: [
    jsxs('div', { className: 'fmd-line', children: [
      jsx('span', { className: 'fmd-name', title: `${file.folder}/${file.name}`, children: file.name }, 'n'),
      jsx('span', { className: 'fmd-size', children: modelDlGb(file.bytes) }, 's')
    ] }, 'l'),
    file.into ? jsx('div', { className: 'fmd-line fmd-meta', children: jsx('span', { className: 'fmd-into', 'data-testid': 'fim-dl-into', children: `Into ${file.into}` }) }, 'into') : null,
    jsxs('div', { className: 'fmd-line fmd-meta', children: [
      jsx('span', { className: 'fmd-lic', title: `Licence of the weights: ${file.license || 'not on record'}`, children: file.license || 'Licence not on record' }, 'lic'),
      jsx('span', { className: 'fmd-state', 'data-testid': 'fim-dl-file-state', children: modelDlFileState(file) }, 'st'),
      file.can && !modelDlActive(file.task)
        ? jsx(FwButton, { variant: 'secondary', className: 'fmd-one', 'data-testid': 'fim-dl-one', disabled: downloads.busy, title: `Download ${file.name}`,
          onClick: () => downloads.start(familyId, [file.key]), children: modelDlOneLabel(file) }, 'one') : null,
      !file.can && file.url
        ? jsx(FwButton, { icon: 'link', 'data-testid': 'fim-dl-copy-link', 'aria-label': 'Copy download address', title: 'Copy download address', onClick: () => { try { navigator.clipboard.writeText(file.url) } catch { /* clipboard refused */ } } }, 'c') : null
    ] }, 'm'),
    file.task && file.task.state === 'running'
      ? jsx('div', { className: 'fmd-bar', role: 'progressbar', 'aria-label': `${file.name} progress`, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': modelDlPct(file.task.done_bytes, file.bytes), children: jsx('i', { style: { width: `${modelDlPct(file.task.done_bytes, file.bytes)}%` } }) }, 'b') : null
  ] }, file.key)
  const startReason = !info ? 'Nothing to load' : info.off
  const checkNote = !info ? '' : info.check === 'sha256' ? 'Each file is put in place only with the size and sha256 on record'
    : info.check === 'size' && info.on ? `Continuo compares each file’s size on ${info.on}; the sha256 cannot be read there` : ''
  const managerNote = active.some(file => file.task.how === 'manager') ? 'A file the Manager has started loads to its end there; Stop keeps the next files from being sent' : ''
  return jsx(Dialog, { open: true, onOpenChange: next => { if (!next) onClose() }, children:
    jsxs(DialogContent, { className: 'fmd', 'data-testid': 'fim-dl-dialog', 'data-family': familyId, fitContent: true, children: [
      jsx(DialogHeader, { children: jsx(DialogTitle, { children: `Download ${familyLabel}` }) }, 'h'),
      jsx('p', { className: 'fmd-where', 'data-testid': 'fim-dl-where', children: meta }, 'w'),
      files.some(file => file.can) ? jsx('ul', { className: 'fmd-files', children: files.filter(file => file.can).map(row) }, 'f') : null,
      info && info.byHand.length ? jsxs('div', { className: 'fmd-hand', 'data-testid': 'fim-dl-hand', children: [
        jsx('p', { className: 'fmd-sub', children: 'By hand' }, 't'),
        jsx('ul', { className: 'fmd-files', children: info.byHand.map(row) }, 'l')
      ] }, 'hand') : null,
      info && info.unsourced.length ? jsx('p', { className: 'fmd-note', 'data-testid': 'fim-dl-unsourced', children: `No source on record: ${info.unsourced.join(', ')}` }, 'u') : null,
      info && info.nodes.length ? jsx('p', { className: 'fmd-note', 'data-testid': 'fim-dl-nodes', children: `Still missing on the engine: the nodes ${info.nodes.join(', ')}; they come with a node package installed on that computer` }, 'n') : null,
      finished.length && !active.length ? jsx('p', { className: 'fmd-note', 'data-testid': 'fim-dl-done', children: [`${finished.length} ${finished.length === 1 ? 'file' : 'files'} loaded`, ...(finished.some(([, task]) => task.checked === 'size') ? ['size matches'] : []), ...finished.filter(([, task]) => task.leftover).map(([, task]) => `${task.leftover} stayed in the folder`)].join(' · ') }, 'd') : null,
      downloads.issue ? jsx('p', { className: 'fmd-note is-err', role: 'alert', 'data-testid': 'fim-dl-issue', children: downloads.issue }, 'i') : null,
      checkNote ? jsx('p', { className: 'fmd-note', 'data-testid': 'fim-dl-check', children: checkNote }, 'c') : null,
      managerNote ? jsx('p', { className: 'fmd-note', 'data-testid': 'fim-dl-manager', children: managerNote }, 'mg') : null,
      jsxs(DialogFooter, { children: [
        active.length ? jsx(FwButton, { variant: 'secondary', 'data-testid': 'fim-dl-stop', disabled: downloads.busy, onClick: () => downloads.stop(active.map(file => file.key)), children: 'Stop' }, 's') : null,
        jsx(FwButton, { variant: active.length || !loadable.length ? 'primary' : 'secondary', 'data-testid': 'fim-dl-close', onClick: onClose, children: active.length || finished.length || files.some(file => file.task) ? 'Close' : 'Cancel' }, 'x'),
        active.length || !loadable.length ? null : jsx(FwButton, { variant: 'primary', 'data-testid': 'fim-dl-start', disabled: Boolean(startReason) || downloads.busy, disabledReason: startReason ? `Download · ${startReason}` : downloads.busy ? 'Download · Starting' : '',
          onClick: () => downloads.start(familyId, loadable.map(file => file.key)), children: `Download ${modelDlGb(info.bytes)}` }, 'go')
      ] }, 'foot')
    ] }) })
}

const MODEL_DOWNLOAD_CSS = `
.fw .fim-model-row{display:flex;align-items:center;gap:6px;min-width:0}
.fw .fim-model-row > .fim-model-opt{flex:1 1 auto}
.fw .fim-model-dl{flex:none;height:var(--fw-ctl-h-sm);font-variant-numeric:tabular-nums}
[data-slot="dialog-content"].fmd{width:min(560px,95vw);max-width:95vw}
.fmd{${FW_TOKENS};--fmd-meter:4px;display:flex;flex-direction:column;gap:8px;font-size:var(--fw-fs,.75rem)}
.fmd-where,.fmd-note,.fmd-sub{margin:0;color:var(--fw-t3)}
.fmd-sub{font-weight:600;color:var(--fw-t2)}
.fmd-note.is-err{color:var(--fw-err)}
.fmd-files{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;max-height:min(360px,50vh);overflow:auto}
.fmd-file{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border-radius:var(--fw-r1);background:var(--fw-s2)}
.fmd-line{display:flex;align-items:center;gap:8px;min-width:0}
.fmd-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--fw-t1)}
.fmd-size{flex:none;font-variant-numeric:tabular-nums;color:var(--fw-t2)}
.fmd-meta{color:var(--fw-t3);font-size:var(--fw-fs-meta,.6875rem)}
.fmd-lic{flex:none;max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fmd-state{flex:1 1 auto;min-width:0;font-variant-numeric:tabular-nums}
.fmd-into{min-width:0;overflow-wrap:anywhere}
.fmd-line > .fw-btn{flex:none}
.fmd-line > .fmd-one{height:var(--fw-ctl-h-sm)}
.fmd-file[data-state=failed] .fmd-state{color:var(--fw-err)}
.fmd-bar{height:var(--fmd-meter);border-radius:var(--fw-r0);background:var(--fw-track);overflow:hidden}
.fmd-bar > i{display:block;height:100%;background:var(--fw-t2)}
`

export { MODEL_DOWNLOAD_CSS, ModelDownloadButton, ModelDownloadDialog, familyDownload, useModelDownloads };
