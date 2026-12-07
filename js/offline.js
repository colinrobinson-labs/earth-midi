/* Earth MIDI · registers the offline worker (sw.js) and tells it which files this visit loaded, and which it may load later.
   Not inside the Apple apps (they bundle their own copy), and only where service workers are allowed (https or localhost). */
"use strict";
(() => {
  if (window.EMNative || !("serviceWorker" in navigator) || !isSecureContext) return;
  addEventListener("load", () => {
    navigator.serviceWorker
      .register("sw.js")
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        const send = () => {
          const w = reg.active;
          if (!w) return;
          // plus the scripts this page only fetches on first use (js/lazy.js): after a deploy changes one of them, a visit
          // that never opened it still saves the new copy, so it opens offline later. First, as the worker takes 200 at most
          const lazy = [...document.querySelectorAll('link[rel="lazy-script"]')].map((l) => l.href);
          const list = lazy
            .concat(performance.getEntriesByType("resource").map((e) => e.name))
            .filter((u) => u.startsWith(location.origin + "/"));
          w.postMessage({ cache: [...new Set(list)] });
        };
        setTimeout(send, 4000);
      })
      .catch(() => {});
  });
})();
