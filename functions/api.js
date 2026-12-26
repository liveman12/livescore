// functions/api.js - Daniel Livescore proxy - v6 FIXED
const UPSTREAM = "https://live-football-api.com/api/v1";
const inflight = new Map();

function json(data, status = 200, cacheSeconds = 0) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": cacheSeconds > 0 ? "public, max-age=" + cacheSeconds + ", s-maxage=" + cacheSeconds : "no-store",
      "x-cached-at": String(Date.now())
    }
  });
}
async function callAPI(path, env, ms = 3500) {
  const key = env.LIVE_FOOTBALL_API_KEY || env.API_KEY || "";
  if (!key) return { success: false, message: "Missing API key" };
  const sep = path.includes("?") ? "&" : "?";
  const c = new AbortController();
  const to = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(UPSTREAM + path + sep + "api_key=" + encodeURIComponent(key), {
      headers: { "Accept": "application/json" },
      cf: { cacheTtl: 0, cacheEverything: false },
      signal: c.signal
    });
    const t = await r.text();
    try { return JSON.parse(t); } catch { return { success: false, message: "Bad JSON from upstream" }; }
  } catch (e) { return { success: false, message: "Upstream timeout: " + e.message }; }
  finally { clearTimeout(to); }
}
function hasKickoffPassed(m) {
  try {
    let kick = m.kickoff || m.time || m.start_time || "";
    let dateStr = m.date || m.match_date || "";
    let full = String(kick);
    if (dateStr && /^\d{1,2}:\d{2}/.test(full)) full = dateStr + " " + full;
    if (!full) return true;
    let d = new Date(full.replace(" ", "T") + (full.includes("Z") ? "" : "Z"));
    if (isNaN(d.getTime())) return true;
    return Date.now() >= d.getTime() - 5 * 60000;
  } catch { return true; }
}
function isFinished(st) {
  if (!st) return false;
  let s = String(typeof st === "string" ? st : (st.status || st.state || st.display || "")).toLowerCase();
  return s === "finished" || s === "ft" || s === "postgame" || s.includes("finish") || s.includes("full");
}
function normalizeMatch(m) {
  if (!m) return m;
  if (typeof m.status === "string") {
    let low = m.status.toLowerCase();
    m.status = { status: m.status, display: m.status, minute: null, is_live: ["live","inplay","in play","1h","2h","ht"].includes(low) };
  }
  let st = m.status;
  if (st && typeof st === "object") {
    if (isFinished(st)) { st.is_live = false; st.minute = null; }
    else if (st.is_live === true && !hasKickoffPassed(m)) { st.is_live = false; st.minute = null; st.status = "notstarted"; st.display = m.kickoff || st.display; }
    let s = String(st.status || st.state || st.display || "").toLowerCase();
    if (s.includes("notstart") || s.includes("sched") || s.includes("upcoming") || s === "ns") { st.is_live = false; st.minute = null; }
  }
  let live = st && st.is_live === true, fin = isFinished(st);
  for (let side of ["home", "away"]) {
    if (m[side] && typeof m[side] === "object") {
      if (m[side].score == null || m[side].score === "" || m[side].score === "null") { if (live || fin) m[side].score = 0; }
      else m[side].score = Number(m[side].score);
      if (m[side].score == null && m.score && m.score[side] != null) m[side].score = m.score[side];
    }
  }
  return m;
}
function normalizeList(j) {
  if (j?.success && j.data) {
    if (Array.isArray(j.data.matches)) j.data.matches = j.data.matches.map(normalizeMatch);
    if (Array.isArray(j.data)) j.data = j.data.map(normalizeMatch);
  }
  return j;
}
function mergeLive(fixtureJson, liveJson) {
  if (!fixtureJson?.data?.matches || !liveJson?.data) return fixtureJson;
  let liveArr = liveJson.data.matches || liveJson.data.live || (Array.isArray(liveJson.data) ? liveJson.data : []);
  if (!liveArr.length) return fixtureJson;
  let map = new Map(liveArr.filter(m => m?.id != null).map(m => [String(m.id), m]));
  fixtureJson.data.matches = fixtureJson.data.matches.map(m => {
    let live = map.get(String(m.id));
    if (!live) return m;
    if ((live.kickoff || live.date) && !hasKickoffPassed({ ...m, kickoff: live.kickoff || m.kickoff, date: live.date || m.date })) return m;
    if (live.home) m.home = { ...m.home, ...live.home };
    if (live.away) m.away = { ...m.away, ...live.away };
    if (live.status) m.status = { ...(typeof m.status === "object" ? m.status : {}), ...live.status };
    if (live.score) m.score = live.score;
    if (live.minute != null) { m.status = m.status || {}; m.status.minute = live.minute; m.status.is_live = true; }
    if (live.halftime) m.halftime = live.halftime;
    if (live.events) m.events = live.events;
    return m;
  });
  return fixtureJson;
}
function groupsFromApi(j) {
  let d = j?.data || {}, g = d.standings || [];
  if (!g.length && Array.isArray(d.table)) g = [{ title: "Standings", table: d.table }];
  return g.filter(x => x?.table?.length);
}
function buildTable(f) {
  try {
    let arr = f?.data?.fixtures || f?.data?.matches || f?.data || [];
    if (!Array.isArray(arr)) return null;
    let map = new Map(), has = false;
    for (let m of arr) {
      let hs = m.home?.score, as = m.away?.score;
      let st = String(m.status?.status || m.status || "").toLowerCase();
      if (hs == null || as == null || !m.home || !m.away) continue;
      if (!(st.includes("finish") || st.includes("full") || st === "ft")) {
        let d = m.date ? new Date(m.date) : null;
        if (!d || d > new Date()) continue;
      }
      has = true;
      for (let t of [m.home, m.away]) if (!map.has(String(t.id)))
        map.set(String(t.id), { rank:0, team:{id:t.id,name:t.name,logo:t.logo}, played:0, won:0, drawn:0, lost:0, goals_for:0, goals_against:0, points:0, form:"", _f:[] });
      let H = map.get(String(m.home.id)), A = map.get(String(m.away.id));
      H.played++; A.played++; H.goals_for += +hs; H.goals_against += +as; A.goals_for += +as; A.goals_against += +hs;
      if (+hs > +as) { H.won++; H.points += 3; H._f.push("W"); A.lost++; A._f.push("L"); }
      else if (+hs < +as) { A.won++; A.points += 3; A._f.push("W"); H.lost++; H._f.push("L"); }
      else { H.drawn++; A.drawn++; H.points++; A.points++; H._f.push("D"); A._f.push("D"); }
    }
    if (!has || !map.size) return null;
    let rows = [...map.values()].sort((x,y) => y.points-x.points || (y.goals_for-y.goals_against)-(x.goals_for-x.goals_against) || y.goals_for-x.goals_for);
    rows.forEach((r,i) => { r.rank = i+1; r.form = r._f.slice(-5).join(""); delete r._f; });
    return { success:true, data:{ standings:[{title:"Standings - Built from Results", table:rows}], season:"", built_from_fixtures:true } };
  } catch { return null; }
}
function makeResp(text, ttl) {
  return new Response(text, { headers: {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "public, max-age=" + ttl + ", s-maxage=" + ttl,
    "x-cached-at": String(Date.now())
  }});
}
async function cached(request, waitUntil, ttl, fetcher) {
  try {
    const url = new URL(request.url);
    url.searchParams.delete("_t");
    const keyReq = new Request(url.toString(), { method: "GET" });
    const cache = caches.default;
    const hit = await cache.match(keyReq);
    if (hit && (Date.now() - Number(hit.headers.get("x-cached-at") || 0)) / 1000 < ttl) return hit;
    const k = url.toString();
    if (!inflight.has(k)) {
      inflight.set(k, (async () => {
        const fresh = await fetcher();
        const text = await fresh.text();
        if (fresh.ok) { try { waitUntil(cache.put(keyReq, makeResp(text, ttl))); } catch (e) {} }
        return text;
      })());
    }
    try { return makeResp(await inflight.get(k), ttl); }
    finally { inflight.delete(k); }
  } catch (e) {
    return json({ success: false, message: "Cache error: " + e.message }, 500);
  }
}
async function cachedStats(match_id, lang, env, waitUntil) {
  try {
    const keyReq = new Request("https://cache.local/stats_pro/" + encodeURIComponent(match_id) + "?lang=" + lang);
    const cache = caches.default;
    const hit = await cache.match(keyReq);
    if (hit && (Date.now() - Number(hit.headers.get("x-cached-at") || 0)) < 60000) {
      return await hit.json().catch(() => null);
    }
    const sp = await callAPI("/match_stats_pro?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env, 3000).catch(() => null);
    if (sp?.success) { try { waitUntil(cache.put(keyReq, json(sp, 200, 60))); } catch (e) {} }
    return sp;
  } catch (e) { return null; }
}
export async function onRequest(context) {
  const { request, env } = context;
  const waitUntil = context.waitUntil ? context.waitUntil.bind(context) : (p) => { p.catch(() => {}); };
  if (request.method === "OPTIONS") return json({ ok: true });
  const url = new URL(request.url);
  const type = url.searchParams.get("type") || "matches";
  const date = url.searchParams.get("date") || new Date().toISOString().slice(0,10);
  const match_id = url.searchParams.get("match_id") || url.searchParams.get("id") || "";
  const league_id = url.searchParams.get("league_id") || "";
  const team_id = url.searchParams.get("team_id") || "";
  const player_id = url.searchParams.get("player_id") || "";
  const referee_id = url.searchParams.get("referee_id") || "";
  const season = url.searchParams.get("season") || "";
  const week = url.searchParams.get("week") || "";
  const q = url.searchParams.get("q") || url.searchParams.get("query") || "";
  const lang = url.searchParams.get("lang") || "en";
  const enc = encodeURIComponent;
  try {
    if (type === "matches") {
      return await cached(request, waitUntil, 5, async () => {
        const [j, live] = await Promise.all([
          callAPI("/matches?date=" + enc(date) + "&lang=" + lang, env),
          callAPI("/live_scores?lang=" + lang, env, 3000).catch(() => ({ success:false }))
        ]);
        let out = live?.success ? mergeLive(j, live) : j;
        return json(normalizeList(out), 200, 5);
      });
    }
    if (type === "details") {
      return await cached(request, waitUntil, 5, async () => {
        const [d1, sp] = await Promise.all([
          callAPI("/live_match_details?match_id=" + enc(match_id) + "&lang=" + lang, env),
          cachedStats(match_id, lang, env, waitUntil)
        ]);
        if (d1?.success && d1.data) {
          let h = d1.data.header;
          if (h) {
            let st = h.status, fin = isFinished(st);
            if (fin && st && typeof st === "object") { st.is_live = false; st.minute = null; }
            else if (st?.is_live === true && !hasKickoffPassed({ kickoff: h.kickoff || d1.data.kickoff || "", date: d1.data.date || date })) { st.is_live = false; st.minute = null; }
            let live = st?.is_live === true;
            if (h.home && h.home.score == null && (live || fin)) h.home.score = 0;
            if (h.away && h.away.score == null && (live || fin)) h.away.score = 0;
          }
          if (sp?.success && sp.data?.has_advanced_data) d1.data.stats_pro = sp.data;
          if (!d1.data.stats && sp?.data?.stats) d1.data.stats = sp.data.stats;
        }
        return json(d1, 200, 5);
      });
    }
    if (type === "lineups") return await cached(request, waitUntil, 60, async () =>
      json(await callAPI("/lineups?match_id=" + enc(match_id) + "&lang=" + lang, env), 200, 60));
    if (type === "standings") return await cached(request, waitUntil, 60, async () => {
      let p = "/league_standings?league_id=" + enc(league_id) + "&lang=" + lang + (season ? "&season=" + enc(season) : "");
      let j = await callAPI(p, env);
      if (j.success && groupsFromApi(j).length) return json(j, 200, 60);
      let f = await callAPI("/league_fixtures?league_id=" + enc(league_id) + "&lang=" + lang + (season ? "&season=" + enc(season) : ""), env);
      let built = buildTable(f);
      if (built) return json(built, 200, 60);
      if (f?.success) return json({ success:true, data:{ standings:[], fixtures:f.data, is_cup_or_fallback:true, season } }, 200, 60);
      return json(j, 200, 60);
    });
    const routes = {
      live: [5, "/live_scores?lang=" + lang],
      h2h: [300, "/h2h?match_id=" + enc(match_id) + "&lang=" + lang],
      injuries: [60, "/injuries?match_id=" + enc(match_id) + "&lang=" + lang],
      officials: [300, "/officials?match_id=" + enc(match_id) + "&lang=" + lang],
      referee: [300, "/referee?referee_id=" + enc(referee_id) + "&lang=" + lang],
      leagues: [3600, "/leagues?lang=" + lang],
      fixtures: [60, "/league_fixtures?league_id=" + enc(league_id) + "&lang=" + lang + (season ? "&season=" + enc(season) : "") + (week ? "&week=" + enc(week) : "")],
      team_matches: [60, "/team_matches?team_id=" + enc(team_id) + "&lang=" + lang + (season ? "&season=" + enc(season) : "")],
      team_squad: [3600, "/team_squad?team_id=" + enc(team_id) + "&lang=" + lang + (season ? "&season=" + enc(season) : "")],
      team_standings: [60, "/team_standings?team_id=" + enc(team_id) + "&lang=" + lang],
      player: [3600, "/player?player_id=" + enc(player_id) + "&lang=" + lang],
      player_matches: [300, "/player_matches?player_id=" + enc(player_id) + "&lang=" + lang + (team_id ? "&team_id=" + enc(team_id) : "") + (season ? "&season=" + enc(season) : "")],
      team_search: [300, "/team_search?q=" + enc(q) + "&lang=" + lang],
      player_search: [300, "/player_search?q=" + enc(q) + "&lang=" + lang]
    };
    if (routes[type]) {
      const [ttl, path] = routes[type];
      return await cached(request, waitUntil, ttl, async () => json(normalizeList(await callAPI(path, env)), 200, ttl));
    }
    if (type === "stats_pro") {
      const sp = await cachedStats(match_id, lang, env, waitUntil);
      return json(sp || { success:false, message:"No stats" }, 200, 60);
    }
    return json({ success:false, message:"Unknown type: " + type }, 400);
  } catch (e) {
    return json({ success:false, message:"Proxy error: " + e.message }, 500);
  }
}
