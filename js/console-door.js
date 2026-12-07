/* Earth MIDI · the Console's door. js/console.js (the desk itself) loads the first time the Console is opened;
   see js/lazy.js. This file owns the name CONSOLE, which the rest of the page already calls (the C key in keys.js,
   MIDI learn in audio.js, undo in history.js, simple.js, fold.js), and everything that has to be there from the
   start: the ways in (Globe | Console switch, the Console button in the Producer header, #console, "Start in:
   Console"), the one-time suggestion on tablets, and the few styles the page uses before the desk exists. */
"use strict";
const CONSOLE = (() => {
  const SEEN = "em5.console.seen",
    START = "em5.view";
  let real = null, // what console.js hands over once it has loaded
    want = false; // asked to open while console.js is still on its way

  /* Three pieces of the Console's style sheet that the page needs before the Console has ever been opened.
     console.js sets them back into the full sheet at their own places (the order of the rules decides which one
     wins), and replaces this <style> with that full sheet, so nothing is here twice. */
  const css = {
    // the page's own chip rows (Export) have always picked these up too
    chips: `.chips{display:flex;flex-wrap:wrap;gap:5px}
.chips.scroll{flex-wrap:nowrap;overflow-x:auto;padding-bottom:3px;-webkit-overflow-scrolling:touch}
.chips button{min-height:38px;padding:0 11px;border-radius:8px;background:var(--sf2);color:var(--mute);border:1px solid var(--line2);font:500 12px var(--body);white-space:nowrap;flex:none}
.chips button[aria-pressed="true"]{color:var(--bg);background:var(--fc,var(--ac));border-color:var(--fc,var(--ac));box-shadow:0 0 14px color-mix(in srgb,var(--fc,var(--ac)) 40%,transparent)}`,
    // view switch, the tablet suggestion, the Console button in the Producer header
    entry: `/* entry points */
/* view switch: Globe | Console, in the bar and in the console's own top bar */
.vsw{display:inline-flex;border:1px solid var(--line2);border-radius:8px;overflow:hidden;flex:none;background:var(--sf2)}
.vsw button{height:44px;display:inline-flex;align-items:center;gap:6px;padding:0 10px;border:0;border-radius:0;background:transparent;color:var(--mute);font:500 12px var(--body);position:relative;touch-action:manipulation}
.vsw button+button{border-left:1px solid var(--line2)}
.vsw button:hover{color:var(--fg)}
.vsw button[aria-pressed="true"]{background:var(--fg);color:var(--bg)}
.vsw button[aria-pressed="true"] .ic circle{fill:var(--fg)}
.vsw .ic,.vsw .sic{width:17px;height:17px}
.vsw.nudge button[data-vw="console"]::after{content:"";position:absolute;top:6px;right:6px;width:8px;height:8px;border-radius:50%;background:var(--k);box-shadow:0 0 10px var(--k);animation:bl 1.2s infinite}
.cns-top .vsw button{height:42px}
/* one-time tablet suggestion */
.vtip{position:fixed;left:50%;bottom:calc(18px + var(--dock,0px) + env(safe-area-inset-bottom,0px));z-index:77;width:min(560px,calc(100vw - 24px));transform:translateX(-50%);display:grid;grid-template-columns:44px 1fr;gap:4px 14px;align-items:center;padding:14px 14px 14px 16px;border-radius:var(--r3);
 background:linear-gradient(160deg,color-mix(in srgb,var(--k) 12%,var(--sf2)),var(--sf1) 70%);border:1px solid color-mix(in srgb,var(--k) 40%,var(--line2));box-shadow:0 20px 60px rgba(0,0,0,.6),0 0 30px color-mix(in srgb,var(--k) 15%,transparent);animation:vtIn .45s cubic-bezier(.2,.8,.2,1)}
@keyframes vtIn{from{opacity:0;transform:translate(-50%,16px)}}
.vtip .gi{--ac:var(--k);width:44px;height:44px;border-radius:8px;grid-row:1/3}.vtip .gi .sic{width:24px;height:24px}
.vtip b{font:700 15px var(--disp);color:var(--fg)}
.vtip p{margin:0;font:12.5px/1.45 var(--body);color:var(--mute)}
.vtip .va{grid-column:1/-1;display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.vtip .va button{height:42px;padding:0 14px;border-radius:8px;font:500 12px var(--body);background:var(--sf2);color:var(--fg);border:1px solid var(--line2);touch-action:manipulation}
.vtip .va .pri{background:var(--k);color:var(--bg);border-color:var(--k)}
.vtip .va .nn{margin-left:auto;color:var(--mute)}
.pro h2 .cns-go{display:inline-flex;align-items:center;gap:7px;height:34px;padding:0 12px;border-radius:8px;font:600 12px var(--mono);letter-spacing:0;text-transform:none;background:var(--sf1);border:1px solid color-mix(in srgb,var(--k) 45%,var(--line2));color:var(--fg)}
.pro h2 .cns-go:hover{border-color:var(--k)}
.pro h2 .cns-go .sic{width:16px;height:16px;color:var(--k)}`,
    calm: `@media (prefers-reduced-motion:reduce){.cns,.vsw.nudge button::after,.vtip{animation:none}}`,
  };
  const st = document.createElement("style");
  st.textContent = `\n${css.chips}\n${css.entry}\n${css.calm}\n`;
  document.head.appendChild(st);

  function open() {
    if (real) return real.open();
    if (want) return;
    want = true;
    LAZY.load("console").then((ok) => {
      if (ok && want) real.open();
      want = false;
    });
  }
  function close() {
    want = false;
    if (real) real.close();
  }
  const isOpen = () => (real ? real.isOpen : want);
  function startIn() {
    try {
      return localStorage.getItem(START) === "console" ? "console" : "globe";
    } catch (_) {
      return "globe";
    }
  }
  function setStart(v) {
    try {
      localStorage.setItem(START, v);
    } catch (_) {}
  }
  addEventListener("keydown", (e) => {
    if (real) real.key(e);
  });
  addEventListener("resize", () => {
    if (real) real.resize();
  });
  addEventListener("hashchange", () => {
    if (location.hash === "#console") open();
  });

  /* entry points: the Globe | Console switch in the bar, a Console button in the Producer header, #console,
   "Start in: Console" (saved per browser), and a one-time suggestion on tablet-size touch screens. Never switches on its own. */
  document.querySelectorAll("#viewSw button").forEach(
    (b) =>
      (b.onclick = () => {
        if (b.dataset.vw === "console") return open();
        close();
        if (window.SIMPLE) SIMPLE.set(b.dataset.vw === "simple");
      }),
  );
  const ph = document.querySelector("#pro h2");
  if (ph) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cns-go";
    b.innerHTML = `${STUDIO.ic("mixer")}Console`;
    b.title = "Open the full-screen mixing console";
    b.onclick = open;
    ph.insertBefore(b, $("pstat"));
  }
  const ipadOS = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
  const tablet =
    (matchMedia("(pointer:coarse)").matches || ipadOS) &&
    Math.max(innerWidth, innerHeight) >= 900 &&
    Math.min(innerWidth, innerHeight) >= 600;
  let seen = false;
  try {
    seen = !!localStorage.getItem(SEEN);
  } catch (_) {}
  let tip = null;
  function tipHide() {
    if (tip) {
      tip.remove();
      tip = null;
    }
    try {
      localStorage.setItem(SEEN, "1");
    } catch (_) {}
  }
  function tipShow() {
    if (tip || isOpen() || seen) return;
    tip = document.createElement("div");
    tip.className = "vtip";
    tip.setAttribute("role", "dialog");
    tip.setAttribute("aria-label", "Try the Console");
    tip.innerHTML = `<span class="gi">${STUDIO.ic("mixer")}</span><b>Tablet screen detected</b><p>Console puts all 13 layer faders, Sound, Pulse and Master on one screen, built for fingers. Switch back with <b style="font:inherit;color:var(--fg)">Globe</b>.</p>
   <div class="va"><button type="button" class="pri" data-t="try">Try Console</button><button type="button" data-t="always">Always start in Console</button><button type="button" class="nn" data-t="no">Not now</button></div>`;
    tip.onclick = (e) => {
      const b = e.target.closest("[data-t]");
      if (!b) return;
      const t = b.dataset.t;
      tipHide();
      if (t === "always") setStart("console");
      if (t !== "no") open();
      else xs("Console is always one tap away: Globe | Console, top right");
    };
    document.body.appendChild(tip);
  }
  const vs = $("viewSw");
  if (vs && tablet && !seen) vs.classList.add("nudge");
  if (tablet && !seen && !location.hash) {
    const wait = () => {
      if (isOpen() || seen) return;
      if (document.querySelector("dialog[open]")) {
        setTimeout(wait, 800);
        return;
      }
      setTimeout(() => {
        if (!document.querySelector("dialog[open]")) tipShow();
        else wait();
      }, 1600);
    };
    setTimeout(wait, 1200);
  }
  if (location.hash === "#console" || (!location.hash && startIn() === "console")) {
    // fetch now, open after the same short pause as before
    const first = LAZY.load("console");
    setTimeout(() => first.then((ok) => ok && open()), 350);
  }

  return {
    open,
    close,
    // MIDI learn: a mapped knob moves a console fader when the Producer panel isn't showing that control
    cc: (k, f) => !!real && real.cc(k, f),
    // after an undo or redo: redraw the faders from the settings as they are now
    refresh() {
      if (real) real.refresh();
    },
    get isOpen() {
      return !!real && real.isOpen;
    },
    // for console.js only
    door: { css, style: st, startIn, setStart, tipHide },
    ready(api) {
      real = api;
    },
  };
})();
