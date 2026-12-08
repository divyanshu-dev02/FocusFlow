// Keep authenticated data and API traffic out of service-worker storage.
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.mode !== "navigate" || new URL(request.url).pathname !== "/") return;

  event.respondWith(fetch(request).catch(() => new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>FocusFlow is offline</title><main><h1>You’re offline</h1><p>Reconnect to open FocusFlow and access your workspace.</p><p><a href="/">Try again</a></p></main></html>',
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  )));
});
