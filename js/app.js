/* IB Revision — one shared app. All subject content lives in data/<subject>/*.json.
   Adding a subject = add its folder + an entry in data/subjects.json, then run build.ps1. */
"use strict";

/* ---------- data loading ---------- */
const BUNDLE = window.REV_BUNDLE || {};
async function getData(path){
  if (BUNDLE[path]) return BUNDLE[path];
  const r = await fetch("data/" + path, {cache:"no-cache"});
  if (!r.ok) throw new Error("Missing data file: data/" + path);
  return r.json();
}
const DB = {subjects:[], subj:{}};   // DB.subj[id] = {meta, units:[...]}
async function loadSubject(id){
  if (DB.subj[id]) return DB.subj[id];
  await MS_READY;
  const meta = await getData(id + "/subject.json");
  const units = await Promise.all((meta.units||[]).map(u => getData(id + "/" + u + ".json").then(d => ({...d, file:u}))));
  units.forEach(u => {   // give every item a stable, subject-unique id
    (u.mcq||[]).forEach((q,i)=>{ q.id = q.id || u.file+"-m"+(i+1); q.kind="mcq"; q.unit=u.file });
    (u.calc||[]).forEach((q,i)=>{ q.id = q.id || u.file+"-c"+(i+1); q.kind="calc"; q.unit=u.file });
    (u.written||[]).forEach((q,i)=>{ q.id = q.id || u.file+"-w"+(i+1); q.unit=u.file });
  });
  injectGQ(id, units); injectPP(id, units);
  const reading = BUNDLE[id + "/reading.json"] || null;   // what to read per subtopic (optional; built by tools/make-reading.ps1)
  return DB.subj[id] = {meta, units, reading};
}

/* ---------- saved progress (this device only) ---------- */
const KEY = "ibRevision_v1";
let S = {subj:null, tab:{}, q:{}, w:{}, fc:{}, p1:{}, rd:{}, pp:{}};
try { Object.assign(S, JSON.parse(localStorage.getItem(KEY)) || {}); } catch(e){}
const save = () => { if (S.subj) DIRTY.add(S.subj); try { localStorage.setItem(KEY, JSON.stringify(S)); } catch(e){ if (!CLOUD) toast("Couldn't save: browser storage is full or blocked"); } cloudPush(); ghPush(); };
const qk = (subj,id) => subj + ":" + id;

/* ---------- markschemes: encrypted in the public site (build.ps1), unlocked with a key pasted once ----------
   The key syncs to your other devices through the private gist ("_me"). Locked questions carry lk:1. */
