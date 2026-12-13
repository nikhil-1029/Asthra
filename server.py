#!/usr/bin/env python3
"""Asthra: a local, distraction-free course player for YouTube playlists and videos.

Standard library only. Run:  python3 server.py   (then open http://127.0.0.1:8765)
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
DATA = Path(os.environ.get("ASTHRA_DATA", ROOT / "data"))
HOST = "127.0.0.1"
PORT = int(os.environ.get("ASTHRA_PORT", "8765"))
API = "https://www.googleapis.com/youtube/v3/"
DONE_FRACTION = 0.9  # a lesson counts as done at 90 % watched
IDLE_EXIT_MIN = float(os.environ.get("ASTHRA_IDLE_MIN", "10"))  # used with --idle-exit
last_activity = time.monotonic()  # updated on every request; open pages ping once a minute

# Player error codes that mean "this video can never play in an embed".
PERMANENT_PLAYER_ERRORS = {
    100: "Video was removed or made private",
    101: "Creator does not allow playback outside YouTube",
    150: "Creator does not allow playback outside YouTube",
}

MAX_WATCH_DELTA = 120  # most watch time one progress save may add (saves come every ~5 s)

SCHEMA = """
CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY,
  playlist_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  channel TEXT,
  thumbnail TEXT,
  tag TEXT NOT NULL DEFAULT 'Other',
  speed REAL NOT NULL DEFAULT 1.0,
  last_lesson_id INTEGER,
  last_watched_at REAL,
  created_at REAL NOT NULL,
  synced_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS lessons (
  id INTEGER PRIMARY KEY,
  course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  video_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  channel TEXT,
  duration_s INTEGER NOT NULL DEFAULT 0,
  api_available INTEGER NOT NULL DEFAULT 1,
  api_reason TEXT,
  player_error TEXT,
  in_playlist INTEGER NOT NULL DEFAULT 1,
  progress_s REAL NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  done_at REAL,
  last_watched_at REAL,
  UNIQUE(course_id, video_id)
);
CREATE INDEX IF NOT EXISTS lessons_course ON lessons(course_id, position);
CREATE TABLE IF NOT EXISTS watch_log (
  day TEXT NOT NULL,
  lesson_id INTEGER NOT NULL,
  tag TEXT NOT NULL,
  seconds REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (day, lesson_id)
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
"""


# --------------------------------------------------------------------------- storage

def db() -> sqlite3.Connection:
    conn = sqlite3.connect(DATA / "asthra.db", timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_storage() -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    conn = db()
    try:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.executescript(SCHEMA)
        migrate(conn)
    finally:
        conn.close()


def migrate(conn: sqlite3.Connection) -> None:
    """Bring a database made by an older version up to the current SCHEMA."""
    cols = {r[1] for r in conn.execute("PRAGMA table_info(lessons)")}
    if "done_at" not in cols:
        with conn:
            conn.execute("ALTER TABLE lessons ADD COLUMN done_at REAL")
            # Older versions did not record when a lesson was finished; the last time it was
            # watched is the closest known value.
            conn.execute("UPDATE lessons SET done_at = last_watched_at WHERE done = 1")


def load_api_key() -> str | None:
    env = os.environ.get("YT_API_KEY")
    if env:
        return env.strip()
    try:
        return json.loads((DATA / "config.json").read_text()).get("api_key") or None
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def save_api_key(key: str) -> None:
    path = DATA / "config.json"
    path.write_text(json.dumps({"api_key": key}))
    path.chmod(0o600)


# --------------------------------------------------------------------------- YouTube

class UserError(Exception):
    """An error whose message is safe and useful to show in the UI."""


VIDEO_PREFIX = "video:"  # courses.playlist_id holds "video:<id>" for a single-video course
_VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
_PLAYLIST_ID = re.compile(r"[A-Za-z0-9_-]{12,64}")


def _is_youtube_host(host: str) -> bool:
    return any(host == d or host.endswith("." + d) for d in ("youtube.com", "youtube-nocookie.com"))


def _check_playlist_id(pid: str) -> str:
    if pid.startswith("RD"):
        raise UserError("YouTube Mixes are generated on the fly and can't be imported. "
                        "Save the videos to a playlist of your own first.")
    if pid in ("WL", "LL", "LM"):
        raise UserError("Watch Later and Liked videos are private to your account. "
                        "Copy the videos into a public or unlisted playlist first.")
    return pid


def parse_source(text: str) -> tuple[str, str]:
    """Return ('playlist', id) or ('video', id) for a pasted link or bare id.

    A link with both a video and a playlist (watch?v=…&list=…) imports the playlist, unless the
    playlist can't be imported (a Mix, Watch Later, Liked): then it imports just the video.
    """
    text = (text or "").strip()
    if not text:
        raise UserError("Paste a YouTube playlist or video link.")
    if _VIDEO_ID.fullmatch(text):
        return "video", text
    if _PLAYLIST_ID.fullmatch(text):
        return "playlist", _check_playlist_id(text)
    url = urllib.parse.urlparse(text if "://" in text else "https://" + text)
    host = (url.hostname or "").lower()
    query = urllib.parse.parse_qs(url.query)
    pid = (query.get("list") or [""])[0]

    vid = ""
    segs = [p for p in url.path.split("/") if p]
    if host == "youtu.be" and segs:
        vid = segs[0]
    elif _is_youtube_host(host):
        vid = (query.get("v") or [""])[0]
        if not vid and len(segs) >= 2 and segs[0] in ("shorts", "embed", "live", "v", "e"):
            vid = segs[1]
    if not _VIDEO_ID.fullmatch(vid):
        vid = ""

    if pid:
        try:
            return "playlist", _check_playlist_id(pid)
        except UserError:
            if vid:
                return "video", vid
            raise
    if vid:
        return "video", vid
    raise UserError("That isn't a YouTube playlist or video link "
                    "(it should contain 'list=…', 'watch?v=…' or be a youtu.be link).")


_DURATION = re.compile(r"P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$")


def parse_duration(iso: str) -> int:
    m = _DURATION.match(iso or "")
    if not m:
        return 0
    d, h, mi, s = (int(x or 0) for x in m.groups())
    return ((d * 24 + h) * 60 + mi) * 60 + s


def _strip_tags(s: str) -> str:
    return re.sub(r"<[^>]+>", "", s or "")


def yt_get(endpoint: str, params: dict, key: str) -> dict:
    url = API + endpoint + "?" + urllib.parse.urlencode({**params, "key": key})
    try:
        with urllib.request.urlopen(url, timeout=20) as resp:
            return json.load(resp)
    except urllib.error.HTTPError as e:
        try:
            msg = _strip_tags(json.load(e)["error"]["message"])
        except Exception:
            msg = e.reason
        if e.code in (400, 403) and "key" in str(msg).lower():
            msg += " Check the API key in Settings."
        raise UserError(f"YouTube API error ({e.code}): {msg}") from None
    except urllib.error.URLError as e:
        raise UserError(f"Could not reach the YouTube API: {e.reason}") from None


def _best_thumb(thumbs: dict) -> str | None:
    for size in ("medium", "high", "standard", "default"):
        if size in (thumbs or {}):
            return thumbs[size]["url"]
    return None


def fetch_playlist(playlist_id: str, key: str) -> dict:
    """Return {'title', 'channel', 'thumbnail', 'lessons': [...]} in playlist order."""
    meta = yt_get("playlists", {"part": "snippet", "id": playlist_id}, key)
    if not meta.get("items"):
        raise UserError("Playlist not found. It must be public or unlisted.")
    snip = meta["items"][0]["snippet"]

    items, token = [], None
    while True:
        params = {"part": "snippet,contentDetails", "playlistId": playlist_id, "maxResults": 50}
        if token:
            params["pageToken"] = token
        page = yt_get("playlistItems", params, key)
        items.extend(page.get("items", []))
        token = page.get("nextPageToken")
        if not token:
            break

    order, titles, seen = [], {}, set()
    for it in items:
        vid = it.get("contentDetails", {}).get("videoId")
        if vid and vid not in seen:
            seen.add(vid)
            order.append(vid)
            titles[vid] = it.get("snippet", {})

    details = {}
    for i in range(0, len(order), 50):
        chunk = order[i:i + 50]
        res = yt_get("videos", {"part": "snippet,contentDetails,status", "id": ",".join(chunk),
                                "maxResults": 50}, key)
        details.update({v["id"]: v for v in res.get("items", [])})

    lessons = [_video_lesson(vid, details.get(vid), titles[vid].get("title")) for vid in order]

    return {"title": snip.get("title", "Untitled playlist"),
            "channel": snip.get("channelTitle"),
            "thumbnail": _best_thumb(snip.get("thumbnails")),
            "lessons": lessons}


def _video_lesson(vid: str, v: dict | None, fallback_title: str | None = None) -> dict:
    """Map a videos.list item (None if YouTube returned nothing) to a lesson dict."""
    if v is None:
        available, reason = False, "Video was deleted or made private"
        title, channel, duration = fallback_title or "Unavailable video", None, 0
    else:
        title = v["snippet"]["title"]
        channel = v["snippet"].get("channelTitle")
        duration = parse_duration(v.get("contentDetails", {}).get("duration"))
        status = v.get("status", {})
        live = v["snippet"].get("liveBroadcastContent", "none")
        if status.get("privacyStatus") == "private":
            available, reason = False, "Video is private"
        elif status.get("embeddable") is False:
            available, reason = False, "Creator does not allow playback outside YouTube"
        elif live in ("live", "upcoming"):
            available, reason = False, "Live or upcoming stream"
        else:
            available, reason = True, None
    return {"video_id": vid, "title": title, "channel": channel,
            "duration_s": duration, "api_available": available, "api_reason": reason}


def fetch_video(video_id: str, key: str) -> dict:
    """Return a single video in the same shape as fetch_playlist (one lesson)."""
    res = yt_get("videos", {"part": "snippet,contentDetails,status", "id": video_id}, key)
    items = res.get("items") or []
    if not items:
        raise UserError("Video not found. It must be public or unlisted.")
    v = items[0]
    return {"title": v["snippet"].get("title", "Untitled video"),
            "channel": v["snippet"].get("channelTitle"),
            "thumbnail": _best_thumb(v["snippet"].get("thumbnails")),
            "lessons": [_video_lesson(video_id, v)]}


def fetch_source(source: str, key: str) -> dict:
    """source is a course's playlist_id column: a playlist id, or VIDEO_PREFIX + video id."""
    if source.startswith(VIDEO_PREFIX):
        return fetch_video(source[len(VIDEO_PREFIX):], key)
    return fetch_playlist(source, key)


# --------------------------------------------------------------------------- domain logic

def lesson_view(row: sqlite3.Row) -> dict:
    d = dict(row)
    d["available"] = bool(d["api_available"]) and not d["player_error"]
    d["unavailable_reason"] = d["player_error"] or d["api_reason"]
    d["done"] = bool(d["done"])
    return d


def course_lessons(conn, course_id: int) -> list[dict]:
    rows = conn.execute("SELECT * FROM lessons WHERE course_id = ? AND in_playlist = 1 "
                        "ORDER BY position", (course_id,)).fetchall()
    return [lesson_view(r) for r in rows]


def resume_lesson_id(course: dict, lessons: list[dict]) -> int | None:
    playable = [l for l in lessons if l["available"]]
    idx = next((i for i, l in enumerate(playable) if l["id"] == course["last_lesson_id"]), None)
    if idx is not None:
        for l in playable[idx:]:
            if not l["done"]:
                return l["id"]
    return next((l["id"] for l in playable if not l["done"]), None)


def course_summary(conn, row: sqlite3.Row, lessons: list[dict] | None = None) -> dict:
    c = dict(row)
    c["kind"] = "video" if c["playlist_id"].startswith(VIDEO_PREFIX) else "playlist"
    lessons = lessons if lessons is not None else course_lessons(conn, c["id"])
    playable = [l for l in lessons if l["available"]]
    total_s = sum(l["duration_s"] for l in playable)
    watched_s = sum(l["duration_s"] if l["done"] else min(l["progress_s"], l["duration_s"])
                    for l in playable)
    c.update({
        "lesson_count": len(playable),
        "unavailable_count": len(lessons) - len(playable),
        "done_count": sum(1 for l in playable if l["done"]),
        "total_s": total_s,
        "watched_s": watched_s,
        "percent": round(100 * watched_s / total_s) if total_s else 0,
        "resume_lesson_id": resume_lesson_id(c, lessons),
    })
    all_done = bool(playable) and c["done_count"] == len(playable)
    c["finished_at"] = max((l["done_at"] or 0) for l in playable) or None if all_done else None
    c["time_spent_s"] = conn.execute(
        "SELECT COALESCE(SUM(w.seconds), 0) FROM watch_log w JOIN lessons l ON l.id = w.lesson_id "
        "WHERE l.course_id = ?", (c["id"],)).fetchone()[0]
    if c["kind"] == "video" and lessons:
        v = lessons[0]
        c.update({"video_id": v["video_id"], "video_lesson_id": v["id"],
                  "done": v["done"], "done_at": v["done_at"]})
    return c


def import_course(conn, url: str, tag: str, key: str) -> int:
    kind, sid = parse_source(url)
    pid = sid if kind == "playlist" else VIDEO_PREFIX + sid
    existing = conn.execute("SELECT id FROM courses WHERE playlist_id = ?", (pid,)).fetchone()
    if existing:
        raise UserError(f"This {kind} is already in your library.")
    pl = fetch_source(pid, key)
    if not pl["lessons"]:
        raise UserError("That playlist is empty.")
    if kind == "video" and not pl["lessons"][0]["api_available"]:
        raise UserError(f"This video can't play in Asthra: {pl['lessons'][0]['api_reason']}.")
    now = time.time()
    cur = conn.execute(
        "INSERT INTO courses (playlist_id, title, channel, thumbnail, tag, created_at, synced_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        (pid, pl["title"], pl["channel"], pl["thumbnail"], clean_tag(tag), now, now))
    course_id = cur.lastrowid
    for pos, l in enumerate(pl["lessons"]):
        conn.execute(
            "INSERT INTO lessons (course_id, video_id, position, title, channel, duration_s, "
            "api_available, api_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (course_id, l["video_id"], pos, l["title"], l["channel"], l["duration_s"],
             int(l["api_available"]), l["api_reason"]))
    return course_id


def sync_course(conn, course_id: int, key: str) -> dict:
    course = conn.execute("SELECT * FROM courses WHERE id = ?", (course_id,)).fetchone()
    if not course:
        raise UserError("Course not found.")
    pl = fetch_source(course["playlist_id"], key)
    existing = {r["video_id"]: r for r in
                conn.execute("SELECT * FROM lessons WHERE course_id = ?", (course_id,))}
    fetched = {l["video_id"] for l in pl["lessons"]}
    added = 0
    for pos, l in enumerate(pl["lessons"]):
        if l["video_id"] in existing:
            conn.execute(
                "UPDATE lessons SET position = ?, title = ?, channel = ?, "
                "duration_s = CASE WHEN ? > 0 THEN ? ELSE duration_s END, "
                "api_available = ?, api_reason = ?, in_playlist = 1 WHERE id = ?",
                (pos, l["title"], l["channel"], l["duration_s"], l["duration_s"],
                 int(l["api_available"]), l["api_reason"], existing[l["video_id"]]["id"]))
        else:
            added += 1
            conn.execute(
                "INSERT INTO lessons (course_id, video_id, position, title, channel, duration_s, "
                "api_available, api_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (course_id, l["video_id"], pos, l["title"], l["channel"], l["duration_s"],
                 int(l["api_available"]), l["api_reason"]))
    removed = 0
    for vid, row in existing.items():
        if vid not in fetched and row["in_playlist"]:
            removed += 1
            conn.execute("UPDATE lessons SET in_playlist = 0 WHERE id = ?", (row["id"],))
    conn.execute("UPDATE courses SET title = ?, channel = ?, thumbnail = ?, synced_at = ? "
                 "WHERE id = ?", (pl["title"], pl["channel"], pl["thumbnail"] or course["thumbnail"],
                                  time.time(), course_id))
    return {"added": added, "removed": removed}


