/* Earth MIDI v1.0 · sound engine + MIDI.
   Pure Web Audio: oscillators, filters, noise and convolution, built live.
   No samples, no neural nets, no generated audio. */
"use strict";
let A = null;
const mtof = (m) => (+CFG.tune || 440) * Math.pow(2, (m - 69) / 12);
const NN = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"],
  noteName = (n) => NN[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
let ROOT = 50;
const setRoot = () => {
  ROOT = 48 + +CFG.key + 12 * +CFG.oct;
};
function kpScaleName(kp) {
  return kp >= 5 ? "minor pentatonic" : kp >= 4 ? "dorian" : "major pentatonic";
}
function scaleFor(kp) {
  if (CFG.scale !== "auto" && SCALES[CFG.scale]) return SCALES[CFG.scale];
  return kp >= 5 ? SCALES.minpent : kp >= 4 ? SCALES.dorian : SCALES.majpent;
}
function scaleLabel(kp) {
  return CFG.scale === "auto"
    ? `${kpScaleName(kp)} (Kp ${kp.toFixed(1)})`
    : $("p_scale")?.selectedOptions?.[0]?.textContent || CFG.scale;
}
/* The frequency of the scale note (in the current key) nearest to hz, for the layers that are pitched noise. */
function snapHz(hz, sc) {
  const m = 69 + 12 * Math.log2(hz / (+CFG.tune || 440));
  let best = m,
    gap = 99;
  for (let n = Math.floor(m) - 2; n <= Math.ceil(m) + 2; n++)
    if (sc.includes((((n - ROOT) % 12) + 12) % 12) && Math.abs(n - m) < gap) {
      gap = Math.abs(n - m);
      best = n;
    }
  return mtof(best);
}
function degree(sc, i, base = ROOT) {
  const o = Math.floor(i / sc.length);
  return base + 12 * o + sc[((i % sc.length) + sc.length) % sc.length];
}
const muted = (k) => S.mute[k] || (S.solo && S.solo !== k);
const W_ = (p) => clamp(p * +CFG.width, -1, 1);
const SN = (k) => {
    const v = CFG.snd && CFG.snd[k];
    return v == null ? DEF.snd[k] : v;
  },
  TM = (k) => Math.pow(2, +SN(k)); // per-layer sound settings; TM = tone as a frequency multiplier (±1 = ±1 octave)

/* ---------- impulse responses: one per room type, generated from noise + physics-ish decay ---------- */
const ROOMS = {
  hall: { len: 3.6, damp: 0.72, pre: 0.018, er: 6, bright: 0.85 },
  plate: { len: 2.4, damp: 0.45, pre: 0.004, er: 0, bright: 1 },
  cathedral: { len: 7, damp: 0.8, pre: 0.035, er: 9, bright: 0.7 },
  cave: { len: 4.5, damp: 0.9, pre: 0.06, er: 14, bright: 0.45 },
  room: { len: 1.1, damp: 0.6, pre: 0.006, er: 5, bright: 0.8 },
  space: { len: 9, damp: 0.55, pre: 0.08, er: 0, bright: 0.95 },
};
function genIR(ctx, type) {
  const r = ROOMS[type] || ROOMS.hall,
    sr = ctx.sampleRate,
    len = Math.floor(sr * r.len),
    ir = ctx.createBuffer(2, len, sr);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let lp = 0;
    const pre = Math.floor(r.pre * sr);
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / (len - pre),
        n = Math.random() * 2 - 1,
        k = r.bright * (1 - r.damp * t);
      lp += (n - lp) * clamp(k, 0.03, 1);
      d[i] = lp * Math.pow(1 - t, 2.4) * (i - pre < sr * 0.01 ? (i - pre) / (sr * 0.01) : 1);
    }
    // early reflections: each one a ~1.5 ms smoothed burst. Single-sample spikes (the old way) are full-band
    // clicks, so every quake and pluck picked up a metallic "tick" in the room.
    const bw = Math.max(8, Math.floor(sr * 0.0015));
    for (let e = 0; e < r.er; e++) {
      const at = pre + Math.floor(sr * (0.008 + Math.random() * 0.09 * (1 + e / 4))),
        g = (Math.random() * 0.6 + 0.2) * (1 - e / (r.er + 2)) * (c ? -1 : 1) * (Math.random() < 0.5 ? -1 : 1) * 0.22;
      for (let j = 0; j < bw && at + j < len; j++)
        d[at + j] += g * Math.sin((Math.PI * j) / bw) * (Math.random() * 0.6 + 0.7);
    }
  }
  return ir;
}
/* Final safety ceiling: perfectly clean below -1 dBFS, then a smooth knee that can never pass ~-0.2 dBFS.
   The DynamicsCompressor "limiter" lets fast peaks overshoot; this catches them so a WAV export never hard-clips. */
function ceilCurve() {
  const n = 8192,
    c = new Float32Array(n),
    T = 0.89,
    C = 0.975;
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 1.5,
      a = Math.abs(x),
      y = a <= T ? a : T + (C - T) * Math.tanh((a - T) / (C - T));
    c[i] = (Math.sign(x) * y) / 1.5;
  }
  return c;
}
/* Tape saturation with a clean zone: unity gain below the knee, smooth tanh rounding above it.
   The shaper's [-1,1] input represents [-2,2] (pre-gain halves, post-gain doubles) so loud hits
   bend instead of hard-clipping at the curve's edge. Old curve had ~2.3x gain at low level and
   squared off anything above ~0.4, which is what made quake hits and the tide drone crunch. */
function driveCurve(amt) {
  const n = 4096,
    c = new Float32Array(n),
    T = Math.max(0.2, 1.1 - amt * 1.4),
    C = 1.6;
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * 2,
      a = Math.abs(x),
      y = a <= T ? a : T + (C - T) * Math.tanh((a - T) / (C - T));
    c[i] = (Math.sign(x) * y) / 2;
  }
  return c;
}

function initAudio() {
  const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "playback" });
  const sum = ctx.createGain();
  sum.gain.value = 0.72; // headroom: 13 layers sum hot, keep the mix out of the saturator's knee
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 20;
  hp.Q.value = 0.5;
  const ls = ctx.createBiquadFilter();
  ls.type = "lowshelf";
  ls.frequency.value = 160;
  const hs = ctx.createBiquadFilter();
  hs.type = "highshelf";
  hs.frequency.value = 7000;
  const pre = ctx.createGain(),
    sh = ctx.createWaveShaper(),
    post = ctx.createGain();
  sh.oversample = "4x";
  sh.curve = driveCurve(CFG.drive);
  const mlp = ctx.createBiquadFilter();
  mlp.type = "lowpass";
  mlp.frequency.value = 20000;
  mlp.Q.value = 0.5;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -20;
  comp.knee.value = 14;
  comp.ratio.value = 2.4;
  comp.attack.value = 0.02;
  comp.release.value = 0.3;
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -1.5;
  lim.knee.value = 0;
  lim.ratio.value = 20;
  lim.attack.value = 0.002;
  lim.release.value = 0.08;
  const out = ctx.createGain();
  out.gain.value = 0;
  const an = ctx.createAnalyser();
  an.fftSize = 2048;
  an.smoothingTimeConstant = 0.82;
  const spl = ctx.createChannelSplitter(2),
    anL = ctx.createAnalyser(),
    anR = ctx.createAnalyser();
  anL.fftSize = anR.fftSize = 1024;
  // mixIn: the limited master, where the title joins in "mix" mode. ceil: the safety ceiling. tap: what you hear, see on the meters, and record.
  const mixIn = ctx.createGain(),
    ceil = ctx.createWaveShaper(),
    tap = ctx.createGain();
  ceil.curve = ceilCurve();
  ceil.oversample = "4x";
  const mpan = ctx.createStereoPanner();
  sum.connect(mpan);
  mpan.connect(hp);
  hp.connect(ls);
  ls.connect(hs);
  hs.connect(pre);
  pre.connect(sh);
  sh.connect(post);
  post.connect(mlp);
  mlp.connect(comp);
  comp.connect(lim);
  lim.connect(mixIn);
  mixIn.connect(ceil);
  ceil.connect(tap);
  tap.connect(an);
  tap.connect(spl);
  spl.connect(anL, 0);
  spl.connect(anR, 1);
  tap.connect(out);
  out.connect(ctx.destination);
  const recDest = ctx.createMediaStreamDestination ? ctx.createMediaStreamDestination() : null;
  if (recDest) tap.connect(recDest);
  // reverb. Everything sent to the room goes through revIn first: a 150 Hz high-pass (tides, kicks and quake
  // sub hits were filling the 7 s cathedral with rumble and mud) and a 9 kHz low-pass (no fizzy tails).
  const revIn = ctx.createGain(),
    rhp = ctx.createBiquadFilter(),
    rhp2 = ctx.createBiquadFilter(),
    rlp = ctx.createBiquadFilter();
  rhp.type = rhp2.type = "highpass";
  rhp.frequency.value = rhp2.frequency.value = 150;
  rhp.Q.value = rhp2.Q.value = 0.6;
  rlp.type = "lowpass";
  rlp.frequency.value = 9000;
  rlp.Q.value = 0.5;
  const conv = ctx.createConvolver();
  conv.buffer = genIR(ctx, CFG.revType);
  const revG = ctx.createGain();
  revG.gain.value = 0.55;
  revIn.connect(rhp);
  rhp.connect(rhp2);
  rhp2.connect(rlp);
  rlp.connect(conv);
  conv.connect(revG);
  revG.connect(sum);
  const rev = revIn;
  // ping-pong delay (a 220 Hz high-pass in the loop so repeats never stack up low end)
  const dl = ctx.createDelay(2),
    dr = ctx.createDelay(2),
    fb = ctx.createGain(),
    dlg = ctx.createGain(),
    mrg = ctx.createChannelMerger(2),
    dlf = ctx.createBiquadFilter(),
    dhf = ctx.createBiquadFilter();
  dl.delayTime.value = 0.375;
  dr.delayTime.value = 0.375;
  fb.gain.value = 0.38;
  dlg.gain.value = 0.3;
  dlf.type = "lowpass";
  dlf.frequency.value = 3200;
  dhf.type = "highpass";
  dhf.frequency.value = 220;
  dhf.Q.value = 0.5;
  dlg.connect(dhf);
  dhf.connect(dl);
  dl.connect(dlf);
  dlf.connect(dr);
  dr.connect(fb);
  fb.connect(dl);
  dl.connect(mrg, 0, 0);
  dr.connect(mrg, 0, 1);
  mrg.connect(sum);
  mrg.connect(rev);
  // pink-ish noise
  const nb = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate),
    nd = nb.getChannelData(0);
  let b0 = 0,
    b1 = 0,
    b2 = 0;
  for (let i = 0; i < nd.length; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099;
    b1 = 0.963 * b1 + w * 0.2965;
    b2 = 0.57 * b2 + w * 1.0526;
    nd[i] = (b0 + b1 + b2 + w * 0.1848) * 0.18;
  }
  // sidechain duck group (pads, drones, beds)
  const duck = ctx.createGain();
  duck.connect(sum);
  A = {
    ctx,
    sum,
    out,
    rev,
    conv,
    revG,
    dly: dlg,
    an,
    anL,
    anR,
    nb,
    buses: {},
    sends: {},
    meters: {},
    mlp,
    hp,
    ls,
    hs,
    sh,
    pre,
    post,
    dl,
    dr,
    fb,
    lim,
    mixIn,
    tap,
    duck,
    recDest,
    mpan,
    curRev: CFG.revType,
    curDrive: CFG.drive,
  };
  const DUCKED = "sotwcaueg";
  PAN_KEYS.forEach((k) => {
    const g = ctx.createGain();
    g.connect(DUCKED.includes(k) ? duck : sum);
    const sR = ctx.createGain();
    sR.gain.value = CFG.send[k];
    g.connect(sR);
    sR.connect(rev);
    const m = ctx.createAnalyser();
    m.fftSize = 256;
    m.smoothingTimeConstant = 0.6;
    g.connect(m);
    A.buses[k] = g;
    A.sends[k] = sR;
    A.meters[k] = m;
  });
  buildPad();
  buildSurf();
  buildShimmer();
  buildWind();
  buildTide();
  buildChoir();
  buildISS();
  buildEvents();
  buildMag();
  buildAir();
  applyMaster(true);
}
function applyMaster(force) {
  if (!A) return;
  const c = A.ctx.currentTime;
  A.hp.frequency.setTargetAtTime(+CFG.hpf, c, 0.05);
  A.ls.gain.setTargetAtTime(+CFG.lowEq, c, 0.05);
  A.hs.gain.setTargetAtTime(+CFG.highEq, c, 0.05);
  A.pre.gain.setTargetAtTime(0.5 * (1 + CFG.drive * 0.6), c, 0.05);
  A.post.gain.setTargetAtTime(3 / (1 + CFG.drive * 0.3), c, 0.05); // 2x undoes the shaper scaling, 1.5x makeup into the compressor
  if (force || A.curDrive !== CFG.drive) {
    A.sh.curve = driveCurve(+CFG.drive);
    A.curDrive = CFG.drive;
  }
  if (force || A.curRev !== CFG.revType) {
    A.conv.buffer = genIR(A.ctx, CFG.revType);
    A.curRev = CFG.revType;
  }
  PAN_KEYS.forEach((k) => A.sends[k].gain.setTargetAtTime(+CFG.send[k], c, 0.05));
}

