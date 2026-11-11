import { pack, unpack } from 'msgpackr';
import type { C2S, S2C } from '../shared/protocol.js';

export class Net {
  private ws: WebSocket | null = null;
  onMsg: (m: S2C) => void = () => {};
  onClose: () => void = () => {};
  rtt = 0;
  private pingTimer = 0;

  static url(): string {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const base = location.pathname.replace(/[^/]*$/, ''); // "/archers/" in production, "/" in dev
    return `${proto}://${location.host}${base}ws`;
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(Net.url());
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      ws.onopen = () => {
        this.pingTimer = window.setInterval(() => this.send({ t: 'ping', ts: performance.now() }), 2000);
        resolve();
      };
      ws.onerror = () => reject(new Error('连接失败'));
      ws.onclose = () => { clearInterval(this.pingTimer); this.onClose(); };
      ws.onmessage = (ev) => {
        const m = unpack(new Uint8Array(ev.data as ArrayBuffer)) as S2C;
        if (m.t === 'pong') { this.rtt = performance.now() - m.ts; return; }
        this.onMsg(m);
      };
    });
  }

  send(m: C2S) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(pack(m) as unknown as Uint8Array<ArrayBuffer>);
    }
  }
  close() { this.ws?.close(); }
}
