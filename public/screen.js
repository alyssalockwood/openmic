import { $, api, connect, h, handles, roomCode } from './common.js';

const code = roomCode();
const app = $('#app');
let state, shownId;

const main = h('section', { class: 'main' });
const site = h('p');
const sideTitle = h('h2');
app.append(main, h('aside', { class: 'side' }, sideTitle,
  h('img', { src: `/api/rooms/${code}/qr.svg`, alt: 'QR code to open the lineup and sign up' }),
  site, h('div', { class: 'code' }, code)));

const offline = h('div', { class: 'screen-offline', hidden: true }, 'Reconnecting…');
document.body.append(offline);

// Shows the name as large as possible: at most two lines, without splitting words.
function fit(el) {
  let size = 20;
  const tooBig = () => el.scrollWidth > el.clientWidth || el.offsetHeight > size * 0.01 * innerHeight * 1.2 * 2.1
    || el.offsetHeight > innerHeight * 0.36;
  el.style.overflowWrap = 'normal';
  el.style.fontSize = `${size}vh`;
  while (size > 7 && tooBig()) {
    size -= 0.5;
    el.style.fontSize = `${size}vh`;
  }
  el.style.overflowWrap = '';
}

function render() {
  if (!state) return;
  const s = state;
  document.title = s.name;
  sideTitle.textContent = s.ended ? 'Find tonight’s artists' : s.signupsOpen ? 'Scan to sign up or see the lineup' : 'Scan to see the lineup';

  const p = s.ended ? null : s.onStage;
  const headline = s.ended ? 'That’s a wrap!' : p ? p.name : s.queue.length ? 'Starting soon' : 'The stage is open';
  const name = h('h1', { class: 'now-name' }, headline);
  const extra = p ? [p.act, ...handles(p.links)].filter(Boolean).join('  ·  ') : s.ended ? 'Thanks for coming. Scan the code to follow the artists.' : '';
  const now = h('div', {}, h('div', { class: 'label' }, p ? 'On stage now' : ' '), name, h('div', { class: 'now-extra' }, extra));
  if (shownId !== (p?.id ?? headline)) name.classList.add('arrive');
  shownId = p?.id ?? headline;

  const [next, ...later] = s.ended ? [] : s.queue;
  const list = h('ol', { class: 'later' });
  const coming = h('div', { class: 'coming' }, next
    ? [h('div', { class: 'label' }, 'Up next'), h('div', { class: 'up-name' }, next.name), list]
    : !s.ended && s.signupsOpen ? h('div', { class: 'label' }, p ? 'Want to go next? Scan to sign up.' : 'Scan to sign up and go first.') : []);

  main.replaceChildren(h('div', { class: 'night' }, s.name), now, coming);
  fit(name);

  // Add names until the space runs out, then say how many are left.
  for (let i = 0; i < later.length; i++) {
    const row = h('li', {}, h('b', {}, `${i + 2}`), later[i].name);
    list.append(row);
    const more = i < later.length - 1 ? h('li', {}, `+${later.length - i - 1} more`) : null;
    if (more) list.append(more);
    const overflow = coming.scrollHeight > coming.clientHeight + 1;
    if (overflow) {
      more?.remove();
      row.remove();
      const left = later.length - i;
      list.append(h('li', {}, `+${left} more`));
      break;
    }
    more?.remove();
  }
}

connect(code, {
  onState: (s) => { state = s; render(); },
  onGone: () => {
    state = null;
    app.replaceChildren(h('section', { class: 'main' }, h('div'), h('h1', { class: 'now-name', style: 'font-size:12vh' }, 'This room is closed'),
      h('p', { class: 'now-extra' }, 'Check the code, or start a new room from your phone.')));
    offline.hidden = true;
  },
  onStatus: (ok) => { offline.hidden = ok; },
});
api('GET', `/rooms/${code}`).then((r) => { site.textContent = `or go to ${new URL(r.joinUrl).host} and enter`; }).catch(() => {});
addEventListener('resize', render);
document.fonts?.ready.then(render);

// Keep the laptop awake while the lineup is up.
const stayAwake = () => { if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {}); };
stayAwake();
document.addEventListener('visibilitychange', stayAwake);

// The full-screen button and the cursor hide when the mouse is still.
const full = h('button', { class: 'btn small full', type: 'button', onclick: () => document.documentElement.requestFullscreen?.() }, 'Full screen');
document.body.append(full);
let idle;
function wake() {
  full.hidden = !!document.fullscreenElement;
  document.body.style.cursor = '';
  clearTimeout(idle);
  idle = setTimeout(() => { full.hidden = true; document.body.style.cursor = 'none'; }, 4000);
}
addEventListener('mousemove', wake);
addEventListener('touchstart', wake);
addEventListener('keydown', wake);
document.addEventListener('fullscreenchange', wake);
wake();
