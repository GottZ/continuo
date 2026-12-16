// Migrated declarations: original text and comments preserved.
import { migratePluginStorage, scopedStore } from "./legacy-plugin-migration.js";
import { FilmSuitePage } from "../../page/context-shell.js";
import { FILM_SUITE_PATH } from "../../page/jobs/film-suite-path.js";
import { FilmSuiteStatusItem } from "../../shoot/classic/film-suite-status-item.js";
import { registerEngineSettings } from "../../settings/engine-settings-page.js";
import { ID } from "../util/constants.js";
import { canRequestFolder, canRevealPath, grantFor, os, pickOpenFile, readGrantedDataUrl, refreshGrants, requestFolder, setSdkDoors } from "./sdk-doors.js";
import { withProjectReopen } from "./project-reopen.js";
import { $shootContext } from "./state.js";
import { PALETTE_AREA, ROUTES_AREA, SIDEBAR_NAV_AREA, host } from "@hermes/plugin-sdk";
import { jsx } from "react/jsx-runtime";


let rest = null
let store = null
// The host's registry and app actions: Image adds its commands to Hermes' own
// palette while it is on screen, and the Commands button opens that palette.
let contributeFn = null
let appActionFn = null

/** Register contributions now; returns their disposer, or null without a host registry. */
function contribute(list) {
  if (!contributeFn) return null
  const off = contributeFn(list)
  return typeof off === 'function' ? off : () => {}
}


/** "Show in folder" through the Hermes SDK verb, never the raw desktop bridge; resolves false when the host cannot. */
function revealPath(path) {
  if (!path || !canRevealPath()) return Promise.resolve(false)
  return Promise.resolve(os.revealPath(path)).catch(() => false)
}

/** Whether the host runs app actions (ctx.runAction) for this plugin. */
const canRunAppAction = () => Boolean(appActionFn)

/** Run a Hermes app action by id (PLUGIN_APP_ACTIONS); false when the host cannot. */
function runAppAction(id) {
  if (!appActionFn) return false
  const result = appActionFn(id)
  return !result || result.ok !== false
}

// The project the page shows, for the one wrapper every page call goes through (project-reopen.js).
function shownProject() {
  const context = $shootContext.get()
  const projectId = context && context.kind === 'project' && context.project ? context.project.project_id : null
  const imageDown = Boolean(context.modules && context.modules.image && context.modules.image.state === 'unavailable')
  return typeof projectId === 'string' && projectId ? { projectId, epoch: context.contextEpoch || 0, imageDown } : null
}

export default {
  id: ID,
  // FRM-009: Hermes' plugin list and Ctrl+K show this name (contrib/runtime-loader.ts: plugin.name ?? plugin.id).
  name: 'Continuo',
  description: 'Continuo film suite: Script, Image, Video, Cut, Audio and Deliver',
  register(ctx) {
    // A backend that started again while the page stayed open has no project open: the page opens its own again.
    rest = withProjectReopen(ctx.rest, shownProject)
    // Bootstrap the in-process agent scope through the verified Desktop HTTP gate.
    // A refused or unavailable backend must never block plugin registration.
    Promise.resolve().then(() => rest('/projects/image-producer/session', { method: 'POST' })).catch(() => {})
    // The host's OS and folder doors (ctx.os, ctx.files); plugin links to the web go through ctx.os too.
    setSdkDoors(ctx)
    contributeFn = typeof ctx.registerMany === 'function' ? list => ctx.registerMany(list) : null
    appActionFn = typeof ctx.runAction === 'function' ? id => ctx.runAction(id) : null
    migratePluginStorage()
    store = scopedStore(ctx.storage)
    ctx.registerMany([
      // Step 4: the old Shoot (430px) and Image (560px) side panes are retired;
      // everything they did lives on the Film Suite page. A saved layout that
      // still names their pane ids is harmless: the host drops unregistered
      // pane ids from the tab strip and collapses a zone left with none
      // (tree-group paneShown / tree-split subtreeGone), so no placeholder shows.
      // The unified Film Suite page (Step 1): route + sidebar row + palette.
      {
        id: 'film-suite-page',
        area: ROUTES_AREA,
        // The Hermes panel tab reads the route title (frame decision 7); without it Hermes humanizes the path.
        title: 'Continuo',
        data: { path: FILM_SUITE_PATH },
        render: () => jsx(FilmSuitePage, {})
      },
      {
        id: 'film-suite-nav',
        area: SIDEBAR_NAV_AREA,
        order: 60,
        data: { codicon: 'device-camera-video', label: 'Continuo', path: FILM_SUITE_PATH }
      },
      {
        id: 'film-suite-open',
        area: PALETTE_AREA,
        data: {
          id: 'film-suite.film-suite.open',
          label: 'Continuo: Open',
          keywords: ['continuo', 'film suite', 'film', 'suite', 'page', 'image', 'video', 'shoot', 'music', 'jobs'],
          run: () => host.navigate(FILM_SUITE_PATH)
        }
      },
      // R2 (B3 revised): Hermes' status bar shows only the running job; the project
      // lives in the suite's own bar at the bottom (page/frame/frame-bar.js).
      { id: 'status', area: 'statusBar.right', order: 135, render: () => jsx(FilmSuiteStatusItem, {}) }
    ])
    // Lane w41-settings item 4 (FRM-046): Continuo's own entry in Hermes Settings > Plugins (the engine address).
    // Feature-detected: a host without the settings door keeps the plugin; nothing is requested until it opens.
    registerEngineSettings(ctx)
  }
}

export { canRequestFolder, canRevealPath, canRunAppAction, contribute, grantFor, os, pickOpenFile, readGrantedDataUrl, refreshGrants, requestFolder, rest, revealPath, runAppAction, store };
