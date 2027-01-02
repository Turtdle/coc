// Lovely clan mini site. Reads data.json (rebuilt hourly by the clan bot; the long histories are in
// members/<tag>.json and cwl/<season>.json, fetched when opened) and renders
// everything client-side with hash routes: #/overview, #/news, #/members, #/war, #/war/<start>, #/cwl,
// #/cwl/<round>, #/cwl/scout/<clan tag without #>, #/cwl/history, #/cwl/history/<season>, #/streaks, #/streaks/top, #/leaderboards,
// #/player/<tag>; and, signed in, the Admin tab: #/admin[/log|/strikes|/veterans|/chat|/visits|/levels|/users|/password|/setup].
//
// data.json's "war" is whatever war is on right now, a regular war or a CWL round (the
// turtdle.github.io homepage reads it too). The War tab only shows regular wars ("war" when
// it's one, else "last_war"); a CWL round shows up on the CWL tab.
"use strict";

let DATA = null;
let MEMBERS = new Map();

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (n) => (n ?? 0).toLocaleString();
const pct = (x) => `${Math.round((x || 0) * 100)}%`;
const th = (level, cls = "") => (level ? `<img class="th ${cls}" src="img/th${level | 0}.png" alt="TH${level | 0}" title="Town Hall ${level | 0}">` : "");
// A Town Hall with no badge yet (a new level) shows as its "TH20" text, not a broken image. (Image errors
// don't bubble, hence capturing; the page's CSP rules out an inline onerror.)
document.addEventListener("error", (e) => { if (e.target.matches?.("img.th")) e.target.replaceWith(e.target.alt); }, true);
const stars = (n) => [0, 1, 2].map((i) => `<img class="star" src="img/star_${i < n ? "on" : "off"}.png" alt="">`).join("");
const star = `<img class="star" src="img/star_on.png" alt="★">`;
const when = (ts, opts = { month: "short", day: "numeric" }) => (ts ? new Date(ts * 1000).toLocaleString(undefined, opts) : "");
const ago = (ts) => {
  const s = Date.now() / 1000 - ts;
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};
const until = (ts) => {
  const s = Math.max(0, ts - Date.now() / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
};
// Progress is shown as a weekly pace only once there's a week of daily profile checks; before that,
// just the levels upgraded so far (one day projected to a week means little).
// Once it's weekly, members with less than a week of checks are left out of the boards for the same reason.
const PACE_DAYS = 7;
const weeklyPace = () => DATA.members.some((m) => m.progress?.days >= PACE_DAYS);
const paced = (weekly) => DATA.members.filter((m) => m.progress && (!weekly || m.progress.days >= PACE_DAYS));
const ordinal = (n) => `${n}${[11, 12, 13].includes(n % 100) ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;
const ROLES = { leader: "Leader", coLeader: "Co-leader", admin: "Elder", member: "Member" };
const ROLE_ORDER = { leader: 0, coLeader: 1, admin: 2, member: 3 };
const RESULT = { W: "Won", L: "Lost", T: "Tied", inWar: "Live", preparation: "Prep" };
const res = (r) => `<span class="res ${r}">${RESULT[r] || ""}</span>`;
// The Clash of Clans war icon: two crossed swords. Marks links that open a war.
const SWORDS = `<svg class="swords" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><g transform="rotate(45 32 32)"><path class="bl" d="M32 3L37.5 11V41h-11V11Z"/><path class="fu" d="M32 10V38"/><rect class="gd" x="19" y="40" width="26" height="6.5" rx="3.2"/><rect class="gr" x="28.8" y="46.5" width="6.4" height="10" rx="1.6"/><circle class="gd" cx="32" cy="59" r="3.8"/></g><g transform="rotate(-45 32 32)"><path class="bl" d="M32 3L37.5 11V41h-11V11Z"/><path class="fu" d="M32 10V38"/><rect class="gd" x="19" y="40" width="26" height="6.5" rx="3.2"/><rect class="gr" x="28.8" y="46.5" width="6.4" height="10" rx="1.6"/><circle class="gd" cx="32" cy="59" r="3.8"/></g></svg>`;
// A regular-war hit on a base that was already three-starred: shown, but not counted in stats.
const FREE_HIT = `<span class="free" title="That base was already three-starred, so this hit doesn't count in stats">free hit</span>`;
// A player's name, linked to their page while they're in the clan.
const who = (tag, name) => (tag && MEMBERS.has(tag) ? `<a href="#/player/${encodeURIComponent(tag)}">${esc(name)}</a>` : esc(name));
// (Joined with spaces: each name stays whole, and the line can wrap between them on a phone.)
const names = (items) => `<p class="names">${items.map((x) => `<span class="n">${x}</span>`).join(" ")}</p>`;
// Figures in a row between rules: [[value html, label, class], ...]; falsy entries are skipped.
const ledger = (items, cls = "") => `<div class="ledger ${cls}"><div class="in">${items.filter(Boolean)
  .map(([value, label, cls = ""]) => `<div><b class="${cls}">${value}</b><span>${esc(label)}</span></div>`).join("")}</div></div>`;

// Member events: [{ts, tag, name, kind, old, new, by?}]. data.json only has the good news (joins,
// promotions, Town Hall upgrades, renames, milestones); the admin side adds leaves, demotions and
// warnings, with who did it.
function eventText(e) {
  const n = `<b>${who(e.tag, e.name)}</b>`, role = (r) => esc(ROLES[r] || r || "?");
  const text = {
    join: () => `${n} joined the clan ${th(e.new, "small")}`,
    rejoin: () => `${n} came back to the clan`,
    leave: () => `${n} left the clan`,
    promote: () => `${n} was promoted to ${role(e.new)}`,
    demote: () => `${n} was demoted to ${role(e.new)}`,
    th: () => `${n} upgraded to Town Hall ${esc(e.new)} ${th(e.new, "small")}`,
    rename: () => `<b>${esc(e.old)}</b> is now called ${n}`,
    milestone: () => `${n} ${esc(String(e.new || "").replace(/\s*\u2b50\ufe0f?\s*$/, ""))}`,
    warned: () => `${n} was warned`,
    veteran: () => `${n} is now a clan veteran${e.new ? ` <span class="muted">· ${esc(e.new)}</span>` : ""}`,
    unveteran: () => `${n} is no longer a clan veteran`,
  }[e.kind];
  return text ? text() : `${n}: ${esc(e.kind)}`;
}

function newsList(items, showBy = false) {
  if (!items.length) return `<p class="empty">Nothing yet.</p>`;
  return `<ol class="news">${items.map((e) => `<li><span class="d">${when(e.ts)}</span>
    <span>${eventText(e)}${showBy && e.by ? ` <span class="by">· ${esc(e.by)}</span>` : ""}</span></li>`).join("")}</ol>`;
}

function result(r) {
  if (r.state !== "warEnded") return ["preparation", "inWar"].includes(r.state) ? r.state : "";
  const a = [r.stars[0], r.pct[0]], b = [r.stars[1], r.pct[1]];
  return a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]) ? "W" : a[0] === b[0] && a[1] === b[1] ? "T" : "L";
}

function seasonName(s) {
  const [y, m] = (s || "").split("-");
  return m ? new Date(+y, +m - 1).toLocaleString(undefined, { month: "long", year: "numeric" }) : esc(s);
}

// Files next to data.json with what most visitors never open (a member's whole attack history, a past CWL
// season's line-ups): fetched when asked for, once per visit. Throws when one can't be loaded.
const EXTRA = new Map();
async function loadExtra(path) {
  if (!EXTRA.has(path)) {
    const r = await fetch(`${path}?v=${DATA.generated_at}`);
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    EXTRA.set(path, await r.json());
  }
  return EXTRA.get(path);
}

const FIRST_ROWS = 10;
// Who hit whom in a member's recent attacks or defenses, with the Town Halls as they were in that war:
// "[their TH] → #3 [target TH]", or for a defense "#3 [attacker TH] → [their TH]". (Older data may lack theirs.)
function hitLine(from, to, theirsLast = false) {
  const mine = (level) => (level ? th(level, "small") : `<span class="muted">?</span>`);
  return theirsLast ? `${from} <span class="muted">→</span> ${mine(to)}` : `${mine(from)} <span class="muted">→</span> ${to}`;
}

// A table of the first FIRST_ROWS rows, with a button that shows all of them (and back). `total` is how many
// there are when data.json only carries the newest, and load() then fetches them all.
function firstRows(rows, columns, noun, total = 0, load = null) {
  total = Math.max(total, rows.length);
  if (total <= FIRST_ROWS) return table(rows, columns);
  const id = `f${Math.random().toString(36).slice(2)}`;
  const body = (all, failed) => table(all ? rows : rows.slice(0, FIRST_ROWS), columns)
    + `<button type="button" class="show-all">${all ? `Show the latest ${FIRST_ROWS}` : `Show all ${num(total)} ${noun}`}</button>`
    + (failed ? `<p class="note" role="alert">Couldn't load the rest. Try again in a moment.</p>` : "");
  const wire = (all) => {
    const box = document.getElementById(id);
    if (!box) return;
    const button = box.querySelector(".show-all");
    button.onclick = async () => {
      let failed = false;
      if (!all && rows.length < total) {
        button.disabled = true;
        button.textContent = "Loading…";
        try { const got = await load(); total = got.length; rows = got; } catch (e) { failed = true; }
      }
      const open = failed ? all : !all;
      box.innerHTML = body(open, failed);
      wire(open);
    };
  };
  setTimeout(() => wire(false));
  return `<div id="${id}">${body(false)}</div>`;
}

// A sortable table: columns = [{label, key(row) -> sort value, html(row), num}]
function table(rows, columns, sortKey = null, sortDir = -1, rowClass = () => "", cls = "") {
  const id = `t${Math.random().toString(36).slice(2)}`;
  setTimeout(() => {
    const el = document.getElementById(id);
    if (!el) return;
    let state = { col: sortKey, dir: sortDir };
    const heads = el.querySelectorAll("th");
    const draw = () => {
      const sorted = [...rows];
      if (state.col !== null) {
        const key = columns[state.col].key;
        sorted.sort((a, b) => {
          const x = key(a), y = key(b);
          return (x < y ? -1 : x > y ? 1 : 0) * state.dir;
        });
      }
      el.querySelector("tbody").innerHTML = sorted
        .map((r) => `<tr class="${rowClass(r)}">${columns.map((c) => `<td class="${c.num ? "num" : ""} ${c.center ? "mid" : ""} ${c.wrap ? "wrap" : ""}">${c.html(r)}</td>`).join("")}</tr>`)
        .join("");
      heads.forEach((h, i) => {
        if (i === state.col) {
          h.dataset.dir = state.dir;
          h.setAttribute("aria-sort", state.dir === 1 ? "ascending" : "descending");
        } else {
          delete h.dataset.dir;
          h.removeAttribute("aria-sort");
        }
      });
    };
    heads.forEach((h, i) =>  // (on the whole header: its button, for the keyboard, bubbles up to it)
      h.addEventListener("click", () => {
        if (!columns[i].key) return;
        state = { col: i, dir: state.col === i ? -state.dir : -1 };
        draw();
      })
    );
    draw();
  });
  return `<div class="sheet"><table id="${id}" class="${cls}"><thead><tr>${columns
    .map((c) => `<th class="${c.num ? "num" : ""} ${c.center ? "mid" : ""} ${c.key ? "sort" : ""}">${c.key ? `<button type="button">${esc(c.label)}</button>` : esc(c.label)}</th>`)
    .join("")}</tr></thead><tbody></tbody></table></div>`;
}

// Ranked names: items = [[{tag, name, th?}, value html, detail], ...]
function rankList(items) {
  if (!items.length) return `<p class="empty">Nothing recorded yet.</p>`;
  return `<ol class="ranks">${items
    .map(([m, value, detail], i) => `<li><span class="rank r${i + 1}">${i + 1}</span>
      <span class="who">${th(m.th ?? MEMBERS.get(m.tag)?.th, "small")} ${who(m.tag, m.name)}<small>${esc(detail)}</small></span>
      <b class="value ${i ? "" : "gold"}">${value}</b></li>`)
    .join("")}</ol>`;
}

// ---------------------------------------------------------------- wars
function scoreboard(w, href = null) {
  const status = {
    preparation: w.start ? `Preparation day · battle starts in <b>${until(w.start)}</b>` : "Preparation day",
    inWar: w.end ? `Battle day · ends in <b>${until(w.end)}</b>` : "Battle day",
    warEnded: w.end ? `Ended ${ago(w.end)}` : "Final",
  }[w.state] || "";
  const what = w.kind === "cwl" ? `CWL round ${w.round}` : `${w.us.size} v ${w.them.size} war`;
  const side = (s, cls) => {
    const badge = s.badge ? `<img class="cb" src="${esc(s.badge)}" alt="">` : "";
    const line = [`${(s.pct || 0).toFixed(1)}%`, s.used != null ? `${s.used}/${s.total} attacks` : ""].filter(Boolean).join(" · ");
    const name = `<span class="clan">${esc(s.name)}<small>${line}</small></span>`;
    return `<div class="side ${cls}">${cls === "us" ? badge + name : name + badge}</div>`;
  };
  const pts = w.state === "preparation" ? `<span class="dash">vs</span>` : `${w.us.stars}${star}${w.them.stars}`;
  const inner = `<p class="status">${esc(what)} · ${status}</p>
    <div class="sb">${side(w.us, "us")}<div class="pts">${pts}</div>${side(w.them, "them")}</div>`;
  return href ? `<a class="now scoreboard" href="${href}">${inner}<span class="sb-go">${SWORDS}Open the war <span aria-hidden="true">→</span></span></a>`
    : `<div class="scoreboard">${inner}</div>`;
}

// How an attack did against par for its Town Hall gap, in attack-rating points (wars.py vs_par): green
// above, red below. Nothing for free hits and clean-ups, which the rating doesn't count.
function parBadge(v) {
  if (typeof v !== "number") return "";
  const cls = v > 0 ? "up" : v < 0 ? "down" : "even";
  const text = v > 0 ? `+${v}` : v < 0 ? `−${-v}` : "±0";
  return ` <span class="par ${cls}" title="Against par for this Town Hall gap, in attack-rating points">${text}</span>`;
}

function lineupTable(lineup, pending) {
  return table(lineup, [
    { label: "#", key: (m) => m.pos, html: (m) => `<span class="muted">${m.pos}</span>` },
    { label: "Member", key: (m) => m.name.toLowerCase(), html: (m) => `${th(m.th)} ${who(m.tag, m.name)}` },
    {
      label: "Attacks", key: (m) => m.attacks.reduce((s, a) => s + a.stars, 0),
      html: (m) => (m.attacks.length ? m.attacks.map((a) => `<span class="muted">→ #${a.pos ?? "?"}</span> ${th(a.th, "small")} ${stars(a.stars)} <b class="${a.pct >= 100 ? "gold" : ""}">${Math.round(a.pct)}%</b>${parBadge(a.vs_par)}${a.free ? ` ${FREE_HIT}` : ""}`).join("<br>") : `<span class="muted">${pending}</span>`),
    },
    {
      // Every enemy hit on the base, in order: held (not three-starred) in green, three-starred in red.
      label: "Defense", key: (m) => -m.defense.stars,
      html: (m) => (m.defense.hits?.length
        ? m.defense.hits.map((d) => `<span class="muted">← #${d.pos ?? "?"}</span> ${th(d.th, "small")} <span class="${d.stars < 3 ? "win" : "loss"}">${stars(d.stars)} ${Math.round(d.pct)}%</span>${d.free ? ` ${FREE_HIT}` : ""}`).join("<br>")
        : m.defense.n ? `<span class="${m.defense.stars < 3 ? "win" : "loss"}">${stars(m.defense.stars)} ${Math.round(m.defense.pct)}%</span>${m.defense.n > 1 ? ` <span class="muted">· hit ${m.defense.n}×</span>` : ""}` : `<span class="muted">not attacked</span>`),
    },
  ], 0, 1);  // map position, top first
}

// Everything under a war's scoreboard: attacks left, who still has to attack, the line-up.
function warBody(w) {
  if (w.state === "preparation") return `<p class="note">${w.start ? `Preparation day: attacks open in ${until(w.start)}.` : "Preparation day: the line-up is set."}</p>`;
  const live = w.state === "inWar";
  const left = w.lineup.filter((m) => m.attacks.length < w.per);
  const hit = w.lineup.filter((m) => m.defense.n), held = hit.filter((m) => m.defense.stars < 3);
  let html = ledger([
    [num(w.us.total - w.us.used), live ? "our attacks left" : "attacks missed", live ? "gold" : w.us.total > w.us.used ? "loss" : ""],
    [hit.length ? `${held.length}<span class="muted">/${hit.length}</span>` : "–", "bases held"],
    w.them.used != null && [num(w.them.total - w.them.used), live ? "enemy attacks left" : "enemy attacks missed"],
  ]);
  if (w.state === "warEnded") {  // the recap: best attackers and the bases that held
    const scored = w.lineup.map((m) => ({ m, hits: m.attacks.filter((a) => !a.free) })).filter((x) => x.hits.length).map(({ m, hits }) => ({
      m, s: hits.reduce((t, a) => t + a.stars, 0), d: hits.reduce((t, a) => t + a.pct, 0), x: hits.filter((a) => a.stars === 3).length,
    })).sort((a, b) => b.s - a.s || b.d - a.d).slice(0, 3);
    if (scored.length) html += `<h3>Best attacks</h3>` + names(scored.map(({ m, s, x }) => `${th(m.th, "small")} ${who(m.tag, m.name)} <b>${s}</b>${star}${x > 1 ? ` <span class="muted">${x} triples</span>` : ""}`));
    // Every base that held off at least one hit (counted hits only), not just the ones never three-starred.
    const holds = w.lineup.map((m) => ({ m, hits: (m.defense.hits || []).filter((d) => !d.free) }))
      .map(({ m, hits }) => ({ m, n: hits.length, held: hits.filter((d) => d.stars < 3).length })).filter((x) => x.held)
      .sort((a, b) => b.held - a.held || a.m.pos - b.m.pos);
    if (holds.length) {
      html += `<h3>Held off hits (${holds.reduce((s, x) => s + x.held, 0)})</h3>` + names(holds.map(({ m, n, held: h }) =>
        `${th(m.th, "small")} ${who(m.tag, m.name)} <span class="muted">${h} of ${n}${h === n ? ", never three-starred" : ""}</span>`));
    } else if (held.length) html += `<h3>Held (${held.length})</h3>` + names(held.map((m) => `${th(m.th, "small")} ${who(m.tag, m.name)}`));
  }
  if (left.length) {
    const label = live ? "Still to attack" : "Didn't attack";
    html += `<h3>${label} (${left.length})</h3>` + names(left.map((m) => `${th(m.th, "small")} ${who(m.tag, m.name)}${w.per - m.attacks.length > 1 ? ` <span class="muted">×${w.per - m.attacks.length}</span>` : ""}`));
  }
  return html + `<h2>Line-up</h2>${lineupTable(w.lineup, live ? "no attack yet" : "no attack")}`;
}

