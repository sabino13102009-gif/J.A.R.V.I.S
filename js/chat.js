// Conversa: streaming, aprovações, fontes, indicadores de atividade e modo de conversa por voz.
import { core } from './core-client.js';
import { $, el, renderRich, toast } from './util.js';
import { Recorder, beep, findWake, playBlob, stopPlayback } from './voice.js';

const messagesEl = $('#messages'), inputEl = $('#message'), sendBtn = $('#sendButton'), stopBtn = $('#stopButton');
export const chat = { cid: null, lastAssistant: '', running: null, bubble: null, text: '', voiceMode: false, wake: false, onActivity: () => {}, onBusy: () => {} };
const recorder = new Recorder();

const scroll = () => { messagesEl.scrollTop = messagesEl.scrollHeight; };
export function addMessage(role, text) {
  const m = el('div', { class: 'msg ' + role }); renderRich(m, text); messagesEl.append(m); scroll();
  if (role === 'assistant') chat.lastAssistant = text;
  return m;
}
const notice = (t, cls = 'notice') => { messagesEl.append(el('div', { class: cls, text: t })); scroll(); };

function toolChip(ev) {
  const c = el('div', { class: 'toolchip ' + (ev.ok ? 'okc' : 'fail') },
    el('b', { text: ev.ok ? '✓ ' : ev.denied ? '⊘ ' : '✗ ' }), `${ev.name} — ${ev.denied ? 'negado por você' : ev.summary}`);
  if (ev.output) c.append(el('pre', { text: ev.output }));
  messagesEl.append(c); scroll(); chat.bubble = null; chat.text = '';
}
function sources(items) {
  const w = el('div', { class: 'toolchip okc' }, el('b', { text: 'Fontes consultadas' }));
  (items || []).forEach(i => {
    let safe = '#'; try { const u = new URL(i.url); if (/^https?:$/.test(u.protocol)) safe = u.href; } catch { /* inválida */ }
    w.append(el('a', { href: safe, target: '_blank', rel: 'noopener noreferrer', class: 'src', text: `${i.title} — ${i.url}` }));
  });
  messagesEl.append(w); scroll();
}

function handle(ev) {
  switch (ev.type) {
    case 'token':
      if (!chat.bubble) { chat.bubble = addMessage('assistant', ''); chat.text = ''; }
      chat.text += ev.text; renderRich(chat.bubble, chat.text); chat.lastAssistant = chat.text; scroll(); break;
    case 'tool': toolChip(ev); break;
    case 'pending': showApproval(ev.pending); break;
    case 'notice': notice(ev.text); break;
    case 'sources': sources(ev.items); break;
    case 'activity': chat.onActivity(ev.state); break;
    case 'error': chat.bubble = null; addMessage('assistant', ev.message).classList.add('error'); break;
  }
}

function setBusy(b) { sendBtn.disabled = b; stopBtn.hidden = !b; sendBtn.textContent = b ? 'Processando…' : 'Enviar'; chat.onBusy(b); }

async function run(kind, payload) {
  chat.bubble = null; chat.text = ''; setBusy(true);
  const s = core.stream(kind, payload, handle); chat.running = s;
  await s.done; chat.running = null; setBusy(false);
  document.dispatchEvent(new CustomEvent('jarvis:refresh'));
  return chat.lastAssistant;
}

export async function send(text) {
  text = text.trim(); if (!text || chat.running) return;
  if (core.status !== 'online') { toast('CORE offline: não consigo falar com o cérebro do J.A.R.V.I.S.', 'bad'); return; }
  $('#approvalArea').replaceChildren(); addMessage('user', text);
  const before = chat.lastAssistant;
  const answer = await run('chat', { message: text, conversation_id: chat.cid });
  if (chat.voiceMode && answer && answer !== before) await speak(answer);
}

function showApproval(p) {
  const area = $('#approvalArea'); area.replaceChildren();
  const high = p.risk === 'alto';
  const card = el('div', { class: 'approval' + (high ? ' alto' : '') });
  const title = el('p', { class: 'title' });
  if (p.admin) title.append(el('span', { class: 'badge', text: 'ADMIN · UAC' }));
  title.append(el('span', { class: 'badge' + (high ? '' : ' warn'), text: high ? 'RISCO ALTO' : 'APROVAÇÃO NECESSÁRIA' }));
  const detail = el('pre', { class: 'detail' + (p.detail_kind === 'diff' ? ' diff' : '') });
  if (p.detail_kind === 'diff') (p.detail || '').split('\n').forEach(l => detail.append(el('div', {
    class: l.startsWith('@@') ? 'hunk' : l.startsWith('+') && !l.startsWith('+++') ? 'add' : l.startsWith('-') && !l.startsWith('---') ? 'del' : '', text: l || ' ' })));
  else detail.textContent = p.detail;
  card.append(title, el('p', { text: p.summary }), detail);
  let confirm = null; const err = el('div', { class: 'err' });
  if (high) { card.append(el('p', { text: 'Leia o comando acima. Para aprovar, digite CONFIRMAR:' })); confirm = el('input', { type: 'text', autocomplete: 'off', placeholder: 'CONFIRMAR' }); card.append(confirm); }
  const decide = async approved => {
    err.textContent = '';
    if (approved && high && (confirm.value || '').trim().toUpperCase() !== 'CONFIRMAR') { err.textContent = 'Digite CONFIRMAR para aprovar.'; return; }
    card.querySelectorAll('button').forEach(b => (b.disabled = true));
    let failed = '';
    const wrap = ev => { if (ev.type === 'error' && /expirada|usada|CONFIRMAR/.test(ev.message)) failed = ev.message; else handle(ev); };
    chat.bubble = null; setBusy(true);
    const s = core.stream('approval', { token: p.token, approved, confirm: confirm?.value || null }, wrap); chat.running = s;
    await s.done; chat.running = null; setBusy(false);
    if (failed) { err.textContent = failed; if (/expirada|usada/.test(failed)) card.remove(); else card.querySelectorAll('button').forEach(b => (b.disabled = false)); }
    else card.remove();
    document.dispatchEvent(new CustomEvent('jarvis:refresh'));
  };
  card.append(el('button', { type: 'button', text: 'Aprovar', onclick: () => decide(true) }),
    el('button', { type: 'button', class: 'secondary', text: 'Negar', onclick: () => decide(false) }), err);
  area.append(card); card.scrollIntoView({ block: 'nearest' });
}

