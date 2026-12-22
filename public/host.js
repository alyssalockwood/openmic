import Sortable from '/vendor/sortable.js';
import { $, api, confirmBox, connect, goneMessage, h, linkButtons, performerForm, roomCode, saved, toast } from './common.js';

const code = roomCode();
const app = $('#app');
const base = `/rooms/${code}/host`;
let key, state, dragging = false, busy = false, openId = null;

const offline = h('div', { class: 'offline', role: 'status', hidden: true }, 'Reconnecting…');
document.body.prepend(offline);

function apply(next) {
  if (state && next.version < state.version) return; // an older reply arrived late
  state = next;
  if (!dragging) render();
}

async function refresh() {
  try {
    apply(await api('GET', base, { key }));
  } catch (err) {
    if (err.status === 403) notHost(err.message);
    else if (err.status === 0) offline.hidden = false;
  }
}

async function run(method, path, body = {}) {
  if (busy) return false;
  busy = true;
  try {
    apply(await api(method, `${base}${path}`, { key, body }));
    return true;
  } catch (err) {
    toast(err.message);
    await refresh();
    return false;
  } finally {
    busy = false;
  }
}

const act = (p, action, body) => run('POST', `/performers/${p.id}/${action}`, body);

async function remove(p) {
  if (!await confirmBox(`Remove ${p.name}?`, 'They’ll disappear from the queue and the projector.', 'Remove')) return;
  if (await act(p, 'remove')) toast(`${p.name} removed`, { label: 'Undo', run: () => act(p, 'undo') });
}

// ---------- dialogs ----------
function dialog(title, ...content) {
  const box = h('dialog', { class: 'dialog', 'aria-label': title }, h('h2', {}, title), content);
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
  return box;
}

function personDialog(p) {
  const box = dialog(p ? `Edit ${p.name}` : 'Add a performer', performerForm({
    values: p,
    submitLabel: p ? 'Save changes' : 'Add to queue',
    onSubmit: async (body) => {
      apply(await api(p ? 'PATCH' : 'POST', `${base}/performers${p ? `/${p.id}` : ''}`, { key, body }));
      box.close();
    },
    onCancel: () => box.close(),
  }));
}

async function pairDialog() {
  if (!await confirmBox('Is the projector showing this screen?', 'Anyone who scans the next QR code can control the show. Unplug the projector or cover the screen first.', 'Show QR code')) return;
  try {
    const { svg } = await api('POST', `${base}/pair`, { key, body: {} });
    const box = dialog('Scan with your phone',
      h('img', { class: 'qr', src: `data:image/svg+xml,${encodeURIComponent(svg)}`, alt: 'Pairing QR code' }),
      h('p', {}, 'Works once, within 5 minutes. This device keeps control too.'),
      h('button', { class: 'btn', type: 'button', onclick: () => box.close() }, 'Done'));
    setTimeout(() => box.close(), 5 * 60_000);
  } catch (err) {
    toast(err.message);
  }
}

async function copyHostLink() {
  const link = `${location.origin}/host/${code}#key=${key}`;
  try {
    await navigator.clipboard.writeText(link);
    toast('Host link copied. Keep it private.');
  } catch {
    const box = dialog('Private host link', h('p', { class: 'linkbox' }, link),
      h('p', {}, 'Anyone with this link can control the show.'),
      h('button', { class: 'btn', type: 'button', onclick: () => box.close() }, 'Done'));
  }
}

// ---------- pieces ----------
const button = (label, onclick, kind = 'quiet small') => h('button', { type: 'button', class: `btn ${kind}`, onclick }, label);

const summary = (p) => [
  h('div', { class: 'who' }, p.name),
  p.act && h('div', { class: 'dimmed' }, p.act),
];

const editReview = (p) => p.pendingEdit && h('div', { class: 'notice' },
  h('b', {}, 'Wants to change their info to:'),
  h('div', { class: 'stack' }, summary(p.pendingEdit), p.pendingEdit.bio && h('p', {}, p.pendingEdit.bio), linkButtons(p.pendingEdit.links)),
  h('div', { class: 'row' }, button('Approve change', () => act(p, 'approve-edit'), 'small'), button('Keep old info', () => act(p, 'reject-edit'))));