def clean_tag(tag) -> str:
    tag = re.sub(r"\s+", " ", str(tag or "")).strip()[:40]
    return tag or "Other"


def save_progress(conn, lesson_id: int, position: float, duration: float | None,
                  watched: float = 0) -> dict:
    row = conn.execute("SELECT * FROM lessons WHERE id = ?", (lesson_id,)).fetchone()
    if not row:
        raise UserError("Lesson not found.")
    dur = row["duration_s"]
    if duration and duration > 0 and not dur:
        dur = int(duration)
    position = max(0.0, float(position))
    done = bool(row["done"]) or (dur > 0 and position >= DONE_FRACTION * dur)
    now = time.time()
    conn.execute("UPDATE lessons SET progress_s = ?, duration_s = ?, done = ?, last_watched_at = ?, "
                 "done_at = CASE WHEN ? THEN COALESCE(done_at, ?) END WHERE id = ?",
                 (position, dur, int(done), now, int(done), now, lesson_id))
    course = conn.execute("SELECT tag FROM courses WHERE id = ?", (row["course_id"],)).fetchone()
    conn.execute("UPDATE courses SET last_lesson_id = ?, last_watched_at = ? WHERE id = ?",
                 (lesson_id, now, row["course_id"]))
    try:
        watched = min(max(float(watched), 0.0), MAX_WATCH_DELTA)
    except (TypeError, ValueError):
        watched = 0.0
    if watched > 0:
        # Time actually spent watching, kept per local day and lesson for the Tracker page.
        conn.execute("INSERT INTO watch_log (day, lesson_id, tag, seconds) VALUES (?, ?, ?, ?) "
                     "ON CONFLICT(day, lesson_id) DO UPDATE SET seconds = seconds + excluded.seconds, "
                     "tag = excluded.tag",
                     (time.strftime("%Y-%m-%d", time.localtime(now)), lesson_id, course["tag"], watched))
    return {"done": done}


