'use strict';
/* Asthra front end: plain JS, hash routing (#/, #/tracker, #/items, #/about, #/settings, #/course/ID, #/watch/CID/LID). */

const $app = document.getElementById('app');
const DEFAULT_TAGS = ['Chess', 'Stocks', 'Finance'];

// ------------------------------------------------------------------ helpers

async function api(method, path, body) {
  const res = await fetch('/api' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmt(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(x)}` : `${m}:${p(x)}`;
}

function fmtLong(sec) {
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}

let toastTimer;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

function statusIcon(l) {
  if (!l.available) return '<span class="status na" title="Unavailable">⊘</span>';
  if (l.done) return '<span class="status done" title="Done">✓</span>';
  if (l.progress_s > 5) return '<span class="status partial" title="In progress">◐</span>';
  return '<span class="status" title="Not started">○</span>';
}

const pct = (l) => (l.duration_s ? Math.min(100, Math.round((100 * l.progress_s) / l.duration_s)) : 0);
const bar = (p) => `<div class="bar"><span style="width:${Math.max(0, Math.min(100, p))}%"></span></div>`;
const tagOptions = (tags) => tags.map((t) => `<option value="${esc(t)}"></option>`).join('');

// ------------------------------------------------------------------ routing

let cleanup = null;
let routeToken = 0;

async function route() {
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  const token = ++routeToken;
  const [h, qs] = (location.hash.replace(/^#/, '') || '/').split('?');
  const q = new URLSearchParams(qs || '');
  document.querySelectorAll('.topbar nav a').forEach((a) => {
    a.classList.toggle('active', a.getAttribute('href') === `#${h}`);
  });
  let m;
  try {
    if (h === '/') await viewLibrary();
    else if (h === '/settings') await viewSettings();
    else if (h === '/tracker') await viewTracker(q);
    else if (h === '/items') await viewItems();
    else if (h === '/about') viewAbout();
    else if ((m = h.match(/^\/course\/(\d+)$/))) await viewCourse(+m[1]);
    else if ((m = h.match(/^\/watch\/(\d+)\/(\d+)$/))) await viewWatch(+m[1], +m[2], token);
    else location.hash = '#/';
  } catch (e) {
    if (token === routeToken) $app.innerHTML = `<div class="card error">${esc(e.message)}</div>`;
  }
}


// ------------------------------------------------------------------ settings / API key

function keyFormHtml(cfg) {
  return `
  <div class="card stack">
    <h2>${cfg.has_key ? 'YouTube API key' : 'One-time setup: YouTube API key'}</h2>
    <p class="muted">Asthra reads playlist contents through the official YouTube Data API.
      The key is free and stays on this computer (in <code>data/config.json</code>).</p>
    <ol class="steps">
      <li>Open <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">Google Cloud Console</a> and create a project (any name).</li>
      <li>Go to <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener">YouTube Data API v3</a> and click <b>Enable</b>.</li>
      <li>Go to <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">Credentials</a> → <b>Create credentials</b> → <b>API key</b>.</li>
      <li>Recommended: edit the key → <b>API restrictions</b> → restrict it to <b>YouTube Data API v3</b>.</li>
      <li>Paste it here:</li>
    </ol>
    ${cfg.key_from_env ? '<p class="muted small">A key is currently set with the <code>YT_API_KEY</code> environment variable; it takes priority over a saved key.</p>' : ''}
    <form id="key-form" class="row">
      <input class="grow" type="password" id="key-input" placeholder="${cfg.has_key ? 'Paste a new key to replace the current one' : 'AIza…'}" autocomplete="off" required>
      <button class="primary" type="submit">Save key</button>
    </form>
    <div id="key-msg" class="small"></div>
  </div>`;
}

function bindKeyForm(onSaved) {
  const form = document.getElementById('key-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    const msg = document.getElementById('key-msg');
    btn.disabled = true;
    msg.className = 'small muted';
    msg.textContent = 'Checking the key with YouTube…';
    try {
      await api('POST', '/config', { api_key: document.getElementById('key-input').value });
      toast('API key saved.');
      onSaved();
    } catch (err) {
      msg.className = 'small error';
      msg.textContent = err.message;
      btn.disabled = false;
    }
  });
}

async function viewSettings() {
  const cfg = await api('GET', '/config');
  $app.innerHTML = `<div class="stack"><h1>Settings</h1>${keyFormHtml(cfg)}
    <div class="card"><h2>Keyboard shortcuts in the player</h2>
      <p class="kbd"><kbd>Space</kbd>/<kbd>K</kbd> play/pause · <kbd>←</kbd>/<kbd>J</kbd> back 10 s ·
      <kbd>→</kbd>/<kbd>L</kbd> forward 10 s · <kbd>&lt;</kbd>/<kbd>&gt;</kbd> slower/faster ·
      <kbd>M</kbd> mute · <kbd>C</kbd> captions · <kbd>F</kbd> fullscreen · <kbd>N</kbd> next lesson</p></div></div>`;
  bindKeyForm(() => { location.hash = '#/'; });
}

// ------------------------------------------------------------------ about

