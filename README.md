# Asthra

A local, distraction-free course player for YouTube playlists and single videos. Paste a
playlist link, and it becomes a course (or paste a video link to add just that video) with progress tracking, resume-where-you-left-off, and a strict player:
no recommendations, no Shorts, no comments, no end screens, and no links out to YouTube.

Videos play through the official YouTube embedded player, so ads on monetized videos still play.
Everything else runs on official APIs only. Python standard library, no packages to install.

**Full guide:** [GUIDE.md](GUIDE.md) covers setup, running, features, data, costs and
troubleshooting.

## Start

**Click:** open **Asthra** from Spotlight, `~/Applications`, or the Dock. It starts the server
if needed and opens the app in its own Brave window (no tabs or address bar; Chrome or the default
browser if Brave is missing). Started this way, the server **stops by itself about 10 minutes after
the last Asthra window closes** (see GUIDE.md to change this). Server output goes to
`data/server.log`.

The launcher is built by `./make-launcher.sh`. Re-run it if you move this folder or switch Macs.

**Terminal:** this runs until Ctrl+C, with no idle stop:

```sh
./run.sh            # opens http://127.0.0.1:8765
./run.sh --no-open  # start without opening a browser tab
```

Needs Python 3.9+. On first launch it asks for a free YouTube Data API key and shows the steps.
Instead of saving it in the app, you can set the `YT_API_KEY` environment variable.

## How it behaves

- **Single videos** (`watch?v=…`, `youtu.be/…`, Shorts, live links) are added as a one-video
  entry with the same progress, resume and speed memory, and a full-width player.
- **Courses** are imported playlists. The lesson list is saved at import time; **Re-sync** adds
  videos the creator added and hides ones they removed (progress is kept).
- **Done** at 90 % watched, or by hand. Undoing a lesson resets its position.
- **Resume** goes to your last lesson if it isn't finished, otherwise the next unfinished one.
- **Speed** is remembered per course; volume is remembered globally.
- **Unavailable videos** (deleted, private, or the creator blocks playing outside YouTube) are
  marked and skipped. There is never a "watch on YouTube" link.
- Shortcuts: `Space`/`K` play-pause, `←`/`→` or `J`/`L` 10 s, `<`/`>` speed, `M` mute, `C` captions on/off (off by default, remembered),
  `F` fullscreen, `N` next lesson.

## Data

`data/asthra.db` (SQLite) and `data/config.json` (the API key, mode 600). Back up or copy
the `data/` folder to move your progress to another machine. Delete it to start over.

## Tests

```sh
python3 -m unittest discover -s tests
```