// ---------------------------------------------------------------- pages
function overview() {
  const c = DATA.clan, live = DATA.war, cwl = DATA.cwl;
  let html = c.description ? `<p class="lede">${esc(c.description)}</p>` : "";
  html += ledger([
    [esc(c.war_league || "–"), "war league"],
    [num(c.win_streak), "war win streak", "gold"],
    [`${num(c.record[0])}–${num(c.record[1])}–${num(c.record[2])}`, "won · tied · lost"],
    [`${num(c.members)}<span class="muted">/50</span>`, "members"],
    DATA.streaks?.length && [`<a href="#/streaks">${num(DATA.streaks.length)}</a>`, "win streaks we ended"],
    [c.required_th > 1 ? `TH${num(c.required_th)}+` : "Any TH", { inviteOnly: "invite only", open: "open to join", closed: "closed" }[c.type] || "to join"],
  ], "three");
  if (c.labels.length) html += `<p class="tags">${c.labels.map(esc).join(" · ")}</p>`;

  if (live?.kind === "cwl") {
    const where = cwl?.position ? `<small>${ordinal(cwl.position)} of ${cwl.clans} in the group</small>` : "";
    html += `<h2>CWL, round ${live.round} ${where}</h2>${scoreboard(live, `#/cwl/${live.round}`)}`;
  } else if (live) {
    html += `<h2>${live.state === "warEnded" ? "Last war" : "This war"}</h2>${scoreboard(live, "#/war")}`;
  }

  const prior = clanTripleRate("all");
  const war3 = DATA.members.filter((m) => m.war.all.attacks > 0)
    .sort((a, b) => tripleRank(b.war.all, prior) - tripleRank(a.war.all, prior) || b.war.all.attacks - a.war.all.attacks).slice(0, 5);
  const rated = DATA.members.filter((m) => ratedHits(m.war.all, m.war.all.attacks) > 0 && typeof m.war.all.attack_rating === "number")
    .sort((a, b) => b.war.all.attack_rating - a.war.all.attack_rating || b.war.all.attacks - a.war.all.attacks).slice(0, 5);
  const donors = DATA.members.filter((m) => m.donations_total).sort((a, b) => b.donations_total - a.donations_total).slice(0, 5);
  const perfect = (DATA.cwl_history?.perfect || []).slice(0, 5);
  const weekly = weeklyPace();
  const fastest = paced(weekly).filter((m) => m.progress.upgrade_days > 0)
    .sort((a, b) => (weekly ? b.progress.days_per_week - a.progress.days_per_week : b.progress.upgrade_days - a.progress.upgrade_days)).slice(0, 5);
  const gamers = DATA.members.filter((m) => m.games?.points > 0).sort((a, b) => b.games.points - a.games.points);
  const games = DATA.members.find((m) => m.games)?.games;
  // (class "boards": the sections side by side share their rows, so keep them at 5 rows each.)
  html += `<div class="cols boards">
    <section><h2>Best 3-star rate</h2>${rankList(war3.map((m) => [m, pct(m.war.all.triples / m.war.all.attacks), `${m.war.all.triples} of ${m.war.all.attacks} attacks`]))}</section>
    ${perfect.length ? `<section><h2>Perfect CWLs</h2>${rankList(perfect.map((p) => [p, num(p.perfect), p.streak > 1 ? `${p.streak} in a row` : `of ${p.shown} seasons`]))}
      <p class="note"><a class="link" href="#/cwl/history">Every season</a></p></section>` : ""}
    <section><h2>Best attack rating</h2>${rankList(rated.map((m) => [m, pts(m.war.all.attack_rating), `${m.war.all.attacks} attacks`]))}
      <p class="note"><a class="link" href="#/leaderboards/attack_rating">Everyone</a></p></section>
    <section><h2>Top donors</h2>${rankList(donors.map((m) => [m, num(m.donations_total), `got ${num(m.received_total)}`]))}</section>
    <section><h2>Fastest progress</h2>${rankList(fastest.map((m) => [m, weekly ? `${m.progress.days_per_week}d<span class="muted unit">/wk</span>` : `${m.progress.upgrade_days}d`,
      weekly ? `+${num(m.progress.gained)} levels in ${m.progress.days} day${m.progress.days === 1 ? "" : "s"}` : `levels in ${m.progress.days} day${m.progress.days === 1 ? "" : "s"}`]))}
      <p class="note"><a class="link" href="#/leaderboards/progress">Everyone</a></p></section>
    <section><h2>Clan Games ${games ? `<small>${gameDates(games)}</small>` : ""}</h2>
      ${rankList(gamers.slice(0, 5).map((m) => [m, num(m.games.points), games.ongoing ? "so far" : ""]))}
      ${gamers.length ? `<p class="note">${num(gamers.reduce((t, m) => t + m.games.points, 0))} points from ${num(gamers.length)} members. <a class="link" href="#/leaderboards/games">Everyone</a></p>` : ""}</section>
  </div>`;
  return html;
}

const gameDates = (g) => {
  const day = (iso, opts) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, opts);
  return `${day(g.start, { month: "short", day: "numeric" })}–${day(g.end, { day: "numeric" })}${g.ongoing ? ", on now" : ""}`;
};

function newsPage() {
  return `<h2>Clan news <small>the last 60 days</small></h2>${newsList(DATA.news || [])}
    <p class="note">Joins, promotions, Town Hall upgrades and war-star milestones, from the member list our clan bot reads every few minutes.</p>`;
}

function warPage(start) {
  if (start) return pastWar(+start);
  const live = DATA.war, w = live?.kind === "regular" ? live : DATA.last_war;
  let html = "";
  if (live?.kind === "cwl") {
    html += `<p class="aside">Clan War League is on: round ${live.round} is on the <a class="link" href="#/cwl">CWL page</a>. This page is for regular wars.</p>`;
  }
  if (w) {
    html += `<h2>${w.state === "warEnded" ? "Last war" : "This war"}</h2>${scoreboard(w)}${warBody(w)}`;
  } else {
    html += `<p class="empty">No regular wars recorded yet.</p>`;
  }
  if (DATA.regular_wars?.length) {
    html += `<h2>War log</h2>` + table(DATA.regular_wars, [
      { label: "Ended", key: (r) => r.end, html: (r) => `<span class="muted">${when(r.end) || "–"}</span>` },
      { label: "Result", key: null, html: (r) => res(result(r)) },
      { label: "Opponent", key: (r) => r.opponent.toLowerCase(), html: (r) => (r.lineup ? `<a class="link" href="#/war/${r.start}">${esc(r.opponent)}</a>` : esc(r.opponent)) },
      { label: "Size", key: (r) => r.size, html: (r) => `${r.size} v ${r.size}`, num: true },
      { label: "Stars", key: (r) => r.stars[0] - r.stars[1], html: (r) => `<b>${r.stars[0]}</b> – ${r.stars[1]}`, num: true },
      { label: "Destruction", key: (r) => r.pct[0], html: (r) => `${r.pct[0].toFixed(1)}% <span class="muted">– ${r.pct[1].toFixed(1)}%</span>`, num: true },
    ], 0);
  }
  return html;
}

// A finished regular war from the war log, with its recap and line-up.
function pastWar(start) {
  const r = (DATA.regular_wars || []).find((x) => x.start === start);
  const html = `<a class="back" href="#/war">← War</a>`;
  if (!r?.lineup) return html + `<p class="empty">That war's line-up isn't on record.</p>`;
  const used = r.lineup.reduce((s, m) => s + m.attacks.length, 0);
  const w = {
    state: r.state, kind: "regular", round: null, per: r.per, start: r.start, end: r.end, lineup: r.lineup,
    us: { name: DATA.clan.name, badge: DATA.clan.badge, stars: r.stars[0], pct: r.pct[0], size: r.size, used, total: r.size * r.per },
    them: { name: r.opponent, badge: null, stars: r.stars[1], pct: r.pct[1], size: r.size, used: null, total: r.size * r.per },
  };
  return html + `<h2>${res(result(r))} <span dir="auto">vs ${esc(r.opponent)}</span> <small>${when(r.end, { month: "short", day: "numeric", year: "numeric" })}</small></h2>${scoreboard(w)}${warBody(w)}`;
}

function cwlPage(a, b) {
  const sub = (on) => `<div class="subnav"><a href="#/cwl" class="${on ? "" : "on"}">This season</a><a href="#/cwl/history" class="${on ? "on" : ""}">Past seasons</a></div>`;
  if (a === "history") return sub(true) + (b ? historySeason(decodeURIComponent(b)) : historyPage());
  if (a === "scout") return sub(false) + scoutPage(decodeURIComponent(b || ""));
  return sub(false) + (a ? roundPage(+a) : seasonPage());
}

// The CWL tab: the season at a glance, a big way into the war on now, then the group, the rounds
// and every member's stars round by round.
function seasonPage() {
  const c = DATA.cwl, live = DATA.war?.kind === "cwl" ? DATA.war : null;
  if (!c && !live) return `<p class="empty">No CWL recorded yet.</p>`;
  let html = "";
  if (c) {
    const done = c.rounds.length >= 7 && c.rounds.every((r) => r.state === "warEnded");
    const tally = (x) => c.rounds.filter((r) => result(r) === x).length;
    html += `<h2>${seasonName(c.season)} <small>${done ? "final" : "in progress"}</small></h2>` + ledger([
      [c.position ? ordinal(c.position) : "–", `of ${c.clans} in the group`, "gold"],
      [`${num(c.stars)}${star}`, "group stars"],
      [`${num(Math.round(c.destruction))}%`, "total destruction"],
      [`${tally("W")}–${tally("T")}–${tally("L")}`, "won · tied · lost"],
    ]);
  }
  if (live) html += warButton(live);
  // (On the last battle day nothing is in preparation, and the scouting is of the round being fought.)
  if (c?.scout?.state === "preparation") html += `<p class="aside">Next up: round ${c.scout.round} against <b dir="auto">${esc(c.scout.opponent)}</b>. <a class="link" href="#/cwl/${c.scout.round}">Scout their line-up</a></p>`;
  if (!c) return html;

  // Before the first stars the clans are level, and their order means nothing.
  const ranked = c.standings?.some((s) => s.stars || s.destruction);
  const group = c.standings?.length ? `<section><h2>Group</h2><div class="sheet"><table class="group"><thead><tr>
      <th>#</th><th>Clan</th><th class="num">Stars</th><th class="num">Destruction</th></tr></thead><tbody>${c.standings.map((s, i) => `
      <tr class="${s.us ? "us" : ""}"><td><span class="rank ${i || !ranked ? "" : "r1"}">${ranked ? i + 1 : "–"}</span></td><td dir="auto">${esc(s.name)}</td>
      <td class="num"><b>${num(s.stars)}</b> ${star}</td><td class="num muted">${num(s.destruction)}%</td></tr>`).join("")}</tbody></table></div></section>` : "";
  // Rounds: built like the Group table, with a total row, so the two sit level (8 clans, 7 rounds).
  const played = c.rounds.filter((r) => r.state !== "preparation");
  const sum = (i) => played.reduce((t, r) => t + r.stars[i], 0);
  const avg = (i) => Math.round(played.reduce((t, r) => t + r.pct[i], 0) / played.length);
  const rounds = `<section><h2>Rounds</h2><div class="sheet"><table class="rounds"><thead><tr>
      <th>#</th><th>Result</th><th>Opponent</th><th class="num">Stars</th><th class="num wide">Destruction</th></tr></thead><tbody>${c.rounds.map((r) => {
    const prep = r.state === "preparation";
    return `<tr data-href="#/cwl/${r.round}"><td><span class="rank">R${r.round}</span></td><td>${res(result(r))}</td>
      <td dir="auto"><a href="#/cwl/${r.round}">${esc(r.opponent)}</a></td>
      <td class="num">${prep ? "" : `<b>${r.stars[0]}</b> – ${r.stars[1]}`}</td>
      <td class="num muted wide">${prep ? "" : `${Math.round(r.pct[0])}% – ${Math.round(r.pct[1])}%`}</td></tr>`;
  }).join("")}${laterRounds(c.later)}${played.length ? `<tr class="total"><td colspan="3">All rounds</td><td class="num"><b>${sum(0)}</b> – ${sum(1)}</td>
      <td class="num muted wide">avg ${avg(0)}% – ${avg(1)}%</td></tr>` : ""}</tbody></table></div></section>`;
  html += `<div class="cols">${group}${rounds}</div>`;

  html += `<h2>Members</h2>` + roundsGrid(c.rounds, c.members);
  return html;
}

// Members x rounds: the stars each member got in each round, or (Defenses) gave up on their own base.
// totals: [{tag, stars, destruction, attacks, wars}], the season's per-member totals.
function roundsGrid(rounds, totalsList) {
  const totals = new Map(totalsList.map((m) => [m.tag, m]));
  const people = new Map();
  for (const r of rounds) {
    for (const m of r.lineup) {
      const p = people.get(m.tag) || { tag: m.tag, name: m.name, th: m.th, cells: {}, def: {}, given: 0, against: 0, held: 0, defended: 0 };
      p.cells[r.round] = m.attacks.length ? m.attacks[0].stars : { warEnded: "missed", inWar: "pending", preparation: "in" }[r.state];
      // A base can be hit more than once in a round; its best hit is what it gave up.
      p.def[r.round] = r.state === "preparation" ? "in" : m.defense.n ? m.defense.stars : r.state === "warEnded" ? "clean" : "pending";
      if (r.state === "warEnded") {
        p.defended += 1;
        p.given += m.defense.stars;
        p.against += m.defense.pct;
        p.held += m.defense.stars < 3 ? 1 : 0;
      }
      people.set(m.tag, p);
    }
  }
  const rows = [...people.values()].map((p) => ({ ...p, ...(totals.get(p.tag) || { stars: 0, destruction: 0, attacks: 0, wars: 0 }) }));
  const later = { pending: `<span class="cell later" title="Not attacked yet">…</span>`, in: `<span class="cell later" title="In the line-up">•</span>` };
  const cell = (v) => (typeof v === "number" ? `<span class="cell s${v}">${v}</span>`
    : v === "missed" ? `<span class="cell missed" title="Missed">✗</span>` : later[v] || "");
  const defCell = (v) => (typeof v === "number" ? `<span class="cell d${v}" title="Gave up ${v} star${v === 1 ? "" : "s"}">${v}</span>`
    : v === "clean" ? `<span class="cell d0" title="Never attacked">–</span>` : later[v] || "");
  const grids = {
    attacks: () => `<p class="note">Stars in each round (✗ missed, … still to attack, • in the next line-up). Totals count finished rounds, like the in-game Clan tab.</p>`
      + table(rows, [
        { label: "Member", key: (m) => m.name.toLowerCase(), html: (m) => `${th(m.th, "small")} ${who(m.tag, m.name)}` },
        ...rounds.map((r) => ({
          label: `R${r.round}`, key: (m) => (typeof m.cells[r.round] === "number" ? m.cells[r.round] : -1), html: (m) => cell(m.cells[r.round]), center: true,
        })),
        { label: "Stars", key: (m) => m.stars, html: (m) => `<b>${m.stars}</b> ${star}`, num: true },
        { label: "Destruction", key: (m) => m.destruction, html: (m) => `${num(Math.round(m.destruction))}%`, num: true },
        { label: "Hits", key: (m) => m.attacks, html: (m) => `${m.attacks}/${m.wars}`, num: true },
      ], rounds.length + 1, -1, () => "", "grid"),
    defenses: () => `<p class="note">Stars each member's base gave up in each round: its best hit against it (– never attacked, … not attacked yet, • in the next line-up). Totals count finished rounds. Bases held: the rounds their base wasn't three-starred, counting the ones it was never attacked in
      (the hold rate on the other pages goes by each hit instead).</p>`
      + table(rows, [
        { label: "Member", key: (m) => m.name.toLowerCase(), html: (m) => `${th(m.th, "small")} ${who(m.tag, m.name)}` },
        ...rounds.map((r) => ({
          label: `R${r.round}`, key: (m) => (typeof m.def[r.round] === "number" ? m.def[r.round] : m.def[r.round] === "clean" ? -0.5 : -1),
          html: (m) => defCell(m.def[r.round]), center: true,
        })),
        { label: "Given up", key: (m) => m.given, html: (m) => `<b>${m.given}</b> ${star}`, num: true },
        { label: "Destruction", key: (m) => (m.defended ? m.against / m.defended : -1), html: (m) => (m.defended ? `${num(Math.round(m.against / m.defended))}%` : "–"), num: true },
        { label: "Bases held", key: (m) => (m.defended ? m.held / m.defended : -1), html: (m) => `${m.held}/${m.defended}`, num: true },
      ], rounds.length + 3, -1, () => "", "grid"),
  };
  if (!grids[cwlGrid]) cwlGrid = "attacks";
  setTimeout(() => {
    const box = document.getElementById("cwlgrid");
    if (!box) return;
    box.querySelectorAll("[data-grid]").forEach((b) => b.addEventListener("click", () => {
      cwlGrid = b.dataset.grid;
      box.querySelectorAll("[data-grid]").forEach((x) => x.setAttribute("aria-selected", x === b));
      box.querySelector(".scope-body").innerHTML = grids[cwlGrid]();
    }));
  });
  return `<div id="cwlgrid"><div class="scope-tabs grid-tabs" role="tablist" aria-label="Attacks or defenses">${[["attacks", "Attacks"], ["defenses", "Defenses"]]
    .map(([k, name]) => `<button type="button" role="tab" data-grid="${k}" aria-selected="${k === cwlGrid}">${name}</button>`).join("")}</div>
    <div class="scope-body">${grids[cwlGrid]()}</div></div>`;
}

// Which Members grid the CWL page shows; kept while moving between pages.
let cwlGrid = "attacks";

// A big link into the war on now.
function warButton(w) {
  const prep = w.state === "preparation";
  const when = prep ? `preparation · battle starts in ${until(w.start)}` : `battle day · ends in ${until(w.end)}`;
  const left = w.us.total - w.us.used;
  return `<a class="war-button" href="#/cwl/${w.round}">
    <span class="wb-what">Round ${w.round} is ${prep ? "coming up" : "on now"} · ${when}</span>
    <span class="wb-vs">vs <span dir="auto">${esc(w.them.name)}</span></span>
    <span class="wb-score">${prep ? "" : `${w.us.stars}${star}${w.them.stars}`}</span>
    <span class="wb-note">${prep ? "Line-up is set" : left ? `${left} attack${left > 1 ? "s" : ""} left` : "Everyone has attacked"}</span>
    <span class="wb-go">${SWORDS}Open the war <span aria-hidden="true">→</span></span>
  </a>`;
}

function roundPage(n) {
  const c = DATA.cwl, live = DATA.war?.kind === "cwl" && DATA.war.round === n ? DATA.war : null;
  const r = c?.rounds.find((x) => x.round === n);
  const has = (k) => c?.rounds.some((x) => x.round === k);
  let html = `<div class="roundnav"><a href="#/cwl">← ${c ? seasonName(c.season) : "This season"}</a><span>
    ${has(n - 1) ? `<a href="#/cwl/${n - 1}">‹ Round ${n - 1}</a>` : ""}${has(n + 1) ? `<a href="#/cwl/${n + 1}">Round ${n + 1} ›</a>` : ""}</span></div>`;
  const scouting = r?.scout ? scoutTable({ opponent: r.opponent, rows: r.scout }) : "";
  if (live) return html + `<h2>Round ${n} <small>vs ${esc(live.them.name)}</small></h2>${scoreboard(live)}${warBody(live)}${scouting}`;
  if (!r) return html + `<p class="empty">No such round.</p>`;
  const used = r.lineup.reduce((s, m) => s + m.attacks.length, 0);
  const w = {
    state: r.state, kind: "cwl", round: r.round, per: 1, start: null, end: null, lineup: r.lineup,
    us: { name: DATA.clan.name, badge: DATA.clan.badge, stars: r.stars[0], pct: r.pct[0], size: r.lineup.length, used, total: r.lineup.length },
    them: { name: r.opponent, badge: null, stars: r.stars[1], pct: r.pct[1], size: r.lineup.length, used: null, total: r.lineup.length },
  };
  return html + `<h2>Round ${n} <small>vs ${esc(r.opponent)}</small></h2>${scoreboard(w)}${warBody(w)}${scouting}`;
}

