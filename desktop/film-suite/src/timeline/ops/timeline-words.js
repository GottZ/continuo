// What an edit is called, in the editor's words (lane w39-words). Twin of
// backend/film-suite/dashboard/timeline/words.py: the same table, checked by tests/backend/test_w39_words.py.
// One phrase per timeline op, the word the artist's own edits use for the same action (Blade, Swap take, ...).
export const OP_WORDS = Object.freeze({
  "add_alternative": "Add alternative",
  "add_audio_track": "Add sound track",
  "add_hold": "Add hold",
  "add_marker": "Add marker",
  "add_speed_key": "Add speed key",
  "add_timeline": "New cut",
  "add_transition": "Add transition",
  "append": "Add to end",
  "auto_duck": "Duck music",
  "bind_place": "Own alternatives",
  "clear_volume_keys": "Clear volume keys",
  "delete": "Delete",
  "delete_timeline": "Delete cut",
  "duplicate_timeline": "Duplicate cut",
  "extract_range": "Extract IN–OUT",
  "fit_to_beats": "Fit to beats",
  "fit_to_fill": "Fit to fill",
  "freeze_frame": "Freeze frame",
  "insert": "Insert",
  "lift_range": "Lift IN–OUT",
  "link_sound": "Detach sound",
  "move": "Move",
  "move_marker": "Move marker",
  "move_speed_key": "Move speed key",
  "overwrite": "Place on track",
  "place_audio": "Place sound",
  "place_music": "Place song",
  "swap_music_source": "Replace sound file",
  "place_with_parent": "Place continuation",
  "put_slot": "Update shot takes",
  "remove_audio_track": "Remove sound track",
  "remove_marker": "Remove marker",
  "remove_music": "Remove song",
  "remove_speed_key": "Remove speed key",
  "remove_transition": "Remove transition",
  "remove_volume_key": "Remove volume key",
  "rename_timeline": "Rename cut",
  "roll": "Roll cut",
  "set_active": "Show cut",
  "set_audio": "Sound on/off",
  "set_enabled": "Clip on/off",
  "set_fades": "Fade",
  "set_format": "Format",
  "set_frame": "Frame",
  "set_gain": "Gain",
  "set_label": "Rename clip",
  "set_marker": "Edit marker",
  "set_retime": "Speed",
  "set_speed_curve": "Speed",
  "set_track": "Track settings",
  "set_transition": "Change transition",
  "set_volume_key": "Volume key",
  "slide": "Slide",
  "slip": "Slip",
  "snap_speed_key": "Snap speed key",
  "split": "Blade",
  "swap_take": "Swap take",
  "trim": "Trim",
  "trim_to_picture": "Trim song to picture",
  "unlink_sound": "Unlink sound"
})

/** The editor's word for one op; an unknown name reads as words, never with underscores. */
export function opPhrase(op) {
  const word = OP_WORDS[op]
  if (word) return word
  const text = String(op || '').replace(/_/g, ' ').trim()
  return text.slice(0, 1).toUpperCase() + text.slice(1)
}

/** Every phrase, for telling a phrase list ("Trim, Blade +2 edits") from other text. */
export const PHRASES = new Set(Object.values(OP_WORDS))

const LABEL_MAX = 120
const SHOWN = 3
/** Twin of words.more_edits: the count of edits a label does not name says what it counts (" +1 edit", " +3 edits"). */
export const moreEdits = n => (n > 0 ? ` +${n} edit${n === 1 ? '' : 's'}` : '')

/** Twin of words.label_for: the first three distinct phrases in the order done, then "+N"; "Hermes: " for Hermes. */
export function labelFor(ops, by) {
  const said = [...new Set((ops || []).map(o => opPhrase(o && o.op)))]
  const head = by === 'hermes' ? 'Hermes: ' : ''
  for (let shown = SHOWN; ; shown -= 1) {
    const rest = said.length - shown
    const label = head + said.slice(0, shown).join(', ') + moreEdits(rest)
    if (label.length <= LABEL_MAX || shown <= 1) return label.slice(0, LABEL_MAX)
  }
}

/** A label stored before the phrase table ("Hermes: fit_to_fill, freeze_frame, ...", "Undo Hermes: trim") reads in
 *  the same words when shown; any other label (the artist's, the agent's own sentence) is returned unchanged. */
export function wordedLabel(label) {
  const text = String(label || '')
  // Lane w39-p2-detail (rule 5): a phrase list stored with a bare count ("Trim, Blade, Slip +2") says what it counts.
  const counted = /^((?:Undo |Redo )?(?:Hermes: )?)(.+) \+(\d+)$/.exec(text)
  if (counted && counted[2].split(', ').every(p => PHRASES.has(p))) return counted[1] + counted[2] + moreEdits(Number(counted[3]))
  const m = /^((?:Undo |Redo )?(?:Hermes: )?)([a-z][a-z0-9_]*(?:, [a-z][a-z0-9_]*)*)$/.exec(text)
  if (!m) return text
  const names = m[2].split(', ')
  const known = n => Object.prototype.hasOwnProperty.call(OP_WORDS, n)
  // The old route cut a long list at 120 characters, often inside the last name: that fragment was one more op.
  const cut = text.length >= LABEL_MAX && names.length > 1 && !known(names[names.length - 1])
  const whole = cut ? names.slice(0, -1) : names
  if (!whole.every(known)) return text
  const said = [...new Set(whole.map(opPhrase))]
  const hidden = Math.max(0, said.length - SHOWN) + (cut ? 1 : 0)
  return m[1] + said.slice(0, SHOWN).join(', ') + moreEdits(hidden)
}
