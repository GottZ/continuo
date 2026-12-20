// The Board view of the Script page (planning board round 2 panel 2, lane w20-plan item 4; StudioBinder's storyboard
// grid, Boords). Per scene a head (number, heading, "n shots · s"), then a grid of shot cards that fills the width and
// reflows (auto-fill, min 176 px); one "+ Shot" after the scene's last card appends a Shot line to the scene through the
// script's own write route (the shot list and the Board read the same Shot lines). A card is the shot's primary picture
// (16:9, radius 0) or a calm solid tile, then "2.2 Size · Movement · Duration", then the shot text. Drop a Media picture
// on a card (application/x-fsh-bin, the Media column's own drag) to add it to the shot; drag a card onto another to
// reorder (the record's board order, never the script's). Click selects the shot (the inspector shows Shot).
import { useState } from "../shared/util/react.js";
import { cn } from "@hermes/plugin-sdk";
import { jsx, jsxs } from "react/jsx-runtime";
import { FilmSuiteThumb } from "../media/feed/normalize-media-item.js";
import { FwIcon } from "../shared/ui/icons.js";
import { durText, shotCodes } from "./shot-vocab.js";
import { primaryPicture, shotOf } from "./shot-plan-store.js";
import { MarksWarning } from "./plan-sync.js";

const CARD_DRAG = 'application/x-fpl-shot'
const PICTURE_DRAG = 'application/x-fsh-bin'

/** The scenes with their shots in board order (the record's order first, then new shots in script order). */
function boardScenes(data, plan) {
  const derived = data.derived || {}
  const numbers = derived.numbers || {}
  const order = (data.state && data.state.order) || []
  const shots = derived.shots || []
  const out = []
  for (const sid of order) {
    const scene = data.state.scenes[sid]
    if (!scene || scene.omitted || !numbers[sid]) continue
    const mine = shots.filter(s => s.scene === sid)
    const saved = ((plan && plan.board_order) || {})[sid] || []
    const known = new Set(mine.map(s => s.id))
    const ids = saved.filter(id => known.has(id)).concat(mine.map(s => s.id).filter(id => !saved.includes(id)))
    const heading = String(scene.text || '').split('\n').find(l => l.trim()) || ''
    out.push({ sid, number: numbers[sid], heading: heading.trim(), shots: ids.map(id => mine.find(s => s.id === id)) })
  }
  return out
}

function ShotCard({ shot, plan, items, ownerScope, fallback, selected, onSelect, onDropPicture, onMoveCard }) {
  const [drop, setDrop] = useState(false)
  const rec = shotOf(plan, shot.id)
  const pic = primaryPicture(plan, items, shot.id, fallback)
  const codes = shotCodes(rec.details)
  const count = (rec.pictures || []).length
  const accepts = e => [...(e.dataTransfer.types || [])].some(t => t === PICTURE_DRAG || t === CARD_DRAG)
  return jsxs('button', { type: 'button', className: cn('fpl-card fw-b', selected && 'is-sel', drop && 'is-drop'), draggable: true, 'data-testid': 'plan-card', 'data-shot': shot.id, 'data-picture': pic ? pic.id : undefined, 'aria-pressed': selected,
    title: `Shot ${shot.number}${codes ? ' · ' + codes : ''} · ${shot.text}`,
    onClick: () => onSelect(shot.id),
    onDragStart: e => { e.dataTransfer.effectAllowed = 'copyMove'; e.dataTransfer.setData(CARD_DRAG, shot.id); e.dataTransfer.setData('text/plain', `Shot ${shot.number}`) },
    onDragOver: e => { if (accepts(e)) { e.preventDefault(); setDrop(true) } },
    onDragLeave: () => setDrop(false),
    onDrop: e => {
      setDrop(false)
      const moved = e.dataTransfer.getData(CARD_DRAG)
      if (moved) { e.preventDefault(); if (moved !== shot.id) onMoveCard(moved, shot.id); return }
      const raw = e.dataTransfer.getData(PICTURE_DRAG)
      if (!raw) return
      e.preventDefault()
      try { const p = JSON.parse(raw); if (p && typeof p.id === 'string' && p.kind === 'image') onDropPicture(shot.id, p.id) } catch { /* not a picture */ }
    },
    children: [
      jsxs('span', { className: 'fpl-frame', 'data-testid': 'plan-card-frame', children: [
        pic ? jsx(FilmSuiteThumb, { ownerScope, item: pic, className: 'fpl-img' }, 'i') : jsx(FwIcon, { name: 'image' }, 'e'),
        count > 1 ? jsxs('span', { className: 'fpl-count', 'data-testid': 'plan-card-count', title: `${count} pictures`, children: [jsx(FwIcon, { name: 'image' }, 'i'), String(count)] }, 'c') : null
      ] }, 'f'),
      jsxs('span', { className: 'fpl-l1', children: [jsx('span', { className: 'fpl-num', children: shot.number }, 'n'), codes ? jsx('span', { className: 'fpl-codes', 'data-testid': 'plan-card-codes', children: codes }, 'c') : null] }, 'l1'),
      jsx('span', { className: 'fpl-l2', 'data-user-text': '1', children: shot.text.charAt(0) + shot.text.slice(1).toLowerCase() }, 'l2')
    ] })
}