let MS_OK = !window.REV_MS; const PAPERS = {};   // PAPERS["<sid>:<paper id>"]: past papers, encrypted as whole files (questions too)
async function msUnlock(key){
  if (MS_OK) return true; if (!key || !window.crypto || !crypto.subtle) return false;
  try{
    const bin=s=>Uint8Array.from(atob(s.trim()),c=>c.charCodeAt(0));
    const ck=await crypto.subtle.importKey("raw",bin(key),"AES-CBC",false,["decrypt"]);
    const open=async s=>{ const b=bin(s); return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-CBC",iv:b.slice(0,16)},ck,b.slice(16)))); };
    const map=await open(window.REV_MS); if (window.REV_PAPERS) Object.assign(PAPERS, await open(window.REV_PAPERS));
    for (const [f,qs] of Object.entries(map)){ const w=BUNDLE[f]&&BUNDLE[f].written; if (!w) continue;
      for (const [i,x] of Object.entries(qs)) if (w[i]){ Object.assign(w[i],x); delete w[i].lk; } }
    return MS_OK=true;
  }catch(e){ return false; }
}
const MS_READY = msUnlock(S.mskey);
function msLockBox(){
  $("#fb").innerHTML=`<div class="fb"><h4>Markschemes are locked</h4>
    <p class="small mute">They're encrypted on the public site. Paste your markscheme key once and it syncs to your other devices.</p>
    <div class="row"><input id="msk" placeholder="markscheme key" autocomplete="off" style="flex:1;min-width:0;padding:9px 11px;border-radius:9px;border:1px solid var(--ring);background:var(--bg);color:var(--ink)"><button class="btn sm" id="msgo">unlock</button></div></div>`;
  $("#msgo").onclick=async()=>{ const k=$("#msk").value.trim();
    if (await msUnlock(k)){ S.mskey=k; DIRTY.add("_me"); save(); toast("markschemes unlocked"); route(); } else toast("that key didn't work"); };
}
function record(subj, item, ok){
  const k = qk(subj,item.id), r = S.q[k] || {c:0,n:0};
  r.n++; if (ok) r.c++; r.last = ok ? 1 : 0; r.t = Date.now(); S.q[k] = r; bump("q");
  accLog(subj, item.unit, {q:1, qc:ok?1:0});
}
/* accuracy log: per day and unit [quiz answers, quiz correct, exam marks tried, exam marks got, saved-at].
   Started 19 Dec 2026 (S.accFrom); earlier days are estimated from each question's latest attempt (see accByDay). */
function accLog(sid, unit, f){
  const d=dayRec(), k=sid+":"+(unit||""); d.acc=d.acc||{}; const a=d.acc[k]=d.acc[k]||[0,0,0,0,0];
  a[0]+=f.q||0; a[1]+=f.qc||0; a[2]+=f.wm||0; a[3]+=f.wg||0;
  a[1]=Math.max(0,Math.min(a[1],a[0])); a[3]=Math.max(0,Math.min(a[3],a[2])); a[4]=Date.now();
  if (!S.accFrom) S.accFrom=dayKey(); d.t=Date.now(); DIRTY.add("_me");
}

/* ---------- sync: when opened from the claude.ai link, progress is kept in your Claude account ---------- */
let CLOUD = null; const DIRTY = new Set();
const tOf = v => typeof v === "number" ? Math.abs(v) : (v && v.t) || 0;
function sliceOf(sid){
  if (sid==="_me") return {day:S.day||{}, akw:S.akw||null, mskey:S.mskey||null, wt:S.wt||null, coach:S.coach||null, gq:S.gq||null, goals:S.goals||null, accFrom:S.accFrom||null};
  const p = sid + ":", pick = m => Object.fromEntries(Object.entries(m||{}).filter(([k]) => k.startsWith(p)));
  return {q: pick(S.q), w: pick(S.w), fc: pick(S.fc), rd: pick(S.rd), pp: pick(S.pp), p1: S.p1[sid] || null, rs: (S.rs||{})[sid] || 0};
}
function mergeIn(sid, R){
  if (sid==="_me"){ let ch=false; S.day=S.day||{};
    if (R.akw && (!S.akw || (R.akw.t||0)>(S.akw.t||0))){ S.akw=R.akw; ch=true; }
    if (R.wt && (!S.wt || (R.wt.t||0)>(S.wt.t||0))){ S.wt=R.wt; ch=true; }
    if (R.coach && (!S.coach || (R.coach.t||0)>(S.coach.t||0))){ S.coach=R.coach; ch=true; }
    if (R.accFrom && (!S.accFrom || R.accFrom<S.accFrom)){ S.accFrom=R.accFrom; ch=true; }
    for (const g of (R.goals||[])){ S.goals=S.goals||[]; const m=S.goals.find(x=>x.id===g.id);   // goals: newest edit wins (a deleted goal stays as del:1)
      if (!m){ S.goals.push(g); ch=true; } else if ((g.t||0)>(m.t||0)){ Object.assign(m,g); ch=true; } }
    for (const [k,l] of Object.entries(R.gq||{})){ S.gq=S.gq||{}; const mine=S.gq[k]=S.gq[k]||[];   // AI-written questions: union by id
      for (const q of l) if (!mine.some(x=>x.id===q.id)){ mine.push(q); ch=true; } }
    if (R.mskey && !S.mskey){ S.mskey=R.mskey; ch=true; msUnlock(R.mskey).then(ok=>{ if (ok) route(); }); }
    for (const [k,r] of Object.entries(R.day||{})){ const l=S.day[k]||{h:[]}; const m={...l};
    for (const f of ["q","fc","w","wm","wt","min","rd","t"]) if ((r[f]||0)>(l[f]||0)){ m[f]=r[f]; ch=true; }
    if (r.ak && (!l.ak || (r.ak.t||0)>(l.ak.t||0))){ m.ak=r.ak; ch=true; }
    if (r.acc){ m.acc={...(l.acc||{})}; for (const [uk,a] of Object.entries(r.acc)){ const b=m.acc[uk]; if (!b || (a[4]||0)>(b[4]||0)){ m.acc[uk]=a; ch=true; } } }   // per unit: the newer save wins
    if (r.plan && (!l.plan || (r.plan.at||Infinity)<(l.plan.at||Infinity) || (r.plan.at===l.plan.at && ((r.plan.ws && !l.plan.ws) || (r.plan.n||0)>(l.plan.n||0))))){ m.plan=r.plan; ch=true; }   // both devices keep the first plan made that day
    const h=[...new Set([...(l.h||[]),...(r.h||[])])]; if (h.length!==(l.h||[]).length) ch=true; m.h=h; S.day[k]=m; } return ch; }
  S.rs = S.rs || {}; const rs = Math.max(S.rs[sid]||0, R.rs||0); S.rs[sid] = rs; let changed = false;
  S.rd = S.rd || {};
  for (const m of ["q","w","fc","rd","pp"]) {
    for (const [k,v] of Object.entries(S[m])) if (k.startsWith(sid+":") && rs && tOf(v) <= rs) { delete S[m][k]; changed = true; }
    for (const [k,v] of Object.entries(R[m]||{})) { if (rs && tOf(v) <= rs) continue; if (!(k in S[m]) || tOf(v) > tOf(S[m][k])) { S[m][k] = v; changed = true; } }
  }
  if (R.p1 && (!S.p1[sid] || tOf(R.p1) > tOf(S.p1[sid]))) { S.p1[sid] = R.p1; changed = true; }
  if (DB.subj[sid]) injectPP(sid, DB.subj[sid].units);
  return changed;
}
function cloudPush(){
  if (!CLOUD) return; clearTimeout(CLOUD.timer);
  CLOUD.timer = setTimeout(async () => {
    for (const sid of [...DIRTY]) {
      DIRTY.delete(sid);
      try { await CLOUD.db.doc(`data/users/${CLOUD.id}/${sid}`).set({s: JSON.stringify(sliceOf(sid)), t: Date.now()}); }
      catch(e){ DIRTY.add(sid); console.warn("sync failed", e); }
    }
  }, 1500);
}
async function cloudInit(){
  if (!window.claude || !window.claude.use) return;
  try {
    const [db, user] = await Promise.all([window.claude.use("db"), window.claude.use("user")]);
    if (!db || !user) return;
    const id = await user.id(); if (!id) return;
    if (!DB.subjects.length) DB.subjects = (await getData("subjects.json")).subjects;
    let changed = false;
    for (const s of [...DB.subjects, {id:"_me"}]) {
      const snap = await db.doc(`data/users/${id}/${s.id}`).get();
      if (snap.exists) { try { changed = mergeIn(s.id, JSON.parse(snap.data().s || "{}")) || changed; } catch(e){} }
      DIRTY.add(s.id);
    }
    CLOUD = {db, id, timer: null};
    addEventListener("online", cloudPush); setInterval(() => { if (DIRTY.size) cloudPush(); }, 60000);
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch(e){}
    cloudPush();
    if (changed && !document.querySelector(".playhead, textarea.ans:focus, .fc")) route();
    const f = document.querySelector(".foot .where-saved"); if (f) f.textContent = "Progress syncs to your Claude account (phone and laptop).";
  } catch(e){ console.warn("sync unavailable", e); }
}
/* ---------- sync through a private GitHub gist (for the offline website) ---------- */
const GHK="ibRevision_gh", GHF="ib-revision-progress.json";
let GH=null; try{ GH=JSON.parse(localStorage.getItem(GHK)); }catch(e){}
const ghState={busy:false, last:0, err:""};
async function ghApi(path, opt={}){
  const r=await fetch("https://api.github.com"+path,{...opt,headers:{"Authorization":"Bearer "+GH.token,"Accept":"application/vnd.github+json",...(opt.body?{"Content-Type":"application/json"}:{})}});
  if(!r.ok) throw new Error(r.status===401?"key not accepted":"github "+r.status);
  return r.json();
}
function ghPack(){ const subjects={}; for (const s of DB.subjects) subjects[s.id]=sliceOf(s.id); return {v:1, at:Date.now(), subjects, me:sliceOf("_me")}; }
function ghMerge(B){ let ch=false; for (const [sid,sl] of Object.entries(B.subjects||{})) ch=mergeIn(sid,sl)||ch; if (B.me) ch=mergeIn("_me",B.me)||ch; return ch; }
async function ghFind(){
  if (GH.gist) return GH.gist;
  const list=await ghApi("/gists?per_page=100"); const g=list.find(x=>x.files&&x.files[GHF]);
  if (g) GH.gist=g.id;
  else GH.gist=(await ghApi("/gists",{method:"POST",body:JSON.stringify({description:"IB Revision progress",public:false,files:{[GHF]:{content:"{}"}}})})).id;
  localStorage.setItem(GHK,JSON.stringify(GH)); return GH.gist;
}
async function ghSync(){
  if (!GH||!GH.token||ghState.busy||!navigator.onLine) return;
  ghState.busy=true;
  try{
    if (!DB.subjects.length) DB.subjects=(await getData("subjects.json")).subjects;
    const id=await ghFind(), g=await ghApi("/gists/"+id), f=g.files[GHF];
    let remote={}; try{ remote=JSON.parse(f.truncated?await (await fetch(f.raw_url)).text():f.content||"{}"); }catch(e){}
    const changed=ghMerge(remote);
    try{ localStorage.setItem(KEY, JSON.stringify(S)); }catch(e){}
    await ghApi("/gists/"+id,{method:"PATCH",body:JSON.stringify({files:{[GHF]:{content:JSON.stringify(ghPack())}}})});
    ghState.last=Date.now(); ghState.err="";
    if (changed && !document.querySelector(".playhead, textarea.ans, .fc, .modal")) route();
  }catch(e){ ghState.err=e.message; }
  ghState.busy=false; const el=$("#syncst"); if (el) el.textContent=ghLabel();
}
let ghTimer=null; function ghPush(){ if (!GH||!GH.token) return; clearTimeout(ghTimer); ghTimer=setTimeout(ghSync, 4000); }
function ghLabel(){ if (!GH||!GH.token) return "sync off"; if (ghState.err) return "sync: "+ghState.err; if (ghState.busy) return "syncing…"; return ghState.last?"synced":"sync on"; }
addEventListener("online", ghSync); setInterval(()=>{ if (GH&&GH.token) ghSync(); }, 120000);
document.addEventListener("visibilitychange", ()=>{ if (document.visibilityState==="visible") ghSync(); });
function syncBox(){
  const m=document.createElement("div"); m.className="modal";
  m.innerHTML=`<div class="card"><h2>sync</h2>
    <p class="small mute">Paste a GitHub key with only the <b>gist</b> permission. Use the same key on your phone and laptop.</p>
    <p class="small"><a href="https://github.com/settings/tokens/new?scopes=gist&description=IB%20Revision" target="_blank" rel="noopener">make a key on GitHub ↗</a></p>
    <input class="in" id="ghk" placeholder="ghp_…" autocomplete="off" value="">
    <div class="row" style="justify-content:space-between;margin-top:12px"><button class="btn ghost sm" data-n>close</button><span class="row">${GH&&GH.token?`<button class="btn ghost sm" data-off>turn off</button>`:""}<button class="btn sm" data-y>save</button></span></div></div>`;
  document.body.appendChild(m);
  m.querySelector("[data-n]").onclick=()=>m.remove();
  const off=m.querySelector("[data-off]"); if (off) off.onclick=()=>{ localStorage.removeItem(GHK); GH=null; m.remove(); route(); };
  m.querySelector("[data-y]").onclick=async()=>{ const t=m.querySelector("#ghk").value.trim(); if(!t) return;
    GH={token:t}; localStorage.setItem(GHK,JSON.stringify(GH)); m.remove(); toast("connecting…"); await ghSync(); toast(ghLabel()); route(); };
}
/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const app = $("#app");
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const shuffle = a => { a = a.slice(); for (let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; };
const L = "ABCDEF";
const plural = (n,w) => n + " " + w + (n===1?"":"s");
function toast(msg){ const t=document.createElement("div"); t.className="toast"; t.textContent=msg; document.body.appendChild(t); setTimeout(()=>t.remove(),2200); }
function confirmBox(msg, yes, yesLabel="Yes"){
  const m=document.createElement("div"); m.className="modal";
  m.innerHTML=`<div class="card"><p style="margin-top:0;font-weight:600">${esc(msg)}</p><div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn ghost" data-n>Cancel</button><button class="btn" data-y>${esc(yesLabel)}</button></div></div>`;
  document.body.appendChild(m);
  m.querySelector("[data-n]").onclick=()=>m.remove();
  m.querySelector("[data-y]").onclick=()=>{ m.remove(); yes(); };
}
// light formatting for note text: **bold**, *italic*, line breaks
const fmt = s => esc(s).replace(/\*\*(.+?)\*\*/g,"<b>$1</b>").replace(/\*(.+?)\*/g,"<i>$1</i>").replace(/\n/g,"<br>");
function setSubjectTheme(id){ document.body.dataset.subj = id || ""; }
const go = h => { if (location.hash === h) route(); else location.hash = h; };
let SUB = null;               // currently loaded subject
let quitTo = null;            // where ✕ in a quiz returns to

/* ---------- progress maths ---------- */
const practiceItems = u => [...(u.mcq||[]), ...(u.calc||[])];
function stats(subj, items){
  let c=0,n=0,mastered=0,tried=0;
  items.forEach(it => { const r=S.q[qk(subj,it.id)]; if (r){ c+=r.c; n+=r.n; tried++; if (r.last) mastered++; } });
  return {c,n,tried,mastered,total:items.length,pct:n?Math.round(c/n*100):null,mast:items.length?Math.round(mastered/items.length*100):0};
}
const dotCls = p => p==null ? "" : p>=75 ? "g" : p>=50 ? "a" : "r";
function weakest(subj, u){
  const subs = (u.subtopics||[]).map(s => {
    const items = practiceItems(u).filter(q => q.s === s.id);
    return {s, items, st: stats(subj, items)};
  }).filter(x => x.items.length);
  if (!subs.length) return null;
  const tried = subs.filter(x => x.st.pct!=null).sort((a,b)=>a.st.pct-b.st.pct);
  if (tried.length && tried[0].st.pct < 75) return tried[0];
  const untried = subs.filter(x => x.st.pct==null);
  return untried[0] || tried[0];
}

/* ---------- router ---------- */
// #/ · #/<subj> · #/<subj>/exam · #/<subj>/u/<unit> · #/<subj>/u/<unit>/<tool>
async function route(){
  const parts = location.hash.replace(/^#\/?/,"").split("/").filter(Boolean).map(decodeURIComponent);
  if (!DB.subjects.length) DB.subjects = (await getData("subjects.json")).subjects;
  if (!parts.length || parts[0]==="today") { quitTo=null; return todayPage(); }
  if (parts[0]==="stats") { quitTo=null; return statsPage(); }
  if (parts[0]==="find") { quitTo=null; return findPage(parts[1]||""); }
  let sid = parts[0] || S.subj || DB.subjects[0].id;
  if (!DB.subjects.find(s=>s.id===sid)) sid = DB.subjects[0].id;
  if (S.subj !== sid){ S.subj = sid; save(); }
  setSubjectTheme(sid);
  try { SUB = await loadSubject(sid); }
  catch(e){ app.innerHTML = `<div class="card"><h2>Couldn't load ${esc(sid)}</h2><p class="mute">${esc(e.message)}</p></div>`; return; }
  $("#where").textContent = SUB.meta.name + (SUB.meta.level ? " " + SUB.meta.level : "");
  quitTo = null;
  if (parts[1]==="u" && parts[2]){
    const u = SUB.units.find(x=>x.file===parts[2]);
    if (!u) return go("#/"+sid);
    const tool = parts[3];
    if (!tool) return topicPage(u);
    if (tool==="notes") return notesPage(u, parts[4]);
    if (tool==="glossary") return glossaryPage([u], u.name, "#/"+sid+"/u/"+u.file);
    if (tool==="flashcards") return flashcards(u);
    if (tool==="reading") return readingPage(u);
    if (tool==="written") return writtenList(u.written||[], u.name, "#/"+sid+"/u/"+u.file, parts[4]);
    if (tool==="calc") return calcList(u.calc||[], u.name, "#/"+sid+"/u/"+u.file);
    return topicPage(u);
  }
  if (parts[1]==="exam"){
    S.tab[sid]="exam"; save();
    const sec = parts[2];
    if (sec==="p1") return p1Page();
    if (sec==="glossary") return glossaryPage(SUB.units, "All units", "#/"+sid+"/exam");
    if (sec==="written") return writtenList(SUB.units.flatMap(u=>u.written||[]), "All units", "#/"+sid+"/exam", parts[3]);
    if (sec==="calc") return calcList(SUB.units.flatMap(u=>u.calc||[]), "All units", "#/"+sid+"/exam");
    if (sec==="gaps") return gapsPage();
    if (sec==="papers") return papersPage(parts[3]);
    if (sec==="print") return printPage();
    return home("exam");
  }
  return home(parts[1]==="topics" ? "topics" : (S.tab[sid] || "topics"));
}
window.addEventListener("hashchange", route);
$("#brand").onclick = () => go("#/today");

/* ---------- today: daily habits, focus timer, streak ---------- */
const dayKey = (d=new Date()) => d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
function dayRec(k=dayKey()){ S.day=S.day||{}; return S.day[k]=S.day[k]||{q:0,fc:0,w:0,min:0,h:[],t:0}; }
function bump(f,n=1){ const d=dayRec(); d[f]=(d[f]||0)+n; d.t=Date.now(); DIRTY.add("_me"); save(); }
const HABITS=[
  {k:"fc", t:"flashcards", goal:20, auto:d=>d.fc},
  {k:"q",  t:"quick quiz", goal:10, auto:d=>d.q},
  {k:"w",  t:"exam question", goal:1, auto:d=>d.w},
  {k:"min",t:"focus", goal:50, auto:d=>d.min, u:"min"},
  {k:"read",t:"textbook reading"},
  {k:"anki",t:"anki", info:d=>d.ak?`${d.ak.r} done · ${d.ak.due+(d.ak.nw||0)} left`:"", done:d=>akFinished(d)},
];
function habitDone(h,d){ return h.auto ? (h.auto(d)||0)>=h.goal : (d.h||[]).includes(h.k) || !!(h.done&&h.done(d)); }
function dayScore(d){ if (!d) return 0; if (d.plan) return CORE.filter(c=>c.done(d)).length/CORE.length; return HABITS.filter(h=>habitDone(h,d)).length/HABITS.length; }
function streak(){ let n=0, d=new Date(); if (dayScore(S.day&&S.day[dayKey(d)])<.5) d.setDate(d.getDate()-1);
  for(;;){ const r=S.day&&S.day[dayKey(d)]; if (!r || dayScore(r)<.5) break; n++; d.setDate(d.getDate()-1); } return n; }
function timerTick(){
  const T=S.timer; if(!T) return;
  const left=T.end-Date.now();
  if (left<=0){ const d=dayRec(); d.min=(d.min||0)+T.len; d.t=Date.now(); S.timer=null; DIRTY.add("_me"); save();
    toast("Focus block done · +"+T.len+" min"); try{navigator.vibrate&&navigator.vibrate([200,100,200]);}catch(e){}
    if (location.hash.startsWith("#/today")||!location.hash) todayPage(); return; }
  const el=$("#tleft"); if (el) el.textContent=Math.floor(left/60000)+":"+String(Math.floor(left/1000)%60).padStart(2,"0");
  const tb=$("#tbadge"); if (tb) tb.textContent="● "+Math.ceil(left/60000)+"m";
}
setInterval(timerTick,1000);
function dial(val,goal,label){
  const C=2*Math.PI*54, f=Math.max(0,Math.min(1,goal?val/goal:0)), a=(f*C).toFixed(2), ang=f*2*Math.PI;
  const hx=(64+54*Math.cos(ang)).toFixed(2), hy=(64+54*Math.sin(ang)).toFixed(2);
  return `<div class="dial ${f>=1?"hit":""}"><svg viewBox="0 0 128 128"><defs><linearGradient id="dialg" x1="0" y1="1" x2="1" y2="0"><stop offset="0" class="g1"/><stop offset="1" class="g2"/></linearGradient><filter id="dglow" x="-90%" y="-90%" width="280%" height="280%"><feGaussianBlur stdDeviation="6"/></filter></defs>
   <circle class="track" cx="64" cy="64" r="54"/>${f>0?`<circle class="aglow" cx="64" cy="64" r="54" filter="url(#dglow)" stroke-dasharray="${a} ${C}"/><circle class="arc" cx="64" cy="64" r="54" stroke-dasharray="${a} ${C}"/><circle class="head" cx="${hx}" cy="${hy}" r="6"/>`:""}</svg>
   <div class="mid"><span class="pc">${val}</span><span class="of">${esc(label)}</span></div></div>`;
}
/* ---------- weak topics: one score per subtopic ----------
   Anki Again +2, Anki Hard +1 (last 7 days) · wrong quiz answer +1.5 · marks lost on a written answer up to +3
   (quiz and written fade by half each week) · not read yet +0.5, only for topics that already show a problem */
const decay = t => t ? Math.pow(.5, Math.max(0,(Date.now()-t)/864e5)/7) : 1;
async function topicScores(sids=DB.subjects.map(s=>s.id)){
  const W=S.akw||{again:[],hard:[]}, A=new Set(W.again), H=new Set(W.hard), out=[];
  for (const sid of sids){ let sub; try{ sub=await loadSubject(sid); }catch(e){ continue; }
    const s=DB.subjects.find(x=>x.id===sid);
    for (const u of sub.units){
      const T={}, get=id=>T[id||""]=T[id||""]||{a:0,h:0,qw:0,wl:0,terms:[],ms:[],score:0};
      for (const c of deck(u,sid)){
        if (A.has(c.key)){ const x=get(c.s); x.a++; x.terms.push(c.f); x.score+=2; }
        else if (H.has(c.key)){ const x=get(c.s); x.h++; x.terms.push(c.f); x.score+=1; } }
      for (const q of practiceItems(u)){ const r=S.q[qk(sid,q.id)];
        if (r && !r.last){ const x=get(q.s); x.qw++; x.score+=1.5*decay(r.t); } }
      for (const q of (u.written||[])){ const r=S.w[qk(sid,q.id)]; if (!r||!q.m) continue;
        // dropping a mark or two is normal: only a real miss (40%+ of the marks lost) counts against the topic
        const lost=1-(r.last??r.best??0)/q.m; if (lost>=0.4){ const x=get(q.s); x.wl++; x.score+=3*lost*decay(r.t);
          if (r.miss&&q.ms) x.ms.push(...r.miss.map(i=>q.ms[i]).filter(Boolean)); } }
      const rl=Object.fromEntries(readList(u,sid).map(it=>[it.s,it]));
      // weak only with enough evidence: 3+ separate signals (cards forgotten, quiz misses, exam questions missed) and a solid score;
      // one bad card or one dropped mark is noise, not a weak topic
      for (const [id,x] of Object.entries(T)){ if (x.a+x.h+x.qw+x.wl<3 || x.score<3) continue;
        const st=(u.subtopics||[]).find(t=>t.id===id), rd=rl[id];
        if (rd && rdVal(rd)===0){ x.unread=1; x.score+=.5; }
        out.push({s, sid, u, sub:id, title:st?st.title:u.name, rd, ...x}); }
    }
  }
  const gb=goalBoost(); for (const x of out) if (gb[x.sid]) x.score*=gb[x.sid];   // an accuracy goal that's behind pushes that subject's weak topics up
  return out.sort((p,q)=>q.score-p.score);
}
function weakWhy(x){
  return [x.a&&`${x.a} again`, x.h&&`${x.h} hard`, x.qw&&`${x.qw} quiz wrong`, x.wl&&`marks lost on ${x.wl}`, x.unread&&"not read"].filter(Boolean).join(" · ");
}
function weakRows(list){
  return list.map(x=>`<button class="wrow" data-go="#/${x.sid}/u/${x.u.file}/${x.rd?"reading":"notes"+(x.sub?"/"+encodeURIComponent(x.sub):"")}" title="${esc(x.terms.slice(0,10).join(" · "))}">
    <i style="background:${x.s.color}"></i><span>${esc(x.sub&&!/\.0$/.test(x.sub)?x.sub+" ":"")}${esc(x.title)}</span><em>${esc(weakWhy(x))}</em></button>`).join("");
}
const bindGo = el => el.querySelectorAll("[data-go]").forEach(b=>b.onclick=()=>go(b.dataset.go));
/* ---------- today: a ~45-min plan (anki ~15, read ~20, check ~10) + "got more time?" ----------
   The plan is picked once a day from the weak-topic scores and kept in day.plan, so it stays put all day. */
const CORE=[
  {k:"anki",  t:"anki", min:15, done:d=>(d.h||[]).includes("anki")||akFinished(d)},
  {k:"read",  t:"read", min:20, done:d=>(d.h||[]).includes("read")||(d.rd||0)>0},
  {k:"check", t:"exam questions", min:20, done:d=>d.wm!=null ? d.wm>=(d.wt||WT()) : (d.w||0)>0},   // old days without d.wm: one question was enough
];
// exam-question marks a day: the user picks it on Today (S.wt={v,t}, synced in "_me"); d.wm counts the marks saved that day,
// d.wt keeps the target that day had, so changing it later doesn't rewrite old days
const WT=()=>(S.wt&&S.wt.v)||15;
const checkMin=()=>Math.round(WT()*1.3/5)*5;   // ~1.3 min a mark, writing plus marking
const findUnit=(sid,file)=>DB.subj[sid]&&DB.subj[sid].units.find(u=>u.file===file);
const planRead=p=>{ if(!p||!p.read) return null; const u=findUnit(p.read.sid,p.read.file); return u&&readList(u,p.read.sid).find(i=>i.id===p.read.id)||null; };
const planQ=w=>{ if(!w) return null; const u=findUnit(w.sid,w.file); const q=u&&(u.written||[]).find(q=>q.id===w.id); return q?{...w,u,q}:null; };
// a question answered before today rests: 7 days after any attempt, 28 days once it got full marks
const qRest=(sid,q)=>{ const r=S.w[qk(sid,q.id)], t=r&&(r.dt||r.t); if (!t||dayKey(new Date(t))===dayKey()) return false;
  const age=Date.now()-t; return age<7*864e5 || ((r.best||0)>=q.m && age<28*864e5); };
/* the same question can be in the bank more than once (178 in SEHS): copies count as one question.
   Same wording AND same scenario; "explain this using schema theory" about two different scenarios is two questions */
const TWK=new WeakMap();
const twinKey=q=>{ let k=TWK.get(q); if (k==null) TWK.set(q, k=(String(q.ctx||"")+"|"+q.q).toLowerCase().replace(/<[^>]+>/g," ").replace(/[^\p{L}\p{N}|]+/gu," ").trim()); return k; };
const TWINS={};
function twins(sid,q){
  const sub=DB.subj[sid]; if (!sub) return [q];
  if (!TWINS[sid]){ const m=TWINS[sid]=new Map(); for (const u of sub.units) for (const x of u.written||[]){ const k=twinKey(x); m.has(k)?m.get(k).push(x):m.set(k,[x]); } }
  const t=TWINS[sid].get(twinKey(q)); return t&&t.includes(q)?t:[q];
}
// the newest answer to a question or any copy of it
const qRec=(sid,q)=>twins(sid,q).map(t=>S.w[qk(sid,t.id)]).filter(r=>r&&r.n).sort((a,b)=>(b.dt||b.t||0)-(a.dt||a.t||0))[0]||null;
const qToday=(sid,q)=>{ const r=S.w[qk(sid,q.id)]; return !!(r&&r.dt&&dayKey(new Date(r.dt))===dayKey()); };
const qBusy=(sid,q)=>twins(sid,q).some(t=>qToday(sid,t)||qRest(sid,t));   // answered today or resting, itself or a copy
/* random, but the same all day and on every device: the number comes from the date plus a name */
function dayRand(name){
  let h=2166136261; for (const c of dayKey()+"|"+name){ h^=c.charCodeAt(0); h=Math.imul(h,16777619); }
  h^=h>>>16; h=Math.imul(h,2246822507); h^=h>>>13; h=Math.imul(h,3266489909); h^=h>>>16;
  return ((h>>>0)+.5)/4294967296;
}
// weighted lottery: every item can win, one with weight 2 wins twice as often as one with weight 1
const draw1=(items,name,weight)=>{ let b=null, bk=Infinity; for (const x of items){ const k=-Math.log(dayRand(name(x)))/weight(x); if (k<bk){ bk=k; b=x; } } return b; };
// never tried = 1; answered before = 0.3 after full marks, up to 2 after no marks
const qWeight=(sid,q)=>{ const r=qRec(sid,q); return !r?1:.3+1.7*Math.max(0,1-(r.last??r.best??0)/q.m); };
// a bank question that belongs to a past paper you haven't sat yet stays out of the daily draw
const ppHeld=(sid,q)=>!!q.ref&&Object.entries(PAPERS).some(([k,p])=>k.startsWith(sid+":")&&!ppSat(S.pp[k])&&p.questions.some(x=>x.tag&&(q.ref===x.tag||q.ref.startsWith(x.tag+" "))));
const qOpen=(sid,q)=>(q.ms||q.bands||q.lk)&&!qBusy(sid,q)&&!ppHeld(sid,q);
function pickQ(scores, not){   // a question from the weakest topic that has one free
  for (const x of scores){ const q=draw1((x.u.written||[]).filter(q=>q.s===x.sub&&qOpen(x.sid,q)&&!twins(x.sid,q).some(t=>not.has(t.id))), q=>x.sid+q.id, q=>qWeight(x.sid,q));
    if (q) return {sid:x.sid,file:x.u.file,id:q.id}; }
  return null;
}
function makePlan(scores){
  const p={v:2, at:Date.now()};   // v2 = random picks (23 Dec)
  const r=scores.find(x=>x.rd&&(rdVal(x.rd)<2||rdAgain(x.rd)));       // weakest topic whose section isn't read yet, or was read long ago
  if (r) p.read={sid:r.sid,file:r.u.file,id:r.rd.id, ...(rdVal(r.rd)>=2?{re:1}:{})};   // re = a re-read
  else { // nothing weak: next unread section, a different subject each day
    const sids=DB.subjects.map(s=>s.id).filter(id=>DB.subj[id]&&DB.subj[id].reading), n=Math.floor(Date.now()/864e5);
    for (let i=0;i<sids.length&&!p.read;i++){ const sid=sids[(n+i)%sids.length];
      for (const u of DB.subj[sid].units){ const it=readList(u,sid).find(x=>rdVal(x)<2); if (it){ p.read={sid,file:u.file,id:it.id}; break; } } } }
  p.ws=pickQs(scores, p.read); p.w=p.ws[0]||null;
  return p;
}
/* about WT marks of exam questions, mostly random: what's left over first, then each pick is a dice roll,
   about 1 in 3 from a weak topic, 1 in 10 from today's reading topic, the rest from anywhere (subjects take turns, units spread out) */
function pickQs(scores, rd, keep=[]){
  const out=[], used=new Set(), use=(sid,q)=>twins(sid,q).forEach(t=>used.add(t.id)); let tot=0;
  for (const x of keep){ const Q=planQ(x); if (Q&&!used.has(x.id)){ use(x.sid,Q.q); out.push(x); tot+=Q.q.m; } }   // already done today: stays in the list
  const add=x=>{ const Q=x&&planQ(x); if (!Q||used.has(x.id)) return false;
    if (tot>0 && tot+Q.q.m>WT()+3) { used.add(x.id); return false; }   // would overshoot a lot: skip it
    use(x.sid,Q.q); out.push(x); tot+=Q.q.m; return true; };
  // questions left over from the last 3 days' plans come first (marked c:1 so Today can say so)
  for (let k=1;k<=3&&tot<WT()-1;k++){ const dd=new Date(); dd.setDate(dd.getDate()-k); dd.setHours(0,0,0,0);
    const pd=S.day&&S.day[dayKey(dd)];
    for (const x of (pd&&pd.plan&&pd.plan.ws)||[]){ const r=S.w[qk(x.sid,x.id)];
      const Q=planQ(x);   // left over = not answered since that day, and not resting from an earlier answer either
      if (!(r&&r.dt&&r.dt>=dd.getTime()) && !(Q&&qBusy(x.sid,Q.q))) add({sid:x.sid,file:x.file,id:x.id,c:1}); } }
  const sids=DB.subjects.map(s=>s.id).filter(id=>DB.subj[id]&&DB.subj[id].units.some(u=>(u.written||[]).length)), day=Math.floor(Date.now()/864e5), it=rd&&planRead({read:rd});
  const units=new Set(out.map(x=>x.sid+x.file)), topics=new Set();
  const from=(sid,list,n)=>{   // draw one that still fits; a unit already in today's list is 4 times less likely
    const c=draw1(list.filter(({q})=>!used.has(q.id)&&(!tot||tot+q.m<=WT()+3)&&qOpen(sid,q)), c=>n+sid+c.q.id, ({u,q})=>qWeight(sid,q)*(units.has(sid+u.file)?.25:1));
    if (!c||!add({sid,file:c.u.file,id:c.q.id})) return false; units.add(sid+c.u.file); return true; };
  for (let n=0,i=0; sids.length && tot<WT()-1 && n<60; n++){
    const roll=dayRand("roll"+n);
    if (roll<.35){ const x=draw1(scores.filter(x=>!topics.has(x.sid+x.sub)), x=>n+x.sid+x.sub, x=>x.score);   // the weaker, the likelier
      if (x){ topics.add(x.sid+x.sub); if (from(x.sid,(x.u.written||[]).filter(q=>q.s===x.sub).map(q=>({u:x.u,q})),n)) continue; } }
    else if (roll<.45 && it && it.s){ const u=findUnit(rd.sid,rd.file); if (from(rd.sid,(u.written||[]).filter(q=>q.s===it.s).map(q=>({u,q})),n)) continue; }
    const sid=sids[(day+i++)%sids.length]; from(sid, DB.subj[sid].units.flatMap(u=>(u.written||[]).map(q=>({u,q}))), n);
  }
  return out;
}
function knowList(x){   // "you should know": cards you pressed Again/Hard on + markscheme points you missed
  if (!x) return [];
  return [...new Set([...x.terms.map(t=>fmt(t)), ...x.ms.map(t=>fmt(t))])].slice(0,12);
}
/* repairs for two old bugs (fixed 16 Dec): ticking "read" on Today didn't mark the section read, and an AI mark
   wasn't saved unless "Save" was pressed too. Past days are fixed from what was recorded; safe to run every time. */
function fixOld(){
  let ch=false;
  for (const [k,d] of Object.entries(S.day||{})){ const p=d.plan; if (!p||!p.read||!(d.h||[]).includes("read")) continue;
    const it=planRead(p); if (!it||rdVal(it)>=2) continue;
    const o=S.rd[it.key]||{}; S.rd[it.key]={...o, v:2, t:Date.now(), log:[...(o.log||[]), [k,2]]}; DIRTY.add(it.sid); ch=true; }
  for (const [key,r] of Object.entries(S.w)){ if (!r||!r.ai||r.n||!r.ai.at) continue;   // AI-marked but never saved: the AI's mark counts as the attempt
    const [sid,...rest]=key.split(":"), f=findQ(sid,rest.join(":")); if (!f) continue;
    const q=f.q, got=q.bands ? (r.ai.mark|0) : Math.min((r.ai.awarded||[]).length, q.m);
    const miss=q.ms&&got<q.m ? q.ms.map((_,i)=>i).filter(i=>!(r.ai.awarded||[]).includes(i)) : [];
    const at=r.ai.at||r.t||Date.now(); S.w[key]={...r, t:Date.now(), dt:at, best:Math.max(r.best||0,got), last:got, n:1, miss};
    const d=dayRec(dayKey(new Date(at))); d.w=(d.w||0)+1; d.wm=(d.wm||0)+q.m; d.t=Date.now();
    DIRTY.add(sid); DIRTY.add("_me"); ch=true; }
  if (ch) save(); return ch;
}
async function todayPage(){
  setSubjectTheme(""); $("#where").textContent="";
  let scores=await topicScores(); if (fixOld()) scores=await topicScores();
  const d=dayRec();
  if (!d.plan || (d.plan.read&&!planRead(d.plan)) || (d.plan.w&&!planQ(d.plan.w))){ d.plan=makePlan(scores); d.t=Date.now(); DIRTY.add("_me"); save(); }
  // re-pick if a question vanished, or turns out to be resting (e.g. the answer synced in from the phone after the plan was made)
  if (!d.plan.ws || d.plan.ws.some(x=>{ const Q=planQ(x); return !Q||qRest(x.sid,Q.q)||(d.plan.v>=2&&!qToday(x.sid,Q.q)&&qBusy(x.sid,Q.q)); })){
    const keep=(d.plan.ws||[]).filter(x=>{ const w=S.w[qk(x.sid,x.id)]; return w&&w.dt&&dayKey(new Date(w.dt))===dayKey(); });
    d.plan.ws=pickQs(scores, d.plan.read, keep); d.plan.w=d.plan.ws[0]||null; d.t=Date.now(); DIRTY.add("_me"); save(); }
  const P=d.plan, it=planRead(P), W=planQ(P.w), WS=P.ws.map(planQ).filter(Boolean), T=S.timer;
  const ok=Object.fromEntries(CORE.map(c=>[c.k,c.done(d)])), done=CORE.filter(c=>ok[c.k]).length;
  const weakOf=(sid,file,sub)=>scores.find(x=>x.sid===sid&&x.u.file===file&&x.sub===sub);
  const st=streak(), dot=sid=>{ const s=DB.subjects.find(z=>z.id===sid); return `<i class="sd" style="background:${s?s.color:"#888"}"></i>`; };
  const box=k=>`<input type="checkbox" data-h="${k}" ${ok[k]?"checked":""} ${k==="check"?"disabled":""}>`;

  // anki
  const A=d.ak, akT=`<div class="task ${ok.anki?"ok":""}"><label class="th2">${box("anki")}<b>anki reviews</b><em>~15 min</em></label>
    <p class="small mute">${A?`${A.r} done today · ${A.due?A.due+" still due":"nothing due"}`:"do today's reviews in anki"}</p><div id="anki"></div></div>`;
  // read
  const wk=it&&weakOf(it.sid,it.u.file,it.s), know=knowList(wk), re=!!(it&&P.read.re), reDone=re&&reReadOn(it,dayKey()), rv=it?(re?(reDone?3:0):rdVal(it)):0, rr=it&&S.rd[it.key], nxt=it&&rv>=2&&nextRead(it);
  const rdName=x=>`${x.s&&!/\.0$/.test(x.s)?esc(x.s)+" ":""}${esc(x.t)}`;
  const doneRd=(P.done||[]).map(r=>planRead({read:r})).filter(Boolean);
  const rdT=`<div class="task ${ok.read?"ok":""}"><label class="th2">${box("read")}<b>${re?"re-read":"read"}</b><em>~20 min</em></label>
    ${doneRd.length?`<p class="small mute" style="margin:0 0 6px">read today: ${doneRd.map(rdName).join(" · ")}</p>`:""}
    ${it?`<p class="tt">${dot(it.sid)}<a href="#/${it.sid}/u/${it.u.file}/reading">${rdName(it)}</a></p>
      ${rdSource(it)?`<p class="small" style="margin:4px 0 0">${rdSource(it)}</p>`:""}${it.kg?`<div class="kgs">${rdKognity(it)}</div>`:""}
      ${rr&&rr.v?`<p class="small mute" style="margin:6px 0 0">${rdWhen(rr)}</p>`:""}
      ${wk?`<p class="small mute" style="margin:6px 0 0">why: ${esc(weakWhy(wk))}</p>`:""}
      ${know.length?`<div class="know"><p class="lab">you should know</p><ul>${know.map(t=>`<li>${t}</li>`).join("")}</ul></div>`:""}
      <div class="seg">${(re?[3]:[1,2]).map(n=>`<button data-rv="${n}" class="${rv===n?"on":""}">${RD_LABELS[n]}</button>`).join("")}</div>
      ${rv===1?`<input class="rdn" data-rn="${esc(it.key)}" placeholder="got up to… (e.g. p. 14)" value="${esc(rr&&rr.n||"")}">`:""}
      ${nxt?`<button class="btn sm" style="margin-top:8px" data-rnext="1">read the next one: ${rdName(nxt)} →</button>`:""}`
     :`<p class="small mute">everything's read: re-read a weak topic or open any Textbook page</p>`}</div>`;
  // check
  const today=dayKey(), wm=d.wm||0;
  const didToday=Q=>{ const r=S.w[qk(Q.sid,Q.id)]; return !!(r&&r.dt&&dayKey(new Date(r.dt))===today); };
  const nextQ=WS.find(Q=>!didToday(Q));
  const ckT=`<div class="task ${ok.check?"ok":""}"><label class="th2">${box("check")}<b>exam questions</b><em>~${checkMin()} min</em></label>
    <div class="wtset"><button data-wt="-5" aria-label="fewer marks">−</button><b>${wm}/${WT()}</b><button data-wt="5" aria-label="more marks">+</button><span>marks today</span></div>
    ${WS.length?`<div class="eqs">${WS.map(Q=>{ const r=S.w[qk(Q.sid,Q.id)], dn=didToday(Q);
        return `<button class="eq ${dn?"dn":""}" data-go="#/${Q.sid}/u/${Q.file}/written/${encodeURIComponent(Q.id)}">${dot(Q.sid)}<span>${esc(String(Q.q.q).replace(/<[^>]+>/g,"").slice(0,90))}${String(Q.q.q).length>90?"…":""}</span><em>${dn&&r?`${r.last}/${Q.q.m}`:`${Q.c?"left over · ":""}[${Q.q.m}]`}</em></button>`; }).join("")}</div>
      ${nextQ?`<button class="btn sm" style="margin-top:8px" data-go="#/${nextQ.sid}/u/${nextQ.file}/written/${encodeURIComponent(nextQ.id)}">${wm?"next":"start"} →</button>`:""}`
     :`<p class="small mute">no exam questions found</p>`}</div>`;

  // progress on today's three tasks (replaces the old focus timer)
  const akF=ok.anki?1:(A&&A.decks&&A.decks.length&&(A.r+A.due)>0?A.r/(A.r+A.due):0);
  const prog={rows:[
    {t:"anki", f:akF, v:A&&A.decks&&A.decks.length&&A.due?`${A.r} done · ${A.due} due`:(ok.anki?"done":"not yet")},
    {t:"read", f:ok.read?1:(rv?.5:0), v:ok.read?"done":"not yet"},
    {t:"exam marks", f:Math.min(1,wm/WT()), v:`${wm}/${WT()}`}]};
  prog.all=prog.rows.reduce((a,r)=>a+r.f,0)/prog.rows.length;
  const wk7=[...Array(7)].reduce((a,_,i)=>{ const x=new Date(); x.setDate(x.getDate()-i); const r=S.day&&S.day[dayKey(x)]; return a+(r&&r.wm||0); },0);
  // got more time?
  const more=scores.filter(x=>!(it&&x.sid===it.sid&&x.u.file===it.u.file&&x.sub===it.s)).slice(0,3);
  const q2=pickQ(scores, new Set(P.ws.map(x=>x.id))), Q2=planQ(q2), wu=scores[0];
  const gx=scores.find(x=>x.sub&&!(x.u.written||[]).some(q=>q.s===x.sub&&!qRec(x.sid,q)));   // weak topic with no untried question left
  const rgs=goalsLive().map(goalState).find(o=>o.g.m==="read"&&o.pace==="behind"), gr=rgs&&goalReadPick(rgs.g,scores);
  const pn=ppNext(scores);
  const extra=[
    gx&&aiKey()?`<button class="wrow" data-gen="1">${dot(gx.sid).replace("sd","")}<span>new AI question: ${esc(gx.title)}</span><em style="color:var(--ink2)">bank used up</em></button>`:"",
    Q2?`<button class="wrow" data-go="#/${Q2.sid}/u/${Q2.file}/written/${encodeURIComponent(Q2.id)}">${dot(Q2.sid).replace("sd","")}<span>another exam question: ${esc(Q2.q.s||Q2.u.name)}</span><em style="color:var(--ink2)">${Q2.q.m} marks</em></button>`:"",
    wu?`<button class="wrow" data-go="#/${wu.sid}/u/${wu.u.file}">${dot(wu.sid).replace("sd","")}<span>quick quiz: ${esc(wu.u.name)}</span><em style="color:var(--ink2)">unit page</em></button>`:"",
    gr?`<button class="wrow" data-go="#/${gr.sid}/u/${gr.file}/reading">${dot(gr.sid).replace("sd","")}<span>read: ${esc(gr.title)}</span><em style="color:var(--ink2)">behind on your reading goal</em></button>`:"",
    pn?`<button class="wrow" data-go="#/${pn.sid}/exam/papers/${encodeURIComponent(pn.p.id)}">${dot(pn.sid).replace("sd","")}<span>${pn.t}: ${esc(pn.p.title)}</span><em style="color:var(--ink2)">${pn.v}</em></button>`:"",
  ].join("");

  app.innerHTML=`${subjectSwitcher(true)}
  <header class="th"><h1>today</h1><span class="date">${new Date().toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short"}).toLowerCase()}</span></header>
  <div class="panel hero"><div class="hl">${dial(Math.round(prog.all*100),100,"% today")}
   <div class="pbars">${prog.rows.map(r=>`<div class="pbar ${r.f>=1?"hit":""}"><span>${r.t}</span><i><b style="width:${Math.round(r.f*100)}%"></b></i><em>${r.v}</em></div>`).join("")}</div></div>
   <div class="hr">${accMini(st, wk7)}</div>
   ${goalStrip()}
  </div>
  <div class="tgrid">
   <section><h2>today's plan <span>about ${15+checkMin()+20} min · ${done}/${CORE.length}</span></h2>
    <div class="tasks">${akT}${ckT}${rdT}</div>
   </section>
   <section>
    <h2>weakest right now</h2><div class="panel" id="weak">${scores.length?weakRows(scores.slice(0,5)):`<span class="mute small">nothing weak yet: do some anki, quizzes or exam questions</span>`}</div>
    <h2 style="margin-top:18px">weekly check</h2><div class="panel coach" id="coach">${coachHtml()}</div>
    ${extra?`<h2 style="margin-top:18px">got more time?</h2><div class="panel" id="more">${extra}</div>`:""}
   </section>
  </div>
  <p class="foot">${window.claude?"":`<button id="syncb"><span id="syncst">${ghLabel()}</span></button> · `}<button id="bkp">backup</button></p>`;
  app.querySelectorAll("[data-s]").forEach(b=>b.onclick=()=>go(b.dataset.s==="today"?"#/today":"#/"+b.dataset.s));
  app.querySelectorAll("[data-h]").forEach(b=>b.onchange=()=>{ const r=dayRec(); r.h=r.h||[]; if(b.checked){ if(!r.h.includes(b.dataset.h)) r.h.push(b.dataset.h);} else r.h=r.h.filter(x=>x!==b.dataset.h);
    if (b.checked && b.dataset.h==="read" && it){ if (re){ if (!reDone) rdSet(it,3); } else if (rdVal(it)<2) rdSet(it,2); }   // ticking "read" marks the section read, so it isn't planned again
    r.t=Date.now(); DIRTY.add("_me"); save(); todayPage(); });
  app.querySelectorAll("[data-rv]").forEach(b=>b.onclick=()=>{ rdSet(it,+b.dataset.rv); const y=scrollY; todayPage().then(()=>scrollTo(0,y)); });
  app.querySelectorAll("[data-rn]").forEach(b=>b.onchange=()=>rdNote(b.dataset.rn, b.value));
  { const b=app.querySelector("[data-rnext]"); if (b) b.onclick=()=>{ const n=nextRead(it); if (!n) return;
      P.done=[...(P.done||[]), P.read]; P.read={sid:n.sid,file:n.u.file,id:n.id}; P.n=(P.n||0)+1; d.t=Date.now(); DIRTY.add("_me"); save(); todayPage(); }; }
  bindGo(app);
  const gb=app.querySelector("[data-gen]"); if (gb) gb.onclick=async()=>{ gb.querySelector("em").textContent="writing…"; gb.disabled=true;
    try { const q=await genQ(gx); go(`#/${gx.sid}/u/${gx.u.file}/written/${encodeURIComponent(q.id)}`); } catch(e){ toast(e.message||String(e)); gb.disabled=false; gb.querySelector("em").textContent="try again"; } };
  const coachUp=()=>{ const el=$("#coach"); if (el){ el.innerHTML=coachHtml(); const b=$("#crun"); if (b) b.onclick=async()=>{ b.textContent="checking…"; await coachRun(true); coachUp(); }; evenCols(); } };
  coachUp();
  if (aiKey() && (!S.coach || S.coach.v!==2 || Date.now()-S.coach.t>6.5*864e5) && coachItems().length>=3) coachRun().then(ok=>{ if (ok) coachUp(); });
  const applyWT=nv=>{
    const v=Math.max(5,Math.min(100,nv)); S.wt={v,t:Date.now()}; const r=dayRec(); r.wt=v;
    const keep=(r.plan.ws||[]).filter(x=>{ const w=S.w[qk(x.sid,x.id)]; return w&&w.dt&&dayKey(new Date(w.dt))===dayKey(); });
    r.plan.ws=pickQs(scores, r.plan.read, keep); r.plan.w=r.plan.ws[0]||null; r.t=Date.now(); DIRTY.add("_me"); save();
    const y=scrollY; todayPage().then(()=>scrollTo(0,y)); };
  app.querySelectorAll("[data-wt]").forEach(b=>b.onclick=()=>applyWT(WT()+ +b.dataset.wt));
  app.querySelectorAll("[data-setwt]").forEach(b=>b.onclick=()=>applyWT(+b.dataset.setwt));
  app.querySelectorAll("[data-gadd]").forEach(b=>b.onclick=()=>goalBox());
  app.querySelectorAll("[data-ge]").forEach(b=>b.onclick=()=>goalBox(b.dataset.ge));
  $("#bkp").onclick=backupBox; { const sb=$("#syncb"); if (sb) sb.onclick=syncBox; }
  timerTick(); akPanel();
}
/* ---------- anki: talks to the AnkiConnect add-on on the laptop (127.0.0.1:8765) ----------
   Reads review counts into today (synced to the phone through the gist like the rest of "_me"),
   and sends the site's flashcards into IB::<subject>::<unit> decks. A hidden Key field stops duplicates. */
const AK_URL="http://127.0.0.1:8765", AK_MODEL="IB Revision", AK_LS="ibRevision_anki";
const akLinked=()=>localStorage.getItem(AK_LS)==="1";
const akPhone=()=>matchMedia("(pointer:coarse)").matches && !akLinked();
let akBusy=false, akLast=0, akSynced=0;
// anki counts as done once today's reviews AND new cards are all finished (checked from Anki on the laptop)
const akFinished=d=>!!(d.ak&&d.ak.decks&&d.ak.decks.length&&d.ak.due===0&&!(d.ak.nw>0));
// while the site is open on the laptop, look at Anki every 5 min so the tick appears without a reload
setInterval(()=>{ if (!document.hidden && akLinked() && !akPhone()) akRefresh(false); }, 300000);
async function ak(action, params={}, ms=8000){
  const c=new AbortController(), tm=setTimeout(()=>c.abort(),ms);
  try{ const r=await fetch(AK_URL,{method:"POST",body:JSON.stringify({action,version:6,params}),signal:c.signal});
    const j=await r.json(); if (j.error) throw new Error(j.error); return j.result; }
  finally{ clearTimeout(tm); }
}
async function akRead(){
  // only the site's own IB::<subject> decks: other decks (e.g. Russian) stay in Anki and off the site
  const top=(await ak("deckNames")).filter(n=>/^IB::[^:]+$/.test(n));
  const st=top.length?await ak("getDeckStats",{decks:top}):{};
  const decks=Object.values(st).map(x=>({n:x.name.replace(/^IB::/,""), full:x.name, due:(x.review_count||0)+(x.learn_count||0), nw:x.new_count||0}));
  // a deck with no reviews in 14 days counts as paused: shown, but left out of "due" and the habit
  for (const x of decks) if (x.due||x.nw) x.off=!(await ak("findCards",{query:`deck:"${x.full.replace(/"/g,'\\"')}" rated:14`})).length;
  decks.sort((a,b)=>(a.off?1:0)-(b.off?1:0)||b.due-a.due||a.n.localeCompare(b.n));
  const r=top.length?(await ak("findCards",{query:`deck:IB rated:1`})).length:0;   // IB cards reviewed today
  const on=decks.filter(x=>!x.off);   // "finished" = no reviews/learning AND none of today's new cards left
  const d=dayRec(); d.ak={r, due:on.reduce((a,x)=>a+x.due,0), nw:on.reduce((a,x)=>a+x.nw,0), decks, t:Date.now()}; d.t=Date.now();
  try{ S.akw=await akWeak(); }catch(e){}
  DIRTY.add("_me"); save(); akLast=Date.now();
}
// site cards you pressed Again (1) or Hard (2) on in the last 7 days, by the card's site key
async function akWeak(){
  const [a,h]=await Promise.all([1,2].map(n=>ak("findNotes",{query:`"note:${AK_MODEL}" rated:7:${n}`})));
  const ids=[...new Set([...a,...h])], byId={};
  for (let i=0;i<ids.length;i+=500) for (const n of await ak("notesInfo",{notes:ids.slice(i,i+500)},30000)) byId[n.noteId]=n.fields.Key&&n.fields.Key.value;
  const again=a.map(i=>byId[i]).filter(Boolean), A=new Set(again);
  return {t:Date.now(), again, hard:h.map(i=>byId[i]).filter(k=>k&&!A.has(k))};
}
const ago=t=>{ const m=Math.round((Date.now()-t)/60000); return m<1?"just now":m<60?m+" min ago":m<1440?Math.round(m/60)+"h ago":Math.round(m/1440)+(m<2880?" day ago":" days ago"); };
let akOpen=false;
function akPanel(){
  const el=$("#anki"); if (!el) return;
  const A=dayRec().ak;
  const rows=A&&A.decks.length ? A.decks.map(x=>`<div class="wrow" style="${x.off?"opacity:.45":""}"><i style="background:${x.off?"#666":x.due?"#2a78d6":"#4fd5c2"}"></i><span>${esc(x.n)}</span><em class="${x.due&&!x.off?"":"ok"}">${x.off?"paused":x.due?x.due+" due":"done"}${x.nw&&!x.off?" · "+x.nw+" new":""}</em></div>`).join("") : "";
  const head=A?`<p class="small mute" style="margin:0 0 4px">checked ${ago(A.t)}</p>`:"";
  const btns=akPhone()?`<p class="small mute" style="margin:6px 0 0">updates when the site is open on your laptop with anki running</p>`
    : akLinked()?`<div class="row" style="margin-top:8px"><button class="btn ghost sm" id="akr">refresh</button><button class="btn ghost sm" id="aks">send site cards</button></div>`
    : `<div class="row" style="margin-top:8px"><button class="btn sm" id="akc">connect anki</button></div>`;
  // inside the anki task on Today: the deck list folds away; only "connect anki" stays out in the open
  el.innerHTML=akLinked()||akPhone() ? `<details class="akd" ${akOpen?"open":""}><summary>decks</summary>${head}${rows||`<span class="mute small">…</span>`}${btns}</details>` : btns;
  const dt=el.querySelector("details"); if (dt) dt.ontoggle=()=>akOpen=dt.open;
  const c=$("#akc"); if (c) c.onclick=akConnect;
  const r=$("#akr"); if (r) r.onclick=()=>akRefresh(true);
  const s=$("#aks"); if (s) s.onclick=akSendBox;
  if (!akPhone() && Date.now()-akLast>60000) akRefresh(false);   // on a laptop, quietly look for Anki: no click needed
}
async function akRefresh(loud){
  if (akBusy) return; akBusy=true;
  // pull in reviews done on the phone: always on a click, and quietly at most every 10 min
  if (loud || Date.now()-akSynced>600000){ try{ await ak("sync",{},60000); akSynced=Date.now(); }catch(e){} }
  try{ await akRead(); localStorage.setItem(AK_LS,"1"); }catch(e){ akLast=Date.now(); if (loud) toast("anki isn't open"); akBusy=false; return; }
  akBusy=false; if ($("#anki")) todayPage();
}
async function akConnect(){
  toast("check anki for a popup");
  try{ const p=await ak("requestPermission",{},60000);
    if (!p||p.permission!=="granted") return toast("anki said no");
    localStorage.setItem(AK_LS,"1"); toast("anki connected"); akRefresh(true);
  }catch(e){ toast("open anki (with AnkiConnect) on this laptop first"); }
}
const akWhere=(s,u)=>`${s.name.replace("Sports, Exercise and Health Science","SEHS")} · ${u.name}`;   // shown at the top of every card front
const AK_TPL={Front:"<div class=where>{{Where}}</div>{{Front}}", Back:"{{FrontSide}}<hr id=answer>{{Back}}"};
async function akCards(sid){   // every site flashcard for one subject, shaped as Anki notes
  const sub=await loadSubject(sid), s=DB.subjects.find(x=>x.id===sid), clean=t=>String(t).replace(/::/g,":").trim();
  const tag=t=>String(t).replace(/[\s:"]+/g,"_");
  return sub.units.flatMap(u=>deck(u,sid).map(c=>({key:c.key, deck:`IB::${clean(s.name)}::${clean((u.code?u.code+" ":"")+u.name)}`,
    tags:["ib-revision", `ib::${sid}::${tag(c.s||u.code||u.file)}`],
    f:{Front:fmt(c.f), Back:c.b.length>250?`<div style="text-align:left">${fmt(c.b)}</div>`:fmt(c.b), Where:esc(akWhere(s,u)), Key:c.key}})));
}
async function akSendBox(){
  const counts={}; for (const s of DB.subjects) counts[s.id]=(await akCards(s.id)).length;
  const m=document.createElement("div"); m.className="modal";
  m.innerHTML=`<div class="card"><h2>send site cards to anki</h2>
    <p class="small mute">Goes into IB::subject::unit decks. Sending again only adds new cards and updates changed ones. Your Anki progress is kept.</p>
    <div class="stack">${DB.subjects.map(s=>`<label class="small" style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" data-sid="${s.id}" checked> ${esc(s.name)} <span class="mute">· ${counts[s.id]} cards</span></label>`).join("")}</div>
    <p class="small mute" id="akp" style="min-height:1.4em"></p>
    <div class="row" style="justify-content:flex-end"><button class="btn ghost sm" data-n>cancel</button><button class="btn sm" data-y>send</button></div></div>`;
  document.body.appendChild(m);
  m.querySelector("[data-n]").onclick=()=>m.remove();
  m.querySelector("[data-y]").onclick=async e=>{
    const sids=[...m.querySelectorAll("[data-sid]:checked")].map(x=>x.dataset.sid); if (!sids.length) return;
    e.target.disabled=true; m.querySelector("[data-n]").disabled=true;
    const say=t=>{ m.querySelector("#akp").textContent=t; };
    try{ const n=await akSend(sids,say); say(`${n.add} added · ${n.upd} updated · ${n.same} already there${n.fail?" · "+n.fail+" failed":""}`);
      m.querySelector("[data-n]").disabled=false; m.querySelector("[data-n]").textContent="close"; akRefresh(false);
    }catch(err){ say("stopped: "+err.message); e.target.disabled=false; m.querySelector("[data-n]").disabled=false; }
  };
}
async function akSend(sids, say){
  say("checking anki…");
  if (!(await ak("modelNames")).includes(AK_MODEL)) await ak("createModel",{modelName:AK_MODEL, inOrderFields:["Front","Back","Where","Key"],
    css:".card{font-family:system-ui,sans-serif;font-size:20px;line-height:1.45;text-align:center;color:#1c1c1c;background:#fff;padding:12px}.where{font-size:13px;color:#888;margin-bottom:14px}.nightMode .card,.card.nightMode{color:#eee;background:#1e1e1e}",
    cardTemplates:[{Name:"Card 1", ...AK_TPL}]});
  else { const t=await ak("modelTemplates",{modelName:AK_MODEL}), n=Object.keys(t)[0];   // older cards showed the subject on the back only
    if (t[n].Front!==AK_TPL.Front||t[n].Back!==AK_TPL.Back) await ak("updateModelTemplates",{model:{name:AK_MODEL, templates:{[n]:AK_TPL}}}); }
  const want=[]; for (const sid of sids) want.push(...await akCards(sid));
  say("reading what's already in anki…");
  const ids=await ak("findNotes",{query:`"note:${AK_MODEL}"`}), have={};
  for (let i=0;i<ids.length;i+=500) for (const n of await ak("notesInfo",{notes:ids.slice(i,i+500)},30000)) have[n.fields.Key.value]=n;
  const add=[], upd=[], retag={}; let same=0;
  for (const c of want){ const h=have[c.key];
    if (!h){ add.push(c); continue; }
    for (const t of c.tags) if (!(h.tags||[]).includes(t)) (retag[t]=retag[t]||[]).push(h.noteId);
    if (["Front","Back","Where"].some(f=>h.fields[f].value!==c.f[f])) upd.push({id:h.noteId,fields:c.f}); else same++; }
  for (const [t,ns] of Object.entries(retag)) await ak("addTags",{notes:ns, tags:t},60000);
  for (const d of new Set(add.map(c=>c.deck))) await ak("createDeck",{deck:d});
  let fail=0;
  for (let i=0;i<add.length;i+=200){ say(`adding ${Math.min(i+200,add.length)}/${add.length}…`);
    const res=await ak("addNotes",{notes:add.slice(i,i+200).map(c=>({deckName:c.deck, modelName:AK_MODEL, fields:c.f, tags:c.tags, options:{allowDuplicate:true}}))},60000);
    fail+=res.filter(x=>x==null).length; }
  for (let i=0;i<upd.length;i+=200){ say(`updating ${Math.min(i+200,upd.length)}/${upd.length}…`);
    await ak("multi",{actions:upd.slice(i,i+200).map(n=>({action:"updateNoteFields",params:{note:n}}))},60000); }
  say("syncing to ankiweb…"); try{ await ak("sync",{},60000); }catch(e){}
  return {add:add.length-fail, upd:upd.length, same, fail};
}

/* ---------- backup: a copyable code holding all progress ---------- */
function backupBox(){
  const {timer, ...keep}=S, code=JSON.stringify({v:1, at:Date.now(), S:keep});
  const m=document.createElement("div"); m.className="modal";
  m.innerHTML=`<div class="card"><h2>backup</h2><textarea class="ans" id="bkt" style="min-height:120px;font-size:12px">${esc(code)}</textarea>
    <div class="row" style="justify-content:space-between;margin-top:12px"><button class="btn ghost sm" data-n>close</button><span class="row"><button class="btn ghost sm" data-r>restore</button><button class="btn sm" data-c>copy</button></span></div></div>`;
  document.body.appendChild(m);
  const ta=m.querySelector("#bkt");
  m.querySelector("[data-n]").onclick=()=>m.remove();
  m.querySelector("[data-c]").onclick=async()=>{ ta.select(); try{ await navigator.clipboard.writeText(ta.value); toast("copied"); }catch(e){ toast("select all and copy"); } };
  m.querySelector("[data-r]").onclick=()=>{
    if (ta.value===code){ ta.value=""; ta.placeholder="paste a backup here, then tap restore"; ta.focus(); return; }
    let B; try{ B=JSON.parse(ta.value.trim()); }catch(e){ return toast("that isn't a backup"); }
    if (!B||!B.S) return toast("that isn't a backup");
    const ids=new Set([...DB.subjects.map(s=>s.id)]);
    for (const sid of ids){ const p=sid+":", pick=x=>Object.fromEntries(Object.entries(B.S[x]||{}).filter(([k])=>k.startsWith(p)));
      mergeIn(sid,{q:pick("q"),w:pick("w"),fc:pick("fc"),p1:(B.S.p1||{})[sid]||null,rs:0}); DIRTY.add(sid); }
    mergeIn("_me",{day:B.S.day||{}, goals:B.S.goals||[], accFrom:B.S.accFrom||null}); DIRTY.add("_me");
    save(); m.remove(); toast("restored"); route();
  };
}
/* ---------- home ---------- */
function subjectSwitcher(onToday){
  return `<div class="subjs"><button class="subj ${onToday?"on":""}" data-s="today">today</button>${DB.subjects.map(s=>`<button class="subj ${!onToday&&s.id===S.subj?"on":""}" data-s="${s.id}"><i style="background:${s.color||"var(--acc)"}"></i>${esc(s.name)}${s.level?` <span class="mute">${esc(s.level)}</span>`:""}</button>`).join("")}</div>`;
}
function home(tab){
  const sid = S.subj, M = SUB.meta;
  if (S.tab[sid]!==tab){ S.tab[sid]=tab; save(); }
  const all = SUB.units.flatMap(practiceItems), st = stats(sid, all);
  app.innerHTML = `${subjectSwitcher()}
  <div class="hello"><h1>${esc(M.name)}${M.level?` <span class="mute" style="font-weight:500">${esc(M.level)}</span>`:""}</h1>
    ${M.tagline?`<p class="mute">${esc(M.tagline)}</p>`:""}
    <div class="row small mute" style="margin-top:8px"><span>${plural(all.length,"practice question")}</span><span>·</span><span>${st.tried} tried</span>${st.pct!=null?`<span>·</span><span>${st.pct}% correct</span>`:""}</div>
  </div>
  ${(M.links||[]).length?`<div class="tools" style="margin-bottom:14px">${M.links.map(l=>`<a class="tool" href="${esc(l.href)}" target="_blank" rel="noopener"><b>${esc(l.t)}</b><span>${esc(l.d||"")}</span></a>`).join("")}</div>`:""}
  <div id="wk"></div>
  <div class="tabs"><button data-tab="topics" class="${tab==="topics"?"on":""}">Topics</button><button data-tab="exam" class="${tab==="exam"?"on":""}">Exam content</button></div>
  <div id="pane"></div>
  <p class="foot"><button id="rst">Reset ${esc(M.name)} progress</button></p>`;
  app.querySelectorAll("[data-s]").forEach(b=>b.onclick=()=>go(b.dataset.s==="today"?"#/today":"#/"+b.dataset.s));
  app.querySelectorAll("[data-tab]").forEach(b=>b.onclick=()=>go("#/"+sid+(b.dataset.tab==="exam"?"/exam":"/topics")));
  topicScores([sid]).then(w=>{ const el=$("#wk"); if (!el||!w.length) return;
    el.innerHTML=`<div class="sec"><h2>Weakest right now</h2></div><div class="panel" style="margin-bottom:14px">${weakRows(w.slice(0,5))}</div>`; bindGo(el); });
  $("#rst").onclick=()=>confirmBox(`Reset all saved quiz scores, written answers and flashcards for ${M.name}? Your Paper 1 questions are kept.`,()=>{
    for (const k of Object.keys(S.q)) if (k.startsWith(sid+":")) delete S.q[k];
    for (const k of Object.keys(S.w)) if (k.startsWith(sid+":")) delete S.w[k];
    for (const k of Object.keys(S.fc)) if (k.startsWith(sid+":")) delete S.fc[k];
    for (const k of Object.keys(S.pp)) if (k.startsWith(sid+":")) delete S.pp[k];
    injectPP(sid, SUB.units);
    S.rs=S.rs||{}; S.rs[sid]=Date.now();
    save(); route();
  },"Reset");
  const pane = $("#pane");
  if (tab==="topics"){
    pane.innerHTML = `<div class="sec"><h2>${esc(M.unitLabel||"Topics")}</h2></div><div class="units">${SUB.units.map(u=>{
      const s = stats(sid, practiceItems(u));
      return `<button class="unit" data-u="${u.file}"><span class="n">${esc(u.code||"")}</span><h3>${esc(u.name)}</h3><span class="d">${esc(u.blurb||"")}</span>
        <span class="m"><span class="meter"><i style="width:${s.mast}%"></i></span><span>${s.total?`${s.mastered}/${s.total} secure`:"Notes only"}${s.pct!=null?` · <span class="dot ${dotCls(s.pct)}"></span>${s.pct}%`:""}</span></span></button>`;}).join("")}</div>`;
    pane.querySelectorAll("[data-u]").forEach(b=>b.onclick=()=>go(`#/${sid}/u/${b.dataset.u}`));
  } else examPane(pane);
  scrollTo(0,0);
}

function examPane(pane){
  const sid=S.subj, M=SUB.meta, E=M.exam||{}, secs=E.sections||[];
  const calcs = SUB.units.flatMap(u=>u.calc||[]), wr = SUB.units.flatMap(u=>u.written||[]), mcq = SUB.units.flatMap(u=>u.mcq||[]);
  const terms = SUB.units.reduce((a,u)=>a+allTerms(u).length,0);
  const p1 = (S.p1[sid]||{qs:[]}).qs.length;
  const flags = SUB.units.reduce((a,u)=>a+(u.flags||[]).length,0) + (M.flags||[]).length;
  const nP = (window.REV_PAPERN||{})[sid];
  const T = {
    papers: nP?`<button class="tool hot" data-x="papers"><b>Past papers</b><span>${plural(nP,"paper")} · timed · marked</span></button>`:"",
    p1:   `<button class="tool hot" data-x="p1"><b>${esc((E.p1&&E.p1.title)||"Paper 1 pre-release")}</b><span>${p1?plural(p1,"question")+" added":"Add your own questions and write answers"}</span></button>`,
    calc: calcs.length?`<button class="tool" data-x="calc"><b>All calculations</b><span>${calcs.length}</span></button>`:"",
    mixed: mcq.length?`<button class="tool" data-x="mixed"><b>Mixed quiz</b><span>20 · every unit</span></button>`:"",
    written: wr.length?`<button class="tool" data-x="written"><b>All exam questions</b><span>${wr.length}</span></button>`:"",
    glossary: terms?`<button class="tool" data-x="glossary"><b>Glossary</b><span>${terms}</span></button>`:"",
    print: wr.length?`<button class="tool" data-x="print"><b>Print a paper</b><span>pick units · markscheme</span></button>`:"",
    gaps: flags?`<button class="tool" data-x="gaps"><b>Gaps in my notes</b><span>${flags}</span></button>`:""
  };
  pane.innerHTML = `<div class="sec"><h2>Exam content</h2></div><div class="tools">${["papers",...secs,"print"].map(s=>T[s]||"").join("")}</div>
   ${(E.papers||[]).length?`<div class="sec"><h2>The papers</h2>${E.papersSource?`<span class="mute">${esc(E.papersSource)}</span>`:""}</div><div class="card" style="overflow-x:auto"><table><tr><th>Paper</th><th>Time</th><th>Marks</th><th>What's in it</th></tr>${E.papers.map(p=>`<tr><td><b>${esc(p.paper)}</b></td><td>${esc(p.time||"")}</td><td>${esc(p.marks||"")}</td><td>${fmt(p.what||"")}</td></tr>`).join("")}</table></div>`:""}
   ${(E.tips||[]).length?`<div class="sec"><h2>Exam technique from your notes</h2></div><div class="card"><ul class="npts" style="margin:0">${E.tips.map(t=>`<li>${fmt(t)}</li>`).join("")}</ul></div>`:""}`;
  pane.querySelectorAll("[data-x]").forEach(b=>b.onclick=()=>{
    const x=b.dataset.x;
    if (x==="mixed"){ quitTo="#/"+sid+"/exam"; return runQuiz(shuffle(mcq).slice(0,20),"Mixed quick-fire",()=>examPane(pane)); }
    go(`#/${sid}/exam/${x}`);
  });
}

/* ---------- topic page ---------- */
function smartPick(sid, items, n){
  const pr = q => { const r=S.q[sid+":"+q.id]; return !r ? 1 : (r.last ? 2 : 0); };
  return shuffle(items).sort((a,b)=>pr(a)-pr(b)).slice(0,n);
}
function topicPage(u){
  const sid=S.subj, base=`#/${sid}/u/${u.file}`, items=practiceItems(u), st=stats(sid,items);
  const nCards=deck(u).length, nW=(u.written||[]).length, nC=(u.calc||[]).length, rdl=readList(u), rdn=rdl.filter(x=>rdVal(x)>=2).length;
  app.innerHTML = `<button class="back" id="bk">← ${esc(SUB.meta.name)}</button>
  <div class="thead"><div class="code">${esc(SUB.meta.unitWord||"Unit")} ${esc(u.code||"")}</div><h1>${esc(u.name)}</h1>
   ${u.blurb?`<p class="mute">${esc(u.blurb)}</p>`:""}
   ${items.length?`<div class="meter" style="margin-top:12px"><i style="width:${st.mast}%"></i></div>
   <div class="hint" style="margin-top:4px">${st.mastered}/${st.total} questions secure</div>`:""}</div>
  <div class="tools">
   <button class="tool" data-t="notes"><b>Read</b></button>
   ${rdl.length?`<button class="tool" data-t="reading"><b>Textbook</b><span>${rdn}/${rdl.length} sections read</span></button>`:""}
   ${nCards?`<button class="tool" data-t="flashcards"><b>Flashcards</b><span>${plural(nCards,"card")}</span></button>`:""}
   ${items.length?`<button class="tool hot" data-t="quiz"><b>Quick quiz</b><span>10 · mistakes first</span></button>`:""}
   ${nW?`<button class="tool" data-t="written"><b>${esc(SUB.meta.writtenLabel||"Exam questions")}</b><span>${nW}</span></button>`:""}
   ${nC?`<button class="tool" data-t="calc"><b>Calculations</b><span>${nC}</span></button>`:""}
  </div>
  ${u.tip?`<div class="card" style="margin-top:14px"><p class="lab">tip</p><p style="margin:0">${fmt(u.tip)}</p></div>`:""}
  ${(u.flags||[]).length?`<details class="flags" style="margin-top:18px"><summary><b>Gaps in your notes (${u.flags.length})</b></summary><ul>${u.flags.map(f=>`<li>${fmt(f)}</li>`).join("")}</ul></details>`:""}`;
  $("#bk").onclick=()=>go("#/"+sid+"/topics");
  const again = () => topicPage(u);
  app.querySelectorAll("[data-t]").forEach(b=>b.onclick=()=>{
    const t=b.dataset.t; quitTo=base;
    if (t==="quiz") return runQuiz(smartPick(sid, items, 10), u.name+" · Quick quiz", again);
    go(base+"/"+t);
  });
  scrollTo(0,0);
}

/* ---------- quiz (multiple choice + calculation) ---------- */
let R=null;
function runQuiz(items, title, again){
  if (!items.length) return toast("No questions here yet");
  R={items,title,again,i:0,score:0,log:[]};
  drawQ();
}
function quizHead(){
  const n=R.items.length;
  return `<div class="playhead"><button class="x" id="quit" aria-label="Quit">✕</button><div class="meter"><i style="width:${R.i/n*100}%"></i></div><span class="pill">${R.i+1}/${n}</span><span class="pill">✓ ${R.score}</span></div>`;
}
function bindQuit(){ $("#quit").onclick=()=>confirmBox("Leave this quiz? Answers so far are saved.",()=>{ R=null; quitTo?go(quitTo):route(); },"Leave"); }
function drawQ(){
  R.locked=false;
  const it=R.items[R.i], u=SUB.units.find(x=>x.file===it.unit), sub=(u.subtopics||[]).find(s=>s.id===it.s);
  const tag=`<div class="row"><span class="tag acc">${esc(it.s||u.code)}</span><span class="tag">${esc(sub?sub.title:u.name)}</span>${it.m?`<span class="tag">${it.m} marks</span>`:""}</div>`;
  const ctx = it.ctx?`<div class="ctx">${fmt(it.ctx)}</div>`:"";
  if (it.kind==="calc"){
    app.innerHTML=`${quizHead()}<div class="card">${tag}${ctx}<div class="qtext">${fmt(it.q)}</div>
      <div class="calcin"><input class="in" id="in" inputmode="decimal" placeholder="Your answer" autocomplete="off">${it.u?`<span class="unitlbl">${esc(it.u)}</span>`:""}</div>
      <div id="fb"></div><div id="tch" class="tch"></div><div class="actions"><span class="hint">Work it out on paper, then type the final number.</span><span class="row"><button class="btn ghost" id="skip">Show answer</button><button class="btn" id="sub">Check</button></span></div></div>`;
    bindQuit();
    const inp=$("#in"); inp.focus();
    inp.onkeydown=e=>{ if(e.key==="Enter") $("#sub")&&$("#sub").click(); };
    $("#sub").onclick=()=>{ const v=parseFloat(inp.value.replace(/[,£$€%\s]/g,"")); if(isNaN(v)) return inp.focus(); calcAnswer(it,v); };
    $("#skip").onclick=()=>calcAnswer(it,null);
    return;
  }
  const order = it.keep ? it.o.map((_,k)=>k) : shuffle(it.o.map((_,k)=>k));
  R.order=order;
  app.innerHTML=`${quizHead()}<div class="card">${tag}${ctx}<div class="qtext">${fmt(it.q)}</div>
    <div class="opts">${order.map((k,ix)=>`<button class="opt" data-k="${k}"><span class="k">${L[ix]}</span><span>${fmt(it.o[k])}</span></button>`).join("")}</div>
    <div id="fb"></div><div id="tch" class="tch"></div><div class="actions"><span class="hint">Tip: keys A–D, Enter for next</span><button class="btn" id="nx" style="display:none">${R.i+1<R.items.length?"Next →":"See results →"}</button></div></div>`;
  bindQuit();
  app.querySelectorAll(".opt").forEach(b=>b.onclick=()=>mcqAnswer(+b.dataset.k));
  $("#nx").onclick=nextQ;
  document.onkeydown=e=>{ if(!R||R.items[R.i]!==it) return; const ix=L.indexOf(e.key.toUpperCase()); if(ix>=0&&ix<order.length&&!R.locked) mcqAnswer(order[ix]); else if(e.key==="Enter"&&R.locked) nextQ(); };
}
// definitions only show once a question is answered: there are none in the exam
const quizTerms=it=>termChips($("#tch"), [it.q,it.ctx||"",...(it.o||[])].map(plain).join(" "), S.subj);
function mcqAnswer(k){
  if (R.locked) return; R.locked=true;
  const it=R.items[R.i], ok=k===it.a;
  app.querySelectorAll(".opt").forEach(b=>{ b.disabled=true; const kk=+b.dataset.k; if(kk===it.a) b.classList.add("ok"); else if(kk===k) b.classList.add("bad"); });
  if (ok) R.score++; { const p=app.querySelectorAll(".playhead .pill"); if(p[1]) p[1].textContent="✓ "+R.score; }
  R.log.push({it,ok,k}); record(S.subj,it,ok);
  $("#fb").innerHTML=`<div class="fb ${ok?"good":"no"}"><h4>${ok?"✓ Correct":"✗ Not quite"}</h4>${it.w?`<p>${fmt(it.w)}</p>`:""}</div>`;
  quizTerms(it);
  $("#nx").style.display=""; $("#nx").focus();
}
function calcAnswer(it,v){
  if (R.locked) return; R.locked=true;
  const tol = it.tol ?? Math.max(0.01, Math.abs(it.ans)*0.01);
  const ok = v!=null && Math.abs(v-it.ans) <= tol;
  if (ok) R.score++; { const p=app.querySelectorAll(".playhead .pill"); if(p[1]) p[1].textContent="✓ "+R.score; }
  R.log.push({it,ok,v}); record(S.subj,it,ok);
  $("#in").disabled=true;
  $("#fb").innerHTML=`<div class="fb ${ok?"good":"no"}"><h4>${ok?"✓ Correct":"Answer: "+esc(it.ansText||it.ans)+(it.u?" "+esc(it.u):"")}</h4>
    ${it.formula?`<div class="formula">${fmt(it.formula)}</div>`:""}
    ${(it.steps||[]).length?`<p class="lab" style="margin-top:10px">Worked answer</p><ol class="steps">${it.steps.map(s=>`<li>${fmt(s)}</li>`).join("")}</ol>`:""}
    ${it.w?`<p>${fmt(it.w)}</p>`:""}</div>`;
  quizTerms(it);
  const a=$(".actions"); a.innerHTML=`<span class="hint">${ok?"":"Check each step against yours."}</span><button class="btn" id="nx">${R.i+1<R.items.length?"Next →":"See results →"}</button>`;
  $("#nx").onclick=nextQ; $("#nx").focus();
}
function nextQ(){ R.i++; if (R.i<R.items.length) drawQ(); else results(); }
function results(){
  document.onkeydown=null;
  const n=R.items.length, pct=Math.round(R.score/n*100);
  const msg = pct>=90?"Excellent.":pct>=70?"Strong. Review the misses below.":pct>=50?"Solid base. Read the explanations and go again.":"Keep going: read the explanations, then retry.";
  const by={}; R.log.forEach(l=>{ const k=l.it.s||"?"; by[k]=by[k]||{c:0,n:0}; by[k].n++; if(l.ok) by[k].c++; });
  const miss=R.log.filter(l=>!l.ok);
  app.innerHTML=`<div class="card" style="text-align:center"><span class="tag acc">${esc(R.title)}</span><div class="big">${pct}%</div><p style="font-weight:650;font-size:18px;margin:4px 0">${msg}</p><p class="mute">${R.score}/${n} correct</p>
    <div class="row" style="justify-content:center;margin-top:14px"><button class="btn ghost" id="bk">Done</button><button class="btn" id="ag">Go again</button></div></div>
    ${Object.keys(by).length>1?`<div class="sec"><h2>By section</h2></div><div class="card"><table><tr><th>Section</th><th>Score</th></tr>${Object.entries(by).sort().map(([k,v])=>`<tr><td>${esc(k)}</td><td><span class="dot ${dotCls(Math.round(v.c/v.n*100))}"></span>${v.c}/${v.n}</td></tr>`).join("")}</table></div>`:""}
    ${miss.length?`<div class="sec"><h2>Review your misses</h2></div><div class="review">${miss.map(l=>`<div class="rv"><span class="tag acc">${esc(l.it.s||"")}</span><p style="font-weight:600;white-space:pre-line">${fmt(l.it.q)}</p>
      <div class="a">✓ ${l.it.kind==="calc"?esc(l.it.ansText||l.it.ans)+(l.it.u?" "+esc(l.it.u):""):fmt(l.it.o[l.it.a])}</div>${l.it.w?`<p class="mute">${fmt(l.it.w)}</p>`:""}</div>`).join("")}</div>`:""}`;
  const again=R.again, items=R.items, title=R.title;
  $("#bk").onclick=()=>{ R=null; quitTo?go(quitTo):route(); };
  $("#ag").onclick=()=>runQuiz(shuffle(items), title, again);
  scrollTo(0,0);
}

/* ---------- revision notes (whole unit on one page, for reading) ---------- */
function points(list){
  return `<ul class="npts">${list.map(p=>Array.isArray(p)?`<li>${fmt(p[0])}${points(p[1])}</li>`:`<li>${fmt(p)}</li>`).join("")}</ul>`;
}
function blocks(list){
  return list.map(b=>{
    if (b.h) return `<h3 style="margin:16px 0 6px">${fmt(b.h)}</h3>`;
    if (b.p) return `<p>${fmt(b.p)}</p>`;
    if (b.box) return `<div class="fbox">${b.t?`<p class="lab">${esc(b.t)}</p>`:""}<p style="margin:0">${fmt(b.box)}</p></div>`;
    if (b.table) return `<div style="overflow-x:auto;margin:10px 0"><table>${b.table.map((r,i)=>`<tr>${r.map(c=>i?`<td>${fmt(String(c))}</td>`:`<th>${fmt(String(c))}</th>`).join("")}</tr>`).join("")}</table></div>`;
    if (b.img) return `<figure style="margin:12px 0"><img src="${b.img}" alt="${esc(b.cap||"")}" loading="lazy" style="max-width:100%;height:auto;border-radius:10px;background:#fff">${b.cap?`<figcaption class="hint">${esc(b.cap)}</figcaption>`:""}</figure>`;
    return "";
  }).join("");
}
function notesPage(u, focus){
  const sid=S.subj, base=`#/${sid}/u/${u.file}`;
  app.innerHTML=`<button class="back" id="bk">← ${esc(u.name)}</button>
   <div class="thead"><div class="code">Revision notes · ${esc(SUB.meta.unitWord||"Unit")} ${esc(u.code||"")}</div><h1>${esc(u.name)}</h1></div>
   <div class="ntoc">${(u.subtopics||[]).map(s=>`<button data-j="${esc(s.id)}">${esc(s.id)}</button>`).join("")}</div>
   ${(u.subtopics||[]).map(s=>`<section class="card" id="s-${esc(s.id)}" style="margin-top:14px;scroll-margin-top:70px">
     <div class="row between"><h2>${esc(s.id)} ${esc(s.title)}</h2>${s.hl?'<span class="tag warn">HL only</span>':""}</div>
     ${s.intro?`<p class="mute">${fmt(s.intro)}</p>`:""}
     ${(s.points||[]).length?points(s.points):""}
     ${(s.blocks||[]).length?`<details class="more" ${(s.points||[]).length?"":"open"}><summary>Full notes</summary>${blocks(s.blocks)}</details>`:""}
     ${(s.formulas||[]).length?`<div class="fbox"><p class="lab">Formulas</p>${s.formulas.map(f=>`<div><b>${esc(f[0])}</b> = <code>${esc(f[1])}</code>${f[2]?` <span class="mute small">${fmt(f[2])}</span>`:""}</div>`).join("")}</div>`:""}
     ${(s.terms||[]).length?`<p class="lab" style="margin-top:14px">Key terms · tap to reveal</p><div class="terms">${s.terms.map(([a,b])=>`<button class="term"><b>${esc(a)}</b><span>${fmt(b)}</span></button>`).join("")}</div>`:""}
     ${s.mistake?`<div class="warnbox"><b>Common mistake:</b> ${fmt(s.mistake)}</div>`:""}
     ${(s.examples||[]).length?`<p class="lab" style="margin-top:14px">${esc(s.exLabel||"Examples from your notes")}</p>${points(s.examples)}`:""}
     ${s.source?`<p class="hint" style="margin-top:12px">Source: ${esc(s.source)}</p>`:""}
   </section>`).join("")}`;
  $("#bk").onclick=()=>go(base);
  app.querySelectorAll(".term").forEach(b=>b.onclick=()=>b.classList.toggle("on"));
  app.querySelectorAll("[data-j]").forEach(b=>b.onclick=()=>document.getElementById("s-"+b.dataset.j).scrollIntoView({behavior:"smooth"}));
  if (focus){ const el=document.getElementById("s-"+focus); if (el) setTimeout(()=>el.scrollIntoView(),30); } else scrollTo(0,0);
}

/* ---------- glossary ---------- */
function allTerms(u){
  const seen=new Set(), out=[];
  (u.subtopics||[]).forEach(s=>(s.terms||[]).forEach(([a,b])=>{ const k=a.toLowerCase(); if(!seen.has(k)){ seen.add(k); out.push({t:a,d:b,s:s.id,u}); } }));
  (u.glossary||[]).forEach(([a,b])=>{ const k=a.toLowerCase(); if(!seen.has(k)){ seen.add(k); out.push({t:a,d:b,s:"",u}); } });
  return out;
}
function glossaryPage(units, label, back){
  const list=units.flatMap(allTerms).sort((a,b)=>a.t.localeCompare(b.t));
  app.innerHTML=`<button class="back" id="bk">← Back</button><div class="thead"><div class="code">Glossary</div><h1>${esc(label)}</h1><p class="mute">${plural(list.length,"term")}</p></div>
    <input class="search" id="q" placeholder="Search terms and definitions…" autocomplete="off"><dl class="gl" id="gl"></dl>`;
  const draw=q=>{ q=q.trim().toLowerCase();
    const f=list.filter(x=>!q||x.t.toLowerCase().includes(q)||x.d.toLowerCase().includes(q));
    $("#gl").innerHTML=f.length?f.map(x=>`<dt>${esc(x.t)}</dt><dd>${fmt(x.d)}${units.length>1||x.s?`<small>${esc(units.length>1?x.u.code+" · ":"")}${esc(x.s)}</small>`:""}</dd>`).join(""):`<dd class="mute">No matches.</dd>`; };
  $("#q").oninput=e=>draw(e.target.value); draw("");
  $("#bk").onclick=()=>go(back); scrollTo(0,0);
}

/* ---------- textbook reading: what to read per subtopic, and how far you got ---------- */
const RD_LABELS=["not read","partly","read","re-read"];
function readList(u, sid=S.subj){
  const R=DB.subj[sid]&&DB.subj[sid].reading; if (!R||!R.units) return [];
  return (R.units[u.file]||[]).map(x=>({...x, id:x.id||x.s, key:qk(sid,"rd:"+u.file+"/"+(x.id||x.s)), sid, u}));
}
const rdVal = it => { const r=S.rd[it.key]; return r?r.v:0; };
// a section you've read can be planned again, but only much later (60 days since the last read) and only while its topic is weak
const RE_DAYS=60;
const rdAgain = it => { const r=S.rd[it.key]; if (!r||r.v<2) return false;
  const L=(r.log||[]).filter(x=>x[1]>=2).map(x=>x[0]).sort().pop(), t=L?new Date(L+"T12:00").getTime():(r.t||Date.now());
  return Date.now()-t>=RE_DAYS*864e5; };
const reReadOn = (it,day) => ((S.rd[it.key]||{}).log||[]).some(x=>x[0]===day&&x[1]===3);
// every change is logged with its day (S.rd[key].log = [[day, v], ...]) so each section shows when it was read
function rdSet(it, v){
  const o=S.rd[it.key]||{}, day=dayKey();
  if (v && ((o.v||0)<v || (v===3 && !reReadOn(it,day)))) bump("rd");   // counts toward today's reading task
  const log=(o.log||[]).filter(x=>x[0]!==day); if (v) log.push([day,v]);
  S.rd[it.key]={...o, v, t:Date.now(), log}; DIRTY.add(it.sid); save();
}
function rdNote(key, n){ const o=S.rd[key]; if (!o) return; S.rd[key]={...o, n:n.trim(), t:Date.now()}; DIRTY.add(key.split(":")[0]); save(); }
const rdDay = k => new Date(k+"T12:00").toLocaleDateString("en-GB",{day:"numeric",month:"short"}).toLowerCase();
function rdWhen(r){   // "read 14 dec · partly 12 dec · got up to p. 14"
  const log=(r.log&&r.log.length?r.log:[[dayKey(new Date(r.t||Date.now())), r.v]]).slice().reverse();
  return log.map(([d,v])=>`${RD_LABELS[v]} ${rdDay(d)}`).join(" · ")+(r.n&&r.v===1?` · got up to ${esc(r.n)}`:"");
}
// the next section to read after this one: on through the same subject's units, skipping ones already read
function nextRead(it){
  const sub=DB.subj[it.sid]; if (!sub) return null;
  const all=sub.units.flatMap(u=>readList(u,it.sid)), i=all.findIndex(x=>x.key===it.key);
  return [...all.slice(i+1), ...all.slice(0,Math.max(0,i))].find(x=>rdVal(x)<2)||null;
}
function rdSource(it){   // the book line for one reading item
  const R=DB.subj[it.sid].reading, out=[];
  if (it.pp) out.push(`${esc(R.book.split(" (")[0])} ${it.est?"about ":""}pp. ${esc(it.pp.replace("-","–"))}`);
  if (it.sec) out.push(`${esc(R.book.split(" (")[0])} · section ${esc(it.sec)}`);
  return out.join(" · ");
}
function rdKognity(it){
  const R=DB.subj[it.sid].reading;
  return (it.kg||[]).map(k=>`<a class="kg" href="${esc(R.kbase+k[2]+"/")}" target="_blank" rel="noopener"><span>${esc(k[0])}</span> ${esc(k[1])} ↗</a>`).join("");
}
function readingPage(u){
  const sid=S.subj, base=`#/${sid}/u/${u.file}`, list=readList(u), R=SUB.reading;
  const draw=()=>{
    const done=list.filter(x=>rdVal(x)>=2).length;
    app.innerHTML=`<button class="back" id="bk">← ${esc(u.name)}</button>
     <div class="thead"><div class="code">Textbook · ${done}/${list.length} read</div><h1>${esc(u.name)}</h1>
      <p class="mute small">${done}/${list.length} read${R&&R.book&&R.book!=="Kognity"?" · "+esc(R.book):""}${list.some(x=>x.kg)?" · Kognity links open in a new tab":""}</p>
      <div class="meter" style="margin-top:10px"><i style="width:${list.length?Math.round(done/list.length*100):0}%"></i></div></div>
     <div class="rdl">${list.map((x,i)=>{ const v=rdVal(x);
       return `<section class="card rd v${v}">
        <div class="row between"><b>${x.s?`<span class="mute">${esc(x.s)}</span> `:""}${esc(x.t)}</b>${x.s?`<a class="small" href="${base}/notes/${encodeURIComponent(x.s)}">notes</a>`:""}</div>
        ${rdSource(x)?`<p class="small" style="margin:6px 0 0">${rdSource(x)}</p>`:""}
        ${x.kg?`<div class="kgs">${rdKognity(x)}</div>`:""}
        <div class="seg">${RD_LABELS.map((l,n)=>`<button data-i="${i}" data-v="${n}" class="${v===n?"on":""}">${l}</button>`).join("")}</div>
        ${v===1?`<input class="rdn" data-rn="${esc(x.key)}" placeholder="got up to… (e.g. p. 14)" value="${esc(S.rd[x.key].n||"")}">`:""}
        ${v?`<p class="small mute" style="margin:6px 0 0">${rdWhen(S.rd[x.key])}</p>`:""}
       </section>`; }).join("")}</div>`;
    $("#bk").onclick=()=>go(base);
    app.querySelectorAll(".seg [data-v]").forEach(b=>b.onclick=()=>{ rdSet(list[+b.dataset.i], +b.dataset.v); const y=scrollY; draw(); scrollTo(0,y); });
    app.querySelectorAll("[data-rn]").forEach(b=>b.onchange=()=>rdNote(b.dataset.rn, b.value));
  };
  draw(); scrollTo(0,0);
}

/* ---------- flashcards ---------- */
function deck(u, sid=S.subj){
  // flashcards use the hand-picked topic terms; the long glossary list only feeds them when a unit has no topic terms
  // English: quote cards only (the user found concept/theme term cards useless); terms still show on the notes pages
  const own=(u.subtopics||[]).some(s=>(s.terms||[]).length), terms=sid==="english"?[]:allTerms(u).filter(x=>(x.s||!own)&&!(u.nocard||[]).includes(x.t));   // nocard: obvious terms cut on 14 Dec
  // u.deck (15 Dec): hand-cut exam-useful cards [front, back, subtopic, example/study line]; replaces term cards for that unit.
  // An optional 5th element is a clearer front to show. The key still comes from the first one, so Anki history is kept.
  // Cut terms stay in the notes and glossary, so any can be added back to the deck later.
  // English quote cards with a 4th element are fill-the-gap: those words are blanked on the front.
  const gap=(q,w)=>String(w).split(";").reduce((t,x)=>t.replace(x, x.split(/\s+/).map(()=>"_____").join(" ")),q);
  const cards=u.deck ? u.deck.map(c=>({id:"d:"+c[0],f:c[4]||c[0],b:c[1]+(c[3]?"\n\n"+c[3]:""),s:c[2]||""}))
    : terms.map(x=>({id:"t:"+x.t,f:x.t,b:x.d,s:x.s}));
  cards.push(...(u.cards||[]).map((c,i)=>({id:"c"+i, f:c[3]?c[0]+"\n\n"+gap(String(c[1]).split("\n\n")[0],c[3]):c[0], b:c[1], s:c[2]||""})));
  return cards.map(c=>({...c,key:qk(sid,u.file+"/"+c.id)}));
}
function flashcards(u){
  const base=`#/${S.subj}/u/${u.file}`, all=deck(u);
  let mode="all", list=shuffle(all), i=0, flip=false;
  const known=c=>S.fc[c.key]>0;
  const draw=()=>{
    if (!list.length){ app.innerHTML=`<button class="back" id="bk">← ${esc(u.name)}</button><div class="card" style="text-align:center;margin-top:12px"><h2>All cards known 🎉</h2><p class="mute">Every card in this deck is marked as known.</p><div class="row" style="justify-content:center;margin-top:12px"><button class="btn" id="rs">Start over with all cards</button></div></div>`;
      $("#bk").onclick=()=>go(base); $("#rs").onclick=()=>{ mode="all"; list=shuffle(all); i=0; draw(); }; return; }
    const c=list[i], nk=all.filter(known).length;
    app.innerHTML=`<button class="back" id="bk">← ${esc(u.name)}</button>
     <div class="row between" style="margin-top:8px"><h2>Flashcards</h2><span class="mute small">${nk}/${all.length} known</span></div>
     <div class="row" style="margin-top:10px"><button class="btn sm ${mode==="all"?"":"ghost"}" data-m="all">All cards</button><button class="btn sm ${mode==="left"?"":"ghost"}" data-m="left">Not known yet</button></div>
     <div class="fc-wrap"><button class="fc ${flip?"flip":""} ${c.b.length>165||c.b.split("\n").length>4?"long":""}" id="fc"><div class="fc-in"><div class="fc-f"><span class="tag">${esc(akWhere(DB.subjects.find(x=>x.id===S.subj),u))}</span><p>${fmt(c.f)}</p><span class="hint">Tap to flip</span></div><div class="fc-b"><p>${fmt(c.b)}</p></div></div></button></div>
     <p class="hint" style="text-align:center">${i+1} of ${list.length}${known(c)?" · marked known":""}</p>
     <div class="fc-nav"><button class="btn ghost" id="pv">←</button><button class="btn ghost" id="ag">Still learning</button><button class="btn" id="ok">Got it ✓</button><button class="btn ghost" id="nx">→</button></div>`;
    $("#bk").onclick=()=>go(base);
    $("#fc").onclick=()=>{ flip=!flip; $("#fc").classList.toggle("flip",flip); };
    const step=d=>{ i=(i+d+list.length)%list.length; flip=false; draw(); };
    $("#pv").onclick=()=>step(-1); $("#nx").onclick=()=>step(1);
    $("#ok").onclick=()=>{ S.fc[c.key]=Date.now(); bump("fc"); save(); if(mode==="left"){ list.splice(i,1); if(i>=list.length) i=0; flip=false; draw(); } else step(1); };
    $("#ag").onclick=()=>{ S.fc[c.key]=-Date.now(); bump("fc"); save(); step(1); };
    app.querySelectorAll("[data-m]").forEach(b=>b.onclick=()=>{ mode=b.dataset.m; list=shuffle(mode==="all"?all:all.filter(x=>!known(x))); i=0; flip=false; draw(); });
    document.onkeydown=e=>{ if(!$("#fc")) return; if(e.key===" "){ e.preventDefault(); $("#fc").click(); } if(e.key==="ArrowRight") step(1); if(e.key==="ArrowLeft") step(-1); };
  };
  draw(); scrollTo(0,0);
}

/* ---------- written questions with markschemes ---------- */
function suggestNext(list, not){
  const sid=S.subj, others=list.filter(q=>q!==not&&!(not&&twins(sid,q).includes(not))), fresh=others.filter(q=>!qRec(sid,q));
  if (fresh.length) return fresh[Math.floor(Math.random()*fresh.length)];
  const sc=q=>{ const r=qRec(sid,q); return (r.best||0)/q.m; }, done=others.sort((a,b)=>sc(a)-sc(b));
  return done[0]||null;
}
function writtenList(list, label, back, openId){
  const sid=S.subj;
  if (openId){ const q=list.find(x=>x.id===openId); if(q) return writtenQ(q, list, label, back); }
  const n=suggestNext(list), did=list.filter(q=>S.w[qk(sid,q.id)]).length;
  const row=q=>{ const r=S.w[qk(sid,q.id)]; return `<div class="qrow"><div class="g"><b>${esc(q.s||"")} · [${q.m}]</b>${r?` <span class="score">best ${r.best}/${q.m}</span>`:""}<div>${esc(q.q)}</div></div><button class="btn sm" data-q="${esc(q.id)}">${r?"again":"start"}</button></div>`; };
  app.innerHTML=`<button class="back" id="bk">← back</button><div class="thead"><div class="code">${did}/${list.length} done</div><h1>${esc(label)}</h1></div>
    ${n?`<h2 style="margin:14px 0 8px">next</h2><div class="qlist">${row(n)}</div><button class="btn ghost sm" id="oth" style="margin-top:8px">another</button>`:""}
    <details class="more" style="margin-top:18px"><summary>all ${list.length}</summary><div class="qlist" id="allq"></div></details>`;
  $("#bk").onclick=()=>go(back);
  const bind=()=>app.querySelectorAll("[data-q]").forEach(b=>b.onclick=()=>go(location.hash.split("/").slice(0, location.hash.includes("/exam/")?4:5).join("/")+"/"+encodeURIComponent(b.dataset.q)));
  app.querySelector("details.more").ontoggle=e=>{ const el=$("#allq"); if (e.target.open && !el.innerHTML){ el.innerHTML=list.map(row).join(""); bind(); } };
  const o=$("#oth"); if (o) o.onclick=()=>writtenList(list,label,back);
  bind(); scrollTo(0,0);
}
/* ---------- AI marking: calls Claude straight from the browser with the user's own API key ----------
   The key lives only in this device's localStorage (never synced). One call per marking, Claude Sonnet 5.5 at low effort:
   roughly 1-2k tokens in and a few hundred out, so about a penny or less per question. A result is kept with the answer
   (S.w[key].ai) and reused while the answer text is unchanged, so re-opening a question costs nothing. */
const AIK="ib-ai-key", AIM="claude-sonnet-5-5";
const aiKey=()=>localStorage.getItem(AIK)||"";
const plain=s=>String(s??"").replace(/<[^>]+>/g," ").replace(/&nbsp;/g," ").replace(/\s+/g," ").trim();
function aiBox(then){
  const m=document.createElement("div"); m.className="modal";
  m.innerHTML=`<div class="card"><h2>AI marking</h2>
    <p class="small mute">Paste an Anthropic API key. It stays on this device only: paste it on your phone too if you want AI marking there.
      Marking uses Claude Sonnet, about a penny per question.</p>
    <p class="small"><a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">make a key ↗</a> · add a few pounds of credit under Billing</p>
    <input class="in" id="aik" placeholder="sk-ant-…" autocomplete="off" value="">
    <div class="row" style="justify-content:space-between;margin-top:12px"><button class="btn ghost sm" data-n>close</button><span class="row">${aiKey()?`<button class="btn ghost sm" data-off>remove key</button>`:""}<button class="btn sm" data-y>save</button></span></div></div>`;
  document.body.appendChild(m);
  m.querySelector("[data-n]").onclick=()=>m.remove();
  const off=m.querySelector("[data-off]"); if (off) off.onclick=()=>{ localStorage.removeItem(AIK); m.remove(); toast("key removed"); };
  m.querySelector("[data-y]").onclick=()=>{ const k=m.querySelector("#aik").value.trim(); if (!k) return; localStorage.setItem(AIK,k); m.remove(); toast("AI marking on"); if (then) then(); };
}
const EXAMINER="You are an experienced, strict but fair IB examiner. Mark exactly as the markscheme says: credit a point only when the answer clearly makes it (equivalent wording is fine; vague, implied or merely listed ideas are not). Never award more than the question's marks. Speak to the student as \"you\", briefly and concretely.";
/* one Messages API call: returns the text of the reply. props = the reply must be JSON with exactly these properties */
async function aiPost(system, messages, props, max){
  const res=await fetch("https://api.anthropic.com/v1/messages",{method:"POST",headers:{
      "content-type":"application/json","x-api-key":aiKey(),"anthropic-version":"2026-10-21",
      "anthropic-beta":"server-side-fallback-2026-07-01","anthropic-dangerous-direct-browser-access":"true"},
    body:JSON.stringify({model:AIM, max_tokens:max, fallbacks:"default",
      output_config:{effort:"low", ...(props?{format:{type:"json_schema", schema:{type:"object", properties:props, required:Object.keys(props), additionalProperties:false}}}:{})},
      system, messages})});
  const j=await res.json().catch(()=>({}));
  if (!res.ok) throw new Error(res.status===401?"that API key didn't work":(j.error&&j.error.message)||("error "+res.status));
  if (j.stop_reason==="refusal") throw new Error("Claude declined this one");
  if (j.stop_reason==="max_tokens") throw new Error("the answer was cut off: try again");
  const t=(j.content||[]).filter(c=>c.type==="text").map(c=>c.text).join(""); if (!t.trim()) throw new Error("no answer came back");
  return t;
}
const aiCall=async(system, user, props, max=4000)=>JSON.parse(await aiPost(system, [{role:"user",content:user}], props, max));
/* the upgraded answer with the words the AI added highlighted (word-level LCS against your answer) */
function wordDiff(a, b){
  const A=a.split(/\s+/).filter(Boolean), B=b.split(/\s+/).filter(Boolean), n=A.length, m=B.length;
  if (n*m>400000) return esc(b);
  const norm=w=>w.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
  const L=Array.from({length:n+1},()=>new Uint16Array(m+1));
  for (let i=n-1;i>=0;i--) for (let j=m-1;j>=0;j--) L[i][j]=norm(A[i])===norm(B[j])?L[i+1][j+1]+1:Math.max(L[i+1][j],L[i][j+1]);
  const out=[]; let i=0,j=0;
  while (j<m){ if (i<n&&norm(A[i])===norm(B[j])){ out.push(esc(B[j])); i++; j++; } else if (i<n&&L[i+1][j]>=L[i][j+1]) i++; else { out.push(`<mark>${esc(B[j])}</mark>`); j++; } }
  return out.join(" ").replace(/<\/mark> <mark>/g," ");
}
async function aiMark(q, ans){
  const bands=!!q.bands, wantModel=q.m>=6 && !q.model && !(q.models||[]).length;
  const subj=(DB.subjects.find(s=>s.id===S.subj)||{}).name||"";
  const scheme=bands ? q.bands.map((b,i)=>`${i}. [${b.r} marks] ${b.d.map(plain).join(" / ")}`).join("\n")
                     : q.ms.map((x,i)=>`${i}. ${plain(x)}`).join("\n");
  const ctx=q.ctx?plain(q.ctxAI||q.ctx).slice(0,5000):"";   // ctxAI: the same sources with their figures described in words
  const psy=S.subj==="psychology";   // psychology: also point out vague everyday words that have a precise psychology term
  const ask = bands
    ? `Return: band = the number of the band this answer reaches; mark = the mark inside that band's range you would give; notes = up to 3 short sentences, each naming one concrete thing that would lift it to the next band; feedback = one or two sentences on the single most useful fix.`
    : `Return: awarded = the numbers of the markscheme points this answer clearly makes; notes = for each markscheme point in order, one short sentence: quote the few words that earned it, or say what was missing; feedback = one or two sentences on the single most useful fix (a missed demand of the command term, a point too vague to credit, or far more words than the marks need).`;
  const user=`Subject: IB ${subj}
Question (${q.m} marks): ${plain(q.q)}
${pracNote(q)?`Note: ${pracNote(q)}\n`:""}${ctx?`Source / context: ${ctx}\n`:""}${bands?"Markbands":"Markscheme points"} (numbered from 0):
${scheme}
${q.tip?`Examiner tip: ${plain(q.tip)}\n`:""}
Student answer:
"""
${ans}
"""

${ask}
upgrade = the student's own answer, rewritten to full marks with as few changes as possible: keep their wording wherever it already earns credit, and only add or fix what the markscheme needs (plain text, same paragraphs).${bands?" For a long essay, keep it to the paragraphs that need changing, joined by \"…\".":""}
${psy?`words = up to 6 places where you used a vague or everyday word or phrase where an IB psychology examiner expects a precise term (e.g. "brain chemical" → "neurotransmitter", "copying" → "observational learning / modelling", "the people in the study" → "participants", "proves" → "suggests / supports"): from = your exact words, to = the precise term or phrase, why = a few words on why it's better. Only real improvements; an empty list if your wording is already precise.\n`:""}${wantModel?`model = a full-mark answer to this question, written the way a strong IB student would write it in exam conditions (about ${q.m*25} words, no padding, plain text, paragraphs separated by blank lines).`:`model = an empty string.`}`;
  const props = bands
    ? {band:{type:"integer"}, mark:{type:"integer"}, notes:{type:"array",items:{type:"string"}}, feedback:{type:"string"}, upgrade:{type:"string"}, model:{type:"string"}}
    : {awarded:{type:"array",items:{type:"integer"}}, notes:{type:"array",items:{type:"string"}}, feedback:{type:"string"}, upgrade:{type:"string"}, model:{type:"string"}};
  if (psy) props.words={type:"array",items:{type:"object",properties:{from:{type:"string"},to:{type:"string"},why:{type:"string"}},required:["from","to","why"],additionalProperties:false}};
  const o=await aiCall(EXAMINER, user, props, 6000);
  if (bands) o.band=Math.max(0,Math.min(q.bands.length-1,o.band|0));
  else o.awarded=[...new Set((o.awarded||[]).filter(i=>Number.isInteger(i)&&i>=0&&i<q.ms.length))];
  return {...o, ans, at:Date.now()};
}

/* "your class practical": the real Paper 2 Section A names one method and all four questions are about that practical.
   Bank questions lose that, so say which practical is meant. */
function pracNote(q){
  if (!/class practical/i.test(q.q||"")) return "";
  const design=/design/i.test(q.ct||"");
  if (q.s==="Specimen P2") return design ? "Think of what you asked people about in your class interview or focus group, e.g. exam stress. Now plan a new study on that same topic where you watch people instead of asking them questions. Can't remember your topic? Practise with exam stress."
    : "This is about the interview or focus group you did in class (health and well-being unit). Can't remember it? Practise with a made-up one about exam stress, but use your real one in the exam.";
  if (design) return "Make up a new study here: it doesn't have to be one you did in class. If the question gives no topic, choose one, e.g. exam stress.";
  return "Pick one study you did in class that fits this question: your experiment, observation, interview or survey. In the real exam, the question tells you which one to use.";
}

/* ---------- ask about the markscheme: a short chat under a marked question ----------
   Kept with the answer in S.w[key].chat = [{u:1,x:your question},{x:reply},...] (last 20, synced per subject). Every question sends
   the question, markscheme, your current answer and the current mark again, so it can also judge an answer you've just changed. */
const ASKING=new Set();   // questions waiting for a reply
function askBox(el, sid, q, key, ans, mark){
  const chat=()=>(S.w[key]&&S.w[key].chat)||[];
  el.className="ask";
  el.innerHTML=`<p class="lab">Ask about this markscheme</p><div class="askm" aria-live="polite"></div>
    <form class="askf"><input class="askin" aria-label="Ask about this markscheme" placeholder="e.g. what does this mean?" autocomplete="off" maxlength="1000"><button class="btn ghost sm">ask</button></form>`;
  const box=el.querySelector(".askm"), inp=el.querySelector(".askin"), btn=el.querySelector("button");
  const draw=(pend,err)=>{
    box.innerHTML=chat().map(m=>`<div class="${m.u?"asku":"aska"}">${fmt(m.x)}</div>`).join("")+(pend?`<div class="asku">${fmt(pend)}</div><p class="hint">thinking…</p>`:"")
      +(err?`<p class="hint" style="color:var(--bad)">${esc(err)}</p>`:"")+(chat().length&&!pend?`<button type="button" class="linkb small" data-clear>clear chat</button>`:"");
    btn.disabled=!!pend;
    const c=box.querySelector("[data-clear]"); if (c) c.onclick=()=>{ const r={...S.w[key], t:Date.now()}; delete r.chat; S.w[key]=r; DIRTY.add(sid); save(); draw(); };
  };
  const ask=async()=>{
    const x=inp.value.trim(); if (!x||ASKING.has(key)) return;
    if (!aiKey()) return aiBox(ask);
    ASKING.add(key); inp.value=""; draw(x);
    try {
      let h=chat().slice(-12); while (h.length&&!h[0].u) h=h.slice(1);
      const reply=(await aiPost(askSystem(sid,q,ans(),mark()), [...h.map(m=>({role:m.u?"user":"assistant",content:m.x})),{role:"user",content:x}], null, 4000)).trim();
      S.w[key]={...(S.w[key]||{best:0}), chat:[...chat(),{u:1,x},{x:reply}].slice(-20), t:Date.now()}; DIRTY.add(sid); save(); draw();
    } catch(e){ draw("", e.message||String(e)); if (!inp.value) inp.value=x; }
    finally { ASKING.delete(key); }
  };
  el.querySelector("form").onsubmit=e=>{ e.preventDefault(); ask(); };
  draw();
}
function askSystem(sid, q, ans, mark){
  const subj=(DB.subjects.find(s=>s.id===sid)||{}).name||sid, ctx=q.ctx?plain(q.ctxAI||q.ctx).slice(0,5000):"", note=pracNote(q);
  return `You are an experienced IB ${subj} examiner and teacher. A student has marked an exam answer against the markscheme below and is asking you about the question, the markscheme or their mark.

Answer exactly what they ask, in plain words, usually in 2 to 4 sentences. Explain any term they seem unsure of. Where it helps, give the exact words that would earn the point. They find long writing hard, so suggest the shortest wording that gets the mark.
If they challenge a mark, reread their answer against that point: if they are right, say so and tell them to change the mark themselves (you can't); if not, say plainly what is missing.
Say when you are giving general subject knowledge or your own reading of a vague markscheme point rather than what it says. Never invent details of their own class practicals, lessons or teacher: ask them instead.
Write plain text, with **bold** only for a key term. No headings, tables or lists. Name markscheme points by what they say, not by number.

Question (${q.m} marks): ${plain(q.q)}
${note?`Note: ${note}\n`:""}${ctx?`Source / context: ${ctx}\n`:""}${q.bands?`Markbands:\n${q.bands.map(b=>`[${b.r} marks] ${b.d.map(plain).join(" / ")}`).join("\n")}`:`Markscheme points (any ${q.m} needed):\n${q.ms.map(x=>"- "+plain(x)).join("\n")}`}
${q.tip?`Examiner tip: ${plain(q.tip)}\n`:""}
Student's answer:
"""
${ans||"(left blank)"}
"""

${mark}`;
}

/* ---------- weekly pattern check: one AI call a week over the last 14 days of marked answers ----------
   Kept in S.coach {t, n, p:[{h,d}], f} and synced in "_me". Runs by itself on Today when it's a week old
   and this device has an API key. */
const findQ=(sid,id)=>{ const sub=DB.subj[sid]; if (!sub) return null; for (const u of sub.units){ const q=(u.written||[]).find(x=>x.id===id); if (q) return {u,q}; } return null; };
function coachItems(){
  const out=[], since=Date.now()-14*864e5;
  for (const [k,r] of Object.entries(S.w||{})){ if (!r||!r.dt||r.dt<since||!r.ans) continue;
    const i=k.indexOf(":"), sid=k.slice(0,i), f=findQ(sid,k.slice(i+1)); if (!f) continue;
    out.push({sid, q:f.q, r}); }
  return out.sort((a,b)=>b.r.dt-a.r.dt).slice(0,20);
}
let coachBusy=false, coachLast=0;   // coachLast: an automatic run is tried at most every 10 min, so a failing key doesn't loop
async function coachRun(force){
  if (!force && Date.now()-coachLast<6e5) return false; coachLast=Date.now();
  const items=coachItems(); if (coachBusy||items.length<3||!aiKey()) return false; coachBusy=true;
  const user=`These are an IB student's recent exam answers, each with the marks they got and the markscheme points they missed.

${items.map((x,i)=>`#${i+1} ${(DB.subjects.find(s=>s.id===x.sid)||{}).name||x.sid} · ${x.q.m} marks · got ${x.r.last??x.r.best}/${x.q.m}
Question: ${plain(x.q.q).slice(0,300)}
Missed: ${(x.r.miss||[]).map(i=>plain((x.q.ms||[])[i]||"")).filter(Boolean).join(" | ")||"(nothing listed)"}
Answer: ${String(x.r.ans).slice(0,3000)}${String(x.r.ans).length>3000?" [rest left out by the app, not by the student]":""}`).join("\n\n")}

${goalsText()?`Their goals: ${goalsText()}. Mention a goal only if a habit directly affects it.\n\n`:""}Find the habits that cost them marks across several answers (not one-off content gaps). Return: patterns = 0 to 3 items, only habits that really lost marks in at least two answers (an empty list is right if there are none; never pad it, and never comment on the data itself), each h = a short name for the habit (max 6 words) and d = one or two sentences saying what they do and exactly what to do instead; focus = one sentence: the single thing to work on this week. Never refer to answers by number: the student can't see the numbers, so name the topic instead.`;
  try { const o=await aiCall("You are an experienced IB examiner coaching one student. Be specific and blunt, speak to them as \"you\", no praise padding.", user,
      {patterns:{type:"array",items:{type:"object",properties:{h:{type:"string"},d:{type:"string"}},required:["h","d"],additionalProperties:false}}, focus:{type:"string"}}, 3000);
    S.coach={v:2, t:Date.now(), n:items.length, p:(o.patterns||[]).slice(0,3), f:o.focus||""}; DIRTY.add("_me"); save(); return true; }
  catch(e){ toast("weekly check: "+(e.message||e)); return false; }
  finally { coachBusy=false; }
}
function coachHtml(){
  const C=S.coach, n=coachItems().length;
  if (!C) return `<span class="mute small">${n<3?`after ${3-n} more marked answer${3-n===1?"":"s"} this shows what keeps costing you marks`:aiKey()?"checking your answers…":"needs AI marking turned on (paste your key on any question)"}</span>`;
  return `${C.f?`<p class="cfocus">${esc(C.f)}</p>`:""}${C.p.map(x=>`<details class="cpat"><summary>${esc(x.h)}</summary><span>${esc(x.d)}</span></details>`).join("")}
    <p class="small mute" style="margin:8px 0 0">from ${C.n} answers · ${ago(C.t)}${aiKey()&&n>=3?` · <button class="linkb" id="crun">check again</button>`:""}</p>`;
}

/* ---------- AI-written questions for weak topics whose question bank has run out ----------
   Kept in S.gq {"<sid>:<unit file>": [question,...]} (synced in "_me") and slotted into the unit's written list on load. */
function injectGQ(sid, units){
  for (const u of units){ const list=(S.gq||{})[sid+":"+u.file]; if (!list) continue; u.written=u.written||[];
    for (const q of list) if (!u.written.some(x=>x.id===q.id)) u.written.push({...q, unit:u.file}); }
}
async function genQ(x){
  const st=(x.u.subtopics||[]).find(t=>t.id===x.sub)||{};
  const terms=(st.terms||[]).map(t=>Array.isArray(t)?t.join(": "):t&&t.value?t.value.join(": "):plain(t)).join("\n");
  const have=(x.u.written||[]).filter(q=>q.s===x.sub).map(q=>"- "+plain(q.q)).join("\n");
  const subj=(DB.subjects.find(s=>s.id===x.sid)||{}).name||x.sid;
  const user=`Write one new IB ${subj} exam question on "${x.sub} ${st.title||x.title}", using only this content from the student's notes:
${plain(st.intro)}
${(st.points||[]).map(p=>"- "+plain(p)).join("\n")}
${terms}

Questions they have already done on this topic (write a different one):
${have||"(none)"}

Return: q = the question text, with a short scenario first if the question type needs one; m = marks (2 to 6); ct = its IB command term; ms = the markscheme, one point per item, at least m items, worded like an IB markscheme; tip = one sentence on how to get full marks.`;
  const o=await aiCall("You write IB exam questions and markschemes in the exact style of real IB papers for this subject.", user,
    {q:{type:"string"}, m:{type:"integer"}, ct:{type:"string"}, ms:{type:"array",items:{type:"string"}}, tip:{type:"string"}}, 3000);
  const q={id:"ai-"+Date.now().toString(36), s:x.sub, m:Math.max(1,Math.min(10,o.m|0)), ct:o.ct, q:o.q, ms:(o.ms||[]).filter(Boolean), tip:o.tip, ai:1};
  S.gq=S.gq||{}; const k=x.sid+":"+x.u.file; (S.gq[k]=S.gq[k]||[]).push(q); DIRTY.add("_me"); save();
  injectGQ(x.sid, DB.subj[x.sid].units);
  return q;
}

function writtenQ(q, list, label, back){
  const sid=S.subj, key=qk(sid,q.id), prev=S.w[key];
  const listHash=location.hash.split("/").slice(0,-1).join("/");
  app.innerHTML=`<button class="back" id="bk">← ${esc(label)} written questions</button>
   <div class="card" style="margin-top:8px"><div class="row"><span class="tag acc">${esc(q.s||"")}</span><span class="tag">${q.m} marks</span>${q.ai?`<span class="tag">AI-written</span>`:""}${q.ct?`<span class="tag">${esc(q.ct)}</span>`:""}</div>
   ${q.ctx?`<div class="ctx">${q.ctxTitle?`<b>${esc(q.ctxTitle)}</b>`:""}${q.ctxHtml?q.ctx:fmt(q.ctx)}</div>`:(q.ctxTitle?`<div class="ctx"><b>${esc(q.ctxTitle)}</b></div>`:"")}
   <div class="qtext">${fmt(q.q)} <span class="mark">[${q.m}]</span></div>${pracNote(q)?`<p class="pnote">${esc(pracNote(q))}</p>`:""}
   <textarea class="ans" id="ta" placeholder="Write your answer. Aim for ${q.m} clear, separate points…">${esc(prev&&prev.ans||"")}</textarea>
   <div class="hint" id="wc"></div><div id="tch" class="tch"></div><div id="fb"></div>
   <div class="actions"><span class="hint">${prev&&prev.n?`Best so far: ${prev.best}/${q.m}`:""}</span><span class="row"><button class="btn ghost" id="sub">mark it myself</button><button class="btn" id="ai">AI mark</button></span></div></div>`;
  const ta=$("#ta"), wc=()=>{ const n=ta.value.trim().split(/\s+/).filter(Boolean).length; $("#wc").textContent=plural(n,"word")+(n>q.m*35?` · that's long for ${q.m} marks`:""); };
  ta.oninput=()=>{ wc(); S.w[key]={...(S.w[key]||{best:0}),ans:ta.value,t:Date.now()}; save(); }; wc();
  $("#bk").onclick=()=>go(listHash);
  const show=()=>{ termChips($("#tch"), plain(q.q)+" "+plain(q.ctx||""), sid); q.bands?bandMark():msMark(); };   // terms only once you mark it, like the exam
  $("#sub").onclick=()=>{ if(q.lk) return msLockBox(); show(); };
  $("#ai").onclick=()=>{ if(q.lk) return msLockBox(); if(!ta.value.trim()) return toast("write an answer first");
    if (!aiKey()) return aiBox(()=>$("#ai").click()); show(); runAI(); };
  let api=null;   // set by msMark / bandMark: how to apply an AI result to the boxes
  let resave=()=>{}, saved=null;   // resave(auto) saves the current ticks; saved = this page's attempt, so saving again corrects it instead of counting twice
  async function runAI(){
    const ans=ta.value.trim(), old=S.w[key]&&S.w[key].ai;
    if (old && old.ans===ans){ api(old); return resave(true); }
    const st=$("#aist"); if (st) st.innerHTML=`<p class="hint">marking…</p>`;
    try { const r=await aiMark(q, ans); S.w[key]={...(S.w[key]||{best:0}), ai:r}; save(); api(r); resave(true); }   // the AI's mark is saved straight away
    catch(e){ if (st) st.innerHTML=`<p class="hint" style="color:var(--bad)">${esc(e.message||String(e))}</p>`; }
  }
  // what the chat is told about the mark: the AI marker's words plus the ticks as they are now
  const askMark=now=>{ const r=S.w[key]&&S.w[key].ai; return `Current mark: ${now}${r&&r.ans===ta.value.trim()?`\nWhat the AI marker told them: ${[r.feedback,...(r.notes||[])].filter(Boolean).join(" ")}${r.upgrade?`\nUpgraded answer they were shown: ${r.upgrade}`:""}`:""}`; };
  const aiOut=(r,head)=>`<div class="aifb"><p class="lab">AI examiner · ${head}</p><p>${esc(r.feedback||"")}</p>
    ${(r.words||[]).length?`<div class="words"><p class="lab">More precise wording</p><ul>${r.words.map(w=>`<li><s>${esc(w.from)}</s> → <b>${esc(w.to)}</b>${w.why?` <span class="mute">· ${esc(w.why)}</span>`:""}</li>`).join("")}</ul></div>`:""}
    ${r.upgrade?`<details style="margin-top:6px" open><summary class="lab" style="cursor:pointer">Your answer, upgraded (added words highlighted)</summary><p class="upg">${wordDiff(r.ans||"", r.upgrade)}</p></details>`:""}
    ${r.model?`<details style="margin-top:6px"><summary class="lab" style="cursor:pointer">Model answer (written by AI, not official)</summary><p style="white-space:pre-line;margin-top:6px">${esc(r.model)}</p></details>`:""}
    <p class="hint">Disagree? Change the ticks before you save.</p></div>`;
  function bandMark(){
    let pick=null;
    $("#fb").innerHTML=`<div class="fb"><h4>Markbands: pick the band your answer reaches</h4>
      ${!ta.value.trim()?`<p style="color:var(--bad)">You left this blank. Try writing something first: it sticks better.</p>`:""}
      <div id="aist"></div>
      <div class="ms">${q.bands.map((b,i)=>`<button class="msi" data-i="${i}"><span class="box">${esc(b.r)}</span><span>${b.d.map(fmt).join("<br>")}</span></button>`).join("")}</div>
      ${(q.models||[]).length?`<details style="margin-top:10px"><summary class="lab" style="cursor:pointer">Sample answers at each mark (${q.models.length})</summary>${q.models.map(m=>`<div class="ctx" style="white-space:pre-line;margin-top:8px">${fmt(m)}</div>`).join("")}</details>`:""}<div id="ask"></div></div>`;
    const btn=$("#sub"), aib=$("#ai"); aib.remove(); btn.className="btn"; btn.textContent="Pick a band"; btn.disabled=true;
    let got=null;
    askBox($("#ask"), sid, q, key, ()=>ta.value.trim(), ()=>askMark(pick?`${got}/${q.m}, in the ${pick.r} band`:"not marked yet"));
    const choose=(i,mark)=>{ app.querySelectorAll(".msi").forEach(x=>x.classList.toggle("on",+x.dataset.i===i)); pick=q.bands[i];
      got=mark??pick.top; btn.disabled=false; btn.textContent=`Save ${got}/${q.m} →`; };
    app.querySelectorAll(".msi").forEach(b=>b.onclick=()=>choose(+b.dataset.i));
    api=r=>{ const b=q.bands[r.band], lo=+(String(b.r).split(/[^0-9]+/)[0])||0, mk=Math.max(lo,Math.min(b.top,r.mark|0));
      choose(r.band, mk);
      $("#aist").innerHTML=aiOut(r, `band ${esc(b.r)} · ${mk}/${q.m}`)+((r.notes||[]).length?`<ul class="ainotes">${r.notes.map(n=>`<li>${esc(n)}</li>`).join("")}</ul>`:""); };
    btn.onclick=()=>{ if(pick) finish(got, []); };
    resave=auto=>{ if(pick) finish(got, [], auto); };
  }
  function msMark(){
    const ticks=new Set();
    $("#fb").innerHTML=`<div class="fb"><h4>Markscheme: tick the points you clearly made</h4>
      ${!ta.value.trim()?`<p style="color:var(--bad)">You left this blank. Try writing something first: it sticks better.</p>`:""}
      <div id="aist"></div>
      <div class="ms">${q.ms.map((x,i)=>`<button class="msi" data-i="${i}"><span class="box"></span><span>${fmt(x)}${prev&&prev.miss&&prev.miss.includes(i)?` <span class="tag">missed last time</span>`:""}<small class="why"></small></span></button>`).join("")}</div>
      ${q.tip?`<p style="margin-top:10px"><span class="lab">Tip</span><br>${fmt(q.tip)}</p>`:""}
      ${q.model?`<details style="margin-top:10px"><summary class="lab" style="cursor:pointer">Model answer</summary><p style="white-space:pre-line">${fmt(q.model)}</p></details>`:""}
      <p class="hint">${q.ms.length} points listed for ${q.m} marks${q.ms.length>q.m?": you only need "+q.m:""}.</p><div id="ask"></div></div>`;
    askBox($("#ask"), sid, q, key, ()=>ta.value.trim(), ()=>askMark(`${Math.min(ticks.size,q.m)}/${q.m}. Points ticked: ${[...ticks].map(i=>plain(q.ms[i])).join(" | ")||"none"}`));
    const btn=$("#sub"), aib=$("#ai"); btn.className="btn";
    const upd=()=>btn.textContent=`Save ${Math.min(ticks.size,q.m)}/${q.m} →`; upd();
    aib.className="btn ghost"; aib.onclick=()=>{ if(!ta.value.trim()) return toast("write an answer first"); if(!aiKey()) return aiBox(runAI); runAI(); };
    const set=(i,on)=>{ const b=app.querySelector(`.msi[data-i="${i}"]`); on?ticks.add(i):ticks.delete(i); b.classList.toggle("on",on); b.querySelector(".box").textContent=on?"✓":""; };
    app.querySelectorAll(".msi").forEach(b=>b.onclick=()=>{ const i=+b.dataset.i; set(i,!ticks.has(i)); upd(); });
    api=r=>{ q.ms.forEach((_,i)=>set(i, r.awarded.includes(i)));
      app.querySelectorAll(".msi").forEach(b=>{ const n=(r.notes||[])[+b.dataset.i]; b.querySelector(".why").textContent=n||""; });
      upd(); aib.remove();
      $("#aist").innerHTML=aiOut(r, `${Math.min(r.awarded.length,q.m)}/${q.m}`); };
    resave=auto=>{
      const got=Math.min(ticks.size,q.m);
      finish(got, got<q.m ? q.ms.map((_,i)=>i).filter(i=>!ticks.has(i)) : [], auto);   // markscheme points not made, for "you should know"
    };
    btn.onclick=()=>resave(false);
    app.querySelectorAll(".msi").forEach(b=>b.addEventListener("click",()=>{ const u=$("#upd"); if (u) u.textContent=`update to ${Math.min(ticks.size,q.m)}/${q.m}`; }));
  }
  function finish(got, miss, auto){
    const r=S.w[key]||{best:0};
    // a question already saved TODAY (this page or one opened earlier) is corrected, never counted twice: r.pb = best before that attempt
    if (!saved && r.n && r.dt && dayKey(new Date(r.dt))===dayKey()) saved={best:r.pb!=null?r.pb:(r.last>=r.best?0:r.best)};
    if (saved){ accLog(sid, q.unit, {wg:got-(r.last||0)}); S.w[key]={...r,t:Date.now(),ans:ta.value,best:Math.max(saved.best,got),last:got,miss}; save(); }   // correcting this attempt
    else { saved={best:r.best||0};
      S.w[key]={...r,t:Date.now(),dt:Date.now(),ans:ta.value,best:Math.max(r.best||0,got),last:got,n:(r.n||0)+1,miss,pb:r.best||0}; save(); bump("w"); bump("wm", q.m); accLog(sid, q.unit, {wm:q.m, wg:got}); }
    if (!auto) app.querySelectorAll(".msi").forEach(b=>b.disabled=true);
    const nx=suggestNext(list, q), d=dayRec(), left=WT()-(d.wm||0), ws=(d.plan&&d.plan.ws||[]).map(planQ).filter(Boolean);
    const plan=ws.find(Q=>{ const x=S.w[qk(Q.sid,Q.id)]; return !(x&&x.dt&&dayKey(new Date(x.dt))===dayKey()); });
    $(".actions").innerHTML=`<span class="hint">Saved${auto?" automatically":""}: ${got}/${q.m} · ${left>0?`${left} marks left today`:`today's ${WT()} marks done`}${auto?" · change the ticks if the AI got it wrong":""}</span><span class="row">${auto?`<button class="btn ghost" id="upd">update score</button>`:""}<button class="btn ghost" id="bl">all questions</button>${plan&&left>0?`<button class="btn" id="tq">next today →</button>`:nx?`<button class="btn" id="nq">next →</button>`:""}</span>`;
    $("#bl").onclick=()=>go(listHash);
    const ub=$("#upd"); if (ub) ub.onclick=()=>resave(false);
    const tq=$("#tq"); if (tq) tq.onclick=()=>go(`#/${plan.sid}/u/${plan.file}/written/${encodeURIComponent(plan.id)}`);
    const nq=$("#nq"); if (nq) nq.onclick=()=>go(listHash+"/"+encodeURIComponent(nx.id));
  }
  scrollTo(0,0);
}

/* ---------- past papers: sit a whole paper against the clock, then mark it ----------
   S.pp["<sid>:<paper id>"] = {t, st:"sit"|"done", used:seconds, end, ans:{}, got:{}, ai:{}, wd:{}, hist:[[finished,total]]}, synced per subject.
   A paper's questions join the question bank only once it has been sat (injectPP), so the daily draw can't spoil a paper. */
const ppSat=r=>!!(r&&(r.st==="done"||(r.hist||[]).length));
const ppTotal=r=>Object.values(r&&r.got||{}).reduce((a,b)=>a+b,0);
const ppGrade=(p,n)=>Object.keys(p.bounds||{}).sort((a,b)=>b-a).find(g=>n>=p.bounds[g])||null;
// some papers (SEHS school papers) are made of questions the bank already has: q.tag finds that copy, so both share one record
const ppBank=(units,q)=>{ if (!q.tag) return null; const re=new RegExp(q.tag.replace(/\./g,"\\.")+"(?!\\d)"); for (const u of units){ const b=((q.o?u.mcq:u.written)||[]).find(x=>re.test((q.o?x.w:x.ref)||"")); if (b) return b; } return null; };
const ppId=(p,q,units=SUB.units)=>(ppBank(units,q)||{}).id||"pp-"+p.id+"-"+q.id;
const ppUnit=(units,q)=>units.find(u=>(u.subtopics||[]).some(t=>t.id===q.s))||units[0];
const ppSrcs=(p,q)=>(q.src||[]).map(id=>(p.sources||[]).find(s=>s.id===id)).filter(Boolean);
const srcHtml=s=>`<div class="ppsrc"><h3>${esc(s.t)}</h3>${s.html}${s.img?`<img src="${s.img}" alt="${esc(s.alt||"")}">`:""}</div>`;
// a paper question in the same shape as a question-bank one, for the AI marker and the bank
const ppQ=(p,q)=>({id:"pp-"+p.id+"-"+q.id, pp:1, q:q.q.replace(/\*\*/g,""), m:q.m, ct:p.title+" · "+(q.ct||"Q"+q.n), s:q.s, ...(q.bands?{bands:q.bands}:{ms:q.ms}),
  ctx:ppSrcs(p,q).map(srcHtml).join(""), ctxHtml:1, ctxAI:ppSrcs(p,q).map(s=>`${s.t}: ${s.html.replace(/<\/(td|th|li|p)>/g," | ")}${s.alt?` [Figure: ${s.alt}]`:""}`).join("\n"),
  tip:q.tip?q.tip:(q.guide||[]).length?"the markscheme says a good answer may include (not limited to): "+q.guide.join(" / "):""});
function injectPP(sid, units){
  for (const u of units) if (u.written&&u.written.some(q=>q.pp)) u.written=u.written.filter(q=>!q.pp);
  for (const [k,p] of Object.entries(PAPERS)) if (k.startsWith(sid+":")&&ppSat(S.pp[k]))
    for (const q of p.questions){ if (ppBank(units,q)) continue; const u=ppUnit(units,q); (u.written=u.written||[]).push({...ppQ(p,q), unit:u.file}); }
  delete TWINS[sid];
}
const hms=s=>{ s=Math.max(0,Math.round(s)); return Math.floor(s/3600)+":"+String(Math.floor(s/60)%60).padStart(2,"0")+":"+String(s%60).padStart(2,"0"); };
// the paper Today offers: one you're in the middle of, then one still to mark, then a new one from your weakest subject that has any
function ppNext(scores){
  const all=Object.entries(PAPERS).map(([k,p])=>({k,p,sid:k.slice(0,k.indexOf(":")),r:S.pp[k]||{}})).filter(x=>DB.subj[x.sid]);
  const a=all.find(x=>x.r.st==="sit"); if (a) return {...a, t:"carry on with", v:`${Math.max(0,Math.round(a.p.time-(a.r.used||0)/60))} min left`};
  const b=all.find(x=>x.r.st==="done"&&x.p.questions.some(q=>(x.r.got||{})[q.id]==null)); if (b) return {...b, t:"finish marking", v:"not all marked"};
  const rank=sid=>{ const i=scores.findIndex(x=>x.sid===sid); return i<0?1e9:i; };
  const c=all.filter(x=>!ppSat(x.r)).sort((x,y)=>rank(x.sid)-rank(y.sid))[0]; return c?{...c, t:"sit a past paper", v:`${c.p.time} min`}:null;
}
function papersPage(id){
  const sid=S.subj, base=`#/${sid}/exam/papers`, k=sid+":"+id;
  if (id && PAPERS[k]){ const st=(S.pp[k]||{}).st; return st==="sit"?paperSit(k):st==="done"?paperMarks(k):paperStart(k); }
  const list=Object.entries(PAPERS).filter(([x])=>x.startsWith(sid+":"));
  app.innerHTML=`<button class="back" id="bk">← ${esc(SUB.meta.name)}</button><div class="thead"><h1>Past papers</h1></div>
    <div class="qlist">${list.map(([x,p])=>{ const r=S.pp[x]||{}, all=[...(r.hist||[]).map(h=>h[1]), ...(r.st==="done"&&p.questions.every(q=>r.got[q.id]!=null)?[ppTotal(r)]:[])], best=all.length?Math.max(...all):null, g=best!=null&&ppGrade(p,best);
      return `<div class="qrow"><div class="g"><b>${esc(p.title)}</b>${best!=null?` <span class="score">best ${best}/${p.marks}${g?` · grade ${g}`:""}</span>`:""}<div>${p.time} min · ${p.marks} marks · ${plural(p.questions.length,"question")}</div></div><button class="btn sm" data-p="${esc(p.id)}">${r.st==="sit"?"continue":r.st==="done"?"marks":"open"}</button></div>`; }).join("")}</div><div id="fb"></div>`;
  $("#bk").onclick=()=>go(`#/${sid}/exam`);
  app.querySelectorAll("[data-p]").forEach(b=>b.onclick=()=>go(base+"/"+encodeURIComponent(b.dataset.p)));
  if (!MS_OK) msLockBox();
  scrollTo(0,0);
}
function paperStart(k){
  const p=PAPERS[k], sid=S.subj;
  app.innerHTML=`<button class="back" id="bk">← Past papers</button><div class="card" style="margin-top:8px"><h1>${esc(p.title)}</h1>
    <p class="mute">${p.time} minutes · ${p.marks} marks · ${plural(p.questions.length,"question")}</p><p>${esc(p.intro||"")}</p>
    <p class="hint">The clock only runs while the paper is open, and you can pause it. Answers save as you type.</p>
    <div class="actions"><span></span><button class="btn" id="st">Start the clock</button></div></div>`;
  $("#bk").onclick=()=>go(`#/${sid}/exam/papers`);
  $("#st").onclick=()=>{ S.pp[k]={...(S.pp[k]||{}), st:"sit", used:0, ans:{}, got:{}, ai:{}, wd:{}, t:Date.now()}; save(); paperSit(k, true); };
  scrollTo(0,0);
}
function paperSit(k, running){
  const p=PAPERS[k], sid=S.subj, R=()=>S.pp[k], shown=new Set();   // R(): sync may swap the saved object, so always look it up
  app.innerHTML=`<div class="ppbar"><b>${esc(p.title)}</b><span id="clk"></span><span class="row"><button class="btn ghost sm" id="ps"></button><button class="btn sm" id="fin">Finish</button></span></div>
    <div id="pbody">${p.questions.map(q=>{ const src=ppSrcs(p,q).filter(s=>!shown.has(s.id)); src.forEach(s=>shown.add(s.id));
      return `${src.map(s=>`<div class="card ppcard">${srcHtml(s)}</div>`).join("")}<div class="card ppcard"><div class="qtext">${esc(q.n)}. ${fmt(q.q)} <span class="mark">[${q.m}]</span></div>${q.o?`<div class="ppopts" data-mc="${esc(q.id)}">${q.o.map((o,i)=>`<button class="opt${R().ans[q.id]===String(i)?" on":""}" data-i="${i}"><span class="k">${L[i]}</span><span>${fmt(o)}</span></button>`).join("")}</div></div>`:`
        <textarea class="ans" data-q="${esc(q.id)}" aria-label="Answer to question ${esc(q.n)}" style="min-height:${Math.min(420,90+q.m*24)}px">${esc(R().ans[q.id]||"")}</textarea><div class="hint" data-wc="${esc(q.id)}"></div></div>`}`; }).join("")}</div>
    <div class="card" id="pwait"><p style="margin:0">Paused. The questions are hidden until you carry on.</p></div>`;
  const wc=q=>{ const n=(R().ans[q.id]||"").trim().split(/\s+/).filter(Boolean).length; app.querySelector(`[data-wc="${q.id}"]`).textContent=n?plural(n,"word"):""; };
  app.querySelectorAll("[data-mc] .opt").forEach(b=>b.onclick=()=>{ const r=R(), id=b.parentNode.dataset.mc, same=r.ans[id]===b.dataset.i; r.ans[id]=same?"":b.dataset.i; r.t=Date.now();
    b.parentNode.querySelectorAll(".opt").forEach(x=>x.classList.toggle("on",!same&&x===b)); save(); });
  p.questions.filter(q=>!q.o).forEach(q=>{ wc(q); app.querySelector(`textarea[data-q="${q.id}"]`).oninput=e=>{ const r=R(); r.ans[q.id]=e.target.value; r.t=Date.now(); wc(q); save(); }; });
  let run=!!running, last=Date.now(), n=0; const bar=app.querySelector(".ppbar");
  const draw=()=>{ const left=p.time*60-R().used, c=$("#clk"); c.textContent=left>=0?hms(left):"+"+hms(-left)+" over"; c.classList.toggle("low",left<600);
    $("#ps").textContent=run?"Pause":"Carry on"; $("#pbody").hidden=!run; $("#pwait").hidden=run; };
  const keep=()=>{ try{ localStorage.setItem(KEY,JSON.stringify(S)); }catch(e){} };
  const tick=()=>{ const now=Date.now(), dt=(now-last)/1000; last=now; if (!run) return;
    const was=R().used; R().used+=Math.min(dt,90);   // a sleeping laptop doesn't eat the exam time
    if (was<p.time*60 && R().used>=p.time*60) toast("time's up: finish now, or carry on over time"); };
  const iv=setInterval(()=>{ if (!document.body.contains(bar)||!R()||R().st!=="sit"){ clearInterval(iv); return; } tick(); draw(); if (++n%10===0) keep(); },1000);
  $("#ps").onclick=()=>{ tick(); run=!run; R().t=Date.now(); save(); draw(); };
  $("#fin").onclick=()=>{ const blank=p.questions.filter(q=>!(R().ans[q.id]||"").trim()).length;
    confirmBox(blank?`Finish? ${plural(blank,"question")} left blank, which scores 0.`:"Finish the paper and mark it?",()=>{ tick(); const r=R(); r.st="done"; r.end=r.t=Date.now();
      p.questions.forEach(q=>{ const a=(r.ans[q.id]||"").trim();
        if (q.o){ r.got[q.id]=a===String(q.a)?1:0; const b=ppBank(SUB.units,q); if (a&&b) record(sid,b,a===String(q.a)); }   // multiple choice marks itself
        else if (!a) ppMark(k,q,0,true); });
      injectPP(sid, SUB.units); save(); clearInterval(iv); paperMarks(k); },"Finish"); };
  draw(); scrollTo(0,0);
}
/* save one question's mark: in the paper, in S.w (weak topics) and in today's totals. A later change corrects it instead of counting twice. */
function ppMark(k, q, got, blank, miss=[]){
  const p=PAPERS[k], sid=k.slice(0,k.indexOf(":")), r=S.pp[k], key=qk(sid,ppId(p,q,DB.subj[sid].units)), old=S.w[key]||{}, now=Date.now();
  const first=r.got[q.id]==null, unit=ppUnit(DB.subj[sid].units,q).file; r.wd=r.wd||{};
  r.got[q.id]=got; r.t=now;
  if (first){ r.wd[q.id]=now; S.w[key]={ans:r.ans[q.id]||"", best:Math.max(old.best||0,got), last:got, n:(old.n||0)+1, miss, pb:old.best||0, t:now, dt:now};
    if (!blank){ bump("w"); bump("wm",q.m); } accLog(sid,unit,{wm:q.m,wg:got}); }
  else if (old.dt===r.wd[q.id]){ if (dayKey(new Date(old.dt))===dayKey()) accLog(sid,unit,{wg:got-old.last});
    S.w[key]={...old, best:Math.max(old.pb||0,got), last:got, t:now}; }
  DIRTY.add(sid); save();
}
function paperMarks(k){
  const p=PAPERS[k], sid=S.subj, R=()=>S.pp[k], busy=new Set(), err={}, mc=p.questions.filter(q=>q.o), wr=p.questions.filter(q=>!q.o);
  app.innerHTML=`<button class="back" id="bk">← Past papers</button><div class="card" style="margin-top:8px" id="pph"></div>${mc.length?`<div class="card ppcard"><div class="row" style="justify-content:space-between"><div class="qtext" style="margin:0">Multiple choice</div><div class="ppset"><b>${mc.filter(q=>R().got[q.id]).length}/${mc.length}</b></div></div>
      ${mc.filter(q=>!R().got[q.id]).map(q=>{ const a=R().ans[q.id]; return `<div class="ctx"><p style="margin:0 0 6px"><strong>${esc(q.n)}.</strong> ${fmt(q.q)}</p>${a?`<p style="margin:0;color:var(--bad)">✗ ${L[a]}. ${fmt(q.o[a])}</p>`:`<p class="mute" style="margin:0">left blank</p>`}<p style="margin:0;color:var(--ok)">✓ ${L[q.a]}. ${fmt(q.o[q.a])}</p>${q.w?`<p class="mute" style="margin:6px 0 0">${fmt(q.w)}</p>`:""}</div>`; }).join("")}</div>`:""}
    ${wr.map(q=>`<div class="card ppcard" data-card="${esc(q.id)}"></div>`).join("")}`;
  $("#bk").onclick=()=>go(`#/${sid}/exam/papers`);
  const page=app.querySelector("#pph"), alive=()=>document.body.contains(page);
  const head=()=>{ const r=R(), left=p.questions.filter(q=>r.got[q.id]==null), tot=ppTotal(r), g=ppGrade(p,tot), over=r.used-p.time*60;
    page.innerHTML=`<div class="row" style="justify-content:space-between"><div><h1>${esc(p.title)}</h1><p class="mute" style="margin:2px 0 0">${hms(r.used)} used${over>0?` · ${hms(over)} over time`:""}</p></div>
      <div class="pptot"><b>${left.length?"–":tot}</b>/${p.marks}</div></div>
      <p>${left.length?`${plural(left.length,"question")} still to mark. Use AI mark, or set the marks yourself from the markscheme.`:g?`About a grade ${g} <span class="mute">(${esc(p.boundsFrom||"official boundaries")})</span>`:"No grade boundaries known for this paper."}</p>
      <div class="actions"><button class="btn ghost sm" id="ag">sit it again</button>${left.length?`<button class="btn" id="ai" ${busy.size?"disabled":""}>${busy.size?"marking…":"AI mark"}</button>`:""}</div>`;
    $("#ag").onclick=()=>confirmBox("Sit it again? Your total is kept, but these answers and marks are cleared.",()=>{ const r=R(), done=p.questions.every(q=>r.got[q.id]!=null);
      S.pp[k]={hist:[...(r.hist||[]),...(done?[[r.end,ppTotal(r)]]:[])], t:Date.now()}; injectPP(sid,SUB.units); save(); paperStart(k); },"Clear");
    const b=$("#ai"); if (b) b.onclick=runAI; };
  const card=q=>{ const r=R(), got=r.got[q.id], a=(r.ai||{})[q.id], el=app.querySelector(`[data-card="${q.id}"]`), ans=(r.ans[q.id]||"").trim();
    el.innerHTML=`<div class="row" style="justify-content:space-between;align-items:flex-start;flex-wrap:nowrap"><div class="qtext" style="margin:0">${esc(q.n)}. ${fmt(q.q)}</div>
        <div class="ppset"><button class="btn ghost sm" data-d="-1" aria-label="one mark less">−</button><b>${got==null?"–":got}/${q.m}</b><button class="btn ghost sm" data-d="1" aria-label="one mark more">+</button></div></div>
      <div class="ctx">${ans?esc(ans):"<i>left blank</i>"}</div>
      ${busy.has(q.id)?`<p class="hint">marking…</p>`:err[q.id]?`<p class="hint" style="color:var(--bad)">${esc(err[q.id])}</p>`:""}
      ${a?`<div class="aifb"><p class="lab">AI examiner · ${a.mark}/${q.m}</p><p>${esc(a.feedback||"")}</p>${(a.notes||[]).length?`<ul class="ainotes">${a.notes.map(n=>`<li>${esc(n)}</li>`).join("")}</ul>`:""}
        ${a.upgrade?`<details><summary class="lab" style="cursor:pointer">Your answer, upgraded</summary><p class="upg">${wordDiff(ans,a.upgrade)}</p></details>`:""}</div>`:""}
      <details class="ppms"><summary class="lab">Markscheme</summary>${q.bands?`<table>${q.bands.map(b=>`<tr><th>${esc(b.r)}</th><td>${b.d.map(fmt).join("<br>")}</td></tr>`).join("")}</table>`:`<ul>${q.ms.map((x,i)=>`<li>${a&&a.aw&&a.aw.includes(i)?`<span style="color:var(--ok)">✓</span> `:""}${fmt(x)}</li>`).join("")}</ul><p class="hint">${q.ms.length>q.m?`Any ${q.m} of these points.`:""}${q.tip?` ${esc(q.tip)}`:""}</p>`}
        ${(q.guide||[]).length?`<ul>${q.guide.map(x=>`<li>${fmt(x)}</li>`).join("")}</ul>`:""}</details>
      ${ppSrcs(p,q).length?`<details class="ppms"><summary class="lab">${esc(ppSrcs(p,q).map(s=>s.t).join(", "))}</summary>${ppSrcs(p,q).map(srcHtml).join("")}</details>`:""}${got!=null?`<div data-ask></div>`:""}`;
    const ab=el.querySelector("[data-ask]"); if (ab) askBox(ab, sid, ppQ(p,q), qk(sid,ppId(p,q)), ()=>(R().ans[q.id]||"").trim(), ()=>`Current mark: ${R().got[q.id]}/${q.m}${a?`\nWhat the AI marker told them: ${[a.feedback,...(a.notes||[])].filter(Boolean).join(" ")}${a.upgrade?`\nUpgraded answer they were shown: ${a.upgrade}`:""}`:""}`);
    el.querySelectorAll("[data-d]").forEach(b=>b.onclick=()=>{ const n=Math.max(0,Math.min(q.m,(got||0)+ +b.dataset.d)), open=[...el.querySelectorAll("details")].map(d=>d.open); ppMark(k,q,n); card(q); head();
      el.querySelectorAll("details").forEach((d,i)=>d.open=open[i]); }); };
  async function runAI(){
    if (!aiKey()) return aiBox(runAI);
    const todo=p.questions.filter(q=>R().got[q.id]==null&&!busy.has(q.id)); todo.forEach(q=>{ busy.add(q.id); delete err[q.id]; card(q); }); head();
    const next=async()=>{ const q=todo.shift(); if (!q) return;
      try{ const x=ppQ(p,q), o=await aiMark({...x, models:["-"]}, R().ans[q.id].trim());   // models set = don't write a long model answer
        let mark; if (q.bands){ const b=q.bands[o.band], lo=parseInt(b.r)||0; mark=Math.max(lo,Math.min(b.top,o.mark|0)); } else mark=Math.min(q.m,o.awarded.length);
        const r=R(); (r.ai=r.ai||{})[q.id]={mark, feedback:o.feedback, notes:(o.notes||[]).filter((_,i)=>q.bands||(mark<q.m&&!o.awarded.includes(i))).slice(0,3), upgrade:o.upgrade, ...(q.bands?{}:{aw:o.awarded})}; if (r.got[q.id]==null) ppMark(k,q,mark,false,q.bands||mark>=q.m?[]:q.ms.map((_,i)=>i).filter(i=>!o.awarded.includes(i))); else save(); }
      catch(e){ err[q.id]=e.message||String(e); }
      busy.delete(q.id); if (alive()){ card(q); head(); } return next(); };
    await Promise.all([next(),next(),next()]);
  }
  head(); wr.forEach(card); scrollTo(0,0);
}

/* ---------- calculations list ---------- */
function calcList(list, label, back){
  const sid=S.subj, st=stats(sid,list);
  app.innerHTML=`<button class="back" id="bk">← Back</button><div class="thead"><div class="code">Calculations</div><h1>${esc(label)}</h1>
    <p class="mute">Type the final number; every question has a worked answer. ${st.tried?`${st.mastered}/${st.total} secure.`:""}</p></div>
    <div class="row"><button class="btn" id="all">Do all ${list.length} (shuffled)</button>${st.tried>st.mastered?`<button class="btn ghost" id="wrong">Redo ones I got wrong</button>`:""}</div>
    <div class="qlist" style="margin-top:14px">${list.map((q,i)=>{ const r=S.q[qk(sid,q.id)];
      return `<div class="qrow"><div class="g"><b>${esc(q.s||"")}${q.topic?" · "+esc(q.topic):""}</b> ${r?(r.last?'<span class="score">✓</span>':'<span class="score" style="color:var(--bad)">✗</span>'):""}<div>${esc(q.q)}</div></div><button class="btn sm" data-i="${i}">Try</button></div>`;}).join("")}</div>`;
  $("#bk").onclick=()=>go(back);
  const here=location.hash; const again=()=>route();
  $("#all").onclick=()=>{ quitTo=here; runQuiz(shuffle(list), label+" · Calculations", again); };
  const w=$("#wrong"); if (w) w.onclick=()=>{ quitTo=here; runQuiz(shuffle(list.filter(q=>{const r=S.q[qk(sid,q.id)]; return r&&!r.last;})), label+" · Redo", again); };
  app.querySelectorAll("[data-i]").forEach(b=>b.onclick=()=>{ quitTo=here; runQuiz([list[+b.dataset.i]], label+" · Calculation", again); });
  scrollTo(0,0);
}

/* ---------- printable paper ---------- */
function printPage(){
  const sid=S.subj, M=SUB.meta, us=SUB.units.filter(u=>(u.written||[]).length);
  app.innerHTML=`<div class="noprint"><button class="back" id="bk">← Exam content</button>
   <div class="thead"><h1>Print a paper</h1></div>
   <div class="card stack">
    <div class="pchk">${us.map(u=>`<label><input type="checkbox" value="${u.file}" checked> ${esc(u.name)}</label>`).join("")}</div>
    <div class="row"><select class="in" id="pn">${[3,5,8,12].map(n=>`<option ${n===5?"selected":""}>${n}</option>`).join("")}</select><span class="small mute">questions</span>
     <label class="small"><input type="checkbox" id="pms" checked> markscheme at the end</label></div>
    <div class="row"><button class="btn" id="mk">make paper</button><button class="btn ghost" id="pr" disabled>print</button></div>
   </div>
   <p class="small mute" style="margin-top:12px">Official past papers: <a href="https://www.follettibstore.com/" target="_blank" rel="noopener">IB store ↗</a>, or ask your teacher for the school's copies.</p></div>
  <div id="sheet" class="sheet"></div>`;
  $("#bk").onclick=()=>go("#/"+sid+"/exam");
  $("#mk").onclick=()=>{
    const pick=[...app.querySelectorAll(".pchk input:checked")].map(x=>x.value), n=+$("#pn").value;
    const pool=SUB.units.filter(u=>pick.includes(u.file)).flatMap(u=>u.written||[]);
    if (!pool.length) return toast("pick at least one unit");
    const qs=smartPickW(sid,pool,n), tot=qs.reduce((a,q)=>a+(+q.m||0),0);
    $("#sheet").innerHTML=`<div class="ph"><b>${esc(M.name)}${M.level?" "+esc(M.level):""}</b><span>${tot} marks · about ${Math.round(tot*1.5)} min</span></div>
     ${qs.map((q,i)=>`<div class="pq"><p><b>${i+1}.</b> ${q.ctx?`<span class="pctx">${q.ctxTitle?`<b>${esc(q.ctxTitle)}</b><br>`:""}${q.ctxHtml?q.ctx:fmt(q.ctx)}</span>`:""}${fmt(q.q)} <b>[${q.m}]</b></p>${'<div class="pl"></div>'.repeat(Math.min(24,Math.max(6,q.m*2)))}</div>`).join("")}
     ${$("#pms").checked?`<div class="pbreak"></div><div class="ph"><b>Markscheme</b></div>${qs.map((q,i)=>`<div class="pq"><p><b>${i+1}.</b> ${esc(q.q)}</p>${q.bands?`<ul>${q.bands.map(b=>`<li><b>${esc(b.r)}:</b> ${b.d.map(esc).join(" ")}</li>`).join("")}</ul>`:`<ul>${(q.ms||[]).map(x=>`<li>${fmt(x)}</li>`).join("")}</ul>`}</div>`).join("")}`:""}`;
    $("#pr").disabled=false; $("#sheet").scrollIntoView({behavior:"smooth"});
  };
  $("#pr").onclick=()=>{ try{ window.print(); }catch(e){ toast("printing is blocked here: use the website"); } };
  scrollTo(0,0);
}
function smartPickW(sid, pool, n){
  const pr=q=>{ const r=qRec(sid,q); return !r?0:1+(r.best||0)/q.m; }, seen=new Set();
  return shuffle(pool).filter(q=>{ const k=twinKey(q); return !seen.has(k)&&seen.add(k); }).sort((a,b)=>pr(a)-pr(b)).slice(0,n);
}
/* ---------- gaps ---------- */
function gapsPage(){
  const sid=S.subj;
  app.innerHTML=`<button class="back" id="bk">← Exam content</button><div class="thead"><div class="code">Gaps in my notes</div><h1>${esc(SUB.meta.name)}</h1>
   <p class="mute">These parts of the course aren't in your OneNote notes, so the app doesn't cover them yet. Fill them from your textbook.</p></div>
   ${(SUB.meta.flags||[]).length?`<div class="flags" style="margin-bottom:12px"><b>Whole subject</b><ul>${SUB.meta.flags.map(f=>`<li>${fmt(f)}</li>`).join("")}</ul></div>`:""}
   ${SUB.units.filter(u=>(u.flags||[]).length).map(u=>`<div class="flags" style="margin-bottom:12px"><b>${esc(u.code)} ${esc(u.name)}</b><ul>${u.flags.map(f=>`<li>${fmt(f)}</li>`).join("")}</ul></div>`).join("")}`;
  $("#bk").onclick=()=>go("#/"+sid+"/exam"); scrollTo(0,0);
}

/* ---------- Paper 1 pre-release (your own questions) ---------- */
function p1Page(){
  const sid=S.subj, E=(SUB.meta.exam||{}).p1||{};
  const P=S.p1[sid]=S.p1[sid]||{caseName:"",caseNotes:"",qs:[]};
  const total=P.qs.reduce((a,q)=>a+(+q.m||0),0), scored=P.qs.filter(q=>q.score!=null&&q.score!=="");
  app.innerHTML=`<button class="back" id="bk">← Exam content</button>
   <div class="thead"><div class="code">${esc(E.title||"Paper 1 pre-release")}</div><h1>${esc(P.caseName||"Your case study")}</h1>
    ${E.intro?`<p class="mute">${fmt(E.intro)}</p>`:""}</div>
   <div class="card stack">
    <label class="field">Case study name<input id="cn" value="${esc(P.caseName)}" placeholder="e.g. the company in the pre-release"></label>
    <label class="field">My notes on the pre-release (key facts, numbers, issues, likely questions)<textarea id="cnotes" style="min-height:140px">${esc(P.caseNotes)}</textarea></label>
   </div>
   <div class="sec"><h2>My practice questions</h2><span class="mute">${plural(P.qs.length,"question")} · ${total} marks${scored.length?` · scored ${scored.reduce((a,q)=>a+(+q.score||0),0)}/${scored.reduce((a,q)=>a+(+q.m||0),0)}`:""}</span></div>
   <div class="stack" id="ql">${P.qs.map((q,i)=>`<details class="p1q" ${q._open?"open":""} data-i="${i}"><summary><span>${esc(q.q||"(no question text)")}</span><span class="meta">[${esc(q.m||"?")}]${q.score!==""&&q.score!=null?` · ${esc(q.score)}/${esc(q.m)}`:""}</span></summary>
      <div class="stack" style="margin-top:10px">
       <div class="grid2"><label class="field">Question<textarea data-f="q">${esc(q.q)}</textarea></label><label class="field">Marks<input data-f="m" inputmode="numeric" value="${esc(q.m)}"></label></div>
       <label class="field">My answer<textarea data-f="ans" style="min-height:200px">${esc(q.ans)}</textarea></label>
       <label class="field">What a good answer needs / teacher feedback<textarea data-f="notes">${esc(q.notes)}</textarea></label>
       <div class="row between"><label class="field" style="flex-direction:row;align-items:center;gap:8px">My mark<input data-f="score" inputmode="numeric" style="width:80px" value="${esc(q.score??"")}"> / ${esc(q.m||"?")}</label>
       <button class="btn ghost sm" data-del="${i}">Delete</button></div>
      </div></details>`).join("")}</div>
   <div class="card stack" style="margin-top:14px"><h3>Add a question</h3>
    <div class="grid2"><label class="field">Question<textarea id="nq" placeholder="Paste or type a likely Paper 1 question"></textarea></label><label class="field">Marks<input id="nm" inputmode="numeric" placeholder="10"></label></div>
    <div><button class="btn" id="add">Add question</button></div></div>
   ${(E.tips||[]).length?`<div class="sec"><h2>Paper 1 tips from your notes</h2></div><div class="card"><ul class="npts" style="margin:0">${E.tips.map(t=>`<li>${fmt(t)}</li>`).join("")}</ul></div>`:""}`;
  $("#bk").onclick=()=>go("#/"+sid+"/exam");
  const persist=()=>{ P.t=Date.now(); save(); };
  $("#cn").oninput=e=>{ P.caseName=e.target.value; persist(); };
  $("#cnotes").oninput=e=>{ P.caseNotes=e.target.value; persist(); };
  app.querySelectorAll(".p1q").forEach(d=>{
    const q=P.qs[+d.dataset.i];
    d.ontoggle=()=>{ q._open=d.open; persist(); };
    d.querySelectorAll("[data-f]").forEach(el=>el.oninput=()=>{ q[el.dataset.f]=el.value; persist(); });
    d.querySelector("[data-del]").onclick=()=>confirmBox("Delete this question and your answer?",()=>{ P.qs.splice(+d.dataset.i,1); persist(); p1Page(); },"Delete");
  });
  $("#add").onclick=()=>{ const t=$("#nq").value.trim(); if(!t) return $("#nq").focus();
    P.qs.push({q:t,m:$("#nm").value.trim(),ans:"",notes:"",score:"",_open:true}); persist(); p1Page();
    setTimeout(()=>{ const ds=app.querySelectorAll(".p1q"); ds[ds.length-1].scrollIntoView({behavior:"smooth"}); },30); };
  scrollTo(0,0);
}

/* ================= accuracy trend, goals and term search (added 19 Dec 2026) ================= */
const MON=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
const dFmt=k=>{ const [,m,d]=k.split("-"); return (+d)+" "+MON[m-1]; };
const dAdd=(k,n)=>{ const [y,m,d]=k.split("-").map(Number); return dayKey(new Date(y,m-1,d+n)); };
const dDiff=(a,b)=>Math.round((new Date(b+"T12:00:00")-new Date(a+"T12:00:00"))/864e5);   // whole days from a to b
const subjName=sid=>(DB.subjects.find(s=>s.id===sid)||{}).name||sid;
const subjShort=s=>s.id==="psychology"?"psych":s.id;

/* per day -> {q,qc,wm,wg,est,u:{"sid:unit":[q,qc,wm,wg]}}. From 19 Dec on it comes from the log (d.acc). Before that the app only kept each
   question's LATEST attempt, so those days are estimated from that (est:1, drawn hollow) and are rough. */
function accByDay(sid){
  const out={}, from=S.accFrom||"9999-12-31";
  const add=(k,uk,a,est)=>{ const o=out[k]=out[k]||{q:0,qc:0,wm:0,wg:0,est:0,u:{}}, x=o.u[uk]=o.u[uk]||[0,0,0,0];
    ["q","qc","wm","wg"].forEach((f,i)=>{ o[f]+=a[i]||0; x[i]+=a[i]||0; }); if (est) o.est=1; };
  for (const [k,d] of Object.entries(S.day||{})){ if (k<from||!d.acc) continue;
    for (const [uk,a] of Object.entries(d.acc)) if (!sid||uk.startsWith(sid+":")) add(k,uk,a,false); }
  const QU={};
  for (const s of DB.subjects){ const sb=DB.subj[s.id]; if (sb) for (const u of sb.units) for (const q of practiceItems(u)) QU[s.id+":"+q.id]=s.id+":"+u.file; }
  for (const [key,r] of Object.entries(S.q||{})){ if (!r||!r.t||!r.n) continue;
    const day=dayKey(new Date(r.t)); if (day>=from) continue; const uk=QU[key]; if (!uk||(sid&&!uk.startsWith(sid+":"))) continue;
    add(day,uk,[1,r.last?1:0,0,0],true); }
  for (const [key,r] of Object.entries(S.w||{})){ if (!r||!r.dt||!r.n) continue;
    const day=dayKey(new Date(r.dt)); if (day>=from) continue; const i=key.indexOf(":"), s=key.slice(0,i); if (sid&&s!==sid) continue;
    const f=findQ(s,key.slice(i+1)); if (!f||!f.q.m) continue;
    add(day,s+":"+f.u.file,[0,0,f.q.m,Math.min(f.q.m,Math.max(0,r.last??r.best??0))],true); }
  return out;
}
const accPair=(o,kind)=>!o?[0,0]:kind==="quiz"?[o.qc,o.q]:kind==="written"?[o.wg,o.wm]:[o.qc+o.wg,o.q+o.wm];   // [got, tried]; a quiz answer counts as 1 mark
function accSum(by,kind,from,len){ let A=0,B=0,est=0; for (let i=0;i<len;i++){ const o=by[dAdd(from,i)], [a,b]=accPair(o,kind); A+=a; B+=b; if (b&&o.est) est=1; } return [A,B,est]; }
function accChart(by,kind,start,n,o={}){
  const mini=!!o.mini, W=mini?220:640, H=mini?46:220, pl=mini?3:32, pr=mini?3:8, pt=6, vh=mini?0:30, lh=mini?0:16, ph=H-pt-vh-lh-(mini?3:6);
  const days=[...Array(n+6)].map((_,i)=>{ const k=dAdd(start,i-6), x=by[k], [a,b]=accPair(x,kind); return {k,a,b,est:!!(x&&x.est)}; });
  const X=i=>pl+(n<2?(W-pl-pr)/2:i*(W-pl-pr)/(n-1)), Y=p=>pt+(1-p/100)*ph;
  let maxb=1; for (let i=6;i<n+6;i++) maxb=Math.max(maxb,days[i].b);
  let dots="", bars="", pts=[];
  for (let i=0;i<n;i++){ const j=i+6, d=days[j]; let A=0,B=0; for (let t=j-6;t<=j;t++){ A+=days[t].a; B+=days[t].b; }
    if (B>0) pts.push([X(i),Y(A/B*100),B]);
    if (d.b>0){ if (!mini) dots+=`<circle cx="${X(i).toFixed(1)}" cy="${Y(d.a/d.b*100).toFixed(1)}" r="2.6" class="${d.est?"est":""}"><title>${dFmt(d.k)}: ${d.a}/${d.b}</title></circle>`;
      if (!mini){ const h=Math.max(2,d.b/maxb*(vh-4)); bars+=`<rect class="bar ${d.est?"est":""}" x="${(X(i)-2).toFixed(1)}" y="${(pt+ph+6+vh-4-h).toFixed(1)}" width="4" height="${h.toFixed(1)}" rx="1"/>`; } } }
  const grid=mini?"":[0,25,50,75,100].map(p=>`<line class="gl" x1="${pl}" x2="${W-pr}" y1="${Y(p).toFixed(1)}" y2="${Y(p).toFixed(1)}"/><text x="${pl-5}" y="${(Y(p)+3).toFixed(1)}" text-anchor="end">${p}</text>`).join("");
  const tg=(o.goals||[]).map(g=>`<line class="tg" x1="${pl}" x2="${W-pr}" y1="${Y(g.target).toFixed(1)}" y2="${Y(g.target).toFixed(1)}"/><text class="tgt" x="${W-pr}" y="${(Y(g.target)-3).toFixed(1)}" text-anchor="end">${esc(g.name)} ${g.target}%</text>`).join("");
  { const g=pts.filter(p=>p[2]>=3); if (g.length>1) pts=g; }   // thin weeks (1-2 answers) make the average jump about: leave them out when there is enough else
  const path=pts.length>1?`<path class="ln" d="${pts.map((p,i)=>(i?"L":"M")+p[0].toFixed(1)+" "+p[1].toFixed(1)).join(" ")}"/>`:(pts.length?`<circle class="one" cx="${pts[0][0].toFixed(1)}" cy="${pts[0][1].toFixed(1)}" r="3.5"/>`:"");
  const lab=mini?"":`<text x="${pl}" y="${H-3}">${dFmt(start)}</text><text x="${(W+pl)/2}" y="${H-3}" text-anchor="middle">${dFmt(dAdd(start,Math.floor((n-1)/2)))}</text><text x="${W-pr}" y="${H-3}" text-anchor="end">${dFmt(dAdd(start,n-1))}</text>`;
  return `<svg class="acch ${mini?"mini":""}" viewBox="0 0 ${W} ${H}" ${mini?'preserveAspectRatio="none"':""} role="img" aria-label="accuracy over time">${grid}${tg}${bars}${dots}${path}${lab}</svg>`;
}

/* ---------- goals: a target by a date (accuracy, exam marks answered, or textbook sections read) ---------- */
const GM={acc:"accuracy", marks:"exam marks answered", read:"textbook sections read"};
const GDEF={acc:[80,"target accuracy %, over the last 14 days"], marks:[300,"exam marks to answer before the date"], read:[30,"textbook sections to have read"]};
const goalsLive=()=>(S.goals||[]).filter(g=>!g.del).sort((a,b)=>a.date.localeCompare(b.date));
function goalVal(g){
  const today=dayKey();
  if (g.m==="acc"){ const by=accByDay(g.sid), [A,B]=accSum(by,"all",dAdd(today,-13),14); return B>=10?Math.round(A/B*100):null; }
  if (g.m==="read"){ let n=0; for (const s of DB.subjects){ if (g.sid&&s.id!==g.sid) continue; const sb=DB.subj[s.id]; if (!sb||!sb.reading) continue;
      for (const u of sb.units) for (const it of readList(u,s.id)) if (rdVal(it)>=2) n++; } return n; }
  let n=0; const by=g.sid?accByDay(g.sid):null;
  for (let k=g.from;k<=today;k=dAdd(k,1)){ if (g.sid){ const o=by[k]; if (o&&!o.est) n+=o.wm; } else n+=(S.day&&S.day[k]&&S.day[k].wm)||0; }
  return n;
}
function goalState(g){
  const cur=goalVal(g), today=dayKey(), left=dDiff(today,g.date), tot=Math.max(1,dDiff(g.from,g.date)), el=Math.max(0,Math.min(tot,dDiff(g.from,today)));
  const o={g,cur,left,frac:0,hit:false,pace:"",txt:"",need:null};
  if (cur==null){ o.txt="needs 10+ answers in the last 14 days"; return o; }
  o.frac=Math.max(0,Math.min(1,cur/g.target)); o.hit=cur>=g.target;
  if (g.m==="acc"){ const exp=g.v0!=null?g.v0+(g.target-g.v0)*el/tot:null;
    if (!o.hit&&exp!=null) o.pace=cur<exp-1?"behind":"on";
    o.txt=o.hit?"reached":`${cur}% now, ${g.target-cur} pts to go${left>7?` (~${((g.target-cur)/(left/7)).toFixed(1)} a week)`:""}`; }
  else { const rem=Math.max(0,g.target-cur); if (!o.hit) o.pace=cur<g.target*el/tot-.5?"behind":"on"; o.need=left>0?rem/left:null;
    o.txt=o.hit?"reached":g.m==="read"?`${cur}/${g.target}${left>0?`, ${(rem/Math.max(1,left/7)).toFixed(1)} a week`:""}`:`${cur}/${g.target}${left>0?`, ${Math.ceil(rem/left)} a day`:""}`; }
  return o;
}
function goalRow(o,edit){
  const g=o.g, when=o.left<0?"passed":o.left===0?"today":plural(o.left,"day")+" left";
  return `<div class="goal ${o.hit?"hit":o.pace==="behind"?"late":""}"><div class="gh"><b>${esc(g.name)}</b><span>${when} · ${esc(dFmt(g.date))}</span></div>
    <div class="gbar"><i style="width:${Math.round(o.frac*100)}%"></i></div>
    <p class="small mute gt">${esc(GM[g.m])}${g.sid?" · "+esc(subjName(g.sid)):""} · target ${g.target}${g.m==="acc"?"%":""} · ${esc(o.txt)}${o.pace==="behind"?` · <span style="color:var(--bad)">behind pace</span>`:o.pace==="on"?" · on pace":""}${edit?` · <button class="linkb" data-ge="${esc(g.id)}">edit</button>`:""}</p></div>`;
}
/* feeds the daily coach: weak topics of a subject whose accuracy goal is behind count 25% more, so they surface in the plan sooner */
function goalBoost(){
  const b={}; for (const g of goalsLive()){ if (g.m!=="acc"||!g.sid||dDiff(dayKey(),g.date)<0) continue;
    const o=goalState(g); if (!o.hit&&o.pace!=="on") b[g.sid]=1.25; } return b;
}
const goalsText=()=>goalsLive().filter(g=>dDiff(dayKey(),g.date)>=0).slice(0,3).map(g=>{ const o=goalState(g); return `"${g.name}" in ${plural(o.left,"day")}: ${GM[g.m]}${g.sid?" ("+subjName(g.sid)+")":""}, target ${g.target}${g.m==="acc"?"%":""}, now ${o.cur==null?"unknown":o.cur}${o.pace==="behind"?", behind pace":""}`; }).join("; ");
function goalReadPick(g, scores){
  const w=scores.find(x=>x.rd&&rdVal(x.rd)<2&&(!g.sid||x.sid===g.sid)); if (w) return {sid:w.sid,file:w.u.file,title:w.title};
  for (const s of DB.subjects){ if (g.sid&&s.id!==g.sid) continue; const sb=DB.subj[s.id]; if (!sb||!sb.reading) continue;
    for (const u of sb.units){ const it=readList(u,s.id).find(x=>rdVal(x)<2); if (it) return {sid:s.id,file:u.file,title:it.t}; } }
  return null;
}
function goalBox(id){
  const g0=id&&(S.goals||[]).find(x=>x.id===id), g=g0||{name:"",date:"",m:"acc",target:80,sid:""};
  const m=document.createElement("div"); m.className="modal";
  m.innerHTML=`<div class="card"><h2>${g0?"edit goal":"new goal"}</h2><div class="gform">
    <label>name<input class="in" id="gn" list="gnames" value="${esc(g.name)}" placeholder="e.g. Mocks" autocomplete="off"><datalist id="gnames"><option value="Mocks"><option value="Final exams"></datalist></label>
    <label>date<input class="in" id="gd" type="date" value="${esc(g.date)}"></label>
    <label>measure<select class="in" id="gm">${Object.entries(GM).map(([k,v])=>`<option value="${k}" ${g.m===k?"selected":""}>${v}</option>`).join("")}</select></label>
    <label>subject<select class="in" id="gsj"><option value="">all subjects</option>${DB.subjects.map(s=>`<option value="${s.id}" ${g.sid===s.id?"selected":""}>${esc(s.name)}</option>`).join("")}</select></label>
    <label><span id="gtl">${GDEF[g.m][1]}</span><input class="in" id="gt" type="number" min="1" value="${g.target}"></label></div>
    <div class="row" style="justify-content:space-between;margin-top:14px"><button class="btn ghost sm" data-n>cancel</button><span class="row">${g0?`<button class="btn ghost sm" data-d>delete</button>`:""}<button class="btn sm" data-y>save</button></span></div></div>`;
  document.body.appendChild(m);
  const gm=m.querySelector("#gm"); gm.onchange=()=>{ m.querySelector("#gtl").textContent=GDEF[gm.value][1]; if (!g0) m.querySelector("#gt").value=GDEF[gm.value][0]; };
  m.querySelector("[data-n]").onclick=()=>m.remove();
  const del=m.querySelector("[data-d]"); if (del) del.onclick=()=>{ g0.del=1; g0.t=Date.now(); DIRTY.add("_me"); save(); m.remove(); route(); };
  m.querySelector("[data-y]").onclick=()=>{
    const name=m.querySelector("#gn").value.trim()||"Goal", date=m.querySelector("#gd").value, mm=gm.value, sid=m.querySelector("#gsj").value;
    let target=+m.querySelector("#gt").value; if (!date) return toast("pick a date"); if (!(target>0)) return toast("enter a target");
    if (mm==="acc") target=Math.min(100,target);
    S.goals=S.goals||[];
    if (g0){ const redo=mm!==g0.m||sid!==g0.sid; Object.assign(g0,{name,date,m:mm,sid,target,t:Date.now()}); if (redo) g0.v0=mm==="acc"?goalVal(g0):null; }
    else { const r={id:"g"+Date.now().toString(36),name,date,m:mm,sid,target,from:dayKey(),t:Date.now()}; r.v0=mm==="acc"?goalVal(r):null; S.goals.push(r); }
    DIRTY.add("_me"); save(); m.remove(); route();
  };
}
/* ---------- all-time work (accuracy page) ---------- */
/* how lit a day's square is: every finished task counts, part-finished ones count in part, and any work at all shows. The streak still uses dayScore. */
function dayProg(d){ if (!d) return 0; if (!d.plan) return Math.min(1,dayScore(d));
  const part={anki:d.ak&&d.ak.r>0?d.ak.r/(d.ak.r+(d.ak.due||0)+(d.ak.nw||0)):0, read:0, check:(d.wm||0)/(d.wt||WT())};
  return CORE.reduce((a,c)=>a+(c.done(d)?1:Math.min(.9,part[c.k]||0)),0)/CORE.length; }
const dayAny=d=>!!d&&(["q","fc","w","wm","min","rd"].some(f=>d[f]>0)||(d.ak&&d.ak.r>0)||(d.h||[]).length>0);
const dayLit=d=>dayAny(d)?Math.max(.28,dayProg(d)):0;
function dayText(d){ if (!dayAny(d)) return "nothing logged";
  return [d.wm>0?plural(d.wm,"exam mark"):"", d.q>0?plural(d.q,"quiz answer"):"", d.ak&&d.ak.r>0?plural(d.ak.r,"anki review"):"", d.fc>0?plural(d.fc,"flashcard"):"",
    d.rd>0||(d.h||[]).includes("read")?"reading":"", !(d.ak&&d.ak.r>0)&&(d.h||[]).includes("anki")?"anki":""].filter(Boolean).join(" · ")||"some work"; }
function workAll(){
  const today=dayKey(), D=S.day||{}, ks=Object.keys(D).filter(k=>k<=today&&dayAny(D[k])).sort(), sum=f=>ks.reduce((a,k)=>a+(f(D[k])||0),0);
  let best=0, run=0, prev=null; for (const k of ks){ if (dayScore(D[k])<.5) continue; run=prev&&dDiff(prev,k)===1?run+1:1; prev=k; best=Math.max(best,run); }
  const tiles=[[ks.length,"days worked"],[sum(d=>d.wm),"exam marks"],[sum(d=>d.q),"quiz answers"],[sum(d=>d.ak&&d.ak.r),"anki reviews"],[Object.values(S.rd||{}).filter(r=>r&&r.v>=2).length,"sections read"],[best,"best streak"]];
  const dow=(new Date(today+"T12:00:00").getDay()+6)%7, weeks=Math.min(53,Math.max(26,ks.length?Math.ceil((dDiff(ks[0],today)+7-dow)/7)+1:26)), start=dAdd(today,-dow-(weeks-1)*7);
  let cells="", months="", lm="";
  for (let w=0;w<weeks;w++){ const mk=dAdd(start,w*7), m=mk.slice(5,7); if (m!==lm){ if (w<weeks-1) months+=`<span style="grid-column:${w+1}">${MON[+m-1]}</span>`; lm=m; }
    for (let i=0;i<7;i++){ const k=dAdd(mk,i); cells+=k>today?"<i></i>":`<i class="d" style="--a:${dayLit(D[k]).toFixed(2)}" title="${dFmt(k)}: ${dayText(D[k])}"></i>`; } }
  return `<h2 class="sech">all your work${ks.length?` <span class="since">since ${dFmt(ks[0])}</span>`:""}</h2>
   <div class="panel workall"><div class="wtiles">${tiles.map(([v,l])=>`<div><b>${v.toLocaleString("en-GB")}</b><span>${l}</span></div>`).join("")}</div>
    <div class="wcal" style="--w:${weeks}"><div class="wmon">${months}</div><div class="wgrid dots">${cells}</div></div></div>`;
}
/* Today's top panel, right side: one line = 7-day average accuracy, last 30 days.
   Day squares sit underneath as the axis; hovering a day shows its numbers. */
function accMini(st, wk7){
  const today=dayKey(), by=accByDay(""), ks=[...Array(30)].map((_,i)=>dAdd(today,i-29)), n=ks.length, start=ks[0];
  const [A,B,est]=accSum(by,"all",start,n), [PA,PB]=accSum(by,"all",dAdd(start,-n),n);
  const pct=B?Math.round(A/B*100):null, pp=PB?Math.round(PA/PB*100):null;
  const avg=ks.map(k=>{ const [a,b]=accSum(by,"all",dAdd(k,-6),7); return b?a/b*100:null; }), got=avg.filter(v=>v!=null);
  const lo=got.length?Math.max(0,Math.floor((Math.min(...got)-10)/10)*10):0, y=v=>(100-v)/(100-lo)*100;
  const pts=avg.map((v,i)=>v==null?null:[(i+.5)/n*100,y(v)]).filter(Boolean), end=pts[pts.length-1];
  // smooth, but never past the real values (monotone cubic)
  const sl=pts.slice(1).map((p,i)=>(p[1]-pts[i][1])/(p[0]-pts[i][0]));
  const m=pts.map((_,i)=>{ const a=sl[i-1], b=sl[i]; return a==null||b==null||a*b<=0?0:2*a*b/(a+b); });
  const line=pts.map((p,i)=>{ if (!i) return `M${p[0].toFixed(2)},${p[1].toFixed(2)}`; const q=pts[i-1], h=(p[0]-q[0])/3;
    return `C${(q[0]+h).toFixed(2)},${(q[1]+m[i-1]*h).toFixed(2)} ${(p[0]-h).toFixed(2)},${(p[1]-m[i]*h).toFixed(2)} ${p[0].toFixed(2)},${p[1].toFixed(2)}`; }).join("");
  const cols=ks.map((k,i)=>{ const [a,b]=accPair(by[k],"all"), d=S.day&&S.day[k], v=avg[i];
    return `<span class="hday"><span class="hcol">${v==null?"":`<i class="hdot" style="top:${y(v).toFixed(1)}%"></i>`}</span><i class="d" style="--a:${dayLit(d).toFixed(2)}"></i>
      <span class="htip${i<n/3?" l":i>=n*2/3?" r":""}"><b>${v==null?"–":Math.round(v)+"%"}</b> 7-day average<br>${dFmt(k)}: ${b?`${a}/${b} marks${by[k].est?", estimated":""}`:"no answers"} · plan ${Math.round(dayProg(d)*100)}%</span></span>`; }).join("");
  return `<a class="hacc" href="#/stats" aria-label="accuracy ${pct==null?"not known yet":pct+"%"}, open the accuracy page"><span class="hhead"><b>${pct==null?"–":(est?"~":"")+pct+"%"}</b><span>accuracy${pct!=null&&pp!=null?` · ${pct>=pp?"▲":"▼"}${Math.abs(pct-pp)}`:""}</span>
      <span class="hst">${st?`<em>${st}-day streak</em>`:`${wk7} marks this week`}</span></span>
    <span class="hplot dots" style="--n:${n}">${cols}<span class="hline">${pts.length?`<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="hfill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e89e50" stop-opacity=".2"/><stop offset="1" stop-color="#e89e50" stop-opacity="0"/></linearGradient></defs>${pts.length>1?`<path class="fill" d="${line}L${end[0].toFixed(2)},100L${pts[0][0].toFixed(2)},100Z"/><path class="ln" d="${line}"/>`:""}</svg><i class="hend" style="left:${end[0].toFixed(2)}%;top:${end[1].toFixed(1)}%"></i><u>100%</u><u>${lo}%</u>`:""}</span></span>
    <span class="hax"><span>${dFmt(start)}</span><span>today</span></span></a>`;
}
function goalStrip(){
  const st=goalsLive().filter(g=>dDiff(dayKey(),g.date)>=-3).slice(0,3).map(goalState);
  const need=Math.max(0,...st.filter(o=>o.g.m==="marks"&&!o.hit&&o.need).map(o=>Math.ceil(o.need))), nv=Math.min(100,Math.ceil(need/5)*5);
  if (!st.length) return "";   // goals are added from the accuracy page
  return `<div class="hgoals">${st.map(o=>{ const g=o.g, pc=g.m==="acc"?"%":"";
      return `<button class="hgoal ${o.hit?"hit":o.pace==="behind"?"late":""}" data-ge="${esc(g.id)}" title="${esc(GM[g.m])}: ${esc(o.txt)}"><span class="gh"><b>${esc(g.name)}</b><span>${o.left<0?"passed":o.left===0?"today":plural(o.left,"day")}</span></span>
        <span class="gbar"><i style="width:${Math.round(o.frac*100)}%"></i></span><span class="gs">${o.cur==null?"not enough answers yet":`${o.cur}${pc} of ${g.target}${pc} ${{acc:"accuracy",marks:"marks",read:"sections"}[g.m]}`}${o.pace==="behind"?" · behind":o.hit?" · reached":""}</span></button>`; }).join("")}</div>
    ${need>WT()?`<p class="hneed"><button class="linkb" data-setwt="${nv}">raise exam marks to ${nv} a day</button> to hit your goal</p>`:""}`;
}
/* both columns end level: open as many weekly-check details as fit beside the plan, then stretch whatever is left over */
function evenCols(){
  const g=$(".tgrid"); if (!g) return; const [l,r]=g.children, ds=[...g.querySelectorAll("details.cpat")];
  g.classList.remove("even"); ds.forEach(d=>d.open=false);
  if (!matchMedia("(min-width:760px)").matches) return;
  for (const d of ds){ d.open=true; if (r.offsetHeight>l.offsetHeight){ d.open=false; break; } }
  g.classList.add("even");
}
async function statsPage(){
  setSubjectTheme(""); $("#where").textContent="accuracy";
  await Promise.all(DB.subjects.map(s=>loadSubject(s.id).catch(()=>null)));
  const V=STV, by=accByDay(V.sid), today=dayKey();
  let n=V.range; if (!n){ const ks=Object.keys(by).sort(); n=Math.min(365,Math.max(30,ks.length?dDiff(ks[0],today)+1:30)); }
  const start=dAdd(today,-(n-1)), [A,B,est]=accSum(by,V.kind,start,n), [PA,PB]=accSum(by,V.kind,dAdd(start,-n),n);
  const pct=B?Math.round(A/B*100):null, pp=PB?Math.round(PA/PB*100):null, unitWord=V.kind==="quiz"?"answers":"marks";
  const gl=goalsLive().filter(g=>g.m==="acc"&&(!V.sid||!g.sid||g.sid===V.sid));
  const seg=(g,opts)=>`<div class="seg" data-g="${g}">${opts.map(([v,l])=>`<button data-v="${v}" class="${String(V[g])===String(v)?"on":""}">${l}</button>`).join("")}</div>`;
  // by unit
  const agg=(from,len)=>{ const m={}; for (let i=0;i<len;i++){ const o=by[dAdd(from,i)]; if (!o) continue;
      for (const [uk,a] of Object.entries(o.u)){ const [x,y]=V.kind==="quiz"?[a[1],a[0]]:V.kind==="written"?[a[3],a[2]]:[a[1]+a[3],a[0]+a[2]]; const t=m[uk]=m[uk]||[0,0]; t[0]+=x; t[1]+=y; } } return m; };
  const cur=agg(start,n), prev=agg(dAdd(start,-n),n);
  const rows=Object.entries(cur).filter(([,a])=>a[1]>0).map(([uk,a])=>{ const [sid,file]=[uk.slice(0,uk.indexOf(":")),uk.slice(uk.indexOf(":")+1)], u=findUnit(sid,file), p=prev[uk];
    return {sid,file,name:u?u.name:file,pct:Math.round(a[0]/a[1]*100),b:a[1],d:p&&p[1]>=5?Math.round(a[0]/a[1]*100)-Math.round(p[0]/p[1]*100):null}; })
    .sort((a,b)=>(a.b>=5?0:1)-(b.b>=5?0:1)||a.pct-b.pct);
  const col=p=>p>=75?"var(--ok)":p>=50?"var(--warn)":"var(--bad)";
  app.innerHTML=`<button class="back" id="bk">← today</button>
   <header class="th"><h1>accuracy</h1><span class="date">${pct==null?"–":(est?"~":"")+pct+"%"}</span></header>
   <div class="sctl">${seg("sid",[["","all"],...DB.subjects.map(s=>[s.id,subjShort(s)])])}${seg("range",[[30,"30 days"],[90,"90 days"],[0,"all"]])}${seg("kind",[["all","everything"],["quiz","quizzes"],["written","exam questions"]])}</div>
   <div class="panel" style="margin-top:12px">
    <p class="small" style="margin:0 0 8px">${B?`<b>${pct}%</b> over ${n} days · ${B} ${unitWord}${pp!=null?` · ${pct>=pp?"▲":"▼"} ${Math.abs(pct-pp)} pts vs the ${n} days before`:""}`:`no ${unitWord} recorded in this range yet`}</p>
    ${accChart(by,V.kind,start,n,{goals:gl})}
    <p class="small mute" style="margin:6px 0 0">line = 7-day average · dots = each day · bars = how much you did${est?` · hollow = estimated: before ${esc(dFmt(S.accFrom||today))} only your latest attempt at each question was saved`:""}</p>
   </div>
   ${workAll()}
   <h2 class="sech">goals <button class="linkb" data-gadd="1">add a goal</button></h2>
   <div class="panel">${goalsLive().length?goalsLive().map(g=>goalRow(goalState(g),true)).join(""):`<span class="mute small">set a target by a date, e.g. 80% accuracy by your mocks. The daily plan leans towards what you're behind on.</span>`}</div>
   <h2 class="sech">by unit</h2>
   <div class="panel">${rows.length?rows.map(r=>`<button class="wrow" data-go="#/${r.sid}/u/${r.file}"><i style="background:${(DB.subjects.find(s=>s.id===r.sid)||{}).color||"#888"}"></i><span>${esc(r.name)}</span><em style="color:${col(r.pct)}">${r.pct}% · ${r.b} ${unitWord==="answers"?"qs":"marks"}${r.d!=null?` · ${r.d>=0?"▲":"▼"}${Math.abs(r.d)}`:""}</em></button>`).join(""):`<span class="mute small">nothing yet: do a quiz or an exam question</span>`}</div>`;
  $("#bk").onclick=()=>go("#/today"); bindGo(app);
  app.querySelectorAll(".seg").forEach(sg=>sg.querySelectorAll("button").forEach(b=>b.onclick=()=>{ V[sg.dataset.g]=sg.dataset.g==="range"?+b.dataset.v:b.dataset.v; statsPage(); }));
  app.querySelectorAll("[data-gadd]").forEach(b=>b.onclick=()=>goalBox());
  app.querySelectorAll("[data-ge]").forEach(b=>b.onclick=()=>goalBox(b.dataset.ge));
  scrollTo(0,0);
}
let STV={range:30, sid:"", kind:"all"};

/* ---------- term search: any term from your notes and glossaries -> the topic it lives in ---------- */
/* Index = every subtopic key term + every glossary term (placed in the subtopic whose notes use it most) + every subtopic title.
   Matching ignores case, plurals, -ise/-ize and -our/-or spellings, and forgives one or two typos; a few abbreviations are synonyms. */
const TSYN=[["idiographic","ideographic"],["body mass index","bmi"],["rate of perceived exertion","rpe"],["maximal oxygen uptake","vo2 max","vo2max"],
  ["key performance indicator","kpi"],["return on investment","roi"],["average rate of return","arr"],["swot analysis","swot"],["human resource","hr"],["central nervous system","cns"]];
function stem(w){ if (w.length<4) return w; w=w.replace(/ies$/,"y").replace(/(s|x|ch|sh)es$/,"$1"); return /(ss|us|is)$/.test(w)?w:w.replace(/s$/,""); }
const tnorm=s=>String(s??"").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g," ").trim().split(" ").filter(Boolean)
  .map(w=>stem(w.replace(/z/g,"s").replace(/our(s?)$/,"or$1"))).join(" ");
const TSYN_N=TSYN.map(g=>g.map(tnorm));
const synOf=n=>{ const g=TSYN_N.find(x=>x.includes(n)); return g?g.filter(x=>x!==n):[]; };
function lev(a,b,max){ if (Math.abs(a.length-b.length)>max) return max+1; let p=[...Array(b.length+1).keys()];
  for (let i=1;i<=a.length;i++){ const c=[i]; let lo=i; for (let j=1;j<=b.length;j++){ c[j]=Math.min(p[j]+1,c[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1)); lo=Math.min(lo,c[j]); } if (lo>max) return max+1; p=c; } return p[b.length]; }
function flatText(x,key){
  if (x==null) return ""; if (typeof x==="string") return (key==="img"||x.startsWith("data:"))?"":x+" ";
  if (Array.isArray(x)) return x.map(v=>flatText(v)).join(" ");
  if (typeof x==="object") return Object.entries(x).map(([k,v])=>(k==="img"||k==="source")?"":flatText(v,k)).join(" "); return "";
}
let IXP=null;
function termIndex(){
  return IXP=IXP||(async()=>{
    await Promise.all(DB.subjects.map(s=>loadSubject(s.id).catch(()=>null)));
    const entries=[], subs=[], seen=new Set();
    const mk=(sid,u,sub,t,d,kind)=>{ const n=tnorm(String(t).replace(/\([^)]*\)/g," ")); if (!n) return; const k=sid+"|"+u.file+"|"+sub+"|"+n; if (seen.has(k)) return; seen.add(k);
      const ab=[...String(t).matchAll(/\(([A-Za-z0-9 ]{2,8})\)/g)].map(m=>tnorm(m[1]));
      entries.push({t:String(t).replace(/\s*\([^)]*\)\s*$/,"").trim()||String(t),d:plain(d||""),sid,u,sub,kind,n:tnorm(String(t).replace(/\([^)]*\)/g," ")),al:[...ab,...synOf(n)],get dn(){ const v=tnorm(this.d); Object.defineProperty(this,"dn",{value:v}); return v; }}); };
    for (const s of DB.subjects){ const sb=DB.subj[s.id]; if (!sb) continue;
      for (const u of sb.units){
        // "X.0 Unit overview" is a dump of the unit's key terms: those terms (and the glossary) are placed in the real subtopic whose notes use them most
        const all=(u.subtopics||[]).map(st=>({sid:s.id,u,sub:st.id,title:st.title,st,txt:" "+tnorm(flatText(st))+" ",tt:" "+tnorm(st.title)+" ",ov:/\.0$/.test(st.id||"")}));
        const us=all.filter(o=>!o.ov); subs.push(...us);
        const home=a=>{ const n=" "+tnorm(String(a).replace(/\([^)]*\)/g," "))+" "; let best=null, bs=0;
          for (const o of us){ const c=o.txt.split(n).length-1+(o.tt.includes(n)?3:0); if (c>bs){ bs=c; best=o; } } return best; };
        for (const o of all){ const st=o.st;
          if (!o.ov) mk(s.id,u,st.id,(st.id?st.id+" ":"")+st.title,plain(st.intro||""),"topic");
          (st.terms||[]).forEach(t=>{ const a=Array.isArray(t)?t:(t&&t.value)||[]; if (!a[0]) return; const h=o.ov?home(a[0]):null; mk(s.id,u,h?h.sub:st.id,a[0],a[1],"term"); }); }
        (u.glossary||[]).forEach(([a,b])=>{ if (/:/.test(a)) return;   // "Simply Psychology: Nomothetic-Idiographic Debate" is a reading-list entry, not a term
          const h=home(a); mk(s.id,u,h?h.sub:"",a,b,"glossary"); });
      } }
    entries.forEach(e=>{ e.words=e.n.split(" "); });
    return {entries, subs, chips:entries.filter(e=>e.kind!=="topic").sort((a,b)=>b.n.length-a.n.length)};
  })();
}
function termSearch(q, IX){
  const nq=tnorm(q); if (nq.length<2) return {hits:[],more:[]};
  const qs=[nq,...synOf(nq)], qw=nq.split(" "), best=new Map();
  for (const e of IX.entries){
    let s=0; const names=[e.n,...e.al];
    for (const x of qs){
      let v=0;
      if (names.includes(x)) v=100;
      else if (x.length>=3&&names.some(n=>n.startsWith(x))) v=82;
      else if (e.words.includes(x)) v=72;
      else if (x.length>=3&&e.n.includes(x)) v=62;
      else if (e.n.length>=5&&x.includes(e.n)) v=58;
      else if (qw.length>1&&qw.every(w=>e.n.includes(w))) v=60;
      else if (x.length>=3&&e.dn.includes(x)) v=30;
      else if (x.length>=5&&qw.length===1){ const lim=x.length>=12?2:1; if (e.words.some(w=>w.length>=4&&lev(w,x,lim)<=lim)) v=48; }
      s=Math.max(s,v); }
    if (!s) continue; if (e.kind==="topic") s-=6;
    const k=e.sid+"|"+e.u.file+"|"+e.n; const o=best.get(k);   // same term twice in a unit (key term + glossary): keep the one with a subtopic
    if (!o||s>o.s||(s===o.s&&!o.e.sub&&e.sub)) best.set(k,{e,s}); }
  let hits=[...best.values()].sort((a,b)=>b.s-a.s||a.e.n.length-b.e.n.length);
  if (hits.length&&hits[0].s>=58) hits=hits.filter(h=>h.s!==48);   // typo guesses only when nothing matches properly
  hits=hits.slice(0,30);
  const have=new Set(hits.map(h=>h.e.sid+"|"+h.e.u.file+"|"+h.e.sub));
  const more=nq.length>=3?IX.subs.filter(o=>!have.has(o.sid+"|"+o.u.file+"|"+o.sub)).map(o=>({o,c:o.txt.split(" "+nq+" ").length-1})).filter(x=>x.c>0).sort((a,b)=>b.c-a.c).slice(0,6):[];
  return {hits,more};
}
const termLink=(e,absolute)=>{ const h=`#/${e.sid}/u/${e.u.file}/${e.sub?"notes/"+encodeURIComponent(e.sub):"glossary"}`; return absolute?location.pathname+location.search+h:h; };
function termWhere(e){ const st=(e.u.subtopics||[]).find(x=>x.id===e.sub); return `${esc(subjName(e.sid))} · ${esc(e.u.name)}${st?` · ${esc(st.id&&!/\.0$/.test(st.id)?st.id+" ":"")}${esc(st.title)}`:""}`; }
async function findPage(q0){
  setSubjectTheme(""); $("#where").textContent="";
  app.innerHTML=`<button class="back" id="bk">← back</button><header class="th"><h1>look up</h1></header>
    <input class="search" id="fq" placeholder="a term, e.g. idiographic" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(q0)}">
    <div id="fres"><p class="mute small" style="margin-top:14px">loading…</p></div>`;
  $("#bk").onclick=()=>history.length>1?history.back():go("#/today");
  const IX=await termIndex(), inp=$("#fq");
  const draw=q=>{ const box=$("#fres"); if (!box) return; q=q.trim();
    if (q.length<2){ box.innerHTML=`<p class="mute small" style="margin-top:14px">Search any term from your notes and glossaries. You land on the topic it lives in.</p>`; return; }
    const {hits,more}=termSearch(q,IX);
    box.innerHTML=(hits.length?hits.map((h,i)=>{ const e=h.e, rd=e.sub&&readList(e.u,e.sid).find(it=>it.s===e.sub), s=DB.subjects.find(x=>x.id===e.sid);
        return `<div class="thit"><div class="hh"><i class="sd" style="background:${s?s.color:"#888"}"></i><b>${esc(e.t)}</b>${e.kind==="topic"?`<span class="tag">topic</span>`:""}</div>
          ${e.d?`<p class="hd">${fmt(e.d.length>420?e.d.slice(0,420)+"…":e.d)}</p>`:""}
          <p class="small mute hw">${termWhere(e)}</p>
          <div class="row"><button class="btn sm ghost" data-go="${termLink(e)}">${e.sub?"open in notes":"open the glossary"}</button>${rd?`<button class="btn sm ghost" data-go="#/${e.sid}/u/${e.u.file}/reading">textbook</button>`:""}</div></div>`; }).join("")
      :`<p class="mute" style="margin-top:14px">Nothing for “${esc(q)}” in your notes or glossaries. Check the spelling, or try a shorter word.</p>`)
      +(more.length?`<h2 class="sech">also mentioned in</h2><div class="panel">${more.map(m=>`<button class="wrow" data-go="#/${m.o.sid}/u/${m.o.u.file}/notes/${encodeURIComponent(m.o.sub)}"><i style="background:${(DB.subjects.find(x=>x.id===m.o.sid)||{}).color||"#888"}"></i><span>${esc(m.o.title)}</span><em style="color:var(--ink2)">${esc(m.o.u.name)} · ${m.c}×</em></button>`).join("")}</div>`:"");
    bindGo(box); };
  let tm=null; inp.oninput=()=>{ clearTimeout(tm); tm=setTimeout(()=>{ history.replaceState(null,"","#/find/"+encodeURIComponent(inp.value.trim())); draw(inp.value); },120); };
  draw(q0); inp.focus(); inp.setSelectionRange(inp.value.length,inp.value.length);
}
const TGEN=new Set(["research","approach","behavior","study","method","theory","evidence","evaluation","explanation","process","information","knowledge","example","development","factor","effect","result","analysis"].map(tnorm));
/* chips under a question: the terms in it that your notes define. Tap one for the definition and where it lives */
async function termChips(el, text, sid){
  if (!el) return; const IX=await termIndex(); if (!el.isConnected) return;
  const hay=" "+tnorm(text)+" ", got=[];
  for (const e of IX.chips){ if (e.sid!==sid||e.n.length<5||(e.words.length===1&&(e.n.length<7||TGEN.has(e.n)))) continue;
    if (!hay.includes(" "+e.n+" ")||got.some(g=>g.n.includes(e.n))) continue; got.push(e); if (got.length>=8) break; }
  if (!got.length) return;
  got.sort((a,b)=>hay.indexOf(" "+a.n+" ")-hay.indexOf(" "+b.n+" "));
  el.innerHTML=`<p class="lab">terms in this question</p><div class="chips">${got.map((e,i)=>`<button class="chip" data-i="${i}">${esc(e.t)}</button>`).join("")}</div>`;
  el.querySelectorAll(".chip").forEach(b=>b.onclick=()=>termPop(got[+b.dataset.i]));
}
function termPop(e){
  const m=document.createElement("div"); m.className="modal";
  m.innerHTML=`<div class="card"><h2 style="text-transform:none;letter-spacing:0;font-size:18px;color:var(--ink)">${esc(e.t)}</h2>${e.d?`<p>${fmt(e.d)}</p>`:`<p class="mute small">no definition saved: see the notes</p>`}
    <p class="small mute">${termWhere(e)}</p>
    <div class="row" style="justify-content:space-between;margin-top:12px"><button class="btn ghost sm" data-n>close</button><span class="row"><a class="btn ghost sm" style="text-decoration:none" target="_blank" rel="noopener" href="${esc(termLink(e,true))}">open notes ↗</a></span></div></div>`;
  document.body.appendChild(m); m.querySelector("[data-n]").onclick=()=>m.remove(); m.onclick=ev=>{ if (ev.target===m) m.remove(); };
}
{ const gf=$("#gfind"); if (gf) gf.onclick=()=>go("#/find"); }
document.addEventListener("keydown",e=>{ if (e.key==="/"&&!/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement||{}).tagName||"")&&!e.metaKey&&!e.ctrlKey){ e.preventDefault(); go("#/find"); } });

/* ---------- start ---------- */
cloudInit(); ghSync();
route().catch(e=>{ app.innerHTML=`<div class="card"><h2>Something went wrong loading the data</h2><p class="mute">${esc(e.message)}</p><p class="mute small">If you opened index.html straight from a folder, run build.ps1 first so data/bundle.js exists.</p></div>`; });
