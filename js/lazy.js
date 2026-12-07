/* Earth MIDI · the three biggest features load the first time they are opened, not on every visit:
     zeus     js/god.js       Zeus Mode
     record   js/record.js    video and audio capture
     console  js/console.js   the Console
   Each keeps a small "door" that is always on the page: its button, shortcut and #link, and whatever the rest of
   the page expects to find at load. The door sits exactly where the full file used to load, so styles, elements
   and listeners keep their order. Zeus Mode's door is at the bottom of this file; the others are
   js/record-door.js and js/console-door.js.
   The addresses come from the <link rel="lazy-script"> tags in index.html. They live there, not here, so the
   deploy stamps them with ?v=<hash> like every other script (scripts/stamp.mjs) and the offline worker saves
   them at install (sw.js). Nothing is joined: each file is still fetched and run on its own. */
"use strict";
const LAZY = (() => {
  const NAME = { zeus: "Zeus Mode", record: "Record", console: "the Console" };
  const jobs = {},
    ready = {};
  const src = (name) => {
    const l = document.querySelector(`link[rel="lazy-script"][data-lazy="${name}"]`);
    return l && l.getAttribute("href");
  };
  // my own status line only: never wipe a message something else put there in the meantime
  const unsay = (m) => {
    const e = $("xState");
    if (e && e.textContent === m) {
      e.textContent = "";
      e.classList.remove("on");
    }
  };
  /* load(name) fetches and runs the file once. It resolves true when the feature is ready and false when it
     could not be loaded (a message is already on screen by then), so callers only need .then(ok => …).
     A failed load is forgotten, so the next press tries again. */
  function load(name) {
    if (ready[name]) return Promise.resolve(true);
    if (jobs[name]) return jobs[name];
    const wait = `I'm loading ${NAME[name]}…`;
    // a saved or nearby copy arrives in a blink, so only say so when it is taking a while
    const slow = setTimeout(() => xs(wait), 700);
    const s = document.createElement("script");
    return (jobs[name] = new Promise((res) => {
      const end = (ok) => {
        clearTimeout(slow);
        unsay(wait);
        if (!ok) {
          delete jobs[name];
          s.remove();
          xs(
            navigator.onLine === false
              ? `I couldn't load ${NAME[name]}: you're offline and I have no saved copy. Try again when you're back online`
              : `I couldn't load ${NAME[name]}. Check your connection and try again`,
          );
        }
        res(ok);
      };
      // the file calls LAZY.done() on its last line, so a file that arrived but stopped part-way counts as failed
      s.onload = () => end(!!ready[name]);
      s.onerror = () => end(false);
      const u = src(name);
      if (!u) return end(false);
      s.src = u;
      document.head.appendChild(s);
    }));
  }
  return {
    load,
    done(name) {
      ready[name] = true;
    },
    has: (name) => !!ready[name],
  };
})();

/* ---------- Zeus Mode's door ----------
   The button in the globe HUD, z / h / Esc, #zeus (and the old #god), and the empty pieces god.js fills in when it
   arrives. js/zones.js and js/tidy.js look for #godBtn and #godPanel while the page is still loading. */
{
  const wrap = cv.closest(".mapwrap");
  // only what shows before Zeus Mode has ever been opened; god.js adds the rest to this same <style>
  const st = document.createElement("style");
  st.id = "godCss";
  st.textContent = `
.godbtn{position:relative;display:inline-flex;align-items:center;gap:6px;font:600 12px var(--body);padding:0 12px;height:32px;border-radius:8px;color:#ffd56a;background:rgba(26,18,2,.82);border:1px solid rgba(255,200,61,.55);box-shadow:0 0 14px rgba(255,190,40,.18);white-space:nowrap}
.godbtn .ic{width:14px;height:14px;fill:currentColor;stroke:none}.godbtn[aria-pressed="true"] .ic{fill:none;stroke:currentColor}
.godbtn::after{content:"";position:absolute;inset:-1px;border-radius:inherit;box-shadow:0 0 30px 4px rgba(255,200,60,.8);opacity:0;animation:gpulse 2.6s ease-in-out infinite;pointer-events:none}
.godbtn:hover{border-color:#ffd56a;background:rgba(40,28,4,.9)}
@keyframes gpulse{50%{opacity:.45}}
.hud2{transition:top .4s}
.grid,.row2,#trace,.zero{transition:opacity .6s}
@media (prefers-reduced-motion:reduce){.godbtn::after{animation:none}}`;
  document.head.appendChild(st);
  // placeholders, hidden until god.js gives them their content and styles
  const ticker = document.createElement("div");
  ticker.id = "godTicker";
  ticker.hidden = true;
  ticker.setAttribute("aria-hidden", "true");
  wrap.appendChild(ticker);
  const frameEl = document.createElement("div");
  frameEl.id = "godFrame";
  frameEl.hidden = true;
  frameEl.setAttribute("aria-hidden", "true");
  document.body.appendChild(frameEl);
  const btn = document.createElement("button");
  btn.className = "godbtn";
  btn.id = "godBtn";
  btn.setAttribute("aria-pressed", "false");
  btn.title = "Zeus Mode sandbox (z)";
  btn.innerHTML =
    '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3L5 13.5h6L10 21l8-10.5h-6z"/></svg>Zeus Mode';
  (wrap.querySelector(".hud2") || wrap).appendChild(btn);
  const panel = document.createElement("div");
  panel.id = "godPanel";
  panel.hidden = true;
  wrap.parentNode.insertBefore(panel, wrap.nextSibling);

  // what was last asked for while god.js is on its way: pressing z twice quickly ends up off, as it always did
  let want = false;
  const isOn = () => (LAZY.has("zeus") ? GOD.on : want);
  function set(on, tapped) {
    if (LAZY.has("zeus")) return GOD.set(on);
    if (on === want) return;
    want = on;
    if (!on) return;
    // start the sound inside the tap itself: browsers (Safari most of all) refuse audio that begins after a wait
    if (tapped)
      try {
        iosUnlock();
        if (!A) initAudio();
        A.ctx.resume();
      } catch (_) {}
    LAZY.load("zeus").then((ok) => {
      if (ok && want) GOD.set(true);
      want = false;
    });
  }
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    set(!isOn(), true);
  });
  addEventListener("keydown", (e) => {
    if (e.target.matches && e.target.matches("input,select,textarea")) return;
    if ((e.key === "z" || e.key === "h") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat) set(!isOn(), true);
    else if (e.key === "Escape" && isOn()) set(false);
  });
  if (location.hash === "#god")
    try {
      history.replaceState(null, "", "#zeus");
    } catch (_) {}
  if (location.hash === "#zeus" || location.hash === "#god") {
    // fetch now, open after the same short pause as before
    const first = LAZY.load("zeus");
    setTimeout(() => first.then((ok) => ok && GOD.set(true)), 300);
  }
}