function viewAbout() {
  const tile = (t, body) => `<div class="card stack"><h2>${t}</h2>${body}</div>`;
  $app.innerHTML = `
  <div class="stack about">
    <div>
      <h1>About Asthra</h1>
      <p class="lead muted">Asthra (अस्त्र) is a weapon you train with. This one is a quiet place to learn,
        built for one person on one laptop.</p>
    </div>
    <div class="card why">
      <div class="stack"><h2>Why it exists</h2>
      <p>YouTube has the best free courses in the world, and the worst place to take them. Between the
        recommendations, Shorts, comments and autoplay, one lesson turns into an hour of something else.</p>
      <p>Asthra keeps the content and drops the temptation. You paste a playlist or a single video, and it becomes
        a course you can finish: no search box, no suggestions, no links out to YouTube. Only what you
        chose to learn is on screen.</p></div>
      <img class="why-logo" src="/logo.svg" alt="Asthra logo" width="160" height="160">
    </div>
    ${tile('What it does', `
      <ul>
        <li><b>Courses from playlists:</b> a playlist becomes ordered lessons. Re-sync picks up videos the creator adds later.</li>
        <li><b>Single videos:</b> a lone video is a one-lesson course with its own player.</li>
        <li><b>Resume:</b> it remembers where you stopped, and your speed for each course.</li>
        <li><b>Topics:</b> tag everything (Chess, Stocks, Finance, System design…) and see it grouped.</li>
        <li><b>Tracker:</b> minutes and hours per day, week, month and year, as bars or a pie, plus a heatmap.</li>
        <li><b>Daily goal and streak:</b> set minutes a day. Every 7 goal days in a row earns a freeze that covers one missed day.</li>
        <li><b>All items:</b> one table of everything you've added, with progress, time and dates.</li>
      </ul>`)}
    ${tile('How to get the most out of it', `
      <ol>
        <li><b>Pick few courses, finish them.</b> Two or three active courses beat twenty half-started ones. Let the Tracker's Courses card show what is still open.</li>
        <li><b>Set a goal you can always hit.</b> 30 minutes beats 3 hours you skip. The streak rewards showing up, not marathon days.</li>
        <li><b>Use speed on purpose.</b> 1.25–1.5× for familiar material, 1× for dense lessons like chess theory or finance maths.</li>
        <li><b>Learn in a fixed slot.</b> Same time each day. The week chart makes gaps obvious.</li>
        <li><b>Review weekly.</b> Open Tracker → Week on Sunday: which topic got the time, and which got ignored?</li>
        <li><b>Tag by goal, not by channel.</b> A topic like "System design" collects several creators' playlists into one study track.</li>
        <li><b>Mark done honestly.</b> Lessons count as done at 90% watched, or by hand. Undo anything you skipped through.</li>
      </ol>`)}
    ${tile('Good to know', `
      <ul>
        <li>Everything is stored on this computer in <code>data/asthra.db</code>. Nothing is uploaded; back it up by copying the <code>data</code> folder.</li>
        <li>Videos play through YouTube's official embedded player, so ads on monetized videos still appear. Some creators block playback outside YouTube; those lessons are marked and skipped.</li>
        <li>Watch time is recorded from the day tracking was added. Earlier lessons count by the day they were finished.</li>
        <li>The server stops by itself about 10 minutes after the last window closes. Reopen Asthra whenever you like.</li>
      </ul>`)}
  </div>`;
}

// ------------------------------------------------------------------ library

const isVideo = (c) => c.kind === 'video';
const sizeText = (c) => (isVideo(c) ? `Video · ${fmtLong(c.total_s)}` : `${c.lesson_count} lessons · ${fmtLong(c.total_s)}`);

function courseCard(c) {
  const started = c.watched_s > 0 || c.done_count > 0;
  const action = c.resume_lesson_id
    ? `<a class="btn primary" href="#/watch/${c.id}/${c.resume_lesson_id}">${started ? 'Resume' : isVideo(c) ? 'Watch' : 'Start'}</a>`
    : `<span class="muted">${c.lesson_count ? (isVideo(c) ? 'Watched ✓' : 'Completed ✓') : 'No playable lessons'}</span>`;
  return `
  <div class="card course-card">
    <a class="thumb" href="#/course/${c.id}" style="background-image:url('${esc(c.thumbnail || '')}')" aria-label="${esc(c.title)}"></a>
    <div class="body">
      <a class="title" href="#/course/${c.id}">${esc(c.title)}</a>
      <div class="muted small">${esc(c.channel || '')}${c.channel ? ' · ' : ''}${sizeText(c)}</div>
      ${bar(c.percent)}
      <div class="muted small">${isVideo(c) ? `${c.percent}% watched` : `${c.done_count}/${c.lesson_count} done · ${c.percent}%`}</div>
      <div class="actions">${action}</div>
    </div>
  </div>`;
}

const fmtDate = (ts) => (ts ? new Date(ts * 1000).toLocaleDateString('en-US',
  { year: 'numeric', month: 'short', day: 'numeric' }) : '—');

