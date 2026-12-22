import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createStore, IDLE_LIMIT, KEEP_AFTER_END, PAIRING_LIFETIME } from '../server/rooms.js';

let clock, store, gone;
beforeEach(() => {
  clock = 1_000_000_000_000;
  gone = [];
  store = createStore(':memory:', { now: () => clock++, onGone: (c) => gone.push(c) });
});
const names = (list) => list.map((p) => p.name);
const queue = (code) => names(store.hostState(code).queue);
const setup = (approval, ...acts) => {
  const { code, key } = store.createRoom({ name: 'Test', approval });
  return { code, key, acts: acts.map((name) => store.signUp(code, { name })) };
};

test('codes are 4 easy-to-read letters', () => {
  for (let i = 0; i < 200; i++) assert.match(store.createRoom().code, /^[BCDFGHJKMNPQRSTVWXZ]{4}$/);
});

test('next moves the show along, and a double tap does not skip anyone', () => {
  const { code, acts } = setup(false, 'A', 'B', 'C');
  store.next(code, null);
  assert.equal(store.publicState(code).onStage.name, 'A');
  store.next(code, acts[0].id);
  assert.throws(() => store.next(code, acts[0].id), { status: 409 });
  const s = store.publicState(code);
  assert.equal(s.onStage.name, 'B');
  assert.deepEqual(names(s.queue), ['C']);
  assert.deepEqual(names(s.done), ['A']);
});

test('next after the last act clears the stage; next on an empty room is refused', () => {
  const { code, acts } = setup(false, 'A');
  store.next(code, null);
  store.next(code, acts[0].id);
  assert.equal(store.publicState(code).onStage, null);
  assert.throws(() => store.next(code, null), { status: 409 });
});

test('move works in both directions and survives sign-ups and removals mid-drag', () => {
  const { code, acts: [a, b, c] } = setup(false, 'A', 'B', 'C');
  store.move(code, c.id, { beforeId: a.id });
  assert.deepEqual(queue(code), ['C', 'A', 'B']);
  store.signUp(code, { name: 'D' });
  store.move(code, c.id, { afterId: b.id });
  assert.deepEqual(queue(code), ['A', 'B', 'C', 'D']);
  store.removeSelf(code, b.id, b.key);
  store.move(code, c.id, { afterId: b.id, beforeId: a.id });
  assert.deepEqual(queue(code), ['C', 'A', 'D']);
  assert.throws(() => store.move(code, c.id, { afterId: b.id }), { status: 409 });
  assert.deepEqual(queue(code), ['C', 'A', 'D']);
});

test('approval rooms keep pending names and edits private until approved', () => {
  const { code, acts: [a] } = setup(true, 'Secret');
  assert.doesNotMatch(JSON.stringify(store.publicState(code)), /Secret/);
  store.act(code, a.id, 'approve');
  store.editSelf(code, a.id, a.key, { name: 'Rude' });
  assert.doesNotMatch(JSON.stringify(store.publicState(code)), /Rude|pendingEdit/);
  assert.equal(store.hostState(code).queue[0].pendingEdit.name, 'Rude');
  store.act(code, a.id, 'approve-edit');
  assert.deepEqual(names(store.publicState(code).queue), ['Rude']);
});

test('performers edit in place, and only their own entry', () => {
  const { code, acts: [a, b] } = setup(false, 'A', 'B');
  store.editSelf(code, a.id, a.key, { name: 'A2' });
  assert.deepEqual(queue(code), ['A2', 'B']);
  assert.throws(() => store.editSelf(code, a.id, b.key, { name: 'X' }), { status: 403 });
  assert.throws(() => store.removeSelf(code, a.id, b.key), { status: 403 });
  assert.throws(() => store.removeSelf(code, a.id), { status: 403 });
});

test('performers cannot remove themselves on stage, but can afterwards and after the show', () => {
  const { code, acts: [a] } = setup(false, 'A');
  store.next(code, null);
  assert.throws(() => store.removeSelf(code, a.id, a.key), { status: 409 });
  store.endShow(code);
  store.removeSelf(code, a.id, a.key);
  assert.deepEqual(store.publicState(code).done, []);
});

test('host remove can be undone in place, including from the stage', () => {
  const { code, acts: [a, b] } = setup(false, 'A', 'B', 'C');
  store.act(code, b.id, 'remove');
  assert.deepEqual(queue(code), ['A', 'C']);
  store.act(code, b.id, 'undo');
  assert.deepEqual(queue(code), ['A', 'B', 'C']);
  store.next(code, null);
  store.act(code, a.id, 'remove');
  store.next(code, null);
  store.act(code, a.id, 'undo');
  assert.equal(store.publicState(code).onStage.name, 'B');
  assert.deepEqual(queue(code), ['A', 'C']);
});

test('skip and requeue', () => {
  const { code, acts: [a] } = setup(false, 'A', 'B');
  store.act(code, a.id, 'skip');
  assert.deepEqual(names(store.hostState(code).skipped), ['A']);
  store.act(code, a.id, 'requeue');
  assert.deepEqual(queue(code), ['B', 'A']);
  store.next(code, null);
  store.act(code, store.publicState(code).onStage.id, 'requeue', { front: true });
  assert.deepEqual(queue(code), ['B', 'A']);
});

test('paused and ended rooms refuse sign-ups', () => {
  const { code } = setup(false);
  store.updateSettings(code, { signupsOpen: false });
  assert.throws(() => store.signUp(code, { name: 'A' }), { status: 409 });
  store.updateSettings(code, { signupsOpen: true });
  store.endShow(code);
  assert.throws(() => store.signUp(code, { name: 'A' }), { status: 409 });
});

test('host keys belong to one room', () => {
  const one = setup(false), two = setup(false);
  store.requireHost(one.code, one.key);
  assert.throws(() => store.requireHost(one.code, two.key), { status: 403 });
  assert.throws(() => store.requireHost(one.code, undefined), { status: 403 });
});

test('pairing works once and expires', () => {
  const { code } = setup(false);
  const token = store.createPairing(code);
  store.requireHost(code, store.claimPairing(code, token));
  assert.throws(() => store.claimPairing(code, token), { status: 410 });
  const late = store.createPairing(code);
  clock += PAIRING_LIFETIME;
  assert.throws(() => store.claimPairing(code, late), { status: 410 });
});

test('idle rooms end, and ended rooms are deleted a day later', () => {
  const { code } = setup(false, 'A');
  clock += IDLE_LIMIT;
  store.cleanUp();
  assert.equal(store.publicState(code).ended, true);
  clock += KEEP_AFTER_END - 1000;
  store.cleanUp();
  store.publicState(code);
  clock += 2000;
  assert.throws(() => store.publicState(code), { status: 404 });
  store.cleanUp();
  assert.deepEqual(gone, [code]);
});
