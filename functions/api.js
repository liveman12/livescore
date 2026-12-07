// functions/api.js - Daniel Livescore proxy - FIXED
// Proxies JSON + IMAGES to live-football-api.com

const UPSTREAM = "https://live-football-api.com/api/v1";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": "no-store"
    }
  });
}

async function callAPI(path, env) {
  const key = env.LIVE_FOOTBALL_API_KEY || env.API_KEY || "";
  if (!key) return { success: false, message: "Missing API key in Cloudflare env. Add LIVE_FOOTBALL_API_KEY" };
  const sep = path.includes("?") ? "&" : "?";
  const url = UPSTREAM + path + sep + "api_key=" + encodeURIComponent(key);
  const r = await fetch(url, { headers: { "Accept": "application/json" } });
  const t = await r.text();
  try { return JSON.parse(t); } catch (e) { return { success: false, message: "Bad JSON from upstream", raw: t.slice(0, 500) }; }
}

function todayUTC(){
  return new Date().toISOString().slice(0,10);
}

export async function onRequest(context) {
  const { request, env } = context;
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
    // ===== IMAGE PROXY - THIS FIXES LOGO 403 / LETTER PROBLEM =====
    // Use: /api?type=image&u=https://live-football-api.com/teams/xxx.png
    // Or: /api?type=image&u=https://live-football-api.com/people/xxx.png
    if (type === "image") {
      let u = url.searchParams.get("u") || url.searchParams.get("url") || "";
      if (!u) return new Response("missing u", { status: 400 });
      try { u = decodeURIComponent(u); } catch(e){}
      // Only allow live-football-api images for security
      if (!u.startsWith("https://live-football-api.com/") && !u.startsWith("https://www.live-football-api.com/")) {
        return new Response("blocked", { status: 403 });
      }
      const r = await fetch(u, { headers: { "Accept": "image/*", "User-Agent": "Mozilla/5.0" } });
      if (!r.ok) return new Response("not found", { status: r.status });
      const buf = await r.arrayBuffer();
      const ct = r.headers.get("content-type") || "image/png";
      return new Response(buf, {
        headers: {
          "Content-Type": ct,
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=86400"
        }
      });
    }

    // LIVE SCORES
    if (type === "matches") {
      const j = await callAPI("/matches?date=" + encodeURIComponent(date) + "&lang=" + lang, env);
      return json(j);
    }

    // MATCH DETAILS + PRO STATS MERGE - FIXED
    if (type === "details") {
      const d1 = await callAPI("/live_match_details?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env);
      // Only try PRO if details succeeded, and don't overwrite normal stats
      if (d1 && d1.success && d1.data) {
        try {
          const sp = await callAPI("/match_stats_pro?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env);
          if (sp && sp.success && sp.data && sp.data.has_advanced_data) {
            d1.data.stats_pro = sp.data;
            // Keep normal stats, just add xG/momentum for later use
          }
        } catch (e) {}
      }
      return json(d1);
    }

    if (type === "lineups") return json(await callAPI("/lineups?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env));
    if (type === "h2h") return json(await callAPI("/h2h?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env));
    if (type === "injuries") return json(await callAPI("/injuries?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env));
    if (type === "officials") return json(await callAPI("/officials?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env));
    if (type === "referee") return json(await callAPI("/referee?referee_id=" + encodeURIComponent(referee_id) + "&lang=" + lang, env));

    // LEAGUES
    if (type === "leagues") return json(await callAPI("/leagues?lang=" + lang, env));
    if (type === "standings") {
      let p = "/league_standings?league_id=" + encodeURIComponent(league_id) + "&lang=" + lang;
      if (season) p += "&season=" + encodeURIComponent(season);
      return json(await callAPI(p, env));
    }
    if (type === "fixtures") {
      let p = "/league_fixtures?league_id=" + encodeURIComponent(league_id) + "&lang=" + lang;
      if (season) p += "&season=" + encodeURIComponent(season);
      if (week) p += "&week=" + encodeURIComponent(week);
      return json(await callAPI(p, env));
    }

    // TEAMS
    if (type === "team_matches") {
      let p = "/team_matches?team_id=" + encodeURIComponent(team_id) + "&lang=" + lang;
      if (season) p += "&season=" + encodeURIComponent(season);
      return json(await callAPI(p, env));
    }
    if (type === "team_squad") {
      let p = "/team_squad?team_id=" + encodeURIComponent(team_id) + "&lang=" + lang;
      if (season) p += "&season=" + encodeURIComponent(season);
      return json(await callAPI(p, env));
    }
    if (type === "team_standings") return json(await callAPI("/team_standings?team_id=" + encodeURIComponent(team_id) + "&lang=" + lang, env));

    // PLAYERS
    if (type === "player") return json(await callAPI("/player?player_id=" + encodeURIComponent(player_id) + "&lang=" + lang, env));
    if (type === "player_matches") {
      let p = "/player_matches?player_id=" + encodeURIComponent(player_id) + "&lang=" + lang;
      if (team_id) p += "&team_id=" + encodeURIComponent(team_id);
      if (season) p += "&season=" + encodeURIComponent(season);
      return json(await callAPI(p, env));
    }

    // SEARCH
    if (type === "team_search") return json(await callAPI("/team_search?q=" + encodeURIComponent(q) + "&lang=" + lang, env));
    if (type === "player_search") return json(await callAPI("/player_search?q=" + encodeURIComponent(q) + "&lang=" + lang, env));

    // STATS PRO DIRECT
    if (type === "stats_pro") return json(await callAPI("/match_stats_pro?match_id=" + encodeURIComponent(match_id) + "&lang=" + lang, env));

    return json({ success: false, message: "Unknown type: " + type }, 400);
  } catch (e) {
    return json({ success: false, message: "Proxy error: " + e.message }, 500);
  }
}
