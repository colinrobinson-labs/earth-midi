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
grep -v -e 'data-goatcounter=' -e 'http-equiv="Content-Security-Policy"' "$REPO/index.html" > "$DEST/index.html"
echo "Bundled site engine: $(ls "$DEST/js" | wc -l | tr -d ' ') scripts"
