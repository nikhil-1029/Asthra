"""End-to-end tests for the Asthra server, with the YouTube API faked.

Run:  python3 -m unittest discover -s tests
"""
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
TMP = tempfile.mkdtemp(prefix="asthra-test-")
os.environ["ASTHRA_DATA"] = TMP
os.environ["ASTHRA_PORT"] = "8799"
os.environ["YT_API_KEY"] = "test-key-not-real-0000000000"

import server  # noqa: E402

PLAYLIST = {
    "title": "Chess Openings",
    "channel": "Some Coach",
    "thumbnail": "https://i.ytimg.com/x.jpg",
    "lessons": [
        {"video_id": "aaaaaaaaaaa", "title": "Intro", "channel": "Some Coach", "duration_s": 600,
         "api_available": True, "api_reason": None},
        {"video_id": "bbbbbbbbbbb", "title": "Blocked", "channel": "Some Coach", "duration_s": 300,
         "api_available": False, "api_reason": "Creator does not allow playback outside YouTube"},
        {"video_id": "ccccccccccc", "title": "London System", "channel": "Some Coach", "duration_s": 1200,
         "api_available": True, "api_reason": None},
    ],
}
current_playlist = dict(PLAYLIST)
real_fetch_playlist = server.fetch_playlist
server.fetch_playlist = lambda pid, key: current_playlist  # never call the real API
real_fetch_video = server.fetch_video
current_video = {"title": "Rook Endgames", "channel": "Some Coach", "thumbnail": "https://i.ytimg.com/r.jpg",
                 "lessons": [{"video_id": "eeeeeeeeeee", "title": "Rook Endgames", "channel": "Some Coach",
                              "duration_s": 900, "api_available": True, "api_reason": None}]}
fetched_videos = []


def fake_fetch_video(vid, key):
    fetched_videos.append(vid)
    return current_video


server.fetch_video = fake_fetch_video

BASE = f"http://127.0.0.1:{server.PORT}/api"


