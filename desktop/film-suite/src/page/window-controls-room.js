// Lane 1.2.6 (issue #18): room under Hermes' self-drawn window buttons.
// Since Hermes 1.0 (Hermes commit 5e1cbec2d6) the new Hermes look (<html data-shell="portal">) draws minimise /
// maximise / close itself on Windows and Linux: a fixed block [data-window-controls] at the window's top right, OVER the
// page. Hermes publishes that state as <html data-window-controls-end> (apps/desktop/src/app/shell/use-touch-titlebar.ts);
// it sets the attribute whenever the window has trailing caption buttons, in the classic look too, where the buttons
// sit in Hermes' own band above the page. So the page does not key on the attribute alone: it asks whether its own box
// meets the block. Only then the page root carries data-wc-room and two lengths, measured from the page's own edges:
//   --fsp-wc-top    from the page's top to the block's bottom (a right column starts below it)
//   --fsp-wc-right  from the block's left edge to the page's right (a full-width top bar ends before it)
// data-wc-room="side": the page's top-right element makes room (styles/film-suite-page-css.js, lane 1.2.6 block).
// data-wc-room="below": a page narrower than COMPACT_PX (a split tile in the corner) has no bar that can give up the
// block's width, so the whole page starts below the buttons, as Hermes' own narrow right overlays do
// (portal-shell.css: [data-window-controls-end] [data-narrow-overlay-side='right'] { padding-block-start }). Without the attribute, or where the page does not meet the block (classic look, macOS, a split tile away from
// the corner, a browser host), nothing is set and nothing moves.
import { useEffect } from "../shared/util/react.js";

const BLOCK = '[data-window-controls]'
// Hermes' compact breakpoint (breakpoints.ts: 640 px), the width under which its own panels stack.
const COMPACT_PX = 640

// Hermes' block: the element itself when it is in this document; else, in the new look only, its geometry as Hermes
// commit 5e1cbec2d6 places it (portal-shell.css: top = --portal-workspace-inset-top + 1px, right =
// --portal-workspace-inset-end + 1px, height = --portal-chat-bar-height; 0.375rem, 0.375rem, 3rem in tokens/space.css;
// width = 3 x 2.875rem, titlebar.ts WINDOW_CONTROLS_RESERVE_CSS without its 0.375rem + 1px gap).
function windowControlsBox(doc = document) {
  const root = doc.documentElement
  if (!root || !root.hasAttribute('data-window-controls-end')) return null
  const el = doc.querySelector(BLOCK)
  if (el) {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
  }
  if (root.getAttribute('data-shell') !== 'portal') return null
  const view = doc.defaultView
  const rem = parseFloat(view.getComputedStyle(root).fontSize) || 16
  const right = view.innerWidth - (0.375 * rem + 1), top = 0.375 * rem + 1
  return { left: right - 3 * 2.875 * rem, right, top, bottom: top + 3 * rem }
}

// Hermes 2026.8429 and later: the redesigned host now keeps the band free itself. It pads [data-plugin-page] by
// --portal-chat-bar-height, so the page starts at the block's bottom edge and there is nothing to make room for. That
// host inset is honoured by measuring, as before. Only at fractional display scaling the two edges round apart: the
// bench measured the page top at 54.8 px under a block bottom of 55 px at 125 %, and that 0.2 px sliver made the page
// reserve the whole block a second time (bars 139 px shorter, a narrow page pushed down). Less than one CSS pixel of
// overlap on either axis is therefore no overlap.
const MIN_OVERLAP_PX = 1

function measureRoom(node) {
  const box = windowControlsBox(node.ownerDocument)
  const r = node.getBoundingClientRect()
  const overlapY = box ? Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top) : 0
  const overlapX = box ? Math.min(r.right, box.right) - Math.max(r.left, box.left) : 0
  const meets = Boolean(box && r.width > 0 && r.height > 0 && overlapY >= MIN_OVERLAP_PX && overlapX >= MIN_OVERLAP_PX)
  if (!meets) {
    if (node.hasAttribute('data-wc-room')) { node.removeAttribute('data-wc-room'); node.style.removeProperty('--fsp-wc-top'); node.style.removeProperty('--fsp-wc-right') }
    return
  }
  node.style.setProperty('--fsp-wc-top', Math.ceil(box.bottom - r.top) + 'px')
  node.style.setProperty('--fsp-wc-right', Math.ceil(r.right - box.left) + 'px')
  node.setAttribute('data-wc-room', r.width < COMPACT_PX ? 'below' : 'side')
}

/** Keeps the page root's window-controls room current: on mount, when Hermes changes <html>'s state, when the page
 *  or the window changes size. Overlays that cover the page (the large view, the control-layer view)
 *  measure their own box the same way and make room in their own top bar; `ready` re-attaches when their node
 *  appears after the first render. */
function useWindowControlsRoom(ref, ready = true) {
  useEffect(() => {
    const node = ref.current
    if (!node || typeof window === 'undefined') return undefined
    const update = () => measureRoom(node)
    update()
    const html = new MutationObserver(update)
    html.observe(node.ownerDocument.documentElement, { attributes: true, attributeFilter: ['data-window-controls-end', 'data-shell', 'style'] })
    const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    if (size) size.observe(node)
    window.addEventListener('resize', update)
    return () => {
      html.disconnect(); if (size) size.disconnect(); window.removeEventListener('resize', update)
      node.removeAttribute('data-wc-room'); node.style.removeProperty('--fsp-wc-top'); node.style.removeProperty('--fsp-wc-right')
    }
  }, [ref, ready])
}

export { measureRoom, useWindowControlsRoom, windowControlsBox };