function queueItem(p, i, list) {
  const open = openId === p.id;
  return h('li', { class: 'act', dataset: { id: p.id } },
    h('button', { class: 'grip', type: 'button', tabindex: '-1', 'aria-hidden': 'true' }),
    h('div', {}, h('div', { class: 'who' }, `${i + 1}. ${p.name}`), p.act && h('div', { class: 'dimmed' }, p.act)),
    h('button', { class: 'icon', type: 'button', 'aria-label': `Options for ${p.name}`, 'aria-expanded': String(open), onclick: () => { openId = open ? null : p.id; render(); } }, open ? '×' : '⋯'),
    open && h('div', { class: 'tools stack' },
      p.bio && h('p', {}, p.bio), linkButtons(p.links),
      h('div', { class: 'row' },
        i > 0 && button('Move up', () => act(p, 'move', { beforeId: list[i - 1].id })),
        i < list.length - 1 && button('Move down', () => act(p, 'move', { afterId: list[i + 1].id })),
        button('Skip', () => act(p, 'skip')), button('Edit', () => personDialog(p)), button('Remove', () => remove(p)))),
    p.pendingEdit && h('div', { class: 'tools' }, editReview(p)));
}

function enableDragging(ol) {
  Sortable.create(ol, {
    handle: '.grip',
    animation: 150,
    forceFallback: true, // same drag behaviour for mouse and touch
    onStart: () => { dragging = true; },
    onEnd: async (e) => {
      dragging = false;
      if (e.oldIndex === e.newIndex) return render();
      const id = e.item.dataset.id;
      const body = {
        afterId: e.item.previousElementSibling?.dataset.id ?? null,
        beforeId: e.item.nextElementSibling?.dataset.id ?? null,
      };
      if (!await run('POST', `/performers/${id}/move`, body)) render();
    },
  });
}

const section = (title, list, item) => list.length > 0 && h('section', { class: 'stack' }, h('h2', {}, title), h('ul', {}, list.map(item)));

