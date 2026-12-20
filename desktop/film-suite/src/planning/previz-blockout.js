// "Use as blockout" (VID-214): one handler for Previz > More > Use as blockout and for Hermes' script_previz_blockout
// {shot}. It asks the backend what the References target renders for the shot's length and aspect, renders the shot's
// camera move as the normal-pass clip at exactly that canvas and frame count, writes it as an mp4 into the project's
// media/ (/projects/previz/clip), stages the shot's kept Previz frame and hands both to Video as one request:
// Reference clip 1 + keyframe 1 + the take's length + the <Video 1> lines. The clip goes in as a Reference clip, never
// as the Motion guide: the reference clip followed the camera better in the measured takes. Only the page can do it
// (only the renderer has the frames), so Hermes reaches it through the page.
import { rest } from "../shared/api/runtime.js";
import { $shootControlRequest } from "../media/control/media-control.js";
import { keptTakeLength } from "../shoot/parts/take-length.js";
import { currentGenerationCatalog } from "../catalog/descriptors.js";
import { stageOpeningFrame } from "../image/components/fim-model-header.js";
import { frameSignature } from "./previz-eval.js";
import { blockoutPlan } from "./blockout-plan.js";

const ok = applied => ({ ok: true, reason_code: null, message: null, applied })
const refuse = (reason_code, message) => ({ ok: false, reason_code, message, applied: null })

const takesClips = t => t && t.mode === 'references_to_video' && Array.isArray(t.controls) && t.controls.some(c => c && c.id === 'reference_videos')

/** The References target (a local model whose target takes reference clips), from the catalog Video already read,
 *  else read now. */
async function referencesTarget() {
  const known = (currentGenerationCatalog() || []).find(takesClips)
  if (known) return known
  const payload = await rest('/generation/catalog', { method: 'GET', timeoutMs: 30_000 }).catch(() => null)
  for (const provider of (payload && Array.isArray(payload.providers) ? payload.providers : [])) {
    const hit = (Array.isArray(provider && provider.targets) ? provider.targets : []).find(takesClips)
    if (hit) return { ...hit, provider_id: hit.provider_id || provider.id }
  }
  return null
}

/** Why this shot cannot be used as a blockout now ('' = it can): Previz shown, the shot's camera, a kept frame that
 *  still shows the camera's start. */
function blockoutRefusal({ on, shot, set }) {
  if (!on) return refuse('script_previz_closed', 'Previz is not open. The script_view {view: previz} action opens it on the Script page.')
  if (!shot || !set) return refuse('script_shot_unknown', 'No such shot in the scene Previz shows.')
  if (!shot.stored || !shot.camera) return refuse('previz_no_camera', `This shot has no camera. You can set one for ${shot.number || 'the shot'} in the Previz inspector.`)
  const kept = set.kept && set.kept[shot.id]
  if (!kept || !kept.item) return refuse('previz_no_kept_frame', `No frame kept for ${shot.number || 'the shot'}. Keep frame (K) sets the keyframe for this take.`)
  if (kept.sig !== frameSignature(set, { id: shot.id, camera: shot.camera })) return refuse('previz_kept_frame_stale', `The kept frame for ${shot.number || 'the shot'} no longer matches the camera. Update frame captures the current view.`)
  return null
}

async function useAsBlockout({ on, shot, set, projectRef, ownerScope, renderNormalClip }) {
  const refused = blockoutRefusal({ on, shot, set })
  if (refused) return refused
  const target = await referencesTarget()
  if (!target) return refuse('previz_no_references_model', 'No local model takes reference clips, so Video cannot follow the camera move.')
  // The take's length, frames and canvas are the target's own (the backend's read): the clip below is rendered at
  // exactly those, so the take is never shorter than the shot unless the model cannot make a take that long.
  const plan = await blockoutPlan({ target, seconds: shot.dur, aspect: shot.camera.aspect, ask: (url, body) => rest(url, { method: 'POST', timeoutMs: 30_000, body }) })
  if (plan.refused) return refuse(plan.refused.reason_code, plan.refused.message)
  const clip = await renderNormalClip({ projectRef, set, shot: { id: shot.id, camera: shot.camera }, width: plan.width, height: plan.height, fps_num: plan.fps, fps_den: 1, frames: plan.frames })
    .catch(e => ({ ok: false, reason_code: 'previz_clip_failed', message: String((e && e.message) || e).slice(0, 200) }))
  if (!clip || clip.ok === false || typeof clip.path !== 'string') return refuse((clip && clip.reason_code) || 'previz_clip_failed', (clip && clip.message) || 'The camera clip was not made.')
  const still = await stageOpeningFrame(ownerScope, set.kept[shot.id].item)
  if (still.error) return refuse('previz_kept_frame_unavailable', `The kept frame cannot be used: ${still.error}`)
  const label = `Blockout ${shot.number || ''}`.trim()
  // The Video page answers what References holds once it placed the clip (the earlier blockout gone, an own clip that
  // left named), so Hermes reads the same slot the artist sees. Bounded: a Video page that never takes the request
  // leaves those fields out instead of holding the answer.
  let settle = () => {}
  const placed = new Promise(resolve => { settle = resolve; setTimeout(() => resolve(null), PLACED_WAIT_MS) })
  // length: the backend's take (args to submit, frames, fps, seconds), so Video sends and shows the take's own length
  $shootControlRequest.set({ kind: 'camera_reference', path: clip.path, label, keyframe: still.path, providerId: target.provider_id, targetId: target.id,
    duration: plan.duration_seconds, length: keptTakeLength(plan), aspect: plan.aspect_ratio, megapixels: plan.megapixels, fragment: clip.prompt_fragment || null,
    note: plan.note, holdsShot: plan.holds_shot, blockouts: Array.isArray(clip.camera_references) ? clip.camera_references : [], settle, n: Date.now() })
  const slot = await placed
  return ok({ shot: shot.id, clip: clip.file, target: target.id, reference_clip: 1, keyframe: 1, args: plan.args, duration_seconds: plan.duration_seconds, frames: plan.frames,
    fps: plan.fps, seconds: plan.seconds, holds_shot: plan.holds_shot, width: plan.width, height: plan.height, aspect_ratio: plan.aspect_ratio,
    ...(plan.note ? { note: plan.note } : {}), ...(slot || {}) })
}

const PLACED_WAIT_MS = 15_000

export { blockoutRefusal, referencesTarget, useAsBlockout }