let itemsSort = 'added';
async function viewItems() {
  const { courses } = await api('GET', '/courses');
  const sorters = {
    added: (a, b) => b.created_at - a.created_at,
    title: (a, b) => a.title.localeCompare(b.title),
    topic: (a, b) => a.tag.localeCompare(b.tag) || b.created_at - a.created_at,
    progress: (a, b) => b.percent - a.percent,
    time: (a, b) => b.time_spent_s - a.time_spent_s,
  };
  const rows = [...courses].sort(sorters[itemsSort]).map((c) => {
    const complete = c.lesson_count > 0 && c.done_count === c.lesson_count;
    const status = complete ? '<span class="pill done">Done ✓</span>'
      : c.percent || c.done_count ? '<span class="pill">In progress</span>' : '<span class="pill">Not started</span>';
    const href = isVideo(c) && c.video_lesson_id ? `#/watch/${c.id}/${c.video_lesson_id}` : `#/course/${c.id}`;
    return `<tr>
      <td><a href="${href}">${esc(c.title)}</a><div class="muted small">${esc(c.channel || '')}</div></td>
      <td>${isVideo(c) ? 'Video' : 'Playlist'}</td>
      <td>${esc(c.tag)}</td>
      <td>${isVideo(c) ? '1' : `${c.done_count}/${c.lesson_count}`}</td>
      <td>${c.percent}%</td>
      <td>${c.time_spent_s >= 60 ? hm(c.time_spent_s) : '0 min'}</td>
      <td>${fmtDate(c.created_at)}</td>
      <td>${fmtDate(c.finished_at)}</td>
      <td>${status}</td>
    </tr>`;
  }).join('');
  const opt = (v, t) => `<option value="${v}"${itemsSort === v ? ' selected' : ''}>${t}</option>`;
  $app.innerHTML = `
    <div class="stack">
      <div class="row"><h1 class="grow">All items <span class="muted small">${courses.length} total</span></h1>
        <label class="row small muted">Sort by <select id="items-sort">${opt('added', 'Date added')}${opt('title', 'Title')}${opt('topic', 'Topic')}${opt('progress', 'Progress')}${opt('time', 'Time watched')}</select></label></div>
      <section class="card">${courses.length ? `<div class="table-wrap"><table class="videos">
        <thead><tr><th>Title</th><th>Type</th><th>Topic</th><th>Lessons done</th><th>Progress</th><th>Time watched</th><th>Added</th><th>Finished</th><th>Status</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : '<p class="muted">Nothing imported yet.</p>'}</section>
      <p class="muted small">Time watched is counted from 2026-12-13, when tracking began.</p>
    </div>`;
  document.getElementById('items-sort').addEventListener('change', (e) => { itemsSort = e.target.value; route(); });
}

async function viewLibrary() {
  const [cfg, { courses }] = await Promise.all([api('GET', '/config'), api('GET', '/courses')]);
  const tags = [...new Set([...DEFAULT_TAGS, ...courses.map((c) => c.tag)])];
  const groupOrder = [...DEFAULT_TAGS, ...tags.filter((t) => !DEFAULT_TAGS.includes(t)).sort()];
  const groups = groupOrder
    .map((t) => [t, courses.filter((c) => c.tag === t)])
    .filter(([, list]) => list.length);
  $app.innerHTML = `
  <div class="stack">
    ${cfg.has_key ? '' : keyFormHtml(cfg)}
    <div class="card stack">
      <h2>Add a course or video</h2>
      <form id="import-form" class="row">
        <input class="grow" type="text" id="import-url" placeholder="Paste a YouTube playlist or video link" required ${cfg.has_key ? '' : 'disabled'}>
        <input type="text" id="import-tag" list="tag-list" placeholder="Tag" value="${esc(DEFAULT_TAGS[0])}" size="12" ${cfg.has_key ? '' : 'disabled'}>
        <datalist id="tag-list">${tagOptions(tags)}</datalist>
        <button class="primary" type="submit" ${cfg.has_key ? '' : 'disabled'}>Import</button>
      </form>
      <div id="import-msg" class="small"></div>
    </div>
    ${groups.length ? groups.map(([t, list]) => `
      <section class="tag-group stack">
        <h2>${esc(t)} <span class="muted small">${list.length} course${list.length > 1 ? 's' : ''}</span></h2>
        <div class="grid">${list.map(courseCard).join('')}</div>
      </section>`).join('')
    : `<div class="card empty muted">Nothing here yet. Paste a playlist link to turn it into a course, or a video link to add a single video.</div>`}
  </div>`;

  if (!cfg.has_key) bindKeyForm(route);
  document.getElementById('import-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    const msg = document.getElementById('import-msg');
    btn.disabled = true;
    msg.className = 'small muted';
    msg.textContent = 'Importing…';
    try {
      const { id } = await api('POST', '/courses', {
        url: document.getElementById('import-url').value,
        tag: document.getElementById('import-tag').value,
      });
      location.hash = `#/course/${id}`;
    } catch (err) {
      msg.className = 'small error';
      msg.textContent = err.message;
      btn.disabled = false;
    }
  });
}

// ------------------------------------------------------------------ tracker

