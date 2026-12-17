// Migrated declarations: original text and comments preserved.
import { FailureDetails, JOB_MODULE_LABEL, copyJobError, filmSuiteFirstSeen, jobDisplayLabel, plainFailure, useNow } from "../../page/jobs/film-suite-path.js";
import { failureLine, failureRemedy, jobState } from "../../shared/jobs/job-state.js";
import { requestJobRemedy } from "../../page/frame/frame-jobs.js";
import { elapsedClock, shootTakeOf } from "../../shared/api/jobs/normalize-status.js";
import { $mediaProbes, $shootMediaFolders, $shootTakeLabels } from "../../shared/api/state.js";
import { storageGet, storageSet } from "../../shared/api/storage.js";
import { fimNumberText } from "../../shared/ui/primitives/slider.js";
import { basename, parentPath } from "../../shared/util/paths/is-url.js";
import { canRequestFolder } from "../../shared/api/sdk-doors.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "../../shared/util/react.js";
import { shootEntryReplayable } from "../../shoot/classic/shoot-entry-replayable.js";
import { shootMediaApi, shootRetryApi, shootWorkState } from "../../shoot/workbench.js";
import { FilmSuiteThumb, MEDIA_FILTER_KEY, MEDIA_SIZES, MEDIA_SIZE_KEY, MediaDetail, mediaSettingRows, mediaTileLine } from "../feed/normalize-media-item.js";
import { MEDIA_FILE_PAGE, MediaFilePreview, MediaFileThumb, MediaFolderBar, MediaFolderConfirm, mediaFileOf, mediaFileSeconds } from "../files/media-file-of.js";
import { ItemMenu, SHOT_PICKER_CSS } from "../column/media-shot-picker.js";
import { MediaCompare, useMediaKeep } from "../lightbox/media-compare.js";
import { useMediaLibrary } from "../feed/media-library.js";
import { markKeyChanges, mediaTileBadges, useMediaMarks, withMarks, writeMediaMarks } from "../feed/media-marks.js";
import { MEDIA_FACET_CSS, sortItems } from "./media-facets.js";
import { LIBRARY_CSS, LibraryBar, LibraryLoupe, LibraryPlaceSelect, LibrarySidebar, LibraryStrip, readLibraryView, storeLibraryView } from "./media-library-parts.js";
import { MEDIA_NAME_CSS } from "./media-name.js";
import { LIBRARY_TILE_CSS, LibraryListHead, LibraryRow, LibrarySkeleton, LibraryTile } from "./media-library-tile.js";
import { fileTileLine, humanWhen } from "../column/human-when.js";
import { mediaCounts } from "../column/media-counts.js";
import { FwButton } from "../../shared/ui/primitives/slider.js"; import { FwIcon } from "../../shared/ui/icons.js";
import { FileInspector, LIBRARY_INSPECTOR_CSS, ResultInspector } from "./media-library-inspector.js";
import { InspectorFrame, InspectorHead } from "../../shared/ui/components/inspector.js";
import { EmptyWell } from "../../shared/ui/components/empty-well.js";
import { MEDIA_TYPES } from "../column/media-column-model.js";
import { FW_CSS, FW_TOKENS } from "../../shared/ui/theme.js";
import { JOB_BINS } from "../column/media-column-model.js";
import { $cutSourceRequest } from "../../timeline/view/timeline-source-request.js";
import { DropVeil, useFileDrop } from "./media-drop.js";
import { MEDIA_MARKS_CSS, MediaMarksBar } from "./media-marks-bar.js";
import { cn, useValue } from "@hermes/plugin-sdk";
import { canRevealPath } from "../../shared/api/runtime.js";
import { jsx, jsxs } from "react/jsx-runtime";
import { Spinner } from "../../shared/ui/components/workstation.js";
import { cutSourceOf, isTakeId } from "../../timeline/ops/timeline-take-ids.js";
import { ADD_CUT_CSS, AddToCut, FOOTAGE_DRAG, JOB_REASON, fileCutSource, placeWords } from "../../timeline/view/timeline-add.js";
import { SOUND_CSS, SoundFileDetail, SoundPlay, generatedSoundPath, soundKeyChanges, soundLine, soundMarkItem, soundSeconds, stopSound, toggleSound, useSoundPlaying } from "./media-sound.js";
import { fileMatches, openSoundOnAudio } from "./media-sound-tile.js";
import { CONTROL_CSS, useControl } from "../control/media-control.js";
import { MEDIA_OFFLINE_CSS, isOffline, onlyOfflineErrors, useOfflineRoots } from "../files/media-offline.js";
import { ControlPanel, hasLayer, layerCount } from "../control/control-panel.js";
import { CONTROL_FILTER_CSS, ControlFilter, readLayerFilter, storeLayerFilter } from "../control/control-filter.js";
import { useItemMenuHost } from "../column/media-reference.js";
import { IMPORT_EXTENSIONS, importPicture } from "../../image/import/import-api.js";
import { pickPaths } from "../../shared/util/paths/is-url.js";
import { $mediaFeedStale } from "../../shared/api/state.js";


// The library's server view: the shared state as the /media/feed fields (the backend pages and counts
// it); bins the feed cannot ask for (cut, imported, ...) are applied here on top.
const libraryFeedView = (col, types) => ({
  kind: types.length === 1 ? types[0] : 'all',
  mark: col.view.bin === 'kept' ? 'kept' : col.view.bin === 'rejected' ? 'rejected' : col.view.minRating ? 'rated' : 'any',
  minRating: col.view.minRating || 3, query: col.view.query || '', sort: col.view.sort
})
// A length as Lightroom / Resolve badge it: m:ss (0:04, 1:32), h:mm:ss over an hour.
const jobType = job => (job.module === 'image' ? 'image' : job.module === 'voice' ? 'audio' : 'video')

// Job tiles in one total order, independent of the order the jobs list and the window's own
// jobs (export, analysis) arrive in: running, queued, failed; a failure already sent again after
// the others; failures newest first by jobTileAt; ties by module:jobId. Without the last key two
// failures with the same (or no) time kept their arrival order, which varied under load.
const JOB_TILE_ORDER = { running: 0, queued: 1, failed: 2 }
const jobTileAt = job => job.finishedAt || job.createdAt || 0
const jobTileKey = job => job.module + ':' + job.jobId
function compareJobTiles(x, y) {
  return JOB_TILE_ORDER[x.state] - JOB_TILE_ORDER[y.state]
    || (x.state === 'failed' ? (Number(Boolean(x.resentBy)) - Number(Boolean(y.resentBy))) || jobTileAt(y) - jobTileAt(x) : 0)
    || (jobTileKey(x) < jobTileKey(y) ? -1 : jobTileKey(x) > jobTileKey(y) ? 1 : 0)
}