// The next CWL opponent's line-up, with how each of them has done in earlier rounds this season.
function scoutTable(s, note) {
  const head = `<h2>Scouting <span dir="auto">${esc(s.opponent)}</span></h2>`;
  if (!s.rows.length) return head + `<p class="note">Their line-up shows up here when preparation day starts.</p>`;
  return head + `<p class="note">${note || "How each of them did in their other rounds this season (the bot records every war in our group)."} Held means the base wasn't three-starred.</p>` + table(s.rows, [
    { label: "#", key: (r) => r.pos, html: (r) => `<span class="muted">${r.pos}</span>` },
    { label: "Base", key: (r) => r.name.toLowerCase(), html: (r) => `${th(r.th)} <span dir="auto">${esc(r.name)}</span>` },
    { label: "Their attacks", key: (r) => (r.hits ? r.stars / r.hits : -1), html: (r) => (r.hits ? `<b>${r.stars}</b> ${star} <span class="muted">${r.triples}×3 · ${r.hits} hit${r.hits > 1 ? "s" : ""}</span>` : `<span class="muted">no hits yet</span>`), num: true },
    { label: "Their defense", key: (r) => (r.defended ? r.held / r.defended : -1), html: (r) => (r.defended ? `<span class="${r.held ? "win" : ""}">held ${r.held}/${r.defended}</span>` : `<span class="muted">not attacked yet</span>`), num: true },
  ], 0, 1);
}

// The Rounds table's rows for the clans we haven't been drawn against yet, one each, with the rounds
// left to meet them in (once one clan is left, it's the last round's opponent). Each links to its scouting.
function laterRounds(later) {
  if (!later?.length) return "";
  const r = later[0].rounds, label = r.length === 1 ? `R${r[0]}` : `R${r[0]}–${r.at(-1)}`;
  const title = r.length === 1 ? `Round ${r[0]}` : `Not drawn yet: round ${r.slice(0, -1).join(", ")} or ${r.at(-1)}`;
  return later.map((c) => {
    const href = `#/cwl/scout/${encodeURIComponent(c.tag.slice(1))}`;
    return `<tr class="later" data-href="${href}"><td><span class="rank" title="${title}">${label}</span></td><td><span class="muted">–</span></td>
      <td dir="auto"><a href="${href}">${esc(c.name)}</a></td><td class="num"></td><td class="num muted wide"></td></tr>`;
  }).join("");
}

// A clan we haven't been drawn against yet, scouted from their latest war in our group.
function scoutPage(tag) {
  const c = DATA.cwl, clan = c?.later?.find((x) => x.tag === `#${tag}`);
  let html = `<div class="roundnav"><a href="#/cwl">← ${c ? seasonName(c.season) : "This season"}</a><span></span></div>`;
  if (!clan) return html + `<p class="empty">We've been drawn against every other clan by now. Each round's page scouts its opponent.</p>`;
  const when = clan.rounds.length === 1 ? `round ${clan.rounds[0]}` : `round ${clan.rounds.slice(0, -1).join(", ")} or ${clan.rounds.at(-1)}`;
  html += `<h2><span dir="auto">${esc(clan.name)}</span> <small>${when}</small></h2>`;
  html += `<p class="aside">${clan.rounds.length === 1 ? `The last clan we haven't met: they're our ${when} opponent.`
    : `We haven't been drawn against them yet; we meet them in ${when}. The draw comes out when that round's preparation day starts.`}
    This is their line-up from round ${clan.from_round}; they can change it every round.</p>`;
  return html + scoutTable({ opponent: clan.name, rows: clan.rows },
    `How each of them has done in their rounds this season (the bot records every war in our group).`);
}

const PERFECT_MARK = `<span class="perfect" title="21 stars from 7 attacks">perfect</span>`;

// A member's CWL record over every season we have: perfect seasons (21 stars from 7 attacks), how
// many in a row up to the latest finished one, and how many seasons they made the board.
function cwlRecord(tag) {
  const h = DATA.cwl_history, p = h?.perfect.find((x) => x.tag === tag);
  const rows = (h?.seasons || []).flatMap((s) => s.rows.filter((r) => r.tag === tag).map((r) => ({ ...r, s })));
  return { perfect: p?.perfect || 0, streak: p?.streak || 0, shown: rows.filter((r) => r.s.done).length, rows };
}

function historyPage() {
  const h = DATA.cwl_history;
  if (!h?.seasons.length) return `<p class="empty">No past seasons yet.</p>`;
  let html = `<h2>Seasons</h2>
    <p class="note">Older seasons come from the leaderboard screenshots posted in our Discord, which only show the top of the board.
    The bot has recorded every member since October 2026. Each member's perfect CWLs are on the <a class="link" href="#/members">Members</a> list and their own page.</p>`;
  html += table(h.seasons, [
    { label: "Season", key: (s) => s.season, html: (s) => `<a class="link" href="#/cwl/history/${encodeURIComponent(s.season)}">${esc(s.label)}</a>` },
    {
      label: "Finish", key: (s) => (s.finish?.place ? -s.finish.place : -99),
      html: (s) => (s.finish?.place ? `${ordinal(s.finish.place)}${s.finish.movement === "up" ? ` <span class="win" title="promoted">▲</span>` : s.finish.movement === "down" ? ` <span class="loss" title="demoted">▼</span>` : ""} <span class="muted">${esc(s.finish.league)}</span>` : `<span class="muted">–</span>`),
    },
    { label: "Perfect", key: (s) => s.rows.filter((r) => r.perfect).length, html: (s) => (s.done && s.source !== "log" ? num(s.rows.filter((r) => r.perfect).length) : `<span class="muted">–</span>`), num: true },
    {
      label: "Top of the board", key: null, wrap: true,
      html: (s) => {
        const perfect = s.rows.filter((r) => r.perfect), top = perfect.length ? perfect : s.rows.filter((r) => r.position === 1);
        if (!top.length) return s.finish ? `<span class="muted">clan totals only · ${num(s.finish.stars)}${star}</span>` : "";
        const shown = top.slice(0, 4).map((r) => who(r.tag, r.now || r.name)).join(", ");
        const more = top.length > 4 ? ` <span class="muted">+${top.length - 4} more</span>` : "";
        return perfect.length ? shown + more : `${shown}${more} <span class="muted">· ${top[0].stars}${star}</span>`;
      },
    },
    { label: "", key: null, wrap: true, html: (s) => (s.result ? esc(s.result) : s.done ? "" : `<span class="muted">in progress</span>`) },
  ], 0);
  return html;
}

function historySeason(key) {
  const s = DATA.cwl_history?.seasons.find((x) => x.season === key);
  let html = `<a class="back" href="#/cwl/history">← Past seasons</a>`;
  if (!s) return html + `<p class="empty">No such season.</p>`;
  const perfect = s.rows.filter((r) => r.perfect).length;
  const source = s.source === "screenshot"
    ? "From the leaderboard screenshot posted after the season, so only the top of the board."
    : s.source === "log" ? "Only the clan's totals for this season, from the war log."
    : s.done ? "Recorded by the clan bot." : "Still going: finished rounds only.";
  const f = s.finish;
  html += `<h2>${esc(s.label)} ${s.result ? `<small>${esc(s.result)}</small>` : ""}</h2>`;
  if (f) {
    html += ledger([
      [f.place ? ordinal(f.place) : "–", f.place ? `${f.movement === "up" ? "promoted from" : f.movement === "down" ? "demoted from" : "in"} ${esc(f.league)}` : "place not known", "gold"],
      [`${num(f.stars)}${star}`, "clan stars"],
      [`${num(f.destruction)}%`, "total destruction"],
      [`${num(f.attacks)}/${num(f.team_size * 7)}`, `attacks (${f.team_size} v ${f.team_size})`],
    ]);
  }
  html += `<p class="note">${source}${perfect ? ` ${perfect} perfect.` : ""}${s.note ? ` ${esc(s.note)}` : ""}</p>`;
  if (!s.rows.length) return html;
  const grid = s.rounds?.length || s.rounds_file ? `<h2>Round by round</h2>` + seasonRounds(s) : "";
  return html + table(s.rows, [
    { label: "#", key: (r) => r.position, html: (r) => `<span class="rank ${r.position === 1 ? "r1" : ""}">${r.position}</span>` },
    {
      label: "Member", key: (r) => (r.now || r.name).toLowerCase(),
      html: (r) => `${th(MEMBERS.get(r.tag)?.th, "small")} ${who(r.tag, r.now || r.name)}${r.now ? ` <span class="was">then ${esc(r.name)}</span>` : ""}${r.perfect ? ` ${PERFECT_MARK}` : ""}`,
    },
    { label: "Stars", key: (r) => r.stars, html: (r) => `<b>${r.stars}</b> ${star}`, num: true },
    { label: "Destruction", key: (r) => r.destruction, html: (r) => `${num(r.destruction)}%`, num: true },
    { label: "Attacks", key: (r) => r.attacks, html: (r) => `${r.attacks}/${r.available}`, num: true },
  ], 0, 1, (r) => (MEMBERS.has(r.tag) ? "" : "left")) + grid;
}

// A past season's round by round grid. A finished season keeps its line-ups in a file of its own.
function seasonRounds(s) {
  const grid = (rounds) => roundsGrid(rounds, s.rows.map((r) => ({ ...r, wars: r.available })));
  const rounds = s.rounds || EXTRA.get(s.rounds_file)?.rounds;
  if (rounds) return grid(rounds);
  setTimeout(async () => {
    const box = document.getElementById("season-rounds");
    if (!box) return;
    let got = null;
    try { got = (await loadExtra(s.rounds_file)).rounds; } catch (e) { /* said below */ }
    if (!box.isConnected) return;  // on another page by now
    box.innerHTML = got ? grid(got) : `<p class="empty" role="alert">Couldn't load this season's rounds. Try again in a moment.</p>`;
  });
  return `<div id="season-rounds"><p class="empty" role="status">Loading…</p></div>`;
}

