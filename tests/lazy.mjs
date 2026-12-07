// Load-on-first-use checks for the three biggest scripts: js/god.js (Zeus Mode), js/record.js and js/console.js.
// Run from the repo root with the built site served at SITE (default http://localhost:8765/).
//   node tests/lazy.mjs
// Fails if: any of the three is fetched before it is asked for, a way in (button, key, #link, "Start in: Console")
// stops opening its feature, the address fetched is not the one stamped into index.html, a slow load says nothing,
// a failed load says nothing or can't be retried, or the three no longer open with no connection.
import { chromium, devices } from "playwright";
const SITE = (process.env.SITE || "http://localhost:8765/").replace(/\/?$/, "/");
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const fails = [];
const check = (name, ok) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}`); if (!ok) fails.push(name); };
const FILE = { zeus: "god", record: "record", console: "console" };
const which = url => Object.keys(FILE).find(k => new URL(url).pathname.endsWith(`/js/${FILE[k]}.js`));

// the first-visit welcome card: enter silently
const enter = async page => {
  await page.waitForTimeout(1500);
  const quiet = page.locator('#wlc[open] [data-c="silent"]').last();
  if (await quiet.count()) await quiet.click();
  await page.waitForTimeout(600);
};
// sw: false keeps the offline worker out, so every fetch counted here is one the page itself made
const open = async (hash = "", { view = { viewport: { width: 1440, height: 900 } }, sw = false, before, init } = {}) => {
  const ctx = await browser.newContext({ ...view, serviceWorkers: sw ? "allow" : "block" }), page = await ctx.newPage();
  const got = [];
  page.on("request", r => { const k = which(r.url()); if (k) got.push(k); });
  page.on("pageerror", e => check(`no script error (${hash || "/"}): ${e.message}`, false));
  await page.route(/gc\.zgo\.at|goatcounter/, r => r.abort());
  if (init) await page.addInitScript(init);
  if (before) await before(page);
  await page.goto(SITE + hash, { waitUntil: "load" });
  await enter(page);
  return { ctx, page, got };
};
const shown = (page, sel) => page.locator(sel).first().isVisible();
const zeusOn = page => page.evaluate(() => document.body.classList.contains("god") && !!window.GOD && GOD.on && !document.getElementById("godPanel").hidden);
const consoleOn = page => page.evaluate(() => CONSOLE.isOpen && !!document.getElementById("cnPlay") && document.documentElement.classList.contains("cns-on"));
const recordOn = page => page.evaluate(() => { const s = document.getElementById("recSheet"); return !s.hidden && !!document.getElementById("rsGo") && s.getAttribute("role") === "dialog"; });

{ // a plain visit fetches none of them, and each button fetches only its own, once, at the stamped address
  const { ctx, page, got } = await open();
  check("first load: god.js, record.js and console.js are not fetched", got.length === 0);
  check("first load: nothing of theirs has run", await page.evaluate(() => !window.GOD && !window.EMRec && !CONSOLE.isOpen && !document.getElementById("console")));
  check("first load: the doors are in place", await page.evaluate(() => !!document.getElementById("godBtn") && !!document.querySelector("#pro h2 .cns-go") && document.getElementById("recSheet").hidden && document.getElementById("godPanel").hidden));
  const want = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('link[rel="lazy-script"]')].map(l => [l.dataset.lazy, l.href])));
  check("index.html lists all three for the deploy and the offline worker", Object.keys(want).sort().join() === "console,record,zeus");
  const asked = [];
  page.on("request", r => { const k = which(r.url()); if (k) asked.push([k, r.url()]); });

  await page.click("#bRecord"); await page.waitForFunction(() => !document.getElementById("recSheet").hidden, null, { timeout: 8000 }).catch(() => {});
  check("Record button opens the Record sheet", await recordOn(page) && await shown(page, "#rsGo"));
  check("only record.js was fetched for it", got.join() === "record");
  await page.keyboard.press("Escape"); await page.waitForTimeout(500);
  check("Esc closes the Record sheet", await page.evaluate(() => document.getElementById("recSheet").hidden));
  await page.click("#bRecord"); await page.waitForTimeout(400);
  check("Record opens again without a second fetch", await recordOn(page) && got.join() === "record");
  await page.keyboard.press("Escape"); await page.waitForTimeout(500);

  await page.click("#godBtn"); await page.waitForFunction(() => document.body.classList.contains("god"), null, { timeout: 8000 }).catch(() => {});
  check("Zeus Mode button opens Zeus Mode", await zeusOn(page) && await page.evaluate(() => document.getElementById("godBtn").getAttribute("aria-pressed") === "true" && location.hash === "#zeus"));
  check("only god.js was added", got.join() === "record,zeus");
  await page.keyboard.press("z"); await page.waitForTimeout(300);
  check("z leaves Zeus Mode", await page.evaluate(() => !GOD.on && !document.body.classList.contains("god")));
  await page.keyboard.press("z"); await page.waitForTimeout(300);
  check("z enters it again", await zeusOn(page));
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  check("Esc leaves Zeus Mode", await page.evaluate(() => !GOD.on));

  await page.keyboard.press("c"); await page.waitForFunction(() => CONSOLE.isOpen, null, { timeout: 8000 }).catch(() => {});
  check("C opens the Console", await consoleOn(page) && await shown(page, "#cnPlay") && await page.evaluate(() => location.hash === "#console"));
  check("each file was fetched once", got.join() === "record,zeus,console");
  check("the addresses fetched are the ones in index.html (stamped on a deployed build)", asked.length === 3 && asked.every(([k, u]) => u === want[k]));
  const stamped = await page.evaluate(() => /\?v=\w+/.test(document.querySelector('script[src*="js/core.js"]').src));
  check(`the fetched addresses carry ?v= exactly when the page's own scripts do (${stamped ? "stamped" : "unstamped"} build)`, asked.every(([, u]) => /\?v=\w+$/.test(u) === stamped));
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  check("Esc closes the Console", await page.evaluate(() => !CONSOLE.isOpen && document.getElementById("console").hidden));
  await page.click('#viewSw [data-vw="console"]'); await page.waitForTimeout(400);
  check("the Globe | Console switch opens it", await consoleOn(page));
  await page.click("#cnX"); await page.waitForTimeout(300);
  await page.click("#bPro"); await page.click("#pro h2 .cns-go"); await page.waitForTimeout(400);
  check("the Console button in the Producer header opens it", await consoleOn(page));
  await ctx.close();
}

