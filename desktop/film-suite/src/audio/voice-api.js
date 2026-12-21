// Audio page, Create (lane fs-voice): the page's door to the /voice routes. Every call here is also an
// agent tool (continuo_voice_*), so the page and Hermes read the same answers.
import { rest } from "../shared/api/runtime.js";

const isObj = value => value !== null && typeof value === 'object' && !Array.isArray(value)

/** The project as the voice routes name it (id, plus the folder when the context has one). */
function voiceProjectRef(project) {
  if (!project || typeof project.project_id !== 'string' || !project.project_id.trim()) return null
  const directory = typeof project.directory === 'string' ? project.directory.trim() : ''
  return { project_id: project.project_id, ...(directory ? { directory } : {}) }
}

function voiceFailure(payload, fallback) {
  if (isObj(payload) && isObj(payload.error) && typeof payload.error.message === 'string') return payload.error.message
  if (isObj(payload) && typeof payload.detail === 'string') return payload.detail
  return fallback
}

async function call(path, body, fallback, timeoutMs = 30_000) {
  let payload
  try {
    payload = await rest(path, { method: 'POST', body, timeoutMs })
  } catch (error) {
    const out = new Error(fallback); out.code = 'unreachable'; throw out
  }
  if (!isObj(payload) || payload.error || payload.detail) {
    const out = new Error(voiceFailure(payload, fallback))
    out.code = isObj(payload) && isObj(payload.error) && typeof payload.error.code === 'string' ? payload.error.code : 'failed'
    throw out
  }
  return payload
}

const EMPTY_STATE = Object.freeze({ revision: 0, voices: [], characters: {}, lines: [], takes: {} })

function normalizeState(payload) {
  return {
    revision: Number(payload.revision) || 0,
    voices: Array.isArray(payload.voices) ? payload.voices : [],
    characters: isObj(payload.characters) ? payload.characters : {},
    lines: Array.isArray(payload.lines) ? payload.lines : [],
    takes: isObj(payload.takes) ? payload.takes : {}
  }
}

const readVoiceState = async ref => normalizeState(await call('/voice/state/read', { project_ref: ref }, 'The voices could not be read.'))

/** Write the whole voice document against its revision; on a conflict the caller re-reads. */
async function writeVoiceState(ref, state, change) {
  const next = change({ voices: state.voices, characters: state.characters, lines: state.lines, takes: state.takes })
  const out = await call('/voice/state/write', { project_ref: ref, expected_revision: state.revision, state: next }, 'The voices could not be saved.')
  return normalizeState(out)
}

const readVoiceTargets = async () => {
  const out = await call('/voice/targets', { check: true }, 'The voice models could not be listed.', 60_000)
  return Array.isArray(out.targets) ? out.targets : []
}

const importVoices = (ref, paths, sourceRoots) =>
  call('/voice/import', { project_ref: ref, paths, source_roots: sourceRoots, transcribe: true }, 'The clips could not be imported.', 600_000)

const transcribeVoice = (ref, voiceId) => call('/voice/transcribe', { project_ref: ref, voice_id: voiceId }, 'The clip could not be read.', 300_000)

const generateLine = (ref, lineId, targetId, count, values) =>
  call('/voice/generate', { project_ref: ref, line_id: lineId, target_id: targetId, count, values, by: 'artist' }, 'The line could not be spoken.', 60_000)

const listTakes = async (ref, lineId) => {
  const out = await call('/voice/takes', { project_ref: ref, ...(lineId ? { line_id: lineId } : {}) }, 'The takes could not be listed.')
  return Array.isArray(out.takes) ? out.takes : []
}

/** A recording becomes a take of the line (the drop zone): copied into the project, sha256 + length recorded. */
const importTake = (ref, lineId, path, sourceRoots) =>
  call('/voice/take/import', { project_ref: ref, line_id: lineId, path, source_roots: sourceRoots, by: 'artist' }, 'The recording could not be added as a take.', 120_000)

/** The take's words with their times (local recognizer), kept on the take; /voice/takes then carries them. */
const readTakeWords = (ref, studioJobId) => call('/voice/take/words', { project_ref: ref, studio_job_id: studioJobId }, 'The take’s words could not be read.', 600_000)

/** Re-cut pauses (E15 ⑭): the pauses between the take's words set without re-speaking; answers the NEW take. */
const recutTake = (ref, studioJobId, { gaps = {}, maxPause = null, endPause = null } = {}) =>
  call('/voice/take/recut', { project_ref: ref, studio_job_id: studioJobId, gaps, ...(maxPause !== null ? { max_pause: maxPause } : {}), ...(endPause !== null ? { end_pause: endPause } : {}), by: 'artist' }, 'The pauses could not be re-cut.', 120_000)

