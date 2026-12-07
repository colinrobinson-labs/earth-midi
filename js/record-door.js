/* Earth MIDI · Record's door. js/record.js (video and audio capture, the review and share sheet) loads the first
   time Record is pressed; see js/lazy.js. This file is what the page needs from it at load: the Record buttons
   answer, and the sheet and the recording pill hold their places in the page, empty and hidden, until
   record.js fills them in. */
"use strict";
{
  const sheet = document.createElement("div");
  sheet.id = "recSheet";
  sheet.className = "rsheet";
  sheet.hidden = true;
  document.body.appendChild(sheet);
  const pill = document.createElement("div");
  pill.id = "recPill";
  pill.className = "rpill";
  pill.hidden = true;
  pill.setAttribute("role", "status");
  document.body.appendChild(pill);

  // record.js puts its own handler on each of these buttons; until it has, a press fetches it and then presses again
  let busy = false;
  const door = (b) => {
    if (!b) return;
    const first = () => {
      if (busy) return;
      busy = true;
      LAZY.load("record").then((ok) => {
        busy = false;
        if (ok && b.onclick !== first) b.onclick();
      });
    };
    b.onclick = first;
  };
  door($("bRecord")); // the button is in index.html, so the bar doesn't jump when this file loads
  const m = $("mRec");
  if (m) {
    m.innerHTML = "<b>●</b>Record";
    m.setAttribute("aria-label", "Record video or audio");
  }
  door(m);
  // Export panel shortcuts open the sheet pre-set
  door($("bVid"));
  door($("bAac"));
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !sheet.hidden && window.EMRec) EMRec.close();
  });
  // the fonts the video frame is drawn with, ready before the first recording
  document.fonts &&
    document.fonts.load &&
    ["800 40px Archivo", "500 20px 'IBM Plex Mono'", "500 20px 'IBM Plex Sans'"].forEach((f) =>
      document.fonts.load(f).catch(() => {}),
    );
}