{ // first use from the keyboard and from the Producer header, before anything has loaded
  const { ctx, page, got } = await open();
  await page.keyboard.press("z"); await page.waitForFunction(() => document.body.classList.contains("god"), null, { timeout: 8000 }).catch(() => {});
  check("z opens Zeus Mode on a fresh page", await zeusOn(page) && got.join() === "zeus");
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  await page.click('#viewSw [data-vw="console"]'); await page.waitForFunction(() => CONSOLE.isOpen, null, { timeout: 8000 }).catch(() => {});
  check("the view switch opens the Console on a fresh page", await consoleOn(page) && got.join() === "zeus,console");
  check("the Console's full style sheet replaced the door's", await page.evaluate(() => getComputedStyle(document.getElementById("console")).position === "fixed"));
  await ctx.close();
}

// links
for (const [hash, name, on, only] of [["#console", "Console", consoleOn, "console"], ["#zeus", "Zeus Mode", zeusOn, "zeus"], ["#god", "Zeus Mode", zeusOn, "zeus"]]) {
  const { ctx, page, got } = await open(hash);
  await page.waitForTimeout(800);
  check(`${hash} opens ${name}`, await on(page) && await page.evaluate(() => location.hash) === (hash === "#god" ? "#zeus" : hash));
  check(`${hash} fetches only its own file`, got.join() === only);
  await ctx.close();
}
{
  const { ctx, page, got } = await open("", { init: () => { try { localStorage.setItem("em5.view", "console"); } catch (_) {} } });
  await page.waitForTimeout(800);
  check('"Start in: Console" opens the Console with no link', await consoleOn(page) && got.join() === "console");
  await ctx.close();
}
{ // going to #console on a page that is already open
  const { ctx, page } = await open();
  await page.evaluate(() => (location.hash = "#console")); await page.waitForFunction(() => CONSOLE.isOpen, null, { timeout: 8000 }).catch(() => {});
  check("changing the address to #console opens the Console", await consoleOn(page));
  await ctx.close();
}

