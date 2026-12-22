// All room and queue rules live here. Nothing in this file knows about HTTP.
import crypto from 'node:crypto';
import { openDb } from './db.js';
import { cleanProfile, cleanRoomName } from './validate.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const PAIRING_LIFETIME = 5 * MINUTE;
export const IDLE_LIMIT = 12 * HOUR;
export const KEEP_AFTER_END = 24 * HOUR;
const UNDO_WINDOW = 10 * MINUTE;
const MAX_WAITING = 100;
const MAX_TOTAL = 400;

// No vowels, so codes can't spell most words, and no L (looks like 1 or I).
const CODE_LETTERS = 'BCDFGHJKMNPQRSTVWXZ';
const BLOCKED = /KKK|FCK|FKC|FKK|CNT|NGG|NGR|FGT|DCK|CCK|SHT|TWT|PRN|BTCH|SLT/;

export class RuleError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const hash = (secret) => crypto.createHash('sha256').update(String(secret)).digest('hex');
const newKey = () => crypto.randomBytes(24).toString('base64url');

function randomCode() {
  for (;;) {
    let code = '';
    for (let i = 0; i < 4; i++) code += CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)];
    if (!BLOCKED.test(code)) return code;
  }
}

export function createStore(dataDir, { now = Date.now, onChange = () => {}, onGone = () => {} } = {}) {
  const db = openDb(dataDir);
  const cache = new Map();
  const sql = (text) => {
    if (!cache.has(text)) cache.set(text, db.prepare(text));
    return cache.get(text);
  };

  // ---------- helpers ----------
  const findRoom = (code) => {
    const room = sql('SELECT * FROM rooms WHERE code = ?').get(String(code).toUpperCase());
    // Don't serve expired rooms in the gap before cleanup runs.
    if (!room || (room.ended_at && now() >= room.ended_at + KEEP_AFTER_END)) {
      throw new RuleError(404, "We can't find that room. Check the code, or the show may be over.");
    }
    return room;
  };

  const openRoom = (code) => {
    const room = findRoom(code);
    if (room.ended_at) throw new RuleError(409, 'This show has ended.');
    return room;
  };

  const byStatus = (code, status) =>
    sql('SELECT * FROM performers WHERE code = ? AND status = ? ORDER BY position, created_at').all(code, status);

  const findPerformer = (code, id) => {
    const p = sql('SELECT * FROM performers WHERE code = ? AND id = ?').get(code, String(id));
    if (!p) throw new RuleError(404, 'That performer is no longer on the list.');
    return p;
  };

  const endPosition = (code) =>
    sql('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM performers WHERE code = ?').get(code).n;
  const frontPosition = (code) =>
    sql('SELECT COALESCE(MIN(position), 0) - 1 AS n FROM performers WHERE code = ?').get(code).n;

  const setStatus = (id, status) =>
    sql('UPDATE performers SET status = ?, finished_at = ? WHERE id = ?')
      .run(status, status === 'done' ? now() : null, id);

  const setPosition = (id, position) =>
    sql('UPDATE performers SET position = ? WHERE id = ?').run(position, id);

  // Runs a change as one all-or-nothing step, then tells connected browsers.
  const change = (code, fn, { activity = true } = {}) => {
    const upper = String(code).toUpperCase();
    const result = db.transaction(() => {
      const value = fn(upper);
      sql('UPDATE rooms SET version = version + 1 WHERE code = ?').run(upper);
      if (activity) sql('UPDATE rooms SET active_at = ? WHERE code = ?').run(now(), upper);
      return value;
    }).immediate();
    onChange(upper);
    return result;
  };

  const insertPerformer = (code, profile, status, keyHash) => {
    const counts = sql(`SELECT COUNT(*) AS total,
      SUM(status IN ('pending', 'queued')) AS waiting FROM performers WHERE code = ?`).get(code);
    if (counts.waiting >= MAX_WAITING || counts.total >= MAX_TOTAL) {
      throw new RuleError(409, 'The list is full tonight. Talk to the host.');
    }
    const id = crypto.randomUUID();
    sql(`INSERT INTO performers (id, code, key_hash, status, position, profile, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, code, keyHash, status, endPosition(code), JSON.stringify(profile), now());
    return id;
  };

  const publicCard = (p) => ({ id: p.id, ...JSON.parse(p.profile) });
  const hostCard = (p) => ({
    ...publicCard(p),
    pendingEdit: p.pending_edit ? JSON.parse(p.pending_edit) : null,
  });

  const roomInfo = (room) => ({
    code: room.code,
    name: room.name,
    approval: !!room.approval,
    signupsOpen: !!room.signups_open,
    ended: !!room.ended_at,
    deletesAt: room.ended_at ? room.ended_at + KEEP_AFTER_END : null,
    version: room.version,
  });

  const lineup = (room, card) => ({
    ...roomInfo(room),
    onStage: byStatus(room.code, 'on_stage').map(card)[0] ?? null,
    queue: byStatus(room.code, 'queued').map(card),
    done: sql(`SELECT * FROM performers WHERE code = ? AND status = 'done'
               ORDER BY finished_at DESC`).all(room.code).map(card),
  });

  // ---------- rooms ----------
  function createRoom({ name, approval } = {}) {
    const cleanName = cleanRoomName(name);
    const key = newKey();
    const code = db.transaction(() => {
      let candidate;
      do candidate = randomCode();
      while (sql('SELECT 1 FROM rooms WHERE code = ?').get(candidate));
      sql('INSERT INTO rooms (code, name, approval, created_at, active_at) VALUES (?, ?, ?, ?, ?)')
        .run(candidate, cleanName, approval ? 1 : 0, now(), now());
      sql('INSERT INTO host_keys (hash, code) VALUES (?, ?)').run(hash(key), candidate);
      return candidate;
    })();
    return { code, key };
  }

  const publicState = (code) => lineup(findRoom(code), publicCard);

  function hostState(code) {
    const room = findRoom(code);
    return {
      ...lineup(room, hostCard),
      pending: byStatus(room.code, 'pending').map(hostCard),
      skipped: byStatus(room.code, 'skipped').map(hostCard),
    };
  }

  function requireHost(code, key) {
    const room = findRoom(code);
    const ok = key && sql('SELECT 1 FROM host_keys WHERE hash = ? AND code = ?').get(hash(key), room.code);
    if (!ok) throw new RuleError(403, "This device isn't set up as the host for this room.");
    return room;
  }

  function createPairing(code) {
    const room = openRoom(code);
    const token = newKey();
    db.transaction(() => {
      // Only the newest pairing code works.
      sql('DELETE FROM pairings WHERE code = ?').run(room.code);
      sql('INSERT INTO pairings (hash, code, expires_at) VALUES (?, ?, ?)')
        .run(hash(token), room.code, now() + PAIRING_LIFETIME);
    })();
    return token;
  }

  function claimPairing(code, token) {
    const room = findRoom(code);
    return db.transaction(() => {
      const used = sql('DELETE FROM pairings WHERE hash = ? AND code = ? AND expires_at > ?')
        .run(hash(token), room.code, now());
      if (!used.changes) {
        throw new RuleError(410, 'This pairing code has expired or was already used. Make a new one on the laptop.');
      }
      const key = newKey();
      sql('INSERT INTO host_keys (hash, code) VALUES (?, ?)').run(hash(key), room.code);
      return key;
    })();
  }

  const updateSettings = (code, { signupsOpen, approval } = {}) =>
    change(code, (c) => {
      openRoom(c);
      if (typeof signupsOpen === 'boolean') {
        sql('UPDATE rooms SET signups_open = ? WHERE code = ?').run(signupsOpen ? 1 : 0, c);
      }
      if (typeof approval === 'boolean') {
        sql('UPDATE rooms SET approval = ? WHERE code = ?').run(approval ? 1 : 0, c);
      }
    });

  const endShow = (code) =>
    change(code, (c) => {
      openRoom(c);
      const current = byStatus(c, 'on_stage')[0];
      if (current) setStatus(current.id, 'done');
      sql('UPDATE rooms SET ended_at = ? WHERE code = ?').run(now(), c);
    });

  // ---------- host: running the queue ----------

  // `expected` is who the host's screen showed on stage. If it no longer matches
  // (a double tap, or a second host device), nothing happens.
  const checkStage = (code, expected) => {
    const current = byStatus(code, 'on_stage')[0] ?? null;
    if ((current?.id ?? null) !== (expected ?? null)) {
      throw new RuleError(409, 'The stage just changed. Check the list and try again.');
    }
    return current;
  };

  const next = (code, expected) =>
    change(code, (c) => {
      openRoom(c);
      const current = checkStage(c, expected);
      const following = byStatus(c, 'queued')[0];
      if (!current && !following) throw new RuleError(409, 'Nobody is in the queue yet.');
      if (current) setStatus(current.id, 'done');
      if (following) setStatus(following.id, 'on_stage');
    });

  const finish = (code, expected) =>
    change(code, (c) => {
      openRoom(c);
      const current = checkStage(c, expected);
      if (!current) throw new RuleError(409, 'Nobody is on stage.');
      setStatus(current.id, 'done');
    });

  // Moves one act relative to its new neighbours, using the latest queue, so
  // sign-ups or removals that happen mid-drag are never lost.
  const move = (code, id, { beforeId = null, afterId = null } = {}) =>
    change(code, (c) => {
      openRoom(c);
      const queue = byStatus(c, 'queued').map((p) => p.id);
      const from = queue.indexOf(id);
      if (from === -1) throw new RuleError(409, 'That performer is no longer in the queue.');
      queue.splice(from, 1);
      let to = -1;
      if (afterId && queue.includes(afterId)) to = queue.indexOf(afterId) + 1;
      else if (beforeId && queue.includes(beforeId)) to = queue.indexOf(beforeId);
      if (to === -1) throw new RuleError(409, 'The queue just changed. Try that move again.');
      queue.splice(to, 0, id);
      queue.forEach((pid, i) => setPosition(pid, i + 1));
    });

  const actions = {
    approve(p, c) {
      if (p.status !== 'pending') throw new RuleError(409, 'That sign-up was already handled.');
      setPosition(p.id, endPosition(c));
      setStatus(p.id, 'queued');
    },
    skip(p) {
      if (!['queued', 'on_stage'].includes(p.status)) throw new RuleError(409, 'That performer is not in the queue.');
      setStatus(p.id, 'skipped');
    },
    requeue(p, c, { front } = {}) {
      if (!['skipped', 'done', 'on_stage'].includes(p.status)) throw new RuleError(409, 'That performer is already in the queue.');
      setPosition(p.id, front ? frontPosition(c) : endPosition(c));
      setStatus(p.id, 'queued');
    },
    remove(p) {
      if (p.status === 'removed') return;
      sql(`UPDATE performers SET prev_status = status, status = 'removed', removed_at = ? WHERE id = ?`).run(now(), p.id);
    },
    undo(p, c) {
      if (p.status !== 'removed') throw new RuleError(409, 'There is nothing to undo.');
      let status = p.prev_status;
      if (status === 'on_stage' && byStatus(c, 'on_stage').length) {
        status = 'queued';
        setPosition(p.id, frontPosition(c));
      }
      sql(`UPDATE performers SET status = ?, prev_status = NULL, removed_at = NULL WHERE id = ?`).run(status, p.id);
    },
    'approve-edit'(p) {
      if (!p.pending_edit) throw new RuleError(409, 'That edit was already handled.');
      sql('UPDATE performers SET profile = pending_edit, pending_edit = NULL WHERE id = ?').run(p.id);
    },
    'reject-edit'(p) {
      sql('UPDATE performers SET pending_edit = NULL WHERE id = ?').run(p.id);
    },
  };

  const act = (code, id, action, options) => {
    if (!Object.hasOwn(actions, action)) throw new RuleError(404, 'Unknown action.');
    return change(code, (c) => {
      // Details can still be taken down after the show.
      if (action === 'remove' || action === 'undo') findRoom(c);
      else openRoom(c);
      actions[action](findPerformer(c, id), c, options);
    });
  };

  const addWalkUp = (code, input) => {
    const profile = cleanProfile(input);
    return change(code, (c) => {
      openRoom(c);
      return insertPerformer(c, profile, 'queued', null);
    });
  };

  const hostEdit = (code, id, input) => {
    const profile = cleanProfile(input);
    return change(code, (c) => {
      openRoom(c);
      const p = findPerformer(c, id);
      if (p.status === 'removed') throw new RuleError(409, 'That performer was removed.');
      sql('UPDATE performers SET profile = ?, pending_edit = NULL WHERE id = ?').run(JSON.stringify(profile), p.id);
    });
  };

  // ---------- performers ----------
  const signUp = (code, input) => {
    const profile = cleanProfile(input);
    const key = newKey();
    const id = change(code, (c) => {
      const room = openRoom(c);
      if (!room.signups_open) throw new RuleError(409, 'Sign-ups are paused right now. Talk to the host.');
      return insertPerformer(c, profile, room.approval ? 'pending' : 'queued', hash(key));
    });
    return { id, key };
  };

  function requireSelf(code, id, key) {
    const room = findRoom(code);
    const p = findPerformer(room.code, id);
    if (!key || !p.key_hash || hash(key) !== p.key_hash) {
      throw new RuleError(403, "You can only change your own sign-up.");
    }
    return p;
  }

  function myEntry(code, id, key) {
    const p = requireSelf(code, id, key);
    const queue = byStatus(p.code, 'queued');
    const spot = queue.findIndex((q) => q.id === p.id);
    return { ...hostCard(p), status: p.status, position: spot === -1 ? null : spot + 1 };
  }

  const editSelf = (code, id, key, input) => {
    requireSelf(code, id, key);
    const profile = JSON.stringify(cleanProfile(input));
    return change(code, (c) => {
      const room = openRoom(c);
      const p = findPerformer(c, id);
      if (p.status === 'removed') throw new RuleError(409, 'The host removed this sign-up. Talk to them, or sign up again.');
      const needsApproval = room.approval && p.status !== 'pending' && profile !== p.profile;
      if (needsApproval) sql('UPDATE performers SET pending_edit = ? WHERE id = ?').run(profile, p.id);
      else sql('UPDATE performers SET profile = ?, pending_edit = NULL WHERE id = ?').run(profile, p.id);
    });
  };

  const removeSelf = (code, id, key) => {
    requireSelf(code, id, key);
    return change(code, (c) => {
      const p = findPerformer(c, id);
      if (p.status === 'on_stage') throw new RuleError(409, "You're on stage! You can remove yourself after your set.");
      sql('DELETE FROM performers WHERE id = ?').run(p.id);
    });
  };

  // ---------- housekeeping ----------
  function cleanUp() {
    const t = now();
    for (const { code } of sql('SELECT code FROM rooms WHERE ended_at <= ?').all(t - KEEP_AFTER_END)) {
      sql('DELETE FROM rooms WHERE code = ?').run(code);
      onGone(code);
    }
    for (const { code } of sql('SELECT code FROM rooms WHERE ended_at IS NULL AND active_at <= ?').all(t - IDLE_LIMIT)) {
      endShow(code);
    }
    sql(`DELETE FROM performers WHERE status = 'removed' AND removed_at <= ?`).run(t - UNDO_WINDOW);
    sql('DELETE FROM pairings WHERE expires_at <= ?').run(t);
  }

  return {
    findRoom, createRoom, publicState, hostState, requireHost, createPairing, claimPairing,
    updateSettings, endShow, next, finish, move, act, addWalkUp, hostEdit,
    signUp, myEntry, editSelf, removeSelf, cleanUp,
    close: () => db.close(),
  };
}