/* ---------- Sun: evolving pad (type selectable) ---------- */
const PADTYPE = { saw: "sawtooth", soft: "triangle", hollow: "square", pure: "sine" };
function buildPad() {
  const { ctx } = A,
    flt = ctx.createBiquadFilter(),
    flt3 = ctx.createBiquadFilter(),
    flt2 = ctx.createBiquadFilter(),
    g = ctx.createGain();
  flt.type = "lowpass";
  flt.frequency.value = 800;
  flt.Q.value = 2;
  flt3.type = "lowpass";
  flt3.frequency.value = 1600;
  flt3.Q.value = 0.5;
  flt2.type = "highpass";
  flt2.frequency.value = 70;
  g.gain.value = 0;
  flt.connect(flt3);
  flt3.connect(flt2);
  flt2.connect(g);
  g.connect(A.buses.s);
  // the filter LFO moves in cents (±half an octave), not ±250 Hz: at slow solar wind the cutoff sat near 260 Hz
  // and a fixed ±250 Hz swing closed it almost shut every cycle, a muffled "wah". The second, gentle low-pass
  // (an octave above) turns the buzzy 12 dB saw edge into a 24 dB analog-style slope.
  const lfo = ctx.createOscillator(),
    lg = ctx.createGain();
  lfo.frequency.value = 0.07;
  lg.gain.value = 600;
  lfo.connect(lg);
  lg.connect(flt.detune);
  lg.connect(flt3.detune);
  lfo.start();
  const voices = [];
  for (let v = 0; v < 4; v++)
    for (const det of [-7, 7]) {
      const o = ctx.createOscillator();
      o.type = PADTYPE[CFG.inst.s] || "sawtooth";
      o.detune.value = det + (Math.random() * 4 - 2);
      const vg = ctx.createGain();
      vg.gain.value = 0.05;
      const p = ctx.createStereoPanner();
      p.pan.value = W_(det < 0 ? -0.45 : 0.45);
      // each oscillator drifts on its own slow cycle (±3 cents, 9-25 s): the ensemble breathes like an analog pad
      // instead of eight perfectly locked saws. The rates are fixed per voice, so it is the same every time.
      const dr = ctx.createOscillator(),
        drg = ctx.createGain();
      dr.frequency.value = 0.04 + ((v * 2 + (det > 0)) % 8) * 0.0095;
      drg.gain.value = 3;
      dr.connect(drg);
      drg.connect(o.detune);
      dr.start();
      o.connect(vg);
      vg.connect(p);
      p.connect(flt);
      o.start();
      voices.push({ o, vg, v, p, det });
    }
  A.pad = { flt, flt3, g, voices, lfo, chordIx: 0, lastChord: 0, type: CFG.inst.s };
}
/* Open voicing for the pad. Close thirds low down turn to mud (the "low interval limit" arrangers work to): the
   first chord used to stack D2 and F#2 74 and 92 Hz apart, a growl on headphones and nothing but buzz on a phone.
   Below the pad's middle (ROOT) an upper voice that sits less than a fifth from another note moves up an octave,
   and so does one that would double a note already there. The root voice, and so the MIDI root note, is unchanged. */
function padVoicing(sc, ch) {
  const out = [];
  ch.forEach((d, i) => {
    let n = degree(sc, d, ROOT - 12);
    if (i) while (out.includes(n) || (n < ROOT && out.some((m) => Math.abs(n - m) < 7))) n += 12;
    out.push(n);
  });
  return out;
}
/* ---------- Ocean: filtered noise surf at the real swell period ---------- */
function buildSurf() {
  const { ctx } = A,
    src = ctx.createBufferSource();
  src.buffer = A.nb;
  src.loop = true;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 700;
  bp.Q.value = 0.6;
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 2500;
  const am = ctx.createGain();
  am.gain.value = 0.5;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.1;
  const lg = ctx.createGain();
  lg.gain.value = 0.5;
  lfo.connect(lg);
  lg.connect(am.gain);
  lfo.start();
  const g = ctx.createGain();
  g.gain.value = 0;
  const pan = ctx.createStereoPanner();
  const pl = ctx.createOscillator();
  pl.frequency.value = 0.031;
  const pg = ctx.createGain();
  pg.gain.value = 0.6;
  pl.connect(pg);
  pg.connect(pan.pan);
  pl.start();
  const crest = ctx.createGain();
  crest.gain.value = 700;
  lfo.connect(crest);
  crest.connect(bp.detune);
  crest.connect(lp.detune); // same swell clock: louder = brighter
  src.connect(bp);
  bp.connect(lp);
  lp.connect(am);
  am.connect(g);
  g.connect(pan);
  pan.connect(A.buses.o);
  src.start();
  A.surf = { bp, g, lfo, pg };
}
/* ---------- Flares: high sine cluster shimmer ---------- */
function buildShimmer() {
  const { ctx } = A,
    g = ctx.createGain();
  g.gain.value = 0;
  const f = ctx.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = 4000;
  f.Q.value = 0.7;
  const oscs = [24, 31, 36, 43].map((m, i) => {
    const o = ctx.createOscillator();
    o.frequency.value = mtof(ROOT + m);
    o._st = m;
    const tg = ctx.createGain();
    tg.gain.value = 0;
    const l = ctx.createOscillator();
    l.frequency.value = 0.13 + i * 0.07;
    const lg = ctx.createGain();
    lg.gain.value = 0.05;
    l.connect(lg);
    lg.connect(tg.gain);
    const p = ctx.createStereoPanner();
    p.pan.value = W_([-0.7, 0.7, -0.3, 0.3][i]);
    o.connect(tg);
    tg.connect(p);
    p.connect(f);
    o.start();
    l.start();
    return o;
  });
  f.connect(g);
  g.connect(A.buses.x);
  A.shim = { g, f, oscs };
}
/* ---------- Jet stream: resonant wind ---------- */
function buildWind() {
  const { ctx } = A,
    src = ctx.createBufferSource();
  src.buffer = A.nb;
  src.loop = true;
  src.playbackRate.value = 0.7;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = 5;
  bp.frequency.value = 600;
  const bp2 = ctx.createBiquadFilter();
  bp2.type = "bandpass";
  bp2.Q.value = 9;
  bp2.frequency.value = 1100;
  // gusts sway the two resonances about a whole tone either side of their note (in cents, so both move alike).
  // The old ±220 Hz swing dragged a 600 Hz whistle through seven semitones of off-key pitches every cycle.
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.09;
  const lg = ctx.createGain();
  lg.gain.value = 190;
  lfo.connect(lg);
  lg.connect(bp.detune);
  lg.connect(bp2.detune);
  lfo.start();
  const g = ctx.createGain();
  g.gain.value = 0;
  const pan = ctx.createStereoPanner();
  const pl = ctx.createOscillator();
  pl.frequency.value = 0.05;
  const pg = ctx.createGain();
  pg.gain.value = 0.8;
  pl.connect(pg);
  pg.connect(pan.pan);
  pl.start();
  src.connect(bp);
  src.connect(bp2);
  bp.connect(g);
  bp2.connect(g);
  g.connect(pan);
  pan.connect(A.buses.w);
  src.start();
  A.wind = { bp, bp2, g, lfo, pg };
}
/* ---------- Tides: sub drone bent by measured water level ---------- */
/* Was a 37 Hz sine + 73 Hz triangle at the hottest level in the mix: inaudible as pitch on phones and laptops,
   it ate the headroom and got squared off by the saturator (the "blown out" sound). Now a sine at 73 Hz plus a
   quiet octave above, so the tidal bend is audible on small speakers at a fraction of the energy. */