const dkey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const pdate = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const hm = (sec) => {
  const m = Math.round(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};
let trackerState = { range: 'week', offset: 0, view: 'bars' };
try { Object.assign(trackerState, JSON.parse(localStorage.getItem('asthra-tracker') || '{}'), { offset: 0 }); } catch (e) { /* defaults */ }
const saveTrackerState = () => { try { localStorage.setItem('asthra-tracker', JSON.stringify({ range: trackerState.range, view: trackerState.view })); } catch (e) { /* ignore */ } };

function trackerPeriod(range, offset, today) {
  if (range === 'all') return null;
  if (range === 'day') { const d = addDays(today, offset); return { start: d, end: d, label: d.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' }), unit: 'hour' }; }
  if (range === 'week') {
    const s = addDays(mondayOf(today), offset * 7), e = addDays(s, 6);
    return { start: s, end: e, unit: 'day', label: `${s.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${e.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` };
  }
  if (range === 'month') {
    const s = new Date(today.getFullYear(), today.getMonth() + offset, 1), e = new Date(s.getFullYear(), s.getMonth() + 1, 0);
    return { start: s, end: e, unit: 'day', label: s.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) };
  }
  const y = today.getFullYear() + offset;
  return { start: new Date(y, 0, 1), end: new Date(y, 11, 31), unit: 'month', label: String(y) };
}

function barChart(buckets, goalSec) {
  const max = Math.max(...buckets.map((b) => b.sec), goalSec || 60, 60);
  return `<div class="chart" role="img" aria-label="Watch time chart">${buckets.map((b) => `
    <div class="col" title="${esc(b.title)}: ${b.sec ? hm(b.sec) : 'nothing'}">
      <div class="val small muted">${buckets.length <= 14 ? (b.sec >= 60 ? hm(b.sec).replace(' min', 'm').replace(' h ', 'h ') : '0') : ''}</div>
      <div class="plot">${goalSec ? `<i class="goalline" style="bottom:${(100 * goalSec / max).toFixed(1)}%"></i>` : ''}<div class="barv${b.today ? ' today' : ''}" style="height:${Math.round((100 * b.sec) / max)}%"></div></div>
      <div class="lab small muted">${esc(b.label)}</div>
    </div>`).join('')}</div>`;
}

function pieChart(buckets) {
  const total = buckets.reduce((a, b) => a + b.sec, 0);
  const zero = buckets.filter((b) => b.sec < 60);
  const color = (i) => `hsl(${(i * 47) % 360} 55% 52%)`;
  let acc = 0;
  const stops = buckets.map((b, i) => {
    const from = acc; acc += total ? (100 * b.sec) / total : 0;
    return b.sec ? `${color(i)} ${from.toFixed(2)}% ${acc.toFixed(2)}%` : null;
  }).filter(Boolean).join(', ');
  return `<div class="pie-wrap"><div class="pie" role="img" aria-label="Share of watch time" style="background:${total ? `conic-gradient(${stops})` : 'var(--line)'}"></div>
    <div class="legend-box"><ul class="legend">${buckets.map((b, i) => (b.sec >= 60 ? `<li><i style="background:${color(i)}"></i>${esc(b.title)}
      <span class="muted small">${hm(b.sec)} · ${Math.round((100 * b.sec) / total)}%</span></li>` : '')).join('')}</ul>
      ${zero.length ? `<div class="muted small">${zero.length} with 0 min: ${esc(zero.map((b) => b.label).join(', '))}</div>` : ''}</div></div>`;
}

function heatmap(map, today, goalSec, frozen) {
  const start = mondayOf(addDays(today, -7 * 52));
  const max = Math.max(...Object.values(map).map((d) => d.seconds), 1);
  let cols = '';
  for (let w = 0; w < 53; w++) {
    let cells = '';
    for (let i = 0; i < 7; i++) {
      const d = addDays(start, w * 7 + i), k = dkey(d), sec = map[k]?.seconds || 0;
      if (d > today) { cells += '<i class="cell blank"></i>'; continue; }
      const lvl = sec < 60 ? 0 : Math.min(4, 1 + Math.floor((3.999 * sec) / max));
      const fr = frozen.has(k), met = sec >= goalSec;
      cells += `<i class="cell l${lvl}${fr ? ' frozen' : ''}${met ? ' met' : ''}" title="${esc(d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }))}: ${sec >= 60 ? hm(sec) : 'nothing'}${fr ? ' · streak freeze used' : met ? ' · goal met' : ''}"></i>`;
    }
    cols += `<div class="wk">${cells}</div>`;
  }
  return `<div class="heat">${cols}</div>`;
}

async function viewTracker(q = new URLSearchParams()) {
  if (q.get('view')) trackerState.view = q.get('view') === 'pie' ? 'pie' : 'bars';
  if (['day', 'week', 'month', 'year', 'all'].includes(q.get('range'))) trackerState.range = q.get('range');
  const [stats, { courses }] = await Promise.all([api('GET', '/stats'), api('GET', '/courses')]);
  const today = pdate(stats.today);
  const map = Object.fromEntries(stats.days.map((d) => [d.day, d]));
  saveTrackerState();
  const { range, offset, view } = trackerState;
  const per = trackerPeriod(range, offset, today);
  const inRange = (k) => !per || (k >= dkey(per.start) && k <= dkey(per.end));
  const rows = stats.days.filter((d) => inRange(d.day));
  const sum = (f) => rows.reduce((a, d) => a + f(d), 0);
  const total = sum((d) => d.seconds), finished = sum((d) => d.done);
  const activeDays = rows.filter((d) => d.seconds >= 60).length;
  const st = stats.streak, goalSec = stats.goal_min * 60;
  const frozen = new Set(st.frozen_days);
  const todaySec = map[stats.today]?.seconds || 0;
  const goalDays = rows.filter((d) => d.seconds >= goalSec).length;
  const goalPct = Math.min(100, Math.round((100 * todaySec) / goalSec));

  let buckets = [];
  if (per?.unit === 'day') {
    for (let d = new Date(per.start); d <= per.end; d = addDays(d, 1)) {
      buckets.push({ sec: map[dkey(d)]?.seconds || 0, today: dkey(d) === stats.today,
        title: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
        label: range === 'week' ? d.toLocaleDateString('en-US', { weekday: 'short' }) : String(d.getDate()) });
    }
  } else if (per?.unit === 'hour') {
    const tags = map[dkey(per.start)]?.tags || {};
    buckets = Object.entries(tags).map(([t, sec]) => ({ sec, today: false, title: t, label: t }));
    if (!buckets.length) buckets = [{ sec: 0, today: false, title: 'Nothing watched', label: 'None' }];
  } else if (per?.unit === 'month') {
    for (let m = 0; m < 12; m++) {
      const pre = `${per.start.getFullYear()}-${String(m + 1).padStart(2, '0')}`;
      const mm = new Date(per.start.getFullYear(), m, 1);
      buckets.push({ sec: stats.days.filter((d) => d.day.startsWith(pre)).reduce((a, d) => a + d.seconds, 0),
        today: dkey(today).startsWith(pre), title: mm.toLocaleDateString('en-US', { month: 'long' }),
        label: mm.toLocaleDateString('en-US', { month: 'short' }) });
    }
  } else if (range === 'all') {
    const byMonth = {};
    stats.days.forEach((d) => { byMonth[d.day.slice(0, 7)] = (byMonth[d.day.slice(0, 7)] || 0) + d.seconds; });
    buckets = Object.keys(byMonth).sort().map((k) => {
      const mm = pdate(`${k}-01`);
      return { sec: byMonth[k], today: false, title: mm.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
        label: mm.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }) };
    });
  }

  const tagSec = {};
  rows.forEach((d) => Object.entries(d.tags).forEach(([t, s]) => { tagSec[t] = (tagSec[t] || 0) + s; }));
  const tagRows = Object.entries(tagSec).sort((a, b) => b[1] - a[1]);
  const tagMax = tagRows.length ? tagRows[0][1] : 1;
  const active = courses.filter((c) => c.lesson_count && c.percent > 0 && c.percent < 100);
  const doneCourses = courses.filter((c) => c.lesson_count && c.percent >= 100 && !isVideo(c));
  const tab = (r, t) => `<button class="tab${r === range ? ' on' : ''}" data-range="${r}">${t}</button>`;

  $app.innerHTML = `
  <div class="stack">
    <h1>Tracker</h1>
    <div class="row tabs">
      ${tab('day', 'Day')}${tab('week', 'Week')}${tab('month', 'Month')}${tab('year', 'Year')}${tab('all', 'All time')}
      ${per ? `<span class="grow"></span><button id="t-prev" aria-label="Previous">‹</button>
        <b class="period">${esc(per.label)}</b>
        <button id="t-next" aria-label="Next" ${offset >= 0 ? 'disabled' : ''}>›</button>
        ${offset ? '<button id="t-now" class="linkish small">Today</button>' : ''}` : ''}
    </div>
    <div class="stats">
      <div class="card stat"><div class="n">${hm(total)}</div><div class="muted small">Time watched</div></div>
      <div class="card stat"><div class="n">${finished}</div><div class="muted small">Lessons finished</div></div>
      <div class="card stat"><div class="n">${activeDays}</div><div class="muted small">Active days</div></div>
      <div class="card stat"><div class="n">${st.current} <span class="small muted">day${st.current === 1 ? '' : 's'}</span></div><div class="muted small">Goal streak · best ${st.best}</div></div>
    </div>
    <div class="card stack goal">
      <div class="row"><h2 class="grow">Daily goal</h2>
        <form id="goal-form" class="row small muted">Goal
          <input type="number" id="goal-input" min="1" max="600" value="${stats.goal_min}" style="width:72px"> min a day
          <button type="submit">Save</button></form></div>
      <div class="row"><div class="grow">${bar(goalPct)}</div>
        <b>${hm(todaySec)} of ${stats.goal_min} min</b></div>
      <div class="muted small">${todaySec >= goalSec ? 'Goal reached today. Nice work.' : `${hm(goalSec - todaySec)} to go today.`}
        ${range !== 'day' && per ? ` ${goalDays} goal day${goalDays === 1 ? '' : 's'} in this period.` : ''}</div>
      <div class="freezes" title="A freeze is earned for every 7 goal days in a row (max 2). It covers one missed day automatically.">
        ${[0, 1].map((i) => `<span class="fz${i < st.freezes ? ' on' : ''}">❄</span>`).join('')}
        <span class="muted small">${st.freezes} streak freeze${st.freezes === 1 ? '' : 's'} banked · earn one for every 7 goal days in a row; it covers a missed day automatically</span></div>
    </div>
    ${true ? `<div class="card stack"><div class="row"><h2 class="grow">Time watched${range === 'day' ? ' by topic' : ''}</h2>
      <button class="tab${view === 'bars' ? ' on' : ''}" data-view="bars">Bars</button><button class="tab${view === 'pie' ? ' on' : ''}" data-view="pie">Pie</button></div>
      ${buckets.length ? (view === 'pie' ? pieChart(buckets) : barChart(buckets, per?.unit === 'day' ? goalSec : 0)) : '<p class="muted">Nothing tracked yet. Watch something and it shows up here.</p>'}</div>` : ''}
    ${tagRows.length ? `<div class="card stack"><h2>By topic</h2>${tagRows.map(([t, s]) => `
      <div class="tagrow"><span>${esc(t)}</span>${bar((100 * s) / tagMax)}<span class="muted small">${hm(s)}</span></div>`).join('')}</div>` : ''}
    <div class="card stack"><h2>Last 12 months</h2>${heatmap(map, today, goalSec, frozen)}
      <div class="muted small">Each square is a day; darker means more time watched. A ring marks a day that met your goal, and a blue square is a day a streak freeze covered.</div></div>
    <div class="card stack"><h2>Courses</h2>
      ${active.length ? active.map((c) => `<div class="tagrow"><a href="#/course/${c.id}">${esc(c.title)}</a>${bar(c.percent)}<span class="muted small">${c.percent}%</span></div>`).join('') : '<p class="muted">No course in progress.</p>'}
      <div class="muted small">${doneCourses.length} course${doneCourses.length === 1 ? '' : 's'} completed so far.</div></div>
    <p class="muted small">${stats.tracking_since ? `Watch time has been tracked since ${esc(fmtDate(pdate(stats.tracking_since).getTime() / 1000))}. Lessons finished earlier are counted by the day they were finished.` : 'Watch time is tracked from now on. Lessons finished earlier are counted by the day they were finished.'}</p>
  </div>`;

  $app.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => {
    trackerState = { ...trackerState, range: b.dataset.range, offset: 0 }; route();
  }));
  $app.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => { trackerState.view = b.dataset.view; route(); }));
  const step = (n) => () => { trackerState.offset += n; route(); };
  document.getElementById('goal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('POST', '/goal', { minutes: +document.getElementById('goal-input').value });
      toast('Goal saved.');
      route();
    } catch (err) { toast(err.message); }
  });
  document.getElementById('t-prev')?.addEventListener('click', step(-1));
  document.getElementById('t-next')?.addEventListener('click', step(1));
  document.getElementById('t-now')?.addEventListener('click', () => { trackerState.offset = 0; route(); });
}

