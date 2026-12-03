export async function onRequest(context) {
  const API_KEY = context.env.API_KEY;
  const BASE = "https://live-football-api.com/api/v1";
  const url = new URL(context.request.url);
  const type = url.searchParams.get("type");
  const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Cache-Control": "no-store" };

  if (context.request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (!API_KEY) return new Response(JSON.stringify({ success:false, message:"API_KEY missing in Cloudflare env" }), { status:500, headers });

  // FIX: Lagos date, no be UTC — 00:00-01:00 for Lagos no go show yesterday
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

  // FASTER: cache key na only type + params, no be full URL with random stuff
  const cacheKey = new Request(url.toString(), { method:"GET" });
  const cache = caches.default;
  let cachedRes = await cache.match(cacheKey);
  if(cachedRes) return new Response(cachedRes.body, { headers: cachedRes.headers });

  // FASTER: 8s timeout, no hang forever
  const controller = new AbortController();
  const timeout = setTimeout(()=>controller.abort(), 8000);
  try{
    const r = await fetch(apiUrl, { signal: controller.signal, cf: { cacheTtl: cacheSeconds, cacheEverything: true } });
    clearTimeout(timeout);
    const text = await r.text();
    let data; try{ data=JSON.parse(text); }catch{ data={success:false,message:"Bad JSON from API",raw:text.substring(0,300)}; }

    // 429: pass Retry-After, no cache, no burn
    if(r.status===429){
      return new Response(JSON.stringify({success:false,message:"Rate limit - wait and retry",retry_after:r.headers.get("Retry-After")||"5"}), { status:429, headers:{...headers,"Retry-After": r.headers.get("Retry-After")||"5"} });
    }
    if(type==="stats_pro" && !data.success){
      return new Response(JSON.stringify({ success:false, message:data.message||"Pro Stats not available", data:{ has_advanced_data:false } }), { headers });
    }
    // No cache errors - retry go work
    if(!data.success) return new Response(JSON.stringify(data),{headers});

    // No touch scores - pass through as API give am, frontend go handle VS / null
    let resHeaders = { ...headers, "Cache-Control":`public, max-age=${cacheSeconds}, stale-while-revalidate=60` };
    let res = new Response(JSON.stringify(data), { headers: resHeaders });
    context.waitUntil(cache.put(cacheKey, res.clone()));
    return res;
  }catch(e){
    clearTimeout(timeout);
    const msg = e.name==="AbortError" ? "API timeout - try again" : "Fetch failed: "+e.message;
    return new Response(JSON.stringify({success:false,message:msg}),{status:500,headers});
  }
}
