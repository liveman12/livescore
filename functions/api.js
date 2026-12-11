// functions/api.js - Daniel Livescore proxy - FINAL v4
// FIXED: No fake LIVE, No FT "-", Tables 0.5s via Edge Cache + Stale-While-Revalidate

const UPSTREAM = "https://live-football-api.com/api/v1";

function json(data, status = 200, cacheSeconds = 0) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      // FLASHSCORE RULE: live = 10s SWR, tables = 60s SWR, leagues = 300s
      "Cache-Control": cacheSeconds > 0
        ? `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}, stale-while-revalidate=60`
        : "no-store, no-cache, must-revalidate",
      "CDN-Cache-Control": cacheSeconds > 0 ? `max-age=${cacheSeconds}, stale-while-revalidate=60` : "no-store",
    }
  });
}

function timeoutFetch(url, opts = {}, ms = 3500) {
  const c = new AbortController();
  const to = setTimeout(() => c.abort(), ms);
  return fetch(url, { ...opts, signal: c.signal }).finally(() => clearTimeout(to));
}

async function callAPI(path, env, ms = 3500) {
  const key = env.LIVE_FOOTBALL_API_KEY || env.API_KEY || "";
  if (!key) return { success: false, message: "Missing API key in Cloudflare env. Add LIVE_FOOTBALL_API_KEY" };
  const sep = path.includes("?") ? "&" : "?";
  const url = UPSTREAM + path + sep + "api_key=" + encodeURIComponent(key);
  try {
    const r = await timeoutFetch(url, { headers: { "Accept": "application/json" }, cf: { cacheTtl: 0, cacheEverything: false } }, ms);
    const t = await r.text();
    try { return JSON.parse(t); } catch (e) { return { success: false, message: "Bad JSON from upstream", raw: t.slice(0, 500) }; }
  } catch (e) {
    return { success: false, message: "Upstream timeout: " + e.message };
  }
}

// ===== CLOCK TRUTH - BACKEND VERSION =====
// kickoff from API is UTC. Lagos = UTC+1. If now < kickoff -5mins, NEVER live.
function hasKickoffPassed(m) {
  try {
    let kick = m.kickoff || m.time || m.start_time || "";
    let dateStr = m.date || m.match_date || "";
    // kickoff fit be "20:30" or "2026-12-11 20:30:00" or "2026-12-11T20:30:00Z"
    let full = String(kick);
    if (dateStr && /^\d{1,2}:\d{2}/.test(full)) full = dateStr + " " + full;
    if (!full) return true;
    let d = new Date(full.replace(" ", "T") + (full.includes("Z") ? "" : "Z"));
    if (isNaN(d.getTime())) {
      // fallback: parse HH:MM + date
      let mm = String(kick).match(/(\d{1,2}):(\d{2})/);
      if (!mm || !dateStr) return true;
      let p = dateStr.split("-");
      d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2], +mm[1], +mm[2]));
    }
    // d is UTC kickoff. Compare with real now (UTC)
    return Date.now() >= (d.getTime() - 5 * 60000);
  } catch (e) { return true; }
}

function isFinishedStatus(st) {
  if (!st) return false;
  let s = String(typeof st === "string" ? st : (st.status || st.state || st.display || "")).toLowerCase();
  return s === "finished" || s === "ft" || s === "postgame" || s.includes("finish") || s.includes("full") || s === "full time";
}

function isLiveStatusObj(st) {
  if (!st) return false;
  if (typeof st === "object" && st.is_live === true) {
    // Even if API says is_live, check clock later - caller does clock check
    let s = String(st.status || st.state || st.display || "").toLowerCase();
    if (s.includes("finish") || s.includes("full") || s === "ft") return false;
    return true;
  }
  let s = String(typeof st === "string" ? st : (st.status || st.state || st.display || "")).toLowerCase();
  return s === "live" || s === "inplay" || s === "in play" || s === "1h" || s === "2h" || s === "ht" || s.includes("1st half") || s.includes("2nd half");
}