/** The Audio page's History of this project (you and Hermes), kept with the project. */
const readHistory = async ref => { const out = await call('/voice/history/read', { project_ref: ref }, 'The history could not be read.'); return Array.isArray(out.entries) ? out.entries : [] }
const addHistory = (ref, text, by = 'artist') => call('/voice/history/add', { project_ref: ref, text: String(text).slice(0, 200), by: by === 'hermes' ? 'hermes' : 'artist' }, 'The history could not be saved.').catch(() => null)

const setTake = (ref, studioJobId, fields) => call('/voice/take/set', { project_ref: ref, studio_job_id: studioJobId, ...fields }, 'The take could not be changed.')

const matchLevel = (ref, lineId, reset = false) => call('/voice/match', { project_ref: ref, line_id: lineId, reset }, 'The levels could not be matched.', 60_000)

/** A finished take with its gain, as an object URL for the page's player. */
async function takeSoundUrl(ref, studioJobId) {
  const out = await call('/voice/take/sound', { project_ref: ref, studio_job_id: studioJobId }, 'The take could not be played.', 60_000)
  const bytes = Uint8Array.from(atob(String(out.data_b64 || '')), c => c.charCodeAt(0))
  return URL.createObjectURL(new Blob([bytes], { type: out.mime || 'audio/flac' }))
}

/** "Add to Cut": the take lands on the Dialogue track (A1) in one timeline revision. */
async function takeToCut(ref, studioJobId) {
  const read = await rest('/projects/timeline/read', { method: 'POST', body: { project_ref: ref, resolve: false }, timeoutMs: 30_000 }).catch(() => null)
  const revision = isObj(read) && Number.isFinite(Number(read.revision)) ? Number(read.revision) : 0
  return call('/voice/take/to-cut', { project_ref: ref, studio_job_id: studioJobId, expected_revision: revision, role: 'dialogue', by: 'artist' }, 'The take could not be added to the cut.')
}

/** "[softer, to himself] Your mother ..." <-> { direction, text }. */
function splitDirection(value) {
  const m = /^\s*\[([^\]]*)\]\s*/.exec(String(value || ''))
  return m ? { direction: m[1].trim(), text: String(value).slice(m[0].length) } : { direction: '', text: String(value || '') }
}
const joinDirection = line => (line && line.direction ? `[${line.direction}] ` : '') + (line ? line.text : '')

/** w35-ui item A: a description voice's id (store: voice_ + 12 hex). */
function newVoiceId() {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  return 'voice_' + [...bytes].map(b => b.toString(16).padStart(2, '0')).join('')
}
function newLineId() {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  return 'line_' + [...bytes].map(b => b.toString(16).padStart(2, '0')).join('')
}

export { EMPTY_STATE, addHistory, generateLine, importTake, importVoices, readHistory, readTakeWords, recutTake, joinDirection, listTakes, matchLevel, newLineId, newVoiceId, readVoiceState, readVoiceTargets, setTake, splitDirection, takeSoundUrl, takeToCut, transcribeVoice, voiceFailure, voiceProjectRef, writeVoiceState }


// --- music (lane w17-acre): the /music/gen routes; each is also an agent tool (continuo_music_gen_*) ---------------
/** The local music targets with the controls each model really takes (and their readiness). */
async function readMusicTargets() {
  const out = await call('/music/gen/targets', { check: true }, 'The music models could not be read.', 30_000)
  return Array.isArray(out.targets) ? out.targets : []
}
/** The project's music takes (state, stage, %, notes, measured seconds, peak, loudness, recipe). */
async function listMusicTakes(ref) {
  const out = await call('/music/gen/takes', { project_ref: ref }, 'The music takes could not be read.', 30_000)
  return Array.isArray(out.takes) ? out.takes : []
}
/** Make `count` takes on one local music target; answers at once with the take ids. */
async function generateMusic(ref, targetId, values, count) {
  return call('/music/gen/generate', { project_ref: ref, target_id: targetId, values, count }, 'The music could not be started.', 30_000)
}

function stopAudioTake(family, ref, id) {
  const path = family === 'music' ? '/music/gen/stop' : '/voice/stop'
  return call(path, { project_ref: ref, take_id: id }, 'The take could not be stopped.', 120_000)
}

export { generateMusic, listMusicTakes, readMusicTargets, stopAudioTake }
