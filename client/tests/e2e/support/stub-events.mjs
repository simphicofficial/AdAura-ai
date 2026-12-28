// The stub's GET /v1/events, as api/adaura/api/routes/events.py: per-business numbered progress events,
// replayed after Last-Event-ID. POST /__stub/events {off, drop, repeat} makes it go wrong, and
// GET /__stub/events tells how many streams are open and how each one connected.
export function createEvents() {
  const open = new Set();
  let log = [];
  let connects = [];
  let off = false;

  const frame = (event) => `id: ${event.id}\nevent: progress\ndata: ${JSON.stringify(event)}\n\n`;
  const broadcast = (event) => open.forEach((stream) => stream.write(frame(event)));

  return {
    reset() {
      open.forEach((stream) => stream.destroy());
      log = [];
      connects = [];
      off = false;
    },
    emit(type, job, outcome = null) {
      const event = { id: log.length + 1, type, job_id: job.id, step: null, outcome, message: null, data: null, created_at: new Date().toISOString() };
      log.push(event);
      broadcast(event);
    },
    connect(request, response) {
      if (off) return false;
      const cursor = request.headers["last-event-id"] ?? null;
      connects.push(cursor);
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      response.write("retry: 300\n\n");
      log.slice(cursor === null ? log.length : Number(cursor)).forEach((event) => response.write(frame(event)));
      open.add(response);
      response.on("close", () => open.delete(response));
      return true;
    },
    control({ off: turnOff, drop, repeat }) {
      if (turnOff !== undefined) off = turnOff;
      if (drop) open.forEach((stream) => stream.destroy());
      for (let n = 0; n < (repeat ?? 0); n += 1) broadcast(log.at(-1));
    },
    view: () => ({ open: open.size, connects }),
  };
}
