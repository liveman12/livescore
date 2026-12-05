// functions/api.js - Daniel Livescore proxy
// Proxies to live-football-api.com, merges details + stats_pro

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
  const sep = path.includes("?") ? "&" : "?";
  const url = UPSTREAM + path + sep + "api_key=" + encodeURIComponent(key);
  const r = await fetch(url, { headers: { "Accept": "application/json" } });
  const t = await r.text();
  try { return JSON.parse(t); } catch (e) { return { success: false, message: "Bad JSON from upstream", raw: t.slice(0, 500) }; }
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === "OPTIONS") return json({ ok: true });
  const url = new URL(request.url);
  const type = url.searchParams.get("type") || "matches";
  const date = url.searchParams.get("date") || "";
  const match_id = url.searchParams.get("match_id") || url.searchParams.get("id") || "";
  const league_id = url.searchParams.get("league_id") || "";
  const team_id = url.searchParams.get("team_id") || "";
  const player_id = url.searchParams.get("player_id") || "";
  const referee_id = url.searchParams.get("referee_id") || "";
  const q = url.searchParams.get("q") || url.searchParams.get("query") || "";

  try {
    // LIVE SCORES
    if (type === "matches") {
      const j = await callAPI("/matches?date=" + encodeURIComponent(date) + "&lang=en", env);
      return json(j);
    }

    // MATCH DETAILS + PRO STATS MERGE - THIS FIXES STATS + SUMMARY
    if (type === "details") {
      const d1 = await callAPI("/live_match_details?match_id=" + encodeURIComponent(match_id), env);
      let statsPro = null;
      try {
        const sp = await callAPI("/match_stats_pro?match_id=" + encodeURIComponent(match_id), env);
        if (sp && sp.success) statsPro = sp.data || sp;
      } catch (e) {}
      if (d1 && d1.data) {
        d1.data.stats_pro = statsPro;
        if ((!d1.data.stats || !d1.data.stats.length) && statsPro) {
          d1.data.stats = statsPro.stats || statsPro.statistics || statsPro.match_stats || [];
        }
        // If events empty but stats_pro has events, copy them
        if ((!d1.data.events || !d1.data.events.length) && statsPro && statsPro.events) {
          d1.data.events = statsPro.events;
        }
      }
      return json(d1);
    }

    if (type === "lineups") return json(await callAPI("/lineups?match_id=" + encodeURIComponent(match_id), env));
    if (type === "h2h") return json(await callAPI("/h2h?match_id=" + encodeURIComponent(match_id), env));
    if (type === "injuries") return json(await callAPI("/injuries?match_id=" + encodeURIComponent(match_id), env));
    if (type === "officials") return json(await callAPI("/officials?match_id=" + encodeURIComponent(match_id), env));
    if (type === "referee") return json(await callAPI("/referee?referee_id=" + encodeURIComponent(referee_id), env));

    // LEAGUES
    if (type === "leagues") return json(await callAPI("/leagues", env));
    if (type === "standings") return json(await callAPI("/league_standings?league_id=" + encodeURIComponent(league_id), env));
    if (type === "fixtures") return json(await callAPI("/league_fixtures?league_id=" + encodeURIComponent(league_id), env));

    // TEAMS
    if (type === "team_matches") return json(await callAPI("/team_matches?team_id=" + encodeURIComponent(team_id), env));
    if (type === "team_squad") return json(await callAPI("/team_squad?team_id=" + encodeURIComponent(team_id), env));
    if (type === "team_standings") return json(await callAPI("/team_standings?team_id=" + encodeURIComponent(team_id), env));

    // PLAYERS
    if (type === "player") return json(await callAPI("/player?player_id=" + encodeURIComponent(player_id), env));
    if (type === "player_matches") return json(await callAPI("/player_matches?player_id=" + encodeURIComponent(player_id), env));

    // SEARCH
    if (type === "team_search") return json(await callAPI("/team_search?q=" + encodeURIComponent(q), env));
    if (type === "player_search") return json(await callAPI("/player_search?q=" + encodeURIComponent(q), env));

    // STATS PRO DIRECT (optional)
    if (type === "stats_pro") return json(await callAPI("/match_stats_pro?match_id=" + encodeURIComponent(match_id), env));

    return json({ success: false, message: "Unknown type: " + type }, 400);
  } catch (e) {
    return json({ success: false, message: "Proxy error: " + e.message }, 500);
  }
}
