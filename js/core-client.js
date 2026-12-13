// Cliente do J.A.R.V.I.S. CORE: descoberta, pareamento, REST (Bearer) e WebSocket com reconexão.
// O PWA NUNCA executa nada no Windows: tudo passa por aqui, e o CORE decide/pede aprovação.
import { API_VERSION } from './version.js';

const KEY = { url: 'jarvis.core.url', token: 'jarvis.core.token', name: 'jarvis.device.name' };
const DEFAULT_PORT = 8765;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const AS = { targetAddressSpace: 'loopback' }; // exigido pelo Local Network Access do Chrome/Edge

/** Só aceita http://127.0.0.1|localhost[:porta]. Impede que um link malicioso mande o token para outro servidor. */
export function normalizeCoreUrl(input) {
  try {
    const u = new URL(/^\w+:\/\//.test(input) ? input : 'http://' + input);
    if (u.protocol !== 'http:' || !LOOPBACK.has(u.hostname)) return null;
    return `http://${u.hostname}:${u.port || DEFAULT_PORT}`;
  } catch { return null; }
}

const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* storage bloqueado */ } },
};

export function defaultDeviceName() {
  const ua = navigator.userAgent;
  const b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : 'Navegador';
  const p = navigator.userAgentData?.platform || (/Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : 'dispositivo');
  return `${b} · ${p}`;
}