def call(method, path, body=None, headers=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method,
                                 headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


class ParseTests(unittest.TestCase):
    def test_playlist_links(self):
        p = server.parse_source
        pl = ("playlist", "PLabc123def456")
        self.assertEqual(p("https://www.youtube.com/playlist?list=PLabc123def456"), pl)
        self.assertEqual(p("https://youtube.com/watch?v=xyzxyzxyz12&list=PLabc123def456&index=2"), pl)
        self.assertEqual(p("youtube.com/playlist?list=PLabc123def456"), pl)
        self.assertEqual(p("PLabc123def456"), pl)
        for bad in ("", "https://youtube.com/playlist?list=WL", "https://youtube.com/playlist?list=RDxyzxyzxyzxyz",
                    "https://example.com/watch?v=dQw4w9WgXcQ", "https://youtube.com/watch?v=short",
                    "https://youtube.com/@somechannel"):
            with self.assertRaises(server.UserError, msg=bad):
                p(bad)

    def test_video_links(self):
        p = server.parse_source
        v = ("video", "dQw4w9WgXcQ")
        for link in ("https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                     "https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
                     "youtube.com/watch?feature=share&v=dQw4w9WgXcQ",
                     "https://youtu.be/dQw4w9WgXcQ?si=abc",
                     "https://www.youtube.com/shorts/dQw4w9WgXcQ",
                     "https://www.youtube.com/embed/dQw4w9WgXcQ",
                     "https://www.youtube.com/live/dQw4w9WgXcQ?feature=share",
                     "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
                     "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
                     "dQw4w9WgXcQ",
                     # A Mix / Watch Later can't be imported, so the video in the link is used.
                     "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ&start_radio=1",
                     "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=WL&index=3"):
            self.assertEqual(p(link), v, link)

    def test_durations(self):
        d = server.parse_duration
        self.assertEqual(d("PT1H2M3S"), 3723)
        self.assertEqual(d("PT45S"), 45)
        self.assertEqual(d("P1DT1M"), 86460)
        self.assertEqual(d("P0D"), 0)
        self.assertEqual(d(""), 0)


class FetchPlaylistTests(unittest.TestCase):
    def test_shapes_from_youtube_api(self):
        def fake(endpoint, params, key):
            if endpoint == "playlists":
                return {"items": [{"snippet": {"title": "Finance 101", "channelTitle": "Prof",
                                               "thumbnails": {"medium": {"url": "https://i.ytimg.com/m.jpg"}}}}]}
            if endpoint == "playlistItems":
                ids = ["v1", "v2", "v3"] if "pageToken" not in params else ["v4", "v5", "v1"]
                page = {"items": [{"contentDetails": {"videoId": v}, "snippet": {"title": f"item {v}"}} for v in ids]}
                if "pageToken" not in params:
                    page["nextPageToken"] = "p2"
                return page
            if endpoint == "videos":
                def v(i, **status):
                    return {"id": i, "snippet": {"title": f"video {i}", "channelTitle": "Prof",
                                                 "liveBroadcastContent": status.pop("live", "none")},
                            "contentDetails": {"duration": "PT10M"},
                            "status": {"privacyStatus": "public", "embeddable": True, **status}}
                return {"items": [v("v1"), v("v2", embeddable=False), v("v4", privacyStatus="private"),
                                  v("v5", live="upcoming")]}  # v3 deleted
            raise AssertionError(endpoint)

        original = server.yt_get
        server.yt_get = fake
        try:
            pl = real_fetch_playlist("PLx", "k")
        finally:
            server.yt_get = original
        self.assertEqual(pl["title"], "Finance 101")
        got = [(l["video_id"], l["api_available"], l["duration_s"]) for l in pl["lessons"]]
        self.assertEqual(got, [("v1", True, 600), ("v2", False, 600), ("v3", False, 0),
                               ("v4", False, 600), ("v5", False, 600)])  # duplicate v1 dropped
        self.assertEqual(pl["lessons"][2]["title"], "item v3")


class FetchVideoTests(unittest.TestCase):
    def test_single_video(self):
        def fake(endpoint, params, key):
            self.assertEqual((endpoint, params["id"]), ("videos", "dQw4w9WgXcQ"))
            if fake.missing:
                return {"items": []}
            return {"items": [{"id": "dQw4w9WgXcQ",
                               "snippet": {"title": "One video", "channelTitle": "Prof", "liveBroadcastContent": "none",
                                           "thumbnails": {"high": {"url": "https://i.ytimg.com/h.jpg"}}},
                               "contentDetails": {"duration": "PT3M5S"},
                               "status": {"privacyStatus": "unlisted", "embeddable": True}}]}
        fake.missing = False
        original = server.yt_get
        server.yt_get = fake
        try:
            v = real_fetch_video("dQw4w9WgXcQ", "k")
            fake.missing = True
            with self.assertRaises(server.UserError):
                real_fetch_video("dQw4w9WgXcQ", "k")
        finally:
            server.yt_get = original
        self.assertEqual((v["title"], v["channel"], v["thumbnail"]), ("One video", "Prof", "https://i.ytimg.com/h.jpg"))
        self.assertEqual([(l["video_id"], l["duration_s"], l["api_available"]) for l in v["lessons"]],
                         [("dQw4w9WgXcQ", 185, True)])


class MigrationTests(unittest.TestCase):
    def test_adds_done_at_to_old_database(self):
        import sqlite3
        old_dir = tempfile.mkdtemp(prefix="asthra-old-")
        conn = sqlite3.connect(Path(old_dir) / "asthra.db")
        conn.executescript(server.SCHEMA.replace("  done_at REAL,\n", ""))
        conn.execute("INSERT INTO courses (id, playlist_id, title, created_at, synced_at) VALUES (1, 'PLx', 't', 1, 1)")
        conn.execute("INSERT INTO lessons (course_id, video_id, position, title, done, last_watched_at) "
                     "VALUES (1, 'a', 0, 'a', 1, 500), (1, 'b', 1, 'b', 0, 600)")
        conn.commit()
        conn.close()
        original = server.DATA
        server.DATA = Path(old_dir)
        try:
            server.init_storage()
            server.init_storage()  # running it again is harmless
            conn = server.db()
            rows = conn.execute("SELECT video_id, done_at FROM lessons ORDER BY position").fetchall()
            conn.close()
        finally:
            server.DATA = original
        self.assertEqual([tuple(r) for r in rows], [("a", 500), ("b", None)])


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server.init_storage()
        cls.httpd = server.ThreadingHTTPServer((server.HOST, server.PORT), server.Handler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()

    def test_full_flow(self):
        global current_playlist
        s, r = call("POST", "/courses", {"url": "https://www.youtube.com/playlist?list=PLchess000001", "tag": " Chess "})
        self.assertEqual(s, 200, r)
        cid = r["id"]

        s, r = call("POST", "/courses", {"url": "PLchess000001", "tag": "Chess"})
        self.assertEqual(s, 400)
        self.assertIn("already", r["error"])

        s, r = call("GET", f"/courses/{cid}")
        c, lessons = r["course"], r["lessons"]
        self.assertEqual(c["tag"], "Chess")
        self.assertEqual((c["lesson_count"], c["unavailable_count"], c["total_s"]), (2, 1, 1800))
        self.assertEqual(c["resume_lesson_id"], lessons[0]["id"])
        self.assertFalse(lessons[1]["available"])
        intro, london = lessons[0]["id"], lessons[2]["id"]

        # Progress below 90 % keeps the lesson open; resume stays on it.
        call("POST", f"/lessons/{intro}/progress", {"position": 300, "duration": 600})
        c = call("GET", f"/courses/{cid}")[1]["course"]
        self.assertEqual((c["resume_lesson_id"], c["percent"], c["done_count"]), (intro, 17, 0))

        # 90 % marks it done and resume moves past the blocked video to the next playable one.
        s, r = call("POST", f"/lessons/{intro}/progress", {"position": 541, "duration": 600})
        self.assertTrue(r["done"])
        c = call("GET", f"/courses/{cid}")[1]["course"]
        self.assertEqual((c["resume_lesson_id"], c["done_count"]), (london, 1))

        # Seeking back on a done lesson keeps it done.
        call("POST", f"/lessons/{intro}/progress", {"position": 10})
        self.assertTrue(call("GET", f"/courses/{cid}")[1]["lessons"][0]["done"])

        # Undo resets the position so the next save does not re-mark it.
        call("POST", f"/lessons/{intro}/done", {"done": False})
        l0 = call("GET", f"/courses/{cid}")[1]["lessons"][0]
        self.assertEqual((l0["done"], l0["progress_s"]), (False, 0))

        # Speed per course.
        self.assertEqual(call("PATCH", f"/courses/{cid}", {"speed": 1.5})[0], 200)
        self.assertEqual(call("GET", f"/courses/{cid}")[1]["course"]["speed"], 1.5)
        self.assertEqual(call("PATCH", f"/courses/{cid}", {"speed": 9})[0], 400)

        # A permanent player error hides the lesson; a transient one does not.
        self.assertTrue(call("POST", f"/lessons/{london}/player-error", {"code": 150})[1]["unavailable"])
        self.assertFalse(call("POST", f"/lessons/{intro}/player-error", {"code": 5})[1]["unavailable"])
        c = call("GET", f"/courses/{cid}")[1]["course"]
        self.assertEqual(c["lesson_count"], 1)
        call("POST", f"/lessons/{london}/retry", {})
        self.assertEqual(call("GET", f"/courses/{cid}")[1]["course"]["lesson_count"], 2)

        # Re-sync: new video appended, removed video hidden, progress kept.
        call("POST", f"/lessons/{london}/progress", {"position": 100})
        current_playlist = {**PLAYLIST, "lessons": [PLAYLIST["lessons"][2], PLAYLIST["lessons"][0],
            {"video_id": "ddddddddddd", "title": "New one", "channel": None, "duration_s": 60,
             "api_available": True, "api_reason": None}]}
        s, r = call("POST", f"/courses/{cid}/sync")
        self.assertEqual(r, {"added": 1, "removed": 1})
        lessons = call("GET", f"/courses/{cid}")[1]["lessons"]
        self.assertEqual([l["title"] for l in lessons], ["London System", "Intro", "New one"])
        self.assertEqual(lessons[0]["progress_s"], 100)

        # Library list and delete.
        self.assertEqual(len(call("GET", "/courses")[1]["courses"]), 1)
        call("DELETE", f"/courses/{cid}")
        self.assertEqual(call("GET", "/courses")[1]["courses"], [])

    def test_single_video_course(self):
        global current_video
        s, r = call("POST", "/courses", {"url": "https://youtu.be/eeeeeeeeeee?si=x", "tag": "Chess"})
        self.assertEqual(s, 200, r)
        vid_course = r["id"]
        self.assertEqual(fetched_videos[-1], "eeeeeeeeeee")

        s, r = call("POST", "/courses", {"url": "https://www.youtube.com/watch?v=eeeeeeeeeee"})
        self.assertEqual(s, 400)
        self.assertIn("video is already", r["error"])

        c, lessons = (lambda r: (r["course"], r["lessons"]))(call("GET", f"/courses/{vid_course}")[1])
        self.assertEqual((c["kind"], c["title"], c["lesson_count"], c["total_s"]), ("video", "Rook Endgames", 1, 900))
        self.assertEqual(c["resume_lesson_id"], lessons[0]["id"])
        self.assertEqual((c["video_id"], c["video_lesson_id"], c["done"], c["done_at"]),
                         ("eeeeeeeeeee", lessons[0]["id"], False, None))
        self.assertGreater(c["created_at"], 0)
        lid = lessons[0]["id"]

        # Finishing records when; later saves keep that time; undo clears it.
        self.assertTrue(call("POST", f"/lessons/{lid}/progress", {"position": 850})[1]["done"])
        c = call("GET", f"/courses/{vid_course}")[1]["course"]
        self.assertTrue(c["done"])
        finished = c["done_at"]
        self.assertGreaterEqual(finished, c["created_at"])
        call("POST", f"/lessons/{lid}/progress", {"position": 20})
        self.assertEqual(call("GET", f"/courses/{vid_course}")[1]["course"]["done_at"], finished)
        call("POST", f"/lessons/{lid}/done", {"done": False})
        c = call("GET", f"/courses/{vid_course}")[1]["course"]
        self.assertEqual((c["done"], c["done_at"]), (False, None))
        call("POST", f"/lessons/{lid}/done", {"done": True})
        self.assertIsNotNone(call("GET", f"/courses/{vid_course}")[1]["course"]["done_at"])

        # Re-sync refreshes the video's details and keeps progress.
        current_video = {**current_video, "title": "Rook Endgames (updated)",
                         "lessons": [{**current_video["lessons"][0], "title": "Rook Endgames (updated)"}]}
        self.assertEqual(call("POST", f"/courses/{vid_course}/sync")[1], {"added": 0, "removed": 0})
        r = call("GET", f"/courses/{vid_course}")[1]
        self.assertEqual((r["course"]["title"], r["lessons"][0]["done"]), ("Rook Endgames (updated)", True))

        # A playlist course reports its kind too.
        s, r = call("POST", "/courses", {"url": "PLkind0000001"})
        kinds = {c["id"]: c["kind"] for c in call("GET", "/courses")[1]["courses"]}
        self.assertEqual((kinds[vid_course], kinds[r["id"]]), ("video", "playlist"))
        call("DELETE", f"/courses/{r['id']}")
        call("DELETE", f"/courses/{vid_course}")

        # A video that can't play in an embed is refused at import.
        current_video = {**current_video, "lessons": [{**current_video["lessons"][0], "video_id": "fffffffffff",
                         "api_available": False, "api_reason": "Creator does not allow playback outside YouTube"}]}
        s, r = call("POST", "/courses", {"url": "fffffffffff"})
        self.assertEqual(s, 400)
        self.assertIn("can't play", r["error"])

    def test_cross_origin_writes_refused(self):
        s, r = call("POST", "/courses", {"url": "PLx"}, headers={"Origin": "https://evil.example"})
        self.assertEqual(s, 403)

    def test_static_and_traversal(self):
        with urllib.request.urlopen(f"http://127.0.0.1:{server.PORT}/") as r:
            self.assertIn(b"Asthra", r.read())
            self.assertIn("youtube.com", r.headers["Content-Security-Policy"])
        with self.assertRaises(urllib.error.HTTPError):
            urllib.request.urlopen(f"http://127.0.0.1:{server.PORT}/../server.py")

    def test_tracker_stats(self):
        s, r = call("POST", "/courses", {"url": "https://www.youtube.com/playlist?list=PLchess000001", "tag": "Chess"})
        cid = r["id"]
        lid = call("GET", f"/courses/{cid}")[1]["lessons"][0]["id"]
        call("POST", f"/lessons/{lid}/progress", {"position": 20, "duration": 600, "watched": 20})
        call("POST", f"/lessons/{lid}/progress", {"position": 40, "duration": 600, "watched": 20.5})
        call("POST", f"/lessons/{lid}/progress", {"position": 41, "duration": 600, "watched": 99999})  # clamped
        call("POST", f"/lessons/{lid}/progress", {"position": 42, "duration": 600, "watched": -5})     # ignored
        s, st = call("GET", "/stats")
        self.assertEqual(s, 200)
        day = next(d for d in st["days"] if d["day"] == st["today"])
        self.assertEqual(day["tags"]["Chess"], 20 + 20.5 + 120)
        self.assertEqual(st["tracking_since"], st["today"])


    def test_goal_and_streak_freezes(self):
        from server import goal_streak
        g = 10 * 60
        days = {f"2026-01-{d:02d}": g for d in range(1, 8)}      # 7 goal days -> one freeze earned
        self.assertEqual(goal_streak(days, 10, "2026-01-08")["freezes"], 1)  # today pending: no break
        r = goal_streak(days, 10, "2026-01-09")                 # Jan 8 missed -> freeze bridges it
        self.assertEqual((r["current"], r["freezes"], r["frozen_days"]), (7, 0, ["2026-01-08"]))
        r = goal_streak(days, 10, "2026-01-10")                 # Jan 9 missed, no freeze left -> reset
        self.assertEqual((r["current"], r["best"]), (0, 7))
        days["2026-01-09"] = g                                   # back on track after the freeze
        self.assertEqual(goal_streak(days, 10, "2026-01-09")["current"], 8)
        self.assertEqual(goal_streak({}, 10, "2026-01-09")["current"], 0)
        s, r = call("POST", "/goal", {"minutes": 45})
        self.assertEqual(r["goal_min"], 45)
        self.assertEqual(call("GET", "/stats")[1]["goal_min"], 45)
        self.assertEqual(call("POST", "/goal", {"minutes": 0})[0], 400)


if __name__ == "__main__":
    unittest.main()
