// The Script page's Previz commands for Hermes (continuo_suite_action script_previz_*). Kept outside script-write.js,
// which sits at the 800-line source limit. Each row runs the same live handler as the Previz control it stands for.
const SHOT_PAYLOAD = 'shot: a shot id (sh-xxxxxxxx).'

function previzCommands(live, refuse) {
  const byShot = (handler, p) => (typeof p.shot === 'string' && handler ? handler(p.shot) : refuse('script_bad_payload', SHOT_PAYLOAD))
  return [
    // w20-plan2: Keep frame, the same handler as the inspector's Keep frame.
    { id: 'previz_keep', agent: true, run: p => byShot(live.previzKeep, p) },
    // VID-214: Use as blockout, the same handler as Previz > More > Use as blockout. Without the Previz view the live
    // handler is not set, so the answer says what is missing in the artist's words.
    { id: 'previz_blockout', agent: true, run: p => (typeof p.shot !== 'string' ? refuse('script_bad_payload', SHOT_PAYLOAD)
      : live.previzBlockout ? live.previzBlockout(p.shot) : refuse('script_previz_closed', 'Previz is not open. The script_view {view: previz} action opens it on the Script page.')) }
  ]
}

export { previzCommands }
