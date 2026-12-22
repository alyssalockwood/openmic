// Keeps one open connection per browser and pushes the public lineup on every
// change. Private data is never sent here: host and performer pages use each
// push as a cue to re-fetch their own view with their key.
const HEARTBEAT = 20_000;
const MAX_PER_ROOM = 1000;

export function createLive() {
  const rooms = new Map();

  const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  const timer = setInterval(() => {
    for (const set of rooms.values()) for (const res of set) send(res, 'ping', 0);
  }, HEARTBEAT);
  timer.unref();

  return {
    connect(code, req, res, state) {
      const set = rooms.get(code) ?? new Set();
      if (set.size >= MAX_PER_ROOM) {
        res.status(503).json({ error: 'This room is at capacity. Try again shortly.' });
        return;
      }
      rooms.set(code, set);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      });
      set.add(res);
      send(res, 'state', state);
      res.on('close', () => {
        set.delete(res);
        if (!set.size && rooms.get(code) === set) rooms.delete(code);
      });
    },
    broadcast(code, getState) {
      const set = rooms.get(code);
      if (!set?.size) return;
      const state = getState();
      for (const res of set) send(res, 'state', state);
    },
    gone(code) {
      for (const res of rooms.get(code) ?? []) {
        send(res, 'gone', 0);
        res.end();
      }
    },
    close() {
      clearInterval(timer);
      for (const set of rooms.values()) for (const res of set) res.end();
    },
  };
}