DEFAULT_GOAL_MIN = 30
FREEZE_EVERY = 7   # a streak freeze is earned for every 7 goal days in a row
MAX_FREEZES = 2


def get_goal(conn) -> int:
    row = conn.execute("SELECT value FROM settings WHERE key = 'daily_goal_min'").fetchone()
    return int(row["value"]) if row else DEFAULT_GOAL_MIN


def set_goal(conn, minutes) -> int:
    try:
        minutes = int(minutes)
    except (TypeError, ValueError):
        raise UserError("The goal must be a whole number of minutes.")
    if not 1 <= minutes <= 600:
        raise UserError("The goal must be between 1 and 600 minutes.")
    conn.execute("INSERT INTO settings (key, value) VALUES ('daily_goal_min', ?) "
                 "ON CONFLICT(key) DO UPDATE SET value = excluded.value", (str(minutes),))
    return minutes


def goal_streak(seconds_by_day: dict[str, float], goal_min: int, today: str) -> dict:
    """Streak of days that reached the goal. A missed day is bridged by a freeze when one is
    banked (one earned per FREEZE_EVERY goal days, at most MAX_FREEZES); otherwise the streak
    resets. Today never breaks the streak, it may still be reached."""
    import datetime as dt
    need = goal_min * 60
    if not seconds_by_day:
        return {"current": 0, "best": 0, "freezes": 0, "frozen_days": []}
    day = dt.date.fromisoformat(min(seconds_by_day))
    end = dt.date.fromisoformat(today)
    streak = best = freezes = 0
    frozen: list[str] = []
    while day <= end:
        key = day.isoformat()
        if seconds_by_day.get(key, 0) >= need:
            streak += 1
            best = max(best, streak)
            if streak % FREEZE_EVERY == 0:
                freezes = min(MAX_FREEZES, freezes + 1)
        elif day < end:
            if streak > 0 and freezes > 0:
                freezes -= 1
                frozen.append(key)
            else:
                streak = 0
        day += dt.timedelta(days=1)
    return {"current": streak, "best": best, "freezes": freezes, "frozen_days": frozen}


