// Service worker for the PC Files phone page: turns bytes arriving over WebRTC into a normal browser
// download that is written to storage as it arrives, so even huge files and folder zips never have to
// fit in the phone's memory.
//
// The page posts {t: "dl", id, name, size, port}, then opens .../dl/<id>/<name>. This worker answers that
// request with a stream fed by the page through `port`: ArrayBuffer chunks, then "end" (or "abort").
// The worker acks every chunk it hands to the browser, so the page can keep only a few MB in flight.

const pending = new Map();

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

self.addEventListener("message", e => {
  const d = e.data;
  if (d && d.t === "dl" && d.port) {
    pending.set(String(d.id), d);
    d.port.postMessage({ t: "ready" });
  }
});

self.addEventListener("fetch", e => {
  const m = new URL(e.request.url).pathname.match(/\/dl\/(\d+)\//);
  if (!m) return;                                   // everything else loads normally
  const d = pending.get(m[1]);
  if (!d) { e.respondWith(new Response("This download link has expired.", { status: 404 })); return; }
  pending.delete(m[1]);
  const port = d.port;
  const stream = new ReadableStream({
    start(c) {
      port.onmessage = ev => {
        const x = ev.data;
        if (x === "end") c.close();
        else if (x === "abort") c.error(new Error("download cancelled"));
        else { c.enqueue(new Uint8Array(x)); port.postMessage({ t: "ack", n: x.byteLength }); }
      };
      port.postMessage({ t: "started" });
    },
    cancel() { port.postMessage({ t: "cancel" }); },  // the user cancelled in the browser's downloads
  });
  const headers = {
    "Content-Type": "application/octet-stream",
    "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(d.name),
  };
  if (d.size) headers["Content-Length"] = String(d.size);
  e.respondWith(new Response(stream, { headers }));
});
