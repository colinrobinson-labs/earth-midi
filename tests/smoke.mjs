// Site smoke test: opens every page on a phone and a desktop, presses Play, and fails on any script error
// or on a serious accessibility problem. Run from the repo root with the site served at SITE (default http://localhost:8765/).
//   npm i --no-save playwright axe-core && node tests/smoke.mjs
import { chromium, devices } from "playwright";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const SITE = (process.env.SITE || "http://localhost:8765/").replace(/\/?$/, "/");
const PAGES = ["", "support.html", "press.html", "whats-new.html", "privacy.html", "404.html", "#simple", "#embed", "#console", "#zeus"];
const VIEWS = { phone: devices["iPhone 13"], desktop: { viewport: { width: 1440, height: 900 } } };
const IGNORE = /Failed to load resource|net::ERR_|status of 4\d\d|status of 5\d\d|goatcounter|MIDI|AudioContext was not allowed/i;
const failures = [];
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
for (const [view, opts] of Object.entries(VIEWS)) {
  for (const path of PAGES) {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", e => errs.push("script error: " + e.message));
    page.on("console", m => { if (m.type() === "error" && !IGNORE.test(m.text())) errs.push("console: " + m.text()); });
    await page.route(/gc\.zgo\.at|goatcounter/, r => r.abort());
    const where = `${view} /${path}`;
    try {
      const resp = await page.goto(SITE + path, { waitUntil: "load", timeout: 30000 });
      if (!resp || (!resp.ok() && path !== "404.html")) errs.push(`HTTP ${resp ? resp.status() : "no response"}`);
      await page.waitForTimeout(1500);
      if (path === "" || path.startsWith("#")) {
        // first visit shows the welcome card: start Ambient, then let it play
        const amb = page.locator('#wlc[open] [data-c="ambient"]');
        if (await amb.count()) await amb.click();
        else { const go = page.locator(path === "#console" ? "#cnPlay" : ".go:visible").first(); if (await go.count()) await go.click(); } // the Console covers the page, so it has its own Play
        await page.waitForTimeout(4000);
        const w = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
        if (w[0] > w[1] + 1) errs.push(`page scrolls sideways (${w[0]}px wide in a ${w[1]}px window)`);
      }
      await page.evaluate(AXE); // run in the page directly: the site's policy refuses injected script tags, as it should
      const v = await page.evaluate(async () => (await axe.run(document, { resultTypes: ["violations"] })).violations
        .filter(x => x.impact === "serious" || x.impact === "critical").map(x => `${x.impact} ${x.id}: ${x.help} (${x.nodes.slice(0, 2).map(n => n.target.join(" ")).join("; ")})`));
      errs.push(...v.map(x => "accessibility: " + x));
    } catch (e) { errs.push("could not load: " + e.message); }
    console.log(`${errs.length ? "FAIL" : "ok  "} ${where}`);
    errs.forEach(e => console.log("     " + e));
    if (errs.length) failures.push(where);
    await ctx.close();
  }
}
// a phone on its side: the dock is one short row with the tabs in it, the Layers drawer steps aside,
// and with Mix open nothing underneath can take focus
{
  const ctx = await browser.newContext({ viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", e => errs.push("script error: " + e.message));
  await page.route(/gc\.zgo\.at|goatcounter/, r => r.abort());
  try {
    await page.goto(SITE, { waitUntil: "load", timeout: 30000 });
    await page.waitForTimeout(1500);
    const amb = page.locator('#wlc[open] [data-c="ambient"]');
    if (await amb.count()) await amb.click();
    await page.waitForTimeout(1000);
    const d = await page.evaluate(() => ({ dock: document.querySelector(".dock").getBoundingClientRect().height, side: document.getElementById("side").getBoundingClientRect().height }));
    if (d.dock > 70) errs.push(`the dock is ${d.dock}px tall on a 375px-high screen`);
    if (d.side) errs.push("the Layers drawer still shows on a short screen");
    await page.click('.rtabs [data-room="mix"]');
    await page.waitForTimeout(400);
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press("Tab");
      const out = await page.evaluate(() => { const a = document.activeElement; return a === document.body || a.closest("#pro,.dock") ? "" : a.tagName + (a.id ? "#" + a.id : ""); });
      if (out) { errs.push("with Mix open, Tab reached " + out + " underneath"); break; }
    }
    await page.click('.rtabs [data-room="listen"]');
    if (await page.evaluate(() => document.querySelectorAll("[inert]").length)) errs.push("back on Listen, part of the page is still inert");
  } catch (e) { errs.push("could not load: " + e.message); }
  console.log(`${errs.length ? "FAIL" : "ok  "} phone on its side /`);
  errs.forEach(e => console.log("     " + e));
  if (errs.length) failures.push("phone on its side /");
  await ctx.close();
}
await browser.close();
if (failures.length) { console.log(`\n${failures.length} page(s) failed`); process.exit(1); }
console.log("\nAll pages passed");
