
// functions/api.js - Daniel Livescore proxy - FIXED FAST LIKE FLASHSCORE
// Proxies JSON + IMAGES to live-football-api.com
// v3: Parallel fetch + Live merge + Edge cache + Timeout + Score normalizer

const UPSTREAM = "https://live-football-api.com/api/v1";

function json(data, status = 200, cacheSeconds = 0) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      // FLASHSCORE RULE: live = no-store, tables/leagues = short cache
      "Cache-Control": cacheSeconds > 0 ? `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}` : "no-store, no-cache, must-revalidate",
      "CDN-Cache-Control": cacheSeconds > 0 ? `max-age=${cacheSeconds}` : "no-store",
    }
  });
}

function timeoutFetch(url, opts = {}, ms = 6000) {
  const c = new AbortController();
  const to = setTimeout(() => c.abort(), ms);
  return fetch(url, { ...opts, signal: c.signal }).finally(() => clearTimeout(to));
}

async function callAPI(path, env, ms = 6000) {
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

// ===== CORE FIX: Normalize scores =====
// If match is live and score is null, API forgot to send it -> force 0-0
// If status is string, convert to object so frontend isLive() works
function normalizeMatch(m) {
  if (!m) return m;
  let st = m.status;
  if (typeof st === "string") {
    let low = st.toLowerCase();
    m.status = {
      status: st,
      display: st,
      is_live: low.includes("live") || low.includes("inplay") || low === "1h" || low === "2h" || low === "ht",
      minute: null,
    };
    st = m.status;
  }
  if (st && typeof st === "object") {
    // If minute exists and not finished, it IS live
    if (st.minute != null && st.minute !== "" && st.minute !== "null") {
      let s = String(st.status || st.display || "").toLowerCase();
      if (!s.includes("finish") && !s.includes("full") && s !== "ft" && !s.includes("postgame")) {
        st.is_live = true;
      }
    }
    // If is_live true but minute missing, keep it live
  }
  // Home / Away score fix
  if (m.home && typeof m.home === "object") {
    if (m.home.score == null || m.home.score === "" || m.home.score === "null") {
      if (st && st.is_live) m.home.score = 0;
    } else m.home.score = Number(m.home.score);
  }
  if (m.away && typeof m.away === "object") {
    if (m.away.score == null || m.away.score === "" || m.away.score === "null") {
      if (st && st.is_live) m.away.score = 0;
    } else m.away.score = Number(m.away.score);
  }
  // Some APIs use m.score = {home, away}
  if (m.score && typeof m.score === "object") {
    if (m.score.home == null && st && st.is_live) m.score.home = 0;
    if (m.score.away == null && st && st.is_live) m.score.away = 0;
    // Sync to home/away for frontend
    if (m.home && m.home.score == null) m.home.score = m.score.home;
    if (m.away && m.away.score == null) m.away.score = m.score.away;
  }
  // Halftime / penalty sync
  if (m.halftime && m.halftime.home == null) m.halftime.home = 0;
  if (m.halftime && m.halftime.away == null) m.halftime.away = 0;
  return m;
}

function normalizeMatchesList(j) {
  if (j && j.success && j.data) {
    if (Array.isArray(j.data.matches)) j.data.matches = j.data.matches.map(normalizeMatch);
    if (Array.isArray(j.data)) j.data = j.data.map(normalizeMatch);
  }
  return j;
}

// Merge live scores into fixture list by match id - THIS IS FLASHSCORE TRICK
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
    // Live data wins for score + status + minute
    if (live.home) m.home = { ...m.home, ...live.home };
    if (live.away) m.away = { ...m.away, ...live.away };
    if (live.status) m.status = { ...(typeof m.status === "object" ? m.status : {}), ...live.status };
    if (live.score) m.score = live.score;
    if (live.minute != null) { if (!m.status) m.status = {}; m.status.minute = live.minute; m.status.is_live = true; }
    if (live.halftime) m.halftime = live.halftime;
    if (live.events) m.events = live.events;
    return m;
  });
  return fixtureJson;
}

