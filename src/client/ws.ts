type Handler = (event: string, data: any) => void

/** WebSocket RPC with automatic reconnect. */
class Client {
  private ws?: WebSocket
  private seq = 0
  private pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>()
  private handlers = new Set<Handler>()
  private statusHandlers = new Set<(up: boolean) => void>()
  private retry = 0
  up = false

  connect() {
    const proto = location.protocol === "https:" ? "wss" : "ws"
    const ws = new WebSocket(`${proto}://${location.host}/ws`)
    this.ws = ws
    ws.onopen = () => {
      this.up = true
      this.retry = 0
      this.statusHandlers.forEach((h) => h(true))
    }
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data))
      if (m.id !== undefined) {
        const p = this.pending.get(m.id)
        this.pending.delete(m.id)
        if (!p) return
        m.error ? p.rej(new Error(m.error)) : p.res(m.result)
      } else if (m.event) this.handlers.forEach((h) => h(m.event, m.data))
    }
    ws.onclose = () => {
      this.up = false
      this.statusHandlers.forEach((h) => h(false))
      for (const p of this.pending.values()) p.rej(new Error("Disconnected"))
      this.pending.clear()
      setTimeout(() => this.connect(), Math.min(5000, 400 * 2 ** this.retry++))
    }
  }
  call<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    return new Promise((res, rej) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return rej(new Error("Not connected to the Trellis server"))
      const id = ++this.seq
      this.pending.set(id, { res, rej })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  onEvent(h: Handler) {
    this.handlers.add(h)
    return () => void this.handlers.delete(h)
  }
  onStatus(h: (up: boolean) => void) {
    this.statusHandlers.add(h)
    return () => void this.statusHandlers.delete(h)
  }
}

export const client = new Client()