function buildTide() {
  const { ctx } = A,
    o = ctx.createOscillator(),
    o2 = ctx.createOscillator(),
    lp = ctx.createBiquadFilter(),
    g = ctx.createGain();
  o.type = "sine";
  o2.type = "sine";
  o.frequency.value = mtof(ROOT - 12);
  o2.frequency.value = mtof(ROOT);
  lp.type = "lowpass";
  lp.frequency.value = 420;
  lp.Q.value = 0.5;
  g.gain.value = 0;
  const g2 = ctx.createGain();
  g2.gain.value = 0.5;
  o.connect(lp);
  o2.connect(g2);
  g2.connect(lp);
  lp.connect(g);
  g.connect(A.buses.t);
  o.start();
  o2.start();
  A.tide = { o, o2, g, lp };
}
/* ---------- Planet chord: one voice per city, pitch = live temperature; air pollution adds haze ---------- */
const CHORDTYPE = { voices: ["sawtooth", 1], strings: ["sawtooth", 0], glass: ["sine", 0], reed: ["square", 0.6] };
function buildChoir() {
  const { ctx } = A,
    out = ctx.createGain();
  out.gain.value = 0;
  const f1 = ctx.createBiquadFilter(),
    f2 = ctx.createBiquadFilter();
  f1.type = "bandpass";
  f1.frequency.value = 720;
  f1.Q.value = 3;
  f2.type = "bandpass";
  f2.frequency.value = 1150;
  f2.Q.value = 4;
  const mix = ctx.createGain();
  const form = ctx.createGain(),
    dry = ctx.createGain();
  mix.connect(form);
  form.connect(f1);
  form.connect(f2);
  mix.connect(dry);
  f1.connect(out);
  f2.connect(out);
  dry.connect(out);
  const haze = ctx.createWaveShaper();
  haze.curve = driveCurve(0);
  haze.oversample = "2x";
  const hlp = ctx.createBiquadFilter();
  hlp.type = "lowpass";
  hlp.frequency.value = 9000;
  out.connect(haze);
  haze.connect(hlp);
  hlp.connect(A.buses.c);
  // every city voice breathes on its own (rate 4.1-5.4 Hz, 3-6 cents): one shared LFO made all ten wobble in lockstep, which reads as a machine
  const voices = CITIES.map((_, i) => {
    const o = ctx.createOscillator();
    o.frequency.value = 220;
    const vib = ctx.createOscillator();
    vib.frequency.value = 4.1 + ((i * 7) % 10) * 0.14;
    const vg = ctx.createGain();
    vg.gain.value = 3 + ((i * 3) % 4);
    vib.connect(vg);
    vg.connect(o.detune);
    vib.start();
    o.detune.value = (((i * 5) % 7) - 3) * 1.5;
    const g = ctx.createGain();
    g.gain.value = 0.03;
    const p = ctx.createStereoPanner();
    p.pan.value = W_(clamp(CITIES[i][2] / 180, -1, 1) * 0.8);
    o.connect(g);
    g.connect(p);
    p.connect(mix);
    o.start();
    return { o, g, p, note: 0 };
  });
  A.choir = { out, voices, last: -99, form, dry, haze, hlp, hazeAmt: -1 };
  setChoirType();
}
function setChoirType() {
  if (!A) return;
  const [t, f] = CHORDTYPE[CFG.inst.c] || CHORDTYPE.voices;
  A.choir.voices.forEach((v) => (v.o.type = t));
  A.choir.form.gain.value = f;
  A.choir.dry.gain.value = f ? 0.35 : 0.9;
}
function setPadType() {
  if (!A) return;
  A.pad.voices.forEach((v) => (v.o.type = PADTYPE[CFG.inst.s] || "sawtooth"));
}
/* ---------- ISS: beacon whose pitch follows latitude; plucks every 5° of ground track ---------- */
function buildISS() {
  const { ctx } = A,
    o = ctx.createOscillator(),
    g = ctx.createGain(),
    p = ctx.createStereoPanner(),
    f = ctx.createBiquadFilter();
  o.type = "sine";
  f.type = "lowpass";
  f.frequency.value = 2400;
  g.gain.value = 0;
  o.connect(f);
  f.connect(g);
  g.connect(p);
  p.connect(A.buses.i);
  o.start();
  const t = ctx.createOscillator(),
    tg = ctx.createGain();
  t.frequency.value = 5.5;
  tg.gain.value = 6;
  t.connect(tg);
  tg.connect(o.detune);
  t.start();
  A.issV = { o, g, p, f, lastArc: null };
}
function issPluck(n, vel, pan, land, gm = 1) {
  if (!A || muted("i")) return;
  const { ctx } = A,
    c = ctx.currentTime + 0.01,
    f = mtof(n),
    o = ctx.createOscillator(),
    m = ctx.createOscillator(),
    mg = ctx.createGain(),
    g = ctx.createGain(),
    p = ctx.createStereoPanner();
  const inst = CFG.inst.i;
  o.type = inst === "square" ? "square" : "sine";
  m.frequency.value = f * (land ? 3 : 2);
  mg.gain.setValueAtTime(f * (inst === "pluck" ? 2.5 : inst === "glass" ? 1.2 : 0.4), c);
  mg.gain.exponentialRampToValueAtTime(f * 0.01, c + 0.25);
  o.frequency.value = f;
  g.gain.setValueAtTime(0, c);
  g.gain.linearRampToValueAtTime(Math.pow(vel / 127, 1.4) * 0.16 * gm * (inst === "square" ? 0.5 : 1), c + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0004, c + (inst === "glass" ? 2.4 : 0.9));
  p.pan.value = W_(pan);
  m.connect(mg);
  mg.connect(o.frequency);
  o.connect(g);
  g.connect(p);
  p.connect(A.buses.i);
  p.connect(A.dly);
  o.start(c);
  m.start(c);
  o.stop(c + 2.6);
  m.stop(c + 2.6);
}
/* ---------- NASA EONET: wildfire embers, volcano drones, storm swirl ---------- */
function buildEvents() {
  const { ctx } = A,
    cr = ctx.createGain();
  cr.gain.value = 1;
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 450;
  hp.Q.value = 0.5;
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 4500;
  lp.Q.value = 0.5;
  cr.connect(hp);
  hp.connect(lp);
  lp.connect(A.buses.e);
  const vol = ctx.createGain();
  vol.gain.value = 0;
  const vlp = ctx.createBiquadFilter();
  vlp.type = "lowpass";
  vlp.frequency.value = 260;
  vlp.Q.value = 2.2;
  vol.connect(vlp);
  vlp.connect(A.buses.e);
  const vo = [0, 1, 2, 3, 4, 5].map((i) => {
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = mtof(ROOT - 12 + [0, 7, 12, -5, 3, 10][i]);
    o.detune.value = (i - 2.5) * 9;
    const g = ctx.createGain();
    g.gain.value = 0;
    o.connect(g);
    g.connect(vol);
    o.start();
    return { o, g };
  });
  const st = ctx.createBufferSource();
  st.buffer = A.nb;
  st.loop = true;
  st.playbackRate.value = 0.4;
  const sbp = ctx.createBiquadFilter();
  sbp.type = "bandpass";
  sbp.Q.value = 2;
  sbp.frequency.value = 400;
  const sg = ctx.createGain();
  sg.gain.value = 0;
  const sl = ctx.createOscillator();
  sl.frequency.value = 0.2;
  const sl2 = ctx.createGain();
  sl2.gain.value = 300;
  sl.connect(sl2);
  sl2.connect(sbp.frequency);
  sl.start();
  const sp = ctx.createStereoPanner();
  const spl = ctx.createOscillator();
  spl.frequency.value = 0.13;
  const spg = ctx.createGain();
  spg.gain.value = 0.9;
  spl.connect(spg);
  spg.connect(sp.pan);
  spl.start();
  st.connect(sbp);
  sbp.connect(sg);
  sg.connect(sp);
  sp.connect(A.buses.e);
  st.start();
  A.ev = { cr, hp, lp, vol, vo, sg, sl, nextCrackle: 0 };
}
/* Embers: each fire grain is a soft, tuned glint (sine on a scale note) plus a short breath of filtered noise.
   Every envelope ramps up from zero and back down to zero, so nothing starts or stops on a hard edge.
   The old crackle was 4-24 ms raw noise bursts that jumped straight to full level, which read as clicks. */
