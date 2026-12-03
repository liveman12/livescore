export async function onRequest(context) {
  const API_KEY = context.env.API_KEY;
  const BASE = "https://live-football-api.com/api/v1";
  const url = new URL(context.request.url);
  const type = url.searchParams.get("type");
  // FIX: Use TODAY if no date, not hard-coded 2026-12-03
  const todayStr = new Date().toISOString().slice(0,10);
  const date = url.searchParams.get("date") || todayStr;
  const match_id = url.searchParams.get("match_id");
  const league_id = url.searchParams.get("league_id");
  const team_id = url.searchParams.get("team_id");
  const player_id = url.searchParams.get("player_id");
  const referee_id = url.searchParams.get("referee_id");
  const q = url.searchParams.get("q") || "";
  const season = url.searchParams.get("season") || "";
  const week = url.searchParams.get("week") || "";
  const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };

  // FIX: Handle CORS preflight
  if (context.request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }

  if (!API_KEY) return new Response(JSON.stringify({ success:false, message:"API_KEY missing in Cloudflare env - go to Settings > Variables" }), { status:500, headers });

  let apiUrl = ""; let cacheSeconds = 60;
  if(type==="matches"){ apiUrl=`${BASE}/matches?api_key=${API_KEY}&date=${date}&lang=en`; cacheSeconds=30; }
  else if(type==="leagues"){ apiUrl=`${BASE}/leagues?api_key=${API_KEY}&lang=en`; cacheSeconds=3600; }
  else if(type==="standings"){ apiUrl=`${BASE}/league_standings?api_key=${API_KEY}&league_id=${league_id}&lang=en${season?`&season=${season}`:""}`; cacheSeconds=300; }
  else if(type==="fixtures"){ apiUrl=`${BASE}/league_fixtures?api_key=${API_KEY}&league_id=${league_id}&lang=en${season?`&season=${season}`:""}${week?`&week=${week}`:""}`; cacheSeconds=300; }
  else if(type==="details"){ apiUrl=`${BASE}/live_match_details?api_key=${API_KEY}&match_id=${match_id}&lang=en`; cacheSeconds=20; }
  else if(type==="stats_pro"){ apiUrl=`${BASE}/match_stats_pro?api_key=${API_KEY}&match_id=${match_id}&lang=en`; cacheSeconds=60; }
  else if(type==="lineups"){ apiUrl=`${BASE}/lineups?api_key=${API_KEY}&match_id=${match_id}&lang=en`; cacheSeconds=120; }
  else if(type==="h2h"){ apiUrl=`${BASE}/h2h?api_key=${API_KEY}&match_id=${match_id}&lang=en`; cacheSeconds=3600; }
  else if(type==="injuries"){ apiUrl=`${BASE}/injuries?api_key=${API_KEY}&match_id=${match_id}&lang=en`; cacheSeconds=600; }
  else if(type==="officials"){ apiUrl=`${BASE}/officials?api_key=${API_KEY}&match_id=${match_id}&lang=en`; cacheSeconds=3600; }
  else if(type==="referee"){ apiUrl=`${BASE}/referee?api_key=${API_KEY}&referee_id=${referee_id}&lang=en`; cacheSeconds=3600; }
  // FIX: scorers - docs has no /top_scorers, return empty gracefully instead of 404 breaking frontend
  else if(type==="scorers"){ return new Response(JSON.stringify({ success:true, data:{ scorers:[] }, note:"Top scorers not in docs - using standings only" }), { headers }); }
  else if(type==="team_matches"){ apiUrl=`${BASE}/team_matches?api_key=${API_KEY}&team_id=${team_id}&lang=en${season?`&season=${season}`:""}`; cacheSeconds=300; }
  else if(type==="team_squad"){ apiUrl=`${BASE}/team_squad?api_key=${API_KEY}&team_id=${team_id}&lang=en${season?`&season=${season}`:""}`; cacheSeconds=3600; }
  else if(type==="team_standings"){ apiUrl=`${BASE}/team_standings?api_key=${API_KEY}&team_id=${team_id}&lang=en`; cacheSeconds=300; }
  else if(type==="team_search"){ apiUrl=`${BASE}/team_search?api_key=${API_KEY}&q=${encodeURIComponent(q)}&lang=en`; cacheSeconds=3600; }
  else if(type==="player"){ apiUrl=`${BASE}/player?api_key=${API_KEY}&player_id=${player_id}&lang=en`; cacheSeconds=3600; }
  else if(type==="player_matches"){ apiUrl=`${BASE}/player_matches?api_key=${API_KEY}&player_id=${player_id}&lang=en${team_id?`&team_id=${team_id}`:""}${season?`&season=${season}`:""}`; cacheSeconds=600; }
  else if(type==="player_search"){ apiUrl=`${BASE}/player_search?api_key=${API_KEY}&q=${encodeURIComponent(q)}&lang=en`; cacheSeconds=3600; }
  else if(type==="commentary"){ return new Response(JSON.stringify({ success:true, data:{ commentary:[] }, note:"Commentary not in docs - using events from details" }), { headers }); }
  else return new Response(JSON.stringify({success:false,message:"Invalid type: "+type}),{status:400,headers});

  if(["details","lineups","h2h","officials","injuries","stats_pro"].includes(type) && !match_id) return new Response(JSON.stringify({success:false,message:"match_id missing"}),{status:400,headers});
  if(["standings","fixtures"].includes(type) && !league_id) return new Response(JSON.stringify({success:false,message:"league_id missing"}),{status:400,headers});
  if(["team_matches","team_squad","team_standings"].includes(type) && !team_id) return new Response(JSON.stringify({success:false,message:"team_id missing"}),{status:400,headers});
  if(["player","player_matches"].includes(type) && !player_id) return new Response(JSON.stringify({success:false,message:"player_id missing"}),{status:400,headers});
  if(type==="referee" && !referee_id) return new Response(JSON.stringify({success:false,message:"referee_id missing"}),{status:400,headers});
  if(["team_search","player_search"].includes(type) && !q) return new Response(JSON.stringify({success:false,message:"q missing"}),{status:400,headers});

  const cacheKey = new Request(url.toString(), context.request);
  const cache = caches.default;
  let cachedRes = await cache.match(cacheKey);
  if(cachedRes) return new Response(cachedRes.body, {headers: cachedRes.headers});

  try{
    const r = await fetch(apiUrl);
    const text = await r.text();
    let data; try{ data=JSON.parse(text); }catch{ data={success:false,message:"Bad JSON from API",raw:text.substring(0,300)}; }

    // FIX: stats_pro - if 403 / no advanced data, don't charge / don't break frontend
    if(type==="stats_pro" && !data.success){
      return new Response(JSON.stringify({ success:false, message:data.message||"Pro Stats not available for this match/plan", data:{ has_advanced_data:false } }), { headers });
    }
    // FIX: Don't cache errors - so retry go work, and don't cache 403/429
    if(!data.success) return new Response(JSON.stringify(data),{headers});

    // FIX: Don't convert null score to 0 - pass through as API gives am, frontend go handle VS
    // (No change needed here, just don't touch scores)

    let res = new Response(JSON.stringify(data), {headers:{...headers,"Cache-Control":`public, max-age=${cacheSeconds}, stale-while-revalidate=60`}});
    context.waitUntil(cache.put(cacheKey, res.clone()));
    return res;
  }catch(e){ return new Response(JSON.stringify({success:false,message:"Fetch failed: "+e.message}),{status:500,headers}); }
}
