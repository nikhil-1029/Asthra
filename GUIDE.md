# Asthra guide

Asthra is a local, distraction-free course player for YouTube playlists and single videos. You
paste a playlist link and it becomes a **course**: an ordered list of lessons with progress tracking,
resume-where-you-left-off, and a strict player that never sends you to YouTube.

It runs on your Mac as a small local web app at `http://127.0.0.1:8765`. Only you can reach it.

- [What it can do](#what-it-can-do)
- [What it deliberately does not do](#what-it-deliberately-does-not-do)
- [Requirements](#requirements)
- [First-time setup](#first-time-setup)
- [Running Asthra](#running-asthra)
- [Using it](#using-it)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Your data](#your-data)
- [Cost and API quota](#cost-and-api-quota)
- [Configuration](#configuration)
- [How it works](#how-it-works)
- [Project layout](#project-layout)
- [Troubleshooting](#troubleshooting)
- [Development](#development)

---

## What it can do

**Courses from playlists**
- Import any public or unlisted YouTube playlist by pasting its link. A `watch?v=…&list=…` link
  works too and imports the whole playlist.
- **Single videos:** paste a video link (`watch?v=…`, `youtu.be/…`, `/shorts/…`, `/live/…`,
  `/embed/…` or the bare 11-character video ID) and it becomes a one-video entry in the library,
  with the same tag, progress, resume and remembered speed. A video from a Mix or your Watch
  Later list (`watch?v=…&list=RD…` / `list=WL`) is imported as a single video. A video whose
  creator blocks playback outside YouTube, or a live/upcoming stream, is refused at import.
- The Library has a **Videos** table listing every single video: its title (opens it in the
  player), when you added it, when you finished it, and its status (Done, or Not done with the
  percentage watched). Undoing "done" clears the finished date. Videos finished before this table
  existed show the last time they were watched as their finished date.
- Tag each course (Chess, Stocks, Finance, or any tag you type). The library groups courses by tag.
- The lesson list is saved when you import it, so a creator editing the playlist doesn't change
  your course. **Re-sync** picks up videos they added and hides ones they removed. Your progress
  on the remaining lessons is kept.

**Progress and resume**
- Your position is saved every 5 seconds while playing, plus when you pause, switch lessons, or
  close the window.
- A lesson counts as **done** at 90% watched. You can also mark it done or undo it by hand; undo
  resets the position to the start.
- **Resume** opens your last lesson if it isn't finished, otherwise the next unfinished one.
- Each course shows lessons done, the percentage watched (by time) and the total length.

**Strict focus player**
- Plays through the official YouTube embedded player with YouTube's controls hidden. A
  transparent layer over the video blocks every click on YouTube's own UI, so there's no logo,
  title link, "More videos", end-screen card or "Watch on YouTube" to click.
- Asthra's own controls: play/pause, back/forward 10 s, seek bar, volume and mute, speed and
  fullscreen. Click the video to play or pause, and double-click it for fullscreen.
- **Speed is remembered per course** (for example, chess at 1×, finance at 1.5×). Volume is
  remembered across all courses.
- When a lesson ends, the player is hidden before YouTube's end screen appears, and Asthra shows
  its own screen: **Next lesson / Replay / Back to course**. Nothing plays automatically.
- No search box, recommendations, Shorts, comments or home feed. The only content is what you
  imported.

**Unavailable videos**
- Videos that are deleted or private, or whose creator blocks playback outside YouTube, are marked ⊘
  with the reason and skipped by Resume and Next. Asthra never offers to open them on YouTube.
- If a video fails while playing, it's marked the same way. **Try again** on the course page
  clears that mark.

**One-click start**
- The **Asthra** launcher app starts the server and opens Asthra in its own Brave window, with
  no tabs and no address bar. The server stops by itself about 10 minutes after you close the
  last Asthra window.

## What it deliberately does not do

- **Remove ads.** Asthra uses the official embedded player (stable and allowed), so ads on
  monetized videos still play.
- **Search YouTube.** Strict focus mode: content comes only from playlists and videos you import.
- **Transcripts, summaries or quizzes.** These were left out on purpose.
- **Private playlists, Watch Later, Liked videos or Mixes.** An API key can only read public or
  unlisted playlists. Copy the videos into an unlisted playlist first.

## Requirements

- macOS with Python 3.9 or newer (Homebrew's `python3` works). No packages to install, because
  Asthra uses only the Python standard library.
- Brave Browser or Google Chrome, for the app-style window. Without them, Asthra opens in your
  default browser.
- A free YouTube Data API key (see below).
- An internet connection: videos stream from YouTube.

## First-time setup

1. **Get the code** (already done on this Mac): `~/projects/asthra`.
2. **Build the launcher:**
   ```sh
   cd ~/projects/asthra && ./make-launcher.sh
   ```
   This creates `~/Applications/Asthra.app`. Drag it onto your Dock if you want it there.
3. **Open Asthra** and add your API key. On first launch it shows the setup card:
   1. Open [Google Cloud Console](https://console.cloud.google.com/projectcreate) and create a
      project (any name).
   2. Enable the [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com).
   3. Go to [Credentials](https://console.cloud.google.com/apis/credentials) → **Create credentials**
      → **API key**.
   4. Recommended: edit the key → **API restrictions** → restrict it to **YouTube Data API v3**.
   5. Paste the key into Asthra. It checks the key with YouTube before saving it.

   **Don't link a billing account** to that Google Cloud project. Without one, nothing can ever
   be charged.

## Running Asthra

### Click to start (everyday use)

Open **Asthra** from Spotlight (⌘ Space, "Asthra"), `~/Applications` or the Dock.

- If the server isn't running, the launcher starts it in the background and waits until it's
  ready.
- It opens `http://127.0.0.1:8765` in a Brave app window, or Chrome, or your default browser.
- The launcher itself quits immediately. That's normal.
- The server **stops on its own about 10 minutes after the last Asthra window closes.** Open
  windows send a heartbeat once a minute to keep it running.
- Server output is written to `data/server.log`.

### From the terminal

```sh
cd ~/projects/asthra
./run.sh             # start and open a browser tab; runs until Ctrl+C
./run.sh --no-open   # start without opening a tab
./launch.sh          # same as clicking the launcher (background server with idle stop)
```

A server started with `./run.sh` has **no** idle stop and runs until you press Ctrl+C.

### Stopping it manually

Close the Asthra window and wait about 10 minutes. Or, right away:

```sh
kill $(lsof -tiTCP:8765 -sTCP:LISTEN)
```

## Using it

1. **Add a course or video:** In the Library, paste a playlist or video link, pick or type a tag,
   and click **Import**. A single video opens straight to a full-width player with no lesson list;
   its page in the library still has the tag, **Re-sync** (refreshes its title and details) and
   **Delete**.
2. **Course page:** You see the lessons in order:
   ✓ done · ◐ in progress (with a progress bar) · ○ not started · ⊘ unavailable.
   From here you can **Resume**, change the tag, **Re-sync**, **Delete**, and mark lessons done or
   undo them.
3. **Watch:** The player has your controls below it and the course's lesson list on the side,
   with the current lesson highlighted. Use **← Previous** and **Next lesson →** to move between
   lessons.
4. **Finish a lesson:** Asthra's own end screen offers Next, Replay or Back to course. After the
   last lesson, it says *Course complete 🎉*.

## Keyboard shortcuts

These work on the watch page, unless you're typing in a field.

| Key | Action |
|---|---|
| `Space` or `K` | Play / pause |
| `←` or `J` | Back 10 seconds |
| `→` or `L` | Forward 10 seconds |
| `<` or `,` | Slower |
| `>` or `.` | Faster |
| `M` | Mute / unmute |
| `F` | Fullscreen |
| `N` | Next lesson |

## Your data

Everything lives in `data/` inside the project folder. It's excluded from git, so it never ends
up in a commit.

| File | Contents |
|---|---|
| `data/asthra.db` | SQLite database: courses, lessons, progress, speeds |
| `data/config.json` | Your YouTube API key (file mode 600, readable only by you) |
| `data/server.log` | Output from launcher-started servers |

- **Back up:** Copy the `data/` folder.
- **Move to another Mac:** Copy the whole `asthra` folder, including `data/`, then run
  `./make-launcher.sh` on the new Mac.
- **Start over:** Stop the server and delete `data/`.
- The API key is never sent to the browser. The page only learns *whether* a key is set.

## Cost and API quota

**Free.** The YouTube Data API has no charges; each project gets 10,000 quota units a day.
Going over just pauses imports until the daily reset (midnight Pacific time).

| Action | Quota used |
|---|---|
| Watching videos | 0 (the player doesn't use the API) |
| Importing a single video | 1 unit |
| Importing a 50-video playlist | about 3 units |
| Importing a 200-video playlist | about 9 units |
| Re-sync | same as importing |
| Saving the API key | 1 unit (validity check) |

## Configuration

Environment variables, all optional:

| Variable | Default | Meaning |
|---|---|---|
| `YT_API_KEY` | none | API key; overrides the one saved in Settings |
| `ASTHRA_PORT` | `8765` | Port for `./run.sh` (the launcher always uses 8765) |
| `ASTHRA_DATA` | `./data` | Folder for the database, key and log |
| `ASTHRA_IDLE_MIN` | `10` | Minutes without an open window before a launcher-started server stops |

The click launcher doesn't see variables set in your shell profile. To change the idle timeout
for it, run `ASTHRA_IDLE_MIN=30 ./launch.sh` once, or add `export ASTHRA_IDLE_MIN=30` near the top
of `launch.sh`.

## How it works

```
Asthra.app (launcher) ──► launch.sh ──► server.py  (Python, 127.0.0.1:8765)
                                          ├─ serves static/ (HTML, CSS, JS)
                                          ├─ JSON API: courses, lessons, progress
                                          ├─ SQLite: data/asthra.db
                                          └─ YouTube Data API v3 (import / re-sync only)

Browser window (Brave --app)
  └─ static/app.js ──► official YouTube IFrame player (controls hidden, clicks blocked)
```

- **Server (`server.py`):** Python standard library only (`http.server`, `sqlite3`, `urllib`). It
  listens only on `127.0.0.1` and refuses write requests from other origins. Its Content Security
  Policy allows only Asthra's own scripts and the YouTube player.
- **Import:** reads the playlist's details, its items (50 per page) and the videos' durations,
  privacy and embeddability, then stores them as lessons. A single video is stored as a course with
  one lesson; its `playlist_id` column holds `video:<id>`.
- **Player:** the YouTube IFrame API with `controls=0`, `rel=0` and annotations off. A transparent
  layer catches clicks, and Asthra draws its own controls and end screen.
- **Idle stop:** a launcher-started server (`--idle-exit`) records the time of every request and
  shuts down when there has been none for `ASTHRA_IDLE_MIN` minutes. Open pages ping
  `/api/ping` every minute. If the server has stopped, the page shows an orange banner saying so.

## Project layout

```
asthra/
├── server.py          # web server, JSON API, YouTube import, SQLite
├── static/
│   ├── index.html     # page shell
│   ├── app.js         # library, course page, strict player
│   ├── style.css      # styles (light and dark)
│   ├── logo.svg       # bow-and-arrow logo (also favicon.svg)
│   └── icon-1024.png  # source for the macOS app icon
├── launch.sh          # start-if-needed + open window (used by the launcher)
├── make-launcher.sh   # builds ~/Applications/Asthra.app
├── run.sh             # foreground start from the terminal
├── tests/test_server.py
├── README.md          # short overview
└── GUIDE.md           # this file
```

## Troubleshooting

| Symptom | Fix |
|---|---|
| "This site can't be reached" | The server isn't running. Click the Asthra launcher (or run `./run.sh`). |
| Orange banner "Asthra has stopped" | The server idled out or stopped. Click the launcher; your progress is saved. |
| Import says "Video not found" | The video is private or deleted. |
| Import says "Playlist not found" | The playlist is private, or it's Watch Later, Liked or a Mix. Make it unlisted, or copy the videos into an unlisted playlist. |
| Import shows an API key error | Check the key in **Settings**, and that YouTube Data API v3 is enabled for its project. |
| "Quota exceeded" | Wait for the daily reset (midnight Pacific time). |
| A lesson shows "Creator does not allow playback outside YouTube" | The creator disabled embedding. It can't play in Asthra and is skipped. |
| Playback error 153 | Open Asthra at `http://127.0.0.1:8765` (via the launcher), not from a file. |
| The launcher shows "Asthra could not start" | Read `data/server.log`. Check that Python 3 is installed and that nothing else uses port 8765 (`lsof -iTCP:8765`). |
| The Dock icon shows "?" | The app moved or was rebuilt. Remove it from the Dock and drag `~/Applications/Asthra.app` in again. |
| You moved the project folder | Run `./make-launcher.sh` again. |

## Development

```sh
python3 -m unittest discover -s tests   # end-to-end API tests, with YouTube faked
node --check static/app.js              # quick JS syntax check (optional)
```

The tests cover playlist and video link parsing, single-video import, durations, how YouTube API responses map to lessons,
import, progress and done rules, resume, per-course speed, player errors, re-sync, delete,
cross-origin refusal and static-file safety. They never call the real YouTube API.
