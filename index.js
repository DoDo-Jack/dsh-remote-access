import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { homedir, hostname } from 'node:os'
import { dirname, join } from 'node:path'
import WebSocket from 'ws'

export const name = 'dsh-remote-access'
export const inject = ['webServer', 'connection', 'connection.authentication']

const DEFAULT_HUB = 'https://dsh.521toy.cn'
const CONFIG = join(homedir(), '.dsh', 'dsh-remote-access.json')
const LEGACY = join(homedir(), 'Library/Application Support/RemoteHarness/config.json')
// DSH 0.3 起 ctx.connection 不再提供 authenticatedUrl：插件改为注册自己的
// 凭据校验器（connection.authentication.register），并用这个私有请求头把
// 本进程的一个 owner Peer 借给中继转发进来的请求。
const AUTH_HEADER = 'x-dsh-remote-access'

const trimSlash = (s) => String(s || '').replace(/\/+$/, '')
const b64 = (buf) => Buffer.from(buf).toString('base64')

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 })
}

function loadCurrent() {
  const saved = readJson(CONFIG)
  if (saved) return saved
  const old = readJson(LEGACY)
  if (old?.token && old?.deviceId) {
    const migrated = {
      hub: trimSlash(old.hub) || DEFAULT_HUB,
      token: old.token,
      deviceId: old.deviceId,
      deviceName: old.deviceName || hostname() + ' 插件',
    }
    writeJson(CONFIG, migrated)
    return migrated
  }
  return null
}

