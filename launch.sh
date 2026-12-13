#!/bin/sh
# Start Asthra if it isn't running, then open it in its own window.
# Used by "Asthra.app"; safe to run by hand too. Started this way, the server stops by itself
# about 10 minutes after the last Asthra window closes (see ASTHRA_IDLE_MIN).
DIR="$(cd "$(dirname "$0")" && pwd)"
URL="http://127.0.0.1:8765/"
up() { /usr/bin/curl -s -o /dev/null --max-time 1 "${URL}api/ping"; }

if ! up; then
  PY=""
  for c in /opt/homebrew/bin/python3 /usr/local/bin/python3 /usr/bin/python3; do
    [ -x "$c" ] && { PY="$c"; break; }
  done
  [ -n "$PY" ] || { echo "Python 3 not found" >&2; exit 1; }
  mkdir -p "$DIR/data"
  nohup "$PY" -u "$DIR/server.py" --no-open --idle-exit >> "$DIR/data/server.log" 2>&1 &
  i=0
  until up; do
    i=$((i + 1))
    [ "$i" -gt 50 ] && { echo "Server did not start; see $DIR/data/server.log" >&2; exit 1; }
    sleep 0.2
  done
fi

if [ -d "/Applications/Brave Browser.app" ]; then
  open -na "Brave Browser" --args --app="$URL"
elif [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --app="$URL"
else
  open "$URL"
fi