function ember(when, amp, sc, dest, ctx = A.ctx) {
  const b = +SN("eHp"),
    up = b >= 3200 ? 12 : b <= 800 ? -12 : 0,
    m = degree(sc, 7 + Math.floor(Math.random() * sc.length * 1.5)) + up;
  const p = ctx.createStereoPanner();
  p.pan.value = W_(Math.random() * 1.4 - 0.7);
  p.connect(dest);
  const o = ctx.createOscillator();
  o.type = "sine";
  o.frequency.value = mtof(m);
  const og = ctx.createGain(),
    dec = 0.22 + Math.random() * 0.38;
  og.gain.setValueAtTime(0, when);
  og.gain.linearRampToValueAtTime(amp, when + 0.006);
  og.gain.exponentialRampToValueAtTime(amp * 0.004, when + dec);
  og.gain.linearRampToValueAtTime(0, when + dec + 0.02);
  o.connect(og);
  og.connect(p);
  o.start(when);
  o.stop(when + dec + 0.04);
  const n = ctx.createBufferSource();
  n.buffer = A.nb;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = clamp(b * (0.75 + Math.random() * 0.5), 300, 8000);
  bp.Q.value = 2.5;
  const ng = ctx.createGain(),
    nd = 0.06 + Math.random() * 0.08;
  ng.gain.setValueAtTime(0, when);
  ng.gain.linearRampToValueAtTime(amp * 1.6, when + 0.008);
  ng.gain.exponentialRampToValueAtTime(amp * 0.006, when + nd);
  ng.gain.linearRampToValueAtTime(0, when + nd + 0.02);
  n.connect(bp);
  bp.connect(ng);
  ng.connect(p);
  n.start(when, Math.random() * 3.5);
  n.stop(when + nd + 0.04);
}
/* ---------- Magnetosphere: Dst ring-current drone + proton glitter ---------- */
function buildMag() {
  const { ctx } = A,
    a = ctx.createOscillator(),
    b = ctx.createOscillator(),
    rm = ctx.createGain(),
    g = ctx.createGain(),
    f = ctx.createBiquadFilter();
  a.frequency.value = mtof(ROOT);
  b.frequency.value = mtof(ROOT) * 2;
  rm.gain.value = 0;
  b.connect(rm.gain);
  a.connect(rm);
  f.type = "bandpass";
  f.frequency.value = 900;
  f.Q.value = 1.5;
  rm.connect(f);
  f.connect(g);
  g.gain.value = 0;
  g.connect(A.buses.g);
  a.start();
  b.start();
  const sw = ctx.createOscillator();
  sw.frequency.value = 0.03;
  const swg = ctx.createGain();
  swg.gain.value = 500;
  sw.connect(swg);
  swg.connect(f.frequency);
  sw.start();
  A.mag = { a, b, g, f, nextGlit: 0 };
}
function glitter(when, n, amp) {
  const { ctx } = A,
    o = ctx.createOscillator(),
    g = ctx.createGain(),
    p = ctx.createStereoPanner();
  o.type = "sine";
  o.frequency.value = mtof(n);
  g.gain.setValueAtTime(0, when);
  g.gain.linearRampToValueAtTime(amp, when + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0003, when + 0.18);
  p.pan.value = W_(Math.random() * 2 - 1);
  o.connect(g);
  g.connect(p);
  p.connect(A.buses.g);
  p.connect(A.dly);
  o.start(when);
  o.stop(when + 0.2);
}
/* ---------- Air: breathy haze bed (PM2.5 = level, UV = brightness) ---------- */
function buildAir() {
  const { ctx } = A,
    s = ctx.createBufferSource();
  s.buffer = A.nb;
  s.loop = true;
  s.playbackRate.value = 1.3;
  const f = ctx.createBiquadFilter();
  f.type = "bandpass";
  f.Q.value = 0.8;
  f.frequency.value = 2000;
  const g = ctx.createGain();
  g.gain.value = 0;
  const l = ctx.createOscillator();
  l.frequency.value = 0.11;
  const lg = ctx.createGain();
  lg.gain.value = 0.3;
  const am = ctx.createGain();
  am.gain.value = 0.7;
  l.connect(lg);
  lg.connect(am.gain);
  l.start();
  s.connect(f);
  f.connect(am);
  am.connect(g);
  g.connect(A.buses.a);
  s.start();
  A.air = { f, g };
}
/* ---------- Sunrise chorus: a chime when the sun actually rises or sets over a big city ---------- */
function sunChime(city, rise) {
  const sc = scaleFor(S.cur.kp || 2),
    n = degree(sc, Math.round(map(city[1], -40, 65, 1, 12)), ROOT + 12),
    vel = Math.round(map(Math.log10(city[3] + 0.1), -0.6, 1.6, 50, 118));
  if (A && !muted("u")) {
    const { ctx } = A,
      c = ctx.currentTime + 0.02,
      steps = rise ? [0, 4, 7] : [7, 4, 0],
      inst = CFG.inst.u;
    steps.forEach((s, i) => {
      const nn = n + (s === 4 ? (sc.includes(4) ? 4 : 3) : s),
        o = ctx.createOscillator(),
        o2 = ctx.createOscillator(),
        g = ctx.createGain(),
        p = ctx.createStereoPanner();
      const tt = c + i * 0.11;
      o.type = inst === "warm" ? "triangle" : "sine";
      o.frequency.value = mtof(nn);
      o2.type = "sine";
      o2.frequency.value = mtof(nn) * (inst === "chime" ? 2.76 : 2);
      const g2 = ctx.createGain();
      g2.gain.value = inst === "soft" ? 0 : 0.35;
      o2.connect(g2);
      g2.connect(g);
      g.gain.setValueAtTime(0, tt);
      g.gain.linearRampToValueAtTime(
        Math.pow(vel / 127, 1.5) * 0.24 * FOCUS.gain(city[1], city[2]) * ZN.w("u", city[1], city[2]),
        tt + 0.01,
      );
      g.gain.exponentialRampToValueAtTime(0.0004, tt + 3.2);
      p.pan.value = W_(FOCUS.pan(city[1], city[2], clamp(city[2] / 180, -1, 1) * 0.85));
      o.connect(g);
      g.connect(p);
      p.connect(A.buses.u);
      o.start(tt);
      o2.start(tt);
      o.stop(tt + 3.4);
      o2.stop(tt + 3.4);
    });
  }
  midiNote(CH("u"), n, vel, 1500);
  pushNote(n, "u", vel, 2.5);
  S.hit.u = 1;
  return { n, vel };
}

