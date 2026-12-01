export async function onRequest(context) {
  const API_KEY = context.env.API_KEY;
  const BASE = "https://live-football-api.com/api/v1";
  const url = new URL(context.request.url);
  const type = url.searchParams.get("type");
  const date = url.searchParams.get("date") || "2026-12-01";
  const match_id = url.searchParams.get("match_id");
  const league_id = url.searchParams.get("league_id");

  let apiUrl = "";
  if (type === "matches") apiUrl = `${BASE}/matches?api_key=${API_KEY}&date=${date}&lang=en`;
  else if (type === "standings") apiUrl = `${BASE}/league_standings?api_key=${API_KEY}&league_id=${league_id}&lang=en`;
  else if (type === "details") apiUrl = `${BASE}/live_match_details?api_key=${API_KEY}&match_id=${match_id}&lang=en`;
  else if (type === "lineups") apiUrl = `${BASE}/lineups?api_key=${API_KEY}&match_id=${match_id}&lang=en`;
  else if (type === "h2h") apiUrl = `${BASE}/h2h?api_key=${API_KEY}&match_id=${match_id}&lang=en`;
  else return new Response(JSON.stringify({ success: false, message: "Invalid type" }), { status: 400 });

  const r = await fetch(apiUrl);
  const data = await r.json();
  return new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
  });
}
