// Voz: gravação com detecção de fala/silêncio (STT local no CORE) e reprodução do TTS local do CORE.
// Nada de reconhecimento na nuvem: o áudio só vai para o seu próprio computador.
export class Recorder {
  constructor() { this.rec = null; this.stream = null; this.ctx = null; this.an = null; this.timer = null; this.stopFlag = false; this.noise = 0.008; }
  get active() { return !!this.rec && this.rec.state === 'recording'; }
  stop() { this.stopFlag = true; if (this.active) this.rec.stop(); }

  /** Libera o microfone (a escuta contínua mantém o fluxo aberto entre trechos). */
  release() {
    this.stop(); clearInterval(this.timer);
    this.stream?.getTracks().forEach(t => t.stop()); this.ctx?.close().catch(() => {});
    this.stream = this.ctx = this.an = null;
  }

  async _open() {
    if (this.stream?.active && this.ctx && this.ctx.state !== 'closed') { await this.ctx.resume().catch(() => {}); return; }
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new Ctx(); await this.ctx.resume().catch(() => {});
    if (this.ctx.state !== 'running') { this.release(); throw Object.assign(new Error('Toque na tela uma vez para ativar o microfone.'), { code: 'SUSPENDED' }); }
    this.an = this.ctx.createAnalyser(); this.an.fftSize = 1024; this.ctx.createMediaStreamSource(this.stream).connect(this.an);
  }

  /**
   * Grava um trecho de fala. Resolve com Blob, ou null se não houve fala (tempo de espera esgotado / fala curta demais).
   * waitMs: quanto esperar a fala começar · silenceMs: silêncio que encerra · persist: mantém o microfone aberto.
   */
  async record({ onLevel = () => {}, silenceMs = 1500, maxMs = 30000, waitMs = 9000, persist = false, minVoiceMs = 300, threshold = 0.02 } = {}) {
    this.stopFlag = false;
    await this._open();
    const buf = new Uint8Array(this.an.fftSize), chunks = [];
    this.rec = new MediaRecorder(this.stream);
    this.rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    let voiced = 0, lastVoice = performance.now(), last = lastVoice; const started = last, STEP = 60;
    return new Promise(resolve => {
      this.timer = setInterval(() => {   // setInterval (não requestAnimationFrame): continua com a janela minimizada
        if (!this.active) return;
        this.an.getByteTimeDomainData(buf);
        let sum = 0; for (const v of buf) { const x = (v - 128) / 128; sum += x * x; }
        const level = Math.sqrt(sum / buf.length), now = performance.now(); onLevel(level);
        const thr = Math.max(threshold, this.noise * 3);          // limiar adaptativo ao ruído do ambiente
        if (level > thr) { voiced += now - last; lastVoice = now; } else if (voiced < minVoiceMs) this.noise = this.noise * 0.95 + level * 0.05;
        last = now;
        const heard = voiced >= minVoiceMs;
        if ((heard && now - lastVoice > silenceMs) || now - started > maxMs || (!heard && now - started > waitMs)) this.rec.stop();
      }, STEP);
      this.rec.onstop = () => {
        clearInterval(this.timer);
        const ok = voiced >= minVoiceMs;
        if (!persist) this.release();
        resolve(ok ? new Blob(chunks, { type: this.rec?.mimeType || 'audio/webm' }) : null);
      };
      this.rec.start();
    });
  }
}

// ------------------------------------------------------------ palavra de ativação
const norm = t => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// o Whisper às vezes escreve "Jarvis" como Jarbas/Garvis/Javis/Charvis/Jarves…
const WAKE = /\b(?:j|g|ch)a+r+[vb][ie]?s\b|\bjavis\b|\bjarbas\b|\bj[ae]rvi[sz]\b/;
/** Procura "Jarvis" no texto transcrito. Retorna { rest } (o que veio depois do nome) ou null. */
export function findWake(text) {
  const n = norm(text || ''), m = WAKE.exec(n);
  if (!m) return null;
  const rest = (text || '').slice(m.index + m[0].length).replace(/^[\s,.:;!?\-–—]+/, '').trim();
  return { rest };
}

export function beep(freq = 880, ms = 140) {
  try {
    const c = new (window.AudioContext || window.webkitAudioContext)(), o = c.createOscillator(), g = c.createGain();
    o.frequency.value = freq; g.gain.value = 0.08; o.connect(g); g.connect(c.destination); o.start();
    setTimeout(() => { o.stop(); c.close(); }, ms);
  } catch { /* sem áudio */ }
}

let current = null;
export function stopPlayback() { if (current) { current.pause(); current = null; } }
export function playBlob(blob) {
  stopPlayback();
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob), a = new Audio(url); current = a;
    const end = () => { URL.revokeObjectURL(url); if (current === a) current = null; resolve(); };
    a.onended = end; a.onpause = end; a.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Falha ao reproduzir o áudio.')); };
    a.play().catch(reject);
  });
}