/* ---------- per-tick engine update: every parameter is set from a measurement ---------- */
function updateEngine() {
  if (!A) return;
  const t = realNow(),
    c = A.ctx.currentTime,
    FX = motionFX();
  S.viewFX = FX;
  const sp = at(S.sun.t, S.sun.speed, t),
    de = at(S.sun.t, S.sun.density, t),
    bz = at(S.sun.mt, S.sun.bz, t),
    bt = at(S.sun.mt, S.sun.bt, t),
    kp = kpAt(t);
  if (Number.isFinite(sp)) {
    const pc = map(sp, 250, 900, 260, 4200) * (bz < -5 ? 0.6 : 1);
    A.pad.flt.frequency.setTargetAtTime(pc, c, 1.5);
    A.pad.flt3.frequency.setTargetAtTime(Math.min(16000, pc * 2), c, 1.5);
    A.pad.flt.Q.setTargetAtTime(map(de, 0, 25, 1, 6), c, 2); // density → resonance (was 1…9: dense wind made the pad whistle)
    A.pad.lfo.frequency.setTargetAtTime(map(Number.isFinite(bt) ? bt : 5, 0, 30, 0.04, 0.5), c, 2);
    // the pad is the bed everything else sits on, so it leads the drones in Ambient (+1.5 dB) and sits 4 dB up
    // in Pulse: under the full kit it was 19 dB below the drums, so the chords vanished and the beat played alone.
    // The kick still ducks it, which is the breathing you hear.
    A.pad.g.gain.setTargetAtTime(muted("s") ? 0 : map(de, 0, 20, 0.32, 0.55) * (S.style === "pulse" ? 1.6 : 1.2), c, 1);
  }
  const sc = scaleFor(kp),
    prog = CFG.prog === "kp" ? (kp >= 4 ? PROGS.minor : PROGS.classic) : PROGS[CFG.prog] || PROGS.classic;
  if (c - A.pad.lastChord > +CFG.chordEvery) {
    A.pad.lastChord = c;
    A.pad.chordIx = (A.pad.chordIx + 1) % prog.length;
    const ch = prog[A.pad.chordIx],
      vn = padVoicing(sc, ch);
    A.pad.voices.forEach((x) => x.o.frequency.setTargetAtTime(mtof(vn[x.v]), c, 0.12)); // a quick legato move; the old .9 s glide smeared every chord change into a seasick slide
    const bzDark = Number.isFinite(bz) && bz < -8;
    A.pad.voices.forEach((x) => x.vg.gain.setTargetAtTime(0.05 * (bzDark && x.v === 3 ? 1.4 : 1), c, 1));
    midiCC(CH("s"), 1, map(sp, 250, 900, 0, 127));
    midiCC(CH("s"), 2, map(de, 0, 30, 0, 127));
    midiCC(CH("s"), 3, map(bz, -20, 20, 0, 127));
    midiCC(CH("s"), 4, map(kp, 0, 9, 0, 127));
    const rn = degree(sc, ch[0], ROOT - 12);
    if (A.pad.rootNote) {
      midiOff(CH("s"), A.pad.rootNote);
      A.pad.rootNote = null;
    }
    if (!(ZN.has("s") && ZN.bus("s") < 0.02)) {
      midiOn(CH("s"), rn, 70);
      A.pad.rootNote = rn;
      pushNote(rn, "s", 60, +CFG.chordEvery * 0.9);
      S.hit.s = 0.6;
    }
  }
  const oc = viewOcean(t),
    oh = oc.h,
    op = oc.p;
  A.surf.g.gain.setTargetAtTime(muted("o") ? 0 : map(oh, 0, 6, 0.05, 0.42), c, 1);
  A.surf.lfo.frequency.setTargetAtTime(1 / Math.max(3, op), c, 1);
  A.surf.bp.frequency.setTargetAtTime(map(op, 4, 16, 1400, 380) * TM("oTone"), c, 2);
  A.surf.bp.Q.setTargetAtTime(+SN("oQ"), c, 0.2);
  A.surf.pg.gain.setTargetAtTime(0.6 * CFG.width, c, 0.2);
  const xf = xrayAt(t),
    lx = Number.isFinite(xf) ? Math.log10(xf) : -8;
  A.shim.g.gain.setTargetAtTime(muted("x") ? 0 : map(lx, -8, -4, 0.0, 0.16), c, 1.2);
  A.shim.f.frequency.setTargetAtTime(map(lx, -8, -4, 2000, 9000) * Math.pow(2, +SN("xOct") * 0.6), c, 2);
  A.shim.oscs.forEach((o, i) => {
    o.frequency.setTargetAtTime(mtof(ROOT + o._st), c, 0.3);
    o.detune.setTargetAtTime(1200 * SN("xOct") + [-3, 4, -2, 3][i], c, 0.2);
  }); // root +2 oct, +fifth… in the current key (same notes as before in D)
  PAN_KEYS.forEach((k) =>
    A.buses[k].gain.setTargetAtTime(muted(k) ? 0 : +CFG.vol[k] * focusBus(k, FX) * ZN.bus(k), c, 0.08),
  );
  A.mlp.frequency.setTargetAtTime(clamp(+CFG.mlp * FX.lpMul, 60, 20000), c, 0.06);
  A.hp.frequency.setTargetAtTime(Math.max(+CFG.hpf, FX.hp), c, 0.06);
  A.mpan.pan.setTargetAtTime(FX.pan, c, 0.12);
  A.dl.delayTime.setTargetAtTime(+CFG.dtime, c, 0.1);
  A.dr.delayTime.setTargetAtTime(+CFG.dtime, c, 0.1);
  A.fb.gain.setTargetAtTime(clamp(+CFG.dfb + FX.fb, 0, 0.82), c, 0.1);
  A.dly.gain.setTargetAtTime(0.3 + FX.dly, c, 0.08);
  const jv = viewJet(t);
  if (Number.isFinite(jv)) {
    // the wind sings in the key: each resonance sits on the scale note nearest its measured frequency, and
    // glides there as the jet speeds up or slows down. Same jet speed, same two notes. Q 4 and 6 (was 5 and 9) is
    // breathier: a whistle that narrow read as a test tone over the pad.
    A.wind.bp.frequency.setTargetAtTime(snapHz(map(jv, 60, 320, 280, 1500) * TM("wTone"), sc), c, 2);
    A.wind.bp2.frequency.setTargetAtTime(snapHz(map(jv, 60, 320, 600, 2600) * TM("wTone"), sc), c, 2);
    A.wind.bp.Q.setTargetAtTime(4 * SN("wQ"), c, 0.2);
    A.wind.bp2.Q.setTargetAtTime(6 * SN("wQ"), c, 0.2);
    A.wind.g.gain.setTargetAtTime(muted("w") ? 0 : map(jv, 60, 320, 0.08, 0.5), c, 1.5);
    A.wind.lfo.frequency.setTargetAtTime(map(jv, 60, 320, 0.05, 0.3), c, 2);
  }
  A.wind.pg.gain.setTargetAtTime(0.8 * CFG.width, c, 0.2);
  const tSt = viewTide(),
    tn = tSt ? tideNorm(tSt, t) : 0;
  const tO = 12 * SN("tOct");
  A.tide.o.frequency.setTargetAtTime(mtof(ROOT - 12 + tO), c, 0.5);
  A.tide.o2.frequency.setTargetAtTime(mtof(ROOT + tO), c, 0.5);
  if (A.tide.o.type !== SN("tWave")) A.tide.o.type = A.tide.o2.type = SN("tWave");
  A.tide.lp.frequency.setTargetAtTime(+SN("tLp"), c, 0.2);
  // the water level bends the drone ±20 cents (was ±50). Under an in-tune pad a quarter-tone bend beat about
  // twice a second against the root and read as out of tune; ±20 cents is a slow, warm sway you can still follow.
  A.tide.o.detune.setTargetAtTime(tn * 20, c, 1);
  A.tide.o2.detune.setTargetAtTime(tn * 20, c, 1);
  A.tide.g.gain.setTargetAtTime(
    muted("t")
      ? 0
      : (S.style === "pulse" ? 0.02 : 0.03) * ({ triangle: 0.85, square: 0.5, sawtooth: 0.55 }[SN("tWave")] || 1),
    c,
    1,
  );
  const mo = moon(t);
  A.revG.gain.setTargetAtTime(
    (CFG.rev >= 0 ? +CFG.rev : map(mo.illum, 0, 1, 0.38, 0.85)) + FX.rev,
    c,
    FX.rev > 0.02 ? 0.3 : 3,
  );
  // planet chord
  A.choir.out.gain.setTargetAtTime(muted("c") ? 0 : S.style === "pulse" ? 1.25 : 0.9, c, 1.5);
  A.choir.voices.forEach((v, i) => {
    const C = CITIES[i];
    v.g.gain.setTargetAtTime(0.03 * FOCUS.gain(C[1], C[2]) * ZN.w("c", C[1], C[2]), c, 0.15);
    v.p.pan.setTargetAtTime(W_(FOCUS.pan(C[1], C[2], clamp(C[2] / 180, -1, 1) * 0.8)), c, 0.15);
  });
  if (c - A.choir.last > 20 && S.temps.length) {
    A.choir.last = c;
    const steps = sc.length * 3;
    A.choir.voices.forEach((v, i) => {
      const T = tsAt(S.temps[i], t);
      if (!Number.isFinite(T)) return;
      if (ZN.w("c", S.temps[i].lat, S.temps[i].lon) < 0.02) {
        if (v.note) {
          midiOff(CH("c"), v.note);
          v.note = null;
        }
        return;
      }
      const n = degree(sc, Math.round(map(T, -30, 45, 0, steps - 1)), ROOT + 12 * CFG.coct);
      if (v.note) midiOff(CH("c"), v.note);
      v.o.frequency.setTargetAtTime(mtof(n), c, 0.35);
      v.note = n;
      midiOn(CH("c"), n, 60);
      pushNote(n, "c", 50, 6);
    });
    logEv(
      "Planet chord: " + S.temps.map((x) => `${x.name} ${Math.round(tsAt(x, t))}°`).join(", "),
      "c",
      null,
      chordTrace(t),
    );
    S.hit.c = 0.8;
  }
  // air: PM2.5 → haze on the chord + breathy bed; UV → brightness
  const air = viewAir(t);
  if (Number.isFinite(air.pm)) {
    const hz = map(air.pm, 5, 60, 0, 0.85);
    if (Math.abs(hz - A.choir.hazeAmt) > 0.04) {
      A.choir.haze.curve = driveCurve(hz);
      A.choir.hazeAmt = hz;
    }
    A.choir.hlp.frequency.setTargetAtTime(map(air.pm, 5, 80, 12000, 2600), c, 2);
    A.air.g.gain.setTargetAtTime(muted("a") ? 0 : map(air.pm, 0, 60, 0.02, 0.22), c, 2);
    A.air.f.frequency.setTargetAtTime(map(air.uv, 0, 10, 700, 5200) * TM("aTone"), c, 2);
    midiCC(CH("a"), 14, map(air.pm, 0, 100, 0, 127));
    midiCC(CH("a"), 15, map(air.uv, 0, 11, 0, 127));
  }
  // ISS
  if (S.iss) {
    const p = issAt(t);
    if (p) {
      const sp2 = sunPos(t),
        lit = sunElev(p.lat, p.lon, sp2) > -18;
      A.issV.o.frequency.setTargetAtTime(
        mtof(degree(sc, Math.round(map(p.lat, -52, 52, 0, sc.length * 2)), ROOT + 12)),
        c,
        0.4,
      );
      A.issV.g.gain.setTargetAtTime(
        muted("i") ? 0 : (lit ? 0.035 : 0.018) * FOCUS.gain(p.lat, p.lon) * ZN.w("i", p.lat, p.lon),
        c,
        0.3,
      );
      A.issV.p.pan.setTargetAtTime(W_(FOCUS.pan(p.lat, p.lon, clamp(p.lon / 180, -1, 1) * 0.85)), c, 0.15);
      midiCC(CH("i"), 16, map(p.lat, -52, 52, 0, 127));
      midiCC(CH("i"), 17, map(p.lon, -180, 180, 0, 127));
      S.cur.iss = p;
      S.cur.issLit = lit;
    }
  }
  // events: wildfire ember density, volcano drones, storm swirl
  const act = S.events.filter((e) => e.start <= t),
    fireL = act.filter((e) => e.kind === "fire"),
    volL = act.filter((e) => e.kind === "volcano"),
    stormL = act.filter((e) => e.kind === "storm"),
    fires = fireL.length,
    vols = volL.length,
    storms = stormL.length;
  const fireV = viewCount(fireL),
    volV = viewCount(volL),
    stormV = viewCount(stormL); // what you hear leans toward the ones facing you; MIDI keeps the raw counts
  A.ev.vo.forEach((v, i) => {
    v.g.gain.setTargetAtTime(i < vols ? 0.04 * clamp(volV - i, 0, 1) : 0, c, 2);
    v.o.frequency.setTargetAtTime(mtof(ROOT - 12 + 12 * SN("eOct") + [0, 7, 12, -5, 3, 10][i]), c, 1);
  });
  A.ev.hp.frequency.setTargetAtTime(+SN("eHp") * 0.25, c, 0.2);
  A.ev.lp.frequency.setTargetAtTime(Math.min(16000, +SN("eHp") * 2.5), c, 0.2);
  A.ev.vol.gain.setTargetAtTime(muted("e") ? 0 : 0.9, c, 1);
  A.ev.sg.gain.setTargetAtTime(muted("e") ? 0 : map(stormV, 0, 8, 0, 0.28), c, 2);
  A.ev.sl.frequency.setTargetAtTime(map(stormV, 0, 8, 0.05, 0.6), c, 2);
  if (!muted("e") && fires && fireV > 0.05) {
    const rate = clamp(fireV / 14, 0.3, 7),
      lv = 0.07 / Math.sqrt(Math.max(1, rate / 1.5));
    while (A.ev.nextCrackle < c + 0.15) {
      A.ev.nextCrackle = Math.max(A.ev.nextCrackle, c) + -Math.log(1 - Math.random()) / rate;
      ember(A.ev.nextCrackle, lv * (0.5 + Math.random() * 0.6), sc, A.ev.cr);
    }
  }
  midiCC(CH("e"), 20, map(fires, 0, 400, 0, 127));
  midiCC(CH("e"), 21, map(vols, 0, 20, 0, 127));
  midiCC(CH("e"), 22, map(storms, 0, 10, 0, 127));
  // magnetosphere
  const dst = dstAt(t),
    pf = protAt(t);
  A.mag.g.gain.setTargetAtTime(muted("g") ? 0 : map(-(Number.isFinite(dst) ? dst : 0), -10, 150, 0, 0.27), c, 2);
  A.mag.a.frequency.setTargetAtTime(mtof(ROOT), c, 1);
  A.mag.b.frequency.setTargetAtTime(
    mtof(ROOT) *
      (SN("gMode") === "fifth"
        ? 1.5
        : SN("gMode") === "octave"
          ? 2
          : -(dst || 0) < 30
            ? 2 // a quiet ring current (most days) rings an octave and a fifth, in key; storms bend it toward clang
            : map(-dst, 30, 200, 2, 2.618)),
    c,
    2,
  );
  if (!muted("g") && Number.isFinite(pf)) {
    const rate = clamp(map(Math.log10(pf), -1, 3, 0.15, 12), 0.15, 12);
    while (A.mag.nextGlit < c + 0.15) {
      A.mag.nextGlit = Math.max(A.mag.nextGlit, c) + -Math.log(1 - Math.random()) / rate;
      glitter(A.mag.nextGlit, degree(sc, 8 + Math.floor(Math.random() * 6), ROOT + 12 + 12 * SN("gOct")), 0.05);
    }
  }
  midiCC(CH("g"), 23, map(-(dst || 0), -20, 200, 0, 127));
  midiCC(CH("g"), 24, map(Math.log10(pf || 0.1), -1, 4, 0, 127));
  midiCC(CH("w"), 7, map(jv, 60, 320, 0, 127));
  midiCC(CH("t"), 8, map(tn, -1, 1, 0, 127));
  midiPB(CH("t"), tn);
  midiCC(CH("m"), 9, mo.illum * 127);
  midiCC(CH("o"), 5, map(oh, 0, 8, 0, 127));
  midiCC(CH("x"), 6, map(lx, -8, -4, 0, 127));
  Object.assign(S.cur, {
    sp,
    de,
    bz,
    bt,
    kp,
    oh,
    op,
    xf,
    jv,
    tn,
    mo,
    air,
    dst,
    pf,
    fires,
    vols,
    storms,
    act: act.length,
  });
}

