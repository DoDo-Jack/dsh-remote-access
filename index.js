import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'

export const name = 'dsh-remote-access'
export const inject = ['webServer', 'connection']

const CONFIG_PATH = join(
  homedir(),
  'Library/Application Support/RemoteHarness/config.json',
)

const b64 = (buf) => Buffer.from(buf).toString('base64')
const trimSlash = (s) => String(s || '').replace(/\/+$/, '')

function readLogin() {
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, 'utf8'))
  } catch {
    return null
  }
}

export function apply(ctx, config = {}) {
  const log = (...args) => console.log('[dsh-remote-access]', ...args)
  const login = readLogin()
  if (!login?.token || !login?.deviceId) {
    log(`no login config at ${CONFIG_PATH}; plugin idle`)
    return
  }
  const hub = trimSlash(config.hub || login.hub || 'https://dsh.521toy.cn')
  const deviceId = String(login.deviceId)
  const agentUrl =
    hub.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:') +
    '/agent?token=' +
    encodeURIComponent(String(login.token))

  let relay = null
  let stopped = false
  let retry = 3000
  let retryTimer = null
  let cookieJar = ''
  let cookieAt = 0
  let cookiePromise = null
  const localSockets = new Map()

  const origin = () => {
    try {
      return trimSlash(ctx.webServer.getOrigin())
    } catch {
      return ''
    }
  }

  const send = (frame) => {
    if (!relay || relay.readyState !== WebSocket.OPEN) return
    try {
      relay.send(JSON.stringify(frame))
    } catch (e) {
      log('send failed:', e?.message || e)
    }
  }

  const localUrl = (path) => {
    const base = origin()
    if (!base) return ''
    const p = String(path || '/')
    return base + (p.startsWith('/') ? p : '/' + p)
  }

  const absorbCookies = (res) => {
    let list = []
    if (typeof res.headers.getSetCookie === 'function') {
      list = res.headers.getSetCookie()
    } else {
      const raw = res.headers.get('set-cookie')
      if (raw) list = [raw]
    }
    const jar = list
      .map((v) => String(v).split(';')[0].trim())
      .filter((v) => v.startsWith('dsh-'))
    if (jar.length) {
      cookieJar = jar.join('; ')
      cookieAt = Date.now()
    }
  }

  const refreshCookie = async () => {
    if (cookiePromise) return cookiePromise
    cookiePromise = (async () => {
      const base = origin()
      if (!base) throw new Error('local Harness not running')
      const authed = ctx.connection.authenticatedUrl(base + '/')
      const res = await fetch(authed, {
        redirect: 'manual',
        headers: { accept: 'text/html' },
      })
      absorbCookies(res)
      if (!cookieJar) throw new Error('no local cookie (status ' + res.status + ')')
      return cookieJar
    })().finally(() => {
      cookiePromise = null
    })
    return cookiePromise
  }

  const cookie = async (force = false) => {
    if (!force && cookieJar && Date.now() - cookieAt < 10 * 60 * 1000) {
      return cookieJar
    }
    return refreshCookie()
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

  const fetchLocal = async (frame, forceCookie) => {
    const ck = await cookie(forceCookie)
    const url = localUrl(frame.path)
    if (!url) throw new Error('local Harness not running')
    const headers = {}
    for (const [key, value] of Object.entries(frame.headers || {})) {
      const k = key.toLowerCase()
      if (
        k === 'host' ||
        k === 'content-length' ||
        k === 'connection' ||
        k === 'accept-encoding' ||
        k === 'cookie' ||
        k === 'origin' ||
        k === 'referer'
      ) {
        continue
      }
      headers[key] = value
    }
    const base = origin()
    // 必须覆盖成监听器自己的 authority：浏览器发来的 Origin 是 dsh.521toy.cn，
    // 原样转发会被本机 DSH 的 Host/Origin 栅栏判 403。
    headers.cookie = ck
    headers.origin = base
    headers.referer = base + '/'
    const body = frame.body ? Buffer.from(String(frame.body), 'base64') : undefined
    const res = await fetch(url, {
      method: frame.method || 'GET',
      headers,
      body,
      redirect: 'manual',
    })
    absorbCookies(res)
    return res
  }

  const forwardHTTP = async (frame) => {
    const id = frame.id
    try {
      let res = await fetchLocal(frame, false)
      if (res.status === 401 || res.status === 302 || res.status === 303) {
        try {
          res = await fetchLocal(frame, true)
        } catch {
          /* keep the first response */
        }
      }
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
      const base = origin()
      if (!base) throw new Error('local Harness not running')
      const ck = await cookie(false)
      const path = String(frame.path || '/')
      const url =
        base.replace(/^http/i, 'ws') + (path.startsWith('/') ? path : '/' + path)
      const ws = new WebSocket(url, {
        headers: { Cookie: ck, Origin: base },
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

  const connect = () => {
    if (stopped) return
    const ws = new WebSocket(agentUrl, {
      maxPayload: 64 << 20,
      perMessageDeflate: false,
    })
    relay = ws
    ws.on('open', () => {
      retry = 3000
      log('relay connected:', hub, 'device:', deviceId)
      ws.send(JSON.stringify({ t: 'hello', deviceId }))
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
      log('relay rejected:', res.statusCode)
      try {
        ws.terminate()
      } catch {
        /* ignore */
      }
    })
    ws.on('close', (code) => {
      if (relay === ws) relay = null
      closeLocalSockets()
      if (stopped) return
      log('relay closed:', code, 'retry in', retry, 'ms')
      retryTimer = setTimeout(connect, retry)
      retry = Math.min(retry * 2, 30000)
    })
    ws.on('error', (e) => log('relay error:', e?.message || e))
  }

  ctx.effect(
    () => {
      connect()
      const heartbeat = setInterval(() => {
        if (relay && relay.readyState === WebSocket.OPEN) {
          try {
            relay.send(JSON.stringify({ t: 'state', dsh: true }))
          } catch {
            /* ignore */
          }
        }
      }, 30000)
      return () => {
        stopped = true
        clearInterval(heartbeat)
        clearTimeout(retryTimer)
        closeLocalSockets()
        try {
          relay?.close(1000)
        } catch {
          /* ignore */
        }
        relay = null
      }
    },
    'remote access relay',
  )
}
