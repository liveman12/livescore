export async function onRequest(context) {
  const API_KEY = context.env.API_KEY;
  const BASE = "https://live-football-api.com/api/v1";
  const url = new URL(context.request.url);
  const type = url.searchParams.get("type");
  const date = url.searchParams.get("date") || "2026-12-01";
  const match_id = url.searchParams.get("match_id");
  const league_id = url.searchParams.get("league_id");
  const season = url.searchParams.get("season") || "";
  const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };
  if (!API_KEY) {
    return new Response(JSON.stringify({ success: false, message: "API_KEY missing in Cloudflare env" }), { status: 500, headers });
  }
  let apiUrl = "";
  let cacheSeconds = 60;
  if (type === "matches") { apiUrl = `${BASE}/matches?api_key=${API_KEY}&date=${date}&lang=en`; cacheSeconds = 30; }
  else if (type === "leagues") { apiUrl = `${BASE}/leagues?api_key=${API_KEY}&lang=en`; cacheSeconds = 3600; }
  else if (type === "standings") { apiUrl = `${BASE}/league_standings?api_key=${API_KEY}&league_id=${league_id}&lang=en${season ? `&season=${season}` : ""}`; cacheSeconds = 300; }
  else if (type === "details") { apiUrl = `${BASE}/live_match_details?api_key=${API_KEY}&match_id=${match_id}&lang=en`; cacheSeconds = 20; }
  else if (type === "lineups") { apiUrl = `${BASE}/lineups?api_key=${API_KEY}&match_id=${match_id}&lang=en`; cacheSeconds = 120; }
  else if (type === "h2h") { apiUrl = `${BASE}/h2h?api_key=${API_KEY}&match_id=${match_id}&lang=en`; cacheSeconds = 3600; }
  else if (type === "commentary") { apiUrl = `${BASE}/commentary?api_key=${API_KEY}&match_id=${match_id}&lang=en`; cacheSeconds = 20; }
  else if (type === "officials") { apiUrl = `${BASE}/officials?api_key=${API_KEY}&match_id=${match_id}&lang=en`; cacheSeconds = 3600; }
  else if (type === "scorers") { apiUrl = `${BASE}/top_scorers?api_key=${API_KEY}&league_id=${league_id}&lang=en${season ? `&season=${season}` : ""}`; cacheSeconds = 300; }
  else return new Response(JSON.stringify({ success: false, message: "Invalid type: " + type }), { status: 400, headers });
  if ((type === "details" || type === "lineups" || type === "h2h" || type === "commentary" || type === "officials") && !match_id) {
    return new Response(JSON.stringify({ success: false, message: "match_id missing" }), { status: 400, headers });
  }
  if ((type === "standings" || type === "scorers") && !league_id) {
    return new Response(JSON.stringify({ success: false, message: "league_id missing" }), { status: 400, headers });
  }
  const cacheKey = new Request(url.toString(), context.request);
  const cache = caches.default;
  let cachedRes = await cache.match(cacheKey);
  if (cachedRes) {
    let h = new Headers(cachedRes.headers);
    h.set("X-Cache", "HIT");
    return new Response(cachedRes.body, { headers: h });
  }
  try {
    const r = await fetch(apiUrl);
    const text = await r.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { success: false, message: "Bad JSON from API", raw: text.substring(0, 300) }; }
    if (type === "commentary" && !data.success) {
      return new Response(JSON.stringify({ success: true, data: { commentary: [] }, note: "Commentary not available for this match/plan, using events instead" }), { headers });
    }
    if (!data.success) {
      return new Response(JSON.stringify(data), { headers });
    }
    let resHeaders = { ...headers, "Cache-Control": `public, max-age=${cacheSeconds}, stale-while-revalidate=60`, "X-Cache": "MISS" };
    let res = new Response(JSON.stringify(data), { headers: resHeaders });
    context.waitUntil(cache.put(cacheKey, res.clone()));
    return res;
  } catch (e) {
    return new Response(JSON.stringify({ success: false, message: "Fetch failed: " + e.message }), { status: 500, headers });
  }
}