def tracker_stats(conn) -> dict:
    """Per-day watch time (with a per-topic split) and lessons finished, for the Tracker page."""
    days: dict[str, dict] = {}
    for r in conn.execute("SELECT day, tag, SUM(seconds) AS s FROM watch_log GROUP BY day, tag"):
        d = days.setdefault(r["day"], {"day": r["day"], "seconds": 0, "tags": {}, "done": 0})
        d["seconds"] += r["s"]
        d["tags"][r["tag"]] = d["tags"].get(r["tag"], 0) + r["s"]
    for r in conn.execute("SELECT strftime('%Y-%m-%d', done_at, 'unixepoch', 'localtime') AS day, "
                          "COUNT(*) AS n FROM lessons WHERE done = 1 AND done_at IS NOT NULL GROUP BY day"):
        d = days.setdefault(r["day"], {"day": r["day"], "seconds": 0, "tags": {}, "done": 0})
        d["done"] = r["n"]
    first = conn.execute("SELECT MIN(day) AS d FROM watch_log").fetchone()["d"]
    today = time.strftime("%Y-%m-%d")
    goal = get_goal(conn)
    streak = goal_streak({k: v["seconds"] for k, v in days.items()}, goal, today)
    return {"days": sorted(days.values(), key=lambda d: d["day"]), "tracking_since": first,
            "today": today, "goal_min": goal, "streak": streak}