// Enemy war win streaks we ended (the bot's /streaks), with the screenshots as proof.
function streaksPage(order) {
  const all = DATA.streaks || [];
  if (!all.length) return `<p class="empty">No destroyed streaks logged yet.</p>`;
  const top = order === "top";
  const list = [...all].sort(top ? (a, b) => b.streak - a.streak || b.date.localeCompare(a.date) : (a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const day = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  let html = ledger([
    [num(all.length), "win streaks destroyed", "gold"],
    [num(all.reduce((s, x) => s + x.streak, 0)), "enemy wins in a row, ended"],
    [num(Math.max(...all.map((x) => x.streak))), "the biggest"],
  ]);
  html += `<div class="subnav"><a href="#/streaks" class="${top ? "" : "on"}">Newest</a><a href="#/streaks/top" class="${top ? "on" : ""}">Biggest</a></div>`;
  html += `<div class="streaks">${list.map((s, i) => `<article>
      <div class="len">${top ? `<span class="rank ${i ? "" : "r1"}">${i + 1}</span>` : ""}<b>${num(s.streak)}</b><span>wins</span></div>
      <div class="what"><h3 dir="auto">${esc(s.clan)}</h3><p>Ended ${day(s.date)}${s.note ? ` · ${esc(s.note)}` : ""}</p></div>
      <div class="proof">${s.shots.map((src, n) => `<a class="shot" href="${esc(src)}" data-id="${s.id}" data-i="${n}" title="Screenshot ${n + 1}"><img src="${esc(src.replace(/\.webp$/, "-t.webp"))}" alt="Proof screenshot ${n + 1}" loading="lazy"></a>`).join("")}</div>
    </article>`).join("")}</div>
    <p class="note">Logged in our Discord with <b>/streaks add</b>. Tap a screenshot for the full size.</p>`;
  return html;
}

// CWL eligibility (cwl_ready.py): how well a member three-stars TH18+ bases, and whether that earns a CWL
// spot. A leaders' call (override) wins over the worked-out status. Shown on member pages only.
const CWL_STATUS = { eligible: ["Eligible", "win"], not_yet: ["Not yet", "gold"], trial: ["Trial", "muted"],
  out: ["Out", "loss"], not_eligible: ["Not eligible", "loss"] };

function membersPage() {
  const rows = DATA.members.map((m) => ({ ...m, cwl: cwlRecord(m.tag) }));
  const ra = clanRange("all", "attack"), rd = clanRange("all", "defense"), prior = clanTripleRate("all"), held = clanHoldRate("all");
  return `<h2>${num(DATA.members.length)} members</h2>
    <p class="note has-rich-tip">What's an attack/defense rating?${richTip(RATING_MATH, RATING_TIP)}</p>` + table(rows, [
    { label: "TH", key: (m) => m.th, html: (m) => th(m.th) },
    { label: "Member", key: (m) => m.name.toLowerCase(), html: (m) => who(m.tag, m.name) + vetDot(m) },
    { label: "Role", key: (m) => -ROLE_ORDER[m.role], html: (m) => `<span class="role ${esc(m.role)}">${ROLES[m.role] || ""}</span>` },
    { label: "League", key: (m) => m.league_id ?? -1, html: (m) => (m.league_icon ? `<img class="league" src="${esc(m.league_icon)}" alt="${esc(m.league || "")}" title="${esc(m.league || "")}">` : `<span class="muted" title="Unranked">–</span>`) },
    { label: "Atk rating", key: (m) => (m.war.all.attacks ? m.war.all.attack_rating : -1), html: (m) => (m.war.all.attacks && typeof m.war.all.attack_rating === "number" ? toned(m.war.all.attack_rating, ra, pts(m.war.all.attack_rating)) : "–"), num: true },
    { label: "Def rating", key: (m) => (m.defense.all.attacked ? m.defense.all.defense_rating : -1), html: (m) => (m.defense.all.attacked && typeof m.defense.all.defense_rating === "number" ? toned(m.defense.all.defense_rating, rd, pts(m.defense.all.defense_rating)) : "–"), num: true },
    { label: "Donated", key: (m) => m.donations_total ?? -1, html: (m) => (m.donations_total == null ? `<span class="muted">–</span>` : `<b>${num(m.donations_total)}</b>`), num: true },
    { label: "3★ rate", key: (m) => (m.war.all.attacks ? tripleRank(m.war.all, prior) : -1),  // sorts like the 3-star boards
      html: (m) => (m.war.all.attacks ? `<span title="${m.war.all.triples} of ${m.war.all.attacks} attacks">${pct(m.war.all.triples / m.war.all.attacks)}</span>` : "–"), num: true },
    { label: "Hits held", key: (m) => (m.defense.all.attacked ? holdRank(m.defense.all, held) : -1),  // sorts like the hold-rate board
      html: (m) => (m.defense.all.attacked ? `<span title="held ${m.defense.all.held} of ${m.defense.all.attacked} hits">${pct(m.defense.all.held / m.defense.all.attacked)}</span>` : "–"), num: true },
    { label: "Perfect CWLs", key: (m) => m.cwl.perfect * 100 + m.cwl.streak, html: (m) => (m.cwl.perfect ? `<span class="perfect-n">${m.cwl.perfect}</span>${m.cwl.streak ? ` <span class="muted">· ${m.cwl.streak} streak</span>` : ""}` : `<span class="muted">–</span>`), num: true },
  ], 2);
}

// The 3-star and hold rate boards (and those columns of the Members list) rank by a Bayesian average: each
// member's attacks (or defenses) plus PRIOR_ATTACKS more at the clan's own rate, so 5 three-stars from 5
// attacks don't outrank 54 from 57. A few keep a member near the clan's rate; a long record counts for
// itself. The rate shown is always the member's real one. (The ratings allow for few hits themselves:
// ratingFactor.)
const PRIOR_ATTACKS = 10;
function clanTripleRate(scope) {
  let triples = 0, attacks = 0;
  for (const m of DATA.members) {
    triples += m.war[scope]?.triples || 0;
    attacks += m.war[scope]?.attacks || 0;
  }
  return attacks ? triples / attacks : 0;
}
const tripleRank = (s, prior) => (s.triples + PRIOR_ATTACKS * prior) / (s.attacks + PRIOR_ATTACKS);
function clanHoldRate(scope) {
  let held = 0, attacked = 0;
  for (const m of DATA.members) {
    held += m.defense[scope]?.held || 0;
    attacked += m.defense[scope]?.attacked || 0;
  }
  return attacked ? held / attacked : 0;
}
const holdRank = (d, prior) => (d.held + PRIOR_ATTACKS * prior) / (d.attacked + PRIOR_ATTACKS);

// Hits a rating counts (not clean-ups), out of `hits`; without a breakdown (older data), all of them.
const ratedHits = (s, hits) => (s.breakdown ? s.breakdown.filter((g) => !g.cleanup).reduce((t, g) => t + g.hits, 0) : hits);

// Each: [label, value(war, defense) (false: not on the board), format(value), detail(war, defense),
// and optionally rank(war, defense, scope), what the board sorts by when it isn't the value].
const METRICS = {
  attack_rating: ["Attack rating", (s) => ratedHits(s, s.attacks) > 0 && s.attack_rating, (v) => pts(v), (s) => `${s.attacks} attacks · ${s.up} up`],

  defense_rating: ["Defense rating", (s, d) => ratedHits(d, d.attacked) > 0 && d.defense_rating, (v) => pts(v), (s, d) => `held ${d.held} of ${d.attacked} hits`],

  triple_rate: ["3-star rate", (s) => s.attacks > 0 && s.triples / s.attacks, (v) => pct(v), (s) => `${s.triples} of ${s.attacks} attacks`,
    (s, d, scope) => tripleRank(s, clanTripleRate(scope))],
  avg_stars: ["Average stars", (s) => s.attacks >= 3 && s.avg_stars, (v) => v.toFixed(2) + " " + star, (s) => `${s.attacks} attacks`],
  stars: ["Total stars", (s) => s.attacks && s.triples * 3 + s.by_stars[2] * 2 + s.by_stars[1], (v) => `${v} ${star}`, (s) => `${s.attacks} attacks`],
  missed: ["Missed attacks", (s) => s.missed || false, (v) => v, (s) => `${s.wars} wars`],
  hold_rate: ["Defense hold rate", (s, d) => d.attacked > 0 && d.held / d.attacked, (v) => pct(v), (s, d) => `held ${d.held} of ${d.attacked} hits`,
    (s, d, scope) => holdRank(d, clanHoldRate(scope))],
  donations_total: ["Donations", null, (v) => num(v), null],
  progress: ["Fastest progress", null, (v) => `${v}d/week`, null],
  games: ["Clan Games points", null, (v) => num(v), null],
};
// Leaderboards that aren't about wars (the war filter doesn't apply).
const NOT_WARS = new Set(["donations_total", "progress", "games"]);
// Plain counts, where having none means nothing to rank. In a rate or rating a 0 is a result like any other.
const COUNTS = new Set(["stars", "missed"]);

function leaderboardsPage(metric = "attack_rating", scope = "all") {
  if (!METRICS[metric]) metric = "attack_rating";
  const [label, value, metricFmt, detail, rank] = METRICS[metric];
  const weekly = weeklyPace();
  const fmt = metric === "progress" && !weekly ? (v) => `${v}d` : metricFmt;
  let rows;
  if (metric === "donations_total") rows = DATA.members.filter((m) => m.donations_total != null).map((m) => [m, m.donations_total, `got ${num(m.received_total)}`]);
  else if (metric === "progress") rows = paced(weekly).map((m) => (weekly
    ? [m, m.progress.days_per_week, `+${m.progress.gained} levels in ${m.progress.days} day${m.progress.days === 1 ? "" : "s"}`] : [m, m.progress.upgrade_days, `+${m.progress.gained} levels in ${m.progress.days} day${m.progress.days === 1 ? "" : "s"}`]));
  else if (metric === "games") rows = DATA.members.filter((m) => m.games).map((m) => [m, m.games.points, m.games.ongoing ? "still going" : `${m.games.start.slice(5)} to ${m.games.end.slice(5)}`]);
  else rows = DATA.members.map((m) => [m, value(m.war[scope], m.defense[scope]), detail(m.war[scope], m.defense[scope]),
    rank ? rank(m.war[scope], m.defense[scope], scope) : null]).filter((r) => typeof r[1] === "number" && (r[1] !== 0 || !COUNTS.has(metric)));
  rows.sort((a, b) => (b[3] ?? b[1]) - (a[3] ?? a[1]));
  const span = rows.length ? { lo: Math.min(...rows.map((r) => r[1])), hi: Math.max(...rows.map((r) => r[1])) } : null;
  const opts = (obj, cur) => Object.entries(obj).map(([k, v]) => `<option value="${k}" ${k === cur ? "selected" : ""}>${esc(Array.isArray(v) ? v[0] : v)}</option>`).join("");
  setTimeout(() => {
    const go = () => { location.hash = `#/leaderboards/${document.getElementById("metric").value}/${document.getElementById("scope").value}`; };
    document.getElementById("metric").onchange = go;
    document.getElementById("scope").onchange = go;
  });
  return `<div class="controls"><select id="metric" aria-label="Stat">${opts(METRICS, metric)}</select><select id="scope" aria-label="Wars" ${NOT_WARS.has(metric) ? "disabled" : ""}>${opts({ all: "All wars", cwl: "CWL", regular: "Regular wars" }, scope)}</select></div>
    <h2>${esc(label)}</h2>${rankList(rows.map(([m, v, d]) => [m, metric.endsWith("_rating") ? toned(v, span, fmt(v)) : fmt(v), d]))}
    <p class="note">${metric === "triple_rate" ? `Ranked as if everyone had ${PRIOR_ATTACKS} more attacks at the clan's own 3-star rate
    (${pct(clanTripleRate(scope))}), so a few lucky hits don't outrank a long record; the rate shown is each member's real one.`
    : metric === "hold_rate" ? `Ranked as if everyone's base had been hit ${PRIOR_ATTACKS} more times at the clan's own hold rate
    (${pct(clanHoldRate(scope))}), so a few lucky holds don't outrank a long record; the rate shown is each member's real one.`
    : metric.endsWith("_rating") ? `A rating from fewer than ${RATING_FULL_HITS} ${metric === "attack_rating" ? "hits" : "defenses"} counts less:
    ×${ratingFactor(1)} with one, ${fix((1 - RATING_FLOOR) / RATING_FULL_HITS)} more for each after, in full from ${RATING_FULL_HITS}.`
    : "Rates and averages need at least 3 attacks (or defenses)."} War stats come from wars the bot has recorded.
    In regular wars, a hit on a base that was already three-starred is a free hit and doesn't count; in CWL every hit counts.</p>`;
}

// A member's CWL eligibility: their TH18+ 3-star rate against the roster's, how high they hit, what's left to
// earn a spot, and the TH18+ hits.
// Where a member's TH18+ number sits against the roster's: a bar with their marker and a tick at the average.
// The 3-star rate's bar starts at 50% (lower if needed) so the usual 80-100% isn't squeezed; stars run
// from 1.5 (lower if needed) to 3. `what` names it, `fmt` writes a value.
function cwlBar(value, avg, who, what, lo, hi, step, fmt) {
  if (value == null || avg == null) return "";
  lo = Math.min(lo, Math.floor(Math.min(value, avg) / step) * step);
  const share = (x) => (x - lo) / (hi - lo), at = (x) => `${(share(x) * 100).toFixed(1)}%`;
  return `<div class="cwl-bar" role="img" aria-label="${what} ${fmt(value)}, ${who} average ${fmt(avg)}">
      <div class="cwl-bar-what">${what}</div>
      <div class="cwl-avg" style="left:${at(avg)}"><span${share(avg) < 0.35 ? ` style="right:auto;left:6px"` : ""}>${who} avg ${fmt(avg)}</span></div>
      <div class="rating-bar"><span class="rating-mark" style="left:${at(value)}"></span></div>
      <div class="rating-ends"><span>${fmt(lo)}</span><span>${fmt(hi)}</span></div>
    </div>`;
}

let cwlFree = false;  // the "Include free hits" toggle: kept while moving between members
function cwlReadiness(m) {
  const r = m.cwl_ready, R = DATA.cwl_rules;
  if (!r || !R || !("rate" in r)) return "";
  // The numbers shown: as the status counts them (no free hits), or with free hits when toggled on.
  const free = cwlFree && r.with_free, v = free ? r.with_free : r;
  setTimeout(() => {
    const box = document.getElementById("cwlfree");
    // Redraw just this section, so the page stays where it is.
    if (box) box.addEventListener("change", () => { cwlFree = box.checked; document.getElementById("cwlelig").outerHTML = cwlReadiness(m); });
  });
  const [label, cls] = CWL_STATUS[r.status] || ["–", "muted"];
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const avg = v.roster || {}, who = avg.source === "roster" ? "roster" : "clan", avgName = avg.source === "roster" ? "the CWL roster's" : "the clan's";
  const avgText = r.roster?.rate == null ? "" : pct(r.roster.rate / 100);  // the explanation: always the official numbers
  let why;
  if (r.override) {
    why = `A leaders' call: <b>${label.toLowerCase()}</b>. By the numbers they'd be ${(CWL_STATUS[r.computed] || ["–"])[0].toLowerCase()}${r.computed === "out" && r.out_reason ? ` (${esc(r.out_reason)})` : ""}.`;
  } else if (r.status === "out") {
    why = `Out for now: ${esc(r.out_reason || "")}.`;
  } else if (r.status === "eligible") {
    why = `Three-stars ${pct(r.rate / 100)} of TH18+ bases${avgText ? `, at or above ${avgName} ${avgText}` : ""}: eligible.`;
  } else if (r.status === "not_yet") {
    why = `Three-stars ${pct(r.rate / 100)} of TH18+ bases, under ${avgName} ${avgText}. Beating the average earns a CWL spot.`;
  } else if (!r.count) {
    why = `No TH18+ hits yet. ${R.min_hits} hits on TH18+ bases, three-starring at least as often as ${avgName} ${avgText || "average"}, earn a CWL spot; regular wars count.`;
  } else {
    why = `${r.count} of ${R.min_hits} TH18+ hits so far. ${plural(R.min_hits - r.count, "more hit")} on TH18+ bases, three-starring at least as often as ${avgName} ${avgText || "average"}, earn a CWL spot; regular wars count.`;
  }
  if (r.heroes_vs != null) why += ` Heroes: ${r.heroes_vs >= 0 ? `${r.heroes_vs}% above` : `${-r.heroes_vs}% below`} the eligible members' median.`;
  const vs = v.rate == null || avg.rate == null ? "" : v.rate >= avg.rate ? "win" : "loss";
  let html = `<section id="cwlelig"><h2>CWL eligibility</h2>` + (r.with_free ? `<label class="cwl-free"><input type="checkbox" id="cwlfree"${free ? " checked" : ""}> Include free hits</label>` : "") + ledger([
    [`<span class="cwl-st ${cls}">${label}${r.override ? "*" : ""}</span>`, r.override ? "CWL (leaders' call)" : "CWL"],
    [v.rate == null ? "–" : pct(v.rate / 100), `TH18+ 3-star rate${v.count ? ` (${v.triples}/${v.count})` : ""}${avg.rate == null ? "" : ` · ${who} ${pct(avg.rate / 100)}`}`, vs],
    [v.stars == null ? "–" : v.stars.toFixed(2), `avg TH18+ stars${avg.stars == null ? "" : ` · ${who} ${avg.stars.toFixed(2)}`}`,
      v.stars == null || avg.stars == null ? "" : v.stars >= avg.stars ? "win" : "loss"],
    [v.rank == null ? "–" : pct(v.rank / 100), "avg rank of TH18+ bases hit"],
    r.slots ? [`${r.missed}/${r.slots}`, "missed, latest attacks", r.missed ? "loss" : ""] : null,
  ]) + `<div class="cwl-bars">${cwlBar(v.rate, avg.rate, who, "TH18+ 3-star rate", 50, 100, 10, (x) => `${Math.round(x)}%`)}${
    cwlBar(v.stars, avg.stars, who, "Average TH18+ stars", 1.5, 3, 0.5, (x) => x.toFixed(2).replace(/\.?0+$/, "") + "★")}</div>` + `<p class="note">${free ? "Showing free hits too (on a base already three-starred, in regular wars); the status doesn't count them. " : ""}${why}</p>`;
  let workings = "";
  if (v.hits?.length) {
    workings += table(v.hits, [
      { label: "Hit", key: null, html: (h) => `${stars(h.stars)} <b>${Math.round(h.pct)}%</b>${h.free ? ` ${FREE_HIT}` : ""}` },
      { label: "Target", key: null, html: (h) => `#${h.rank} of ${h.of} TH18+${h.pos ? ` <span class="muted">· spot ${h.pos}</span>` : ""}` },
      { label: "Rank", key: null, html: (h) => `${h.height}%`, num: true },
      { label: "War", key: null, html: (h) => `<span class="muted">${h.kind === "cwl" ? `CWL round ${h.round}` : "War"} vs</span> ${esc(h.opponent)}` },
      { label: "Date", key: null, html: (h) => `<span class="muted">${when(h.when)}</span>`, num: true },
    ]);
  }
  return html + calc("cwl", workings + `<p class="note">Every CWL opponent is a TH18 or TH19 now, so this looks at each member's last ${R.recent_hits} hits on
    TH18+ bases (CWL and regular wars; free hits don't count). The 3-star rate is how many of them were three-stars. The rank is where each base sat
    among that war's TH18+ bases: 100% for their top one, 0% for their bottom one, evenly in between; the average shows how high they hit.
    The average to beat is ${avgName}: ${avg.source === "roster" ? `everyone on the CWL roster${avg.players ? ` (${avg.players} with TH18+ hits)` : ""}` : "the whole clan (nobody is on the CWL roster yet)"},
    ${avg.hits ? `${avg.triples} three-stars in ${avg.hits} hits` : "no hits yet"}, each player's last ${R.recent_hits}. Eligible: at least ${R.min_hits} TH18+ hits,
    a 3-star rate at or above that, and fewer than ${R.max_missed} missed in their last ${R.slots} attacks. Leaders can make the call either way (marked *).</p>`) + `</section>`;
}

// Donated vs received as one bar split between the two, with the ratio and the member's place in the clan.
function givePanel(m) {
  const given = m.donations_total || 0, got = m.received_total || 0;
  const head = `<h3>Donations <small>since ${esc(when(m.tracked_since, { month: "short", day: "numeric", year: "numeric" }))}</small></h3>`;
  if (!given && !got) return head + `<p class="note">Nothing donated or received yet.</p>`;
  const rank = DATA.members.filter((x) => (x.donations_total || 0) > given).length + 1;
  const ratio = !got ? "hasn't needed any troops yet" : !given ? "hasn't donated yet"
    : given >= got ? `gives ${(given / got).toFixed(1)} troops for every 1 received` : `receives ${(got / given).toFixed(1)} troops for every 1 given`;
  const share = Math.round((given / (given + got)) * 100);
  return head + `<div class="give" role="img" aria-label="Donated ${num(given)}, received ${num(got)}">
      <div class="give-nums"><span><b>${num(given)}</b> donated</span><span><b>${num(got)}</b> received</span></div>
      <div class="give-bar"><span class="given" style="flex-grow:${given}"></span><span class="got" style="flex-grow:${got}"></span></div>
      <p class="note">${share}% given · ${ratio}${given ? ` · ${rank === 1 ? "the" : ordinal(rank)} most donated in the clan` : ""}</p>
    </div>`;
}

// A member's war stats, one scope at a time: tabs for all wars, CWL and regular wars (the choice is
// kept while moving between members).
const WAR_SCOPES = [["all", "All wars"], ["cwl", "CWL"], ["regular", "Regular wars"]];
let warScope = "all";

// Attack and defence ratings (wars.py ratings): points per hit. Attack: each hit's result (stars + destruction)
// against what's expected for the Town Hall gap, 100 for meeting it at TH18; less hitting down or at lower Town Halls (10% less per
// level below 18). A hold scores 100 for a TH18 holding against a TH18, more against stronger attackers and
// at lower Town Halls, where bases are easier to three-star. Shown against the clan: worst red, best green.
// The numbers behind them, for the explanations only (the ratings come worked out in data.json). They're
// copies of wars.py's, and tests/test_site_js.py fails when the two differ: then change them here, and
// check the words that go with them (PAR below).
const RATING_FULL_HITS = 10, RATING_FLOOR = 0.9;  // sample_factor: a rating from few hits counts less
const EXPECTED = [4.0, 3.6, 3.2, 2.9, 2.5, 2.0, 1.6, 1.3];  // EXPECTED_SCORE, by Town Hall gap; the last for any more
const CLEANUP_DOWN = 3, DOWN_STEP = 0.2;  // CLEANUP_GAP, DOWN_DISCOUNT: this much less per Town Hall down
const TOP_TH = 18, LEVEL_STEP = 0.1, LEVEL_FLOOR = 0.1, HOLD_CAP = 3;
const GAP_CAP = 4;  // DEFENSE_WEIGHT: doubles per Town Hall up, halves per one down, this far either way
const MIRROR_BONUS = 1.5, MIRROR_FORGIVE = 0.5;
const fix = (x, n = 4) => String(+x.toFixed(n));  // without floating point's leftovers (0.1 * 3 = 0.30000000000000004)
const ratingFactor = (hits) => (hits >= RATING_FULL_HITS ? 1 : Math.round((RATING_FLOOR + (1 - RATING_FLOOR) * hits / RATING_FULL_HITS) * 10000) / 10000);
const RANGE_HITS = 1;  // the clan's lowest and highest (bar ends, colours) come from members with this many hits
const RATINGS = {
  attack: ["Attack rating", (s) => s.attack_rating, (s) => s.attacks, "hits"],
  defense: ["Defense rating", (s, d) => d.defense_rating, (s, d) => d.attacked, "times attacked"],
};
function clanRange(scope, which) {
  const [, value, hits] = RATINGS[which];
  const vals = DATA.members.filter((m) => hits(m.war[scope], m.defense[scope]) >= RANGE_HITS)
    .map((m) => value(m.war[scope], m.defense[scope])).filter((v) => typeof v === "number");
  return vals.length ? { lo: Math.min(...vals), hi: Math.max(...vals) } : null;
}
const place = (v, range) => (!range || range.hi <= range.lo ? 0.5 : Math.max(0, Math.min(1, (v - range.lo) / (range.hi - range.lo))));
// Red to amber to green (never the muddy brown a straight red-green blend goes through).
function toneColor(p) {
  return p <= 0.5 ? `color-mix(in srgb, var(--tone-mid) ${Math.round(p * 200)}%, var(--tone-lo))`
    : `color-mix(in srgb, var(--tone-hi) ${Math.round((p - 0.5) * 200)}%, var(--tone-mid))`;
}
function toned(value, range, text) {
  if (!range) return text;
  return `<span class="toned" style="color:${toneColor(place(value, range))}">${text}</span>`;
}
const pts = (v) => num(Math.round(v || 0));

// How a rating adds up (wars.py rating_breakdown): one line per pair of Town Halls, each with an "i" that
// shows the calculation on hover (or tap).
const tip = (text, cls = "") => `<span class="tip ${cls}" tabindex="0" role="note" aria-label="${esc(text)}" data-tip="${esc(text)}">i</span>`;
// The formulas (wars.py attack_points, hold_points, sample_factor), written out in the attacker's and the
// defender's Town Halls only, one per line (the tip's "formula" class keeps the breaks).
const FEW_STEP = fix((1 - RATING_FLOOR) / RATING_FULL_HITS), LAST_GAP = EXPECTED.length - 1;
const MIRROR_RULE = `Regular wars, hits above your mirror: points over par × ${MIRROR_BONUS}, points under par × ${MIRROR_FORGIVE}`;
const RATING_TIP = [
  `Attack = avg over hits with A − D < ${CLEANUP_DOWN} of 100 ×(★ + destruction ÷ 100) ÷ [${EXPECTED.map((x) => x.toFixed(1)).join(", ")}][min(${LAST_GAP}, max(0, D − A))]`
    + ` × max(${LEVEL_FLOOR}, 1 + ${LEVEL_STEP} × (D − ${TOP_TH})) × (1 + ${DOWN_STEP} × min(0, D − A)) × (${RATING_FLOOR} + ${FEW_STEP} × min(${RATING_FULL_HITS}, hits))`,
  `${MIRROR_RULE} (par: ★ + destruction ÷ 100 exactly the number in [ ])`,
  "",
  `Defense = Σ over holds of 100 × 2^min(${GAP_CAP}, max(−${GAP_CAP}, A − D)) × min(${HOLD_CAP}, 1 ÷ max(${LEVEL_FLOOR}, 1 + ${LEVEL_STEP} × (D − ${TOP_TH}))) ÷ times attacked`
    + ` × (${RATING_FLOOR} + ${FEW_STEP} × min(${RATING_FULL_HITS}, times attacked))`,
  "",
  "A = attacker's TH, D = defender's TH",
].join("\n");
// The same formulas typeset (MathML, which browsers draw natively, like LaTeX), for the rating tip.
const MATH = {
  i: (x) => `<mi>${x}</mi>`, n: (x) => `<mn>${x}</mn>`, o: (x) => `<mo>${x}</mo>`, t: (x) => `<mtext>${x}</mtext>`,
  row: (...xs) => `<mrow>${xs.join("")}</mrow>`,
  frac: (a, b) => `<mfrac>${a}${b}</mfrac>`,
  sub: (a, b) => `<msub>${a}${b}</msub>`,
  sup: (a, b) => `<msup>${a}${b}</msup>`,
  under: (a, b) => `<munder>${a}${b}</munder>`,
  paren: (...xs) => `<mrow><mo>(</mo>${xs.join("")}<mo>)</mo></mrow>`,
  fn: (name, ...args) => `<mrow><mspace width="0.17em"></mspace><mi>${name}</mi><mo>(</mo>${args.join("<mo>,</mo>")}<mo>)</mo></mrow>`,
  // Rows aligned on their "=": [name, right-hand side]; a row with no name carries on the line above.
  lines: (...rows) => `<math display="block"><mtable>${rows.map(([name, rhs]) => `<mtr${name ? ' class="first"' : ""}><mtd class="lhs">${
    name ? `<mtext>${name}</mtext>` : ""}</mtd><mtd class="eq">${name ? "<mo>=</mo>" : ""}</mtd><mtd class="rhs">${rhs}</mtd></mtr>`).join("")}</mtable></math>`,
  // The same, for narrow screens: "name =" on a row of its own, then each part indented under it.
  stack: (...rows) => `<math display="block"><mtable>${rows.map(([name, rhs]) => (name
    ? `<mtr class="first"><mtd><mtext>${name}</mtext><mspace width="0.3em"></mspace><mo>=</mo></mtd></mtr>` : "") + `<mtr><mtd class="in">${rhs}</mtd></mtr>`).join("")}</mtable></math>`,
};
const RATING_MATH = (() => {
  const { i, n, o, t, row, frac, sub, sup, under, paren, fn, lines, stack } = MATH;
  const DA = row(i("D"), o("−"), i("A"));
  const level = fn("max", n(LEVEL_FLOOR), row(n("1"), o("+"), n(LEVEL_STEP), paren(i("D"), o("−"), n(TOP_TH))));
  const few = frac(row(n(RATING_FLOOR), o("+"), n(FEW_STEP), fn("min", n(RATING_FULL_HITS), i("n"))), i("n"));
  const par = sub(row(o("["), EXPECTED.map((x) => n(x.toFixed(1))).join(o(",")), o("]")),
    fn("min", n(LAST_GAP), fn("max", n("0"), DA)));
  const hits = row(few, under(o("∑"), row(t("hits"), o(":"), i("A"), o("−"), i("D"), o("&lt;"), n(CLEANUP_DOWN))));
  const score = frac(row(n("100"), paren(t("stars"), o("+"), frac(t("destruction"), n("100")))), par);
  const down = row(o("·"), paren(n("1"), o("+"), n(DOWN_STEP), fn("min", n("0"), DA)));
  const holds = row(few, under(o("∑"), t("holds")), n("100"));
  const gap = row(o("·"), sup(n("2"), fn("min", n(GAP_CAP), fn("max", n(`−${GAP_CAP}`), row(i("A"), o("−"), i("D"))))));
  const high = row(o("·"), fn("min", n(HOLD_CAP), frac(n("1"), level)));
  // Wide screens: two lines each. Narrow ones: a factor a line.
  const wide = lines(["Attack", row(hits, score)], ["", row(o("·"), level, down)], ["Defense", row(holds, gap)], ["", high]);
  const narrow = stack(["Attack", hits], ["", score], ["", row(o("·"), level)], ["", down], ["Defense", holds], ["", gap], ["", high]);
  return `<span class="wide">${wide}</span><span class="narrow">${narrow}</span>`  // (spans: it sits in a <p>)
    + `<span class="tip-note"><i>A</i> = attacker's Town Hall, <i>D</i> = defender's Town Hall,
       <i>n</i> = hits counted (attack) or times attacked (defense).</span>`
    + `<span class="tip-note">${MIRROR_RULE} (par: stars + destruction/100 exactly the number in the [ ]).</span>`;
})();
// A tip with HTML in it (richTip: the typeset formulas); `label` is the plain-text version, for screen readers.
// It opens over the whole paragraph it's in (that paragraph gets class "has-rich-tip"), not just the "i".
const richTip = (html, label) => `<span class="tip rich" tabindex="0" role="note" aria-label="${esc(label)}">i<span class="tip-box" aria-hidden="true">${html}</span></span>`;
const thGap = (g) => (g === 0 ? "same TH" : `${Math.abs(g)} TH ${g > 0 ? "up" : "down"}`);
// What's par for a hit, in words, by Town Hall gap (EXPECTED).
const PAR = { 0: "a three-star", 1: "a three-star most of the time", 2: "a high 2-star, sometimes a 3", 3: "a high 2-star",
  4: "a 2-star", 5: "a low 2-star", 6: "a 1-star", 7: "a 1-star" };
const par = (gap) => PAR[Math.max(0, Math.min(7, gap))];
const STAR_WORDS = ["zero", "one", "two", "three"];
function results(g) {  // "3 three-stars, 2 two-stars (avg 94%)"
  const parts = [3, 2, 1, 0].filter((s) => g.by_stars?.[s]).map((s) => `${g.by_stars[s]} ${STAR_WORDS[s]}-star${g.by_stars[s] === 1 ? "" : "s"}`);
  return `${parts.join(", ")}${g.by_stars?.[3] === g.hits ? "" : ` <span class="muted">(avg ${g.avg_destruction}%)</span>`}`;
}
const n1 = (x) => (Math.round(x * 10) / 10).toString();
function ratingParts(which, groups, rating) {
  if (!groups?.length) return "";
  const counted = groups.filter((g) => !g.cleanup);
  const hits = counted.reduce((s, g) => s + g.hits, 0);
  const total = counted.reduce((s, g) => s + (which === "attack" ? g.points : g.scored * g.each), 0);
  const lines = groups.map((g) => which === "attack" && g.cleanup
    ? `<li class="muted">TH${g.att_th} on TH${g.def_th} (${thGap(g.gap)}): ${g.hits} hit${g.hits === 1 ? "" : "s"}, clean-up, not counted${
      tip("Hitting 3 or more Town Halls down is cleaning up a bottom base: it doesn't count for or against the attack rating.")}</li>`
    : which === "attack"
    ? `<li>TH${g.att_th} on TH${g.def_th} <span class="muted">(${thGap(g.gap)})</span>: ${g.by_stars ? results(g) : `${g.hits} hit${g.hits === 1 ? "" : "s"}`}. <span class="muted">Par: ${par(g.gap)}.</span> → <b>${n1(g.points)}</b> pts${
      tip(`Hitting at par scores 100 points (on a TH18; 10% less per level below, 10% more on a TH19). The maths: each hit's result is its stars plus destruction ÷ 100 (a three-star is 4.0, a 2-star at 95% is 2.95), and par here (${par(g.gap)}) is ${g.expected.toFixed(1)}. Points = result ÷ ${g.expected.toFixed(1)} × 100 × ${g.level} (TH${g.def_th} level)${g.discount < 1 ? ` × ${g.discount} (hitting down)` : ""}.${g.above ? ` ${g.above === g.hits ? (g.hits === 1 ? "It was" : "All were") : `${g.above} of them were`} above your mirror in a regular war: points over par count ${MIRROR_BONUS}×, points under par only ${MIRROR_FORGIVE}×.` : ""} These ${g.hits} hits averaged ${(g.score / g.hits).toFixed(2)}, so ${n1(g.points / g.hits)} each.`)}</li>`
    : `<li>TH${g.att_th} hitting this TH${g.def_th} <span class="muted">(attacker ${thGap(g.gap)})</span>: held ${g.scored} of ${g.hits} × ${n1(g.each)} = <b>${n1(g.scored * g.each)}</b>${
      tip(`One hold here: 100 × ${g.gap_weight} (attacker ${thGap(g.gap)}) × ${g.level} (a TH${g.def_th} base: holds count more at lower Town Halls, at most 3x) = ${n1(g.each)} points. Three-starred hits score 0.`)}</li>`);
  const f = ratingFactor(hits);
  return `<ul class="rating-parts">${lines.join("")}<li class="sum">${n1(total)} points ÷ ${hits} ${which === "attack" ? "hits" : "times attacked"}${
    f < 1 ? ` × ${f} <span class="muted">(fewer than ${RATING_FULL_HITS})</span>` : ""} = <b>${pts(rating)}</b>${
    tip(which === "attack" ? "The rating is the average points per hit. Free hits (on a base already three-starred, in regular wars) aren't counted."
      : "The rating is the average points per hit, with three-starred hits counting 0. Free hits (on a base already three-starred, in regular wars) aren't counted.")}</li></ul>`;
}

// A rating on the clan's scale: a bar from the clan's lowest to highest (everyone with hits), with a
// marker where this member is. How it adds up is in ratingCalc, behind "Show calculations".
function ratingBar(m, scope, which) {
  const [label, value, hits, unit] = RATINGS[which];
  const s = m.war[scope], d = m.defense[scope], v = value(s, d), n = hits(s, d), range = clanRange(scope, which);
  if (!n || typeof v !== "number") return "";  // (data from before the ratings existed: nothing, not a 0)
  const rated = ratedHits(which === "attack" ? s : d, 0);
  const few = rated && rated < RATING_FULL_HITS ? ` <span class="muted">· ×${ratingFactor(rated)} until ${RATING_FULL_HITS}</span>` : "";
  const bar = range ? `<div class="rating-bar"><span class="rating-mark" style="left:${(place(v, range) * 100).toFixed(1)}%"></span></div>
    <div class="rating-ends"><span>${pts(range.lo)} lowest</span><span>highest ${pts(range.hi)}</span></div>` : "";
  return `<div class="rating"><div class="rating-head"><span>${label}</span><b>${toned(v, range, pts(v))}</b>
    <small>${num(n)} ${unit}${few}</small></div>${bar}</div>`;
}
function ratingCalc(m, scope, which) {
  const [label, value, hits] = RATINGS[which];
  const s = m.war[scope], d = m.defense[scope], v = value(s, d);
  if (!hits(s, d) || typeof v !== "number") return "";
  return `<div><h3>${label}</h3>${ratingParts(which, which === "attack" ? s.breakdown : d.breakdown, v)}</div>`;
}

// "Show calculations": the workings behind a number, folded away until asked for. Stays open or shut
// while moving between members and war tabs.
const calcOpen = {};
function calc(key, body, summary = "Show calculations") {
  setTimeout(() => document.querySelectorAll(`details.calc[data-key="${key}"]`).forEach((el) =>
    el.addEventListener("toggle", () => { calcOpen[key] = el.open; })));
  return `<details class="calc" data-key="${key}"${calcOpen[key] ? " open" : ""}><summary>${summary}</summary>${body}</details>`;
}

function warLedger(m, scope) {
  const s = m.war[scope], d = m.defense[scope];
  return ledger([
    [s.attacks ? pct(s.triples / s.attacks) : "–", "3-star rate", "gold"],
    [num(s.attacks), "attacks"],
    [s.avg_stars.toFixed(2), "avg stars"],
    [`${Math.round(s.avg_destruction)}%`, "avg destruction"],
    [num(s.missed), "missed", s.missed ? "loss" : ""],
    d.attacked && [pct(d.held / d.attacked), "hits held", d.held * 2 >= d.attacked ? "win" : "loss"],
    d.attacked && [num(d.attacked), "times attacked"],
  ]) + (s.attack_rating === undefined ? "" : `<div class="ratings">${ratingBar(m, scope, "attack")}${ratingBar(m, scope, "defense")}</div>`
    + calc("ratings", `<div class="ratings">${ratingCalc(m, scope, "attack")}${ratingCalc(m, scope, "defense")}</div>
    <p class="note">Ratings are points per hit. Attack: each hit against par for the Town Hall gap (a three-star at the same
    TH, a high 2-star three up, a 1-star six up); hitting at par is 100 at TH18, and clean-ups 3+ TH down don't count. In regular
    wars, a hit above your mirror counts what it beats par by 1.5× and what it misses by only half. Defense:
    100 is a TH18 holding against a TH18, more against stronger attackers. Lower Town Halls are easier to three-star, so
    there attacks score less and holds more. The bar runs from the clan's lowest to highest.</p>`));
}

function warStats(m) {
  const scopes = WAR_SCOPES.filter(([s]) => m.war[s].wars || m.war[s].attacks || m.defense[s].attacked);
  if (!scopes.length) return "";
  const shown = scopes.some(([s]) => s === warScope) ? warScope : scopes[0][0];
  setTimeout(() => {
    const box = document.getElementById("warstats");
    if (!box) return;
    box.querySelectorAll("[data-scope]").forEach((b) => b.addEventListener("click", () => {
      warScope = b.dataset.scope;
      box.querySelectorAll("[data-scope]").forEach((x) => x.setAttribute("aria-selected", x === b));
      box.querySelector(".scope-body").innerHTML = warLedger(m, warScope);
    }));
  });
  return `<div id="warstats"><div class="scope-tabs" role="tablist" aria-label="Which wars">${scopes.map(([s, name]) =>
    `<button type="button" role="tab" data-scope="${s}" aria-selected="${s === shown}">${name}</button>`).join("")}</div>
    <div class="scope-body">${warLedger(m, shown)}</div></div>`;
}

// A leader's mark of honour (veterans.py): "Veteran", or "Veteran · <title>", next to the name.
const vetMark = (m) => (m.veteran ? ` <span class="vet">${esc(m.veteran)}</span>` : "");
// The quiet version for the Members table: a small blossom, the mark itself on hover (or tap).
const vetDot = (m) => (m.veteran ? ` <span class="vet-dot" tabindex="0" role="img" aria-label="${esc(m.veteran)}" data-tip="${esc(m.veteran)}">✿</span>` : "");

// What changed in a member's village since the reader's previous visit (reader/compare.py): boxes drawn
// over the screenshot, and one line naming the buildings. Patches the model couldn't name as an upgrade
// count as "other changes" (a troop or hero standing there, a decoration).
const boxPct = (v) => `${(Math.min(1, Math.max(0, +v || 0)) * 100).toFixed(1)}%`;
function baseBoxes(base) {
  if (!base.since || !Array.isArray(base.changes)) return "";
  return base.changes.filter((c) => Array.isArray(c.box) && c.box.length === 4).map((c) => {
    const [x1, y1, x2, y2] = c.box, label = c.building ? `${c.building} ${c.change}` : "changed";
    return `<span class="base-box${c.change === "other" ? " other" : ""}" title="${esc(label)}" style="left:${boxPct(x1)};top:${boxPct(y1)};width:${boxPct(x2 - x1)};height:${boxPct(y2 - y1)}"></span>`;
  }).join("");
}
function baseChanges(base) {
  if (!base.since || !Array.isArray(base.changes)) return "";
  const named = base.changes.filter((c) => c.building && c.change !== "other").map((c) => `${esc(c.building)} ${c.change}`);
  const others = base.changes.length - named.length;
  if (others) named.push(`${others} other change${others === 1 ? "" : "s"}`);
  return `<p class="base-changes">Since ${esc(when(base.since, { month: "short", day: "numeric" }))}: ${named.length ? named.join(" · ") : "no changes spotted"}</p>`;
}

// A member's building upgrades over time, spotted by comparing their base screenshots (reader/compare.py
// on the reader PC, logged by the gate in building_changes). Grouped by the visit that spotted them.
function upgradesPage(tag) {
  const m = MEMBERS.get(tag);
  if (!m) return `<p class="empty">That player isn't in the clan right now.</p>`;
  const ups = m.upgrades || [], day = { month: "short", day: "numeric" };
  const back = `<a class="back" href="#/player/${encodeURIComponent(tag)}">← ${esc(m.name)}</a>`;
  let html = back + `<h2>${esc(m.name)} <small>building upgrades</small></h2>`;
  if (!ups.length) return html + `<p class="empty">No building upgrades spotted yet.</p>`;
  const month = Date.now() / 1000 - 30 * 86400, latest = ups[0].seen;
  html += ledger([
    [num(ups.length), "spotted"],
    [num(ups.filter((u) => u.seen >= month).length), "in the last 30 days"],
    [num(ups.filter((u) => u.seen === latest && u.change === "upgrading").length), "upgrading now"],
  ], "three");
  const visits = new Map();
  for (const u of ups) {
    const key = `${u.seen}/${u.since}`;
    if (!visits.has(key)) visits.set(key, { seen: u.seen, since: u.since, items: [] });
    visits.get(key).items.push(`${esc(u.building)} ${u.change}`);
  }
  html += `<ol class="news upgrades">${[...visits.values()].map((v) => `<li><span class="d">${esc(when(v.seen, day))} <span class="muted">· since ${esc(when(v.since, day))}</span></span>
    <span>${v.items.join(" · ")}</span></li>`).join("")}</ol>
    <p class="note">Compared from screenshots of the base taken about every other day. A building can be missed, or seen twice: upgrading on
    one visit, upgraded on a later one. Walls aren't counted.</p>`;
  return html;
}

// What went up, item by item (bot/snapshots.py upgrades): "Barbarian King 95 → 96". Levels from before
// troops and spells were itemized (2026-10-15) show as one count.
// A member's upgrades in columns by kind (bot/snapshots.py upgrades; siege machines go with the troops),
// biggest gains first: the new level, and how many levels it went up (or "new" for an unlock). Long
// columns show the first few and fold the rest away.
const UPGRADE_GROUPS = [["Heroes", ["hero"]], ["Pets", ["pet"]], ["Troops", ["troop", "siege"]], ["Spells", ["spell"]]];
const UPGRADES_SHOWN = 6;
function progressItems(p) {
  if (!p || (!p.upgrades?.length && !p.not_itemized)) return "";
  const row = (u) => `<li><span>${esc(u.name)}</span>${u.from
    ? `<span><b>${u.to}</b> <span class="muted">+${u.to - u.from}</span></span>` : `<span class="new">new · ${u.to}</span>`}</li>`;
  const cols = UPGRADE_GROUPS.map(([label, kinds]) => {
    const ups = (p.upgrades || []).filter((u) => kinds.includes(u.kind));
    if (!ups.length) return "";
    const gained = ups.reduce((s, u) => s + u.to - u.from, 0);
    const days = Math.round(ups.reduce((s, u) => s + (u.days || 0), 0));
    const shown = ups.slice(0, UPGRADES_SHOWN), rest = ups.slice(UPGRADES_SHOWN);
    return `<div><h4>${label} <span class="muted">+${num(gained)}${days ? ` · ${num(days)}d` : ""}</span></h4><ul>${shown.map(row).join("")}</ul>${rest.length
      ? `<details><summary>${rest.length} more</summary><ul>${rest.map(row).join("")}</ul></details>` : ""}</div>`;
  }).join("");
  return `<div class="upgrade-cols">${cols}</div>${p.not_itemized ? `<p class="note">Plus ${num(p.not_itemized)} earlier troop or spell
    level${p.not_itemized === 1 ? "" : "s"}, from before levels were tracked item by item.</p>` : ""}`;
}

function playerPage(tag, sub) {
  if (sub === "upgrades") return upgradesPage(tag);
  const m = MEMBERS.get(tag);
  if (!m) return `<p class="empty">That player isn't in the clan right now.</p>`;
  const since = m.joined ? ` · in the clan since ${when(m.joined, { month: "short", day: "numeric", year: "numeric" })}` : "";
  let html = `<div class="player-head">${th(m.th)}<div><h2>${esc(m.name)}${vetMark(m)}</h2><p>${ROLES[m.role] || ""} · ${esc(m.tag)} · ${m.league_icon ? `<img class="league" src="${esc(m.league_icon)}" alt="${esc(m.league || "")}" title="${esc(m.league || "")}">` : "Unranked"}${since}</p></div></div>`;
  if (ADMIN) html += leaderBox(tag);
  if (m.donations_total != null) html += givePanel(m);
  if (m.base) {
    const seen = when(m.base.taken, { month: "short", day: "numeric", year: "numeric" });
    html += `<h3>Base <small>seen ${esc(seen)}</small></h3>
      <a class="shot base-shot" href="${esc(m.base.src)}" data-src="${esc(m.base.src)}" data-cap="${esc(`${m.name}'s village, ${seen}`)}">
        <img src="${esc(m.base.src.replace(/\.webp$/, "-t.webp"))}" alt="${esc(m.name)}'s village" loading="lazy">${baseBoxes(m.base)}</a>${baseChanges(m.base)}`;
    if (m.upgrades?.length) {
      html += `<p class="base-changes"><a class="link" href="#/player/${encodeURIComponent(tag)}/upgrades">Building upgrades spotted: ${num(m.upgrades.length)} →</a></p>`;
    }
  }
  if (m.progress || m.games) {
    html += `<h3>Progress</h3>` + ledger([
      m.progress && [`+${num(m.progress.gained)}`, `levels upgraded in ${m.progress.days} day${m.progress.days === 1 ? "" : "s"}`, "gold"],
      m.progress && [`${m.progress.upgrade_days}d`, "of upgrades (each level at the time it takes in the game)"],
      m.progress && m.progress.days >= 7 && [`${m.progress.days_per_week}d`, "of upgrades a week at this pace"],
      m.progress && m.progress.th_to > m.progress.th_from && [`TH${m.progress.th_from} → ${m.progress.th_to}`, "town hall"],
      m.games && [num(m.games.points), `Clan Games points${m.games.ongoing ? " so far" : ""}`],
    ]) + progressItems(m.progress) + (m.progress ? calc("progress", `<p class="note">Every hero, troop, spell, siege machine and pet level they upgrade counts as one (hero equipment isn't counted for now),
      from a daily check of their profile. For the progress leaderboard each level counts as the time that upgrade takes
      in the game (from the game's own data files), so catching up on a cheap low level, like a level 1 Barbarian at TH19,
      counts for almost nothing and a week-long hero level for a week. Unlocking something new (level 1) is free: it comes
      with a building. It can add up to well over 7 days a week: builders, the lab and the pet house work at the same time,
      and books, hammers, potions and gems skip time.
      Buildings and walls aren't counted: the game doesn't share them.</p>`, "How progress is counted") : "");
  }
  html += warStats(m);
  html += cwlReadiness(m);
  const rec = cwlRecord(tag), seasons = rec.rows;
  if (seasons.length) {
    const best = Math.min(...seasons.map((r) => r.position));
    html += `<h2>CWL seasons</h2>` + ledger([
      [`<span class="perfect-n">${num(rec.perfect)}</span>`, "perfect CWLs", "gold"],
      [num(rec.streak), "perfect in a row now"],
      [num(rec.shown), "seasons on the board"],
      [ordinal(best), "best place"],
    ]) + `<p class="note">A perfect CWL is seven attacks, seven three-stars: 21 stars. Older seasons come from leaderboard screenshots, which only show the top of the board.</p>` + table(seasons, [
      { label: "Season", key: (r) => r.s.season, html: (r) => `<a class="link" href="#/cwl/history/${encodeURIComponent(r.s.season)}">${esc(r.s.label)}</a>${r.perfect ? ` ${PERFECT_MARK}` : ""}` },
      { label: "Place", key: (r) => -r.position, html: (r) => `<span class="muted">${ordinal(r.position)}</span>`, num: true },
      { label: "Stars", key: (r) => r.stars, html: (r) => `<b>${r.stars}</b> ${star}`, num: true },
      { label: "Destruction", key: (r) => r.destruction, html: (r) => `${num(r.destruction)}%`, num: true },
      { label: "Attacks", key: (r) => r.attacks, html: (r) => `${r.attacks}/${r.available}`, num: true },
    ], 0);
  }
  if (m.history?.length) html += `<h2>In the clan</h2>` + newsList(m.history.map((e) => ({ ...e, tag })));
  // The newest 10 of each; "Show all" fetches the rest (older data had them all right here).
  const whole = (key) => async () => (await loadExtra(`members/${encodeURIComponent(m.tag.slice(1))}.json`))[key];
  if (m.recent.length) {
    html += `<h2>Recent attacks</h2>` + firstRows(m.recent, [
      { label: "Result", key: null, html: (a) => `${stars(a.stars)} <b>${Math.round(a.pct)}%</b>${a.free ? ` ${FREE_HIT}` : ""}` },
      { label: "Hit", key: null, html: (a) => hitLine(a.own_th, a.pos ? `<span class="muted">#${a.pos}</span> ${th(a.th, "small")}` : "?") },
      { label: "War", key: null, html: (a) => `<span class="muted">${a.kind === "cwl" ? `CWL round ${a.round}` : "War"} vs</span> ${esc(a.opponent)}` },
      { label: "Date", key: null, html: (a) => `<span class="muted">${when(a.start)}</span>`, num: true },
    ], "attacks", m.recent_total, whole("recent"));
  }
  if (m.recent_defenses?.length) {  // enemy hits on their base: held (not three-starred) in green
    html += `<h2>Recent defenses</h2>` + firstRows(m.recent_defenses, [
      { label: "Result", key: null, html: (d) => `<span class="${d.stars < 3 ? "win" : "loss"}">${stars(d.stars)} <b>${Math.round(d.pct)}%</b> ${d.stars < 3 ? "held" : "three-starred"}</span>${d.free ? ` ${FREE_HIT}` : ""}` },
      { label: "Hit", key: null, html: (d) => hitLine(d.pos ? `<span class="muted">#${d.pos}</span> ${th(d.th, "small")}` : "?", d.own_th, true) },
      { label: "War", key: null, html: (d) => `<span class="muted">${d.kind === "cwl" ? `CWL round ${d.round}` : "War"} vs</span> ${esc(d.opponent)}` },
      { label: "Date", key: null, html: (d) => `<span class="muted">${when(d.start)}</span>`, num: true },
    ], "defenses", m.recent_defenses_total, whole("recent_defenses"));
  }
  return html;
}

// ---------------------------------------------------------------- screenshot viewer
// Streak proof opens over the page (a <dialog>): × or Esc or a click outside the picture closes
// it; arrows, arrow keys or a swipe go through that streak's screenshots.
const viewer = { shots: [], i: 0 };

function showShot(i) {
  viewer.i = (i + viewer.shots.length) % viewer.shots.length;
  document.getElementById("viewer-img").src = viewer.shots[viewer.i];
  document.getElementById("viewer-count").textContent = viewer.shots.length > 1 ? `${viewer.i + 1} of ${viewer.shots.length}` : "";
}

function setupViewer() {
  const d = document.getElementById("viewer");
  document.getElementById("page").addEventListener("click", (e) => {
    const a = e.target.closest("a.shot");
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;  // ctrl-click still opens a tab
    if (a.dataset.src) {  // one picture (a member's base)
      e.preventDefault();
      viewer.shots = [a.dataset.src];
      document.getElementById("viewer-cap").textContent = a.dataset.cap || "";
      d.classList.add("single");
      showShot(0);
      d.showModal();
      return;
    }
    const s = (DATA.streaks || []).find((x) => x.id === +a.dataset.id);
    if (!s) return;
    e.preventDefault();
    viewer.shots = s.shots;
    document.getElementById("viewer-cap").textContent = `${s.streak}-war win streak of ${s.clan}`;
    d.classList.toggle("single", s.shots.length < 2);
    showShot(+a.dataset.i);
    d.showModal();
  });
  document.getElementById("viewer-close").addEventListener("click", () => d.close());
  document.getElementById("viewer-prev").addEventListener("click", () => showShot(viewer.i - 1));
  document.getElementById("viewer-next").addEventListener("click", () => showShot(viewer.i + 1));
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
  d.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") showShot(viewer.i - 1);
    if (e.key === "ArrowRight") showShot(viewer.i + 1);
  });
  let x0 = null;
  d.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  d.addEventListener("touchend", (e) => {
    const dx = e.changedTouches[0].clientX - (x0 ?? e.changedTouches[0].clientX);
    if (Math.abs(dx) > 50 && viewer.shots.length > 1) showShot(viewer.i + (dx < 0 ? 1 : -1));
    x0 = null;
  });
  d.addEventListener("close", () => { document.getElementById("viewer-img").removeAttribute("src"); });
}

