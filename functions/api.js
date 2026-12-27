// functions/api.js - Daniel Livescore proxy - v9
const UPSTREAM="https://live-football-api.com/api/v1";
const inflight=new Map();
function json(data,status=200,ttl=0){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, OPTIONS","Cache-Control":ttl>0?"public, max-age="+ttl+", s-maxage="+ttl:"no-store","x-cached-at":String(Date.now())}});}
async function callAPI(path,env,ms=9000){
  const key=env.LIVE_FOOTBALL_API_KEY||env.API_KEY||"";
  if(!key)return{success:false,message:"Missing API key"};
  for(let attempt=0;attempt<2;attempt++){
    const c=new AbortController(),to=setTimeout(()=>c.abort(),ms);
    try{
      const r=await fetch(UPSTREAM+path+(path.includes("?")?"&":"?")+"api_key="+encodeURIComponent(key),{headers:{Accept:"application/json"},signal:c.signal});
      const j=await r.json().catch(()=>null);
      if(j)return j;
      if(attempt===1)return{success:false,message:"Bad JSON from upstream"};
    }catch(e){
      if(attempt===1)return{success:false,message:"Upstream timeout: "+e.message};
    }finally{clearTimeout(to);}
  }
}
function isFinished(st){if(!st)return false;const s=String(typeof st==="string"?st:((st.status||"")+" "+(st.state||"")+" "+(st.display||""))).toLowerCase();return s.includes("finished")||s.includes("postgame")||s.includes("full")||/(^|\s)(ft|ms|aet|pen)(\s|$)/.test(s);}
function normalizeMatch(m){
  if(!m)return m;
  if(typeof m.status==="string"){const low=m.status.toLowerCase();m.status={status:m.status,display:m.status,is_live:["live","inplay","1h","2h","ht"].includes(low)};}
  const st=m.status;
  if(st&&typeof st==="object"){
    if(isFinished(st))st.is_live=false;
    const s=String(st.status||st.state||"").toLowerCase();
    if(s.includes("notstart")||s.includes("sched")||s==="ns")st.is_live=false;
    if(st.minute==null&&st.display){const mm=String(st.display).match(/(\d{1,3})/);if(mm&&st.is_live)st.minute=mm[1];}
  }
  const live=st&&st.is_live===true,fin=isFinished(st);
  for(const side of["home","away"])if(m[side]){
    if(m[side].score==null||m[side].score==="")m[side].score=(live||fin)?0:null;
    else m[side].score=Number(m[side].score);
  }
  return m;
}
function normalizeList(j){if(j&&j.success&&j.data&&Array.isArray(j.data.matches))j.data.matches=j.data.matches.map(normalizeMatch);return j;}
function groupsFromApi(j){const d=(j&&j.data)||{};let g=[];
  for(const k of["standings","live_standings","home_standings","away_standings"])if(Array.isArray(d[k])&&d[k].some(x=>x&&x.table&&x.table.length)){g=d[k];break;}
  if(!g.length&&Array.isArray(d.table))g=[{title:"Standings",table:d.table}];
  return g.filter(x=>x&&x.table&&x.table.length);}
function buildTable(f){
  try{
    let arr=[];
    if(f&&f.data){
      if(Array.isArray(f.data.weeks))f.data.weeks.forEach(w=>{if(Array.isArray(w.matches))arr=arr.concat(w.matches);});
      else arr=f.data.fixtures||f.data.matches||[];
    }
    if(!arr.length)return null;
    const map=new Map();let has=false;
    for(const m of arr){
      if(!m.home||!m.away||m.home.score==null||m.away.score==null||m.home.score===""||m.away.score==="")continue;
      if(!isFinished(m.status))continue;
      const hs=+m.home.score,as=+m.away.score;
      if(isNaN(hs)||isNaN(as))continue;
      has=true;
      for(const t of[m.home,m.away])if(!map.has(String(t.id)))map.set(String(t.id),{rank:0,team:{id:t.id,name:t.name,logo:t.logo},played:0,won:0,drawn:0,lost:0,goals_for:0,goals_against:0,goal_diff:0,points:0,form:"",_f:[]});
      const H=map.get(String(m.home.id)),A=map.get(String(m.away.id));
      H.played++;A.played++;H.goals_for+=hs;H.goals_against+=as;A.goals_for+=as;A.goals_against+=hs;
      if(hs>as){H.won++;H.points+=3;H._f.push("W");A.lost++;A._f.push("L");}
      else if(hs<as){A.won++;A.points+=3;A._f.push("W");H.lost++;H._f.push("L");}
      else{H.drawn++;A.drawn++;H.points++;A.points++;H._f.push("D");A._f.push("D");}
    }
    if(!has||!map.size)return null;
    const rows=[...map.values()].sort((x,y)=>y.points-x.points||(y.goals_for-y.goals_against)-(x.goals_for-x.goals_against)||y.goals_for-x.goals_for);
    rows.forEach((r,i)=>{r.rank=i+1;r.goal_diff=r.goals_for-r.goals_against;r.form=r._f.slice(-5).join("");delete r._f;});
    return{success:true,data:{standings:[{title:"Standings",table:rows}],built_from_fixtures:true}};
  }catch{return null;}
}
function makeResp(text,ttl){return new Response(text,{headers:{"Content-Type":"application/json","Access-Control-Allow-Origin":"*","Cache-Control":ttl>0?"public, max-age="+ttl+", s-maxage="+ttl:"no-store","x-cached-at":String(Date.now())}});}
async function cached(request,waitUntil,ttl,fetcher){
  const url=new URL(request.url);url.searchParams.delete("_t");
  const keyReq=new Request(url.toString()),cache=caches.default,k=url.toString();
  const hit=await cache.match(keyReq);
  if(hit&&(Date.now()-Number(hit.headers.get("x-cached-at")||0))/1000<ttl)return hit;
  if(!inflight.has(k))inflight.set(k,(async()=>{
    const fresh=await fetcher(),text=await fresh.text();
    let ok=false;try{const p=JSON.parse(text);ok=p.success===true&&!(p.data&&Array.isArray(p.data.standings)&&!p.data.standings.length);}catch{}
    if(ok){try{waitUntil(cache.put(keyReq,makeResp(text,ttl)));}catch{}}
    else if(hit)return{ text:await hit.clone().text(), ok:true };
    return{ text:text, ok:ok };
  })());
  try{const r=await inflight.get(k);return makeResp(r.text,r.ok?ttl:0);}finally{inflight.delete(k);}
}
export async function onRequest(context){
  const{request,env}=context;
  const waitUntil=context.waitUntil?context.waitUntil.bind(context):p=>{p.catch(()=>{});};
  if(request.method==="OPTIONS")return json({ok:true});
  const url=new URL(request.url),enc=encodeURIComponent;
  const type=url.searchParams.get("type")||"matches";
  const date=url.searchParams.get("date")||new Date().toISOString().slice(0,10);
  const match_id=url.searchParams.get("match_id")||url.searchParams.get("id")||"";
  const league_id=url.searchParams.get("league_id")||"";
  const team_id=url.searchParams.get("team_id")||"";
  const player_id=url.searchParams.get("player_id")||"";
  const referee_id=url.searchParams.get("referee_id")||"";
  const season=url.searchParams.get("season")||"",week=url.searchParams.get("week")||"";
  const q=url.searchParams.get("q")||"",lang=url.searchParams.get("lang")||"en";
  const S=season?"&season="+enc(season):"";
  try{
    if(type==="matches")return cached(request,waitUntil,20,async()=>
      json(normalizeList(await callAPI("/matches?date="+enc(date)+"&lang="+lang,env)),200,20));
    if(type==="details")return cached(request,waitUntil,15,async()=>{
      const d=await callAPI("/live_match_details?match_id="+enc(match_id)+"&lang="+lang,env,9000);
      const h=d&&d.data&&d.data.header;
      if(h){
        if(isFinished(h.status)&&h.status)h.status.is_live=false;
        const live=h.status&&h.status.is_live===true,fin=isFinished(h.status);
        if(h.home&&h.home.score==null)h.home.score=(live||fin)?0:null;
        if(h.away&&h.away.score==null)h.away.score=(live||fin)?0:null;
      }
      return json(d,200,15);
    });
    if(type==="standings")return cached(request,waitUntil,120,async()=>{
      const j=await callAPI("/league_standings?league_id="+enc(league_id)+"&lang="+lang+S,env,9000);
      if(j.success&&groupsFromApi(j).length){j.data.standings=groupsFromApi(j);return json(j,200,120);}
      if(team_id){
        const t=await callAPI("/team_standings?team_id="+enc(team_id)+"&lang="+lang,env,9000);
        if(t.success&&groupsFromApi(t).length){t.data.standings=groupsFromApi(t);return json(t,200,120);}
      }
      const f=await callAPI("/league_fixtures?league_id="+enc(league_id)+"&lang="+lang+S,env,9000);
      const built=buildTable(f);
      if(built)return json(built,200,120);
      return json({success:true,data:{standings:[]},debug:{league_id:league_id,team_id:team_id,standings_message:j.message||null}},200,0);
    });
    const routes={
      lineups:[60,"/lineups?match_id="+enc(match_id)+"&lang="+lang],
      h2h:[600,"/h2h?match_id="+enc(match_id)+"&lang="+lang],
      injuries:[300,"/injuries?match_id="+enc(match_id)+"&lang="+lang],
      officials:[600,"/officials?match_id="+enc(match_id)+"&lang="+lang],
      referee:[3600,"/referee?referee_id="+enc(referee_id)+"&lang="+lang],
      leagues:[3600,"/leagues?lang="+lang],
      fixtures:[120,"/league_fixtures?league_id="+enc(league_id)+"&lang="+lang+S+(week?"&week="+enc(week):"")],
      team_matches:[120,"/team_matches?team_id="+enc(team_id)+"&lang="+lang+S],
      team_squad:[3600,"/team_squad?team_id="+enc(team_id)+"&lang="+lang+S],
      team_standings:[120,"/team_standings?team_id="+enc(team_id)+"&lang="+lang],
      player:[3600,"/player?player_id="+enc(player_id)+"&lang="+lang],
      player_matches:[600,"/player_matches?player_id="+enc(player_id)+"&lang="+lang+(team_id?"&team_id="+enc(team_id):"")+S],
      team_search:[600,"/team_search?q="+enc(q)+"&lang="+lang],
      player_search:[600,"/player_search?q="+enc(q)+"&lang="+lang]
    };
    if(routes[type]){const[ttl,path]=routes[type];
      return cached(request,waitUntil,ttl,async()=>json(normalizeList(await callAPI(path,env)),200,ttl));}
    return json({success:false,message:"Unknown type: "+type},400);
  }catch(e){return json({success:false,message:"Proxy error: "+e.message},500);}
}
