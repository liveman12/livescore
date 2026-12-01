// api.js - Backend to hide your API KEY
// Put your Live Football API key here, NOT in index.html
const API_KEY = "YOUR_KEY";
const BASE = "https://live-football-api.com/api/v1";

export default async function handler(req, res) {
  // Allow your website to call this file
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET");

  const { type, date, match_id, league_id } = req.query;

  let url = "";
  if (type === "matches") {
    url = `${BASE}/matches?api_key=${API_KEY}&date=${date || "2026-12-01"}&lang=en`;
  } else if (type === "standings") {
    url = `${BASE}/league_standings?api_key=${API_KEY}&league_id=${league_id}&lang=en`;
  } else if (type === "details") {
    url = `${BASE}/live_match_details?api_key=${API_KEY}&match_id=${match_id}&lang=en`;
  } else if (type === "lineups") {
    url = `${BASE}/lineups?api_key=${API_KEY}&match_id=${match_id}&lang=en`;
  } else if (type === "h2h") {
    url = `${BASE}/h2h?api_key=${API_KEY}&match_id=${match_id}&lang=en`;
  } else {
    return res.status(400).json({ success: false, message: "Invalid type" });
  }

  try {
    const r = await fetch(url);
    const data = await r.json();
    return res.status(200).json(data);
  } catch (e) {
    return res.status(500).json({ success: false, message: "Server error: " + e.message });
  }
}