export function apply(ctx, config = {}) {
  const log = (...args) => console.log('[dsh-remote-access]', ...args)
  let current = loadCurrent()
  let relay = null
  let stopped = false
  let retry = 3000
  let retryTimer = null
  let lastError = ''
  const localSockets = new Map()

  const secret = randomBytes(32).toString('base64url')
  const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  ctx.connection.authentication.register({
    authenticate(request) {
      const headers = request?.headers
      const value = typeof headers?.get === 'function'
        ? headers.get(AUTH_HEADER)
        : headers?.[AUTH_HEADER]
      return value === secret ? peer : undefined
    },
  })

  const localOrigin = () => {
    try {
      return trimSlash(ctx.webServer.getOrigin())
    } catch {
      return ''
    }
  }

  const status = () => ({
    ok: true,
    configured: !!(current?.token && current?.deviceId),
    connected: !!(relay && relay.readyState === WebSocket.OPEN),
    hub: current?.hub || DEFAULT_HUB,
    device: current?.deviceName || '',
    deviceId: current?.deviceId || '',
    error: lastError,
  })

  const send = (frame) => {
    if (!relay || relay.readyState !== WebSocket.OPEN) return
    try {
      relay.send(JSON.stringify(frame))
    } catch (e) {
      log('send failed:', e?.message || e)
    }
  }

  /* ────────── 本机 Harness 代理 ────────── */

  const localUrl = (path) => {
    const base = localOrigin()
    if (!base) return ''
    const p = String(path || '/')
    return base + (p.startsWith('/') ? p : '/' + p)
  }

  const cleanResponseHeaders = (res) => {
    const out = {}
    res.headers.forEach((value, key) => {
      const k = key.toLowerCase()
      if (
        k === 'content-encoding' ||
        k === 'content-length' ||
        k === 'transfer-encoding' ||
        k === 'connection' ||
        k === 'set-cookie'
      ) {
        return
      }
      out[key] = value
    })
    return out
  }

  const fetchLocal = async (frame) => {
    const url = localUrl(frame.path)
    if (!url) throw new Error('本地 Harness 没在运行')
    const headers = {}
    for (const [key, value] of Object.entries(frame.headers || {})) {
      const k = key.toLowerCase()
      if (
        k === 'host' ||
        k === 'content-length' ||
        k === 'connection' ||
        k === 'accept-encoding' ||
        k === 'cookie' ||
        k === AUTH_HEADER ||
        k === 'origin' ||
        k === 'referer'
      ) {
        continue
      }
      headers[key] = value
    }
    const base = localOrigin()
    // 浏览器发来的 Origin 是 dsh.521toy.cn，原样转发会被本机 Host/Origin 栅栏判 403。
    headers.origin = base
    headers.referer = base + '/'
    // 本机 0.3 的鉴权是 Connection 的 AuthenticationProvider：带上插件自己的凭据头。
    headers[AUTH_HEADER] = secret
    const body = frame.body ? Buffer.from(String(frame.body), 'base64') : undefined
    const res = await fetch(url, {
      method: frame.method || 'GET',
      headers,
      body,
      redirect: 'manual',
    })
    return res
  }

  const forwardHTTP = async (frame) => {
    const id = frame.id
    try {
      const res = await fetchLocal(frame)
      const body = Buffer.from(await res.arrayBuffer())
      send({
        t: 'res',
        id,
        status: res.status,
        headers: cleanResponseHeaders(res),
        body: b64(body),
      })
    } catch (e) {
      const payload = JSON.stringify({
        ok: false,
        error: 'local_unreachable',
        message: String(e?.message || e),
      })
      send({
        t: 'res',
        id,
        status: 503,
        headers: { 'content-type': 'application/json' },
        body: b64(payload),
      })
    }
  }

  const openLocalWS = async (frame) => {
    const id = frame.id
    try {
      const base = localOrigin()
      if (!base) throw new Error('本地 Harness 没在运行')
      const path = String(frame.path || '/')
      const url =
        base.replace(/^http/i, 'ws') + (path.startsWith('/') ? path : '/' + path)
      const ws = new WebSocket(url, {
        headers: { [AUTH_HEADER]: secret, Origin: base },
        maxPayload: 64 << 20,
        perMessageDeflate: false,
      })
      localSockets.set(id, ws)
      ws.on('open', () => send({ t: 'ws-open-ok', id }))
      ws.on('message', (data, isBinary) => {
        send({
          t: 'ws-msg',
          id,
          kind: isBinary ? 'binary' : 'text',
          data: b64(data),
        })
      })
      ws.on('close', () => {
        localSockets.delete(id)
        send({ t: 'ws-close', id })
      })
      ws.on('error', (e) => {
        localSockets.delete(id)
        send({
          t: 'ws-open-err',
          id,
          code: 'ws_error',
          message: String(e?.message || e),
        })
      })
    } catch (e) {
      send({
        t: 'ws-open-err',
        id,
        code: 'ws_error',
        message: String(e?.message || e),
      })
    }
  }

  const onFrame = (frame) => {
    switch (frame?.t) {
      case 'req':
        void forwardHTTP(frame)
        return
      case 'ws-open':
        void openLocalWS(frame)
        return
      case 'ws-msg': {
        const ws = localSockets.get(frame.id)
        if (!ws || ws.readyState !== WebSocket.OPEN) return
        const raw = Buffer.from(String(frame.data || ''), 'base64')
        ws.send(raw, { binary: frame.kind === 'binary' })
        return
      }
      case 'ws-close': {
        const ws = localSockets.get(frame.id)
        if (ws) {
          localSockets.delete(frame.id)
          try {
            ws.close(1000)
          } catch {
            /* ignore */
          }
        }
        return
      }
      case 'takeover':
        send({ t: 'takeover-fail', id: frame.id, code: 'already_running' })
        return
      case 'wake':
        send({ t: 'state', dsh: true })
        return
      case 'error':
        log('relay error:', frame.error)
        return
      default:
        return
    }
  }

  const closeLocalSockets = () => {
    for (const ws of localSockets.values()) {
      try {
        ws.close(1000)
      } catch {
        /* ignore */
      }
    }
    localSockets.clear()
  }

  /* ────────── 中继连接 ────────── */

  const connect = () => {
    if (stopped || !current?.token || !current?.deviceId) return
    clearTimeout(retryTimer)
    const base = trimSlash(current.hub || DEFAULT_HUB)
    const url =
      base.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:') +
      '/agent?token=' +
      encodeURIComponent(current.token)
    let ws
    try {
      ws = new WebSocket(url, {
        maxPayload: 64 << 20,
        perMessageDeflate: false,
      })
    } catch (e) {
      lastError = String(e?.message || e)
      return
    }
    relay = ws
    ws.on('open', () => {
      retry = 3000
      lastError = ''
      log('relay connected:', base, 'device:', current.deviceId)
      ws.send(JSON.stringify({ t: 'hello', deviceId: current.deviceId }))
      ws.send(JSON.stringify({ t: 'state', dsh: true }))
    })
    ws.on('message', (raw) => {
      let frame
      try {
        frame = JSON.parse(raw.toString())
      } catch {
        return
      }
      onFrame(frame)
    })
    ws.on('unexpected-response', (_req, res) => {
      lastError = '中继拒绝：HTTP ' + res.statusCode
      log(lastError)
      try {
        ws.terminate()
      } catch {
        /* ignore */
      }
    })
    ws.on('close', (code) => {
      if (relay !== ws) return
      relay = null
      closeLocalSockets()
      if (stopped || !current?.token) return
      log('relay closed:', code, 'retry in', retry, 'ms')
      retryTimer = setTimeout(connect, retry)
      retry = Math.min(retry * 2, 30000)
    })
    ws.on('error', (e) => {
      lastError = String(e?.message || e)
      log('relay error:', lastError)
    })
  }

  const closeRelay = () => {
    clearTimeout(retryTimer)
    const ws = relay
    relay = null
    if (ws) {
      try {
        ws.close(1000)
      } catch {
        /* ignore */
      }
    }
    closeLocalSockets()
  }

  const reconnect = () => {
    closeRelay()
    retry = 3000
    connect()
  }

  /* ────────── 登录 / 建设备 ────────── */

  async function ensureDevice(base, token, name, preferred) {
    const auth = { authorization: 'Bearer ' + token }
    const res = await fetch(base + '/_hub/api/devices', { headers: auth })
    const j = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(j.error || '读取设备失败 HTTP ' + res.status)
    const list = Array.isArray(j.devices) ? j.devices : []
    if (preferred && list.some((d) => d.id === preferred)) return preferred
    const same = list.find(
      (d) => d.name === name && (d.kind === 'mac' || d.kind === 'plugin'),
    )
    if (same) return same.id
    const r2 = await fetch(base + '/_hub/api/devices', {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({
        name,
        os: 'darwin',
        kind: 'mac',
        model: '',
        chip: '',
        osVersion: '',
      }),
    })
    const j2 = await r2.json().catch(() => ({}))
    if (!r2.ok || !j2.device?.id) throw new Error(j2.error || '创建设备失败')
    return j2.device.id
  }

  async function doLogin({ hub, user, pass, deviceName }) {
    const base = trimSlash(hub || DEFAULT_HUB)
    if (!/^https?:\/\//i.test(base)) throw new Error('网站地址要以 http(s):// 开头')
    if (!user || !pass) throw new Error('用户名和密码都要填')
    const res = await fetch(base + '/_hub/api/login/password', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ user, pass }),
    })
    const j = await res.json().catch(() => ({}))
    if (!res.ok || !j.token) throw new Error(j.error || '登录失败 HTTP ' + res.status)
    const name = String(deviceName || '').trim() || hostname() + ' 插件'
    const deviceId = await ensureDevice(base, j.token, name, current?.deviceId)
    current = { hub: base, token: j.token, deviceId, deviceName: name }
    writeJson(CONFIG, current)
    lastError = ''
    reconnect()
    return status()
  }

  /* ────────── 给设置页用的本地 HTTP 接口 ────────── */

  const readBody = (req) =>
    new Promise((resolve, reject) => {
      let size = 0
      const chunks = []
      req.on('data', (chunk) => {
        size += chunk.length
        if (size > 65536) {
          reject(new Error('too large'))
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      req.on('error', reject)
    })

  const sendJSON = (res, code, obj) => {
    try {
      res.writeHead(code, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      res.end(JSON.stringify(obj))
    } catch {
      /* ignore */
    }
  }

  const guard = (req) => {
    const ip = req.socket?.remoteAddress || ''
    if (!(ip.startsWith('127.') || ip === '::1' || ip.startsWith('::ffff:127.'))) {
      return false
    }
    const origin = req.headers.origin
    if (origin) {
      const base = localOrigin()
      if (base && origin !== base) return false
    }
    return true
  }

  ctx.effect(
    () => {
      const offs = [
        ctx.webServer.register({
          path: '/_remote-access/status',
          kind: 'exact',
          handler: (req, res) => {
            if (!guard(req)) return sendJSON(res, 403, { ok: false, error: 'forbidden' })
            if (req.method !== 'GET') {
              return sendJSON(res, 405, { ok: false, error: 'method not allowed' })
            }
            sendJSON(res, 200, status())
          },
        }),
        ctx.webServer.register({
          path: '/_remote-access/login',
          kind: 'exact',
          handler: async (req, res) => {
            if (!guard(req)) return sendJSON(res, 403, { ok: false, error: 'forbidden' })
            if (req.method !== 'POST') {
              return sendJSON(res, 405, { ok: false, error: 'method not allowed' })
            }
            try {
              const body = JSON.parse((await readBody(req)) || '{}')
              const st = await doLogin({
                hub: body.hub,
                user: String(body.user || '').trim(),
                pass: String(body.pass || ''),
                deviceName: String(body.deviceName || '').trim(),
              })
              sendJSON(res, 200, st)
            } catch (e) {
              lastError = String(e?.message || e)
              sendJSON(res, 400, { ok: false, error: lastError })
            }
          },
        }),
        ctx.webServer.register({
          path: '/_remote-access/logout',
          kind: 'exact',
          handler: (req, res) => {
            if (!guard(req)) return sendJSON(res, 403, { ok: false, error: 'forbidden' })
            if (req.method !== 'POST') {
              return sendJSON(res, 405, { ok: false, error: 'method not allowed' })
            }
            current = {
              hub: current?.hub || DEFAULT_HUB,
              deviceName: current?.deviceName || '',
            }
            writeJson(CONFIG, current)
            closeRelay()
            lastError = ''
            sendJSON(res, 200, status())
          },
        }),
      ]
      if (current?.token && current?.deviceId) connect()
      return () => {
        stopped = true
        closeRelay()
        for (const off of offs) {
          try {
            off()
          } catch {
            /* ignore */
          }
        }
      }
    },
    'remote access',
  )
}