// ------------------------------------------------------------------ course page

function lessonRow(c, l, n, { compact = false, current = false } = {}) {
  const partial = l.available && !l.done && l.progress_s > 5;
  const title = l.available
    ? `<a class="ttl" href="#/watch/${c.id}/${l.id}">${esc(l.title)}</a>`
    : `<span class="ttl">${esc(l.title)}</span>`;
  const note = !l.available
    ? `<div class="muted small">${esc(l.unavailable_reason || 'Unavailable')}${l.player_error && !compact ? ` · <button class="linkish small" data-retry="${l.id}">Try again</button>` : ''}</div>`
    : (partial && !compact ? bar(pct(l)) : '');
  const toggle = compact || !l.available ? ''
    : `<button class="linkish small" data-done="${l.id}" data-val="${l.done ? 0 : 1}">${l.done ? 'Undo' : 'Mark done'}</button>`;
  return `<li class="lesson${l.available ? '' : ' unavailable'}${current ? ' current' : ''}" ${current ? 'id="current-lesson"' : ''}>
    <span class="num">${n}</span>${statusIcon(l)}<div>${title}${note}</div>
    <span class="dur">${l.duration_s ? fmt(l.duration_s) : ''}</span>${compact ? '' : `<span>${toggle}</span>`}
  </li>`;
}

function bindLessonButtons(root, after) {
  root.querySelectorAll('[data-done]').forEach((b) => b.addEventListener('click', async () => {
    await api('POST', `/lessons/${b.dataset.done}/done`, { done: b.dataset.val === '1' });
    after();
  }));
  root.querySelectorAll('[data-retry]').forEach((b) => b.addEventListener('click', async () => {
    await api('POST', `/lessons/${b.dataset.retry}/retry`, {});
    after();
  }));
}