{ // phone: the dock's Record button
  const { ctx, page, got } = await open("", { view: devices["iPhone 13"] });
  check("phone: nothing fetched on load", got.length === 0);
  await page.click("#mRec"); await page.waitForFunction(() => !document.getElementById("recSheet").hidden, null, { timeout: 8000 }).catch(() => {});
  check("phone: the dock's Record button opens the Record sheet", await recordOn(page) && got.join() === "record");
  await ctx.close();
}

{ // a slow load says so, then opens and takes the message away
  const { ctx, page } = await open("", { before: page => page.route(/\/js\/console\.js/, async r => { await new Promise(res => setTimeout(res, 2500)); await r.continue(); }) });
  await page.keyboard.press("c"); await page.waitForTimeout(1300);
  check("a slow load says it is loading", /loading the Console/i.test(await page.textContent("#xState")) && !(await page.evaluate(() => CONSOLE.isOpen)));
  await page.waitForFunction(() => CONSOLE.isOpen, null, { timeout: 8000 }).catch(() => {});
  check("then it opens and the message is gone", await consoleOn(page) && (await page.textContent("#xState")) === "");
  await ctx.close();
}

{ // a failed load says so in plain words, and the next press tries again
  let down = true;
  const { ctx, page, got } = await open("", { before: page => page.route(/\/js\/(god|record|console)\.js/, r => (down ? r.abort() : r.continue())) });
  await page.click("#godBtn"); await page.waitForTimeout(700);
  check("a failed load says so", /couldn't load Zeus Mode/i.test(await page.textContent("#xState")) && !(await page.evaluate(() => document.body.classList.contains("god"))));
  await page.click("#bRecord"); await page.waitForTimeout(700);
  check("the same for Record", /couldn't load Record/i.test(await page.textContent("#xState")) && await page.evaluate(() => document.getElementById("recSheet").hidden));
  await page.keyboard.press("c"); await page.waitForTimeout(700);
  check("and for the Console", /couldn't load the Console/i.test(await page.textContent("#xState")) && !(await page.evaluate(() => CONSOLE.isOpen)));
  check("the page still plays", await page.evaluate(async () => { await startStop(); const on = S.on; if (on) await startStop(); return on; }));
  down = false;
  await page.click("#godBtn"); await page.waitForFunction(() => document.body.classList.contains("god"), null, { timeout: 8000 }).catch(() => {});
  check("pressing again once the connection is back opens it", await zeusOn(page) && got.filter(k => k === "zeus").length === 2);
  await ctx.close();
}

{ // offline: one online visit that never opened them, then no network
  const { ctx, page } = await open("", { sw: true });
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.active, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(6000);
  await ctx.setOffline(true);
  let loaded = true;
  try { await page.reload({ waitUntil: "load", timeout: 20000 }); } catch (_) { loaded = false; }
  await enter(page);
  check("offline: the page opens and still has not run the three", loaded && await page.evaluate(() => !window.GOD && !window.EMRec));
  await page.click("#bRecord"); await page.waitForFunction(() => !document.getElementById("recSheet").hidden, null, { timeout: 8000 }).catch(() => {});
  check("offline: Record opens from the saved copy", await recordOn(page));
  await page.keyboard.press("Escape"); await page.waitForTimeout(500);
  await page.click("#godBtn"); await page.waitForFunction(() => document.body.classList.contains("god"), null, { timeout: 8000 }).catch(() => {});
  check("offline: Zeus Mode opens from the saved copy", await zeusOn(page));
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  await page.keyboard.press("c"); await page.waitForFunction(() => CONSOLE.isOpen, null, { timeout: 8000 }).catch(() => {});
  check("offline: the Console opens from the saved copy", await consoleOn(page));
  await ctx.close();
}
await browser.close();
if (fails.length) { console.log(`\n${fails.length} check(s) failed`); process.exit(1); }
console.log("\nAll load-on-first-use checks passed");
