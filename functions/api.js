export async function onRequest(context) {
  const API_KEY = context.env.API_KEY;
  const BASE = "https://live-football-api.com/api/v1";
  const url = new URL(context.request.url);
  const type = url.searchParams.get("type");
  const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Cache-Control": "no-store" };

  if (context.request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (!API_KEY) return new Response(JSON.stringify({ success:false, message:"API_KEY missing in Cloudflare env" }), { status:500, headers });

  // Lagos date, no be UTC
  const todayStr = new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const date = url.searchParams.get("date") || todayStr;
  const match_id = url.searchParams.get("match_id") || "";
  const league_id = url.searchParams.get("league_id") || "";
  const team_id = url.searchParams.get("team_id") || "";
  const player_id = url.searchParams.get("player_id") || "";
  const referee_id = url.searchParams.get("referee_id") || "";
  const q = url.searchParams.get("q") || "";
  const season = url.searchParams.get("season") || "";
  const week = url.searchParams.get("week") || "";
  const lang = url.searchParams.get("lang") || "en";

  let apiUrl = ""; let cacheSeconds = 60;
  if(type==="matches"){ apiUrl=`${BASE}/matches?api_key=${API_KEY}&date=${date}&lang=${lang}`; cacheSeconds=30; }
  else if(type==="leagues"){ apiUrl=`${BASE}/leagues?api_key=${API_KEY}&lang=${lang}`; cacheSeconds=3600; }
  else if(type==="standings"){ apiUrl=`${BASE}/league_standings?api_key=${API_KEY}&league_id=${league_id}&lang=${lang}${season?`&season=${encodeURIComponent(season)}`:""}`; cacheSeconds=300; }
  else if(type==="fixtures"){ apiUrl=`${BASE}/league_fixtures?api_key=${API_KEY}&league_id=${league_id}&lang=${lang}${season?`&season=${encodeURIComponent(season)}`:""}${week?`&week=${encodeURIComponent(week)}`:""}`; cacheSeconds=300; }
  else if(type==="details"){ apiUrl=`${BASE}/live_match_details?api_key=${API_KEY}&match_id=${match_id}&lang=${lang}`; cacheSeconds=20; }
  else if(type==="stats_pro"){ apiUrl=`${BASE}/match_stats_pro?api_key=${API_KEY}&match_id=${match_id}&lang=${lang}`; cacheSeconds=60; }
  else if(type==="lineups"){ apiUrl=`${BASE}/lineups?api_key=${API_KEY}&match_id=${match_id}&lang=${lang}`; cacheSeconds=120; }
  else if(type==="h2h"){ apiUrl=`${BASE}/h2h?api_key=${API_KEY}&match_id=${match_id}&lang=${lang}`; cacheSeconds=3600; }
  else if(type==="injuries"){ apiUrl=`${BASE}/injuries?api_key=${API_KEY}&match_id=${match_id}&lang=${lang}`; cacheSeconds=600; }
  else if(type==="officials"){ apiUrl=`${BASE}/officials?api_key=${API_KEY}&match_id=${match_id}&lang=${lang}`; cacheSeconds=3600; }
  else if(type==="referee"){ apiUrl=`${BASE}/referee?api_key=${API_KEY}&referee_id=${referee_id}&lang=${lang}`; cacheSeconds=3600; }
  else if(type==="scorers"){ return new Response(JSON.stringify({ success:true, data:{ scorers:[] }, note:"Top scorers not in docs" }), { headers }); }
  else if(type==="team_matches"){ apiUrl=`${BASE}/team_matches?api_key=${API_KEY}&team_id=${team_id}&lang=${lang}${season?`&season=${encodeURIComponent(season)}`:""}`; cacheSeconds=300; }
  else if(type==="team_squad"){ apiUrl=`${BASE}/team_squad?api_key=${API_KEY}&team_id=${team_id}&lang=${lang}${season?`&season=${encodeURIComponent(season)}`:""}`; cacheSeconds=3600; }
  else if(type==="team_standings"){ apiUrl=`${BASE}/team_standings?api_key=${API_KEY}&team_id=${team_id}&lang=${lang}`; cacheSeconds=300; }
  else if(type==="team_search"){ apiUrl=`${BASE}/team_search?api_key=${API_KEY}&q=${encodeURIComponent(q)}&lang=${lang}`; cacheSeconds=3600; }
  else if(type==="player"){ apiUrl=`${BASE}/player?api_key=${API_KEY}&player_id=${player_id}&lang=${lang}`; cacheSeconds=3600; }
  else if(type==="player_matches"){ apiUrl=`${BASE}/player_matches?api_key=${API_KEY}&player_id=${player_id}&lang=${lang}${team_id?`&team_id=${team_id}`:""}${season?`&season=${encodeURIComponent(season)}`:""}`; cacheSeconds=600; }
  else if(type==="player_search"){ apiUrl=`${BASE}/player_search?api_key=${API_KEY}&q=${encodeURIComponent(q)}&lang=${lang}`; cacheSeconds=3600; }
  else if(type==="commentary"){ return new Response(JSON.stringify({ success:true, data:{ commentary:[] }, note:"Commentary not in docs - using events from details" }), { headers }); }
  else return new Response(JSON.stringify({success:false,message:"Invalid type: "+type}),{status:400,headers});

  if(["details","lineups","h2h","officials","injuries","stats_pro"].includes(type) && !match_id) return new Response(JSON.stringify({success:false,message:"match_id missing"}),{status:400,headers});
  if(["standings","fixtures"].includes(type) && !league_id) return new Response(JSON.stringify({success:false,message:"league_id missing"}),{status:400,headers});
  if(["team_matches","team_squad","team_standings"].includes(type) && !team_id) return new Response(JSON.stringify({success:false,message:"team_id missing"}),{status:400,headers});
  if(["player","player_matches"].includes(type) && !player_id) return new Response(JSON.stringify({success:false,message:"player_id missing"}),{status:400,headers});
  if(type==="referee" && !referee_id) return new Response(JSON.stringify({success:false,message:"referee_id missing"}),{status:400,headers});
  if(["team_search","player_search"].includes(type) && !q) return new Response(JSON.stringify({success:false,message:"q missing"}),{status:400,headers});

  // FASTEST: clean cache key - only type + real params, no random stuff, no api_key
  const clean = new URL(url.origin + url.pathname);
  clean.searchParams.set("type", type);
  if(date) clean.searchParams.set("date", date);
  if(match_id) clean.searchParams.set("match_id", match_id);
  if(league_id) clean.searchParams.set("league_id", league_id);
  if(team_id) clean.searchParams.set("team_id", team_id);
  if(player_id) clean.searchParams.set("player_id", player_id);
  if(referee_id) clean.searchParams.set("referee_id", referee_id);
  if(q) clean.searchParams.set("q", q);
  if(season) clean.searchParams.set("season", season);
  if(week) clean.searchParams.set("week", week);
  clean.searchParams.set("lang", lang);

  const cacheKey = new Request(clean.toString(), { method:"GET" });
  const cache = caches.default;
  let cachedRes = await cache.match(cacheKey);
  if(cachedRes) return new Response(cachedRes.body, { headers: cachedRes.headers });

  const controller = new AbortController();
  const timeout = setTimeout(()=>controller.abort(), 8000);
  try{
    const r = await fetch(apiUrl, { signal: controller.signal, cf: { cacheTtl: cacheSeconds, cacheEverything: true } });
    clearTimeout(timeout);
    const text = await r.text();
    let data; try{ data=JSON.parse(text); }catch{ data={success:false,message:"Bad JSON from API",raw:text.substring(0,300)}; }

    if(r.status===429){
      return new Response(JSON.stringify({success:false,message:"Rate limit - wait and retry",retry_after:r.headers.get("Retry-After")||"5"}), { status:429, headers:{...headers,"Retry-After": r.headers.get("Retry-After")||"5"} });
    }
    if(type==="stats_pro" && !data.success){
      return new Response(JSON.stringify({ success:false, message:data.message||"Pro Stats not available", data:{ has_advanced_data:false } }), { headers });
    }
    if(!data.success) return new Response(JSON.stringify(data),{headers});

    // SMART TTL - after we see data, we know if na live or finished
    let ttl = cacheSeconds;
    if(type==="matches"){
      if(date < todayStr) ttl = 3600; // past: 1hr, no burn
      else if(date > todayStr) ttl = 300; // future: 5mins
      else {
        const ms = data?.data?.matches || [];
        ttl = ms.some(m => m?.status?.is_live) ? 20 : 60; // today live 20s, else 60s
      }
    }
    if(type==="details"){
      const st = data?.data?.header?.status || {};
      if(st.is_live) ttl = 20;
      else {
        const s = String(st.state || st.status || "").toLowerCase();
        ttl = (s.includes("post") || s.includes("finish") || s.includes("full")) ? 3600 : 60;
      }
    }
    if(type==="standings"){
      ttl = (data?.data?.live_standings?.length) ? 20 : 300;
    }

    // FASTEST: stale-while-revalidate - user get instant old score, background go update
    let resHeaders = { ...headers, "Cache-Control":`public, max-age=${ttl}, stale-while-revalidate=60, stale-if-error=300` };
    let res = new Response(JSON.stringify(data), { headers: resHeaders });
    context.waitUntil(cache.put(cacheKey, res.clone()));
    return res;
  }catch(e){
    clearTimeout(timeout);
    // If API fail, serve stale cache if e dey - never blank
    if(cachedRes) return new Response(cachedRes.body, { headers: cachedRes.headers });
    const msg = e.name==="AbortError" ? "API timeout - try again" : "Fetch failed: "+e.message;
    return new Response(JSON.stringify({success:false,message:msg}),{status:500,headers});
  }
}
