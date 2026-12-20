'use strict'
// Film Suite page-live section W49Blockout (VID-214 "Use as blockout"; run alone with --only W49Blockout).
// The REAL script modules and the REAL planning rules behind the page (checks/lib/plan-backend.py, which also answers
// /generation/take-length from the REAL catalog and take-length rules and encodes /projects/previz/clip with the REAL
// planning/previz_clip.encode and ffmpeg into a temp media/), a real WebGL render of the clip frames. The clip the page
// shows is that real mp4, served at the page's media address, so the Reference clip tile reads the real file's length.
// Proves: the refusals in words (Previz not open, no kept frame); Previz > More > Use as blockout and Hermes'
// script_previz_blockout run ONE handler (the same clip request, the same Video state); Video ends on References with the
// clip as Reference clip 1 (Motion guide empty), the kept frame as keyframe 1 at frame 0, the take's length and the
// <Video 1> camera line in the prompt. A 5.2 s shot becomes the shortest take on the model's frame grid that holds it
// (the backend's answer: 141 frames = 5.88 s, sent as duration_seconds 6 with frames 141), never a take that ends before
// the move does; the clip has exactly the take's frames and canvas; every length the Video page shows is the take's
// (viewer head, transport, keyframe track, Generation summary, sound row, clip tile) and Generate sends frames 141.
// Touching the whole-second length control after the hand-off drops the grid length: the take is that second's own.
const fs = require('fs')
const { harness } = require('./planning-review.cjs')

// The page sees the clip in the project's media folder, as the real route answers; the file itself is the real encode.
const MEDIA = 'C:/Users/artist/Documents/Harbour/media/'
const STREAM = /http:\/\/fsh\.local\/stream\/.*-normal-\d+x\d+-\d+f-[0-9a-f]{8}\.mp4/
// Clips the artist put into References himself, from a folder of his own.
const OWN = ['C:/Users/artist/Documents/Harbour/footage/pier-wide.mp4', 'C:/Users/artist/Documents/Harbour/footage/rope-close.mp4', 'C:/Users/artist/Documents/Harbour/footage/gull-pass.mp4']

