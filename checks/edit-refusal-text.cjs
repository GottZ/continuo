'use strict'

// Behaviour check: an Image edit refused because the engine lacks a node shows the backend's reason whole. The reason
// names the node package that brings the node (generation/node_packages.py) and runs past 300 characters (the box edit
// 303, Krea 2 Edit 290); the page read "message" only up to 200 characters and otherwise showed the raw body cut at
// 200. A refusal says by its code that the engine is off, never by words inside its message. The agent's copy of an
// edit's line in the bridge snapshot stays within the bridge's 240 characters (image_bridge.py), so the longer line
// never gets the whole snapshot refused.

const assert = require('assert')
const { importCandidate, runSuite } = require('./lib/mount.cjs')

const target = process.argv[2]
const { hooks } = importCandidate(target)
const BOX_EDIT = 'ComfyUI 0.48.0 has no node NKDKleinPostsampling, NKDKleinPresampling: the node package ComfyUI-NKD-Klein-Tools '
  + '(https://github.com/Nekodificador/ComfyUI-NKD-Klein-Tools, commit a9cc507) brings them; ComfyUI loads node packages from '
  + 'the custom_nodes folder on the computer it runs on, only when it starts'
const thrown = (status, body) => new Error(`${status}: ${JSON.stringify(body)}`)
const refusal = (code, message) => thrown(503, { error: { code, message } })

// The least an Image page hands the snapshot: nothing chosen, no job, an Edit picture with a failed edit and Outpaint.
const live = develop => ({ catalog: null, selections: {}, selectedLoraOptions: [], renderSpec: { loras: [] }, loraStrengths: {}, intent: '',
  effectivePrompt: '', manualEdit: false, compiled: { omitted: [], nousGirlWording: [], prompt: '' }, job: null, keptRows: [], ownerScope: 'film_owner:scratch',
  develop: { light: {}, history: { at: 0, count: 0, label: '' }, ...develop } })

void runSuite('edit-refusal-text', async check => {
  await check('a missing node: the whole reason, 303 characters, as the backend wrote it', async () => {
    assert.equal(BOX_EDIT.length, 303)
    assert.equal(hooks.editErrText(refusal('edit_node_missing', BOX_EDIT), 'The edit failed'), BOX_EDIT)
    // The desktop puts its own words before the host's error; the reason is still read whole.
    const wrapped = new Error(`Error invoking remote method 'hermes:api': Error: 503: ${JSON.stringify({ error: { code: 'edit_node_missing', message: BOX_EDIT } })}`)
    assert.equal(hooks.editErrText(wrapped, 'The edit failed'), BOX_EDIT)
  })

  await check('a reason with quotes and other escapes reads as written', async () => {
    const said = 'The model "Krea 2" needs C:\\models\\krea.safetensors \u2014 and 2 more'
    assert.equal(hooks.editErrText(refusal('edit_model_missing', said), 'x'), said)
  })

  await check('the engine off is read from the code, never from words in a reason', async () => {
    assert.equal(hooks.editErrText(refusal('comfyui_unreachable', 'No ComfyUI answers at 127.0.0.1:8188'), 'x'), 'Image engine off')
    assert.equal(hooks.editErrText(new Error('Failed to fetch'), 'x'), 'Image engine off')
    assert.equal(hooks.editErrText(new Error('connect ECONNREFUSED 127.0.0.1:8188'), 'x'), 'Image engine off')
    const reconnect = 'ComfyUI 0.48.0 has no node AutoReconnect: the node package comfyui-reconnect-tools (https://github.com/o/comfyui-reconnect-tools, '
      + 'commit 1234567) brings it; ComfyUI loads node packages from the custom_nodes folder on the computer it runs on, only when it starts'
    assert.equal(hooks.editErrText(refusal('edit_node_missing', reconnect), 'x'), reconnect)
  })

  await check('a body that is no refusal is cut as before; nothing at all gives the fallback', async () => {
    const page = '<html>' + 'x'.repeat(400) + '</html>'
    assert.equal(hooks.editErrText(new Error(`502: ${page}`), 'x'), page.slice(0, 200))
    assert.equal(hooks.editErrText(thrown(422, { detail: 'Unprocessable' }), 'x'), JSON.stringify({ detail: 'Unprocessable' }))
    assert.equal(hooks.editErrText(null, 'The edit failed'), 'The edit failed')
  })

  await check('the bridge gets the edit line within 240 characters; the page keeps it whole', async () => {
    const generative = { layers: [], job: { state: 'failed', text: BOX_EDIT }, model: 'flux3-klein', models: [], area: 'selection', operation: 'remove' }
    const outpaint = { margins: [0, 0, 64, 0], job: { state: 'failed', text: BOX_EDIT }, accept_failed: BOX_EDIT }
    const snapshot = hooks.imageBridgeSnapshot(live({ generative, outpaint }))
    assert.equal(snapshot.develop.generative.job.text, BOX_EDIT.slice(0, 240))
    assert.equal(snapshot.develop.generative.job.state, 'failed')
    assert.deepEqual(Object.keys(snapshot.develop.generative.job).sort(), ['state', 'text'])
    assert.equal(snapshot.develop.outpaint.job.text, BOX_EDIT.slice(0, 240))
    assert.equal(snapshot.develop.outpaint.accept_failed, BOX_EDIT.slice(0, 240))
    assert.equal(generative.job.text, BOX_EDIT)  // the page's own line is not touched
    const idle = hooks.imageBridgeSnapshot(live({ generative: { ...generative, job: null }, outpaint: { margins: [0, 0, 0, 0], job: null } }))
    assert.equal(idle.develop.generative.job, null)
    assert.equal(idle.develop.outpaint.job, null)
    assert.equal('accept_failed' in idle.develop.outpaint, false)
  })
})
