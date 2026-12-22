import os from 'node:os';
import express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import QRCode from 'qrcode';
import { RuleError } from './rooms.js';

// Render sits behind Cloudflare, which reports the visitor's address in this header.
const clientIp = (req) => {
  const forwarded = process.env.RENDER && req.get('cf-connecting-ip');
  return ipKeyGenerator(forwarded || req.ip || 'unknown');
};

const limiter = (minutes, limit, message) =>
  rateLimit({
    windowMs: minutes * 60_000,
    limit,
    keyGenerator: clientIp,
    standardHeaders: true,
    legacyHeaders: false,
    validate: false,
    handler: (req, res) => res.status(429).json({ error: message }),
  });

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  return null;
}

// Address to put in QR codes. When testing on this computer, "localhost" would
// not work on a phone, so use the Wi-Fi address instead.
function siteUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  let host = req.get('host');
  if (/^(localhost|127\.0\.0\.1)(:|$)/.test(host)) {
    host = host.replace(/^(localhost|127\.0\.0\.1)/, lanAddress() ?? 'localhost');
  }
  return `${req.protocol}://${host}`;
}

const bearer = (req) => /^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1];
const qr = (text) => QRCode.toString(text, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });

export function createRoutes(store, live) {
  const api = express.Router();
  api.use(express.json({ limit: '10kb' }));
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  // Limits are per internet address, and a whole bar can share one.
  const createLimit = limiter(60, 20, 'Too many rooms created from here. Try again in an hour.');
  const signupLimit = limiter(10, 150, 'Too many sign-ups at once. Try again in a few minutes.');

  // Slows down anyone guessing room codes.
  const misses = new Map();
  setInterval(() => misses.clear(), 10 * 60_000).unref();
  api.param('code', (req, res, next, code) => {
    const ip = clientIp(req);
    if ((misses.get(ip) ?? 0) >= 200) {
      throw new RuleError(429, 'Too many wrong codes. Try again in a few minutes.');
    }
    try {
      req.room = store.findRoom(code);
    } catch (err) {
      misses.set(ip, (misses.get(ip) ?? 0) + 1);
      throw err;
    }
    next();
  });

  // ---------- public ----------
  api.post('/rooms', createLimit, (req, res) => res.status(201).json(store.createRoom(req.body)));

  api.get('/rooms/:code', (req, res) => {
    const joinUrl = `${siteUrl(req)}/r/${req.room.code}`;
    res.json({ ...store.publicState(req.room.code), joinUrl });
  });

  api.get('/rooms/:code/events', (req, res) =>
    live.connect(req.room.code, req, res, store.publicState(req.room.code)));

  api.get('/rooms/:code/qr.svg', async (req, res) => {
    res.type('image/svg+xml').send(await qr(`${siteUrl(req)}/r/${req.room.code}`));
  });

  api.post('/rooms/:code/pair', (req, res) =>
    res.json({ key: store.claimPairing(req.room.code, req.body?.token ?? '') }));

  // ---------- performers ----------
  api.post('/rooms/:code/performers', signupLimit, (req, res) =>
    res.status(201).json(store.signUp(req.room.code, req.body)));

  api.route('/rooms/:code/performers/:id')
    .get((req, res) => res.json(store.myEntry(req.room.code, req.params.id, bearer(req))))
    .patch((req, res) => {
      store.editSelf(req.room.code, req.params.id, bearer(req), req.body);
      res.json(store.myEntry(req.room.code, req.params.id, bearer(req)));
    })
    .delete((req, res) => {
      store.removeSelf(req.room.code, req.params.id, bearer(req));
      res.json({ ok: true });
    });

  // ---------- host ----------
  const host = express.Router({ mergeParams: true });
  host.use((req, res, next) => {
    req.code = store.requireHost(req.params.code, bearer(req)).code;
    next();
  });
  const reply = (req, res) => res.json(store.hostState(req.code));

  host.get('/', reply);
  host.post('/pair', async (req, res) => {
    const url = `${siteUrl(req)}/host/${req.code}#pair=${store.createPairing(req.code)}`;
    res.json({ url, svg: await qr(url) });
  });
  host.patch('/settings', (req, res) => {
    store.updateSettings(req.code, req.body);
    reply(req, res);
  });
  host.post('/next', (req, res) => {
    store.next(req.code, req.body?.onStageId);
    reply(req, res);
  });
  host.post('/finish', (req, res) => {
    store.finish(req.code, req.body?.onStageId);
    reply(req, res);
  });
  host.post('/end', (req, res) => {
    store.endShow(req.code);
    reply(req, res);
  });
  host.post('/performers', (req, res) => {
    store.addWalkUp(req.code, req.body);
    reply(req, res);
  });
  host.patch('/performers/:id', (req, res) => {
    store.hostEdit(req.code, req.params.id, req.body);
    reply(req, res);
  });
  host.post('/performers/:id/move', (req, res) => {
    store.move(req.code, req.params.id, req.body);
    reply(req, res);
  });
  host.post('/performers/:id/:action', (req, res) => {
    store.act(req.code, req.params.id, req.params.action, req.body);
    reply(req, res);
  });
  api.use('/rooms/:code/host', host);

  api.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  api.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status ?? 500;
    if (status >= 500) console.error(err);
    const known = err instanceof RuleError || err.name === 'InputError' || err.field !== undefined || status === 400;
    res.status(status).json({
      error: known && err.type === undefined ? err.message : 'Something went wrong. Please try again.',
      field: err.field,
    });
  });
  return api;
}
