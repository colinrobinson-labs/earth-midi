#!/bin/sh
# Xcode build phase: bundle the site's engine (index.html + js/ + icons) into the app as Web/.
# The app always ships the same sound engine as earthmidi.com at the commit it was built from.
set -e
REPO="${SRCROOT}/../.."
DEST="${TARGET_BUILD_DIR}/${UNLOCALIZED_RESOURCES_FOLDER_PATH}/Web"
rm -rf "$DEST"
mkdir -p "$DEST/js"
cp "$REPO"/js/*.js "$DEST/js/"
# self-hosted fonts, styles and libraries, so the app needs no CDN or Google Fonts
for d in css fonts vendor; do if [ -d "$REPO/$d" ]; then cp -R "$REPO/$d" "$DEST/"; fi; done
# the visit counter's script file stays out of the app too
rm -f "$DEST"/vendor/goatcounter*.js
for f in icon.svg apple-touch-icon.png og.png; do [ -f "$REPO/$f" ] && cp "$REPO/$f" "$DEST/"; done
# No visit counter inside the app: drop only the GoatCounter script tag, and the web CSP meta
# (the app serves the page from its own earthmidi:// scheme). Everything else stays as on the site.
# The footer's privacy line is rewritten for the app: nothing is counted, and fonts and code are bundled.
grep -v -e 'data-goatcounter=' -e 'http-equiv="Content-Security-Policy"' "$REPO/index.html" \
  | sed -e '/id="privacy"/s|Visits and a few button presses are counted anonymously with <a [^>]*>GoatCounter</a>, with no cookies and nothing that identifies you\.|Nothing you do in the app is counted or tracked.|' \
        -e '/id="privacy"/s|Your settings and presets stay in this browser\.|Your settings and presets stay on this device.|' \
        -e '/id="privacy"/s|Fonts and code are served from earthmidi\.com; your browser fetches|Fonts and code are bundled in the app; it fetches|' \
  > "$DEST/index.html"
if grep -qi goatcounter "$DEST/index.html"; then echo "error: GoatCounter text left in the app bundle" >&2; exit 1; fi
echo "Bundled site engine: $(ls "$DEST/js" | wc -l | tr -d ' ') scripts"