function todayUTC() {
  return new Date().toISOString().slice(0, 10);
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
    // ===== IMAGE PROXY =====
    if (type === "image") {
      let u = url.searchParams.get("u") || url.searchParams.get("url") || "";
      if (!u) return new Response("missing u", { status: 400 });
      try { u = decodeURIComponent(u); } catch (e) {}
      if (!u.startsWith("https://live-football-api.com/") && !u.startsWith("https://www.live-football-api.com/")) {
        return new Response("blocked", { status: 403 });
      }
      // Use Cloudflare cache for images - fast
      const cache = caches.default;
      let cached = await cache.match(request);
      if (cached) return cached;
      const r = await timeoutFetch(u, { headers: { "Accept": "image/*", "User-Agent": "Mozilla/5.0" } }, 5000);
      if (!r.ok) return new Response("not found", { status: r.status });
      const buf = await r.arrayBuffer();
      const ct = r.headers.get("content-type") || "image/png";
      const resp = new Response(buf, {
        headers: {
          "Content-Type": ct,
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=86400",
          "CDN-Cache-Control": "max-age=86400"
        }
      });
      ctx.waitUntil(cache.put(request, resp.clone()));
      return resp;
    }

    // ===== LIVE SCORES - FIXED FAST =====
    if (type === "matches") {
      // Fetch fixtures + live in PARALLEL, not one by one
      const [j, live1, live2] = await Promise.all([
        callAPI("/matches?date=" + encodeURIComponent(date) + "&lang=" + lang, env),
        // Try both live endpoint names - one will work, other will fail fast and be ignored
        callAPI("/live_scores?lang=" + lang, env, 4000).catch(() => ({ success: false })),
        callAPI("/matches_live?date=" + encodeURIComponent(date) + "&lang=" + lang, env, 4000).catch(() => ({ success: false })),
      ]);
      let out = j;
      if (live1 && live1.success) out = mergeLive(out, live1);
      if (live2 && live2.success) out = mergeLive(out, live2);
      out = normalizeMatchesList(out);
      return json(out, 200, 0); // live = no-store
    }

    // ===== LIVE ONLY - for Flashscore-style poll (use this for LIVE tab) =====
    if (type === "live") {
      const j = await callAPI("/live_scores?lang=" + lang, env);
      return json(normalizeMatchesList(j), 200, 0);
    }

    // ===== MATCH DETAILS + PRO STATS - FIXED PARALLEL =====
    if (type === "details") {
      // PARALLEL = 2x faster. Before you waited details finish before starting stats_pro
      const [d1, sp] = await Promise.all([
        callAPI("/live_match_details?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env),
        callAPI("/match_stats_pro?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env, 4000).catch(() => ({ success: false })),
      ]);
      if (d1 && d1.success && d1.data) {
        // Normalize header scores
        if (d1.data.header) {
          let h = d1.data.header;
          let st = h.status;
          let isLive = st && (st.is_live || String(st.status || "").toLowerCase().includes("live"));
          if (h.home && h.home.score == null && isLive) h.home.score = 0;
          if (h.away && h.away.score == null && isLive) h.away.score = 0;
          // If detail says live but frontend says not-started, fix it
          if (h.status && typeof h.status === "object" && h.status.minute != null) h.status.is_live = true;
        }
        if (sp && sp.success && sp.data && sp.data.has_advanced_data) {
          d1.data.stats_pro = sp.data;
        }
        // Also attach normal stats if upstream sends them separately
        if (!d1.data.stats && sp && sp.data && sp.data.stats) d1.data.stats = sp.data.stats;
      }
      return json(d1, 200, 0);
    }

    if (type === "lineups") return json(await callAPI("/lineups?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env), 200, 0);
    if (type === "h2h") return json(await callAPI("/h2h?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env), 200, 30);
    if (type === "injuries") return json(await callAPI("/injuries?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env), 200, 0);
    if (type === "officials") return json(await callAPI("/officials?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env), 200, 60);
    if (type === "referee") return json(await callAPI("/referee?referee_id=" + encodeURIComponent(referee_id) + "&lang=" + lang, env), 200, 60);

    // LEAGUES - cache 5 mins, e no dey change every second
    if (type === "leagues") return json(await callAPI("/leagues?lang=" + lang, env), 200, 300);
    if (type === "standings") {
      let p = "/league_standings?league_id=" + encodeURIComponent(league_id) + "&lang=" + lang;
      if (season) p += "&season=" + encodeURIComponent(season);
      return json(await callAPI(p, env), 200, 60);
    }
    if (type === "fixtures") {
      let p = "/league_fixtures?league_id=" + encodeURIComponent(league_id) + "&lang=" + lang;
      if (season) p += "&season=" + encodeURIComponent(season);
      if (week) p += "&week=" + encodeURIComponent(week);
      return json(await callAPI(p, env), 200, 60);
    }

    // TEAMS
    if (type === "team_matches") {
      let p = "/team_matches?team_id=" + encodeURIComponent(team_id) + "&lang=" + lang;
      if (season) p += "&season=" + encodeURIComponent(season);
      return json(await callAPI(p, env), 200, 30);
    }
    if (type === "team_squad") {
      let p = "/team_squad?team_id=" + encodeURIComponent(team_id) + "&lang=" + lang;
      if (season) p += "&season=" + encodeURIComponent(season);
      return json(await callAPI(p, env), 200, 300);
    }
    if (type === "team_standings") return json(await callAPI("/team_standings?team_id=" + encodeURIComponent(team_id) + "&lang=" + lang, env), 200, 60);

    // PLAYERS
    if (type === "player") return json(await callAPI("/player?player_id=" + encodeURIComponent(player_id) + "&lang=" + lang, env), 200, 300);
    if (type === "player_matches") {
      let p = "/player_matches?player_id=" + encodeURIComponent(player_id) + "&lang=" + lang;
      if (team_id) p += "&team_id=" + encodeURIComponent(team_id);
      if (season) p += "&season=" + encodeURIComponent(season);
      return json(await callAPI(p, env), 200, 30);
    }

    // SEARCH
    if (type === "team_search") return json(await callAPI("/team_search?q=" + encodeURIComponent(q) + "&lang=" + lang, env), 200, 60);
    if (type === "player_search") return json(await callAPI("/player_search?q=" + encodeURIComponent(q) + "&lang=" + lang, env), 200, 60);

    // STATS PRO DIRECT
    if (type === "stats_pro") return json(await callAPI("/match_stats_pro?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env), 200, 0);

    return json({ success: false, message: "Unknown type: " + type }, 400);
  } catch (e) {
    return json({ success: false, message: "Proxy error: " + e.message }, 500);
  }
}
