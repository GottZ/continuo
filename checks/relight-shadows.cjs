'use strict'
// Relight stage 1b shadows from depth (develop/relight-light.js) on the GPU of this machine:
// - a raised block on a flat depth casts a shadow away from the light, none towards it; Shadows 0,
//   no depth pass and a light from behind cast none; fill and exposure stay (the lit side is unchanged)
// - a softer light makes a wider penumbra
// - cost per frame (render + readback, requestAnimationFrame timing) at 2 MP and 9 MP: >= 30 fps at 2 MP.
//   Measured on a GPU only: a software renderer (hosted CI) says nothing about it and needs minutes for one size
const path = require('path'), os = require('os'), fs = require('fs')
const { runSuite, ROOT, NM } = require('./lib/mount.cjs')
const esbuild = require(path.join(NM, 'esbuild'))
const { chromium } = require(path.join(NM, 'playwright'))
const FPS_MIN_2MP = 30
void runSuite('relight-shadows', async check => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXE, headless: true })
  try {
    const bundle = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'desktop/film-suite/src/image/develop/relight-light.js')], bundle: true, format: 'iife', globalName: 'RL', write: false, logLevel: 'error' }).outputFiles[0].text
    const page = await browser.newPage()
    await page.setContent('<!doctype html><title>relight</title>')
    await page.addScriptTag({ content: bundle })
    const info = await page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'), x = g && g.getExtension('WEBGL_debug_renderer_info'); return x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'unknown' })
    console.log('renderer: ' + info)
    // A flat grey picture (sRGB 128) with frontal normals; depth 0.2 with a block of 1.0 in the middle.
    await page.evaluate(() => {
      window.scene = (W, H, withDepth = true) => {
        const [gw, gh] = RL.relightGeoSize(W, H), n = new Uint8Array(gw * gh * 4), d = new Uint8Array(gw * gh * 4), pic = new Uint8Array(W * H * 4).fill(128)
        for (let i = 0; i < gw * gh; i++) { n[i * 4] = 128; n[i * 4 + 1] = 128; n[i * 4 + 2] = 255; n[i * 4 + 3] = 255 }
        for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const i = (y * gw + x) * 4, inB = x >= gw * 0.45 && x < gw * 0.55 && y >= gh * 0.3 && y < gh * 0.7; d[i] = d[i + 1] = d[i + 2] = inB ? 255 : 51; d[i + 3] = 255 }
        return { pic, W, H, prep: RL.relightPrep(n, null, gw, gh, withDepth ? d : null) }
      }
      window.shot = (S, lights, scene) => { const e = window.eng || (window.eng = RL.createRelightEngine(document.createElement('canvas'))); e.setPicture(S.pic, S.W, S.H); e.setGeometry(S.prep); return e.render(RL.relightRig(lights, scene)) }
      window.lum = (out, W, x, y) => { const i = (Math.round(y) * W + Math.round(x)) * 4; return (out[i] + out[i + 1] + out[i + 2]) / 3 }
    })
    await check('a raised block casts its shadow away from the light, the lit side is unchanged, Shadows 0 / no depth / from behind cast none', async () => {
      const r = await page.evaluate(() => {
        const S = scene(1200, 800), S0 = scene(1200, 800, false), left = [{ dir: [-1, 0, 0.35], tone: 'neutral white' }], W = 1200
        const on = shot(S, left, { shadows: 0.6 }), off = shot(S, left, { shadows: 0 }), nod = shot(S0, left, { shadows: 0.6 })
        const back = [{ dir: [-0.35, 0.35, -1], tone: 'neutral white' }], bOn = shot(S, back, { shadows: 1 }), bOff = shot(S, back, { shadows: 0 })
        const x0 = 0.45 * W, x1 = 0.55 * W, y = 400
        return { behind: [lum(on, W, x1 + 40, y), lum(off, W, x1 + 40, y)], front: [lum(on, W, x0 - 40, y), lum(off, W, x0 - 40, y)], far: [lum(on, W, x1 + 300, y), lum(off, W, x1 + 300, y)],
          noDepth: lum(nod, W, x1 + 40, y), back: [lum(bOn, W, x1 + 40, y), lum(bOff, W, x1 + 40, y)] }
      })
      console.log('shadow block: ' + JSON.stringify(r))
      if (!(r.behind[0] < r.behind[1] - 20)) throw new Error('no shadow behind the block ' + JSON.stringify(r))
      if (Math.abs(r.front[0] - r.front[1]) > 1) throw new Error('the lit side changed ' + JSON.stringify(r))
      if (Math.abs(r.noDepth - r.behind[1]) > 1) throw new Error('a shadow without a depth pass ' + JSON.stringify(r))
      if (Math.abs(r.back[0] - r.back[1]) > 1) throw new Error('a light from behind cast a shadow ' + JSON.stringify(r))
      if (!(r.far[1] - r.far[0] < r.behind[1] - r.behind[0])) throw new Error('the shadow does not fade with distance ' + JSON.stringify(r))
    })
    await check('a softer light makes a wider penumbra (10-90 % across the top edge of the shadow)', async () => {
      const r = await page.evaluate(() => {
        const S = scene(1200, 800), W = 1200, x = 0.55 * W + 60
        const width = soft => { const on = shot(S, [{ dir: [-1, 0, 0.35], tone: 'neutral white', softness: soft }], { shadows: 1 }), off = shot(S, [{ dir: [-1, 0, 0.35], tone: 'neutral white', softness: soft }], { shadows: 0 })
          const col = []; for (let y = 150; y < 400; y++) col.push(lum(off, W, x, y) - lum(on, W, x, y))
          const top = Math.max(...col), a = col.findIndex(v => v >= 0.1 * top), b = col.findIndex(v => v >= 0.9 * top); return { top, w: b - a } }
        return { hard: width(0), soft: width(1) }
      })
      console.log('penumbra: ' + JSON.stringify(r))
      if (!(r.hard.top > 20 && r.soft.top > 10 && r.soft.w >= r.hard.w + 20)) throw new Error('the penumbra does not widen ' + JSON.stringify(r))
    })
    const software = /SwiftShader|llvmpipe|softpipe/i.test(info)
    if (software) console.log('NOT MEASURED: cost per frame, this browser draws without a GPU')
    for (const [label, W, H] of software ? [] : [['2 MP', 1920, 1080], ['9 MP', 4000, 2250]]) {
      await check(`cost per frame at ${label} (${W} x ${H}, three lights, shadows on)`, async () => {
        const r = await page.evaluate(([W, H]) => new Promise(resolve => {
          const S = scene(W, H), ms = []; let n = 0, t0 = 0
          shot(S, [{ dir: [-1, 0, 0.35] }], { shadows: 0.6 })
          const frame = now => {
            if (n === 5) t0 = now
            const a = Math.sin(n / 7), b = performance.now()
            shot(S, [{ dir: [Math.cos(a) - 1, Math.sin(a), 0.4], softness: 0.3 }, { dir: [1, 0.2, 0.5], strength: 0.5 }, { dir: [0, 1, 0.3], strength: 0.3 }], { shadows: 0.6 })
            if (n >= 5) ms.push(performance.now() - b)
            if (++n < 65) requestAnimationFrame(frame); else { ms.sort((x, y) => x - y); resolve({ fps: Math.round(60 / ((now - t0) / 1000) * 10) / 10, median: Math.round(ms[30] * 10) / 10, p95: Math.round(ms[57] * 10) / 10 }) }
          }
          requestAnimationFrame(frame)
        }), [W, H])
        console.log(`frame ${label}: ${JSON.stringify(r)}`)
        if (W === 1920 && !(r.fps >= FPS_MIN_2MP)) throw new Error(`below ${FPS_MIN_2MP} fps at 2 MP ` + JSON.stringify(r))
      })
    }
  } finally { await browser.close() }
})