export async function loadConversation(cid) {
  chat.cid = cid; messagesEl.replaceChildren(); chat.lastAssistant = '';
  try {
    const h = await core.api('/api/history' + (cid ? `?conversation_id=${cid}` : ''));
    if (h.length) h.forEach(m => addMessage(m.role, m.content)); else welcome();
  } catch { welcome(); }
}
export const welcome = () => addMessage('assistant', 'Sistemas iniciados. Posso analisar e editar seus projetos, rodar testes e, com o Acesso Total ligado, usar o PowerShell. Como posso ajudar?');

// ------------------------------------------------------------ voz
export async function speak(text) {
  try {
    chat.onActivity('falando');
    const r = await core.api('/api/voice/speak', { method: 'POST', body: { text: text.slice(0, 2000) } });
    await playBlob(await r.blob());
  } catch (e) { toast('TTS indisponível: ' + e.message, 'bad'); }
  finally { chat.onActivity(''); }
}
async function transcribe(blob, wake = false) {
  const form = new FormData(); form.append('audio', blob, 'voice.webm');
  const d = await core.api('/api/voice/transcribe' + (wake ? '?wake=true' : ''), { method: 'POST', form });
  return (d.text || '').trim();
}
export async function listenOnce(setLevel) {
  const blob = await recorder.record({ onLevel: setLevel });
  return blob ? transcribe(blob) : '';
}
export const stopListening = () => recorder.stop();

/** Conversa por voz (botão): ouve → envia → fala a resposta → ouve de novo, até ser desligada. */
export async function voiceLoop(ui) {
  chat.voiceMode = true; ui(true, 'Ouvindo…');
  try {
    while (chat.voiceMode && core.status === 'online') {
      ui(true, 'Ouvindo…');
      let text = '';
      try { text = await listenOnce(l => ui(true, 'Ouvindo…', l)); }
      catch (e) { toast('Voz: ' + e.message, 'bad'); break; }
      if (!chat.voiceMode) break;
      if (!text) continue;
      ui(true, 'Processando…'); await send(text);
    }
  } finally { chat.voiceMode = false; stopPlayback(); ui(false, ''); }
}

/**
 * Escuta contínua: fica ouvindo (modelo leve do CORE) e só age quando ouve "Jarvis".
 * "Jarvis, abra o bloco de notas" → executa direto. Só "Jarvis" → apita e espera o comando.
 * Áudio e transcrição ficam 100% no seu PC; a escuta pausa enquanto o J.A.R.V.I.S. fala.
 */
export async function wakeLoop(ui) {
  if (chat.wake) return;
  chat.wake = true; chat.voiceMode = true;   // voiceMode: as respostas são faladas
  let err = null;
  try {
    while (chat.wake && core.status === 'online') {
      ui(true, 'Diga "Jarvis"…');
      const blob = await recorder.record({ persist: true, waitMs: 4000, silenceMs: 900, maxMs: 15000, onLevel: l => ui(true, null, l) });
      if (!blob || !chat.wake) continue;
      if (chat.running) continue;                     // há uma resposta/aprovação em andamento
      const text = await transcribe(blob, true);
      const hit = findWake(text);
      if (!hit) continue;
      let cmd = hit.rest;
      if (cmd.split(/\s+/).filter(Boolean).length < 2) {   // só chamou o nome: pede o comando
        beep(); ui(true, 'Pode falar…');
        const b2 = await recorder.record({ persist: true, waitMs: 7000, silenceMs: 1300, maxMs: 30000, onLevel: l => ui(true, null, l) });
        cmd = b2 && chat.wake ? await transcribe(b2) : (cmd || '');
        if (!cmd) { ui(true, 'Não ouvi o comando.'); continue; }
      }
      ui(true, 'Processando…'); await send(cmd);
    }
  } catch (e) { err = e; }
  finally { chat.wake = false; chat.voiceMode = false; recorder.release(); stopPlayback(); ui(false, ''); }
  if (err) throw err;
}
export function stopVoice() { chat.wake = false; chat.voiceMode = false; recorder.stop(); recorder.release(); stopPlayback(); core.api('/api/voice/stop', { method: 'POST' }).catch(() => {}); }

// ------------------------------------------------------------ entrada
export function bindChatInput() {
  $('#chatForm').addEventListener('submit', e => { e.preventDefault(); const t = inputEl.value; inputEl.value = ''; send(t); });
  inputEl.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chatForm').requestSubmit(); } });
  stopBtn.onclick = () => chat.running?.cancel();
}