/* ---------- Pulse: drums + bass. Groove + tempo source come from the genre (js/groove.js); hats from quake rate, ghosts from Kp ---------- */
/* Hats and cymbals: six detuned square waves at inharmonic ratios (the classic analog-machine metal), always
   running into one shared bus, plus a breath of noise. Each hit is just an envelope on that bus, so it costs nothing.
   The old hats were white noise through a 7.5 kHz high-pass: thin, fizzy, and the same "tss" every time. */
function metal() {
  if (A.metal) return A.metal;
  const { ctx } = A,
    m = ctx.createGain();
  m.gain.value = 0.16;
  [205.3, 304.4, 369.6, 522.7, 540, 800].forEach((f) => {
    const o = ctx.createOscillator();
    o.type = "square";
    o.frequency.value = f;
    o.connect(m);
    o.start();
  });
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 9000;
  bp.Q.value = 0.9;
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 6500;
  hp.Q.value = 0.7;
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 13000;
  lp.Q.value = 0.5;
  m.connect(bp);
  bp.connect(hp);
  hp.connect(lp);
  return (A.metal = lp);
}
function drum(kind, time, vel = 1) {
  const { ctx } = A;
  if (kind === "k") {
    const o = ctx.createOscillator(),
      g = ctx.createGain();
    const kt = Math.pow(2, +SN("rKick") / 12),
      kd = 0.38 * SN("rDec");
    // a faster pitch drop (70 ms, was 120) to a 48 Hz body: a tight thump that phones can still hear, not a long boom
    o.frequency.setValueAtTime(165 * kt, time);
    o.frequency.exponentialRampToValueAtTime(48 * kt, time + 0.07);
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(0.82 * vel, time + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.001, time + kd);
    g.gain.linearRampToValueAtTime(0, time + kd + 0.01);
    o.connect(g);
    g.connect(A.buses.r);
    o.start(time);
    o.stop(time + kd + 0.05);
    const ck = ctx.createBufferSource();
    ck.buffer = A.nb;
    const cg = ctx.createGain(),
      cf = ctx.createBiquadFilter();
    cf.type = "bandpass";
    cf.frequency.value = 3800;
    cf.Q.value = 0.8;
    cg.gain.setValueAtTime(0, time);
    cg.gain.linearRampToValueAtTime(0.2 * vel, time + 0.0008);
    cg.gain.exponentialRampToValueAtTime(0.001, time + 0.012);
    ck.connect(cf);
    cf.connect(cg);
    cg.connect(A.buses.r);
    ck.start(time, Math.random() * 3);
    ck.stop(time + 0.02);
    if (CFG.duck > 0) {
      const d = A.duck.gain;
      d.cancelScheduledValues(time);
      d.setTargetAtTime(1 - CFG.duck, time, 0.004);
      d.setTargetAtTime(1, time + 0.05, 0.11);
    }
  } else if (kind === "s") {
    // snare: a tuned two-mode drum body plus snappy noise (band-limited so it cracks instead of hissing)
    const n = ctx.createBufferSource();
    n.buffer = A.nb;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 900;
    hp.Q.value = 0.6;
    const bp = ctx.createBiquadFilter();
    bp.type = "peaking";
    bp.frequency.value = 4200;
    bp.Q.value = 0.9;
    bp.gain.value = 5;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 7500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(0.55 * vel, time + 0.0012);
    g.gain.setTargetAtTime(0.18 * vel, time + 0.0012, 0.018);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.2);
    n.connect(hp);
    hp.connect(bp);
    bp.connect(lp);
    lp.connect(g);
    g.connect(A.buses.r);
    n.start(time, Math.random() * 3);
    n.stop(time + 0.22);
    [
      [190, 150, 0.34, 0.11],
      [330, 280, 0.12, 0.06],
    ].forEach(([f0, f1, a, d]) => {
      const o = ctx.createOscillator(),
        og = ctx.createGain();
      o.type = "sine";
      o.frequency.setValueAtTime(f0, time);
      o.frequency.exponentialRampToValueAtTime(f1, time + 0.05);
      og.gain.setValueAtTime(0, time);
      og.gain.linearRampToValueAtTime(a * vel, time + 0.001);
      og.gain.exponentialRampToValueAtTime(0.001, time + d);
      o.connect(og);
      og.connect(A.buses.r);
      o.start(time);
      o.stop(time + d + 0.02);
    });
  } else {
    const op = kind === "o",
      g = ctx.createGain(),
      p = ctx.createStereoPanner();
    p.pan.value = W_(op ? -0.22 : 0.25); // open hats answer from the other side: the kit has some width instead of sitting in one spot
    g.gain.value = 0; // the metal runs all the time: the gate must be shut until the hit
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(0.23 * vel, time + 0.0008);
    g.gain.exponentialRampToValueAtTime(0.001, time + (op ? 0.26 : 0.045));
    g.gain.linearRampToValueAtTime(0, time + (op ? 0.27 : 0.05));
    metal().connect(g);
    g.connect(p);
    p.connect(A.buses.r);
    const n = ctx.createBufferSource();
    n.buffer = A.nb;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 8500;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0, time);
    ng.gain.linearRampToValueAtTime(0.065 * vel, time + 0.0008);
    ng.gain.exponentialRampToValueAtTime(0.001, time + (op ? 0.2 : 0.035));
    n.connect(hp);
    hp.connect(ng);
    ng.connect(p);
    n.start(time, Math.random() * 3);
    n.stop(time + 0.24);
    setTimeout(
      () => {
        try {
          A.metal.disconnect(g);
        } catch (_) {}
      },
      Math.max(0, (time - ctx.currentTime + 0.4) * 1000),
    );
  }
}
function bassNote(n, time, len, lv = 1) {
  const { ctx } = A,
    o = ctx.createOscillator(),
    o2 = ctx.createOscillator(),
    f = ctx.createBiquadFilter(),
    g = ctx.createGain();
  // body: a sine on the note itself. It used to be a square an octave BELOW the note (18-31 Hz for the default
  // bass line): too low for any speaker to play, but it still filled the limiter and pumped the whole mix.
  o.type = SN("rBass");
  o2.type = "sine";
  o.frequency.value = mtof(n);
  o2.frequency.value = mtof(n);
  const g2 = ctx.createGain();
  g2.gain.value = 0.32;
  f.type = "lowpass";
  f.Q.value = 3.2; // was 5: a rounder pluck, less of a squelch on every note
  f.frequency.setValueAtTime(900 * TM("rTone"), time);
  f.frequency.exponentialRampToValueAtTime(140 * TM("rTone"), time + len);
  const bp = 0.3 * lv * (SN("rBass") === "sine" ? 1.4 : 1);
  g.gain.setValueAtTime(0, time);
  g.gain.linearRampToValueAtTime(bp, time + 0.004);
  g.gain.exponentialRampToValueAtTime(0.001, time + len);
  g.gain.linearRampToValueAtTime(0, time + len + 0.02);
  o.connect(f);
  o2.connect(g2);
  g2.connect(f);
  f.connect(g);
  g.connect(A.buses.r);
  o.start(time);
  o2.start(time);
  o.stop(time + len + 0.05);
  o2.stop(time + len + 0.05);
}
let seq = { next: 0, step: 0, fill: false };
function curBPM() {
  const k = 1 + (S.viewFX ? S.viewFX.tempo : 0);
  if (+CFG.bpmLock > 0) return +CFG.bpmLock * k;
  tempoTick();
  return (TEMPO.bpm || (+CFG.bpmMin + +CFG.bpmMax) / 2) * k;
}
function schedulePulse() {
  if (!A || S.style !== "pulse" || !S.on) return;
  const c = A.ctx.currentTime,
    t = realNow();
  const bpm = curBPM(),
    st = 60 / bpm / 4,
    G = GROOVES[CFG.pattern] || GROOVES.four,
    TR = G.trim || 1,
    fx = wxFeel(t),
    sw = clamp(+CFG.swing + fx.swing, 0, 0.5);
  const hourAgo = t - 36e5,
    rate = S.quakes.filter((q) => q.time > hourAgo && q.time <= t).length,
    hatP = clamp(map(rate, 0, 20, 0.55, 1) * CFG.hats, 0, 1),
    extraP = clamp(map(rate, 5, 30, 0, 0.35) * CFG.hats, 0, 0.5);
  const tn = S.tides.length ? tideNorm(S.tides[0], t) : 0,
    kp = S.cur.kp || 2,
    sc = scaleFor(kp),
    ghost = kp >= 4 ? 0.18 : kp >= 3 ? 0.08 : 0;
  if (seq.next < c) seq.next = c + 0.05;
  while (seq.next < c + 0.15) {
    const s16 = seq.step % 16,
      hum = CFG.humanize * (Math.random() - 0.5) * 0.02,
      tm = seq.next + (s16 % 2 === 1 ? sw * st : 0) + hum;
    const fillNow = seq.fill && s16 >= 12,
      K = G.k[s16],
      Sn = G.s[s16],
      H = G.h[s16],
      B = G.b[s16];
    if (K === "x" || K === "g" || (fillNow && s16 % 2 === 0)) {
      const v = fillNow ? 0.8 : K === "g" ? 0.5 : 1;
      drum("k", tm, v * TR);
      midiNote(CH("d"), 36, Math.round(110 * v), 80);
      if (window.onKick) onKick(tm, v);
    }
    if (Sn === "x") {
      drum("s", tm, TR);
      midiNote(CH("d"), 38, 100, 80);
    } else if (Sn === "r") {
      drum("s", tm, 0.32);
      midiNote(CH("d"), 37, 70, 60);
    } else if (Sn === "g" || (ghost && Math.random() < ghost)) {
      drum("s", tm, 0.25);
      midiNote(CH("d"), 38, 35, 40);
    }
    // hats: the groove sets where, the last hour's quake count sets how many land; a busy hour adds extra 16ths
    if (H && H !== ".") {
      if (Math.random() < hatP) {
        const op = H === "o",
          v =
            (H === "-" ? 0.35 + Math.random() * 0.15 : 0.6 + Math.random() * 0.4) *
            (K === "x" ? 0.6 : 1) *
            (op ? 0.8 : 1);
        drum(op ? "o" : "h", tm, v * TR);
        midiNote(CH("d"), op ? 46 : 42, Math.round(v * 90), 40);
      }
    } else if (extraP && Math.random() < extraP) {
      drum("h", tm, 0.3);
      midiNote(CH("d"), 42, 40, 30);
    }
    // rain: a shaker on the 16ths, density = how much of the planet (or this spot) is raining
    if (fx.shake > 0 && Math.random() < fx.shake * (s16 % 2 ? 1 : 0.55)) {
      const v = 0.5 + Math.random() * 0.5;
      shaker(tm, v);
      midiNote(CH("d"), 82, Math.round(v * 80), 30);
    }
    if (B && B !== ".") {
      const i0 = Math.round(map(tn, -1, 1, 0, 4)),
        bn = degree(sc, B === "f" ? i0 + 2 : i0, ROOT - 24) + (B === "o" ? 12 : 0),
        len = st * (G.bl || 1.6);
      bassNote(bn, tm, len, (K === "x" ? 0.65 : 1) * TR); // bass under a kick is trimmed so the two never stack into the saturator
      midiNote(CH("b"), bn, 96, len * 900);
      pushNote(bn, "r", 90, len);
    }
    if (s16 === 15) seq.fill = false;
    seq.next += st;
    seq.step++;
  }
  S.bpm = bpm;
  S.qrate = rate;
  S.feel = fx;
}
/* ---------- Quakes ---------- */
function passQ(q) {
  if (q.mag < CFG.mmin) return false;
  if (ZN.w("q", q.lat, q.lon) < 0.02) return false;
  const R_ = REGIONS[CFG.region];
  if (!R_) return true;
  return R_.some(([a, b, c, d]) => q.lat >= a && q.lat <= b && q.lon >= c && q.lon <= d);
}
function velOf(m) {
  const x = clamp((m - 1) / 6, 0, 1),
    y = CFG.vcurve === "soft" ? Math.pow(x, 0.6) : CFG.vcurve === "hard" ? Math.pow(x, 1.7) : x;
  return Math.round(lerp(+CFG.velMin, +CFG.velMax, y));
}
function quakeNote(q) {
  const sc = scaleFor(kpAt(q.time)),
    steps = sc.length * 3;
  let i;
  if (CFG.qpitch === "lat") i = Math.round(map(q.lat, -60, 70, 0, steps - 1));
  else if (CFG.qpitch === "mag") i = Math.round(map(q.mag, 0, 7, 0, steps - 1));
  else i = Math.round(map(q.depth, 0, 700, steps - 1, 0));
  return { note: degree(sc, i, ROOT + 12 * CFG.qoct), step: i, steps, sc };
}
function quakePan(q) {
  return clamp(CFG.qpan === "lat" ? q.lat / 90 : q.lon / 180, -1, 1) * 0.85;
}
const QINST = {
  bell: { r: 2, r2: 1.4, idx: [1.5, 6], dec: 1, p: 4.007 },
  marimba: { r: 4, r2: 4, idx: [2, 4], dec: 0.35, p: 10 },
  glass: { r: 3.5, r2: 2.71, idx: [0.6, 2.5], dec: 1.6, p: 5.4 },
  gong: { r: 1.41, r2: 1.18, idx: [2, 7], dec: 1.9, p: 2.3 },
  pluck: { r: 1, r2: 1, idx: [3, 8], dec: 0.4, p: 3 },
};
/* VOICE_AT / MIDI_AT: when a quake is snapped to the Pulse grid, its sound and MIDI are scheduled on the audio clock at the exact step
   instead of waiting on a page timer, so it lands on the beat even on a busy phone. 0 = play now. */
