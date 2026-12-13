// Painéis: histórico, memória, projetos, ferramentas/acesso e configurações/dispositivos.
import { core, normalizeCoreUrl } from './core-client.js';
import { PWA_VERSION } from './version.js';
import { $, download, el, fmtDate, fmtTime, toast } from './util.js';
import { chat, loadConversation, send } from './chat.js';

const CATEGORIES = ['Programação', 'Windows', 'Python', 'JavaScript', 'HTML e CSS', 'Desenvolvimento de jogos',
  'Inteligência artificial', 'Documentação', 'Projetos pessoais', 'Conhecimentos gerais'];
const fail = e => toast(e.message || String(e), 'bad');
export let goto = () => {};
export const setGoto = f => { goto = f; };

// ------------------------------------------------------------ histórico
export async function renderHistory() {
  const box = $('#historyList'); box.replaceChildren(el('p', { class: 'note', text: 'Carregando…' }));
  try {
    const list = await core.api('/api/conversations'); box.replaceChildren();
    list.forEach(c => box.append(el('div', { class: 'row' + (c.id === chat.cid ? ' current' : '') },
      el('div', { class: 'grow' }, el('b', { text: c.title }), el('small', { text: `${c.messages} mensagens · ${fmtDate(c.updated_at)}` })),
      el('button', { type: 'button', text: 'Abrir', onclick: async () => { await loadConversation(c.id); goto('chat'); } }),
      el('button', { type: 'button', class: 'secondary', text: 'Renomear', onclick: async () => {
        const t = prompt('Novo título', c.title); if (!t) return;
        try { await core.api(`/api/conversations/${c.id}`, { method: 'PUT', body: { title: t } }); renderHistory(); } catch (e) { fail(e); } } }),
      el('button', { type: 'button', class: 'secondary', text: 'Apagar', onclick: async () => {
        if (!confirm(`Apagar a conversa "${c.title}"?`)) return;
        try { await core.api(`/api/conversations/${c.id}`, { method: 'DELETE' });
          if (c.id === chat.cid) await loadConversation(null); renderHistory(); } catch (e) { fail(e); } } }))));
  } catch (e) { box.replaceChildren(el('p', { class: 'note', text: e.message })); }
}
export async function newConversation() {
  try { const d = await core.api('/api/conversations', { method: 'POST', body: {} }); await loadConversation(d.id); goto('chat'); } catch (e) { fail(e); }
}

// ------------------------------------------------------------ memória
let editingId = null;
const mf = id => $('#' + id);
export async function renderMemory(query = '') {
  const box = $('#memoryList'); box.replaceChildren();
  try {
    const items = query ? await core.api('/api/memory/search?q=' + encodeURIComponent(query)) : await core.api('/api/memory');
    if (!items.length) box.append(el('p', { class: 'note', text: query ? 'Nada encontrado.' : 'A memória ainda está vazia.' }));
    items.forEach(i => box.append(el('div', { class: 'row' + (i.stale ? ' stale' : '') },
      el('div', { class: 'grow' }, el('b', { text: i.title }),
        el('small', { text: `${i.category} · confiança ${Number(i.confidence).toFixed(2)}${i.stale ? ' · desatualizado' : ''} · ${fmtDate(i.updated_at)}` }),
        i.content ? el('p', { class: 'note', text: i.content.slice(0, 220) }) : null),
      el('button', { type: 'button', class: 'secondary', text: 'Editar', onclick: () => editMemory(i.id) }),
      el('button', { type: 'button', class: 'secondary', text: 'Desatualizado', onclick: async () => { await core.api(`/api/memory/${i.id}/stale`, { method: 'POST' }).catch(fail); renderMemory(query); } }),
      el('button', { type: 'button', class: 'secondary', text: 'Apagar', onclick: async () => { if (confirm('Apagar este conhecimento?')) { await core.api(`/api/memory/${i.id}`, { method: 'DELETE' }).catch(fail); renderMemory(query); } } }))));
  } catch (e) { box.append(el('p', { class: 'note', text: e.message })); }
}
async function editMemory(id) {
  try {
    const m = await core.api('/api/memory/' + id); editingId = id;
    mf('memTitle').value = m.title; mf('memContent').value = m.content; mf('memCategory').value = m.category;
    mf('memUrl').value = m.source_url || ''; mf('memConf').value = m.confidence; mf('memSave').textContent = 'Salvar alterações';
    mf('memTitle').scrollIntoView({ block: 'center' });
  } catch (e) { fail(e); }
}
function resetMemoryForm() { editingId = null; ['memTitle', 'memContent', 'memUrl'].forEach(i => (mf(i).value = '')); mf('memConf').value = '0.5'; mf('memSave').textContent = 'Salvar na memória'; }

