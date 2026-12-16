'use strict'
// The Hermes SDK doors a page check hands to plugin.register (ctx.os, ctx.files), modelled on the host as it ships
// (hermes-agent apps/desktop/src/contrib/plugin.ts createPluginOs, plugin-files.ts createPluginFiles):
// Each harness adds its own os.openExternal. os.revealPath is the harnesses' former stub, unchanged.
// - os.pickOpenPath(options): ONE file; the host asks its dialog with { ...options, multiple: false } and answers one
//   path or null (plugin.ts:277-282). Several files = several dialogs (see the person model below). os.revealPath as before.
// - files.requestFolder(): the APP's folder dialog with the app's own copy (title "Choose a folder for <name>",
//   button "Allow access"); the chosen folder becomes a grant { id, name, path } listed by files.folders().
// - files.readDataUrl(folder, rel): only inside a granted folder, by relative path; { ok, url } or { ok: false }.
// - files.stat(folder, rel) / files.readText(folder, rel) / files.trash(folder, rel): only inside a granted folder, by
//   relative path (plugin-files-ops.ts): stat answers { ok, exists, isDirectory, size, mtimeMs }; readText { ok, text }
//   or { ok: false, error: 'not-found' }; trash moves the file to the OS trash and answers { ok } or
//   { ok: false, error: 'not-found' | 'io-error', message } (never a delete instead). The disk is the fixture's
//   (window.hermesDesktop.statFile / readTextFile / trashFile); calls are recorded in __fileStats and __fileTrash.
// The OS dialog and the disk behind these doors are the fixture's (window.hermesDesktop.selectPaths answers what the
// person picks, window.hermesDesktop.readFileDataUrl is the disk): the plugin itself never sees that object (the
// built bundle has no `hermesDesktop`, w39-p4-sdk). Every call is recorded for the checks: __sdkPicks,
// __folderRequests, __fileReads; window.__grants holds the grants (a check may seed folders the person granted).
module.exports = `
window.__sdkPicks = []; window.__folderRequests = []; window.__fileReads = []; window.__fileStats = []; window.__fileTrash = []
// Grants outlive a reload like the host's grants.json: a harness carries window.__grants over its re-install
// (film-suite-page-live.cjs install(): savedGrants) and sets it before this runs.
window.__grants = Array.isArray(window.__grants) ? window.__grants : []
const __shell = () => window.hermesDesktop || null
const __slash = v => String(v || '').replace(/\\\\/g, '/').replace(/\\/+$/, '')
window.__sdkDoors = {
  os: {
    revealPath: async p => { window.__sdkRevealed.push(p); const b = __shell(); return Boolean(b && b.revealPath) && (await b.revealPath(p), true) },
    pickOpenPath: async options => {
      const asked = { ...(options || {}), multiple: false }
      window.__sdkPicks.push(asked)
      const b = __shell()
      if (!b || !b.selectPaths) return null
      let offered = null
      try { offered = await b.selectPaths(asked) } catch { return null }
      if (!Array.isArray(offered) || !offered.length) return null
      // The person in front of a one-file dialog: the fixture's list is the files they mean to choose, in order.
      // A first dialog takes the first; a follow-up dialog of the same run (the product's title then ends in
      // "· N chosen") takes the next one, and cancels once the list is used up.
      const more = / · ([0-9]+) chosen$/.exec(String(asked.title || ''))
      const n = more ? Number(more[1]) : 0
      return n < offered.length ? offered[n] : null
    }
  },
  files: {
    dataFolder: 'data',
    requestFolder: async () => {
      const asked = { directories: true, title: 'Choose a folder for Continuo', buttonLabel: 'Allow access' }
      window.__folderRequests.push(asked)
      const b = __shell()
      if (!b || !b.selectPaths) return { ok: false, error: 'unavailable', message: 'This Hermes Desktop build has no plugin file access.' }
      let picked = null
      try { picked = ((await b.selectPaths(asked)) || [])[0] || null } catch { picked = null }
      if (!picked) return { ok: true, folder: null }
      const same = window.__grants.find(g => __slash(g.path) === __slash(picked))
      if (same) return { ok: true, folder: { ...same } }
      const folder = { id: 'grant-' + (window.__grants.length + 1), name: __slash(picked).split('/').pop(), path: picked }
      window.__grants.push(folder)
      return { ok: true, folder }
    },
    folders: async () => { window.__folderReads = (window.__folderReads || 0) + 1; return window.__grants.map(g => ({ ...g })) },
    release: async id => { const n = window.__grants.length; window.__grants = window.__grants.filter(g => g.id !== id); return window.__grants.length < n },
    readDataUrl: async (folder, rel) => {
      window.__fileReads.push({ folder, rel })
      const grant = window.__grants.find(g => g.id === folder)
      if (!grant) return { ok: false, error: 'not-granted', message: 'This plugin has no access to that folder.' }
      const b = __shell()
      if (!b || !b.readFileDataUrl) return { ok: false, error: 'io-error', message: 'unreadable' }
      const url = await b.readFileDataUrl(__slash(grant.path) + '/' + rel)
      return typeof url === 'string' && url ? { ok: true, url } : { ok: false, error: 'io-error', message: 'unreadable' }
    },
    stat: async (folder, rel) => {
      window.__fileStats.push({ folder, rel })
      const grant = window.__grants.find(g => g.id === folder)
      if (!grant) return { ok: false, error: 'not-granted', message: 'This plugin has no access to that folder.' }
      const b = __shell()
      if (!b || !b.statFile) return { ok: false, error: 'io-error', message: 'unreadable' }
      const st = await b.statFile(__slash(grant.path) + '/' + rel)
      return st ? { ok: true, exists: true, isDirectory: false, size: st.size, mtimeMs: st.mtimeMs } : { ok: true, exists: false }
    },
    readText: async (folder, rel) => {
      const grant = window.__grants.find(g => g.id === folder)
      if (!grant) return { ok: false, error: 'not-granted', message: 'This plugin has no access to that folder.' }
      const b = __shell()
      if (!b || !b.readTextFile) return { ok: false, error: 'io-error', message: 'unreadable' }
      const text = await b.readTextFile(__slash(grant.path) + '/' + rel)
      return typeof text === 'string' ? { ok: true, text, size: text.length, mtimeMs: 0 } : { ok: false, error: 'not-found', message: 'The file does not exist.' }
    },
    trash: async (folder, rel) => {
      const grant = window.__grants.find(g => g.id === folder)
      if (!grant) return { ok: false, error: 'not-granted', message: 'This plugin has no access to that folder.' }
      if (!rel) return { ok: false, error: 'invalid-path', message: 'The folder itself cannot be trashed.' }
      const b = __shell()
      if (!b || !b.trashFile) return { ok: false, error: 'io-error', message: 'unavailable' }
      const out = await b.trashFile(__slash(grant.path) + '/' + rel)
      window.__fileTrash.push({ folder, rel, ok: Boolean(out && out.ok) })
      return out && out.ok ? { ok: true } : { ok: false, error: (out && out.error) || 'io-error', message: (out && out.message) || 'not moved' }
    }
  }
}
`