// ---------------------------------------------------------------- admin (lovelycoc.com only)
// The admin side runs on the clan's server behind lovelycoc.com/admin/ (admin.py): sign-in with a
// password and an authenticator code, and data that never goes into the public data.json (the chat).
const ADMIN_HOST = "lovelycoc.com";
let ADMIN = null;  // {user} once signed in
let CHAT = null;   // {rows, checked}
let LEADER = null; // bot/leaders.py's report: {housekeeping, log, strikes, seeded}
// What the admin side sent is good for a minute (an error too); after that, opening one of its pages shows
// what we have and fetches it again. `at` is when it came.
const stale = (x) => !x || Date.now() - x.at > 60000;
const chatView = { find: "", who: "" };
const leaderView = { how: "all", kind: "", find: "" };

async function checkAdmin() {
  if (location.hostname !== ADMIN_HOST) return;
  try {
    const r = await fetch("/admin/api/me", { credentials: "same-origin", cache: "no-store" });
    if (r.ok) ADMIN = await r.json();
  } catch (e) { /* not signed in, or the admin side is down: the public site works the same */ }
}

// The admin's own pages: first sign-in (choose a password, add the authenticator), the owner's
// user list, and changing a password. All talk to admin.py on this origin.
// The Admin tab: signed out, the sign-in form; signed in, a sub-menu over everything admins see.
const ADMIN_PAGES = [["", "Housekeeping"], ["log", "Member log"], ["strikes", "Strikes"], ["veterans", "Veterans"],
  ["chat", "Chat log"], ["visits", "Visitors"], ["levels", "Levels β"], ["users", "Users", "owner"], ["password", "Password"]];

