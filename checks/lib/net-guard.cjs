'use strict'
// Node network guard for gate checks (lane w8-gate, item 3). Preloaded by checks/run-gate.sh through
// NODE_OPTIONS=--require; any check can also require it. The browser side is already denied in mount.cjs
// (route.abort()); this closes the Node side: a TCP/TLS connection to anything other than 127.0.0.1, ::1 or
// localhost is refused, printed as "NET-GUARD: blocked ..." and fails the check (exit code 1, even when the
// check catches the error or calls process.exit(0)). Local pipes / IPC paths are not network and pass.
const net = require('net')
const LOCAL = new Set(['127.0.0.1', '::1', 'localhost', '::ffff:127.0.0.1'])
const blocked = []

function target(args) {
  let [a, b] = args
  if (Array.isArray(a)) a = a[0] // internal normalized form [options, cb]
  if (a && typeof a === 'object') {
    if (a.path) return null
    return { host: a.host || a.hostname || 'localhost', port: a.port }
  }
  if (typeof a === 'string' && !/^\d+$/.test(a)) return null // IPC path
  return { host: typeof b === 'string' ? b : 'localhost', port: a }
}
function refuse(where) {
  const msg = `NET-GUARD: blocked a Node connection to ${where} (checks/lib/net-guard.cjs)`
  blocked.push(where)
  process.exitCode = 1
  try { process.stderr.write(msg + '\n') } catch {}
  return new Error(msg)
}
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const t = target(args)
  const enginePort = process.env.CONTINUO_CHECK_BLOCK_ENGINE_PORTS === '1' && [8188, 8000].includes(Number(t?.port))
  if (t && (enginePort || !LOCAL.has(String(t.host).replace(/^\[|\]$/g, '').toLowerCase()))) {
    const err = refuse(`${t.host}:${t.port}`)
    process.nextTick(() => this.destroy(err))
    return this
  }
  return connect.apply(this, args)
}
process.on('exit', () => {
  if (blocked.length) {
    try { process.stderr.write(`NET-GUARD: ${blocked.length} blocked connection(s): ${[...new Set(blocked)].join(', ')}; check FAILED\n`) } catch {}
    process.exitCode = 1
  }
})
module.exports = { blocked }