// ------------------------------------------------------------ projetos
export async function renderProjects() {
  const box = $('#projectList'); box.replaceChildren(el('p', { class: 'note', text: 'Procurando projetos…' }));
  try {
    const d = await core.api('/api/projects'); box.replaceChildren();
    $('#rootsInfo').textContent = 'Pastas autorizadas: ' + (d.roots.join(' · ') || '—');
    if (!d.projects.length) box.append(el('p', { class: 'note', text: 'Nenhum projeto detectado nas pastas autorizadas.' }));
    d.projects.forEach(p => box.append(el('div', { class: 'row' },
      el('div', { class: 'grow' }, el('b', { text: p.name }), el('small', { text: p.kinds.join(' · ') }), el('small', { text: p.path })),
      el('button', { type: 'button', text: 'Analisar', onclick: () => { goto('chat'); send(`Analise o projeto em ${p.path}: veja a árvore, as tecnologias usadas e aponte melhorias.`); } }),
      el('button', { type: 'button', class: 'secondary', text: 'git status', onclick: () => { goto('chat'); send(`Rode "git status" em ${p.path} e resuma.`); } }))));
  } catch (e) { box.replaceChildren(el('p', { class: 'note', text: e.message })); }
}

// ------------------------------------------------------------ ferramentas / acesso
let access = { mode: 'projetos', remaining: 0 };
export function paintAccess() {
  const full = access.mode === 'total';
  $('#accessText').textContent = full ? `Acesso Total ativo: qualquer pasta e PowerShell liberados. Ações sensíveis pedem aprovação. Expira em ${fmtTime(access.remaining)}.`
    : 'Modo Projetos: só as pastas autorizadas. PowerShell desativado.';
  const b = $('#accessButton'); b.textContent = full ? 'Desativar Acesso Total' : 'Ativar Acesso Total'; b.classList.toggle('on', full);
  const chip = $('#modeChip'); chip.textContent = full ? `ACESSO TOTAL · ${fmtTime(access.remaining)}` : 'MODO PROJETOS'; chip.className = 'chip' + (full ? ' on' : '');
}
export const setAccess = a => { access = a; paintAccess(); };
setInterval(() => { if (access.mode === 'total' && access.remaining > 0) { access.remaining--; paintAccess(); } }, 1000);

export async function renderTools() {
  try {
    const d = await core.api('/api/tools');
    const box = $('#toolList'); box.replaceChildren();
    d.tools.forEach(t => box.append(el('div', { class: 'row' }, el('div', { class: 'grow' }, el('b', { text: t.name }), el('small', { text: t.description })))));
    $('#toolRoots').textContent = d.allowed_roots.join('\n');
    const rows = await core.api('/api/audit');
    $('#auditLog').textContent = rows.length ? rows.map(r => `${(r.created_at || '').slice(11, 19)} ${r.action} ${r.detail.slice(0, 110)}`).join('\n') : 'Nenhuma ação registrada.';
  } catch (e) { fail(e); }
}
export function bindTools() {
  $('#accessButton').onclick = async () => {
    const body = access.mode === 'total' ? { mode: 'projects' } : { mode: 'full', minutes: Number($('#accessMinutes').value) };
    if (body.mode === 'full' && !confirm('Ativar o Acesso Total libera qualquer pasta e o PowerShell (cada ação ainda pede sua aprovação). Continuar?')) return;
    try { setAccess(await core.api('/api/access', { method: 'POST', body })); } catch (e) { fail(e); }
  };
}

// ------------------------------------------------------------ configurações
const PREF_BOOLS = { prefStartup: 'startup', prefOpenPwa: 'open_pwa', prefGreeting: 'greeting', prefVoice: 'voice_commands',
  prefOllama: 'start_ollama', prefBackground: 'background', prefWeb: 'web_search', prefOffline: 'offline' };
