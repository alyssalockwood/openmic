import { $, connect, goneMessage, h, linkButtons, roomCode, saved } from './common.js';

const code = roomCode();
const app = $('#app');
const offline = h('div', { class: 'offline', role: 'status', hidden: true }, 'Reconnecting…');
document.body.prepend(offline);

const details = (p) => [
  h('div', { class: 'who' }, p.name),
  p.act && h('div', { class: 'dimmed' }, p.act),
  p.bio && h('p', {}, p.bio),
  linkButtons(p.links),
];

function render(s) {
  document.title = `${s.name} | Open Mic Night`;
  const mine = saved.get(`me:${code}`);
  app.replaceChildren(...[
    h('header', { class: 'stack' },
      h('div', { class: 'topline' }, h('span', {}, 'Open Mic Night'), h('span', {}, 'Room ', h('b', {}, code))),
      h('h1', {}, s.name)),
    s.ended
      ? h('div', { class: 'notice' }, h('h2', {}, 'That’s a wrap'),
          h('p', {}, `Follow your favorites now. This page is deleted ${new Date(s.deletesAt).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}.`))
      : h('section', { class: 'spotlight', 'aria-live': 'polite' },
          h('div', { class: 'label' }, 'On stage now'),
          s.onStage ? details(s.onStage) : h('div', { class: 'who' }, s.queue.length ? 'Starting soon' : 'The stage is open')),
    mine
      ? h('a', { class: 'btn wide', href: `/r/${code}/signup` }, 'My sign-up')
      : !s.ended && (s.signupsOpen
          ? h('a', { class: 'btn wide', href: `/r/${code}/signup` }, 'Sign up to perform')
          : h('p', { class: 'dimmed' }, 'Sign-ups are paused right now.')),
    s.queue.length > 0 && h('section', { class: 'stack' }, h('h2', {}, s.ended ? 'Also on the list' : 'Coming up'),
      h('ol', {}, s.queue.map((p, i) => h('li', { class: 'act numbered' }, h('span', { class: 'num' }, `${i + 1}`), h('div', { class: 'stack' }, details(p)))))),
    s.done.length > 0 && h('section', { class: 'stack' }, h('h2', {}, 'Already played'),
      h('ul', {}, s.done.map((p) => h('li', { class: 'act' }, details(p))))),
  ].filter(Boolean));
}

connect(code, {
  onState: render,
  onGone: () => app.replaceChildren(goneMessage()),
  onStatus: (ok) => { offline.hidden = ok; },
});