function adminNav(sub) {
  const items = ADMIN.setup ? [] : ADMIN_PAGES.filter(([, , only]) => !only || ADMIN.role === only);
  return `<div class="subnav admin-nav">${items.map(([k, v]) => `<a href="#/admin${k ? `/${k}` : ""}" class="${(sub || "") === k ? "on" : ""}">${v}</a>`).join("")}
    <span class="who">${esc(ADMIN.user)} · <button type="button" id="signout">Sign out</button></span></div>`;
}

function adminSub(sub) {
  if (!ADMIN) return adminPage();
  if (ADMIN.setup || sub === "setup") return adminNav("setup") + setupPage();
  const page = { log: () => leadersPage("log"), strikes: () => leadersPage("strikes"), veterans: () => leadersPage("veterans"),
    chat: chatPage, visits: visitsPage, levels: levelsPage, users: usersPage, password: passwordPage }[sub] || (() => leadersPage(""));
  return adminNav(sub) + page();
}

function formPost(form, path, body, onOk) {
  const msg = form.querySelector(".msg"), button = form.querySelector("button[type=submit]");
  button.disabled = true;
  msg.textContent = "Checking…";
  adminPost(path, body).then(async (r) => {
    const data = await r.json().catch(() => ({}));
    if (r.ok) return onOk(data);
    msg.textContent = data.error || "That didn't work.";
    button.disabled = false;
  }).catch(() => { msg.textContent = "Couldn't reach the server."; button.disabled = false; });
}

function setupPage() {
  if (!ADMIN) return `<p class="empty">Sign in first (<a class="link" href="#/admin">admin</a>).</p>`;
  if (!ADMIN.setup) { setTimeout(() => { location.hash = "#/admin"; }); return ""; }
  setTimeout(async () => {
    const box = document.getElementById("setup-key");
    if (!box) return;
    try {
      const r = await fetch("/admin/api/setup", { credentials: "same-origin", cache: "no-store" });
      const data = await r.json();
      if (!r.ok) { box.textContent = data.error || "Couldn't get the key."; return; }
      box.innerHTML = `<b class="key">${esc(data.key)}</b>
        <span class="note">On a phone, <a class="link" href="${esc(data.uri)}">open it in the authenticator app</a> instead of typing.</span>`;
    } catch (e) { box.textContent = "Couldn't reach the server."; }
    const form = document.getElementById("setup");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (form.password.value !== form.password2.value) { form.querySelector(".msg").textContent = "The two passwords don't match."; return; }
      formPost(form, "/admin/api/setup", { password: form.password.value, code: form.code.value },
        () => { location.hash = "#/admin"; location.reload(); });
    });
  });
  return `<h2>Welcome, ${esc(ADMIN.user)} <small>first sign-in</small></h2>
    <p class="note">Two things before you can see anything: choose a password, and add this site to an authenticator app
      (Google Authenticator, Microsoft Authenticator, Authy, 1Password…). In the app: add an account, enter a setup key,
      time based. Then type the 6-digit code it shows.</p>
    <p class="aside" id="setup-key">Getting your key…</p>
    <form id="setup" class="signin" autocomplete="on">
      <label>New password (16 characters or more; a few words is easiest) <input name="password" type="password" autocomplete="new-password" required minlength="16" maxlength="200"></label>
      <label>The same password again <input name="password2" type="password" autocomplete="new-password" required minlength="16" maxlength="200"></label>
      <label>The 6-digit code from the app <input name="code" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9 ]{6,7}" required maxlength="7"></label>
      <button type="submit" class="join">Finish</button>
      <p class="note msg" role="status"></p>
    </form>`;
}

function passwordPage() {
  if (!ADMIN || ADMIN.setup) return `<p class="empty">Sign in first (<a class="link" href="#/admin">admin</a>).</p>`;
  setTimeout(() => {
    const form = document.getElementById("password-form");
    if (!form) return;
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (form.new_password.value !== form.new_password2.value) { form.querySelector(".msg").textContent = "The two new passwords don't match."; return; }
      formPost(form, "/admin/api/password", { password: form.password.value, new_password: form.new_password.value, code: form.code.value },
        () => { form.querySelector(".msg").textContent = "Changed. Your other devices are signed out."; form.reset(); form.querySelector("button[type=submit]").disabled = false; });
    });
  });
  return `<h2>Change your password</h2>
    <form id="password-form" class="signin" autocomplete="on">
      <label>Current password <input name="password" type="password" autocomplete="current-password" required maxlength="200"></label>
      <label>New password (16 characters or more) <input name="new_password" type="password" autocomplete="new-password" required minlength="16" maxlength="200"></label>
      <label>The new password again <input name="new_password2" type="password" autocomplete="new-password" required minlength="16" maxlength="200"></label>
      <label>The 6-digit code from your authenticator app <input name="code" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9 ]{6,7}" required maxlength="7"></label>
      <button type="submit" class="join">Change</button>
      <p class="note msg" role="status"></p>
    </form>`;
}

let USERS = null;

function usersPage() {
  if (!ADMIN || ADMIN.setup) return `<p class="empty">Sign in first (<a class="link" href="#/admin">admin</a>).</p>`;
  if (ADMIN.role !== "owner") return `<p class="empty">Only the owner manages users.</p>`;
  setTimeout(async () => {
    const list = document.getElementById("users"), form = document.getElementById("adduser"), shown = document.getElementById("temp");
    if (!list) return;
    const draw = async () => {
      try {
        const r = await fetch("/admin/api/users", { credentials: "same-origin", cache: "no-store" });
        USERS = r.ok ? (await r.json()).users : [];
      } catch (e) { USERS = []; }
      list.innerHTML = `<div class="sheet"><table><thead><tr><th>User</th><th>Role</th><th>Status</th><th>Last sign-in</th><th></th></tr></thead><tbody>${USERS.map((u) => `
        <tr><td>${esc(u.username)}</td><td class="muted">${esc(u.role)}</td>
        <td>${!u.setup ? "ready" : u.invite_expires > Date.now() / 1000 ? `<span class="gold">invited · ${until(u.invite_expires)} left</span>`
          : `<span class="loss">invite ran out · reset for a new password</span>`}</td>
        <td class="muted">${u.last_login ? ago(u.last_login) : "never"}</td>
        <td class="num">${u.role === "owner" ? "" : `<button type="button" class="mode" data-reset="${esc(u.username)}">reset</button> · <button type="button" class="mode" data-remove="${esc(u.username)}">remove</button>`}</td></tr>`).join("")}</tbody></table></div>`;
      list.querySelectorAll("[data-reset]").forEach((b) => b.addEventListener("click", async () => {
        if (!confirm(`Give ${b.dataset.reset} a new temporary password? Their authenticator entry stops working and they set up again.`)) return;
        const r = await adminPost("/admin/api/users/reset", { username: b.dataset.reset });
        const data = await r.json().catch(() => ({}));
        show(r.ok ? temp(data) : `<span class="loss">${esc(data.error || "That didn't work.")}</span>`);
        draw();
      }));
      list.querySelectorAll("[data-remove]").forEach((b) => b.addEventListener("click", async () => {
        if (!confirm(`Remove ${b.dataset.remove}? They're signed out everywhere.`)) return;
        const r = await adminPost("/admin/api/users/remove", { username: b.dataset.remove });
        const data = await r.json().catch(() => ({}));
        show(r.ok ? "" : `<span class="loss">${esc(data.error || "That didn't work.")}</span>`);
        draw();
      }));
    };
    // The temporary password, shown once, as a message ready to send privately (with a Copy button).
    const show = (html) => {
      shown.innerHTML = html;
      shown.hidden = !html;
      const copy = shown.querySelector("#copy-invite");
      if (copy) copy.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(document.getElementById("invite-text").textContent); copy.textContent = "Copied"; }
        catch (e) { copy.textContent = "Select the text and copy it"; }
      });
      if (html) shown.scrollIntoView({ block: "nearest" });
    };
    const temp = (data) => `Send this to <b>${esc(data.username)}</b> in a private message. It's shown only now; if it gets lost, reset them for a new one.
      <pre class="invite" id="invite-text">Admin sign-in for the Lovely clan site
Username: ${esc(data.username)}
Temporary password: ${esc(data.temporary_password)}
Sign in at https://${ADMIN_HOST}/#/admin within 24 hours; after that this password stops working. Leave the code box empty, then choose your own password and add an authenticator app.</pre>
      <button type="button" class="join" id="copy-invite">Copy</button>`;
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      formPost(form, "/admin/api/users/add", { username: form.username.value }, (data) => {
        show(temp(data));
        form.reset();
        form.querySelector("button[type=submit]").disabled = false;
        form.querySelector(".msg").textContent = "";
        draw();
      });
    });
    draw();
  });
  return `<h2>Users</h2>
    <p class="note">Everyone here sees the leaders' pages and the chat log. Adding someone makes a temporary password that works for 24 hours;
      they sign in with it, choose their own password and add an authenticator before they see anything. If it runs out, reset them for a new one.</p>
    <div id="users"><p class="empty">Loading…</p></div>
    <h3>Add a user</h3>
    <form id="adduser" class="signin" autocomplete="off">
      <label>Username (letters, digits, dots, dashes) <input name="username" required pattern="[a-z0-9][a-z0-9._-]{1,31}" maxlength="32" autocapitalize="none" spellcheck="false"></label>
      <button type="submit" class="join">Add</button>
      <p class="note msg" role="status"></p>
    </form>
    <p class="aside" id="temp" hidden></p>`;
}


// Signed out, a faint way in; signed in, everything is under the Admin tab.
function adminFooter() {
  if (ADMIN) return "";
  const here = location.hostname === ADMIN_HOST;
  return `<p class="admin"><a href="${here ? "" : `https://${ADMIN_HOST}/`}#/admin" rel="nofollow">admin</a></p>`;
}

const adminPost = (path, body) => fetch(path, {
  method: "POST", credentials: "same-origin", cache: "no-store",
  headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

function setupAdmin() {
  document.getElementById("page").addEventListener("click", async (e) => {  // the Admin tab's sign-out
    if (!e.target.closest("#signout")) return;
    try { await adminPost("/admin/api/logout", {}); } catch (err) { /* offline */ }
    location.href = "/";
  });
}

// The sign-in form: username, password and the 6-digit code from the authenticator app.
function adminPage() {
  if (location.hostname !== ADMIN_HOST) return `<p class="empty">Sign in on <a class="link" href="https://${ADMIN_HOST}/#/admin">${ADMIN_HOST}</a>.</p>`;
  if (ADMIN) { setTimeout(() => { location.hash = ADMIN.setup ? "#/admin/setup" : "#/admin"; }); return ""; }
  setTimeout(() => {
    const form = document.getElementById("signin");
    if (!form) return;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("signin-msg"), button = form.querySelector("button");
      button.disabled = true;
      msg.textContent = "Checking…";
      try {
        const r = await adminPost("/admin/api/login", {
          username: form.username.value, password: form.password.value, code: form.code.value,
        });
        if (r.ok) {
          location.hash = (await r.json().catch(() => ({}))).setup ? "#/admin/setup" : "#/admin";
          location.reload();
          return;
        }
        msg.textContent = (await r.json().catch(() => ({}))).error || "Couldn't sign in.";
      } catch (err) {
        msg.textContent = "Couldn't reach the server.";
      }
      form.code.value = "";
      button.disabled = false;
    });
  });
  return `<h2>Admin</h2>
    <form id="signin" class="signin" autocomplete="on">
      <label>Username <input name="username" autocomplete="username" required maxlength="64" autocapitalize="none" spellcheck="false"></label>
      <label>Password <input name="password" type="password" autocomplete="current-password" required maxlength="200"></label>
      <label>Code from your authenticator app <input name="code" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9 ]{6,7}" maxlength="7"></label>
      <p class="note">First time? Use the temporary password you were sent and leave the code empty.</p>
      <button type="submit" class="join">Sign in</button>
      <p class="note" id="signin-msg" role="status"></p>
    </form>`;
}

async function loadChat() {
  try {
    const r = await fetch("/admin/api/chat", { credentials: "same-origin", cache: "no-store" });
    CHAT = r.ok ? await r.json() : { rows: [], error: r.status === 401 ? "Your sign-in ran out. Sign in again from the admin link." : "Couldn't load the chat." };
    if (r.status === 401) ADMIN = null;
  } catch (e) {
    CHAT = { rows: [], error: "Couldn't load the chat." };
  }
  CHAT.at = Date.now();
  if (location.hash.startsWith("#/admin/chat")) reshow();
}

