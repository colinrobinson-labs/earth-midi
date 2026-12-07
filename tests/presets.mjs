// Presets change the sound and leave the view alone: with a zone drawn, the flat map up and the loop on, picking a
// built-in preset in the Producer must apply its sound settings and keep all three (VIEW_KEYS in js/ui.js, the same
// keys Reset and undo leave alone). Run from the repo root with the site served at SITE.
//   node tests/presets.mjs
/* global CFG, DEF, S, afterCFG */
import { chromium } from "playwright";
const SITE = (process.env.SITE || "http://localhost:8765/").replace(/\/?$/, "/");
const PRESET = "Seismic techno";
const failures = [];
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
await page.route(/gc\.zgo\.at|goatcounter/, r => r.abort());
const errs = [];
page.on("pageerror", e => errs.push("script error: " + e.message));
await page.goto(SITE, { waitUntil: "load" });
await page.waitForTimeout(1500);
const pulse = page.locator('#wlc[open] [data-c="pulse"]');
if (await pulse.count()) await pulse.click();
await page.waitForTimeout(800);
const expect = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};
try {
  // the view a listener might have set up, plus a sound setting the preset doesn't name, to see it go back to default
  await page.evaluate(() => {
    CFG.zonesOn = true;
    CFG.zones = { q: { shape: "circle", lat: 35.68, lon: 139.69, r: 2000 } };
    CFG.mapView = "flat";
    CFG.loop = true;
    CFG.rev = 0.1;
    afterCFG();
  });
  await page.click("#bPro");
  await page.locator("#ptabs button", { hasText: "Presets" }).first().click();
  await page.click(`#pgrid [data-fp="${PRESET}"]`);
  await page.waitForTimeout(600);
  const r = await page.evaluate(() => ({
    zonesOn: CFG.zonesOn,
    zone: CFG.zones && CFG.zones.q,
    mapView: CFG.mapView,
    loop: CFG.loop,
    style: S.style,
    pattern: CFG.pattern,
    bpmMin: CFG.bpmMin,
    inst: CFG.inst && CFG.inst.q,
    rev: CFG.rev,
    len: CFG.len,
    defLen: DEF.len,
  }));
  expect(r.zonesOn === true, "zones stay on");
  expect(!!r.zone && r.zone.shape === "circle" && r.zone.lat === 35.68, "the drawn zone survives");
  expect(r.mapView === "flat", "flat map stays");
  expect(r.loop === true, "loop stays on");
  expect(r.style === "pulse" && r.pattern === "four" && r.bpmMin === 124, "preset style, pattern and tempo applied");
  expect(r.inst === "marimba" && r.rev === 0.45 && r.len === 0.5, "preset instrument, reverb and length applied");
} catch (e) {
  expect(false, `could not apply a preset: ${e.message.split("\n")[0]}`);
}
errs.forEach(e => expect(false, e));
await ctx.close();
await browser.close();
if (failures.length) { console.log(`\n${failures.length} check(s) failed`); process.exit(1); }
console.log("\nPresets keep the view");