// ===== CORE FIX: Never set is_live from minute alone =====
function normalizeMatch(m) {
  if (!m) return m;
  let st = m.status;
  if (typeof st === "string") {
    let low = st.toLowerCase();
    m.status = {
      status: st,
      display: st,
      // FIXED: string "20:30" is kickoff, NOT live. Only true live strings count.
      is_live: low === "live" || low === "inplay" || low === "in play" || low === "1h" || low === "2h" || low === "ht",
      minute: null,
    };
    st = m.status;
  }
  if (st && typeof st === "object") {
    // FIXED: DELETE OLD BUG - do NOT do: if (minute != null) is_live = true
    // Minute fit be kickoff time. Only clock + real status decides live.
    let fin = isFinishedStatus(st);
    if (fin) {
      st.is_live = false;
      st.minute = null;
    } else if (st.is_live === true) {
      // Clock check - if kickoff never reach, force NOT live
      if (!hasKickoffPassed(m)) {
        st.is_live = false;
        st.minute = null;
        st.status = "notstarted";
        st.display = m.kickoff || st.display;
      }
    }
    // If status says notstarted / scheduled / pre, force not live
    let s = String(st.status || st.state || st.display || "").toLowerCase();
    if (s.includes("notstart") || s.includes("sched") || s.includes("upcoming") || s.includes("pre") || s === "ns") {
      st.is_live = false;
      st.minute = null;
    }
  }
  let isLive = st && st.is_live === true;
  let fin = isFinishedStatus(st);
  // Scores: Live -> null becomes 0. Finished -> keep real score, if null leave null (frontend will show 0, not "-")
  // Not started -> keep null, frontend will show "-"
  if (m.home && typeof m.home === "object") {
    if (m.home.score == null || m.home.score === "" || m.home.score === "null") {
      if (isLive || fin) m.home.score = 0;
    } else m.home.score = Number(m.home.score);
  }
  if (m.away && typeof m.away === "object") {
    if (m.away.score == null || m.away.score === "" || m.away.score === "null") {
      if (isLive || fin) m.away.score = 0;
    } else m.away.score = Number(m.away.score);
  }
  if (m.score && typeof m.score === "object") {
    if (m.score.home == null && (isLive || fin)) m.score.home = 0;
    if (m.score.away == null && (isLive || fin)) m.score.away = 0;
    if (m.home && m.home.score == null && m.score.home != null) m.home.score = m.score.home;
    if (m.away && m.away.score == null && m.score.away != null) m.away.score = m.score.away;
  }
  return m;
}

function normalizeMatchesList(j) {
  if (j && j.success && j.data) {
    if (Array.isArray(j.data.matches)) j.data.matches = j.data.matches.map(normalizeMatch);
    if (Array.isArray(j.data)) j.data = j.data.map(normalizeMatch);
  }
  return j;
}

function mergeLive(fixtureJson, liveJson) {
  if (!fixtureJson?.data?.matches || !liveJson?.data) return fixtureJson;
  let liveArr = [];
  if (Array.isArray(liveJson.data.matches)) liveArr = liveJson.data.matches;
  else if (Array.isArray(liveJson.data)) liveArr = liveJson.data;
  else if (Array.isArray(liveJson.data.live)) liveArr = liveJson.data.live;
  if (!liveArr.length) return fixtureJson;
  let map = new Map();
  liveArr.forEach(m => { if (m && m.id != null) map.set(String(m.id), m); });
  fixtureJson.data.matches = fixtureJson.data.matches.map(m => {
    let live = map.get(String(m.id));
    if (!live) return m;
    // Only merge if live match REALLY started (clock check)
    if (live.kickoff || live.date) {
      let test = { ...m, kickoff: live.kickoff || m.kickoff, date: live.date || m.date };
      if (!hasKickoffPassed(test)) return m;
    }
    if (live.home) m.home = { ...m.home, ...live.home };
    if (live.away) m.away = { ...m.away, ...live.away };
    if (live.status) m.status = { ...(typeof m.status === "object" ? m.status : {}), ...live.status };
    if (live.score) m.score = live.score;
    // FIXED: Do NOT set is_live from minute alone
    if (live.minute != null && isLiveStatusObj(live.status)) {
      if (!m.status) m.status = {};
      m.status.minute = live.minute;
      m.status.is_live = true;
    }
    if (live.halftime) m.halftime = live.halftime;
    if (live.events) m.events = live.events;
    return m;
  });
  return fixtureJson;
}

function todayUTC() { return new Date().toISOString().slice(0, 10); }