async function viewCourse(id) {
  const [{ course: c, lessons }, { courses }] = await Promise.all([
    api('GET', `/courses/${id}`), api('GET', '/courses')]);
  const tags = [...new Set([...DEFAULT_TAGS, ...courses.map((x) => x.tag)])];
  const started = c.watched_s > 0 || c.done_count > 0;

  $app.innerHTML = `
  <div class="stack">
    <a href="#/">← Library</a>
    <div class="card course-head">
      <div class="thumb" style="background-image:url('${esc(c.thumbnail || '')}')"></div>
      <div class="stack">
        <div>
          <h1>${esc(c.title)}</h1>
          <div class="muted">${esc(c.channel || '')}${c.channel ? ' · ' : ''}${sizeText(c)}
            ${c.unavailable_count ? ` · ${c.unavailable_count} unavailable` : ''}</div>
        </div>
        ${bar(c.percent)}
        <div class="muted small">${isVideo(c) ? '' : `${c.done_count}/${c.lesson_count} done · `}${c.percent}% watched · speed ${c.speed}× (remembered)</div>
        <div class="row">
          ${c.resume_lesson_id
            ? `<a class="btn primary" href="#/watch/${c.id}/${c.resume_lesson_id}">${started ? 'Resume' : isVideo(c) ? 'Watch' : 'Start course'}</a>`
            : `<span class="muted">${c.lesson_count ? (isVideo(c) ? 'Watched ✓' : 'Course completed ✓') : ''}</span>`}
          <label class="row small muted">Tag
            <input type="text" id="tag-input" list="tag-list" value="${esc(c.tag)}" size="12">
            <datalist id="tag-list">${tagOptions(tags)}</datalist>
          </label>
          <button id="sync-btn" title="${isVideo(c) ? 'Refresh the video title and details' : 'Fetch videos the creator added or removed'}">Re-sync</button>
          <button id="delete-btn" class="danger">Delete</button>
        </div>
        <div class="muted small">Imported ${new Date(c.created_at * 1000).toLocaleDateString()} · last synced ${new Date(c.synced_at * 1000).toLocaleDateString()}</div>
      </div>
    </div>
    <div class="card"><ul class="lessons" id="lesson-list">
      ${lessons.map((l, i) => lessonRow(c, l, i + 1)).join('')}
    </ul></div>
  </div>`;

  bindLessonButtons($app, route);
  document.getElementById('tag-input').addEventListener('change', async (e) => {
    await api('PATCH', `/courses/${id}`, { tag: e.target.value });
    toast('Tag updated.');
  });
  document.getElementById('sync-btn').addEventListener('click', async (e) => {
    e.target.disabled = true;
    e.target.textContent = 'Syncing…';
    try {
      const r = await api('POST', `/courses/${id}/sync`);
      toast(isVideo(c) ? 'Video details refreshed.' : `Synced: ${r.added} added, ${r.removed} removed.`);
      route();
    } catch (err) {
      toast(err.message);
      e.target.disabled = false;
      e.target.textContent = 'Re-sync';
    }
  });
  document.getElementById('delete-btn').addEventListener('click', async () => {
    if (!confirm(`Delete "${c.title}" and its progress?`)) return;
    await api('DELETE', `/courses/${id}`);
    location.hash = '#/';
  });
}

// ------------------------------------------------------------------ YouTube IFrame API

let ytReady;
function loadYouTubeApi() {
  if (!ytReady) {
    ytReady = new Promise((resolve, reject) => {
      window.onYouTubeIframeAPIReady = resolve;
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => { ytReady = null; reject(new Error('Could not load the YouTube player. Check your internet connection.')); };
      document.head.appendChild(s);
    });
  }
  return ytReady;
}

// ------------------------------------------------------------------ watch page

