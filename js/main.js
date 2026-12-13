// Inicialização: service worker, descoberta/pareamento do CORE, indicadores e navegação.
import { core, normalizeCoreUrl } from './core-client.js';
import { API_VERSION, PWA_VERSION } from './version.js';
import { $, $$, el, toast } from './util.js';
import { bindChatInput, chat, listenOnce, loadConversation, speak, stopListening, stopVoice, voiceLoop, wakeLoop } from './chat.js';
import * as P from './panels.js';

$('#pwaVer').textContent = PWA_VERSION;

// ------------------------------------------------------------ service worker (PWA instalável + atualização via GitHub)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) toast('Nova versão da interface instalada. Recarregue para usar.'); });
    });
  }).catch(() => {});
}

// ------------------------------------------------------------ navegação
function show(view) {
  $$('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  if (core.status !== 'online') return;
  ({ history: P.renderHistory, memory: () => P.renderMemory($('#memSearch').value.trim()), projects: P.renderProjects,
     tools: P.renderTools, settings: () => { P.loadPreferences(); P.renderConnection(); } }[view] || (() => {}))();
}
P.setGoto(show);
$$('#tabs button').forEach(b => (b.onclick = () => show(b.dataset.view)));
$('#refreshProjects').onclick = P.renderProjects;
$('#newChat').onclick = $('#newChat2').onclick = P.newConversation;
$('#clearButton').onclick = async () => {
  if (!confirm('Apagar as mensagens desta conversa?')) return;
  try { await core.api('/api/history' + (chat.cid ? `?conversation_id=${chat.cid}` : ''), { method: 'DELETE' }); await loadConversation(chat.cid); } catch (e) { toast(e.message, 'bad'); }
};

// ------------------------------------------------------------ indicadores
const ACTIVITY = { '': ['PRONTO', 'ok'], pensando: ['PENSANDO…', 'busy'], pesquisando: ['PESQUISANDO…', 'busy'],
  consultando_memoria: ['CONSULTANDO MEMÓRIA…', 'busy'], executando_ferramenta: ['EXECUTANDO FERRAMENTA…', 'busy'],
  aguardando_aprovacao: ['AGUARDANDO APROVAÇÃO', 'on'], falando: ['FALANDO…', 'busy'] };
let localActivity = '', coreActivity = '';
function paintActivity() {
  const online = core.status === 'online';
  const key = localActivity || coreActivity;
  const [txt, cls] = online ? (ACTIVITY[key] || ACTIVITY['']) : ['—', ''];
  const c = $('#activityChip'); c.textContent = txt; c.className = 'chip ' + cls;
  $('#dot').className = 'dot ' + (!online ? (core.status === 'offline' ? 'offline' : '') : key && key !== 'aguardando_aprovacao' ? 'busy' : 'online');
}
chat.onActivity = s => { localActivity = s; paintActivity(); };
chat.onBusy = b => { if (!b) { localActivity = ''; paintActivity(); } };
core.addEventListener('state', e => { coreActivity = e.detail.speaking ? 'falando' : (e.detail.activity || ''); paintActivity();
  if (e.detail.access_mode && e.detail.access_mode !== (access.mode)) refresh(); });
let access = { mode: 'projetos' };

const CONN = { idle: ['DESCONECTADO', ''], connecting: ['CONECTANDO AO CORE…', 'busy'], unpaired: ['CORE ENCONTRADO · PAREAR', 'on'],
  online: ['CORE ONLINE', 'ok'], offline: ['CORE OFFLINE', 'bad'], incompatible: ['VERSÃO INCOMPATÍVEL', 'bad'] };
function paintConn() { const [t, c] = CONN[core.status]; const e = $('#connChip'); e.textContent = t; e.className = 'chip ' + c; paintActivity(); }

async function refresh() {
  if (core.status !== 'online') return;
  try {
    const d = await core.api('/api/status');
    $('#ollamaChip').textContent = d.ollama.online ? 'OLLAMA CONECTADO' : 'OLLAMA DESCONECTADO'; $('#ollamaChip').className = 'chip ' + (d.ollama.online ? 'ok' : 'bad');
    $('#ollamaChip').title = d.ollama.online ? '' : d.ollama_help || '';
    const im = { online: ['INTERNET ONLINE', 'ok'], offline: ['INTERNET OFFLINE', 'bad'], desativado: ['MODO OFFLINE', ''] }[d.internet] || ['INTERNET —', ''];
    $('#internetChip').textContent = im[0]; $('#internetChip').className = 'chip ' + im[1];
    $('#memoryChip').textContent = d.memory ? `MEMÓRIA OK · ${d.memory.count}` : 'MEMÓRIA INDISPONÍVEL'; $('#memoryChip').className = 'chip ' + (d.memory ? 'ok' : 'bad');
    $('#memoryState').textContent = d.memory ? `SQLite operacional · ${d.memory.count} conhecimentos` : 'Memória indisponível';
    $('#adminChip').hidden = !d.is_admin;
    $('#cpu').textContent = d.cpu + '%'; $('#ram').textContent = d.ram + '%'; $('#disk').textContent = d.disk + '%';
    $('#modelState').textContent = d.ollama.model_installed ? 'INSTALADO' : (d.ollama.online ? 'NÃO INSTALADO' : 'OFFLINE');
    access = d.access; P.setAccess(d.access); coreActivity = d.speaking ? 'falando' : (d.activity || ''); paintActivity();
  } catch { /* o cliente já cuida de offline/401 */ }
}
document.addEventListener('jarvis:refresh', refresh);
setInterval(refresh, 5000);

// ------------------------------------------------------------ portão de conexão (offline / permissão / pareamento)
const gate = $('#gate'), card = $('#gateCard');
function showGate(...nodes) { card.replaceChildren(...nodes); gate.hidden = false; }
const hideGate = () => { gate.hidden = true; };

async function loopbackPermission() {
  try { return (await navigator.permissions.query({ name: 'loopback-network' })).state; } catch { return 'unknown'; }
}
function gateConnecting() { showGate(el('h2', { text: 'CONECTANDO' }), el('p', { text: 'Procurando o J.A.R.V.I.S. CORE neste computador…' })); }
function gateOffline() {
  showGate(el('h2', { text: 'CORE OFFLINE' }),
    el('p', { text: 'Não consegui conectar ao cérebro do J.A.R.V.I.S.' }),
    el('ol', {}, el('li', { text: 'Verifique se o CORE está em execução (ícone na bandeja do Windows).' }),
      el('li', { text: 'Se não estiver, abra "J.A.R.V.I.S." no Menu Iniciar.' }),
      el('li', { text: 'Esta página precisa de permissão para acessar este computador (veja o aviso do navegador).' })),
    el('p', { class: 'note', text: 'Tentando de novo automaticamente…' }),
    el('div', { class: 'actions' }, el('button', { type: 'button', text: 'Tentar agora', onclick: () => start(true) }),
      el('button', { type: 'button', class: 'secondary', text: 'Configurar endereço', onclick: askUrl })));
}
function askUrl() {
  const v = prompt('Endereço do CORE (somente 127.0.0.1 ou localhost):', core.url); if (v === null) return;
  const u = normalizeCoreUrl(v); if (!u) { toast('Endereço inválido.', 'bad'); return; }
  core.setUrl(u); start(true);
}
function gatePermission(state) {
  if (state === 'denied') {
    showGate(el('h2', { text: 'ACESSO BLOQUEADO' }),
      el('p', { text: 'O navegador bloqueou o acesso desta página ao seu computador. Clique no cadeado ao lado do endereço → Configurações do site → permita "Rede local"/"Dispositivos na rede local" e recarregue.' }),
      el('div', { class: 'actions' }, el('button', { type: 'button', text: 'Recarregar', onclick: () => location.reload() })));
    return;
  }
  showGate(el('h2', { text: 'PERMITIR CONEXÃO' }),
    el('p', { text: 'Para falar com o J.A.R.V.I.S. CORE, o navegador vai perguntar se esta página pode acessar este computador (rede local). Escolha "Permitir". Isso só acontece na primeira vez.' }),
    el('div', { class: 'actions' }, el('button', { type: 'button', text: 'Conectar ao CORE', onclick: () => start(true) })));
}
function gatePair(prefill = '', error = '') {
  const input = el('input', { type: 'text', placeholder: 'XXXX-XXXX', autocomplete: 'off', maxlength: '9', value: prefill });
  const err = el('div', { class: 'err', text: error });
  const go = async () => {
    err.textContent = ''; btn.disabled = true;
    try { await core.pair(input.value); } catch (e) { err.textContent = e.message; btn.disabled = false; }
  };
  const btn = el('button', { type: 'button', text: 'Parear', onclick: go });
  input.addEventListener('keydown', e => e.key === 'Enter' && go());
  showGate(el('h2', { text: 'PAREAR DISPOSITIVO' }),
    el('p', { text: 'CORE encontrado. No PC, clique com o botão direito no ícone do J.A.R.V.I.S. na bandeja → "Parear novo dispositivo…" e digite o código aqui.' }),
    input, err, el('div', { class: 'actions' }, btn));
  setTimeout(() => input.focus(), 50);
}
function gateIncompatible() {
  showGate(el('h2', { text: 'VERSÕES INCOMPATÍVEIS' }),
    el('p', { text: `Este PWA fala a API ${API_VERSION}, mas o CORE usa a API ${core.info?.api_version}. Atualize o que estiver mais antigo (o PWA atualiza sozinho pelo GitHub; o CORE, reinstalando o instalador).` }),
    el('div', { class: 'actions' }, el('button', { type: 'button', text: 'Recarregar', onclick: () => location.reload() })));
}

let booted = false;
core.addEventListener('status', async e => {
  paintConn();
  const s = e.detail.status;
  if (s === 'connecting') { if (!booted) gateConnecting(); }
  else if (s === 'offline') { booted = false; gateOffline(); }
  else if (s === 'unpaired') { booted = false; gatePair(pendingCode); pendingCode = ''; }
  else if (s === 'incompatible') gateIncompatible();
  else if (s === 'online') { hideGate(); if (!booted) { booted = true; await onOnline(); } }
});

async function onOnline() {
  await P.loadPreferences(); await loadConversation(chat.cid); refresh();
  try { const s = await core.api('/api/status'); P.setAccess(s.access); } catch { /* ignora */ }
}

// ------------------------------------------------------------ voz (botões)
let prefsVoice = false;
const WAKE_KEY = 'jarvis.wake';
const wakeWanted = () => { try { return localStorage.getItem(WAKE_KEY) === '1'; } catch { return false; } };
const setWakeWanted = v => { try { v ? localStorage.setItem(WAKE_KEY, '1') : localStorage.removeItem(WAKE_KEY); } catch { /* sem storage */ } };
function paintWake(on, msg, level) {
  const b = $('#wakeButton'); b.setAttribute('aria-pressed', on); b.textContent = on ? 'Escuta "Jarvis": ligada' : 'Escuta "Jarvis": desligada';
  if (msg) $('#voiceStatus').textContent = msg; else if (!on) $('#voiceStatus').textContent = 'Voz local (processada no seu PC)';
  $('#dot').classList.toggle('listening', !!on && level > 0.02);
}
async function startWake() {
  if (chat.wake || core.status !== 'online' || !prefsVoice) return;
  try { await wakeLoop(paintWake); }
  catch (e) {
    if (e.code === 'SUSPENDED') {   // navegador exige um toque antes de liberar o áudio
      $('#voiceStatus').textContent = 'Toque na tela uma vez para ativar a escuta "Jarvis".';
      const retry = () => { removeEventListener('pointerdown', retry); removeEventListener('keydown', retry); startWake(); };
      addEventListener('pointerdown', retry, { once: true }); addEventListener('keydown', retry, { once: true });
    } else if (/503|indispon|instalad|STT/i.test(e.message)) { setWakeWanted(false); toast('Escuta indisponível: o CORE está sem o reconhecimento de voz local (faster-whisper).', 'bad'); }
    else { setWakeWanted(false); toast('Escuta "Jarvis": ' + e.message, 'bad'); }
  }
}
$('#wakeButton').onclick = () => {
  if (chat.wake) { setWakeWanted(false); stopVoice(); return; }
  setWakeWanted(true); startWake();
};
core.addEventListener('status', e => { if (e.detail.status === 'online' && wakeWanted()) startWake(); else if (e.detail.status !== 'online' && chat.wake) stopVoice(); });
document.addEventListener('jarvis:prefs', e => { prefsVoice = !!e.detail.voice_commands;
  $('#recordButton').disabled = !prefsVoice; $('#voiceModeButton').disabled = !prefsVoice; $('#wakeButton').disabled = !prefsVoice;
  if (prefsVoice && wakeWanted()) startWake();
  $('#voiceStatus').textContent = prefsVoice ? 'Voz local (processada no seu PC)' : 'Ative "comandos de voz" em Configurações'; });
$('#recordButton').onclick = async () => {
  const b = $('#recordButton'), st = $('#voiceStatus');
  if (b.dataset.rec) { stopListening(); return; }
  b.dataset.rec = '1'; b.textContent = '■ Parar'; st.textContent = 'Ouvindo…';
  try { const t = await listenOnce(() => {}); if (t) { $('#message').value = t; st.textContent = 'Transcrição pronta; revise e envie.'; } else st.textContent = 'Não ouvi nada.'; }
  catch (e) { st.textContent = 'STT indisponível: ' + e.message; }
  finally { delete b.dataset.rec; b.textContent = '● Ditar'; }
};
$('#voiceModeButton').onclick = () => {
  const b = $('#voiceModeButton');
  if (chat.voiceMode && !chat.wake) { stopVoice(); return; }
  if (chat.wake) { setWakeWanted(false); stopVoice(); }
  voiceLoop((on, msg, level) => { b.setAttribute('aria-pressed', on); b.textContent = on ? 'Conversa por voz: ligada' : 'Conversa por voz: desligada'; if (msg) $('#voiceStatus').textContent = msg + (level > 0.02 ? ' ●' : ''); });
};
$('#stopSpeech2').onclick = () => { setWakeWanted(false); stopVoice(); };
$('#speakButton').onclick = () => chat.lastAssistant && speak(chat.lastAssistant);

// ------------------------------------------------------------ boot
let pendingCode = '';
async function start(gesture = false) {
  const perm = await loopbackPermission();
  if (!gesture && perm === 'prompt') return gatePermission('prompt');   // o prompt do navegador exige gesto do usuário
  if (perm === 'denied') return gatePermission('denied');
  core.connect();
}

(function parseHash() {
  const h = new URLSearchParams(location.hash.replace(/^#/, ''));
  const port = h.get('core'), code = h.get('pair');
  if (port && /^\d{2,5}$/.test(port)) core.setUrl(`http://127.0.0.1:${port}`);   // nunca aceita host vindo da URL
  if (code) pendingCode = code.slice(0, 12);
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);  // código não fica no histórico
})();
P.bindTools(); P.bindSettings(); P.bindMemory(); bindChatInput();
paintConn(); P.paintAccess();
(async () => {
  const code = pendingCode;   // o ouvinte principal zera pendingCode ao mostrar a tela de pareamento
  if (code) core.addEventListener('status', async function once(e) {
    if (e.detail.status !== 'unpaired') return;
    core.removeEventListener('status', once);
    try { await core.pair(code); } catch (err) { gatePair('', err.message); }
  });
  start(!!pendingCode);
})();