export let prefs = {};
export async function loadPreferences() {
  try {
    prefs = await core.api('/api/settings');
    Object.entries(PREF_BOOLS).forEach(([id, k]) => { $('#' + id).checked = !!prefs[k]; });
    $('#prefMode').value = prefs.mode || 'inteligente'; $('#prefVolume').value = prefs.volume ?? 80; $('#prefRate').value = prefs.speech_rate ?? 175;
    $('#prefVoiceHint').value = prefs.voice_hint || '';
    try {
      const v = await core.api('/api/voices'), sel = $('#prefVoiceId'); sel.length = 1;
      v.voices.forEach(x => sel.append(el('option', { value: x.id, text: x.name + (x.pt_br ? ' (pt-BR)' : '') })));
      sel.value = prefs.voice_id || '';
    } catch { /* TTS não instalado */ }
    document.dispatchEvent(new CustomEvent('jarvis:prefs', { detail: prefs }));
  } catch (e) { fail(e); }
}
export async function renderConnection() {
  $('#connUrl').value = core.url; $('#connName').value = core.deviceName; $('#pwaVersion').textContent = PWA_VERSION;
  $('#coreVersion').textContent = core.info ? `${core.info.version} (API ${core.info.api_version})` : '—';
  const box = $('#deviceList'); box.replaceChildren();
  try {
    (await core.api('/api/devices')).filter(d => !d.revoked).forEach(d => box.append(el('div', { class: 'row' },
      el('div', { class: 'grow' }, el('b', { text: d.name + (d.current ? ' (este dispositivo)' : '') }), el('small', { text: `pareado ${fmtDate(d.created_at)} · visto ${fmtDate(d.last_seen)}` })),
      el('button', { type: 'button', class: 'secondary', text: 'Revogar', onclick: async () => {
        if (!confirm(`Revogar o acesso de "${d.name}"?`)) return;
        try { await core.api(`/api/devices/${d.id}`, { method: 'DELETE' }); renderConnection(); } catch (e) { fail(e); } } }))));
  } catch { /* sem sessão */ }
}
export function bindSettings() {
  $('#savePreferences').onclick = async () => {
    const values = { volume: Number($('#prefVolume').value), speech_rate: Number($('#prefRate').value), mode: $('#prefMode').value,
      voice_hint: $('#prefVoiceHint').value, voice_id: $('#prefVoiceId').value };
    Object.entries(PREF_BOOLS).forEach(([id, k]) => { values[k] = $('#' + id).checked; });
    try { prefs = await core.api('/api/settings', { method: 'POST', body: { values } }); $('#prefStartup').checked = !!prefs.startup; toast('Configurações salvas no CORE.'); document.dispatchEvent(new CustomEvent('jarvis:prefs', { detail: prefs })); }
    catch (e) { fail(e); }
  };
  $('#prefOffline').addEventListener('change', e => { if (e.target.checked) { $('#prefWeb').checked = false; $('#prefMode').value = 'offline'; } });
  $('#prefMode').addEventListener('change', e => { $('#prefOffline').checked = e.target.value === 'offline'; });
  $('#testVoice').onclick = async () => { await $('#savePreferences').onclick(); core.api('/api/voice/test', { method: 'POST', body: { text: 'Bom dia, senhor. Sistemas operacionais.' } }).catch(fail); };
  $('#stopSpeech').onclick = () => core.api('/api/voice/stop', { method: 'POST' }).catch(fail);
  $('#saveConn').onclick = () => {
    const u = normalizeCoreUrl($('#connUrl').value);
    if (!u) { toast('Endereço inválido: só 127.0.0.1 ou localhost (http).', 'bad'); return; }
    core.setUrl(u); core.setDeviceName($('#connName').value); toast('Salvo. Reconectando…'); core.connect();
  };
  $('#repair').onclick = () => { if (confirm('Esquecer o pareamento deste dispositivo? Será preciso gerar um novo código no PC.')) core.forgetToken(); };
  $('#exitCore').onclick = async () => {
    if (!confirm('Encerrar completamente o J.A.R.V.I.S. CORE? (o PWA ficará offline até o CORE ser iniciado de novo)')) return;
    try { await core.api('/api/shutdown', { method: 'POST' }); } catch { /* o CORE fecha a conexão */ }
  };
}

// ------------------------------------------------------------ memória: eventos
export function bindMemory() {
  mf('memCategory').replaceChildren(...CATEGORIES.map(c => el('option', { value: c, text: c })));
  mf('memSearch').addEventListener('input', e => { clearTimeout(bindMemory.t); bindMemory.t = setTimeout(() => renderMemory(e.target.value.trim()), 300); });
  mf('memSave').onclick = async () => {
    const body = { title: mf('memTitle').value, content: mf('memContent').value, category: mf('memCategory').value,
      source_url: mf('memUrl').value || null, confidence: Number(mf('memConf').value) };
    try {
      const r = editingId ? await core.api('/api/memory/' + editingId, { method: 'PUT', body }) : await core.api('/api/memory', { method: 'POST', body });
      if (r.ok === false) { toast(r.error || 'Não foi possível salvar.', 'bad'); return; }
      toast(r.duplicate ? 'Já existia um conhecimento igual.' : 'Memória atualizada.'); resetMemoryForm(); renderMemory();
    } catch (e) { fail(e); }
  };
  mf('memCancel').onclick = resetMemoryForm;
  mf('memExport').onclick = async () => { try { download('jarvis-memoria.json', JSON.stringify(await core.api('/api/memory/export'), null, 2)); } catch (e) { fail(e); } };
  mf('memImport').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const d = JSON.parse(await f.text()); const r = await core.api('/api/memory/import', { method: 'POST', body: { items: d.items || d } }); toast(`${r.imported} conhecimento(s) importado(s).`); renderMemory(); }
    catch (err) { fail(err); } finally { e.target.value = ''; }
  });
}
