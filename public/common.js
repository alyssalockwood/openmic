// Shared helpers for every page. All text goes in through textContent, never as HTML.
export const $ = (selector, root = document) => root.querySelector(selector);

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export const roomCode = () => decodeURIComponent(location.pathname.split('/')[2] ?? '').toUpperCase();

// Some private-browsing modes block storage; the page should still load.
export const saved = {
  get(key) {
    try { return JSON.parse(localStorage.getItem(`openmic:${key}`)); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(`openmic:${key}`, JSON.stringify(value)); return true; } catch { return false; }
  },
  remove(key) {
    try { localStorage.removeItem(`openmic:${key}`); } catch { /* nothing to remove */ }
  },
};

export async function api(method, url, { body, key } = {}) {
  let res;
  try {
    res = await fetch(`/api${url}`, {
      method,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(key && { Authorization: `Bearer ${key}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error("Can't reach the server. Check your connection and try again."), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(data.error ?? 'Something went wrong. Please try again.'), { status: res.status, field: data.field });
  }
  return data;
}

// Live lineup. Reconnects by itself after dropped Wi-Fi, a sleeping phone or a server restart.
export function connect(code, { onState, onGone, onStatus = () => {} }) {
  let source, retry, lastHeard, finished = false;

  const gone = () => {
    finished = true;
    clearTimeout(retry);
    clearInterval(watchdog);
    source?.close();
    onGone();
  };
  const again = () => {
    source?.close();
    clearTimeout(retry);
    if (!finished) retry = setTimeout(open, 2000 + Math.random() * 1500);
  };
  async function open() {
    source?.close();
    lastHeard = Date.now();
    try {
      await api('GET', `/rooms/${code}`);
    } catch (err) {
      if (finished) return;
      if (err.status === 404) return gone();
      onStatus(false);
      return again();
    }
    if (finished) return;
    source?.close();
    const mine = new EventSource(`/api/rooms/${code}/events`);
    source = mine;
    mine.addEventListener('state', (e) => {
      lastHeard = Date.now();
      onStatus(true);
      onState(JSON.parse(e.data));
    });
    mine.addEventListener('ping', () => { lastHeard = Date.now(); });
    mine.addEventListener('gone', gone);
    mine.onerror = () => {
      if (source !== mine) return;
      onStatus(false);
      again();
    };
  }
  const watchdog = setInterval(() => {
    if (Date.now() - lastHeard > 50_000) { onStatus(false); open(); }
  }, 10_000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !finished) open();
  });
  open();
}

const LABELS = { instagram: 'Instagram', tiktok: 'TikTok', spotify: 'Spotify', youtube: 'YouTube', website: 'Website' };

export const linkButtons = (links = {}) => {
  const items = Object.keys(LABELS).filter((k) => /^https?:\/\//.test(links[k] ?? ''));
  return items.length
    ? h('div', { class: 'links' }, items.map((k) =>
        h('a', { class: 'link', href: links[k], target: '_blank', rel: 'noopener noreferrer nofollow' }, LABELS[k])))
    : null;
};

// "@handle" for the projector, where links can't be tapped.
export function handles(links = {}) {
  const out = [];
  for (const k of ['instagram', 'tiktok', 'youtube']) {
    if (!links[k]) continue;
    let first;
    try { first = decodeURIComponent(new URL(links[k]).pathname.split('/')[1] ?? ''); } catch { continue; }
    if (k === 'instagram' ? first && !['p', 'reel'].includes(first) : first.startsWith('@')) {
      out.push(`${LABELS[k]} @${first.replace(/^@/, '')}`);
    }
  }
  return out;
}

let toastTimer;
export function toast(message, action) {
  $('.toast')?.remove();
  const box = h('div', { class: 'toast', role: 'status' }, h('span', {}, message),
    action && h('button', { type: 'button', onclick: () => { box.remove(); action.run(); } }, action.label));
  document.body.append(box);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.remove(), action ? 8000 : 4500);
}

export function confirmBox(title, text, yes) {
  return new Promise((resolve) => {
    const box = h('dialog', { class: 'dialog' },
      h('h2', {}, title), h('p', {}, text),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn quiet', onclick: () => box.close() }, 'Cancel'),
        h('button', { type: 'button', class: 'btn', onclick: () => box.close('yes') }, yes)));
    box.addEventListener('close', () => { resolve(box.returnValue === 'yes'); box.remove(); });
    document.body.append(box);
    box.showModal();
  });
}

export const goneMessage = () =>
  h('div', { class: 'notice' }, h('h2', {}, 'Room not found'),
    h('p', {}, 'Check the code. If the show was yesterday, its lineup has been deleted.'),
    h('a', { class: 'btn', href: '/' }, 'Enter a code'));

// ---------- performer form, shared by sign-up and the host's add/edit ----------
const FIELDS = [
  { key: 'name', label: 'Stage name', max: 60, required: true },
  { key: 'act', label: 'What are you doing?', max: 40, hint: 'Singer-songwriter, comedy, poetry…' },
  { key: 'bio', label: 'Short bio', max: 200, area: true },
  { key: 'instagram', label: 'Instagram', max: 300, hint: '@handle or link', link: true },
  { key: 'tiktok', label: 'TikTok', max: 300, hint: '@handle or link', link: true },
  { key: 'spotify', label: 'Spotify', max: 300, hint: 'Paste your artist link', link: true },
  { key: 'youtube', label: 'YouTube', max: 300, hint: '@handle or link', link: true },
  { key: 'website', label: 'Website or other link', max: 300, hint: 'yoursite.com', link: true },
];

export function performerForm({ values, submitLabel, note, onSubmit, onCancel }) {
  const inputs = {}, errors = {};
  const problem = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { class: 'btn wide', type: 'submit' }, submitLabel);
  const form = h('form', { class: 'form', novalidate: true },
    FIELDS.map((f) => {
      const id = `f-${f.key}`;
      const el = inputs[f.key] = h(f.area ? 'textarea' : 'input', {
        id, name: f.key, maxlength: f.max, placeholder: f.hint, required: f.required, 'aria-describedby': `${id}-e`,
        ...(f.area ? { rows: 3 } : { type: 'text' }), autocomplete: 'off',
        ...(f.link && { autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', inputmode: f.key === 'spotify' || f.key === 'website' ? 'url' : null }),
      });
      el.value = (f.link ? values?.links?.[f.key] : values?.[f.key]) ?? '';
      errors[f.key] = h('p', { class: 'error', id: `${id}-e` });
      return h('div', { class: 'field' },
        h('label', { for: id }, f.label, f.required ? null : h('span', { class: 'optional' }, ' optional')), el, errors[f.key]);
    }),
    note && h('p', { class: 'fine' }, note), problem, submit,
    onCancel && h('button', { class: 'btn quiet wide', type: 'button', onclick: onCancel }, 'Cancel'));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    problem.textContent = '';
    for (const f of FIELDS) { errors[f.key].textContent = ''; inputs[f.key].removeAttribute('aria-invalid'); }
    const body = { links: {} };
    for (const f of FIELDS) (f.link ? body.links : body)[f.key] = inputs[f.key].value;
    submit.disabled = true;
    try {
      await onSubmit(body);
    } catch (err) {
      if (errors[err.field]) {
        errors[err.field].textContent = err.message;
        inputs[err.field].setAttribute('aria-invalid', 'true');
        inputs[err.field].focus();
      } else problem.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });
  return form;
}