function render() {
  const s = state;
  const detailsOpen = $('details')?.open;
  const onStageId = s.onStage?.id ?? null;
  const nextUp = s.queue[0];
  document.title = `Host: ${s.name}`;
  const ol = h('ol', { class: 'queue' }, s.queue.map(queueItem));

  const doneItem = (p) => h('li', { class: 'act' }, summary(p), editReview(p),
    h('div', { class: 'row' }, !s.ended && button('Back to queue', () => act(p, 'requeue')), button('Remove', () => remove(p))));

  const sections = s.ended ? [
    h('div', { class: 'notice' }, h('h2', {}, 'The show has ended'),
      h('p', {}, `The audience can see the lineup until ${new Date(s.deletesAt).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}. Then everything is deleted.`),
      h('a', { class: 'btn', href: `/r/${code}` }, 'View lineup')),
    section('Performed', s.done, doneItem),
  ] : [
    h('section', { class: 'spotlight' },
      h('div', { class: 'label' }, 'On stage now'),
      h('div', { class: 'who' }, s.onStage?.name ?? 'Nobody yet'),
      s.onStage?.act && h('div', {}, s.onStage.act),
      s.onStage && h('div', { class: 'row' },
        button('Finish set', () => run('POST', '/finish', { onStageId })),
        button('Back to queue', () => act(s.onStage, 'requeue', { front: true })),
        button('Skip', () => act(s.onStage, 'skip')),
        button('Edit', () => personDialog(s.onStage)),
        button('Remove', () => remove(s.onStage))),
      s.onStage && editReview(s.onStage)),
    nextUp
      ? button(`${s.onStage ? 'Next' : 'Start'}: ${nextUp.name}`, () => run('POST', '/next', { onStageId }), 'big wide')
      : h('p', { class: 'dimmed' }, 'The queue is empty. Sign-ups will appear here.'),
    section(`Waiting for approval (${s.pending.length})`, s.pending, (p) => h('li', { class: 'act' }, summary(p), p.bio && h('p', {}, p.bio), linkButtons(p.links),
      h('div', { class: 'row' }, button('Approve', () => act(p, 'approve'), 'small'), button('Decline', () => remove(p))))),
    h('section', { class: 'stack' },
      h('div', { class: 'row', style: 'justify-content:space-between' }, h('h2', {}, `Queue (${s.queue.length})`), button('Add performer', () => personDialog())),
      s.queue.length > 1 && h('p', { class: 'fine' }, 'Drag the lines on the left to reorder.'), ol),
    section('Skipped', s.skipped, (p) => h('li', { class: 'act' }, summary(p),
      h('div', { class: 'row' }, button('Put at front', () => act(p, 'requeue', { front: true })), button('Put at end', () => act(p, 'requeue')), button('Remove', () => remove(p))))),
    section('Performed', s.done, doneItem),
    h('details', { class: 'notice', open: !!detailsOpen, style: 'display:block' },
      h('summary', {}, 'Room settings'),
      h('div', { class: 'stack' },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.signupsOpen, onchange: (e) => run('PATCH', '/settings', { signupsOpen: e.target.checked }) }), 'Accept new sign-ups'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: s.approval, onchange: (e) => run('PATCH', '/settings', { approval: e.target.checked }) }), 'Approve each sign-up before it appears'),
        button('Move control to my phone', pairDialog, 'quiet wide'),
        button('Copy private host link', copyHostLink, 'quiet wide'),
        button('End the show', async () => {
          if (await confirmBox('End the show?', 'This can’t be undone. The lineup stays viewable for 24 hours, then everything is deleted.', 'End the show')) run('POST', '/end');
        }, 'quiet wide'))),
  ];

  const y = scrollY;
  app.replaceChildren(...[
    h('header', { class: 'stack' },
      h('div', { class: 'topline' }, h('span', {}, 'Host controls'), h('span', {}, 'Room ', h('b', {}, code))),
      h('h1', {}, s.name),
      !s.ended && h('p', { class: 'dimmed' }, `Projector: on the laptop, open ${location.host}, enter ${code} and choose “Show on projector”.`)),
    ...sections,
  ].filter(Boolean));
  scrollTo(0, y);
  if (!s.ended) enableDragging(ol);
}

function notHost(message) {
  app.replaceChildren(h('div', { class: 'notice' }, h('h2', {}, 'Host access needed'), h('p', {}, message),
    h('p', {}, 'Open the private host link, or use “Move control to my phone” on the device that created the room.'),
    h('a', { class: 'btn', href: `/r/${code}` }, 'View lineup')));
}

async function start() {
  const params = new URLSearchParams(location.hash.slice(1));
  key = saved.get(`host:${code}`);
  try {
    if (params.has('pair')) {
      const token = params.get('pair');
      history.replaceState(null, '', location.pathname);
      key = (await api('POST', `/rooms/${code}/pair`, { body: { token } })).key;
    } else if (params.has('key')) key = params.get('key');
    if (!key) return notHost('This device isn’t set up as the host for this room.');
    apply(await api('GET', base, { key }));
    // Take the key out of the address bar once it's safely stored.
    if (saved.set(`host:${code}`, key)) history.replaceState(null, '', location.pathname);
    else history.replaceState(null, '', `#key=${key}`);
  } catch (err) {
    if (err.status === 404) return app.replaceChildren(goneMessage());
    if (err.status === 0 || err.status >= 500) {
      return app.replaceChildren(h('div', { class: 'notice' }, h('p', {}, err.message), button('Try again', () => location.reload())));
    }
    return notHost(err.message);
  }
  connect(code, {
    onState: refresh,
    onGone: () => app.replaceChildren(goneMessage()),
    onStatus: (ok) => { offline.hidden = ok; },
  });
}
start();