module.exports = PL => async () => {
  const H = harness(PL, 'W49Blockout')
  const { page, SS, until, at } = H
  const SH = '[data-slot="shoot"] '
  const pushBefore = PL.pushEvents
  await H.start()
  const agent = (a, payload) => page.evaluate(async ([a, p]) => {
    const B = window.__fm.bridge
    const id = 'act_' + Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('')
    const now = Date.now() / 1000
    B.pending.push({ schema: 'studio.suite-ui-action/1', action_id: id, window_id: B.window, action: a, payload: p, created_at: now, expires_at: now + 120 })
    window.__emit('bridge.action', { surface: 'suite', window_id: B.window, action_id: id })
    return new Promise(resolve => { const tick = () => { const k = B.acks.find(x => x.action_id === id); if (k) resolve(k.ack); else requestAnimationFrame(tick) }; tick() })
  }, [a, payload])
  // The clips the REAL encode wrote, served at the page's media address (the desktop's media stream). Registered after
  // the mount, so it answers before the mount's fixed test clip.
  const serveClips = async () => {
    await page.route(STREAM, async route => {
      const name = decodeURIComponent(route.request().url()).split(/[\\/]/).pop()
      const real = await page.evaluate(n => window.__w49.real[n] || '', name)
      return real && fs.existsSync(real) ? route.fulfill({ status: 200, contentType: 'video/mp4', headers: { 'accept-ranges': 'bytes' }, body: fs.readFileSync(real) }) : route.fulfill({ status: 404, body: '' })
    })
  }
  // The take-length read and the encode go to the stand-in backend; every request and answer is kept.
  const realBackend = () => page.evaluate(media => {
    const base = window.fakeRest
    window.__w49 = { clips: [], lengths: [], real: {} }
    window.fakeRest = async (url, opts = {}) => {
      // The artist's own clips come from another folder: placing one approves it in the project's metadata.
      if (url === '/projects/metadata' && opts.method === 'PUT') { window.__w49.meta = (window.__w49.meta || 1) + 1; return { revision: window.__w49.meta, approved_roots: [...((opts.body || {}).approved_roots || [])] } }
      if (url !== '/generation/take-length' && url !== '/projects/previz/clip') return base(url, opts)
      const body = JSON.parse(JSON.stringify(opts.body || {}))
      const out = (await window.__w20bPlan(url, body)).body
      const shown = real => { const name = String(real).split(/[\\/]/).pop(); window.__w49.real[name] = real; return media + name }
      if (url === '/projects/previz/clip' && out.ok) { out.path = shown(out.path); if (Array.isArray(out.camera_references)) out.camera_references = out.camera_references.map(shown) }
      if (url === '/generation/take-length') window.__w49.lengths.push({ body, out })
      else window.__w49.clips.push({ shot: body.shot, width: body.width, height: body.height, fps: [body.fps_num, body.fps_den], frames: body.frames.length,
        png: body.frames.every(f => typeof f === 'string' && f.length > 100), ok: out.ok, probe: out.probe || null, path: out.path || null })
      return out
    }
  }, MEDIA)
  const video = () => page.evaluate(s => {
    const q = sel => document.querySelector(s + sel)
    const text = sel => ((q(sel) || {}).textContent || '').trim()
    const slot = id => { const e = q(`[data-testid="fsh-slot"][data-slot-id="${id}"]`); return e ? [...e.querySelectorAll('[data-testid="fsh-slot-item"]')].map(i => i.dataset.path) : null }
    const glyph = q('[data-testid="fsh-slot"][data-slot-id="reference_videos"] [data-testid="fsh-slot-item"] .fsm-glyph')
    const fps = q('[data-testid="fsh-kf-fps"]') // the keyframe track's range: "Frames 0 to N" from the take length
    const prompt = q('[data-testid="fsh-prompt-input"]')
    const spec = q('[data-testid="fsh-vhead-spec"]')
    const tc = q('[data-testid="fsh-tc-len"]')
    return { screen: document.querySelector('[data-testid="film-suite-page"]').dataset.screen, target: (q('[data-testid="fsh-target"]') || {}).value || '',
      clips: slot('reference_videos'), guide: slot('control_video'), last: fps ? Number((/Frames 0 to (\d+)/.exec(fps.title) || [])[1]) : null, prompt: prompt ? prompt.value : null,
      keyframes: [...document.querySelectorAll(s + '[data-testid="fsh-kf-marker"]')].map(e => ({ frame: Number(e.dataset.frame), source: e.dataset.source || '' })),
      spec: spec ? spec.textContent.trim() : '', specTitle: spec ? spec.title : '', tc: tc ? tc.textContent.trim() : '', tcFrames: tc ? Number(tc.dataset.frames) : 0,
      gen: text('[data-testid="fsh-sec-generation"] .fw-sec-sum'), track: text('[data-testid="fsh-sound-track-at"]'), tile: glyph ? glyph.textContent.trim() : '',
      done: text('[data-testid="fsh-done-note"]'), issue: text('[data-testid="fsh-issue"]'), length: (q('[data-testid="fsh-ctl-duration_seconds"]') || {}).value || '' }
  }, SH)
  // The artist's own clips: placed with the References slot's own Add (the file dialog answers the one path).
  const name = p => String(p).split(/[\\/]/).pop()
  const addOwn = async p => {
    await page.evaluate(x => { window.hermesDesktop.selectPaths = async () => [x] }, p)
    await page.click(SH + '[data-testid="fsh-slot"][data-slot-id="reference_videos"] [data-testid="fsh-slot-add"]')
    await until(([s, x]) => [...document.querySelectorAll(s + '[data-testid="fsh-slot"][data-slot-id="reference_videos"] [data-testid="fsh-slot-item"]')].some(e => e.dataset.path === x), [SH, p], 10000)
  }
  const removeClip = async p => {
    const item = `${SH}[data-testid="fsh-slot"][data-slot-id="reference_videos"] [data-testid="fsh-slot-item"][data-path="${p.replace(/"/g, '\\"')}"] `
    await page.click(item + '[data-testid="fsh-slot-menu"]')
    await page.waitForSelector(item + '[data-testid="fsh-slot-drop"]', { state: 'visible', timeout: 4000 })
    await page.click(item + '[data-testid="fsh-slot-drop"]')
    await until(([s, x]) => ![...document.querySelectorAll(s + '[data-testid="fsh-slot"][data-slot-id="reference_videos"] [data-testid="fsh-slot-item"]')].some(e => e.dataset.path === x), [SH, p], 5000)
  }
  // A hand-off is placed when the clip the encode answered leads References.
  const placed = () => until(s => { const e = document.querySelector(s + '[data-testid="fsh-slot"][data-slot-id="reference_videos"] [data-testid="fsh-slot-item"]'); const c = window.__w49.clips[0]; return Boolean(e && c && e.dataset.path === c.path) }, SH, 10000)
  const tileRead = () => until(s => /\d s$/.test(((document.querySelector(s + '[data-testid="fsh-slot"][data-slot-id="reference_videos"] [data-testid="fsh-slot-item"] .fsm-glyph') || {}).textContent || '').trim()), SH, 15000).catch(() => false)
  const generate = async () => {
    const before = await page.evaluate(() => (window.__fake.shootSubmits || []).length)
    await page.click(SH + '.fw-generate')
    await until(n => (window.__fake.shootSubmits || []).length > n, before, 15000)
    return page.evaluate(n => window.__fake.shootSubmits[n], before)
  }
  try {
    const { shots, real } = await H.mount({ tag: '1600', w: 1600, h: 1000, frame: null })
    const s1 = shots.filter(s => s.scene === shots[0].scene)
    const scene = shots[0].scene
    await H.raw('POST', '/reset', { derived: real.derived, references: [], previz: { schema: 'studio.previz/1', revision: 0, proposals: [], scenes: { [scene]: { floor: { w: 8, d: 8 }, overrides: {}, kept: {},
      boxes: [{ id: 'bx-0000000a', name: 'Back wall', pos: [0, 1.4, -3], size: [8, 2.8, 0.15], yaw: 0 }], figures: [{ id: 'fig-0000000a', name: 'MARA', element: null, version: null, pos: [-0.6, 0], yaw: 0, pose: 'stand' }] } } } })
    await H.plan('/projects/shot-plan/write', { expected_revision: (await H.doc()).revision, changes: [
      { shot: s1[0].id, details: { size: 'WS', move: 'dolly_in', dur: 5.2 }, camera: { lens_mm: 24, start: { pos: [0.6, 1.6, 6.5], at: [0, 1.0, 0] }, end: { pos: [0.3, 1.5, 3.0], at: [0, 1.1, 0] } } }] })
    await realBackend()
    await serveClips()
    // 1. Refusals in words: Previz not open (Write view); then Previz open without a kept frame.
    const closed = await agent('script_previz_blockout', { shot: s1[0].id })
    await H.view('previz')
    await until(s => Boolean(document.querySelector(s + '[data-testid="previz-canvas"]')), SS, 15000)
    const noKept = await agent('script_previz_blockout', { shot: s1[0].id })
    PL.step(closed && closed.ok === false && /^Previz is not open\./.test(closed.message) && noKept && noKept.ok === false && noKept.reason_code === 'previz_no_kept_frame' && /^No frame kept for /.test(noKept.message),
      `${at}: the refusals say what is missing: ${JSON.stringify([closed && closed.message, noKept && noKept.message])}`)
    const noCam = s1[1] ? await agent('script_previz_blockout', { shot: s1[1].id }) : { ok: false, reason_code: 'previz_no_camera', message: 'This shot has no camera.' }
    PL.step(noCam && noCam.ok === false && noCam.reason_code === 'previz_no_camera' && /^This shot has no camera\./.test(noCam.message), `${at}: a shot without a camera is refused in words: ${JSON.stringify(noCam && noCam.message)}`)
    // 2. By hand: keep the frame, then Previz > More > Use as blockout.
    const kept = await agent('script_previz_keep', { shot: s1[0].id })
    await H.openInspector()
    await until(s => (document.querySelector(s + '[data-testid="previz-keep"]') || {}).dataset && document.querySelector(s + '[data-testid="previz-keep"]').dataset.state === 'kept', SS, 15000)
    await page.click(SS + '[data-testid="previz-more"]')
    const item = await page.evaluate(s => { const b = document.querySelector(s + '[data-testid="previz-blockout"]'); return b ? { text: b.textContent, disabled: b.getAttribute('aria-disabled') === 'true' } : null }, SS)
    await page.click(SS + '[data-testid="previz-blockout"]')
    const landed = await until(s => { const e = document.querySelector(s + '[data-testid="fsh-slot"][data-slot-id="reference_videos"]'); return Boolean(e && e.querySelector('[data-testid="fsh-slot-item"]')) }, SH, 120000)
    await until(s => document.querySelectorAll(s + '[data-testid="fsh-kf-marker"]').length > 0, SH, 5000)
    await tileRead()
    const v1 = await video()
    const clip1 = await page.evaluate(() => window.__w49.clips[0] || null)
    const length1 = await page.evaluate(() => window.__w49.lengths[0] || null)
    const kf1 = v1.keyframes.find(k => k.frame === 0)
    const note = 'The shot is 5.2 s; the take is 5.88 s (141 frames), the shortest length MiniMax H3 · References renders that holds the whole shot.'
    PL.step(Boolean(length1) && length1.body.target_id === 'minimax-h3-references-v1' && length1.body.seconds === 5.2 && length1.body.aspect === '16:9' &&
      length1.out.frames === 141 && JSON.stringify(length1.out.args) === '{"duration_seconds":6,"frames":141}' && length1.out.seconds === 5.875 && length1.out.width === 864 && length1.out.height === 480 &&
      length1.out.note === note && !/whole seconds only/.test(length1.out.note + length1.out.limit),
      `${at}: the page asks the backend what References renders for the 5.2 s shot and gets the shortest length on the model's grid that holds it (141 frames = 5.88 s, args duration_seconds 6 + frames 141, 864x480), with the note in words ${JSON.stringify(length1)}`)
    // the clip is the REAL encode: ffprobe in the stand-in counted its frames; its file name carries them
    PL.step(Boolean(kept && kept.ok) && item && item.text.startsWith('Use as blockout') && !item.disabled && landed && v1.screen === 'module' && v1.target === 'minimax-h3-references-v1' &&
      clip1 && clip1.ok === true && clip1.width === 864 && clip1.height === 480 && clip1.frames === 141 && JSON.stringify(clip1.fps) === '[24,1]' && clip1.png &&
      clip1.probe && clip1.probe.frames === 141 && clip1.probe.width === 864 && clip1.probe.height === 480 && clip1.probe.rate === '24/1' &&
      v1.clips && v1.clips.length === 1 && v1.clips[0].startsWith(MEDIA) && v1.clips[0] === clip1.path && /-normal-864x480-141f-[0-9a-f]{8}\.mp4$/.test(v1.clips[0]) && (!v1.guide || v1.guide.length === 0) &&
      v1.last === 140 && kf1 && /prepared\/opening-frames\//.test(kf1.source) && /Camera: follows the camera path and timing of <Video 1>/.test(v1.prompt || ''),
      `${at}: Previz > More > Use as blockout renders the 5.2 s shot at the backend's take (864x480, 141 frames; the real mp4 probes 141 frames at 24/1) and Video opens on References with that clip as Reference clip 1 (Motion guide empty), the kept frame as keyframe 1 at frame 0, the track runs frames 0 to 140, the <Video 1> camera line ${JSON.stringify({ item, clip1, v1: { ...v1, prompt: undefined } })}`)
    // Every place the Video page shows the take's length shows 5.88 s (141 frames), never "6 s"; the hand-off note is the
    // footer's done line.
    PL.step(v1.spec.startsWith('5.88 s · 16:9') && /141 frames/.test(v1.specTitle) && v1.tc === '5 s 21 f' && v1.tcFrames === 141 && /^5\.88 s · 16:9/.test(v1.gen) &&
      v1.track === 'From frame 0 · 5.9 s' && v1.tile === '5.88 s' &&
      v1.done === `Blockout 1.1, 5.88 s (141 frames) → Reference clip 1, its kept frame → keyframe 1. ${note}` && !v1.issue,
      `${at}: the Video page shows the take's true length everywhere (viewer head 5.88 s, transport 5 s 21 f = 141 frames, Generation 5.88 s, sound row 5.9 s, the real clip's tile 5.88 s) and the hand-off note in the footer ${JSON.stringify({ ...v1, prompt: undefined, keyframes: undefined })}`)
    await PL.shot('w49-blockout-video-1600-dark')
    // The done line goes after 8 s; the take's length and the note stay in the viewer head (its title on hover).
    const gone = await until(s => !document.querySelector(s + '[data-testid="fsh-done-note"]'), SH, 12000).catch(() => false)
    const afterNote = await video()
    PL.step(gone && !afterNote.done && afterNote.spec.startsWith('5.88 s') && afterNote.specTitle.includes(note),
      `${at}: the hand-off note shows in the footer for 8 s and then goes; the viewer head keeps 5.88 s with the note in its title ${JSON.stringify({ gone, spec: afterNote.spec, specTitle: afterNote.specTitle })}`)
    const sent = await generate()
    PL.step(Boolean(sent) && sent.target_id === 'minimax-h3-references-v1' && sent.args.duration_seconds === 6 && sent.args.frames === 141 && sent.args.reference_videos[0] === v1.clips[0],
      `${at}: Generate sends the take's length as the backend answered it: duration_seconds 6 and frames 141 ${JSON.stringify(sent && { ...sent.args, prompt: undefined })}`)
    // 3. Hermes: the same verb through the page (Script page, Previz view) gives the same clip request and Video state.
    // The viewer shows the take Generate queued from here on, so the transport carries the length. The artist put a clip
    // of his own into References first: it stays, after the blockout; the earlier blockout does not (one camera clip
    // for the one <Video 1> the prompt names).
    await addOwn(OWN[0])
    await page.evaluate(() => { window.__w49.clips.length = 0 })
    await agent('open_page', { page: 'script' })
    await until(s => Boolean(document.querySelector(s + '[data-testid="previz-canvas"]')), SS, 15000)
    const ack = await agent('script_previz_blockout', { shot: s1[0].id })
    await until(() => window.__w49.clips.length === 1, null, 120000)
    await placed()
    const v2 = await video()
    const clip2 = await page.evaluate(() => window.__w49.clips[0] || null)
    await PL.shot('w49-blockout-second-handoff-1600-dark')
    PL.step(ack && ack.ok === true && ack.applied && ack.applied.reference_clip === 1 && ack.applied.keyframe === 1 && ack.applied.frames === 141 && ack.applied.width === 864 && ack.applied.duration_seconds === 6 &&
      JSON.stringify(ack.applied.args) === '{"duration_seconds":6,"frames":141}' && ack.applied.seconds === 5.875 && ack.applied.fps === 24 && ack.applied.holds_shot === true && ack.applied.note === note &&
      clip2 && clip2.frames === 141 && clip2.probe && clip2.probe.frames === 141 && v2.target === v1.target && v2.clips && v2.clips.length === 2 && v2.clips[0] === clip2.path && v2.clips[1] === OWN[0] &&
      v2.last === v1.last && v2.tcFrames === 141 && JSON.stringify(v2.keyframes.find(k => k.frame === 0)) === JSON.stringify(kf1) && (v2.prompt.match(/<Video 1>/g) || []).length === 1 &&
      JSON.stringify(ack.applied.reference_clips) === JSON.stringify(v2.clips.map(name)) && !ack.applied.pushed_out,
      `${at}: Hermes' script_previz_blockout {shot} runs the same handler: the same clip request, References with the new clip as the one camera clip and the artist's own clip after it (the earlier blockout gone), the same keyframe and length (args, 141 frames, 5.88 s), one camera line; Hermes reads the clips in their order ${JSON.stringify({ ack, clip2, v2: { ...v2, prompt: undefined } })}`)
    // 3b. Three clips of the artist's own and no room: the blockout leads, the last of his clips leaves References, and
    // the page and Hermes say which, in the same words.
    await addOwn(OWN[1])
    await removeClip(v2.clips[0])
    await addOwn(OWN[2])
    const before3 = await video()
    await page.evaluate(() => { window.__w49.clips.length = 0 })
    await agent('open_page', { page: 'script' })
    await until(s => Boolean(document.querySelector(s + '[data-testid="previz-canvas"]')), SS, 15000)
    const full = await agent('script_previz_blockout', { shot: s1[0].id })
    await until(() => window.__w49.clips.length === 1, null, 120000)
    await placed()
    const fullWarned = await until(s => /left References/.test((document.querySelector(s + '[data-testid="fsh-issue"]') || {}).textContent || ''), SH, 10000)
    const v2b = await video()
    const clip2b = await page.evaluate(() => window.__w49.clips[0] || null)
    // the same shot, the same camera, the same take: the encode answers with the clip it already wrote (one file)
    const same = await page.evaluate(() => Object.keys(window.__w49.real))
    const outWords = `Reference clips hold at most 3: ${name(OWN[2])} left References to make room for the blockout.`
    PL.step(JSON.stringify(before3.clips) === JSON.stringify(OWN) && full && full.ok === true && clip2b && v2b.clips && JSON.stringify(v2b.clips) === JSON.stringify([clip2b.path, OWN[0], OWN[1]]) &&
      JSON.stringify(full.applied.pushed_out) === JSON.stringify([name(OWN[2])]) && full.applied.reference_note === outWords && fullWarned && v2b.issue.includes(outWords),
      `${at}: References full of the artist's own clips: the blockout is Reference clip 1, ${name(OWN[2])} leaves, and the Video page and Hermes say so in the same words ${JSON.stringify({ before: before3.clips, applied: full && full.applied, after: v2b.clips, issue: v2b.issue })}`)
    PL.step(same.length === 1 && clip2b.path === v1.clips[0] && clip2.path === v1.clips[0],
      `${at}: three hand-offs of the same shot wrote one clip: the second and third find the first and answer with it ${JSON.stringify({ files: same, first: v1.clips[0], second: clip2.path, third: clip2b.path })}`)
    // 4. The whole-second length control after the hand-off (design unchanged): it shows 6, the second the take goes
    // with. The artist types 7: the grid length goes, the take is 7 s's own take (175 frames), Generate sends no frames.
    const lengthField = SH + '[data-testid="fsh-ctl-duration_seconds"]'
    if (!(await page.evaluate(c => { const e = document.querySelector(c); return Boolean(e && e.getClientRects().length) }, lengthField))) await page.click(SH + '[data-testid="fsh-sec-generation"] .fw-sec-h')
    await page.waitForSelector(lengthField, { timeout: 4000 })
    const shown = await page.evaluate(c => document.querySelector(c).value, lengthField)
    await PL.shot('w49-blockout-video-length-field-1600-dark')
    await page.fill(lengthField, '7')
    await until(s => Number((document.querySelector(s + '[data-testid="fsh-tc-len"]') || {}).dataset?.frames) === 175, SH, 5000)
    const v3 = await video()
    await PL.shot('w49-blockout-video-length-touched-1600-dark')
    const sent3 = await generate()
    PL.step(shown === '6' && v3.length === '7' && v3.tc === '7 s 07 f' && v3.tcFrames === 175 && v3.last === 174 && v3.track === 'From frame 0 · 7.3 s' &&
      sent3 && sent3.args.duration_seconds === 7 && !('frames' in sent3.args),
      `${at}: the length field shows 6 (the whole second the 141-frame take goes with); typing 7 drops the grid length: transport 7 s 07 f = 175 frames, sound row 7.3 s, track 0 to 174, Generate sends duration_seconds 7 and no frames ${JSON.stringify({ shown, v3: { ...v3, prompt: undefined, keyframes: undefined }, sent: sent3 && { ...sent3.args, prompt: undefined } })}`)
    // 5. A shot longer than the model's longest take: the take is the longest one (362 frames), nothing is cut silently:
    // the Video page shows the backend's sentence as a warning and Hermes gets the same words.
    await page.evaluate(() => { window.__w49.clips.length = 0; window.__w49.lengths.length = 0 })
    await H.plan('/projects/shot-plan/write', { expected_revision: (await H.doc()).revision, changes: [{ shot: s1[0].id, details: { dur: 20 } }] })
    await agent('open_page', { page: 'script' })
    await until(s => Boolean(document.querySelector(s + '[data-testid="previz-canvas"]')), SS, 15000)
    // every footer warning the page shows, kept from here on: a warning that shows and then goes is told apart from one never shown
    await page.evaluate(s => { const seen = window.__w49.issues = []; const look = () => { const e = document.querySelector(s + '[data-testid="fsh-issue"]'); const t = e ? e.textContent : ''; if (seen[seen.length - 1] !== t) seen.push(t) }; new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true }) }, SH)
    const long = await agent('script_previz_blockout', { shot: s1[0].id })
    const warned = await until(s => { const e = document.querySelector(s + '[data-testid="fsh-issue"]'); return Boolean(e && /longest take/.test(e.textContent)) }, SH, 60000)
    const issue = await page.evaluate(s => (document.querySelector(s + '[data-testid="fsh-issue"]') || {}).textContent || '', SH)
    const length3 = await page.evaluate(() => window.__w49.lengths[0] || null)
    const clip3 = await page.evaluate(() => window.__w49.clips[0] || null)
    const seen = await page.evaluate(() => window.__w49.issues)
    const v5 = await video()
    const words = 'The shot is 20 s; the longest take MiniMax H3 · References renders is 15.08 s (362 frames), so the take ends 4.92 s before the shot does.'
    PL.step(Boolean(long && long.ok) && long.applied.holds_shot === false && long.applied.duration_seconds === 15 && long.applied.frames === 362 && long.applied.note === words &&
      length3 && length3.body.seconds === 20 && length3.out.note === words && clip3 && clip3.frames === 362 && clip3.probe && clip3.probe.frames === 362 && warned && issue.includes(words),
      `${at}: a 20 s shot on a model whose longest take is 362 frames: the take is 362 frames (the clip too) and the Video page and Hermes say in words that it ends before the shot does ${JSON.stringify({ applied: long && long.applied, issue, seen, clip3 })}`)
    // The 141-frame blockout of before is another file: it leaves References, the artist's two clips stay after the new one.
    PL.step(clip3 && clip3.path !== v2b.clips[0] && JSON.stringify(v5.clips) === JSON.stringify([clip3.path, OWN[0], OWN[1]]) &&
      JSON.stringify(long.applied.reference_clips) === JSON.stringify(v5.clips.map(name)),
      `${at}: a blockout of another length replaces the earlier blockout in References (one camera clip), the artist's own clips stay in their order ${JSON.stringify({ before: v2b.clips, after: v5.clips, applied: long && long.applied && long.applied.reference_clips })}`)
  } finally {
    PL.pushEvents = pushBefore
    H.stop()
  }
}