export class CoreClient extends EventTarget {
  constructor() {
    super();
    this.url = store.get(KEY.url) || `http://127.0.0.1:${DEFAULT_PORT}`;
    this.token = store.get(KEY.token);
    this.deviceName = store.get(KEY.name) || defaultDeviceName();
    this.status = 'idle'; // idle | connecting | unpaired | online | offline | incompatible
    this.info = null; this.device = null; this.coreState = {};
    this.ws = null; this.streams = new Map(); this.seq = 0; this.retry = 0; this._timer = null;
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  setStatus(s, extra) { if (this.status !== s) { this.status = s; this.emit('status', { status: s, ...extra }); } }
  setUrl(u) { this.url = u; store.set(KEY.url, u); }
  setDeviceName(n) { this.deviceName = n.trim().slice(0, 60) || defaultDeviceName(); store.set(KEY.name, this.deviceName); }

  // ------------------------------------------------------------ rede
  async rawFetch(base, path, opts = {}, timeout = 0) {
    const ctl = new AbortController();
    const t = timeout ? setTimeout(() => ctl.abort(), timeout) : null;
    if (opts.signal) opts.signal.addEventListener('abort', () => ctl.abort());
    try { return await fetch(base + path, { ...AS, ...opts, signal: ctl.signal }); }
    finally { if (t) clearTimeout(t); }
  }
  async hello(base = this.url) {
    try { const r = await this.rawFetch(base, '/api/hello', {}, 1500); return r.ok ? await r.json() : null; }
    catch { return null; }
  }
  /** Procura o CORE: URL salva, porta padrão e vizinhas. */
  async discover() {
    const seen = new Set(), cands = [];
    for (const u of [this.url, `http://127.0.0.1:${DEFAULT_PORT}`, ...[1, 2, 3].map(i => `http://127.0.0.1:${DEFAULT_PORT + i}`)]) {
      if (!seen.has(u)) { seen.add(u); cands.push(u); }
    }
    for (const u of cands) {
      const info = await this.hello(u);
      if (info && /J\.?A\.?R\.?V\.?I\.?S/i.test(info.name || '')) { this.setUrl(u); return info; }
    }
    return null;
  }

  /** Conecta: descobre → valida versão → autentica (token) ou pede pareamento. Chame sempre a partir da UI/boot. */
  async connect() {
    clearTimeout(this._timer);
    this.setStatus('connecting');
    const info = await this.discover();
    if (!info) return this.goOffline();
    this.info = info;
    if (info.api_version !== API_VERSION) { this.setStatus('incompatible', { info }); return false; }
    if (!this.token) { this.setStatus('unpaired', { info }); return false; }
    try {
      const r = await this.api('/api/status');
      this.device = r.device; this.coreState = { phase: r.phase, activity: r.activity };
    } catch (e) {
      if (e.status === 401) return this.forgetToken();
      return this.goOffline();
    }
    this.retry = 0;
    this.openSocket();
    this.setStatus('online', { info });
    return true;
  }

  goOffline() {
    this.closeSocket();
    this.setStatus('offline');
    const wait = Math.min(15000, 2000 * 2 ** Math.min(this.retry++, 3));
    this._timer = setTimeout(() => this.connect(), wait); // procura o CORE de novo sozinho
    return false;
  }
  forgetToken() { this.token = null; store.set(KEY.token, null); this.closeSocket(); this.setStatus('unpaired', { info: this.info }); return false; }
  disconnect() { clearTimeout(this._timer); this.closeSocket(); this.setStatus('idle'); }

  async pair(code) {
    const r = await this.rawFetch(this.url, '/api/pair', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, device_name: this.deviceName }),
    }, 8000);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.detail || `HTTP ${r.status}`), { status: r.status });
    this.token = d.token; store.set(KEY.token, d.token);
    return this.connect();
  }

  async api(path, { method = 'GET', body, form, signal } = {}) {
    const headers = { Authorization: `Bearer ${this.token}` };
    let payload;
    if (form) payload = form; else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    let r;
    try { r = await this.rawFetch(this.url, path, { method, headers, body: payload, signal }); }
    catch (e) { if (e.name === 'AbortError') throw e; throw Object.assign(new Error('CORE inacessível'), { status: 0 }); }
    if (r.status === 401) { const e = Object.assign(new Error('Não autenticado'), { status: 401 }); this.forgetToken(); throw e; }
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw Object.assign(new Error(d.detail || `HTTP ${r.status}`), { status: r.status }); }
    return (r.headers.get('content-type') || '').includes('application/json') ? r.json() : r;
  }

  // ------------------------------------------------------------ WebSocket
  openSocket() {
    this.closeSocket();
    const ws = new WebSocket(this.url.replace(/^http/, 'ws') + '/ws'); // sem 2º argumento de opções (spec do LNA)
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: this.token }));
    ws.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.type === 'ready') { this.device = m.device; this.coreState = m.state; this.emit('state', m.state); this._ping(); return; }
      if (m.type === 'state') { this.coreState = m; this.emit('state', m); return; }
      if (m.type === 'auth_error' || m.type === 'revoked') { this.forgetToken(); this.failStreams('Dispositivo não autorizado.'); return; }
      if (m.type === 'pong') return;
      const h = m.id && this.streams.get(m.id);
      if (h) { h.onEvent(m); if (m.type === 'done' || m.type === 'error') { this.streams.delete(m.id); h.resolve(); } }
    };
    ws.onclose = () => { if (this.ws === ws) { this.ws = null; this.failStreams('Conexão com o CORE perdida.'); if (this.status === 'online') this.goOffline(); } };
    ws.onerror = () => {};
  }
  _ping() { clearInterval(this._pi); this._pi = setInterval(() => this.ws?.readyState === 1 && this.ws.send('{"type":"ping"}'), 20000); }
  closeSocket() { clearInterval(this._pi); const w = this.ws; this.ws = null; if (w) { w.onclose = null; try { w.close(); } catch { /* já fechado */ } } }
  failStreams(msg) { for (const [id, h] of this.streams) { h.onEvent({ type: 'error', message: msg }); h.resolve(); this.streams.delete(id); } }

  /** Envia chat/aprovação e entrega eventos a onEvent. Retorna { done: Promise, cancel() }. WS se disponível; senão HTTP NDJSON. */
  stream(kind, payload, onEvent) {
    if (this.ws?.readyState === 1) {
      const id = `m${++this.seq}`;
      let resolve; const done = new Promise(r => (resolve = r));
      this.streams.set(id, { onEvent, resolve });
      this.ws.send(JSON.stringify({ type: kind, id, ...payload }));
      return { done, cancel: () => this.ws?.send(JSON.stringify({ type: 'cancel', id })) };
    }
    const ctl = new AbortController();
    const path = kind === 'chat' ? '/api/chat' : `/api/approval/${encodeURIComponent(payload.token)}`;
    const body = kind === 'chat' ? { message: payload.message, conversation_id: payload.conversation_id }
      : { approved: payload.approved, confirm: payload.confirm };
    const done = (async () => {
      try {
        const r = await this.api(path, { method: 'POST', body, signal: ctl.signal });
        const reader = r.body.getReader(), dec = new TextDecoder(); let buf = '';
        for (;;) {
          const { value, done: end } = await reader.read(); if (end) break;
          buf += dec.decode(value, { stream: true });
          let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) onEvent(JSON.parse(l)); }
        }
      } catch (e) { if (e.name !== 'AbortError') onEvent({ type: 'error', message: e.message }); }
    })();
    return { done, cancel: () => ctl.abort() };
  }
}

export const core = new CoreClient();
