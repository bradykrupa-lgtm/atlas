#!/bin/bash
# Runs Atlas in a virtual screen against local stand-ins and saves screenshots to $SHOTS.
set -e
cd "$(dirname "$0")/.."
export SHOTS=${SHOTS:-/tmp/shots}
rm -rf "$SHOTS" /tmp/atlas-test && mkdir -p "$SHOTS" /tmp/atlas-test/userdata/atlas-data
T=/tmp/atlas-test
cat > $T/userdata/atlas-data/config.json <<JSON
{"provider":"anthropic","anthropicKey":"plain:sk-ant-test-key-1234",
 "google":{"clientId":"test.apps.googleusercontent.com","clientSecret":"plain:x","refreshToken":"plain:r","email":"brady.krupa@gmail.com",
  "scopes":"openid email https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send"}}
JSON
mkdir -p "$T/home/Library/Application Support/Google/Chrome/Default" "$T/home/Library/Application Support/Google/Chrome/Profile 1"
cat > "$T/home/Library/Application Support/Google/Chrome/Local State" <<JSON
{"profile":{"info_cache":{"Default":{"name":"Brady","user_name":"brady.krupa@gmail.com","hosted_domain":"NO_HOSTED_DOMAIN"},
 "Profile 1":{"name":"School","user_name":"bkrupa@wiltonps.org","hosted_domain":"wiltonps.org"}}}}
JSON
cat > "$T/home/Library/Application Support/Google/Chrome/Default/Bookmarks" <<JSON
{"roots":{"bookmark_bar":{"type":"folder","name":"Bookmarks bar","children":[
 {"type":"url","name":"YouTube","url":"https://www.youtube.com/"},
 {"type":"folder","name":"PFY","children":[{"type":"url","name":"PFY admin","url":"https://programsforyou.com/admin"},{"type":"url","name":"Vercel","url":"https://vercel.com/dashboard"}]},
 {"type":"url","name":"Gmail","url":"https://mail.google.com/"}]},
 "other":{"type":"folder","children":[{"type":"url","name":"ESPN","url":"https://www.espn.com/"}]}}}
JSON
cp "$T/home/Library/Application Support/Google/Chrome/Default/Bookmarks" "$T/home/Library/Application Support/Google/Chrome/Profile 1/Bookmarks"
printf '||ads.doubleclick-test.invalid^\n||tracker-test.invalid^\n' > $T/filters.txt
mkdir -p $T/downloads

node test/mock.js & MOCK_PID=$!
sleep 0.5
unset NODE_OPTIONS
export ATLAS_TEST=1 ATLAS_USER_DATA=$T/userdata ANTHROPIC_BASE_URL=http://127.0.0.1:4999 \
  ATLAS_TEST_SEARCH=http://127.0.0.1:4999/search ATLAS_PFY_URL=http://127.0.0.1:4999/pfy \
  ATLAS_GOOGLE_TOKEN_URL=http://127.0.0.1:4999/token ATLAS_GOOGLE_CAL_BASE=http://127.0.0.1:4999/calendar/v3 \
  ATLAS_GOOGLE_GMAIL_BASE=http://127.0.0.1:4999/gmail/v1 ATLAS_UPDATE_URL=http://127.0.0.1:4999/atlas/latest.json \
  ATLAS_TEST_DOWNLOADS=$T/downloads ATLAS_APPLE_AI_BIN=$PWD/test/fake-apple-ai.js FAKE_APPLE_LOG=$T/apple.log \
  ATLAS_TEST_HOME=$T/home ATLAS_TEST_FILTERS=$T/filters.txt ATLAS_TEST_SCRIPT=test/run.js
xvfb-run -a -s "-screen 0 1440x920x24" node_modules/.bin/electron . --no-sandbox 2>&1 | grep -v "dbus\|Fontconfig\|gpu_\|viz_main\|ERROR:electron/shell/common/node_bindings" || true
kill $MOCK_PID 2>/dev/null || true
