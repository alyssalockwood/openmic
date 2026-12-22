import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import { createLive } from './live.js';
import { createRoutes } from './routes.js';
import { createStore } from './rooms.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export function createServer({ dataDir, now } = {}) {
  const live = createLive();
  const store = createStore(dataDir, {
    now,
    onChange: (code) => live.broadcast(code, () => store.publicState(code)),
    onGone: (code) => live.gone(code),
  });
  store.cleanUp();
  const timer = setInterval(() => {
    try {
      store.cleanUp();
    } catch (err) {
      console.error('Cleanup failed', err);
    }
  }, 60_000);
  timer.unref();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });

  app.get('/healthz', (req, res) => res.send('ok'));
  app.use('/api', createRoutes(store, live));

  const page = (name) => (req, res) => res.sendFile(path.join(root, 'public', `${name}.html`));
  app.get('/screen/:code', page('screen'));
  app.get('/host/:code', page('host'));
  app.get('/r/:code', page('room'));
  app.get('/r/:code/signup', page('signup'));
  app.use('/vendor/fonts/anton', express.static(path.join(root, 'node_modules/@fontsource/anton/files'), { maxAge: '30d' }));
  app.use('/vendor/fonts/barlow', express.static(path.join(root, 'node_modules/@fontsource/barlow/files'), { maxAge: '30d' }));
  app.get('/vendor/sortable.js', (req, res) =>
    res.sendFile(path.join(root, 'node_modules/sortablejs/modular/sortable.esm.js')));
  app.use(express.static(path.join(root, 'public')));
  app.use((req, res) => res.redirect('/'));

  return {
    app,
    store,
    close() {
      clearInterval(timer);
      live.close();
      store.close();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createServer({ dataDir: process.env.DATA_DIR || path.join(root, 'data') });
  const port = Number(process.env.PORT) || 3000;
  const http = server.app.listen(port, '0.0.0.0', (err) => {
    if (err) throw err;
    console.log(`Open Mic Night is running at http://localhost:${port}`);
  });
  const stop = () => {
    http.close();
    server.close();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