async function viewWatch(courseId, lessonId, token) {
  const { course, lessons } = await api('GET', `/courses/${courseId}`);
  const idx = lessons.findIndex((l) => l.id === lessonId);
  if (idx < 0) { location.hash = `#/course/${courseId}`; return; }
  const lesson = lessons[idx];
  const next = lessons.slice(idx + 1).find((l) => l.available);
  const prev = lessons.slice(0, idx).reverse().find((l) => l.available);
  const watchHref = (l) => `#/watch/${courseId}/${l.id}`;
  const backHref = isVideo(course) ? '#/' : `#/course/${courseId}`;
  const backText = isVideo(course) ? 'Back to library' : 'Back to course';

  $app.innerHTML = `
  <div class="watch${isVideo(course) ? ' single' : ''}">
    <div>
      <div class="player-shell" id="shell">
        <div class="stage paused" id="stage">
          <div id="yt-player"></div>
          <div class="shield" id="shield" title="Click to play/pause, double-click for fullscreen"><div class="bigplay"></div></div>
          <div class="endcard" id="endcard"></div>
        </div>
        <div class="controls">
          <button id="c-play" title="Play/pause (Space)">▶</button>
          <button id="c-back" title="Back 10 s (←)">−10</button>
          <button id="c-fwd" title="Forward 10 s (→)">+10</button>
          <span class="time" id="c-time">0:00 / ${fmt(lesson.duration_s)}</span>
          <input type="range" id="c-seek" min="0" max="${lesson.duration_s || 0}" step="1" value="0" aria-label="Seek">
          <button id="c-cc" title="Captions on/off (C)" aria-pressed="false">CC</button>
          <button id="c-mute" title="Mute (M)">🔊</button>
          <input type="range" class="vol" id="c-vol" min="0" max="100" aria-label="Volume">
          <select id="c-speed" title="Speed (remembered for this course)"></select>
          <button id="c-full" title="Fullscreen (F)">⛶</button>
        </div>
      </div>
      <div class="watch-meta stack">
        <a href="${backHref}">← ${isVideo(course) ? 'Library' : esc(course.title)}</a>
        <div>
          <h1>${esc(lesson.title)}</h1>
          <div class="muted">${isVideo(course) ? esc(lesson.channel || '') : `Lesson ${idx + 1} of ${lessons.length}${lesson.channel ? ` · ${esc(lesson.channel)}` : ''}`}</div>
        </div>
        <div class="row">
          ${prev ? `<a class="btn" href="${watchHref(prev)}">← Previous</a>` : ''}
          ${next ? `<a class="btn" href="${watchHref(next)}">Next lesson →</a>` : ''}
          <button id="done-btn"></button>
        </div>
        <div class="kbd"><kbd>Space</kbd> play/pause · <kbd>←</kbd><kbd>→</kbd> 10 s · <kbd>&lt;</kbd><kbd>&gt;</kbd> speed · <kbd>M</kbd> mute · <kbd>C</kbd> captions · <kbd>F</kbd> fullscreen · <kbd>N</kbd> next</div>
      </div>
    </div>
    ${isVideo(course) ? '' : `<aside class="card side">
      <h2>${esc(course.title)}</h2>
      <div class="muted small">${course.done_count}/${course.lesson_count} done</div>
      <ul class="lessons">${lessons.map((l, i) => lessonRow(course, l, i + 1, { compact: true, current: l.id === lessonId })).join('')}</ul>
    </aside>`}
  </div>`;
  document.getElementById('current-lesson')?.scrollIntoView({ block: 'center' });

  const stage = document.getElementById('stage');
  const endcard = document.getElementById('endcard');
  const shell = document.getElementById('shell');
  const playBtn = document.getElementById('c-play');
  const seek = document.getElementById('c-seek');
  const timeEl = document.getElementById('c-time');
  const muteBtn = document.getElementById('c-mute');
  const volEl = document.getElementById('c-vol');
  const speedSel = document.getElementById('c-speed');
  const doneBtn = document.getElementById('done-btn');

  let done = lesson.done;
  const renderDone = () => { doneBtn.textContent = done ? '✓ Done (undo)' : 'Mark as done'; };
  renderDone();
  doneBtn.addEventListener('click', async () => {
    const r = await api('POST', `/lessons/${lesson.id}/done`, { done: !done });
    done = r.done;
    renderDone();
  });

  const showEndcard = (cls, html) => {
    endcard.innerHTML = html;
    stage.classList.add(cls);
    endcard.querySelector('[data-replay]')?.addEventListener('click', () => {
      stage.classList.remove('ended');
      player.seekTo(0, true);
      player.playVideo();
    });
    endcard.querySelector('[data-reload]')?.addEventListener('click', route);
  };
  const nextBtnHtml = next ? `<a class="btn primary" href="${watchHref(next)}">Next: ${esc(next.title)}</a>` : '';

  if (!lesson.available) {
    showEndcard('errored', `<h2>This ${isVideo(course) ? 'video' : 'lesson'} can't play here</h2><p class="muted">${esc(lesson.unavailable_reason || '')}</p>
      <div class="row">${nextBtnHtml}<a class="btn" href="${backHref}">${backText}</a></div>`);
    return;
  }

  await loadYouTubeApi();
  if (token !== routeToken) return; // the user navigated away while the API loaded

  const PS = YT.PlayerState;
  let player = null, timer = null, duration = lesson.duration_s, hasPlayed = false, ended = false;
  let dragging = false, lastSaved = 0, watchedAcc = 0, lastTick = Date.now();
  const startAt = lesson.done || (duration && lesson.progress_s >= duration - 5) ? 0 : Math.floor(lesson.progress_s);
  const savedVol = +(localStorage.getItem('asthra-volume') ?? 100);
  const savedMute = localStorage.getItem('asthra-muted') === '1';
  volEl.value = savedVol;
  let captionsOn = localStorage.getItem('asthra-captions') === '1'; // off unless you turn them on
  const ccBtn = document.getElementById('c-cc');
  const applyCaptions = () => {
    ccBtn.classList.toggle('on', captionsOn);
    ccBtn.setAttribute('aria-pressed', String(captionsOn));
    try {
      if (captionsOn) { player.loadModule('captions'); player.setOption('captions', 'track', { languageCode: 'en' }); }
      else player.unloadModule('captions');
    } catch (e) { /* the player may not have loaded the module yet; retried when playback starts */ }
  };
  const toggleCaptions = () => {
    captionsOn = !captionsOn;
    localStorage.setItem('asthra-captions', captionsOn ? '1' : '0');
    applyCaptions();
    toast(captionsOn ? 'Captions on' : 'Captions off');
  };

  const now = () => (player && typeof player.getCurrentTime === 'function' ? player.getCurrentTime() : null);
  const progressUrl = `/api/lessons/${lesson.id}/progress`;
  function save(pos, useBeacon = false) {
    if (pos == null || !hasPlayed) return;
    const body = { position: pos, duration, watched: Math.round(watchedAcc * 10) / 10 };
    watchedAcc = 0;
    if (useBeacon) {
      navigator.sendBeacon(progressUrl, new Blob([JSON.stringify(body)], { type: 'application/json' }));
      return;
    }
    api('POST', `/lessons/${lesson.id}/progress`, body)
      .then((r) => { if (r.done && !done) { done = true; renderDone(); } })
      .catch(() => {});
  }

  const toggle = () => {
    if (ended) return;
    player.getPlayerState() === PS.PLAYING ? player.pauseVideo() : player.playVideo();
  };
  const skip = (d) => { const t = now(); if (t != null) player.seekTo(Math.max(0, Math.min(duration || Infinity, t + d)), true); };
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : shell.requestFullscreen());
  const renderMute = () => { muteBtn.textContent = player.isMuted() ? '🔇' : '🔊'; };
  const toggleMute = () => {
    player.isMuted() ? player.unMute() : player.mute();
    setTimeout(() => { renderMute(); localStorage.setItem('asthra-muted', player.isMuted() ? '1' : '0'); }, 50);
  };
  const stepSpeed = (dir) => {
    const rates = [...speedSel.options].map((o) => +o.value);
    const i = rates.indexOf(player.getPlaybackRate());
    const r = rates[Math.max(0, Math.min(rates.length - 1, i + dir))];
    if (r) player.setPlaybackRate(r);
  };

  function tick() {
    const t = now();
    const wall = Date.now();
    // Video seconds watched: real elapsed time x playback speed, only while playing.
    if (t != null && player.getPlayerState() === PS.PLAYING) {
      watchedAcc += Math.min((wall - lastTick) / 1000, 2) * (player.getPlaybackRate?.() || 1);
    }
    lastTick = wall;
    if (t == null) return;
    const d = player.getDuration?.() || 0;
    if (d > 0 && Math.abs(d - duration) > 1) { duration = d; seek.max = Math.floor(d); }
    if (!dragging) seek.value = t;
    timeEl.textContent = `${fmt(dragging ? +seek.value : t)} / ${fmt(duration)}`;
    if (player.getPlayerState() === PS.PLAYING && Date.now() - lastSaved > 5000) {
      lastSaved = Date.now();
      save(t);
    }
  }

  function onEnded() {
    ended = true;
    save(duration);
    done = true;
    renderDone();
    const allDone = lessons.every((l) => !l.available || l.done || l.id === lesson.id);
    showEndcard('ended', `<h2>${isVideo(course) ? 'Video complete ✓' : !next && allDone ? 'Course complete 🎉' : 'Lesson complete ✓'}</h2>
      <p class="muted">${esc(lesson.title)}</p>
      <div class="row">${nextBtnHtml}<button data-replay>Replay</button><a class="btn" href="${backHref}">${backText}</a></div>`);
  }

  player = new YT.Player('yt-player', {
    videoId: lesson.video_id,
    playerVars: {
      controls: 0, disablekb: 1, fs: 0, rel: 0, iv_load_policy: 3, playsinline: 1,
      modestbranding: 1, cc_load_policy: localStorage.getItem('asthra-captions') === '1' ? 1 : 0, autoplay: 1, start: startAt, origin: location.origin,
    },
    events: {
      onReady() {
        const d = player.getDuration();
        if (d > 0) duration = d;
        seek.max = Math.floor(duration);
        const rates = player.getAvailablePlaybackRates?.().filter((r) => r >= 0.25) || [1];
        speedSel.innerHTML = rates.map((r) => `<option value="${r}">${r}×</option>`).join('');
        const want = rates.reduce((a, b) => (Math.abs(b - course.speed) < Math.abs(a - course.speed) ? b : a), 1);
        speedSel.value = want;
        player.setPlaybackRate(want);
        player.setVolume(savedVol);
        if (savedMute) player.mute();
        renderMute();
        applyCaptions();
        player.playVideo();
        timer = setInterval(tick, 500);
      },
      onStateChange(e) {
        const s = e.data;
        const playing = s === PS.PLAYING || s === PS.BUFFERING;
        stage.classList.toggle('paused', !playing);
        playBtn.textContent = s === PS.PLAYING ? '❚❚' : '▶';
        if (s === PS.PLAYING) {
          if (!hasPlayed) applyCaptions(); // the captions module is only available once playback starts
          hasPlayed = true;
          if (ended) { ended = false; stage.classList.remove('ended'); }
        }
        if (s === PS.PAUSED) save(now());
        if (s === PS.ENDED) onEnded();
      },
      onPlaybackRateChange(e) {
        speedSel.value = e.data;
        if (e.data !== course.speed) {
          course.speed = e.data;
          api('PATCH', `/courses/${courseId}`, { speed: e.data }).catch(() => {});
        }
      },
      async onError(e) {
        const r = await api('POST', `/lessons/${lesson.id}/player-error`, { code: e.data }).catch(() => ({}));
        if (token !== routeToken) return;
        const reason = r.unavailable ? r.reason
          : e.data === 153 ? 'The player could not verify this page (error 153). Open the app at http://127.0.0.1:8765 and try again.'
          : `Playback error (code ${e.data}).`;
        showEndcard('errored', `<h2>This ${isVideo(course) ? 'video' : 'lesson'} can't play here</h2><p class="muted">${esc(reason)}</p>
          <div class="row">${nextBtnHtml}${r.unavailable ? '' : '<button data-reload>Try again</button>'}
          <a class="btn" href="${backHref}">${backText}</a></div>`);
      },
    },
  });

  // Controls. mousedown preventDefault keeps focus off the buttons so Space never double-fires.
  shell.querySelectorAll('.controls button').forEach((b) => b.addEventListener('mousedown', (e) => e.preventDefault()));
  const shield = document.getElementById('shield');
  shield.addEventListener('click', toggle);
  shield.addEventListener('dblclick', fullscreen);
  playBtn.addEventListener('click', toggle);
  document.getElementById('c-back').addEventListener('click', () => skip(-10));
  document.getElementById('c-fwd').addEventListener('click', () => skip(10));
  document.getElementById('c-full').addEventListener('click', fullscreen);
  muteBtn.addEventListener('click', toggleMute);
  ccBtn.addEventListener('click', toggleCaptions);
  volEl.addEventListener('input', () => {
    player.setVolume(+volEl.value);
    if (player.isMuted() && +volEl.value > 0) player.unMute();
    localStorage.setItem('asthra-volume', volEl.value);
    setTimeout(renderMute, 50);
  });
  seek.addEventListener('input', () => { dragging = true; timeEl.textContent = `${fmt(+seek.value)} / ${fmt(duration)}`; });
  seek.addEventListener('change', () => { dragging = false; player.seekTo(+seek.value, true); });
  speedSel.addEventListener('change', () => player.setPlaybackRate(+speedSel.value));

  function onKey(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
    const k = e.key;
    const actions = {
      ' ': toggle, k: toggle, K: toggle,
      ArrowLeft: () => skip(-10), j: () => skip(-10), J: () => skip(-10),
      ArrowRight: () => skip(10), l: () => skip(10), L: () => skip(10),
      c: toggleCaptions, C: toggleCaptions, f: fullscreen, F: fullscreen, m: toggleMute, M: toggleMute,
      '<': () => stepSpeed(-1), ',': () => stepSpeed(-1), '>': () => stepSpeed(1), '.': () => stepSpeed(1),
      n: () => next && (location.hash = watchHref(next)), N: () => next && (location.hash = watchHref(next)),
    };
    if (actions[k] && player?.getPlayerState) { e.preventDefault(); actions[k](); }
  }
  const onHide = () => { if (!ended) save(now(), true); };
  const onVisibility = () => { if (document.visibilityState === 'hidden') onHide(); };
  document.addEventListener('keydown', onKey);
  window.addEventListener('pagehide', onHide);
  document.addEventListener('visibilitychange', onVisibility);

  cleanup = () => {
    clearInterval(timer);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('pagehide', onHide);
    document.removeEventListener('visibilitychange', onVisibility);
    onHide();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    try { player.destroy(); } catch (e) { /* already gone */ }
  };
}

// ------------------------------------------------------------------ heartbeat
// Keeps a launcher-started server alive while any window is open, and says so if it has stopped.

let serverDown = false;
async function heartbeat() {
  try {
    const r = await fetch('/api/ping', { cache: 'no-store' });
    if (!r.ok) throw new Error();
    if (serverDown) { serverDown = false; document.getElementById('down-banner')?.remove(); }
  } catch {
    if (serverDown) return;
    serverDown = true;
    const b = document.createElement('div');
    b.id = 'down-banner';
    b.textContent = 'Asthra has stopped. Open it again with the Asthra launcher ' +
      '(Dock, Spotlight or ~/Applications). Your progress is saved.';
    document.body.prepend(b);
  }
}
setInterval(heartbeat, 60 * 1000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') heartbeat(); });

// ------------------------------------------------------------------ start

window.addEventListener('hashchange', route);
route();
