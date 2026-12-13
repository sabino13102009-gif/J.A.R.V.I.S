// Utilidades. Regra de segurança: conteúdo vindo do CORE/IA/web SEMPRE entra via textContent, nunca innerHTML.
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, '');
    else if (v !== false && v != null) node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) node.append(c.nodeType ? c : document.createTextNode(String(c)));
  return node;
}

export function renderRich(target, text) {
  target.replaceChildren();
  text.split('```').forEach((part, i) => {
    if (i % 2 === 0) { if (part) target.append(document.createTextNode(part)); return; }
    const nl = part.indexOf('\n');
    const code = (nl >= 0 ? part.slice(nl + 1) : part).replace(/\n$/, '');
    const copy = el('button', { type: 'button', class: 'copy', text: 'Copiar' });
    copy.onclick = () => navigator.clipboard.writeText(code).then(() => {
      copy.textContent = 'Copiado'; setTimeout(() => (copy.textContent = 'Copiar'), 1200);
    });
    target.append(el('pre', { class: 'code' }, copy, el('code', { text: code })));
  });
}

export const fmtTime = sec => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
export const fmtDate = v => {
  if (!v) return '—';
  const d = typeof v === 'number' ? new Date(v * 1000) : new Date(String(v).replace(' ', 'T') + (String(v).includes('Z') || typeof v === 'number' ? '' : 'Z'));
  return isNaN(d) ? String(v) : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
};

let toastTimer;
export function toast(msg, kind = '') {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show ' + kind;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.className = 'toast'), 4200);
}

export function download(name, text, type = 'application/json') {
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