let VOICE_AT = 0,
  MIDI_AT = 0;
function quakeVoice(q) {
  const { ctx } = A,
    c = Math.max(ctx.currentTime + 0.01, VOICE_AT || 0),
    { note } = quakeNote(q),
    I = QINST[CFG.inst.q] || QINST.bell;
  const vel = velOf(q.mag),
    fg = FOCUS.gain(q.lat, q.lon) * ZN.w("q", q.lat, q.lon),
    amp = Math.pow(vel / 127, 1.6) * 0.55 * fg,
    dec = (1.2 + q.mag * 0.9) * CFG.len * I.dec,
    f = mtof(note);
  const car = ctx.createOscillator(),
    mod = ctx.createOscillator(),
    mg = ctx.createGain(),
    eg = ctx.createGain(),
    lp = ctx.createBiquadFilter(),
    pan = ctx.createStereoPanner();
  if (CFG.inst.q === "pluck") car.type = "triangle";
  car.frequency.value = f;
  mod.frequency.value = f * (q.depth > 70 ? I.r2 : I.r);
  mg.gain.setValueAtTime(f * map(q.mag, 1, 7, I.idx[0], I.idx[1]), c);
  mg.gain.exponentialRampToValueAtTime(f * 0.02, c + dec * (CFG.inst.q === "pluck" ? 0.15 : 0.6));
  eg.gain.setValueAtTime(0, c);
  eg.gain.linearRampToValueAtTime(amp, c + 0.005);
  eg.gain.exponentialRampToValueAtTime(0.0005, c + dec);
  lp.type = "lowpass";
  lp.frequency.value = map(vel, 20, 127, 1800, 9000) * FOCUS.lpMul(q.lat, q.lon);
  pan.pan.value = W_(FOCUS.pan(q.lat, q.lon, quakePan(q)));
  mod.connect(mg);
  mg.connect(car.frequency);
  car.connect(eg);
  eg.connect(lp);
  lp.connect(pan);
  pan.connect(A.buses.q);
  pan.connect(A.dly);
  const wet = FOCUS.wet(q.lat, q.lon);
  if (wet > 0.01) {
    const wg = ctx.createGain();
    wg.gain.value = wet * 1.6;
    pan.connect(wg);
    wg.connect(A.rev);
  } // far side sits further back in the room
  const p2 = ctx.createOscillator(),
    p2g = ctx.createGain();
  p2.frequency.value = f * I.p;
  p2g.gain.setValueAtTime(amp * 0.12, c);
  p2g.gain.exponentialRampToValueAtTime(0.0001, c + dec * 0.35);
  p2.connect(p2g);
  p2g.connect(pan);
  [car, mod, p2].forEach((o) => {
    o.start(c);
    o.stop(c + dec + 0.1);
  });
  if (q.mag >= 4.5) {
    const s = ctx.createOscillator(),
      sg = ctx.createGain();
    s.type = "sine";
    s.frequency.setValueAtTime(mtof(ROOT - 12) * 2.2, c);
    s.frequency.exponentialRampToValueAtTime(mtof(ROOT - 12), c + 0.35);
    sg.gain.setValueAtTime(0, c);
    sg.gain.linearRampToValueAtTime(map(q.mag, 4.5, 8, 0.2, 0.34) * fg, c + 0.01);
    sg.gain.exponentialRampToValueAtTime(0.0005, c + 1.5 + q.mag * 0.4);
    s.connect(sg);
    sg.connect(A.buses.q);
    s.start(c);
    s.stop(c + 4 + q.mag);
    // rumble: band-limited 35-160 Hz. The old low-pass-only noise was mostly 5-30 Hz you can't hear, which
    // slammed the master compressor and ducked everything else for seconds after a big quake.
    const n = ctx.createBufferSource();
    n.buffer = A.nb;
    n.loop = true;
    const nf = ctx.createBiquadFilter(),
      nh = ctx.createBiquadFilter();
    nf.type = "lowpass";
    nf.frequency.value = 160;
    nh.type = "highpass";
    nh.frequency.value = 35;
    nh.Q.value = 0.6;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0, c);
    ng.gain.linearRampToValueAtTime(map(q.mag, 4.5, 8, 0.4, 0.7) * fg, c + 0.08);
    ng.gain.exponentialRampToValueAtTime(0.0005, c + q.mag * 0.9);
    n.connect(nh);
    nh.connect(nf);
    nf.connect(ng);
    ng.connect(A.buses.q);
    n.start(c, Math.random() * 3);
    n.stop(c + q.mag + 0.1);
    if (CFG.fills) seq.fill = true;
  }
  return { note, vel, dur: dec };
}
function flareBell(cls, f) {
  if (ZN.has("x") && ZN.bus("x") < 0.02) return; // zoned X-rays on the night side: no bell, no MIDI
  if (A && !muted("x")) {
    const { ctx } = A,
      c = ctx.currentTime;
    [0, 7, 12, 19].forEach((d, i) => {
      const o = ctx.createOscillator(),
        g = ctx.createGain(),
        p = ctx.createStereoPanner();
      o.type = SN("xBell");
      o.frequency.value = mtof(ROOT + 24 + d);
      p.pan.value = W_([-0.45, 0.45, -0.18, 0.18][i]);
      g.gain.setValueAtTime(0, c + i * 0.12);
      g.gain.linearRampToValueAtTime(0.065, c + i * 0.12 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0003, c + i * 0.12 + 5);
      g.gain.linearRampToValueAtTime(0, c + i * 0.12 + 5.05);
      o.connect(g);
      g.connect(p);
      p.connect(A.buses.x);
      p.connect(A.dly);
      o.start(c + i * 0.12);
      o.stop(c + 6);
    });
  }
  pushNote(ROOT + 24, "x", 100, 3);
  midiNote(CH("x"), ROOT + 24, 100, 1500);
  S.hit.x = 1;
  logEv(`Flare ${cls}`, "x", null, [
    ["Sensor", "GOES-East/West X-ray sensor, 0.1–0.8 nm"],
    ["Raw reading", `flux ${(f || 0).toExponential(2)} W/m²`],
    ["Formula", `flux crosses into class ${cls[0]} → bell swell\nlog10(flux) −8…−4 → shimmer level`],
    ["Sound + MIDI", `4 triangle bells, root +24\nMIDI ch ${CH("x")} note ${ROOT + 24}`],
    ["AI running", "none"],
  ]);
}