// 0.5s EDGE CACHE: return cached instantly, revalidate in background
async function cachedFetch(request, ctx, cacheSeconds, fetcher) {
  try {
    const cache = caches.default;
    let cached = await cache.match(request);
    if (cached) {
      // Background revalidate - next user gets fresh in 0.5s
      ctx.waitUntil((async () => {
        try {
          let fresh = await fetcher();
          if (fresh) await cache.put(request, fresh.clone());
        } catch (e) {}
      })());
      return cached;
    }
    let fresh = await fetcher();
    if (fresh && fresh.ok) ctx.waitUntil(cache.put(request, fresh.clone()));
    return fresh;
  } catch (e) {
    return await fetcher();
  }
}

export async function onRequest(context) {
  const { request, env, ctx } = context;
  if (request.method === "OPTIONS") return json({ ok: true });
  const url = new URL(request.url);
  const type = url.searchParams.get("type") || "matches";
  const date = url.searchParams.get("date") || todayUTC();
  const match_id = url.searchParams.get("match_id") || url.searchParams.get("id") || "";
  const league_id = url.searchParams.get("league_id") || "";
  const team_id = url.searchParams.get("team_id") || "";
  const player_id = url.searchParams.get("player_id") || "";
  const referee_id = url.searchParams.get("referee_id") || "";
  const season = url.searchParams.get("season") || "";
  const week = url.searchParams.get("week") || "";
  const q = url.searchParams.get("q") || url.searchParams.get("query") || "";
  const lang = url.searchParams.get("lang") || "en";

  try {
    if (type === "image") {
      let u = url.searchParams.get("u") || url.searchParams.get("url") || "";
      if (!u) return new Response("missing u", { status: 400 });
      try { u = decodeURIComponent(u); } catch (e) {}
      if (!u.startsWith("https://live-football-api.com/") && !u.startsWith("https://www.live-football-api.com/")) {
        return new Response("blocked", { status: 403 });
      }
      const cache = caches.default;
      let cached = await cache.match(request);
      if (cached) return cached;
      const r = await timeoutFetch(u, { headers: { "Accept": "image/*", "User-Agent": "Mozilla/5.0" } }, 4000);
      if (!r.ok) return new Response("not found", { status: r.status });
      const buf = await r.arrayBuffer();
      const ct = r.headers.get("content-type") || "image/png";
      const resp = new Response(buf, { headers: { "Content-Type": ct, "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=86400", "CDN-Cache-Control": "max-age=86400" } });
      ctx.waitUntil(cache.put(request, resp.clone()));
      return resp;
    }

    // MATCHES - 10s edge cache for 0.5s main page, live still fresh
    if (type === "matches") {
      return await cachedFetch(request, ctx, 10, async () => {
        const [j, live1, live2] = await Promise.all([
          callAPI("/matches?date=" + encodeURIComponent(date) + "&lang=" + lang, env),
          callAPI("/live_scores?lang=" + lang, env, 3000).catch(() => ({ success: false })),
          callAPI("/matches_live?date=" + encodeURIComponent(date) + "&lang=" + lang, env, 3000).catch(() => ({ success: false })),
        ]);
        let out = j;
        if (live1 && live1.success) out = mergeLive(out, live1);
        if (live2 && live2.success) out = mergeLive(out, live2);
        out = normalizeMatchesList(out);
        return json(out, 200, 10);
      });
    }

    if (type === "live") {
      const j = await callAPI("/live_scores?lang=" + lang, env);
      return json(normalizeMatchesList(j), 200, 0);
    }

    // DETAILS - PARALLEL + NO FAKE LIVE
    if (type === "details") {
      const [d1, sp] = await Promise.all([
        callAPI("/live_match_details?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env),
        callAPI("/match_stats_pro?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env, 3000).catch(() => ({ success: false })),
      ]);
      if (d1 && d1.success && d1.data) {
        if (d1.data.header) {
          let h = d1.data.header;
          let st = h.status;
          // FIXED: Do NOT set is_live from minute
          let fin = isFinishedStatus(st);
          if (fin) { if (st && typeof st === "object") { st.is_live = false; st.minute = null; } }
          else if (st && typeof st === "object" && st.is_live === true) {
            // Clock check using header kickoff if available
            let test = { kickoff: h.kickoff || d1.data.kickoff || "", date: d1.data.date || date };
            if (!hasKickoffPassed(test)) { st.is_live = false; st.minute = null; }
          }
          let isLive = st && typeof st === "object" && st.is_live === true;
          if (h.home && h.home.score == null && (isLive || fin)) h.home.score = 0;
          if (h.away && h.away.score == null && (isLive || fin)) h.away.score = 0;
        }
        if (sp && sp.success && sp.data && sp.data.has_advanced_data) d1.data.stats_pro = sp.data;
        if (!d1.data.stats && sp && sp.data && sp.data.stats) d1.data.stats = sp.data.stats;
      }
      return json(d1, 200, 0);
    }

    if (type === "lineups") return json(await callAPI("/lineups?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env), 200, 0);
    if (type === "h2h") {
      return await cachedFetch(request, ctx, 30, async () => json(await callAPI("/h2h?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env), 200, 30));
    }
    if (type === "injuries") return json(await callAPI("/injuries?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env), 200, 0);
    if (type === "officials") {
      return await cachedFetch(request, ctx, 60, async () => json(await callAPI("/officials?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env), 200, 60));
    }
    if (type === "referee") {
      return await cachedFetch(request, ctx, 60, async () => json(await callAPI("/referee?referee_id=" + encodeURIComponent(referee_id) + "&lang=" + lang, env), 200, 60));
    }

    // TABLES - 60s edge cache = 0.5s load
    if (type === "leagues") {
      return await cachedFetch(request, ctx, 300, async () => json(await callAPI("/leagues?lang=" + lang, env), 200, 300));
    }
    if (type === "standings") {
      return await cachedFetch(request, ctx, 60, async () => {
        let p = "/league_standings?league_id=" + encodeURIComponent(league_id) + "&lang=" + lang;
        if (season) p += "&season=" + encodeURIComponent(season);
        return json(await callAPI(p, env), 200, 60);
      });
    }
    if (type === "fixtures") {
      return await cachedFetch(request, ctx, 60, async () => {
        let p = "/league_fixtures?league_id=" + encodeURIComponent(league_id) + "&lang=" + lang;
        if (season) p += "&season=" + encodeURIComponent(season);
        if (week) p += "&week=" + encodeURIComponent(week);
        return json(await callAPI(p, env), 200, 60);
      });
    }
    if (type === "team_matches") {
      return await cachedFetch(request, ctx, 30, async () => {
        let p = "/team_matches?team_id=" + encodeURIComponent(team_id) + "&lang=" + lang;
        if (season) p += "&season=" + encodeURIComponent(season);
        return json(await callAPI(p, env), 200, 30);
      });
    }
    if (type === "team_squad") {
      return await cachedFetch(request, ctx, 300, async () => {
        let p = "/team_squad?team_id=" + encodeURIComponent(team_id) + "&lang=" + lang;
        if (season) p += "&season=" + encodeURIComponent(season);
        return json(await callAPI(p, env), 200, 300);
      });
    }
    if (type === "team_standings") {
      return await cachedFetch(request, ctx, 60, async () => json(await callAPI("/team_standings?team_id=" + encodeURIComponent(team_id) + "&lang=" + lang, env), 200, 60));
    }
    if (type === "player") {
      return await cachedFetch(request, ctx, 300, async () => json(await callAPI("/player?player_id=" + encodeURIComponent(player_id) + "&lang=" + lang, env), 200, 300));
    }
    if (type === "player_matches") {
      return await cachedFetch(request, ctx, 30, async () => {
        let p = "/player_matches?player_id=" + encodeURIComponent(player_id) + "&lang=" + lang;
        if (team_id) p += "&team_id=" + encodeURIComponent(team_id);
        if (season) p += "&season=" + encodeURIComponent(season);
        return json(await callAPI(p, env), 200, 30);
      });
    }
    if (type === "team_search") {
      return await cachedFetch(request, ctx, 60, async () => json(await callAPI("/team_search?q=" + encodeURIComponent(q) + "&lang=" + lang, env), 200, 60));
    }
    if (type === "player_search") {
      return await cachedFetch(request, ctx, 60, async () => json(await callAPI("/player_search?q=" + encodeURIComponent(q) + "&lang=" + lang, env), 200, 60));
    }
    if (type === "stats_pro") return json(await callAPI("/match_stats_pro?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env), 200, 0);

    return json({ success: false, message: "Unknown type: " + type }, 400);
  } catch (e) {
    return json({ success: false, message: "Proxy error: " + e.message }, 500);
  }
}