// changed: something was just saved, so an answer already on its way may be from before it.
async function loadLeader(changed = false) {
  if (loadLeader.busy) { loadLeader.again ||= changed; return; }
  const awaited = changed || !LEADER;  // the page says "Loading…", or shows what was just changed
  loadLeader.busy = true;
  try {
    const r = await fetch("/admin/api/leader", { credentials: "same-origin", cache: "no-store" });
    LEADER = r.ok ? await r.json() : { error: r.status === 401 ? "Your sign-in ran out. Sign in again from the admin link." : "Couldn't load the leaders' data." };
    if (r.status === 401) ADMIN = null;
  } catch (e) {
    LEADER = { error: "Couldn't load the leaders' data." };
  }
  LEADER.at = Date.now();
  loadLeader.busy = false;
  if (loadLeader.again) { loadLeader.again = false; return loadLeader(true); }
  // Only a page that shows this data is drawn again, and a refresh nobody asked for never takes away what
  // someone is doing there: the new data then shows the next time it's opened.
  if (loadLeader.shown && (awaited || !inUse())) reshow();
}

// Veterans are out of every filter but their own (bot/leaders.py keep()).
const HK_FILTERS = {
  all: ["Everyone, most in need of a look first", (r) => !r.veteran], quiet: ["Quiet for 7+ days", (r) => !r.veteran && r.quiet >= 7],
  out: ["War preference: out", (r) => !r.veteran && r.war === "out"], missed: ["Missed attacks lately", (r) => !r.veteran && r.missed > 0],
  strikes: ["Has strikes (30 days)", (r) => !r.veteran && r.strikes > 0], new: ["Joined in the last 14 days", (r) => !r.veteran && r.new],
  veterans: ["Veterans (not listed elsewhere)", (r) => !!r.veteran],
};
const LOG_KINDS = {
  "": ["Everything", () => true], members: ["Joins and leaves", (e) => ["join", "rejoin", "leave"].includes(e.kind)],
  roles: ["Promotions, demotions, veterans", (e) => ["promote", "demote", "veteran", "unveteran"].includes(e.kind)],
  upgrades: ["Upgrades, milestones, renames", (e) => ["th", "milestone", "rename"].includes(e.kind)],
  warned: ["Warnings", (e) => e.kind === "warned"],
};
// "Last played" in plain words. Without any sign of play since the bot started watching (or since they
// joined), the days are a floor: "N+ days ago".
const played = (r) => {
  const d = Math.round(r.quiet), days = (n, plus = "") => `${n}${plus} day${n === 1 ? "" : "s"} ago`;
  if (r.seen) return r.quiet < 1 ? "today" : days(d);
  return `<span title="No play seen since the bot started watching">${days(Math.max(1, d), "+")}</span>`;
};

// Leaders only (admin.py, never data.json): housekeeping, the full member log and strikes.
function leadersPage(sub) {
  if (!ADMIN) return `<p class="empty">Sign in (<a class="link" href="#/admin">admin</a>) to see this.</p>`;
  loadLeader.shown = true;
  if (stale(LEADER)) loadLeader();
  if (!LEADER) return `<p class="empty" role="status">Loading…</p>`;
  if (LEADER.error) return `<p class="empty">${esc(LEADER.error)}</p>`;
  return sub === "log" ? memberLogPage() : sub === "strikes" ? strikesPage() : sub === "veterans" ? veteransPage() : housekeepingPage();
}

// Veterans (veterans.py): who they are, and making or unmaking one. The Discord role, if one is set,
// follows within the hour (the site can't touch Discord).
async function veteranPost(path, body) {
  const r = await adminPost(path, body);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { alert(data.error || "That didn't work."); return false; }
  LEADER = null;
  loadLeader(true);
  return true;
}

function veteransPage() {
  const vets = LEADER.veterans || [], here = vets.filter((v) => v.in_clan);
  const taken = new Set(vets.map((v) => v.tag));
  const pick = [...MEMBERS.values()].filter((m) => !taken.has(m.tag)).sort((a, b) => a.name.localeCompare(b.name));
  setTimeout(() => {
    const form = document.getElementById("addvet");
    if (!form) return;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const tag = form.elements.tag.value, title = form.elements.title.value;
      if (!tag) return;
      form.querySelector("button[type=submit]").disabled = true;
      if (!(await veteranPost("/admin/api/veterans/add", { tag, title }))) form.querySelector("button[type=submit]").disabled = false;
    });
    // (On the table's box: the rows are drawn later, and again on every sort.)
    document.getElementById("vets").addEventListener("click", async (e) => {
      const b = e.target.closest("[data-unvet]");
      if (!b || !confirm(`Take ${b.dataset.name}'s veteran mark back?`)) return;
      await veteranPost("/admin/api/veterans/remove", { tag: b.dataset.unvet });
    });
  });
  let html = `<h2>Veterans <small>${num(here.length)} in the clan · admins only</small></h2>`;
  html += `<div id="vets">${vets.length ? table(vets, [
    { label: "Member", key: (v) => v.name.toLowerCase(), html: (v) => `${who(v.tag, v.name)}${v.in_clan ? "" : ` <span class="muted">(left)</span>`}` },
    { label: "Title", key: (v) => v.title, html: (v) => (v.title ? esc(v.title) : `<span class="muted">–</span>`) },
    { label: "Since", key: (v) => v.since, html: (v) => when(v.since, { month: "short", day: "numeric", year: "numeric" }) },
    { label: "By", key: (v) => v.by, html: (v) => `<span class="muted">${esc(v.by)}</span>` },
    { label: "", key: null, html: (v) => `<button type="button" class="mode" data-unvet="${esc(v.tag)}" data-name="${esc(v.name)}">remove</button>`, num: true },
  ], 2, 1) : `<p class="empty">No veterans yet.</p>`}</div>`;  // longest-standing first
  html += `<form id="addvet" class="controls"><select name="tag" aria-label="Member"><option value="">Make a veteran…</option>${pick.map((m) =>
    `<option value="${esc(m.tag)}">${esc(m.name)}</option>`).join("")}</select>
    <input name="title" type="text" maxlength="${LEADER.veteran_title_max || 40}" placeholder="Title (optional), e.g. Founding member">
    <button type="submit" class="mode">Add</button></form>
    <p class="note">A veteran gets the mark next to their name on the site and in the bot, and stays out of housekeeping's lists
    (there's a Veterans filter). Becoming one is posted as clan news. A veteran who leaves keeps the mark for if they come back;
    it's hidden meanwhile. In Discord: <b>/veteran</b>, and <b>/veteranrole</b> for a role.</p>`;
  return html;
}

function housekeepingPage() {
  const rows = LEADER.housekeeping, count = (f) => rows.filter(HK_FILTERS[f][1]).length;
  const since = LEADER.seeded ? when(LEADER.seeded, { month: "short", day: "numeric" }) : "the start";
  setTimeout(() => {
    const pick = document.getElementById("hkhow");
    if (!pick) return;
    pick.value = leaderView.how;
    pick.addEventListener("change", () => { leaderView.how = pick.value; document.getElementById("hk").innerHTML = hkTable(); });
  });
  return `<h2>Housekeeping <small>${num(rows.length)} members · admins only</small></h2>` + ledger([
    [num(count("quiet")), "quiet 7+ days", count("quiet") ? "loss" : ""],
    [num(count("out")), "war preference out"],
    [num(count("missed")), "missed attacks lately", count("missed") ? "loss" : ""],
    [num(count("strikes")), "with strikes (30 days)"],
    [num(count("new")), "joined in 14 days"],
    count("veterans") && [num(count("veterans")), "veterans not listed"],
  ]) + `<div class="controls"><select id="hkhow" aria-label="Show">${Object.entries(HK_FILTERS).map(([k, [v]]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select></div>
    <div id="hk">${hkTable()}</div>
    <p class="note">Last played is worked out from the API (donations, XP, war attacks, builder base), since the game has no "last online"; it's only kept for current members.
    Missed counts the clan's last 10 wars. Donated and war preference come from the daily profile check. Time in the clan counts from ${esc(since)} for anyone already here then.
    Give a warning with <b>/housekeeping</b> in Discord.</p>`;
}

function hkTable() {
  const rows = LEADER.housekeeping.filter(HK_FILTERS[leaderView.how][1]);
  if (!rows.length) return `<p class="empty">Nobody.</p>`;
  return table(rows, [
    { label: "Member", key: (r) => r.name.toLowerCase(), html: (r) => `${th(r.th, "small")} ${who(r.tag, r.name)} <span class="role ${esc(r.role)}">${ROLES[r.role] || ""}</span>${vetMark(r)}` },
    { label: "Last played", key: (r) => -r.quiet, html: (r) => `<span class="${r.quiet >= 7 ? "loss" : r.seen ? "" : "muted"}">${played(r)}</span>` },
    { label: "War", key: (r) => (r.war === "out" ? 0 : 1), html: (r) => (r.war === "out" ? `<span class="loss">out</span>` : r.war ? "in" : `<span class="muted">–</span>`) },
    { label: "Missed", key: (r) => r.missed, html: (r) => (r.wars ? `<span class="${r.missed ? "loss" : "muted"}">${r.missed}/${r.wars}</span>` : `<span class="muted">–</span>`), num: true },
    { label: "Strikes", key: (r) => r.strikes, html: (r) => (r.strikes ? `<b class="loss">${r.strikes}</b>` : `<span class="muted">0</span>`), num: true },
    { label: "Donated 30d", key: (r) => r.donated ?? -1, html: (r) => (r.donated == null ? `<span class="muted">–</span>` : num(r.donated)), num: true },
    { label: "In clan", key: (r) => r.days_in, html: (r) => (r.new ? `<span class="gold">new</span>` : `${Math.round(r.days_in)}d`), num: true },
  ], null);  // already in "needs a look" order
}

function memberLogPage() {
  setTimeout(() => {
    const kind = document.getElementById("logkind"), find = document.getElementById("logfind");
    if (!kind) return;
    kind.value = leaderView.kind;
    find.value = leaderView.find;
    const redraw = () => { leaderView.kind = kind.value; leaderView.find = find.value; document.getElementById("log").innerHTML = logList(); };
    kind.addEventListener("change", redraw);
    find.addEventListener("input", redraw);
  });
  return `<h2>Member log <small>everything, with who did it</small></h2>
    <div class="controls"><select id="logkind" aria-label="Kind">${Object.entries(LOG_KINDS).map(([k, [v]]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select>
      <input id="logfind" type="search" placeholder="Find a member" aria-label="Find a member" autocomplete="off"></div>
    <div id="log">${logList()}</div>
    <p class="note">From the member list the bot reads every 5 minutes. Who accepted, kicked or promoted someone comes from the clan chat, a few hours later.</p>`;
}

function logList() {
  const needle = leaderView.find.trim().toLowerCase();
  return newsList(LEADER.log.filter((e) => LOG_KINDS[leaderView.kind][1](e) && (!needle || `${e.name} ${e.old || ""}`.toLowerCase().includes(needle))), true);
}

function strikeTable(rows) {
  return table(rows, [
    { label: "#", key: (s) => s.id, html: (s) => `<span class="muted">${s.id}</span>` },
    { label: "Date", key: (s) => s.ts, html: (s) => `<span class="muted">${when(s.ts)}</span>` },
    { label: "Member", key: (s) => (s.name || "").toLowerCase(), html: (s) => who(s.tag, s.name || s.tag) },
    { label: "Reason", key: null, html: (s) => esc(s.reason), wrap: true },
    { label: "By", key: (s) => s.by, html: (s) => `<span class="muted">${s.by === "bot" ? "the bot" : esc(s.by)}</span>` },
  ], 1);
}

function strikesPage() {
  const recent = LEADER.strikes.filter((s) => s.ts > Date.now() / 1000 - LEADER.strike_window_days * 86400);
  if (!LEADER.strikes.length) return `<h2>Strikes</h2><p class="empty">No strikes yet.</p>`;
  return `<h2>Strikes</h2>` + ledger([
    [num(recent.length), `strikes in ${LEADER.strike_window_days} days`, recent.length ? "loss" : ""],
    [num(new Set(recent.map((s) => s.tag)).size), "members with one"],
    [num(LEADER.strikes.length), "all time"],
  ]) + strikeTable(LEADER.strikes) + `<p class="note">Missed attacks become strikes when a war ends. Give or take back strikes with <b>/strikes</b> in Discord.</p>`;
}