# --------------------------------------------------------------------------- HTTP

CONTENT_TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
                 ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
                 ".ico": "image/x-icon"}

# Only our own code plus the official YouTube player may run or be framed.
CSP = ("default-src 'self'; "
       "script-src 'self' https://www.youtube.com https://s.ytimg.com; "
       "frame-src https://www.youtube.com https://www.youtube-nocookie.com; "
       "img-src 'self' data: https://i.ytimg.com https://*.ytimg.com https://yt3.ggpht.com; "
       "style-src 'self' 'unsafe-inline'; connect-src 'self'")


class Handler(BaseHTTPRequestHandler):
    server_version = "Asthra/1.0"

    def log_request(self, code="-", size="-"):  # keep the terminal quiet except for errors
        if str(getattr(code, "value", code)).startswith(("4", "5")):
            super().log_request(code, size)

    # ---- helpers
    def _send(self, status: int, body: bytes, ctype: str, extra: dict | None = None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, data, status: int = 200):
        self._send(status, json.dumps(data).encode(), "application/json")

    def _body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        try:
            return json.loads(self.rfile.read(length))
        except json.JSONDecodeError:
            raise UserError("Malformed request.")

    def _same_origin(self) -> bool:
        origin = self.headers.get("Origin")
        return origin is None or origin in (f"http://{HOST}:{PORT}", f"http://localhost:{PORT}")

    # ---- dispatch
    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path.startswith("/api/"):
            return self._api("GET", path)
        self._static(path)

    def do_POST(self):
        self._api("POST", urllib.parse.urlparse(self.path).path)

    def do_PATCH(self):
        self._api("PATCH", urllib.parse.urlparse(self.path).path)

    def do_DELETE(self):
        self._api("DELETE", urllib.parse.urlparse(self.path).path)

    def handle_one_request(self):
        global last_activity
        last_activity = time.monotonic()
        super().handle_one_request()

    def _static(self, path: str):
        rel = "index.html" if path in ("", "/") else path.lstrip("/")
        target = (STATIC / rel).resolve()
        if STATIC.resolve() not in target.parents or not target.is_file():
            return self._send(404, b"Not found", "text/plain")
        self._send(200, target.read_bytes(),
                   CONTENT_TYPES.get(target.suffix, "application/octet-stream"))

    def _api(self, method: str, path: str):
        if method != "GET" and not self._same_origin():
            return self._json({"error": "Cross-origin request refused."}, 403)
        try:
            conn = db()
            try:
                with conn:  # commits on success, rolls back on error
                    result = self._route(conn, method, path)
            finally:
                conn.close()
            if result is None:
                return self._json({"error": "Not found"}, 404)
            self._json(result)
        except UserError as e:
            self._json({"error": str(e)}, 400)
        except Exception as e:  # pragma: no cover - last-resort guard
            self.log_error("Unhandled error: %r", e)
            self._json({"error": "Unexpected server error. See the terminal for details."}, 500)

    def _route(self, conn, method: str, path: str):
        parts = path.strip("/").split("/")[1:]  # drop "api"

        if parts == ["ping"] and method == "GET":
            return {"ok": True}

        if parts == ["stats"] and method == "GET":
            return tracker_stats(conn)

        if parts == ["goal"] and method == "POST":
            return {"goal_min": set_goal(conn, self._body().get("minutes"))}

        if parts == ["config"]:
            if method == "GET":
                return {"has_key": bool(load_api_key()),
                        "key_from_env": bool(os.environ.get("YT_API_KEY"))}
            if method == "POST":
                key = str(self._body().get("api_key", "")).strip()
                if not re.fullmatch(r"[A-Za-z0-9_-]{20,100}", key):
                    raise UserError("That doesn't look like a Google API key.")
                yt_get("videos", {"part": "id", "id": "dQw4w9WgXcQ"}, key)  # validates the key
                save_api_key(key)
                return {"has_key": True}

        if parts == ["courses"]:
            if method == "GET":
                rows = conn.execute("SELECT * FROM courses ORDER BY "
                                    "COALESCE(last_watched_at, created_at) DESC").fetchall()
                return {"courses": [course_summary(conn, r) for r in rows]}
            if method == "POST":
                key = load_api_key()
                if not key:
                    raise UserError("Add your YouTube API key in Settings first.")
                body = self._body()
                return {"id": import_course(conn, body.get("url", ""), body.get("tag"), key)}

        if len(parts) >= 2 and parts[0] == "courses" and parts[1].isdigit():
            cid = int(parts[1])
            row = conn.execute("SELECT * FROM courses WHERE id = ?", (cid,)).fetchone()
            if not row:
                return None
            if len(parts) == 2 and method == "GET":
                lessons = course_lessons(conn, cid)
                return {"course": course_summary(conn, row, lessons), "lessons": lessons}
            if len(parts) == 2 and method == "PATCH":
                body = self._body()
                if "tag" in body:
                    conn.execute("UPDATE courses SET tag = ? WHERE id = ?", (clean_tag(body["tag"]), cid))
                if "speed" in body:
                    speed = float(body["speed"])
                    if not 0.25 <= speed <= 4:
                        raise UserError("Speed out of range.")
                    conn.execute("UPDATE courses SET speed = ? WHERE id = ?", (speed, cid))
                return {"ok": True}
            if len(parts) == 2 and method == "DELETE":
                conn.execute("DELETE FROM courses WHERE id = ?", (cid,))
                return {"ok": True}
            if parts[2:] == ["sync"] and method == "POST":
                key = load_api_key()
                if not key:
                    raise UserError("Add your YouTube API key in Settings first.")
                return sync_course(conn, cid, key)

        if len(parts) == 3 and parts[0] == "lessons" and parts[1].isdigit() and method == "POST":
            lid = int(parts[1])
            if not conn.execute("SELECT 1 FROM lessons WHERE id = ?", (lid,)).fetchone():
                return None
            body = self._body()
            if parts[2] == "progress":
                return save_progress(conn, lid, body.get("position", 0), body.get("duration"),
                                     body.get("watched", 0))
            if parts[2] == "done":
                done = bool(body.get("done"))
                # Un-marking resets the position, or the next progress save would re-mark it.
                conn.execute("UPDATE lessons SET done = ?, progress_s = CASE WHEN ? THEN progress_s "
                             "ELSE 0 END, done_at = CASE WHEN ? THEN COALESCE(done_at, ?) END "
                             "WHERE id = ?", (int(done), int(done), int(done), time.time(), lid))
                return {"done": done}
            if parts[2] == "player-error":
                code = int(body.get("code", 0))
                if code in PERMANENT_PLAYER_ERRORS:
                    conn.execute("UPDATE lessons SET player_error = ? WHERE id = ?",
                                 (PERMANENT_PLAYER_ERRORS[code], lid))
                    return {"unavailable": True, "reason": PERMANENT_PLAYER_ERRORS[code]}
                return {"unavailable": False}
            if parts[2] == "retry":
                conn.execute("UPDATE lessons SET player_error = NULL WHERE id = ?", (lid,))
                return {"ok": True}
        return None


def _exit_when_idle(server) -> None:
    while True:
        time.sleep(15)
        if time.monotonic() - last_activity > IDLE_EXIT_MIN * 60:
            print("No Asthra window open for a while; stopping.", flush=True)
            server.shutdown()
            return


def main() -> None:
    init_storage()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    url = f"http://{HOST}:{PORT}/"
    print(f"Asthra running at {url}  (Ctrl+C to stop)")
    if "--idle-exit" in sys.argv:
        threading.Thread(target=_exit_when_idle, args=(server,), daemon=True).start()
        print(f"Will stop after {IDLE_EXIT_MIN:g} min with no Asthra window open.")
    if "--no-open" not in sys.argv:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