function ShotBoard({ data, plan, items, ownerScope, fallback, selected, onSelect, onDropPicture, onMove, onAddShot, hidden, line = false }) {
  const scenes = boardScenes(data, plan)
  // w20-plan2 A1: while the Hermes line shows it overlays the top of the centre: the board starts below it.
  // While the Media shot marks cannot be read the Board says so above the scenes.
  return jsxs('div', { className: cn('fpl-board', line && 'has-line'), hidden, 'data-testid': 'plan-board', 'aria-label': 'Board', children: [jsx(MarksWarning, { plan }, 'marks'), ...scenes.map(scene => {
    const total = scene.shots.reduce((sum, s) => sum + (Number(shotOf(plan, s.id).details.dur) || 0), 0)
    const move = (from, to) => { const ids = scene.shots.map(s => s.id); if (!ids.includes(from)) return; const rest = ids.filter(id => id !== from); rest.splice(rest.indexOf(to), 0, from); onMove(scene.sid, rest) }
    return jsxs('section', { className: 'fpl-scene', 'data-testid': 'plan-scene', 'data-scene': scene.sid, children: [
      jsxs('div', { className: 'fpl-scene-h', children: [
        jsx('span', { className: 'fpl-scene-n', children: scene.number }, 'n'),
        jsx('span', { className: 'fpl-scene-t', 'data-user-text': '1', title: scene.heading, children: scene.heading }, 't'),
        // w20-plan2 A1: the count only when the scene has shots (an empty scene shows its head and the add tile).
        scene.shots.length ? jsx('span', { className: 'fpl-scene-m', 'data-testid': 'plan-scene-meta', children: `${scene.shots.length} ${scene.shots.length === 1 ? 'shot' : 'shots'}${total ? ' · ' + durText(total) : ''}` }, 'm') : null
      ] }, 'h'),
      jsxs('div', { className: 'fpl-grid', 'data-testid': 'plan-grid', children: [
        ...scene.shots.map(shot => jsx(ShotCard, { shot, plan, items, ownerScope, fallback, selected: selected === shot.id, onSelect, onDropPicture, onMoveCard: move }, shot.id)),
        // w20-plan2 A1: one add tile per scene, the grid's last cell, card-shaped (an outlined frame, never the empty
        // shot's solid tile), the same in every scene (StudioBinder's storyboard "Add frame" tile).
        jsxs('button', { type: 'button', className: 'fpl-card fpl-add fw-b', 'data-testid': 'plan-add-shot', title: `New shot in scene ${scene.number}`, onClick: () => onAddShot(scene.sid), children: [
          jsx('span', { className: 'fpl-frame fpl-add-frame', 'data-testid': 'plan-add-frame', children: jsx(FwIcon, { name: 'plus' }) }, 'f'),
          jsx('span', { className: 'fpl-l1', children: jsx('span', { className: 'fpl-add-t', children: 'Shot' }) }, 'l')
        ] }, 'add')
      ] }, 'g')
    ] }, scene.sid)
  })] })
}

export { CARD_DRAG, PICTURE_DRAG, ShotBoard, boardScenes }