// A member's leaders-only notes, at the top of their page.
function leaderBox(tag) {
  loadLeader.shown = true;
  if (stale(LEADER)) loadLeader();
  if (!LEADER) return `<p class="note" role="status">Loading the leaders' notes…</p>`;
  if (LEADER.error) return `<p class="note">${esc(LEADER.error)}</p>`;
  const r = LEADER.housekeeping.find((x) => x.tag === tag);
  // The log here is what the public page doesn't show: leaves, demotions, warnings, and who did it.
  const strikes = LEADER.strikes.filter((s) => s.tag === tag);
  const log = LEADER.log.filter((e) => e.tag === tag && (e.by || !["join", "rejoin", "promote", "th", "rename", "milestone"].includes(e.kind)));
  let html = `<section class="leaders-only"><h3>Leaders only</h3>`;
  if (r) {
    html += ledger([
      [played(r), "last played", r.quiet >= 7 ? "loss" : ""],
      [r.war ? (r.war === "out" ? "Out" : "In") : "–", "war preference", r.war === "out" ? "loss" : ""],
      [r.wars ? `${r.missed}/${r.wars}` : "–", "missed, last 10 wars", r.missed ? "loss" : ""],
      [num(r.strikes), "strikes, 30 days", r.strikes ? "loss" : ""],
      [r.donated == null ? "–" : num(r.donated), "donated, 30 days"],
    ]);
  }
  if (strikes.length) html += `<h3>Strikes</h3>` + strikeTable(strikes);
  if (log.length) html += `<h3>Member log</h3>` + newsList(log, true);
  // Veteran: one click to make or unmake (a title is asked for when making).
  const v = (LEADER.veterans || []).find((x) => x.tag === tag);
  setTimeout(() => {
    const b = document.getElementById("vetbtn");
    if (!b) return;
    b.addEventListener("click", async () => {
      if (v) {
        if (confirm(`Take ${b.dataset.name}'s veteran mark back?`)) await veteranPost("/admin/api/veterans/remove", { tag });
      } else {
        const title = prompt("A title to show with the mark (optional), e.g. Founding member", "");
        if (title !== null) await veteranPost("/admin/api/veterans/add", { tag, title });
      }
    });
  });
  // CWL eligibility: the leaders can make the call either way, with a reason; or go back to the numbers.
  const o = (LEADER.cwl_overrides || []).find((x) => x.tag === tag);
  setTimeout(() => {
    document.querySelectorAll("[data-cwl]").forEach((b) => b.addEventListener("click", async () => {
      if (b.dataset.cwl === "clear") {
        if (confirm("Go back to the worked-out CWL status?")) await veteranPost("/admin/api/cwl/clear", { tag });
        return;
      }
      const reason = prompt(`Why? (optional, up to ${LEADER.cwl_reason_max || 120} characters; only leaders see it)`, "");
      if (reason !== null) await veteranPost("/admin/api/cwl/override", { tag, status: b.dataset.cwl, reason });
    }));
  });
  html += `<p class="note">${o ? `CWL: a leaders' call, <b>${o.status === "eligible" ? "eligible" : "not eligible"}</b>, by ${esc(o.by)} on ${esc(when(o.ts))}${o.reason ? `: “${esc(o.reason)}”` : ""}. `
    : "CWL: worked out from TH18+ hits. "}${o?.status !== "eligible" ? `<button type="button" class="mode" data-cwl="eligible">Make eligible</button> ` : ""}${
    o?.status !== "not_eligible" ? `<button type="button" class="mode" data-cwl="not_eligible">Make not eligible</button> ` : ""}${
    o ? `<button type="button" class="mode" data-cwl="clear">Back to the numbers</button>` : ""}<br><span class="muted">The public page shows a change at the next site update.</span></p>`;
  const m = MEMBERS.get(tag);
  html += `<p class="note">${v ? `Clan veteran since ${esc(when(v.since, { month: "short", day: "numeric", year: "numeric" }))} (by ${esc(v.by)}). ` : ""}<button type="button" class="mode" id="vetbtn" data-name="${esc(m ? m.name : "")}">${v ? "Remove veteran" : "Make a veteran"}</button></p>`;
  return html + `</section>`;
}

// The game reader on the PC (admin.py /admin/api/reader): is it on, what's it doing, and a button to
// run it now. While a run is asked for or going, it checks every few seconds; when a new run finishes,
// the chat reloads.
let READER = null;
const readerWatch = { timer: null, after: null, idle: 0 };
const IDLE_CHECKS = 6;  // checks in a row with nothing asked for or going before we stop waiting for a run
// (While the PC is on: one that went off mid-run leaves its last word, "reading", behind.)
const readerDoing = (what) => !!READER?.online && (READER.state || "").startsWith(what);

async function loadReader() {
  try {
    const r = await fetch("/admin/api/reader", { credentials: "same-origin", cache: "no-store" });
    READER = r.ok ? await r.json() : { error: r.status === 401 ? "Your sign-in ran out." : "Couldn't reach the reader's status." };
  } catch (e) {
    READER = { error: "Couldn't reach the reader's status." };
  }
  if (readerWatch.after !== null && READER.last && READER.last.id > readerWatch.after && READER.last.status !== "running") {
    readerWatch.after = null;  // the run we asked for has finished: show the new chat
    CHAT = null;
  }
  // The run we asked for may never come: the PC went off before taking it, or the reader turned it down.
  // (Waiting for a full-screen game to close is still on its way.)
  readerWatch.idle = READER.pending || readerDoing("reading") || readerDoing("waiting") ? 0 : readerWatch.idle + 1;
  // (When it turns one down it says so for a minute, in its state, which the panel shows: reader/agent.py.)
  const refused = !READER.pending && readerDoing("skipped the requested run");
  if (refused || readerWatch.idle >= IDLE_CHECKS) readerWatch.after = null;
  const box = document.getElementById("reader");
  if (box) box.innerHTML = readerPanel();
  else if (!location.hash.startsWith("#/admin/chat")) { clearInterval(readerWatch.timer); readerWatch.timer = null; return; }
  if (CHAT === null && location.hash.startsWith("#/admin/chat")) loadChat();
  const busy = READER.pending || readerDoing("reading") || readerWatch.after !== null;
  if (busy && !readerWatch.timer) readerWatch.timer = setInterval(loadReader, 5000);
  if (!busy && readerWatch.timer) { clearInterval(readerWatch.timer); readerWatch.timer = null; }
}

function readerPanel() {
  if (!READER) return `<p class="note">Checking the reader…</p>`;
  if (READER.error) return `<p class="note">${esc(READER.error)}</p>`;
  const r = READER, reading = readerDoing("reading");
  const now = r.pending ? "asked for a run; the PC picks it up within a minute"
    : !r.online ? `the PC is off${r.seen ? ` (last seen ${ago(r.seen)})` : ""}` : esc(r.state);
  const last = r.last ? `Last run ${ago(r.last.finished || r.last.started)}: ${esc(r.last.summary)}.` : "No runs yet.";
  const can = r.online && !r.pending && !reading;
  return `<div class="reader-line"><span class="dot ${r.online ? "on" : ""}"></span>
      <span><b>Game reader</b> · ${now}<br><span class="muted">${last}</span></span>
      <button type="button" class="join" id="run-reader" ${can ? "" : "disabled"}>${reading || r.pending ? "Running…" : "Run the reader now"}</button></div>
    <p class="note" id="reader-msg" role="status"></p>`;
}

async function runReader() {
  const button = document.getElementById("run-reader"), msg = document.getElementById("reader-msg");
  if (button) button.disabled = true;
  try {
    const before = READER?.last?.id ?? 0;
    const r = await adminPost("/admin/api/reader/run", {});
    const data = await r.json().catch(() => ({}));
    if (r.ok) { READER = data; readerWatch.after = before; readerWatch.idle = 0; }
    if (msg) msg.textContent = data.message || data.error || "That didn't work.";
  } catch (e) {
    if (msg) msg.textContent = "Couldn't reach the server.";
  }
  const keep = document.getElementById("reader-msg")?.textContent;
  await loadReader();
  const m = document.getElementById("reader-msg");
  if (m && keep) m.textContent = keep;
}

// Building levels (admin.py /admin/api/levels), a beta: on each base visit the reader taps the buildings
// that changed and reads the name and level the game shows (reader/bases.py). A level above the one read
// for that building on an earlier visit is an upgrade for certain.
let LEVELS = null;

async function loadLevels() {
  try {
    const r = await fetch("/admin/api/levels", { credentials: "same-origin", cache: "no-store" });
    LEVELS = r.ok ? { ...(await r.json()), at: Date.now() } : { error: r.status === 401 ? "Your sign-in ran out." : "Couldn't load the levels.", at: Date.now() };
  } catch (e) {
    LEVELS = { error: "Couldn't load the levels.", at: Date.now() };
  }
  if (location.hash.startsWith("#/admin/levels")) reshow();
}

function levelsPage() {
  if (stale(LEVELS)) loadLevels();
  if (!LEVELS) return `<p class="empty" role="status">Loading…</p>`;
  if (LEVELS.error) return `<p class="empty">${esc(LEVELS.error)}</p>`;
  const rows = LEVELS.rows || [], day = { month: "short", day: "numeric" };
  // `rows` is only the newest readings; the totals and the upgrades count every one (older servers: just the rows).
  const ups = LEVELS.upgrades || rows.filter((r) => r.before != null && r.level > r.before);
  const all = LEVELS.totals || { upgrades: ups.length, readings: rows.length, first_looks: rows.filter((r) => r.before == null).length,
    members: new Set(rows.map((r) => r.tag)).size };
  const who = (r) => `<a class="link" href="#/player/${encodeURIComponent(r.tag)}">${esc(r.name)}</a>`;
  let html = `<h2>Building levels <small>beta · admins only</small></h2>` + ledger([
    [num(all.upgrades), "upgrades confirmed", "gold"],
    [num(all.readings), "buildings read"],
    [num(all.first_looks), "nothing to compare with"],
    [num(all.members), "members"],
  ]);
  html += `<h3>Upgrades confirmed</h3>` + (ups.length ? `<ol class="news upgrades">${ups.map((r) => `<li><span class="d">${esc(when(r.seen, day))}</span>
    <span>${who(r)}: ${esc(r.building)} <b>${r.before} → ${r.level}</b></span></li>`).join("")}</ol>`
    : `<p class="empty">None yet. A building needs two readings: usually one when its upgrade starts and one after it finishes.</p>`);
  const visits = new Map();
  for (const r of rows) {
    const key = `${r.tag}/${r.seen}`;
    if (!visits.has(key)) visits.set(key, { ...r, items: [] });
    visits.get(key).items.push(r.before == null ? `${esc(r.building)} ${r.level} <span class="muted">nothing to compare with</span>`
      : r.level > r.before ? `${esc(r.building)} <b>${r.before} → ${r.level}</b>` : `${esc(r.building)} ${r.level} <span class="muted">same</span>`);
  }
  html += (all.readings > rows.length ? `<h3>Latest visits <small>the newest ${num(rows.length)} of ${num(all.readings)} readings</small></h3>` : `<h3>Every visit</h3>`) + (visits.size ? `<ol class="news upgrades">${[...visits.values()].map((v) => `<li><span class="d">${esc(when(v.seen, day))}</span>
    <span>${who(v)}: ${v.items.join(" · ")}</span></li>`).join("")}</ol>` : `<p class="empty">Nothing read yet.</p>`);
  return html + `<p class="note">On each base visit the reader taps up to five buildings that look different from the last visit (eight taps at most) and
    reads the name and level the game shows. Army camps and walls are left out. A level is compared with the one read for the same
    building (same name, same spot) on an earlier visit, so it can only confirm an upgrade once that building has been read twice.
    A beta: shown here only, not on the public site.</p>`;
}

// Visitors (admin.py /admin/api/visits): the last 30 days of anonymous visit counts.
let VISITS = null;
const PAGE_NAMES = { overview: "Overview", news: "Clan news", members: "Members", player: "Player pages", war: "War",
  cwl: "CWL", streaks: "Streaks", leaderboards: "Leaderboards" };

async function loadVisits() {
  try {
    const r = await fetch("/admin/api/visits", { credentials: "same-origin", cache: "no-store" });
    VISITS = r.ok ? { ...(await r.json()), at: Date.now() } : { error: r.status === 401 ? "Your sign-in ran out." : "Couldn't load the visits.", at: Date.now() };
  } catch (e) {
    VISITS = { error: "Couldn't load the visits.", at: Date.now() };
  }
  if (location.hash.startsWith("#/admin/visits")) reshow();
}

function visitsPage() {
  if (stale(VISITS)) loadVisits();
  if (!VISITS) return `<p class="empty" role="status">Loading…</p>`;
  if (VISITS.error) return `<p class="empty">${esc(VISITS.error)}</p>`;
  const v = VISITS, n = v.daily.length;
  // The y axis runs to a round number (steps of 1, 2 or 5 times a power of ten, four steps at most).
  const most = Math.max(1, ...v.daily.map((d) => d.visitors));
  const mag = 10 ** Math.floor(Math.log10(most / 4 || 1));
  const step = [1, 2, 5, 10].map((s) => s * mag).find((s) => s * 4 >= most) || mag * 10;
  const top = Math.max(step, Math.ceil(most / step) * step);
  const yTicks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const day = (iso, opts = { month: "short", day: "numeric" }) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, opts);
  // Dates under every 7th bar, counting back from today's.
  const xTicks = v.daily.map((d, i) => [d, i]).filter(([, i]) => (n - 1 - i) % 7 === 0);
  const bars = v.daily.map((d, i) => `<span class="${i === v.daily.length - 1 ? "today" : ""}" style="height:${Math.round((d.visitors / top) * 100)}%"
    title="${day(d.day, { weekday: "short", month: "short", day: "numeric" })}: ${d.visitors} visitor${d.visitors === 1 ? "" : "s"}, ${d.visits} visits, ${d.views} tab views"></span>`).join("");
  const list = (rows, label, value) => (rows.length ? `<ol class="ranks">${rows.map((r, i) => `<li><span class="rank ${i ? "" : "r1"}">${i + 1}</span>
      <span class="who">${label(r)}</span><b class="value ${i ? "" : "gold"}">${num(value(r))}</b></li>`).join("")}</ol>` : `<p class="empty">Nothing yet.</p>`);
  return `<h2>Visitors <small>${v.since ? `counting since ${day(v.since)}` : "nothing counted yet"} · admins only</small></h2>` + ledger([
    [num(v.today.visitors), "visitors today", "gold"],
    [num(v.today.visits), "visits today"],
    [num(v.week.visitors), "visitors, 7 days"],
    [num(v.month.visitors), "visitors, 30 days"],
    [num(v.month.views), "tab views, 30 days"],
  ]) + `<h3>Visitors a day, last 30 days</h3>
    <div class="vchart">
      <div class="vchart-y" aria-hidden="true"><b>visitors</b>${yTicks.map((t) => `<span style="bottom:${(t / top) * 100}%">${num(t)}</span>`).join("")}</div>
      <div class="vchart-plot">${yTicks.slice(1).map((t) => `<i style="bottom:${(t / top) * 100}%"></i>`).join("")}
        <div class="bars" role="img" aria-label="Visitors a day, last 30 days">${bars}</div></div>
      <span></span>
      <div class="vchart-x" aria-hidden="true">${xTicks.map(([d, i]) => (i === n - 1 ? `<span class="end">today</span>`
        : `<span style="left:${((i + 0.5) / n) * 100}%">${day(d.day)}</span>`)).join("")}</div>
    </div>
    <div class="cols">
      <section><h2>Most viewed</h2>${list(v.pages, (r) => esc(PAGE_NAMES[r.page] || r.page), (r) => r.views)}</section>
      <section><h2>Where visits came from</h2>${list(v.referrers, (r) => esc(r.host), (r) => r.visits)}
        <p class="note">Visits typed in or opened from an app often don't say where they came from, so they aren't listed.</p></section>
    </div>
    <p class="note">Counted on lovelycoc.com and turtscocclan.com, without keeping anyone's IP address: a visitor is a scrambled code
    that changes every day, so someone who visits on three days counts as three, and nobody can be traced back. Signed-in admins aren't counted.
    Visits straight to turtdle.github.io aren't counted.</p>`;
}

// The recorded clan chat in order, like the game (newest at the bottom, where it opens); runs of messages under their speaker.
function chatPage() {
  if (!ADMIN) return `<p class="empty">Sign in (<a class="link" href="#/admin">admin</a>) to see the clan chat.</p>`;
  if (stale(CHAT)) loadChat();
  if (!CHAT) return `<p class="empty" role="status">Loading the clan chat…</p>`;
  if (CHAT.error) return `<p class="empty">${esc(CHAT.error)}</p>`;
  setTimeout(() => {
    loadReader();
    const reader = document.getElementById("reader");
    if (reader) reader.addEventListener("click", (e) => { if (e.target.closest("#run-reader")) runReader(); });
    const find = document.getElementById("chatfind"), who = document.getElementById("chatwho");
    if (!find) return;
    find.value = chatView.find;
    who.value = chatView.who;
    // Like the game: oldest at the top, newest at the bottom, opened at the newest.
    const log = document.getElementById("chatlog"), toNewest = () => { log.scrollTop = log.scrollHeight; };
    toNewest();
    const redraw = () => { chatView.find = find.value; chatView.who = who.value; log.innerHTML = chatLog(); toNewest(); };
    find.addEventListener("input", redraw);
    who.addEventListener("change", redraw);
  });
  const counts = {};
  CHAT.rows.forEach((r) => { if (r.author && r.kind !== "system") counts[r.author] = (counts[r.author] || 0) + 1; });
  const people = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  return `<h2>Clan chat <small>${num(CHAT.rows.length)} messages${CHAT.checked ? ` · checked ${ago(CHAT.checked)}` : ""} · admins only</small></h2>
    <div id="reader" class="reader">${readerPanel()}</div>
    <div class="controls"><input id="chatfind" type="search" placeholder="Find in the chat" aria-label="Find in the chat" autocomplete="off">
      <select id="chatwho" aria-label="Member"><option value="">Everyone</option>${people.map((p) => `<option value="${esc(p)}">${esc(p)} (${counts[p]})</option>`).join("")}</select></div>
    <div id="chatlog" class="chat">${chatLog()}</div>
    <p class="note">Newest at the bottom, like in the game. Times are approximate (the game only says "3h ago"). Read from the game by the clan bot's reader.</p>`;
}

function chatLog() {
  const needle = chatView.find.trim().toLowerCase();
  const thByName = new Map(DATA.members.map((m) => [m.name, m.th]));
  const rows = CHAT.rows.filter((r) => (!chatView.who || r.author === chatView.who) && (!needle || r.text.toLowerCase().includes(needle)));
  if (!rows.length) return `<p class="empty">Nothing${needle ? ` with “${esc(chatView.find.trim())}”` : ""}.</p>`;
  const days = [];
  for (const r of rows) {
    const day = new Date(r.ts * 1000).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    if (!days.length || days[days.length - 1].day !== day) days.push({ day, rows: [] });
    days[days.length - 1].rows.push(r);
  }
  const time = (ts) => new Date(ts * 1000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const mark = (text) => {  // highlight what was searched for, escaping each piece separately
    if (!needle) return esc(text);
    const lower = text.toLowerCase();
    let out = "", i = 0, j;
    while ((j = lower.indexOf(needle, i)) !== -1) {
      out += esc(text.slice(i, j)) + `<mark>${esc(text.slice(j, j + needle.length))}</mark>`;
      i = j + needle.length;
    }
    return out + esc(text.slice(i));
  };
  return days.map(({ day, rows: list }) => {
    let html = `<h3>${esc(day)}</h3>`, speaker = null;
    for (const r of list) {
      if (r.kind === "system" || r.kind === "donation_request") {
        speaker = null;
        const text = r.kind === "system" ? r.text : `${r.author || "?"} asked for ${r.text}`;
        html += `<p class="sys">${mark(text)} <span class="t">${time(r.ts)}</span></p>`;
        continue;
      }
      if (r.author !== speaker) {
        speaker = r.author;
        html += `<p class="who">${th(thByName.get(r.author), "small")} <b>${esc(r.author || "?")}</b>${r.role ? ` <span class="muted">${esc(r.role)}</span>` : ""} <span class="t">${time(r.ts)}</span></p>`;
      }
      html += r.kind === "replay"
        ? `<p class="msg replay">🎬 <i>Shared a replay: ${mark(r.text)}</i></p>`
        : `<p class="msg">${mark(r.text)}</p>`;
    }
    return html;
  }).join("");
}

// ---------------------------------------------------------------- shell
// Light by default; the header switch picks night blossom, remembered in this browser only.
function setTheme(dark, save = false) {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#1b1418" : "#fbf4ef";
  document.getElementById("mode").textContent = dark ? "Light mode" : "Dark mode";
  if (save) try { localStorage.setItem("theme", dark ? "dark" : "light"); } catch (e) { /* storage blocked */ }
}
let savedTheme = null;
try { savedTheme = localStorage.getItem("theme"); } catch (e) { /* storage blocked */ }
setTheme(savedTheme === "dark");
document.getElementById("mode").addEventListener("click", () => setTheme(document.documentElement.dataset.theme !== "dark", true));

const TABS = [["overview", "Overview"], ["members", "Members"], ["war", "War"], ["cwl", "CWL"], ["streaks", "Streaks"], ["leaderboards", "Leaderboards"], ["news", "News"]];

const moved = (to) => { setTimeout(() => location.replace(to)); return ""; };

// Anonymous visit counts (admin.py /visit; no IPs are kept): which tab was shown and, for the first one
// of a visit, which site the visitor came from. Only on the clan's own domains, where the server sits
// in front of the site.
const COUNT_HOSTS = new Set(["lovelycoc.com", "turtscocclan.com"]);
const COUNT_PAGES = new Set(["overview", "news", "members", "player", "war", "cwl", "streaks", "leaderboards"]);
let firstView = true;
function countView(page) {
  if (!COUNT_HOSTS.has(location.hostname) || !COUNT_PAGES.has(page) || ADMIN) return;
  let ref = "";
  try { if (firstView && document.referrer) ref = new URL(document.referrer).hostname; } catch (e) { /* not a URL */ }
  const body = JSON.stringify({ page, load: firstView, ref: COUNT_HOSTS.has(ref) ? "" : ref });
  firstView = false;
  try { navigator.sendBeacon("/visit", new Blob([body], { type: "text/plain" })); } catch (e) { /* not counted */ }
}

// Draws the page the address asks for, and gives its name (nothing when it sent the visitor elsewhere).
function show() {
  const [, page = "overview", a, b] = location.hash.split("/");
  if (ADMIN?.setup && page !== "admin") { location.hash = "#/admin/setup"; return null; }
  const current = { player: "members" }[page] || page;
  document.querySelectorAll("#tabs a").forEach((t) => t.classList.toggle("on", t.dataset.tab === current));
  const render = {
    overview, news: newsPage, members: membersPage, war: () => warPage(a), cwl: () => cwlPage(a, b), leaderboards: () => leaderboardsPage(a, b),
    streaks: () => streaksPage(a), player: () => playerPage(decodeURIComponent(a || ""), b), admin: () => adminSub(a),
    // Old addresses of the admin pages, from before the Admin tab.
    leaders: () => moved(`#/admin${a ? `/${a}` : ""}`), chat: () => moved("#/admin/chat"),
  }[page] || overview;
  loadLeader.shown = false;  // (the pages that show the leaders' data say so)
  document.getElementById("page").innerHTML = render();
  // Says which link is the open page, for screen readers (the eye has the underline).
  document.querySelectorAll("#tabs a, #page .subnav a").forEach((t) => (t.classList.contains("on") ? t.setAttribute("aria-current", "page") : t.removeAttribute("aria-current")));
  return page || "overview";
}

// Opening a page. Redrawing it takes the focus along with what had it, so that goes to the page's heading
// (a screen reader reads it out, and Tab carries on from there), or stays on the same control if it has one
// (the leaderboards' menus).
function route(focus = true) {
  const at = document.activeElement?.id;
  const page = show();
  if (page === null) return;
  window.scrollTo(0, 0);
  if (focus) focusPage(at);
  countView(page);
}

function focusPage(id) {
  const page = document.getElementById("page");
  let el = id && page.querySelector(`[id="${id}"]`);
  if (!el) {
    el = page.querySelector("h2") || page;
    el.setAttribute("tabindex", "-1");
  }
  el.focus({ preventScroll: true });
}

// Is the visitor in the middle of something on this page: the focus is on one of its controls (not just the
// heading, where focusPage puts it), or a form has something filled in?
function inUse() {
  const page = document.getElementById("page"), at = document.activeElement;
  return (at && at !== page && page.contains(at) && !at.matches("h2"))
    || [...page.querySelectorAll("form input, form select, form textarea")].some((el) => el.value);
}

// The same page again with newer data: the scroll stays, and the focus if it was in the page.
function reshow() {
  const page = document.getElementById("page"), at = document.activeElement;
  const inside = at && page.contains(at), id = at?.id;
  if (show() !== null && inside) focusPage(id === "page" ? "" : id);
}

async function main() {
  try {
    DATA = await (await fetch(`data.json?v=${Math.floor(Date.now() / 120000)}`)).json();
  } catch (e) {
    document.getElementById("page").innerHTML = `<p class="empty" role="alert">Couldn't load the clan data.</p>`;
    return;
  }
  MEMBERS = new Map(DATA.members.map((m) => [m.tag, m]));
  const c = DATA.clan;
  const badge = document.getElementById("badge");
  if (c.badge) { badge.src = c.badge; badge.hidden = false; }
  document.title = `${c.name} · Clash of Clans`;
  document.getElementById("clan-name").textContent = c.name;
  document.getElementById("kicker").textContent = `Clash of Clans · ${c.tag}`;
  document.getElementById("clan-sub").innerHTML = [`Level ${num(c.level)} clan`, esc(c.war_league), c.win_streak > 1 && `${num(c.win_streak)}-war win streak`]
    .filter(Boolean).map((x) => `<span>${x}</span>`).join(" · ");
  await checkAdmin();
  const tabs = ADMIN && !ADMIN.setup ? [...TABS, ["admin", "Admin"]] : TABS;
  document.getElementById("tabs").innerHTML = `<div class="in">${tabs.map(([k, v]) => `<a href="#/${k}" data-tab="${k}">${v}</a>`).join("")}</div>`;
  document.getElementById("foot").innerHTML = `<p>Updated ${ago(DATA.generated_at)}.</p>
    <p>This content is not affiliated with, endorsed, sponsored, or specifically approved by Supercell and Supercell is not responsible for it.</p>
    ${adminFooter()}`;
  setupAdmin();
  setupViewer();
  // Table rows that open a page (CWL rounds): a click anywhere on the row, not just its link.
  document.getElementById("page").addEventListener("click", (e) => {
    const row = e.target.closest("tr[data-href]");
    if (row && !e.target.closest("a") && !String(getSelection())) location.hash = row.dataset.href;
  });
  window.addEventListener("hashchange", () => { document.getElementById("viewer").close(); route(); });
  route(false);  // (just arrived: the focus is at the top of the page already)
}

main();
