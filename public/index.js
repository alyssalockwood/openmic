import { $, api, h, saved } from './common.js';

const codeInput = h('input', { type: 'text', id: 'code', class: 'code-input', maxlength: 4, autocomplete: 'off', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', 'aria-describedby': 'code-error' });
const codeError = h('p', { class: 'error', id: 'code-error', role: 'alert' });

async function go(prefix) {
  codeError.textContent = '';
  const code = codeInput.value.trim().toUpperCase();
  try {
    if (!/^[A-Z]{4}$/.test(code)) throw new Error('Enter the 4-letter room code.');
    await api('GET', `/rooms/${code}`);
    location.href = `/${prefix}/${code}`;
  } catch (err) {
    codeError.textContent = err.message;
    codeInput.focus();
  }
}

const nameInput = h('input', { type: 'text', id: 'night', maxlength: 60, placeholder: 'Tuesday Open Mic', autocomplete: 'off' });
const approval = h('input', { type: 'checkbox' });
const createError = h('p', { class: 'error', role: 'alert' });
const createButton = h('button', { class: 'btn wide', type: 'submit' }, 'Create room');

$('#app').append(
  h('header', { class: 'stack' }, h('h1', {}, 'Open Mic Night'), h('p', { class: 'dimmed' }, 'See who’s on stage, who’s next, and where to find them after the show.')),
  h('form', { class: 'form', onsubmit: (e) => { e.preventDefault(); go('r'); } },
    h('div', { class: 'field' }, h('label', { for: 'code' }, 'Room code'), codeInput, codeError),
    h('button', { class: 'btn wide', type: 'submit' }, 'Join room'),
    h('button', { class: 'btn quiet wide', type: 'button', onclick: () => go('screen') }, 'Show on projector')),
  h('form', {
    class: 'form notice',
    onsubmit: async (e) => {
      e.preventDefault();
      createError.textContent = '';
      createButton.disabled = true;
      try {
        const { code, key } = await api('POST', '/rooms', { body: { name: nameInput.value, approval: approval.checked } });
        // Without storage, carry the key in the link so the host isn't locked out.
        location.href = saved.set(`host:${code}`, key) ? `/host/${code}` : `/host/${code}#key=${key}`;
      } catch (err) {
        createError.textContent = err.message;
        createButton.disabled = false;
      }
    },
  },
    h('h2', {}, 'Hosting tonight?'),
    h('p', { class: 'dimmed' }, 'Create the room on your phone. It becomes your remote, and the laptop only shows the projector view.'),
    h('div', { class: 'field wide', style: 'width:100%' }, h('label', { for: 'night' }, 'Name of the night'), nameInput),
    h('label', { class: 'check' }, approval, 'Approve each sign-up before it appears on screen'),
    createError, createButton),
);