/* ================= MIDI out / in ================= */
let midi = null,
  out = null;
const MREC = [];
const lastCC = {};
async function initMIDI(ask) {
  if (!navigator.requestMIDIAccess) {
    $("midiState").textContent = IS_MOBILE
      ? ""
      : !window.isSecureContext
        ? "MIDI out needs the https:// address"
        : "MIDI out needs Chrome or Edge (Safari has no Web MIDI). Use Export → MIDI instead";
    return;
  }
  if (midi) return;
  /* Browsers ask the visitor for permission before a page may use MIDI. Pressing Play must not raise that prompt:
     only ask (ask=true) when someone reaches for MIDI: the MIDI menu, MIDI learn, MIDI clock or Play along.
     On Play, connect quietly if MIDI was already allowed. The apps answer through their own bridge, with no prompt. */
  if (!ask && !window.EMNative) {
    try {
      if ((await navigator.permissions.query({ name: "midi" })).state !== "granted") return;
    } catch (_) {
      return;
    }
  }
  try {
    midi = await navigator.requestMIDIAccess();
    fillPorts();
    midi.onstatechange = fillPorts;
  } catch (e) {
    $("midiState").textContent = "MIDI is blocked for this site in your browser settings";
  }
}
/* Runs on every plug and unplug. The port picked in the menu is remembered (midiWant): when it is unplugged the
   menu and the sending stop together, and when it comes back it is picked again on its own. */
let midiWant = { id: "", name: "" };
function fillPorts() {
  const s = $("midiOut"),
    v = s.value || midiWant.id;
  s.innerHTML = '<option value="">Off</option>';
  let live = 0;
  midi.outputs.forEach((o) => {
    if (o.state === "disconnected") return;
    live++;
    const op = document.createElement("option");
    op.value = o.id;
    op.textContent = o.name;
    s.appendChild(op);
  });
  s.value = v;
  if (s.value !== v) s.value = "";
  const was = out;
  out = s.value ? midi.outputs.get(s.value) || null : null;
  if (midiWant.id && !out && was) {
    clk.on = false;
    $("midiState").textContent = `${midiWant.name || "MIDI port"} unplugged. Sending resumes when it's back`;
  } else if (midiWant.id && out && !was) $("midiState").textContent = "sending MIDI";
  else if (!live) $("midiState").textContent = "no MIDI ports (see “Use it in your DAW”)";
  midi.inputs.forEach((i) => (i.onmidimessage = onMidiIn));
}
function tx(b, when) {
  if (out)
    try {
      out.send(b, when);
    } catch (_) {}
  if (S.on && MREC.length < 400000 && b[0] < 0xf0) MREC.push([when || performance.now(), b]);
}
function midiNote(ch, n, v, ms) {
  n = clamp(Math.round(n), 0, 127);
  const t0 = MIDI_AT > performance.now() ? MIDI_AT : 0;
  tx([0x90 + ch - 1, n, clamp(Math.round(v), 1, 127)], t0 || undefined);
  tx([0x80 + ch - 1, n, 0], (t0 || performance.now()) + ms);
}
function midiOn(ch, n, v) {
  tx([0x90 + ch - 1, n & 127, v]);
}
function midiOff(ch, n) {
  tx([0x80 + ch - 1, n & 127, 0]);
}
/* Let go of everything Earth MIDI is holding on the MIDI side: the pad's root note and the ten chord voices are
   long notes with no set length, so without this they rang on in the DAW or synth after Stop. Also sends
   "all notes off" on every channel in use, for anything a timed note-off hasn't reached yet. */
function midiRelease() {
  if (!A) return;
  if (A.pad && A.pad.rootNote) {
    midiOff(CH("s"), A.pad.rootNote);
    A.pad.rootNote = null;
  }
  if (A.choir)
    A.choir.voices.forEach((v) => {
      if (v.note) midiOff(CH("c"), v.note);
      v.note = null;
    });
  // start again from the top on the next Play, so the held notes come straight back
  if (A.pad) A.pad.lastChord = -99;
  if (A.choir) A.choir.last = -99;
  if (out)
    try {
      new Set([...Object.values(CFG.ch), 16]).forEach((ch) => out.send([0xb0 + ch - 1, 123, 0]));
    } catch (_) {}
}
function midiPB(ch, x) {
  if (!Number.isFinite(x)) return;
  const v = Math.round(8192 + clamp(x, -1, 1) * 8191 * 0.25);
  if (lastCC["pb" + ch] === v) return;
  lastCC["pb" + ch] = v;
  tx([0xe0 + ch - 1, v & 127, v >> 7]);
}
function midiCC(ch, cc, v) {
  if (!Number.isFinite(v)) return;
  const key = ch * 128 + cc,
    vv = Math.round(clamp(v, 0, 127));
  if (lastCC[key] === vv) return;
  lastCC[key] = vv;
  tx([0xb0 + ch - 1, cc, vv]);
}
// MIDI clock (24 ppqn) follows the planet's tempo so a DAW can slave to it
let clk = { next: 0, on: false };
function midiClock() {
  if (!out || !CFG.clock || !S.on) {
    if (clk.on && out) {
      out.send([0xfc]);
      clk.on = false;
    }
    return;
  }
  const now = performance.now();
  if (!clk.on) {
    out.send([0xfa]);
    clk.on = true;
    clk.next = now;
  }
  const iv = 60000 / curBPM() / 24;
  while (clk.next < now + 120) {
    out.send([0xf8], clk.next);
    clk.next += iv;
  }
}
// MIDI in: learn any knob to any control, and play along in the planet's live scale
let LEARN = { armed: null, on: false, map: {} };
try {
  LEARN.map = JSON.parse(localStorage.getItem("em5.learn") || "{}");
} catch (_) {}
if (!isObj(LEARN.map)) LEARN.map = {}; // a damaged saved value would make every incoming knob message throw
function saveLearn() {
  try {
    localStorage.setItem("em5.learn", JSON.stringify(LEARN.map));
  } catch (_) {}
}
function onMidiIn(e) {
  const [st, d1, d2] = e.data,
    typ = st & 0xf0;
  if (typ === 0xb0) {
    if (LEARN.on && LEARN.armed) {
      // one knob per slider: a new knob for a slider replaces the old one, so both don't fight over it
      for (const c of Object.keys(LEARN.map)) if (LEARN.map[c] === LEARN.armed) delete LEARN.map[c];
      LEARN.map[d1] = LEARN.armed;
      saveLearn();
      xs(`CC ${d1} → ${LEARN.armed}`);
      LEARN.armed = null;
      if (typeof renderPresets === "function") renderPresets(); // the new mapping shows in the list right away
      return;
    }
    const k = LEARN.map[d1];
    if (k) {
      const el = $("p_" + k.replace(".", "_"));
      if (el && el.type === "range") {
        el.value = +el.min + (d2 / 127) * (el.max - el.min);
        el.dispatchEvent(new Event("input"));
      } else if (typeof CONSOLE !== "undefined") CONSOLE.cc(k, d2 / 127);
    }
  } else if (typ === 0x90 && d2 > 0 && CFG.playAlong && A) {
    const sc = scaleFor((S.cur && S.cur.kp) || 2),
      pc = (((d1 - ROOT) % 12) + 12) % 12;
    // nearest note of the scale, counting the root an octave up too: a B with no B in the scale goes up to C,
    // not down to A
    let best = sc[0];
    [...sc, sc[0] + 12].forEach((s) => {
      if (Math.abs(s - pc) < Math.abs(best - pc)) best = s;
    });
    const n = d1 - pc + best;
    const fake = { mag: map(d2, 1, 127, 1, 7), depth: 0, lon: map(d1, 36, 96, -180, 180), lat: 0, time: realNow() };
    const r = quakeVoiceRaw(n, d2, fake);
    pushNote(n, "q", d2, r);
  }
}
function quakeVoiceRaw(note, vel, q) {
  if (!A) return 1;
  const { ctx } = A,
    c = ctx.currentTime + 0.005,
    I = QINST[CFG.inst.q] || QINST.bell,
    f = mtof(note),
    amp = Math.pow(vel / 127, 1.6) * 0.5,
    dec = 2.2 * CFG.len * I.dec;
  const car = ctx.createOscillator(),
    mod = ctx.createOscillator(),
    mg = ctx.createGain(),
    eg = ctx.createGain(),
    pan = ctx.createStereoPanner();
  car.frequency.value = f;
  mod.frequency.value = f * I.r;
  mg.gain.setValueAtTime((f * I.idx[1] * vel) / 127, c);
  mg.gain.exponentialRampToValueAtTime(f * 0.02, c + dec * 0.5);
  eg.gain.setValueAtTime(0, c);
  eg.gain.linearRampToValueAtTime(amp, c + 0.004);
  eg.gain.exponentialRampToValueAtTime(0.0005, c + dec);
  pan.pan.value = W_(clamp(q.lon / 180, -1, 1) * 0.7);
  mod.connect(mg);
  mg.connect(car.frequency);
  car.connect(eg);
  eg.connect(pan);
  pan.connect(A.buses.q);
  pan.connect(A.dly);
  car.start(c);
  mod.start(c);
  car.stop(c + dec + 0.1);
  mod.stop(c + dec + 0.1);
  return dec;
}
