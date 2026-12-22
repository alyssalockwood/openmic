import { $, api, confirmBox, connect, goneMessage, h, performerForm, roomCode, saved, toast } from './common.js';

const code = roomCode();
const app = $('#app');
const slot = `me:${code}`;
let me = saved.get(slot);
let room, entry, view;
let formOpen = false;

const back = () => h('a', { href: `/r/${code}` }, '← Full lineup');
const show = (...nodes) => app.replaceChildren(back(), ...nodes.filter(Boolean));
const url = () => `/rooms/${code}/performers/${me.id}`;

function forget() {
  saved.remove(slot);
  me = entry = null;
}

function signUpForm() {
  if (view === 'signup') return; // keep what they've typed when the lineup updates
  view = 'signup';
  formOpen = true;
  show(h('h1', {}, 'Sign up to perform'), performerForm({
    submitLabel: 'Get in the queue',
    note: 'Everything here is visible to anyone with the room code, until the lineup is deleted 24 hours after the show.',
    onSubmit: async (body) => {
      me = await api('POST', `/rooms/${code}/performers`, { body });
      saved.set(slot, me);
      formOpen = false;
      await refresh();
      scrollTo(0, 0);
    },
  }));
}

function editForm() {
  view = 'edit';
  formOpen = true;
  const close = () => { formOpen = false; view = null; return refresh(); };
  show(h('h1', {}, 'Edit my info'), performerForm({
    values: entry.pendingEdit ?? entry,
    submitLabel: 'Save changes',
    note: room.approval && entry.status !== 'pending' ? 'The host approves changes before they appear. You keep your spot.' : 'You keep your spot in the queue.',
    onSubmit: async (body) => {
      const updated = await api('PATCH', url(), { key: me.key, body });
      await close();
      toast(updated.pendingEdit ? 'Sent to the host for approval' : 'Changes saved');
    },
    onCancel: close,
  }));
  scrollTo(0, 0);
}

async function removeMe() {
  const waiting = ['pending', 'queued', 'skipped'].includes(entry.status);
  const ok = await confirmBox('Remove yourself?',
    waiting ? 'You’ll lose your spot. If you sign up again, you’ll go to the end of the queue.' : 'Your name and links will be deleted from tonight’s lineup.', 'Remove me');
  if (!ok) return;
  try {
    await api('DELETE', url(), { key: me.key });
    forget();
    location.href = `/r/${code}`;
  } catch (err) {
    toast(err.message);
  }
}

const again = () => { forget(); view = null; render(); };

function status() {
  view = 'status';
  const s = entry.status;
  const [title, text] = {
    pending: ['Waiting for the host', 'You’ll get a spot in the queue once the host approves your sign-up.'],
    queued: entry.position === 1 ? ['You’re up next', 'Get ready and stay close to the stage.']
      : [`You’re number ${entry.position}`, `${entry.position - 1} ${entry.position === 2 ? 'act' : 'acts'} ahead of you in the queue.`],
    on_stage: ['You’re on!', 'Have a great set.'],
    skipped: ['You were skipped', 'Talk to the host to get back in the queue.'],
    done: ['Thanks for playing', 'Your links stay on the lineup until it’s deleted.'],
    removed: ['You’re off the list', 'The host removed this sign-up. Talk to them if that’s a mistake.'],
  }[room.ended && ['pending', 'queued', 'skipped'].includes(s) ? 'done' : s];
  const ended = room.ended && s !== 'done' && s !== 'removed';
  const canRestart = !room.ended && room.signupsOpen && ['done', 'removed'].includes(s);
  show(
    h('section', { class: 'spotlight', 'aria-live': 'polite' },
      h('div', { class: 'label' }, entry.name), h('h1', {}, ended ? 'The show has ended' : title),
      h('p', {}, ended ? 'Sorry you didn’t get to play tonight.' : text)),
    entry.pendingEdit && h('p', {}, 'Your latest changes are waiting for the host’s approval.'),
    h('div', { class: 'stack' },
      !room.ended && s !== 'removed' && h('button', { class: 'btn wide', type: 'button', onclick: editForm }, 'Edit my info'),
      canRestart && h('button', { class: 'btn quiet wide', type: 'button', onclick: again }, 'Sign up again'),
      s !== 'on_stage' && s !== 'removed' && h('button', { class: 'btn quiet wide', type: 'button', onclick: removeMe }, 'Remove me')),
    h('p', { class: 'fine' }, 'Use this phone and browser to change your sign-up. If you switch, ask the host.'));
}

function render() {
  if (!room) return;
  if (me && entry) {
    if (!formOpen) status();
  } else if (room.ended || !room.signupsOpen) {
    if (view === 'signup') return; // submitting will explain why it was refused
    view = 'closed';
    show(h('h1', {}, room.ended ? 'This show has ended' : 'Sign-ups are paused'),
      h('p', {}, room.ended ? 'Thanks for coming.' : 'This page will open up when the host resumes sign-ups.'));
  } else signUpForm();
}

let request = 0;
async function refresh() {
  const mine = ++request;
  if (me) {
    try {
      const latest = await api('GET', url(), { key: me.key });
      if (mine !== request) return;
      entry = latest;
    } catch (err) {
      if (mine !== request) return;
      if (err.status !== 404 && err.status !== 403) return; // offline: the next update retries
      forget();
      formOpen = false;
      view = null;
    }
  }
  render();
}

connect(code, {
  onState: (s) => { room = s; refresh(); },
  onGone: () => app.replaceChildren(goneMessage()),
});