function FilmSuiteMedia({ col, ownerScope, feed, jobs = [], focus, backLabel, scopeText, onBack, onUseSettings, onOpenShoot, onOpenLarge, onUseShootSettings, onJobsChanged, narrow, openingFrame = null, onOpenFile = null, onFile = null, onWakeShoot = null, cutPick = null, onAddToCut = null, onOpenInImage = null, onAssignShot = null }) {
  const takeLabels = useValue($shootTakeLabels)
  // Lane p13-med (P3 f6): a right click in the library opens Continuo's item menu, never Chromium's.
  const itemMenu = useItemMenuHost(ownerScope, onOpenLarge ? id => onOpenLarge(id, null, document.activeElement) : null, () => gridRef.current)
  // “Your folders” is a source (files on this PC), stored where the old one-chip filter was.
  const [filter, setFilterState] = useState(() => (storageGet(MEDIA_FILTER_KEY, 'all') === 'files' ? 'files' : 'all'))
  const setFilter = next => { const value = next === 'files' ? 'files' : 'all'; setFilterState(value); storageSet(MEDIA_FILTER_KEY, value) }
  // One state with the Media column (board E3-A): bin, types, query, sort, rating and the selection.
  // Lane w36-media: the library keeps its own type choice (the bar's segment), the column keeps the page's.
  const types = col.libTypes || col.types
  const sort = col.view.sort
  const bin = col.view.bin
  const library = useMediaLibrary(ownerScope, libraryFeedView(col, types))
  const [libView, setLibViewState] = useState(readLibraryView)
  // Drop from outside: the files land in Media › Imported; the library shows that bin (Results).
  const drop = useFileDrop({ ownerScope, wake: onWakeShoot, onImported: () => { setFilter('all'); col.setFilter({ bin: 'imported' }) } })
  const setLibView = next => { setLibViewState(next); storeLibraryView(next); if (next !== 'compare') setComparing(null) }

  const marks = useMediaMarks(ownerScope)
  // Control layers (lane fs-ctrl): grouped under their source; the Layer filter narrows to sources that have them.
  const control = useControl(ownerScope)
  const [layerFilter, setLayerFilterState] = useState(readLayerFilter)
  const setLayerFilter = next => { setLayerFilterState(next); storeLayerFilter(next) }
  const onMark = marks.state === 'ok' ? changes => void writeMediaMarks(ownerScope, changes) : null
  const [size, setSizeState] = useState(() => { const saved = storageGet(MEDIA_SIZE_KEY, 'm'); return MEDIA_SIZES.some(s => s.id === saved) ? saved : 'm' })
  const setSize = next => { setSizeState(next); storageSet(MEDIA_SIZE_KEY, next) }
  const selectedId = col.selected
  const setSelectedId = id => col.pick(id, id ? items.find(item => item.id === id) : null)
  const [focusId, setFocusId] = useState(null)
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState([])
  const [comparing, setComparing] = useState(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const { keep, busy, issue, justKept } = useMediaKeep(ownerScope)
  const [retried, setRetried] = useState({})
  const now = useNow(true, 30_000)
  const gridRef = useRef(null)
  // Your folders: state and handlers of the ONE Shoot workbench (null = none mounted).
  const folders = useValue($shootMediaFolders)
  const roots = folders && Array.isArray(folders.roots) ? folders.roots : []
  const [folderRoot, setFolderRoot] = useState(null)
  // A folder just added becomes the place shown (the sidebar row of that folder is pressed).
  const rootsSeen = useRef(null)
  useEffect(() => {
    const before = rootsSeen.current; rootsSeen.current = roots
    if (!before) return
    const added = roots.filter(root => !before.includes(root))
    if (added.length) setFolderRoot(added[added.length - 1])
  }, [roots.join('|')])
  // Lane w36-media: a folder is a place of the sidebar (Lightroom's Folders panel); the library shows one at a time.
  const shownRoot = filter === 'files' && roots.length ? (roots.includes(folderRoot) ? folderRoot : roots[0]) : null
  const underRoot = (path, root) => { const n = v => String(v || '').split('\\').join('/').toLowerCase(); return n(path).startsWith(n(root).replace(/\/+$/, '') + '/') }
  // Lane p13b-med item 2: the project's approved folders that are offline now (read again after every listing).
  const offlineRoots = useOfflineRoots(col.project, roots.join('\n'), folders && folders.assets)
  // Files are read only after "Show files" (folders.listed = the folders read);
  // all of them stay in memory, but at most fileLimit tiles are ever rendered.
  const listedRoots = folders && Array.isArray(folders.listed) ? folders.listed : null
  const rawAssets = folders && Array.isArray(folders.assets) ? folders.assets : null
  const files = useMemo(() => (listedRoots && rawAssets ? rawAssets.map(mediaFileOf).sort((x, y) => Number(y.modified || 0) - Number(x.modified || 0)) : []), [rawAssets, listedRoots])
  const [fileLimit, setFileLimit] = useState(MEDIA_FILE_PAGE)
  useEffect(() => { setFileLimit(MEDIA_FILE_PAGE) }, [rawAssets])
  // Your folders: Type (All / Pictures / Videos / Sound) x Kept / Rejected (sound marks), this session only.
  const [fileView, setFileView] = useState({ kind: '', mark: '' })
  // p5d-med item 4: the toolbar's search (file name) and sort (Newest / Oldest) apply to Your folders too.
  const fileTerms = String(col.view.query || '').toLowerCase().split(/\s+/).filter(Boolean)
  const fileOldest = col.view.sort === 'oldest'
  const keptFiles = useMemo(() => {
    const kept = files.filter(file => fileMatches(file, fileView, marks) && types.includes(file.kind) && (!shownRoot || underRoot(file.path, shownRoot)) && hasLayer(control, file, layerFilter) && fileTerms.every(t => String(file.label || '').toLowerCase().includes(t)))
    return fileOldest ? [...kept].reverse() : kept
  }, [files, fileView, marks, control, layerFilter, fileTerms.join(' '), fileOldest, shownRoot, types.join(',')])
  const shownFiles = keptFiles.length > fileLimit ? keptFiles.slice(0, fileLimit) : keptFiles
  const playing = useSoundPlaying()
  useEffect(() => () => stopSound(), [])
  const [askAdd, setAskAdd] = useState(null)
  const listing = Boolean(folders && folders.loading)
  const listClock = useNow(listing, 1000)
  const [fileId, setFileId] = useState(null)
  const [confirmRoot, setConfirmRoot] = useState(null)
  const [folderMenu, setFolderMenu] = useState(null) // w39-face 9: { item: { kind: 'folder', root }, x, y }
  const [adding, setAdding] = useState(false)
  const [addNote, setAddNote] = useState('')
  const pendingAddRef = useRef(false)
  const runAdd = async chosen => {
    const api = shootMediaApi
    if (!api) return
    if (!chosen && !canRequestFolder()) { setAddNote('The folder picker needs the Hermes desktop app.'); return }
    setAdding(true)
    setAddNote('')
    setAskAdd(null)
    try {
      const added = await api.add(chosen || null)
      // A whole drive, the home folder or a parent of an added folder: ask first.
      if (added && typeof added === 'object' && Array.isArray(added.ask)) { setAskAdd(added); return }
      if (added > 0) { setFilter('files'); setFileId(null) }
    } finally {
      setAdding(false)
    }
  }
  const importOne = async () => {
    const chosen = await pickPaths({ filters: [{ name: 'Pictures', extensions: IMPORT_EXTENSIONS }], multiple: false, title: 'Import picture' })
    if (!chosen || !chosen[0] || !ownerScope) return
    try { await importPicture(ownerScope, { path: chosen[0], wake: onWakeShoot }); $mediaFeedStale.set($mediaFeedStale.get() + 1); setFilter('all'); col.setFilter({ bin: 'imported' }) }
    catch (error) { setAddNote(String((error && error.message) || error)) }
  }
  const addFolder = () => {
    if (adding) return
    if (shootMediaApi) { void runAdd(); return }
    // Shoot owns the folder list; start it (hidden) and add once it is up.
    pendingAddRef.current = true
    setAddNote('Starting Video to add the folder…')
    if (onWakeShoot) onWakeShoot()
  }
  useEffect(() => {
    if (!pendingAddRef.current) return undefined
    if (folders && shootMediaApi) { pendingAddRef.current = false; void runAdd(); return undefined }
    const timer = setTimeout(() => { if (pendingAddRef.current) { pendingAddRef.current = false; setAddNote('Video page not loaded') } }, 6000)
    return () => clearTimeout(timer)
  }, [folders, addNote])

  // Opened on one item (a filmstrip click): select it and show it.
  useEffect(() => {
    if (!focus) return
    if (focus.id) col.setSelected(focus.id)
    setFocusId(focus.id)
    setComparing(null)
    if (focus.id) {
      if (filter === 'files') setFilter('all')
      const item = feed.items.find(entry => entry.id === focus.id)
      if (item && !matches(withMarks(item, marks))) col.setFilter({ bin: 'all', query: '', minRating: 0, types: [...new Set([...types, item.kind])] })
    }
  }, [focus])

  // A library backend answers this view page by page; an older one sends the
  // whole list and the view is applied here. Marks just written win either way.
  const baseItems = library.library ? library.items : feed.items
  const items = baseItems.map(item => withMarks(!item.kept && justKept[item.id] ? { ...item, kept: true, keptName: justKept[item.id] } : item, marks))
  const sources = (library.library ? library.sources : feed.sources) || {}
  // In-flight and failed work, from the jobs list the page already reads. A
  // job the feed already shows as a finished result is not a second tile.
  const feedIds = new Set(items.map(item => item.id))
  const terms = String(col.view.query || '').toLowerCase().split(/\s+/).filter(Boolean)
  const matches = item => types.includes(item.kind) && col.inBin({ ...item, inCut: col.isInCut(item.id) }, bin) && (!col.view.minRating || (item.rating || 0) >= col.view.minRating)
    && (!terms.length || terms.every(t => [item.prompt, item.label, item.keptName, ...(item.tags || [])].join(' ').toLowerCase().includes(t)))
  const jobTiles = (Array.isArray(jobs) ? jobs : [])
    // Lane w25-cutfix (orchestrator decision; Resolve / Media Encoder: a refused add never enters the queue or the
    // pool): a request refused before sending makes nothing in Media; it keeps only its Jobs row "Refused · <reason>".
    .filter(job => job && (job.state === 'queued' || job.state === 'running' || job.state === 'failed') && job.rawState !== 'refused' && !feedIds.has(job.jobId))
    .sort(compareJobTiles)
    .map(job => ({ job, key: job.module + ':' + job.jobId, active: job.state !== 'failed' && job.state !== 'refused' }))
  // "Your folders" is a SOURCE (files on this PC), not a result filter: it sits
  // in its own switch, and the result chips (which count takes) show only
  // under Results, so no row ever mixes takes with folders or files.
  const showVideo = 'shoot' in sources || items.some(item => item.kind === 'video') || jobTiles.some(entry => entry.job.module === 'shoot')
  const showJobs = jobTiles.length > 0
  const filesMode = filter === 'files' && roots.length > 0
  // Pick for the cut keeps the picks across Results and Your folders (takes and footage in one add).
  const setSource = next => { if (next === 'files') { setFilter('files'); if (!cutPick) stopSelecting() } else setFilter('all') }
  const probes = useValue($mediaProbes)
  const selectedFileAny = files.find(file => file.id === fileId) || null
  const hasSound = files.some(file => file.kind === 'audio')
  // Folders are NOT read when Media opens (a big folder froze the app): the
  // files appear only after "Show files", for this session only.
  const showFiles = () => { const api = shootMediaApi; if (api && roots.length && !listing) void api.refresh() }
  // Lane w14-shell (FRM-008, MED-046): one count. A project's folders are read when its library opens (the column's
  // rule, useFolderFiles: with a project, never for Loose work), so All media counts them like Start's card does.
  useEffect(() => { if (col.hasCut && roots.length && shootMediaApi && !listing && !listedRoots) void shootMediaApi.refresh() }, [col.hasCut, roots.join('\n'), listing, Boolean(listedRoots)])
  const cancelFiles = () => { const api = shootMediaApi; if (api && api.cancel) api.cancel() }
  useEffect(() => { if (fileId && !files.some(file => file.id === fileId)) setFileId(null) }, [files])
  const onFileAction = (action, file) => { if (onFile) onFile(action, file) }
  const openFileLarge = (file, trigger) => { if (onOpenFile) onOpenFile(file.id, files, trigger || (typeof document !== 'undefined' ? document.activeElement : null)) }
  const removeRoot = async root => {
    setConfirmRoot(null)
    const api = shootMediaApi
    if (api) await api.remove(root)
  }
  // A library backend already answers in the chosen order (across every page).
  const visible = (library.library ? items.filter(matches) : sortItems(items.filter(matches), sort)).filter(item => hasLayer(control, item, layerFilter))
  const shownJobs = (bin === 'all' || JOB_BINS.includes(bin) ? jobTiles : [])
    .filter(entry => (bin === 'running' ? entry.active : bin === 'failed' ? !entry.active && !entry.job.resentBy : true) && types.includes(jobType(entry.job)) && (!terms.length || terms.every(t => String(entry.job.label || '').toLowerCase().includes(t))))
  const clock = useNow(jobTiles.some(entry => entry.active), 1000)
  const byId = id => items.find(item => item.id === id) || null
  const selected = byId(selectedId) || (picked.length === 1 ? byId(picked[0]) : null)
  const pickedItems = picked.map(byId).filter(Boolean)
  const fileById = id => files.find(file => file.id === id) || null
  const pickedImages = pickedItems.filter(item => item.kind === 'image')
  const unkeptPicked = pickedImages.filter(item => !item.kept)
  const unavailable = Object.entries(sources).filter(([, value]) => value !== 'ok').map(([key]) => JOB_MODULE_LABEL[key] || key)
  // One tile takes Tab; arrows move from there (roving focus).
  const rovingId = [focusId, selectedId].find(id => id && visible.some(item => item.id === id)) || (visible[0] ? visible[0].id : null)

  const togglePick = id => setPicked(current => (current.includes(id) ? current.filter(entry => entry !== id) : [...current, id]))
  // The inspector opens with a selection and narrows the grid: the clicked tile keeps its place on screen
  // (Lightroom/Resolve keep the selection where the eye is), so a second click lands on the same tile.
  const anchorRef = useRef(null)
  const anchorTile = target => { const el = target && target.closest && target.closest('[data-testid="media-tile"],[data-testid="media-file-tile"]'); anchorRef.current = el ? { id: el.dataset.id, y: el.getBoundingClientRect().top, until: Date.now() + 500 } : null; if (el && !(lastClick.current && Date.now() - lastClick.current.t < 500)) lastClick.current = { id: el.dataset.id, t: Date.now() } }
  // When the grid cannot hold the tile in place (near its end), a double-click still opens the tile its first click chose.
  const lastClick = useRef(null)
  const dblTarget = id => (!selecting && lastClick.current && Date.now() - lastClick.current.t < 500 ? lastClick.current.id : id)
  useLayoutEffect(() => {
    const a = anchorRef.current
    const grid = gridRef.current
    if (!a || !grid) return
    if (Date.now() > a.until) { anchorRef.current = null; return }
    const el = grid.querySelector(`[data-id="${CSS.escape(a.id)}"]`)
    let box = grid
    while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement
    if (el && box) box.scrollTop += el.getBoundingClientRect().top - a.y
  })
  // The inspector opening on the first click narrows the grid; when the second click of a double-click then lands
  // off the tiles (in the inspector), the double-click still opens the tile the first click chose.
  const onBodyDouble = event => {
    if (selecting || !lastClick.current || Date.now() - lastClick.current.t > 500) return
    if (event.target.closest && event.target.closest('[data-testid="media-tile"],[data-testid="media-file-tile"]')) return
    const id = lastClick.current.id, item = visible.find(x => x.id === id)
    const el = (gridRef.current && gridRef.current.querySelector(`[data-id="${CSS.escape(id)}"]`)) || null
    if (item && onOpenLarge) { onOpenLarge(id, shownIds(), el); return }
    const file = (filesMode ? shownFiles : binFiles).find(x => x.id === id)
    if (file && file.kind !== 'audio') openFileLarge(file, el)
  }
  const onTile = (event, clicked) => {
    // The second click of a double-click belongs to the tile the first chose, even if the grid moved under it.
    const item = !selecting && !event.ctrlKey && !event.metaKey && event.detail > 1 && lastClick.current && Date.now() - lastClick.current.t < 500 ? visible.find(x => x.id === lastClick.current.id) || clicked : clicked
    if (event.detail <= 1) lastClick.current = null
    anchorTile(event.currentTarget)
    setFocusId(item.id)
    if (selecting || event.ctrlKey || event.metaKey) {
      if (!selecting) setSelecting(true)
      togglePick(item.id)
      return
    }
    setSelectedId(item.id)
    setFileId(null)
  }
  const stopSelecting = () => { setSelecting(false); setPicked([]) }
  const markTargets = () => (picked.length ? pickedItems : selected ? [selected] : [])
  const onMarkKey = event => {
    const tag = event.target && event.target.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
    // Space plays / stops the selected sound (one at a time). A focused tile counts as the selection;
    // any other focused button keeps its own Space.
    const soundNow = filesMode ? (selectedFile && selectedFile.kind === 'audio' ? { id: selectedFile.id, path: selectedFile.probe_error ? '' : selectedFile.path } : null)
      : (selected && selected.kind === 'audio' ? { id: selected.id, path: generatedSoundPath(selected) } : null)
    const onTileButton = tag === 'BUTTON' && event.target.closest && event.target.closest('[data-testid="media-file-tile"],[data-testid="media-tile"]')
    if (event.key === ' ' && soundNow && (tag !== 'BUTTON' || onTileButton) && !event.ctrlKey && !event.metaKey) { event.preventDefault(); toggleSound(soundNow.id, soundNow.path); return }
    if (filesMode) {
      const mark = selectedFile && selectedFile.kind === 'audio' && onMark ? soundMarkItem(selectedFile, marks) : null
      const changes = soundKeyChanges(event, mark)
      if (changes) { event.preventDefault(); onMark(changes) }
      return
    }
    const targets = markTargets()
    const changes = markKeyChanges(event, targets)
    if (!changes) return
    event.preventDefault()
    if (event.key === 'k' || event.key === 'K') {
      const pictures = targets.filter(item => item.kind === 'image' && !item.kept)
      if (pictures.length) void keep(pictures)
      if (!onMark) return
    }
    if (onMark && changes.length) onMark(changes)
  }
  const onGridKey = event => {
    const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 'up', ArrowDown: 'down', Home: 'home', End: 'end' }
    if (!(event.key in moves) || !visible.length) return
    const grid = gridRef.current
    if (!grid) return
    const cols = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length)
    const ids = visible.map(item => item.id)
    const at = Math.max(0, ids.indexOf(rovingId))
    const move = moves[event.key]
    const next = move === 'home' ? 0 : move === 'end' ? ids.length - 1 : move === 'up' ? at - cols : move === 'down' ? at + cols : at + move
    if (next < 0 || next >= ids.length) return
    event.preventDefault()
    const id = ids[next]
    setFocusId(id)
    if (!selecting) setSelectedId(id)
    const node = [...grid.querySelectorAll('[data-testid="media-tile"]')].find(el => el.dataset.id === id)
    if (node) { node.focus(); if (typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' }) }
  }

  // Pick for the cut (Timeline 2b-2): every take / picture gets "Add to cut"; the selection adds in
  // the order it was picked. What cannot go in says why (2b-4: a file of your folders).
  const cutSource = item => cutSourceOf(item, shootTakeOf(takeLabels, item.id) || item.label)
  const cutAction = item => jsx(AddToCut, { source: cutSource(item), reason: item.kind === 'video' ? 'This take is not finished' : 'This picture is not finished', title: cutPick.place.title, onAdd: cutPick.onAdd }, 'cut')
  // Picks keep their order across both sources: a result by its feed id, a file of your folders by its path.
  const pickedSources = cutPick ? picked.map(id => { const item = byId(id); if (item) return cutSource(item); const file = fileById(id); return file ? fileCutSource(file) : null }).filter(Boolean) : []
  // w36-media (HANDWRITING 6-12): every tile and list row draws from one cell (name, "Type · source", fixed badge corners).
  const asList = libView === 'list'
  const layerBadge = n => (n ? jsx('span', { className: 'fml-bdg is-tr2', 'data-testid': 'media-tile-layers', title: `${n} control layer${n === 1 ? '' : 's'}`, children: `◧ ${n}` }, 'ly') : null)
  // approval 1: the names shown together, so names that end alike keep the segment that tells them apart
  let namesMemo = null
  let shownOrder = null
  const shownIds = () => shownOrder || visible.map(entry => entry.id)
  // Twins (same name, same "Type · source") are told apart on line 2 by the first setting that differs between them
  // (Lightroom's metadata overlay names what tells two frames apart): "Picture · Krea 2 Turbo · CFG 1.6".
  let twinMemo = null
  const twinLine = item => {
    if (!twinMemo) {
      twinMemo = new Map()
      const groups = new Map()
      for (const it of visible) { const k = itemLabel(it) + '\u0000' + mediaTileLine(it); groups.set(k, [...(groups.get(k) || []), it]) }
      for (const group of groups.values()) {
        if (group.length < 2) continue
        const rows = group.map(it => new Map(mediaSettingRows(it).filter(([k]) => k !== 'Model')))
        const key = [...rows[0].keys()].find(k => new Set(rows.map(r => r.get(k))).size > 1)
        if (key) group.forEach((it, i) => twinMemo.set(it.id, `${key === 'Seed' ? 'seed' : key} ${rows[i].get(key)}`))
      }
    }
    const extra = twinMemo.get(item.id)
    return extra ? `${mediaTileLine(item)} · ${extra}` : mediaTileLine(item)
  }
  const shownNames = () => namesMemo || (namesMemo = [...visible.map(item => itemLabel(item)), ...(filesMode ? shownFiles : binFiles).map(file => file.label)])
  const tile = item => {
    const isPicked = picked.includes(item.id)
    const cell = { id: item.id, kind: item.kind, name: itemLabel(item), names: shownNames(), line: twinLine(item), when: humanWhen(item.finishedAt || item.keptAt, now),
      kept: item.kept, rejected: item.rejected, rating: item.rating || 0, inCut: col.isInCut(item.id), hermes: item.by === 'hermes',
      seconds: item.kind !== 'image' ? Number(item.settings.duration_seconds) || 0 : 0, durTestid: 'media-tile-duration',
      nameTestid: 'media-tile-caption', lineTestid: 'media-tile-sub', frameTestid: 'media-tile-frame',
      selected: !selecting && selectedId === item.id, picked: isPicked, check: selecting && isPicked,
      thumb: jsx(FilmSuiteThumb, { ownerScope, item, className: 'fsp-m-img' }, 't'), extra: layerBadge(layerCount(control, item)) }
    const take = isTakeId(item.id) && (item.kind === 'video' || item.kind === 'audio')
    const button = {
      'data-testid': 'media-tile', 'data-id': item.id, 'data-job-id': item.id, 'data-take': shootTakeOf(takeLabels, item.id) || undefined, 'data-surface': 'media', 'data-kind': item.kind,
      onContextMenu: event => itemMenu.open(event, item), 'data-hermes-context-menu-trigger': '',
      'aria-pressed': selecting ? isPicked : selectedId === item.id, tabIndex: item.id === rovingId ? 0 : -1,
      title: item.prompt && item.prompt !== item.label ? `${item.label}\n${item.prompt}` : item.label,
      onClick: event => onTile(event, item),
      // A take drags onto the Timeline (application/x-fs-take, read by timeline/view/timeline-menu.js); a generated sound too.
      draggable: take ? true : undefined,
      onDragStart: take ? event => { event.dataTransfer.setData('application/x-fs-take', JSON.stringify({ ref: item.id, label: shootTakeOf(takeLabels, item.id) || item.label })); event.dataTransfer.effectAllowed = 'copy' } : undefined,
      onDoubleClick: event => { if (!onOpenLarge) return; const id = dblTarget(item.id); onOpenLarge(id, shownIds(), (gridRef.current && gridRef.current.querySelector(`[data-id="${CSS.escape(id)}"]`)) || event.currentTarget) },
      onKeyDown: event => { if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && onOpenLarge) { event.preventDefault(); event.stopPropagation(); onOpenLarge(item.id, shownIds(), event.currentTarget) }
        else if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) { const r = event.currentTarget.getBoundingClientRect(); itemMenu.open({ preventDefault: () => event.preventDefault(), stopPropagation: () => event.stopPropagation(), clientX: r.left + 12, clientY: r.top + 12 }, item) } }
    }
    const after = [item.kind === 'audio' && !asList ? jsx(SoundPlay, { id: item.id, path: generatedSoundPath(item), name: item.label, className: 'is-tile' }, 'pl') : null, cutPick ? cutAction(item) : null]
    return jsx(asList ? LibraryRow : LibraryTile, { cell, button, after }, item.id)
  }

  const fileTile = listed => {
    const probe = listed.kind === 'video' && !mediaFileSeconds(listed) ? probes[listed.path] : null
    const file = probe && probe.state === 'known' ? { ...listed, duration: probe.duration } : listed
    const sound = file.kind === 'audio'
    const mark = sound ? soundMarkItem(file, marks) : null
    const known = colFiles.get(file.id)
    const isPicked = Boolean(cutPick) && picked.includes(file.id)
    const cell = { id: file.id, kind: file.kind, name: file.label, names: shownNames(), line: sound && file.probe_error ? String(file.probe_error) : fileTileLine(file), flag: sound && file.probe_error ? 'Unreadable' : null, when: humanWhen(Number(file.modified) * 1000, now),
      kept: Boolean(mark && mark.kept), rejected: Boolean(mark && mark.rejected), rating: (mark && mark.rating) || 0, inCut: Boolean(known && known.inCut) || col.isInCut(file.id),
      seconds: sound ? soundSeconds(file) : file.kind === 'video' ? mediaFileSeconds(file) : 0, durTestid: 'media-file-duration',
      nameTestid: 'media-file-name', lineTestid: 'media-file-sub', frameTestid: 'media-file-frame', selected: fileId === file.id, picked: isPicked, check: isPicked,
      // An unreadable sound asks no peaks: the sound glyph, never a flat line (approval 5).
      thumb: sound ? jsx(FilmSuiteThumb, { ownerScope, item: file.probe_error ? { ...file, source: 'file', path: '', itemId: '' } : { ...file, source: 'file' } }, 't') : jsx(MediaFileThumb, { file }, 't'), extra: layerBadge(layerCount(control, file)) }
    const button = {
      'data-testid': 'media-file-tile', 'data-id': file.id, 'data-kind': file.kind, 'data-origin': 'file', 'data-item': file.item_id || undefined,
      onContextMenu: event => itemMenu.open(event, file), 'data-hermes-context-menu-trigger': '',
      'aria-pressed': isPicked ? true : fileId === file.id,
      title: `${file.label}\nin ${parentPath(file.path)}\nmodified ${humanWhen(Number(file.modified) * 1000, now)}${sound ? '\n' + (file.probe_error || soundLine(file, now)) : ''}`,
      onClick: event => { if (cutPick && (event.ctrlKey || event.metaKey)) { togglePick(file.id); return } if (event.detail <= 1) lastClick.current = null; anchorTile(event.currentTarget); setFileId(event.detail > 1 && lastClick.current ? lastClick.current.id : file.id); if (selectedId) col.setSelected(null) },
      draggable: !file.probe_error,
      onDragStart: event => { const source = fileCutSource(file); if (!source) return; event.dataTransfer.setData(FOOTAGE_DRAG, JSON.stringify(source)); event.dataTransfer.effectAllowed = 'copy' },
      // p5d-med item 5 (AUD-057): a sound opens in Audio; a picture or video in the large view.
      onDoubleClick: event => {
        const id = dblTarget(file.id), f = id === file.id ? file : (filesMode ? shownFiles : binFiles).find(x => x.id === id) || file
        if (f.kind === 'audio') { if (!f.probe_error) openSoundOnAudio(f.path) } else openFileLarge(f, event.currentTarget)
      },
      onKeyDown: event => { if (event.key !== 'Enter') return; event.preventDefault(); event.stopPropagation(); if (sound) { if (!file.probe_error) openSoundOnAudio(file.path) } else if (onOpenFile) openFileLarge(file, event.currentTarget) }
    }
    const after = [sound && !asList ? jsx(SoundPlay, { id: file.id, path: file.probe_error ? '' : file.path, name: file.label, className: 'is-tile' }, 'pl') : null,
      cutPick ? jsx(AddToCut, { source: file.probe_error ? null : fileCutSource(file), reason: file.probe_error || 'Only videos, pictures and sound go into the cut', title: cutPick.place.title, onAdd: cutPick.onAdd, testid: 'media-file-add-cut' }, 'cut') : null]
    return jsx(asList ? LibraryRow : LibraryTile, { cell, button, after }, file.id)
  }

  const jobTile = entry => {
    const job = entry.job
    const jobLabel = jobDisplayLabel(job, takeLabels)
    const failed = job.state === 'failed' || job.state === 'refused' // w24-rest: a refusal shows its reason and remedy like a failure, under its own word
    let status
    if (!failed) {
      let since = job.state === 'running' ? job.startedAt : job.createdAt
      if (!since) {
        if (!filmSuiteFirstSeen.has(job.jobId)) filmSuiteFirstSeen.set(job.jobId, clock)
        since = filmSuiteFirstSeen.get(job.jobId)
      }
      status = `${jobState(job).word} ${elapsedClock(Math.max(0, clock - since))}`  // lane p12-shl (GEM-058): shared words
    } else if (job.resentBy) {
      status = `${jobState(job).word} · retried`
    } else {
      status = Number.isFinite(job.finishedAt) ? `${jobState(job).word} · ${humanWhen(job.finishedAt, now)}` : jobState(job).word
    }
    // A retry exists only where the Shoot workbench holds the recorded request.
    let action = null
    if (job.resentBy) {
      const next = job.resentBy === 'pending' ? null : (Array.isArray(jobs) ? jobs : []).find(other => other && other.jobId === job.resentBy)
      const where = job.resentBy === 'pending' ? 'New take waiting in Video' : next ? `The new take “${jobDisplayLabel(next, takeLabels)}” is ${next.state === 'queued' ? 'waiting' : next.state}; find it in Jobs.` : 'A new take was made for it; find it in Jobs.'
      action = jsx('span', { className: 'fsp-m-hint', 'data-testid': 'media-job-requeued', 'data-new-job': job.resentBy, role: 'status', children: `Retried. ${where}` }, 'q')
    } else if (failed && job.module === 'shoot') {
      const api = shootRetryApi
      const held = api ? (Array.isArray(shootWorkState.jobs) ? shootWorkState.jobs : []).find(entryJob => entryJob && entryJob.id === job.jobId) : null
      if (held && shootEntryReplayable(held.entry)) {
        const same = held.entry.providerId === api.providerId && held.entry.targetId === api.targetId
        if (retried[entry.key]) action = jsx('span', { className: 'fsp-m-hint', 'data-testid': 'media-job-requeued', role: 'status', children: 'Requeued in Video' }, 'q')
        else if (same && !api.blocked) action = jsx('button', { type: 'button', className: 'fsp-m-btn is-small fw-b', 'data-testid': 'media-job-retry', title: 'Generate this take again with the recorded prompt and settings', onClick: async () => { const queued = await api.retry(held); if (queued) { setRetried(current => ({ ...current, [entry.key]: true })); if (onJobsChanged) onJobsChanged() } }, children: 'Retry' }, 'r')
        else if (same) action = jsx('span', { className: 'fsp-m-hint', 'data-testid': 'media-job-blocked', children: `Not retryable: ${api.blocked}` }, 'b')
        else action = jsx('button', { type: 'button', className: 'fsp-m-btn is-small fw-b', 'data-testid': 'media-job-use', title: 'Load this take’s prompt and settings into Video', onClick: () => onUseShootSettings && onUseShootSettings(held), children: 'Use these settings' }, 'u')
      } else action = jsx('span', { className: 'fsp-m-hint', 'data-testid': 'media-job-noretry', children: 'Made before this session' }, 'n')
    } else if (failed) {
      action = jsx('span', { className: 'fsp-m-hint', 'data-testid': 'media-job-noretry', children: job.module === 'image' ? 'Settings not recorded · cannot be retried' : 'Cannot be retried here' }, 'n')
    }
    // lane p12-shlb (GEM-054, owner answer 5): the same one remedy as the Jobs row (shared/jobs/job-state.js), same
    // label and tooltip; the frame bar runs it (Copy error copies here).
    const remedy = failed && !job.resentBy ? failureRemedy(job) : null
    const remedyButton = remedy ? jsx('button', { type: 'button', className: 'fsp-m-btn is-small fw-b', 'data-testid': 'media-job-remedy', 'data-remedy': remedy.kind, 'data-job-id': job.jobId,
      title: remedy.title, onClick: () => (remedy.kind === 'copy' ? copyJobError(job) : requestJobRemedy(remedy.kind, job)), children: remedy.label }, 'rm') : null
    return jsxs('li', { className: 'fsp-m-cell', children: [jsxs('div', {
      className: cn('fsp-m-tile is-job', 'is-' + job.state),
      'data-testid': 'media-job-tile', 'data-state': job.state, 'data-word': jobState(job).word, 'data-vocab-glyph': jobState(job).glyph, 'data-module': job.module, 'data-job': job.jobId,
      'data-job-id': job.jobId, 'data-order-at': String(jobTileAt(job)), 'data-resent': job.resentBy ? '1' : undefined, 'data-take': jobLabel !== job.label ? jobLabel : undefined, 'data-surface': 'media',
      title: jobLabel,
      children: [
        jsxs('span', { className: 'fsp-m-frame', children: [
          jsx('span', { className: 'fsp-m-jobglyph', 'data-glyph': job.state === 'running' ? 'spinner' : job.state === 'queued' ? 'clock' : 'failed', 'aria-hidden': 'true',
            children: job.state === 'running' ? jsx(Spinner, { label: 'Running', size: 'xl' }) : job.state === 'queued' ? '◷' : '✕' }, 'g'),
          jsx('span', { className: 'fsp-m-badge is-pill', children: job.module === 'shoot' ? 'Video' : 'Picture' }, 'p')
        ] }, 'f'),
        jsx('span', { className: 'fsp-m-name', children: jobLabel }, 'n'),
        jsx('span', { className: cn('fsp-m-sub', failed && 'is-failed'), 'data-testid': 'media-job-status', children: status }, 's'),
        failed && (job.error || failureLine(job.reasonCode)) ? jsx('span', { className: 'fsp-m-plain', 'data-testid': 'media-job-reason', children: failureLine(job.reasonCode) || plainFailure(job.error) }, 'w') : null,
        failed && job.error ? jsx(FailureDetails, { message: job.error, testid: 'media-job-details' }, 'dt') : null,
        remedyButton || action ? jsxs('span', { className: 'fsp-m-jobact', children: [remedyButton, action] }, 'a') : null
      ]
    }), cutPick ? jsx(AddToCut, { source: null, reason: JOB_REASON[job.state] || 'Not finished', testid: 'media-job-add-cut' }, 'cut') : null] }, entry.key)
  }

  const compareItems = comparing ? comparing.map(byId).filter(Boolean) : []
  // Paging past the first 120: one cell after the last tile; the next page
  // appends below it, so nothing on screen moves.
  const nfm = value => Number(value).toLocaleString('en-US')
  const loadedCount = library.library ? library.items.length : 0
  const moreCell = library.library && (library.more || library.loadingMore || library.moreIssue || library.windowLimited)
    ? jsx('li', { className: 'fsp-m-cell fsp-m-morecell fsp-m-libmore', 'data-testid': 'media-more-cell', children: jsxs('div', { className: 'fsp-m-morebox', children: [
        jsx('span', { className: 'fsp-m-hint', 'data-testid': 'media-more-count', children: `${nfm(loadedCount)} of ${nfm(library.total)}` }, 'c'),
        library.more ? jsx('button', { type: 'button', className: 'fsp-m-btn fw-b', 'data-testid': 'media-more', disabled: library.loadingMore, title: 'Show the next older results below', onClick: () => void library.loadMore(), children: library.loadingMore ? 'Loading…' : `Load ${nfm(Math.min(120, library.total - loadedCount))} more` }, 'b') : null,
        library.moreIssue ? jsx('span', { className: 'fsp-m-hint is-error', role: 'alert', children: library.moreIssue }, 'e') : null,
        !library.more && library.windowLimited ? jsx('span', { className: 'fsp-m-hint', 'data-testid': 'media-window-note', title: 'Newest 500 pictures and 500 videos', children: 'Older results are not listed.' }, 'w') : null
      ] }) }, 'more')
    : null
  // Your folders: the line above the files. Nothing is read before "Show files".
  const nf = value => Number(value).toLocaleString('en-US')
  const stale = Boolean(listedRoots) && roots.some(root => !listedRoots.includes(root))
  const folderWord = n => `${nf(n)} folder${n === 1 ? '' : 's'}`
  let filesHead = null
  if (filesMode && folders) {
    if (listing) {
      const since = Number(folders.loadingSince) || listClock
      filesHead = jsxs('div', { className: 'fsp-m-fhead', role: 'status', 'data-testid': 'media-files-reading', children: [
        jsx(Spinner, { label: 'Reading folders' }, 'r'),
        jsx('span', { className: 'fsp-m-readtext', title: 'Large folders take a while', children: `Reading folders… ${elapsedClock(Math.max(0, listClock - since))}` }, 't'),
        jsx('button', { type: 'button', className: 'fsp-m-btn is-ghost fw-b', 'data-testid': 'media-files-cancel', title: 'Stop reading', onClick: cancelFiles, children: 'Cancel' }, 'c')
      ] }, 'fh')
    } else if (!listedRoots || stale) {
      filesHead = jsxs('div', { className: 'fsp-m-fhead', 'data-testid': 'media-files-ask', children: [
        jsx('button', { type: 'button', className: 'fsp-m-btn fw-b', 'data-testid': 'media-show-files', title: 'Read your folders now', onClick: showFiles, children: 'Show files' }, 'b'),
        jsx('span', { className: 'fsp-m-hint', children: stale ? `${folderWord(roots.length - roots.filter(root => listedRoots.includes(root)).length)} not read.` : `${folderWord(roots.length)} · files not read.` }, 't')
      ] }, 'fh')
    } else {
      // The folder pills sit right above, so the line does not repeat them.
      // With a type or mark chosen the line counts that view ("2 of 7 files · Sound"), never a Show more it cannot fill.
      const total = keptFiles.length
      const capped = total > shownFiles.length
      // A folder row shows that folder: the line counts that folder, and "found" is that folder's (per_root) number.
      const placeFiles = shownRoot ? files.filter(file => underRoot(file.path, shownRoot)) : files
      const narrowed = keptFiles.length !== placeFiles.length
      const summary = folders.summary && typeof folders.summary === 'object' ? folders.summary : null
      const rootSum = summary && shownRoot && Array.isArray(summary.per_root) ? summary.per_root.find(entry => entry && entry.root === shownRoot) : null
      const found = rootSum && Number.isFinite(Number(rootSum.files_found)) ? Number(rootSum.files_found) : summary ? Number(summary.files_found) : NaN
      const levels = summary ? Number(summary.max_depth) : NaN
      const cut = Boolean(summary && summary.truncated) && Number.isFinite(found)
      let line
      if (cut) {
        // The backend kept only the newest files (and reads a few folder levels):
        // say what is shown, of what, and that the folders hold more.
        const early = summary.truncated_reason === 'time_budget' || summary.truncated_reason === 'scan_budget'
        const notes = [early ? 'reading stopped early' : '', Number.isFinite(levels) && levels > 0 ? `only ${levels} folder level${levels === 1 ? ' is' : 's are'} read` : ''].filter(Boolean)
        // A walk stopped by its time or scan budget found at least that many.
        line = `${capped ? `${nf(shownFiles.length)} of the newest ${nf(total)}` : `The newest ${nf(total)}`} files shown · ${early ? 'at least ' : ''}${nf(Math.max(found, total))} found${notes.length ? ` (${notes.join('; ')})` : ''}`
      } else {
        line = narrowed
          ? `${nf(total)} of ${nf(placeFiles.length)} files match · newest first`
          : capped
            ? `${nf(shownFiles.length)} of ${nf(total)} files shown · newest first`
            : `${nf(total)} file${total === 1 ? '' : 's'} · newest first`
      }
      const perRoot = summary && Array.isArray(summary.per_root) ? summary.per_root.filter(entry => entry && typeof entry.root === 'string') : []
      const lineTitle = perRoot.length ? perRoot.map(entry => `${basename(entry.root) || entry.root}: ${nf(Number(entry.files_found) || 0)} found`).join('\n') : undefined
      const moreCount = Math.min(MEDIA_FILE_PAGE, total - shownFiles.length)
      filesHead = jsxs('div', { className: 'fsp-m-fhead', 'data-testid': 'media-files-head', 'data-summary': summary ? (cut ? 'truncated' : 'complete') : 'none', children: [
        jsx('span', { className: 'fsp-m-hint', 'data-testid': 'media-files-shown', title: lineTitle, children: line }, 't'),
        capped ? jsx('button', { type: 'button', className: 'fsp-m-link', 'data-testid': 'media-files-more-top', title: `Show ${moreCount} more files below`, onClick: () => setFileLimit(limit => limit + MEDIA_FILE_PAGE), children: 'Show more' }, 'm') : null,
        jsx('button', { type: 'button', className: 'fsp-m-btn is-ghost fw-b', 'data-testid': 'media-files-reread', title: 'Read your folders again (new or removed files)', onClick: showFiles, children: 'Rescan folders' }, 'b')
      ] }, 'fh')
    }
  }
  const emptyText = feed.query.isError && !feed.query.data
    ? 'The media list could not be read. It retries on its own.'
    : !feed.query.data
      ? 'Reading media…'
      : items.length || jobTiles.length
        ? 'Nothing matches this filter.'
        : '' // p0-fix item 2: an empty library is a quiet well
  // Narrow: no empty detail bar, and no multi-select panel (the selection bar
  // above the grid already holds every action for the selection).

  // Compare (board E3-A, A | B marked in the strip): two pictures; the Compare view button opens it on the
  // two picked pictures, else on the selection and the next picture shown.
  const shownPictures = visible.filter(item => item.kind === 'image')
  const comparePair = () => {
    if (pickedImages.length === 2) return pickedImages.map(item => item.id)
    const a = selected && selected.kind === 'image' ? selected.id : shownPictures[0] ? shownPictures[0].id : null
    const at = shownPictures.findIndex(item => item.id === a)
    const b = (shownPictures[at + 1] || shownPictures[at - 1] || {}).id || null
    return a && b ? [a, b] : null
  }
  const openCompare = () => { const pair = comparePair(); if (pair) { setComparing(pair); setLibViewState('compare'); storeLibraryView('compare') } }
  const viewNow = comparing ? 'compare' : libView === 'loupe' || libView === 'list' ? libView : 'grid'
  const chooseView = next => { if (next === 'compare') { openCompare(); return } setComparing(null); setLibView(next) }
  const loupeItem = selected || visible[0] || null
  const loupeKey = event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    const tag = event.target && event.target.tagName
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'VIDEO' || !loupeItem) return
    const at = visible.findIndex(item => item.id === loupeItem.id)
    const next = visible[at + (event.key === 'ArrowLeft' ? -1 : 1)]
    if (next) { event.preventDefault(); setSelectedId(next.id) }
  }
  const itemLabel = item => shootTakeOf(takeLabels, item.id) || item.keptName || item.label
  const hideAdd = Boolean(cutPick && roots.length)
  // ---- Lane w36-media (GEM-232): one place, one count model, one grid, the inspector only with a selection ----
  // The place: a bin of the library or one approved folder (the sidebar's pressed row; at 496 the bar's select).
  const place = filesMode && shownRoot ? 'folder:' + shownRoot : bin
  const onPlace = id => {
    if (id.startsWith('folder:')) { setFolderRoot(id.slice(7)); setFilter('files'); col.setSelected(null); if (!cutPick) stopSelecting() }
    else { setFilter('all'); col.setFilter({ bin: id }); setFileId(null) }
  }
  // The folder files as items of the library (the column's own list carries their cut state and de-duplication).
  const colFiles = new Map((col.items || []).filter(item => item.source === 'file').map(item => [item.id, item]))
  const countItems = colFiles.size || !listedRoots ? (col.items || items) : [...(col.items || items), ...files.map(file => { const mark = file.kind === 'audio' ? soundMarkItem(file, marks) : null; return { ...file, source: 'file', kept: Boolean(mark && mark.kept), rejected: Boolean(mark && mark.rejected) } })]
  const counts = mediaCounts({ items: countItems, inCut: item => Boolean(item.inCut || col.isInCut(item.id)),
    jobs: jobTiles.map(entry => ({ kind: jobType(entry.job), state: entry.active ? 'running' : entry.job.resentBy ? 'sent' : 'failed' })),
    server: col.server || null, complete: !col.server || (col.items || []).filter(item => item.source !== 'file' && !item.rejected).length >= col.server.all,
    showRejected: col.view.showRejected, bin, types })
  const folderCounts = Object.fromEntries(roots.map(root => [root, files.filter(file => underRoot(file.path, root)).length]))
  // In a bin the folder files that belong to it sit in the same grid as the results (Resolve's Media Pool lists both).
  const binFiles = filesMode || JOB_BINS.includes(bin) ? [] : files.filter(file => {
    if (!types.includes(file.kind) || !hasLayer(control, file, layerFilter) || !fileTerms.every(t => String(file.label || '').toLowerCase().includes(t))) return false
    const known = colFiles.get(file.id)
    // The file's own marks (sound marks: Kept, Rejected) count the same as a result's: one count model.
    const mark = file.kind === 'audio' ? soundMarkItem(file, marks) : null
    const facts = { ...(known || { id: file.id, kind: file.kind }), kept: Boolean((known && known.kept) || (mark && mark.kept)), rejected: Boolean((known && known.rejected) || (mark && mark.rejected)), inCut: Boolean((known && known.inCut) || col.isInCut(file.id)) }
    return col.inBin(facts, bin)
  })
  const timed = sort === 'newest' || sort === 'oldest' || sort === 'name'
  const cells = [...visible.map(item => ({ id: item.id, at: item.finishedAt || item.keptAt || 0, name: itemLabel(item), node: () => tile(item) })), ...binFiles.map(file => ({ at: Number(file.modified) * 1000 || 0, name: file.label, node: () => fileTile(file) }))]
  if (timed && binFiles.length) cells.sort((x, y) => sort === 'name' ? String(x.name).localeCompare(String(y.name), 'en', { numeric: true, sensitivity: 'base' }) : sort === 'oldest' ? x.at - y.at : y.at - x.at)
  // The large view steps through the results in the order the grid shows them (files sorted in between).
  shownOrder = cells.filter(cell => cell.id).map(cell => cell.id)
  // What the inspector shows: the selection, only while it is in what the grid shows (critic run 3 #10).
  const shownFileList = filesMode ? shownFiles : binFiles
  const selectedFile = selectedFileAny && shownFileList.some(file => file.id === selectedFileAny.id) ? selectedFileAny : null
  const selectedShown = selected && visible.some(item => item.id === selected.id) ? selected : null
  const settled = Boolean(feed.query.data) && !(library.query && library.query.isFetching)
  useEffect(() => { if (settled && selectedId && !visible.some(item => item.id === selectedId)) col.setSelected(null) }, [settled, selectedId, visible.map(item => item.id).join('|')])
  useEffect(() => { if (fileId && listedRoots && !shownFileList.some(file => file.id === fileId)) setFileId(null) }, [fileId, shownFileList.map(file => file.id).join('|')])
  const clearSelection = () => { col.setSelected(null); setFileId(null); setPicked([]) }

  const emptyBody = () => {
    if (feed.query.isError && !feed.query.data) return jsx('p', { className: 'fsp-m-hint is-error', role: 'alert', 'data-testid': 'media-empty', children: 'The media list could not be read. It retries on its own.' }, 'e')
    const filtered = items.length || jobTiles.length || files.length
    return jsx(EmptyWell, { testid: 'media-empty', icon: filtered ? 'search' : 'image', action: !feed.query.data ? null : filtered
      ? { label: 'Show all', title: 'All media, every type, any rating', testid: 'media-show-all', run: () => { setFilter('all'); setFileId(null); col.setFilter({ bin: 'all', types: MEDIA_TYPES, query: '', minRating: 0 }) } } // fix-141: ONE filter write (three writes from the same view kept only the last: Show all left Sound only)
      : cutPick ? null : { label: 'Import…', title: 'Import a picture (Ctrl+I)', testid: 'media-empty-import', run: () => void importOne() } }, 'w')
  }
  const gridOf = (children, source) => jsx('ul', { ref: source ? undefined : gridRef, className: 'fsp-m-grid', 'data-size': size, 'data-testid': 'media-grid', 'data-source': source, 'aria-label': source ? 'Folder' : 'Results', 'data-total': counts.total, onKeyDown: source ? undefined : onGridKey, children }, 'grid')
  const listOf = children => jsx('ul', { ref: gridRef, className: 'fml-list', role: 'grid', 'data-testid': 'media-grid', 'data-view': 'list', 'aria-label': 'Results', 'data-total': counts.total, onKeyDown: onGridKey, children: [jsx(LibraryListHead, {}, 'head'), ...children] }, 'grid')
  const emptyGrid = () => jsx('div', { className: 'fsp-m-grid is-empty', 'data-testid': 'media-grid', children: emptyBody() }, 'grid')

  const shownPicturesNow = visible.filter(item => item.kind === 'image')
  const inspector = (() => {
    const hide = clearSelection
    if (picked.length > 1) return jsx(MultiInspector, { ownerScope, items: pickedItems, onHide: hide }, 'insp')
    if (selectedShown) return jsx(ResultInspector, { ownerScope, item: selectedShown, label: itemLabel(selectedShown), now, busy, onKeep: keep, onUseSettings, onOpenShoot, openingFrame, onHide: hide,
      marks: onMark ? jsx(MediaMarksBar, { item: selectedShown, onMark }, 'marks') : null,
      onClipKeep: (selectedShown.kind === 'video' || selectedShown.kind === 'audio') && onMark ? next => onMark([{ item_id: selectedShown.id, kept: next }]) : null,  // w39-p2-open: sounds too
      onOpenLarge: onOpenLarge ? () => onOpenLarge(selectedShown.id, shownIds(), document.activeElement) : null,
      extra: !cutPick ? jsx(ControlPanel, { ownerScope, item: selectedShown }, 'ctl') : null }, 'insp')
    if (selectedFile && selectedFile.kind === 'audio') return jsx(InspectorShell, { onHide: hide, children: jsx(SoundFileDetail, { file: selectedFile, now, marks, onMark, cutTitle: cutPick ? cutPick.place.title : 'Add to cut on that sound track at the playhead', onAddToCut: cutPick ? cutPick.onAdd : onAddToCut, onReveal: canRevealPath() ? f => onFileAction('reveal', f) : null }) }, 'insp')
    if (selectedFile) return jsx(FileInspector, { file: selectedFile, now, onAction: onFileAction, onOpenLarge: onOpenFile ? () => openFileLarge(selectedFile) : null, onHide: hide, extra: !cutPick ? jsx(ControlPanel, { ownerScope, item: { ...selectedFile, approvedRoots: roots } }, 'ctl') : null }, 'insp')
    return null
  })()

  const loupeFile = filesMode && viewNow === 'loupe' ? selectedFile || shownFiles[0] || null : null
  const centre = viewNow === 'compare' && compareItems.length === 2
    ? jsxs('div', { className: 'fml-cmp', 'data-testid': 'media-compare-view', children: [
        jsx(MediaCompare, { ownerScope, items: compareItems, onClose: () => { setComparing(null); setLibView('grid') } }, 'cmp'),
        jsx(LibraryStrip, { ownerScope, list: shownPicturesNow, onPick: id => { if (id !== comparing[0]) setComparing([comparing[0], id]) }, mark: id => (id === comparing[0] ? 'is-a' : id === comparing[1] ? 'is-b' : ''), badge: id => (id === comparing[0] ? 'A' : id === comparing[1] ? 'B' : '') }, 'strip')
      ] }, 'cmpview')
    : filesMode
      ? jsxs('div', { className: 'fsp-m-fcol', 'data-source': 'files', children: [
          filesHead,
          loupeFile ? jsx('div', { className: 'fml-stage', 'data-testid': 'media-loupe-stage', 'data-id': loupeFile.id, style: { flex: '0 0 55%' }, children: jsx(MediaFilePreview, { file: loupeFile }) }, 'floupe') : null,
          shownFiles.length
            ? gridOf([...shownFiles.map(fileTile), keptFiles.length > shownFiles.length ? jsx('li', { className: 'fsp-m-cell fsp-m-morecell', children: jsx(FwButton, { 'data-testid': 'media-files-more', onClick: () => setFileLimit(limit => limit + MEDIA_FILE_PAGE), children: `Show ${Math.min(MEDIA_FILE_PAGE, keptFiles.length - shownFiles.length)} more` }) }, 'more') : null], 'files')
            : listing || !listedRoots ? jsx('div', { className: 'fsp-m-grid is-empty', 'data-testid': 'media-grid', 'data-source': 'files' }, 'fgrid') : emptyGrid()
        ] }, 'fcol')
      : viewNow === 'loupe'
        ? jsx('div', { className: 'fml-loupewrap', tabIndex: -1, onKeyDown: loupeKey, style: { display: 'flex', flex: '1 1 auto', minWidth: 0, minHeight: 0 }, children: jsx(LibraryLoupe, { ownerScope, item: loupeItem, list: visible, selectedId: loupeItem && loupeItem.id, onPick: id => setSelectedId(id), label: itemLabel, marks: loupeItem && onMark ? jsx(MediaMarksBar, { item: loupeItem, onMark, testid: 'media-loupe-marks' }, 'mk') : null }) }, 'loupe')
        : !feed.query.data && !feed.query.isError ? (asList ? listOf(LibrarySkeleton({ n: 10, list: true })) : gridOf(LibrarySkeleton({ n: 12 })))
        : cells.length || shownJobs.length ? (asList ? listOf([...cells.map(cell => cell.node())]) : gridOf([...shownJobs.map(jobTile), ...cells.map(cell => cell.node()), moreCell])) : emptyGrid()

  // The house Back (w35/ui, section 9 rule 3): a text link "‹ Back to Video" in the primary text, underlined on hover.
  const back = jsxs('button', { type: 'button', className: 'fsp-m-back fw-b', 'data-testid': 'media-back', 'aria-label': backLabel, title: `${backLabel} (Esc)`, onClick: onBack, children: [jsx(FwIcon, { name: 'chev-l' }, 'a'), ` ${backLabel}`] }, 'back')
  const selectBtn = filesMode || cutPick ? null : jsx(FwButton, { variant: 'ghost', 'aria-pressed': selecting, 'data-testid': 'media-select', title: 'Pick several items (Ctrl+click works too)', onClick: () => (selecting ? stopSelecting() : setSelecting(true)), children: selecting ? 'Done' : 'Select' }, 'sel')
  const layers = cutPick ? null : jsx(ControlFilter, { value: layerFilter, onChange: setLayerFilter, bare: true }, 'layers')
  const placeSelect = jsx(LibraryPlaceSelect, { col, counts, place, onPlace, roots, folderCounts, reading: !listedRoots, onAddFolder: hideAdd ? null : addFolder, onImport: cutPick ? null : importOne }, 'place')

  return jsxs('section', {
    ref: node => { if (node) node.__cutSourceRequest = $cutSourceRequest },
    ...drop.props,
    className: cn('fsp-media is-library', narrow ? 'is-narrow' : 'is-wide'),
    'data-testid': 'film-suite-media',
    'data-view': filesMode ? 'files' : viewNow,
    'data-bin': filesMode ? 'files' : bin,
    'data-place': place,
    'aria-label': 'Media library',
    // Anything else in the library (a detail picture, the empty grid) never shows Chromium's menu either.
    onContextMenu: event => { if (!(event.target && /^(INPUT|TEXTAREA)$/.test(event.target.tagName))) event.preventDefault() },
    onKeyDown: event => { if (event.key === 'Escape') { if (playing.id || comparing || selecting || moreOpen) event.preventDefault(); if (moreOpen) setMoreOpen(false); else if (playing.id) stopSound(); else if (comparing) { setComparing(null); setLibView('grid') } else if (selecting) stopSelecting() } else onMarkKey(event) },
    children: [
      jsx(DropVeil, { over: drop.over }, 'veil'),
      ...itemMenu.nodes,
      folderMenu ? jsx('style', { children: SHOT_PICKER_CSS }, 'fold-menu-css') : null,
      folderMenu ? jsx(ItemMenu, { menu: folderMenu, script: { has: false }, onOpenLarge: () => {}, onAssign: () => {}, onClose: () => setFolderMenu(null), onRemoveFolder: root => setConfirmRoot(root) }, 'fold-menu') : null,
      jsx('style', { children: `.fsp-media{${FW_TOKENS}}` + FW_CSS + MEDIA_FACET_CSS + MEDIA_MARKS_CSS + MEDIA_LIBRARY_CSS + MEDIA_OFFLINE_CSS + LIBRARY_CSS + LIBRARY_TILE_CSS + LIBRARY_INSPECTOR_CSS + MEDIA_NAME_CSS + SOUND_CSS + CONTROL_CSS + CONTROL_FILTER_CSS + (cutPick || hasSound ? ADD_CUT_CSS : '') }, 'css'),
      cutPick
        ? jsxs('div', { className: 'fsp-m-cutbar', role: 'group', 'aria-label': 'Pick for the cut', 'data-testid': 'media-cutbar', 'data-where': cutPick.place.where, children: [
            jsx('b', { children: 'For the cut' }, 'h'),
            jsx('span', { className: 'fsp-m-cutwhere', 'data-testid': 'media-cutwhere', title: cutPick.place.title, children: placeWords(cutPick.place) }, 'w'),
            jsx('span', { className: 'fsp-spacer' }, 'g'),
            pickedSources.length ? (() => {
              // Picks span places: say how many lie outside the place shown (All media or the folders).
              const here = new Set(filesMode ? shownFiles.map(f => f.id) : [...shownIds(), ...binFiles.map(f => f.id)])
              const away = picked.filter(id => !here.has(id)).length
              return jsx('span', { className: 'fsp-m-cutcount', 'data-testid': 'media-cut-count', role: 'status', title: pickedSources.map(s => s.label).join('\n'), children: `${pickedSources.length} picked${away ? ` · ${away} in ${filesMode ? 'All media' : 'your folders'}` : ''}` }, 'n')
            })() : null,
            pickedSources.length
              ? jsx('button', { type: 'button', className: 'fsp-m-btn is-cut fw-b', 'data-testid': 'media-add-cut-selection', title: `${cutPick.place.title} (${pickedSources.length} in the order picked)`, onClick: () => cutPick.onAdd(pickedSources), children: pickedSources.length > 1 ? `Add ${pickedSources.length} to cut` : 'Add 1 to cut' }, 'a')
              : jsx('span', { className: 'fsp-m-cutwhere', 'data-testid': 'media-cut-hint', children: 'Ctrl+click picks several' }, 'a')
          ] }, 'cutbar')
        : null,
      jsx(LibraryBar, { col, back, place: placeSelect, size, sizes: MEDIA_SIZES, setSize, libView: viewNow, setLibView: chooseView, narrow, layers, layerOn: Boolean(layerFilter), selectBtn, more: moreOpen, onMore: () => setMoreOpen(open => !open) }, 'bar'),
      jsxs('div', { className: 'fml-shell', children: [
        narrow ? null : jsx(LibrarySidebar, { col, counts, place, onPlace, roots, folderCounts, onAddFolder: hideAdd ? null : addFolder, adding, reading: !listedRoots, onImport: cutPick ? null : importOne, scopeText: col.project ? '' : scopeText, offline: offlineRoots,
          onFolderMenu: (root, x, y) => setFolderMenu({ item: { kind: 'folder', root, id: 'folder:' + root }, x, y }) }, 'bins'),
        jsxs('div', { className: 'fml-main', children: [
          addNote ? jsx('p', { className: 'fsp-m-hint fsp-m-note', role: 'status', 'data-testid': 'media-add-note', children: addNote }, 'addn') : null,
          drop.note ? jsx('p', { className: 'fsp-m-hint fsp-m-note', role: 'status', 'data-testid': 'media-drop-note', children: drop.note }, 'dropn') : null,
          askAdd
            ? jsxs('div', { className: 'fsp-m-fold-confirm fsp-m-ask', role: 'group', 'aria-label': 'Add a large folder', 'data-testid': 'media-add-ask', title: askAdd.large.map(entry => entry.root).join('\n'), children: [
                jsx('span', { children: ['This folder is large (', ...askAdd.large.flatMap((entry, i) => [i ? '; ' : '', jsx('b', { 'data-user-text': 'folder', children: basename(entry.root) || entry.root }, 'b' + i), ` · ${entry.why}`]), '). Add anyway? Nothing is read until you press “Show files”.'] }, 't'),
                jsx('button', { type: 'button', className: 'fsp-m-btn fw-b', 'data-testid': 'media-add-ask-yes', onClick: () => void runAdd(askAdd.ask), children: 'Add anyway' }, 'y'),
                jsx('button', { type: 'button', className: 'fsp-m-btn is-ghost fw-b', 'data-testid': 'media-add-ask-no', onClick: () => setAskAdd(null), children: 'Cancel' }, 'n')
              ] }, 'ask')
            : null,
          // fix-141 (p13b-med item 2 kept through w36-media): an unplugged approved folder keeps its offline row under the
          // shown place (Resolve keeps offline media listed), so the folder bar never hides that a drive is gone.
          // w39-face 9: Remove folder… from the sidebar asks with the folder bar's own confirm wherever the artist is.
          confirmRoot && !(filesMode && folders) ? jsx(MediaFolderConfirm, { root: confirmRoot, onRemove: root => void removeRoot(root), onCancel: () => setConfirmRoot(null) }, 'fold-confirm') : null,
          filesMode && folders ? jsx(MediaFolderBar, { folders: { ...folders, roots: shownRoot ? [shownRoot, ...roots.filter(root => root !== shownRoot && isOffline(offlineRoots, root))] : [] }, now, confirmRoot, onAskRemove: root => setConfirmRoot(current => (current === root ? null : root)), onRemove: root => void removeRoot(root), onCancel: () => setConfirmRoot(null), offline: offlineRoots }, 'folders') : null,
          filesMode && folders && folders.error && !listing && !onlyOfflineErrors(folders.error, offlineRoots) ? jsxs('div', { className: 'fsp-m-hint is-error fsp-m-note', role: 'alert', 'data-testid': 'media-files-error', children: [`Your folders could not be read completely. ${files.length ? 'The files that could be read are shown.' : 'No file could be read.'} `, jsx(FailureDetails, { message: folders.error, testid: 'media-files-error-details' }, 'd')] }, 'ferr') : null,
          unavailable.length && !filesMode ? jsx('p', { className: 'fsp-m-hint fsp-m-note', children: `${unavailable.join(' and ')} media ${unavailable.length === 1 ? 'is' : 'are'} unavailable right now.` }, 'un') : null,
          issue ? jsx('p', { className: 'fsp-m-hint is-error fsp-m-note', role: 'alert', children: issue }, 'issue') : null,
          picked.length && !filesMode && !cutPick
            ? jsxs('div', { className: 'fsp-m-selbar', 'data-testid': 'media-selbar', children: [
                jsx('b', { children: `${picked.length} selected` }, 'n'),
                unkeptPicked.length ? jsx(FwButton, { 'data-testid': 'media-keep-all', disabled: busy, onClick: () => keep(unkeptPicked), children: busy ? 'Keeping…' : `Keep ${unkeptPicked.length === picked.length ? 'all' : unkeptPicked.length}` }, 'k') : null,
                pickedImages.length === 2 && picked.length === 2 ? jsx(FwButton, { 'data-testid': 'media-compare-open', title: 'Side by side: the two pictures, A | B', onClick: () => setComparing(picked.slice()), children: 'Side by side' }, 'c') : null,
                jsx('span', { className: 'fsp-spacer' }, 'g'),
                jsx(FwButton, { variant: 'ghost', onClick: () => setPicked([]), children: 'Clear selection' }, 'x')
              ] }, 'selbar')
            : null,
          jsxs('div', { className: 'fml-body', onDoubleClick: onBodyDouble, children: [centre, inspector] }, 'body')
        ] }, 'main')
      ] }, 'shell')
    ]
  })
}

const MEDIA_LIBRARY_CSS = `
.fsp-m-marksrow{position:absolute;z-index:1;left:6px;top:6px;display:flex;gap:4px;max-width:calc(100% - 40px);flex-wrap:wrap}
.fsp-m-marksrow .fsp-m-badge{position:static}
.fsp-m-badge.is-rej{color:#ff9a8f}
.fsp-m-tile[data-rejected=true] .fsp-m-img{opacity:.45}
.fsp-m-libmore{grid-column:1 / -1;min-height:3.5rem}
.fsp-m-morebox{display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:center}
.fsp-m-keep.is-toggle{cursor:pointer}
.fsp-m-badge.is-layers{position:absolute;right:6px;bottom:6px;font-variant-numeric:tabular-nums}
`

// Several picked: their pictures and a count, in the same frame.
function MultiInspector({ ownerScope, items, onHide }) {
  return jsx(InspectorShell, { onHide, children: [
    jsx(InspectorHead, { name: `${items.length} selected`, meta: '', testid: 'media-insp-head' }, 'h'),
    jsx('ul', { className: 'fsp-m-mini', 'data-testid': 'media-detail', children: items.map(item => jsx('li', { children: jsx(FilmSuiteThumb, { ownerScope, item, className: 'fsp-m-img' }) }, item.id)) }, 'm')
  ] })
}
function InspectorShell({ onHide, children }) {
  return jsx(InspectorFrame, { label: 'Details', title: 'Details', testid: 'media-inspector', className: 'fml-insp', onHide, hideTitle: 'Close (Esc)', children })
}

export { FilmSuiteMedia };
