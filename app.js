/* Cotéo — scan et cote de cartes (version autonome) */
(function(){
"use strict";
const $ = s => document.querySelector(s);
const NATIVE = window.CoteoNative||null; // présent seulement dans l'appli Android
const EUR = new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR'});
const eur = v => v==null ? '—' : EUR.format(v);
const esc = s => String(s??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const norm = s => String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const normNum = s => String(s||'').toLowerCase().replace(/\s+/g,'').replace(/^#/,'').replace(/^([a-z]*)0+(?=\d)/,'$1');
const numKey = n => { const m=String(n).match(/\d+/); return m?parseInt(m[0],10):99999; };
const VLAB = {N:'Normale',H:'Holo',R:'Reverse'};
const MODELS = {precise:{kind:'flash',fallback:'gemini-flash-latest',label:'Précis'}, fast:{kind:'flash-lite',fallback:'gemini-flash-lite-latest',label:'Économique'}};
const GAPI='https://generativelanguage.googleapis.com/v1beta';

/* ---------- local storage ---------- */
const K = {sales:'coteo.sales', hist:'coteo.hist', refAt:'coteo.refAt', ebay:'coteo.ebay', listed:'coteo.listed', cols:'coteo.cols', key:'coteo.geminikey', gm:'coteo.gmodels', model:'coteo.model', prices:'coteo.prices', target:'coteo.target', ads:'coteo.annonces', bk:'coteo.sauvegarde'};
function lget(k,d){ try{ const v=localStorage.getItem(k); return v==null?d:JSON.parse(v); }catch(e){ return d; } }
function lset(k,v){ try{ localStorage.setItem(k,JSON.stringify(v)); return true; }catch(e){ return false; } }
try{ navigator.storage && navigator.storage.persist && navigator.storage.persist(); }catch(e){}

/* base locale du navigateur : photos et scans en attente (trop lourds pour localStorage) */
const IDB=(()=>{ let p=null;
  const open=()=>p||(p=new Promise((ok,ko)=>{ const q=indexedDB.open('coteo',1); q.onupgradeneeded=()=>{ q.result.createObjectStore('kv'); q.result.createObjectStore('photos'); }; q.onsuccess=()=>ok(q.result); q.onerror=()=>{ p=null; ko(q.error); }; }));
  const run=(st,mode,fn)=>open().then(d=>new Promise((ok,ko)=>{ const t=d.transaction(st,mode); const q=fn(t.objectStore(st)); t.oncomplete=()=>ok(q.result); t.onerror=t.onabort=()=>ko(t.error||q.error); }));
  return { get:(st,k)=>run(st,'readonly',o=>o.get(k)), set:(st,k,v)=>run(st,'readwrite',o=>o.put(v,k)), del:(st,k)=>run(st,'readwrite',o=>o.delete(k)), keys:st=>run(st,'readonly',o=>o.getAllKeys()), all:st=>run(st,'readonly',o=>o.getAll()) };
})();

/* ---------- langues ---------- */
const LANG={fr:['Français','FR'],en:['Anglais','EN'],ja:['Japonais','JAP'],de:['Allemand','DE'],it:['Italien','IT'],es:['Espagnol','ES'],pt:['Portugais','PT'],ko:['Coréen','KOR'],zh:['Chinois','CHN']};
const ASIE={ja:1,ko:1,zh:1}; // séries et cotes différentes : le prix de la carte française ne vaut pas pour elles
function normLang(x){ const a=norm(x).slice(0,2), b={jp:'ja',kr:'ko',cn:'zh',ch:'zh',ge:'de',sp:'es'}[a]||a; return LANG[b]?b:'fr'; }
const langOpts=l=>Object.entries(LANG).map(([k,x])=>`<option value="${k}" ${k===l?'selected':''}>${x[0]}</option>`).join('');
const langTag=l=>l&&l!=='fr'&&LANG[l]?` <span class="badge">${LANG[l][1]}</span>`:'';
const mk=(id,v,l)=>id+'|'+v+(l&&l!=='fr'?'|'+l:''); // clé d'une carte ; le français garde la clé de la v1
/* montant saisi : null si vide, NaN si illisible */
function numIn(x){ const t=String(x??'').replace(/\s|€/g,'').replace(',','.'); if(!t) return null; const v=/^\d*\.?\d*$/.test(t)?parseFloat(t):NaN; return isFinite(v)?Math.round(v*100)/100:NaN; }
const numOut=v=>v==null?'':v.toFixed(2).replace('.',',');

/* ---------- card database ---------- */
let RAW=null, SETS=[], CARDS=[], BYID=new Map(), BYSET=new Map();
let LIVE = lget(K.prices,{}); // id -> {t,a,th,ah,d}
function applyLive(c){ const p=LIVE[c.id]; if(p&&p.d>=Date.parse(RAW.date)){ c.t=p.t??c.t; c.a=p.a??c.a; c.th=p.th??c.th; c.ah=p.ah??c.ah; c.pd=p.d; } }
async function loadDB(){
  const r = await fetch('data/db.json',{cache:'no-cache'}).catch(()=>fetch('data/db.json'));
  RAW = await r.json();
  SETS = RAW.sets.map((s,i)=>({i,id:s[0],name:s[1],off:s[2],tot:s[3],serie:s[4],date:s[5],sid:s[6],nw:norm(s[1]).split(' ')}));
  CARDS = RAW.cards.map(r=>{ const c={id:r[0],name:r[1],num:r[2],set:SETS[r[3]],rar:RAW.rar[r[4]]||'',vf:r[5]||0,t:r[6]??null,a:r[7]??null,th:r[8]??null,ah:r[9]??null}; c.nn=norm(c.name); c.nw=c.nn.split(' '); c.nk=normNum(c.num); applyLive(c); return c; });
  BYID = new Map(CARDS.map(c=>[c.id,c]));
  BYSET = new Map(); CARDS.forEach(c=>{ if(!BYSET.has(c.set.i)) BYSET.set(c.set.i,[]); BYSET.get(c.set.i).push(c); });
  BYSET.forEach(a=>a.sort((x,y)=>numKey(x.num)-numKey(y.num)||String(x.num).localeCompare(String(y.num))));
}
function variants(c){ const v=[]; if(c.vf&1)v.push('N'); if(c.vf&4)v.push('H'); if(c.vf&2)v.push('R'); return v.length?v:['N']; }
function price(c,v,l){ if(!c||ASIE[l]) return null; if(v==='R') return c.th ?? c.ah ?? c.t ?? c.a; return c.t ?? c.a; }

const ival = it => it.pv!=null ? it.pv : price(BYID.get(it.id),it.v,it.l); // valeur d'un exemplaire de la collection

/* live prices from TCGdex (Cardmarket) */
const inflightP = new Map();
function livePrice(id, force){
  const c=BYID.get(id); if(!c) return Promise.resolve(null);
  const p=LIVE[id]; if(!force && p && Date.now()-p.d < 12*3600e3) return Promise.resolve(c);
  if(inflightP.has(id)) return inflightP.get(id);
  const pr = fetch('https://api.tcgdex.net/v2/fr/cards/'+encodeURIComponent(id)).then(r=>r.ok?r.json():null).then(d=>{
    if(!d) return c;
    let cm=null; (d.variants_detailed||[]).some(v=>{ const x=v&&v.pricing&&v.pricing.cardmarket; if(x){ cm=x; return true; } return false; });
    if(!cm && d.pricing) cm=d.pricing.cardmarket;
    if(cm){ const r2=x=>x==null?null:Math.round(x*100)/100; LIVE[id]={t:r2(cm.trend),a:r2(cm.avg30),th:r2(cm['trend-holo']),ah:r2(cm['avg30-holo']),d:Date.now()}; applyLive(c); saveLive(); }
    return c;
  }).catch(()=>c).finally(()=>inflightP.delete(id));
  inflightP.set(id,pr); return pr;
}
let liveT; function saveLive(){ clearTimeout(liveT); liveT=setTimeout(()=>lset(K.prices,LIVE),400); }

/* ---------- collections ---------- */
let COLS = lget(K.cols,{});
function saveCols(){ if(!lset(K.cols,COLS)) toast('Mémoire du téléphone pleine : fais une sauvegarde.'); recordHist(); dirty(); }
function colIds(){ return Object.keys(COLS).filter(k=>COLS[k]).sort((a,b)=>(COLS[a].created||0)-(COLS[b].created||0)); }
function ensureCol(cid){ if(!COLS[cid]) COLS[cid]={name:cid==='main'?'Ma collection':'Nouvelle collection',created:Date.now(),items:{}}; if(!COLS[cid].items) COLS[cid].items={}; return COLS[cid]; }
function addCard(cid,id,v,q,l,pa){
  const col=ensureCol(cid), k=mk(id,v,l), it=col.items[k], n=q||1;
  const nx=Object.assign({},it,{id,v,q:(it?it.q:0)+n,t:Date.now()}); if(l&&l!=='fr') nx.l=l;
  if(pa!=null) nx.pa = it&&it.pa!=null ? Math.round((it.pa*it.q+pa*n)/(it.q+n)*100)/100 : pa; // prix d'achat moyen
  col.items[k]=nx; saveCols(); renderAll();
}
/* corrige la langue d'une carte déjà rangée */
function moveLang(cid,k,l){
  const col=COLS[cid], it=col&&col.items[k]; if(!it) return k; const nk=mk(it.id,it.v,l); if(nk===k) return k;
  const to=col.items[nk], nx=Object.assign({},to||it,{q:it.q+(to?to.q:0),t:Date.now()}); if(l==='fr') delete nx.l; else nx.l=l; if(!ASIE[l]) delete nx.pv;
  if(to&&to.pa==null&&it.pa!=null) nx.pa=it.pa;
  delete col.items[k]; col.items[nk]=nx;
  if(!holders(k).length){ adsOf(k).forEach(a=>{ a.l=l; }); saveAds(); phMove('c:'+k,'c:'+nk); }
  saveCols(); renderAll(); return nk;
}
function setQty(cid,k,q){ const col=COLS[cid]; if(!col||!col.items[k]) return; if(q<=0) delete col.items[k]; else col.items[k].q=q; saveCols(); renderAll(); }
function colStats(col){ let n=0,v=0; Object.values(col.items||{}).forEach(it=>{ n+=it.q; v+=(ival(it)||0)*it.q; }); return {n,v}; }
function ownedMap(){ const m=new Map(); colIds().forEach(id=>Object.values(COLS[id].items||{}).forEach(it=>m.set(it.id,(m.get(it.id)||0)+it.q))); return m; }

/* ---------- ui helpers ---------- */
let toastT; function toast(t){ const el=$('#toast'); el.textContent=t; el.classList.add('on'); clearTimeout(toastT); toastT=setTimeout(()=>el.classList.remove('on'),2600); }
function openSheet(html){ $('#sheet').innerHTML='<div class="grab"></div>'+html; $('#sheet').classList.add('on'); $('#scrim').classList.add('on'); $('#sheet').scrollTop=0; }
function closeSheet(){ $('#sheet').classList.remove('on'); $('#scrim').classList.remove('on'); }
$('#scrim').addEventListener('click',closeSheet);
function rarCls(r){ const n=norm(r);
  if(/promo/.test(n)) return 't-p';
  if(/illustration speciale|hyper|shiny|chromatique|magnifique|mega hyper|noir blanc|rgb|radieux|high tech/.test(n)) return 't-sr';
  if(/ultra|double|illustration|full art|vmax|vstar|legende|prime|lv x|holo rare v|mega attack|futuristic|pikachu|classique/.test(n)) return 't-ur';
  if(/rare/.test(n)) return 't-r';
  if(/peu commune/.test(n)) return 't-u';
  return 't-c'; }
function imgUrl(c,q){ return (c&&(c.vf&8)&&c.set.sid)?`https://assets.tcgdex.net/fr/${c.set.sid}/${c.set.id}/${encodeURIComponent(c.num)}/${q||'low'}.webp`:''; }
const tile = c => { const u=imgUrl(c); return `<div class="tile ${c?rarCls(c.rar):'t-c'}"><span>${c?esc(c.num):'?'}</span>${u?`<img loading="lazy" decoding="async" src="${u}" alt="" onerror="this.remove()">`:''}</div>`; };
function lev(a,b){ if(a===b) return 0; const m=a.length,n=b.length; if(!m) return n; if(!n) return m; let p=Array.from({length:n+1},(_,i)=>i); for(let i=1;i<=m;i++){ const q=[i]; for(let j=1;j<=n;j++) q[j]=Math.min(p[j]+1,q[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1)); p=q; } return p[n]; }
function sim(a,b){ if(!a||!b) return 0; if(a===b) return 1; if(a.includes(b)||b.includes(a)) return .85*Math.min(a.length,b.length)/Math.max(a.length,b.length)+.1; return Math.max(0,1-lev(a,b)/Math.max(a.length,b.length)); }

const S = { tab:'scan', col:null, sort:'value', exSet:null, q:'', target:lget(K.target,'main'), results:[], session:{n:0,v:0}, busy:0, camMode:'one', lastBatch:null };
function validTarget(){ const ids=colIds(); if(!ids.length) return 'main'; return ids.includes(S.target)?S.target:ids[0]; }
function colOptions(sel){ const ids=colIds(); return (ids.length?ids:['main']).map(id=>`<option value="${esc(id)}" ${id===sel?'selected':''}>${esc(COLS[id]?COLS[id].name:'Ma collection')}</option>`).join('')+`<option value="__new">+ Nouvelle collection…</option>`; }

/* ---------- render ---------- */
function renderAll(){ if(!RAW) return; renderHeader(); renderTarget(); renderKeyNote(); if(S.tab==='cols') renderCols(); if(S.tab==='explore') renderExplore(); if(S.tab==='sales') renderSales(); if(S.tab==='scan'){ renderResults(); renderSession(); } renderFoot(); renderCamSess(); }
function renderHeader(){ let v=0; colIds().forEach(id=>v+=colStats(COLS[id]).v); $('#totChip').innerHTML=`Collection <b>${eur(v)}</b>`; }
function renderTarget(){ S.target=validTarget(); $('#target').innerHTML=colOptions(S.target); }
function renderFoot(){ $('#foot').innerHTML=`Base de cartes et prix Cardmarket du ${new Date(RAW.date).toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'})}, actualisés en direct quand tu consultes une carte · données <a href="https://tcgdex.dev">TCGdex</a><br>Appli non officielle, non affiliée à Nintendo ni à The Pokémon Company.`; }
function renderSession(){ saveScans(); $('#sessBox').innerHTML = S.session.n ? `<div class="sess"><div><div class="sub">Cette session</div><div class="num">${S.session.n} carte${S.session.n>1?'s':''} ajoutée${S.session.n>1?'s':''}</div></div><b class="num">${eur(S.session.v)}</b></div>` : ''; }
function renderKeyNote(){ $('#keyNote').innerHTML = apiKey() ? '' : `<div class="note warn">Pour reconnaître les cartes, ajoute ta clé d'API Gemini (gratuite) dans les <a href="#" data-act="settings">réglages</a>. La recherche manuelle marche sans clé.</div>`; }

/* ---------- AI recognition ---------- */
function apiKey(){ return lget(K.key,''); }
function modelPref(){ const m=lget(K.model,'precise'); return MODELS[m]?m:'precise'; }
/* requête avec délai maximal : sans lui, une réponse qui n'arrive jamais laisse l'analyse tourner sans fin */
async function fetchJson(url, opts, ms){
  const ac=new AbortController(); let late=false; const t=setTimeout(()=>{ late=true; ac.abort(); },ms);
  try{ const r=await fetch(url,Object.assign({},opts,{signal:ac.signal})); let d=null; try{ d=await r.json(); }catch(e){ if(late) throw e; } return {r,d}; }
  catch(e){ throw fail(late?'timeout':'net'); }
  finally{ clearTimeout(t); }
}
function fail(code,msg){ const e=new Error(msg||String(code)); e.code=code; return e; }
/* choisit automatiquement le modèle Gemini le plus récent disponible pour cette clé */
async function discoverModels(key, force){
  const cache=lget(K.gm,null);
  if(!force && cache && cache.key===key.slice(-6) && Date.now()-cache.at<7*864e5) return cache;
  const out={key:key.slice(-6),at:Date.now()};
  try{
    const {r,d}=await fetchJson(GAPI+'/models?pageSize=1000',{headers:{'x-goog-api-key':key}},8000);
    if(!r.ok||!d) return cache||out;
    const best={};
    (d.models||[]).forEach(m=>{
      if(!(m.supportedGenerationMethods||[]).includes('generateContent')) return;
      const id=String(m.name||'').replace(/^models\//,'');
      const x=id.match(/^gemini-(\d+(?:\.\d+)?)-(flash-lite|flash)$/); if(!x) return;
      const v=parseFloat(x[1]), k=x[2];
      if(!best[k]||v>best[k].v) best[k]={v,id};
    });
    if(best['flash']) out['flash']=best['flash'].id;
    if(best['flash-lite']) out['flash-lite']=best['flash-lite'].id;
    lset(K.gm,out);
  }catch(e){ return cache||out; }
  return out;
}
async function modelId(key, pref){ const p=MODELS[pref||modelPref()]; const gm=await discoverModels(key); return gm[p.kind]||p.fallback; }
/* Gemini 3 : température laissée par défaut (une valeur basse peut le faire tourner en boucle), réflexion courte,
   et une limite de réponse large car la réflexion est comptée dedans */
async function askModel(key, model, parts, maxTok, ms){
  const call=think=>fetchJson(GAPI+'/models/'+encodeURIComponent(model)+':generateContent',{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':key},
    body:JSON.stringify({contents:[{role:'user',parts}],generationConfig:Object.assign({maxOutputTokens:maxTok,responseMimeType:'application/json'},think?{thinkingConfig:{thinkingLevel:'low'}}:{})})},ms);
  let {r,d}=await call(true);
  if(r.status===400 && /think/i.test(d&&d.error&&d.error.message||'')) ({r,d}=await call(false)); // modèle sans ce réglage
  if(!r.ok){
    if(r.status===404) try{ localStorage.removeItem(K.gm); }catch(e){}
    throw fail(r.status,(d&&d.error&&d.error.message)||('HTTP '+r.status)); }
  const c=((d&&d.candidates)||[])[0];
  if(!c) throw fail('empty',(d&&d.promptFeedback&&d.promptFeedback.blockReason)||'réponse vide');
  const txt=((c.content&&c.content.parts)||[]).filter(p=>p.text&&!p.thought).map(p=>p.text).join('\n');
  if(!txt.trim()||c.finishReason==='MAX_TOKENS') throw fail('empty',c.finishReason||'réponse vide');
  return txt;
}
/* un seul second essai, avec le modèle Économique, si le premier est lent, surchargé ou à court de quota */
async function gemini(key, parts, maxTok, ms, onRetry){
  const first=await modelId(key);
  try{ return await askModel(key,first,parts,maxTok,ms); }
  catch(e){
    if(!['timeout','empty',404,429,500,502,503,504].includes(e.code)) throw e;
    const second=await modelId(key,'fast'); if(second===first) throw e;
    if(onRetry) onRetry();
    try{ return await askModel(key,second,parts,maxTok,ms); }catch(e2){ throw e.code===429?e:e2; }
  }
}
function prompt(mode){
  return `You identify Pokémon Trading Card Game cards in a photo. ${mode==='page'?'The photo shows a binder page or several cards: list EVERY card you can see, in reading order (top-left to bottom-right).':mode==='one'?'The photo shows one card; if several are visible, return only the main, centered one.':'The photo may show one card or several: list every card you can see, in reading order.'}
For each card read carefully:
- name_printed: the name exactly as printed, with its suffix if any (ex, EX, V, VMAX, VSTAR, GX, Méga…).
- name_fr: the official French name of that card (French Pokémon or Trainer name + same suffix). Same as printed if the card is French.
- number: the collector number at the bottom of the card, e.g. "025" from "025/198", or "TG05", "SWSH123", "SVP045". Use "" if you cannot read it — never guess.
- total: the number after the slash, e.g. "198", or "" if none.
- set_hint: the set name or set code you can read or recognise, else "".
- language: printed language code (fr, en, de, it, es, ja…).
- finish: "reverse" if the card frame is foil but not the illustration, "holo" if the illustration is foil, otherwise "normal". Use "normal" when unsure.
- box: approximate bounding box [x0,y0,x1,y1] of the card, values from 0 to 1 relative to image width and height.
- confidence: 0 to 1, how sure you are of name and number.
Return ONLY JSON, no prose: {"cards":[{"name_printed":"","name_fr":"","number":"","total":"","set_hint":"","language":"","finish":"","box":[0,0,1,1],"confidence":0}]}. If no card is visible return {"cards":[]}.`;
}
function parseLoose(s){ s=String(s||''); for(const [o,c] of [['{','}'],['[',']']]){ const a=s.indexOf(o), b=s.lastIndexOf(c); if(a>=0&&b>a) try{ return JSON.parse(s.slice(a,b+1)); }catch(e){} } return null; }
async function recognise(b64, mode){
  const key=apiKey(); if(!key) throw fail('nokey');
  const one=mode==='one';
  const txt=await gemini(key,[{inline_data:{mime_type:'image/jpeg',data:b64}},{text:prompt(mode)}], one?8192:24576, one?25000:50000, ()=>{ S.retry=true; renderBusy(); });
  const j=parseLoose(txt); const l=Array.isArray(j)?j:(j&&Array.isArray(j.cards)?j.cards:(j&&(j.name_printed||j.name_fr)?[j]:null));
  if(!l) throw fail('badjson'); return l.filter(x=>x&&typeof x==='object');
}
function errText(e){
  const c=e&&e.code, m=String(e&&e.message||'');
  if(c==='nokey') return 'Ajoute ta clé d’API dans les réglages.';
  if(c==='net') return navigator.onLine===false?'Pas de connexion internet.':'Gemini est injoignable. Vérifie ta connexion internet.';
  if(c==='timeout') return 'Gemini met trop de temps à répondre. Réessaie, ou choisis le mode Économique dans les réglages.';
  if(c==='badjson') return 'Réponse de Gemini illisible. Réessaie.';
  if((c===400&&/api key/i.test(m))||c===401||c===403) return 'Clé d’API refusée : vérifie-la dans les réglages.';
  if(c===429) return 'Limite gratuite atteinte : patiente une minute (ou jusqu’à demain si c’est la limite du jour).';
  if([500,502,503,504].includes(c)) return 'Gemini est surchargé, réessaie dans un instant.';
  if(c===404) return 'Modèle introuvable : réessaie, l’appli va en choisir un autre.';
  if(c==='empty') return 'Gemini n’a rien renvoyé pour cette photo. Réessaie.';
  return 'Analyse impossible ('+(m||'erreur')+').';
}
function matchCard(d){
  const nk=normNum(d.number||''); const tot=parseInt(d.total,10)||null;
  const names=[d.name_fr,d.name_printed].filter(Boolean).map(norm).filter(Boolean);
  const sh=norm(d.set_hint||'');
  const score=c=>{ let s=0; s+=3*Math.max(0,...names.map(n=>sim(n,c.nn))); if(tot&&(c.set.off===tot||c.set.tot===tot)) s+=2; if(nk&&c.nk===nk) s+=2.5; if(sh) s+=Math.max(sim(sh,norm(c.set.name)), sh===norm(c.set.id)?1:0); return s; };
  let pool = nk ? CARDS.filter(c=>c.nk===nk) : [];
  if(names.length){ pool=pool.concat(CARDS.filter(c=>names.some(n=>n.length>2&&(c.nn===n||c.nn.startsWith(n+' ')||n.startsWith(c.nn+' ')||(n.length>4&&c.nn.includes(n)))))); }
  const seen=new Set(), out=[];
  pool.forEach(c=>{ if(seen.has(c.id)) return; seen.add(c.id); out.push({c,s:score(c)}); });
  out.sort((a,b)=>b.s-a.s || (b.c.set.date||'').localeCompare(a.c.set.date||''));
  return out.slice(0,8);
}
function crop(cv,box){
  let [x0,y0,x1,y1]=Array.isArray(box)&&box.length===4?box.map(Number):[0,0,1,1];
  if(![x0,y0,x1,y1].every(isFinite)||x1<=x0||y1<=y0){x0=0;y0=0;x1=1;y1=1;}
  if(x1>1.5||y1>1.5){ x0/=cv.width;x1/=cv.width;y0/=cv.height;y1/=cv.height; }
  const pad=.02; x0=Math.max(0,x0-pad);y0=Math.max(0,y0-pad);x1=Math.min(1,x1+pad);y1=Math.min(1,y1+pad);
  const sw=(x1-x0)*cv.width, sh=(y1-y0)*cv.height; const w=140, h=Math.round(w*sh/sw)||196;
  const c2=document.createElement('canvas'); c2.width=w; c2.height=h; c2.getContext('2d').drawImage(cv,x0*cv.width,y0*cv.height,sw,sh,0,0,w,h);
  return c2.toDataURL('image/jpeg',.75);
}
function scaleCanvas(src,max){ const sc=Math.min(1,max/Math.max(src.width,src.height)); if(sc===1) return src; const c=document.createElement('canvas'); c.width=Math.round(src.width*sc); c.height=Math.round(src.height*sc); c.getContext('2d').drawImage(src,0,0,c.width,c.height); return c; }

async function analyse(cv, mode){
  S.busy++; S.lastErr=null; S.errMsg=''; S.retry=false; if(S.busy===1) S.t0=Date.now(); renderBusy(); renderCamLast();
  try{
    const small=scaleCanvas(cv, mode==='one'?1100:1700);
    const b64=small.toDataURL('image/jpeg',.86).split(',')[1];
    let list=await recognise(b64,mode);
    if(mode==='one') list=list.slice(0,1);
    if(!list.length){ S.lastErr='none'; S.errMsg='Aucune carte reconnue : rapproche-toi, évite les reflets.'; return []; }
    const batch=Date.now();
    const items=list.map((d,i)=>{
      const m=matchCard(d); const top=m[0];
      const l=normLang(d.language);
      const amb=!top || ASIE[l] || !d.number || (m[1]&&m[1].s>top.s-0.6) || (Number(d.confidence)||0)<0.55 || top.s<4;
      const card=top&&top.c; const vs=card?variants(card):['N'];
      const v = d.finish==='reverse'&&vs.includes('R')?'R':(d.finish==='holo'&&vs.includes('H')?'H':vs[0]);
      return {k:batch+'-'+i, batch, d, m, pick:card?card.id:null, v, l, thumb:crop(small, mode==='one'?null:d.box), state:'new', amb, open:!!card&&!d.number};
    });
    S.results=items.concat(S.results).slice(0,80); S.lastBatch=batch;
    items.forEach(r=>{ if(r.pick) livePrice(r.pick).then(()=>{ renderResults(); renderCamLast(); }); });
    renderResults(); renderCamLast();
    return items;
  }catch(e){ S.lastErr=(e&&e.code)||'err'; S.errMsg=errText(e); if(e&&(e.code==='nokey'||e.code===401||e.code===403||(e.code===400&&/api key/i.test(e.message)))) setTimeout(openSettings,600); return []; }
  finally{ S.busy--; renderBusy(); renderCamLast(); }
}

async function onFile(file){
  try{ analyse(await loadImg(file),'auto'); }catch(e){ toast('Image illisible.'); }
}

/* ---------- live camera ---------- */
let STREAM=null, TORCH=false;
async function openCam(){
  if(!S.ph&&!apiKey()){ openSettings(); toast('Ajoute d’abord ta clé d’API.'); return; }
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){ toast('Caméra non disponible dans ce navigateur.'); endPhoto(); return; }
  try{
    STREAM=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:S.ph?3840:1920},height:{ideal:S.ph?2160:1080}},audio:false});
  }catch(e){ endPhoto(); toast(e&&e.name==='NotAllowedError'?(NATIVE?'Autorise la caméra : Paramètres du téléphone > Applications > Cotéo > Autorisations.':'Autorise l’accès à la caméra dans Chrome pour scanner.'):'Impossible d’ouvrir la caméra.'); return; }
  const v=$('#vid'); v.srcObject=STREAM; try{ await v.play(); }catch(e){}
  $('#cam').hidden=false; document.body.style.overflow='hidden';
  const tr=STREAM.getVideoTracks()[0]; let caps={}; try{ caps=tr.getCapabilities?tr.getCapabilities():{}; }catch(e){}
  $('#torchBtn').hidden=!caps.torch; TORCH=false; $('#torchBtn').classList.remove('on');
  try{ if(caps.focusMode&&caps.focusMode.includes('continuous')) await tr.applyConstraints({advanced:[{focusMode:'continuous'}]}); }catch(e){}
  setCamMode(S.ph?'photo':S.camMode); renderCamLast(); renderCamSess();
  clearInterval(RAF.timer); RAF.timer=setInterval(rafTick,250);
  if(NATIVE) NATIVE.keepAwake(true); else try{ if(navigator.wakeLock) WAKE=await navigator.wakeLock.request('screen'); }catch(e){ WAKE=null; }
}
function closeCam(){ if(NATIVE) NATIVE.keepAwake(false); clearInterval(RAF.timer); RAF.timer=null; try{ WAKE&&WAKE.release(); }catch(e){} WAKE=null; if(STREAM){ STREAM.getTracks().forEach(t=>t.stop()); STREAM=null; } $('#vid').srcObject=null; $('#cam').hidden=true; document.body.style.overflow=''; renderAll(); endPhoto(); }
const CAMHINT={photo:'',one:'Cadre la carte entière, numéro du bas lisible',page:'Cadre toute la page du classeur, bien à plat',raf:'Pose une carte dans le cadre : elle est scannée et ajoutée toute seule'};
function setCamMode(m){ S.camMode=m; document.querySelectorAll('#camMode button').forEach(b=>b.classList.toggle('on',b.dataset.m===m)); $('#guide').classList.toggle('page',m==='page'); $('#guide').classList.toggle('raf',m==='raf'); $('#camHint').textContent=m==='photo'?photoHint():CAMHINT[m]; $('#camMode').style.visibility=$('#camSess').style.visibility=m==='photo'?'hidden':''; RAF.sigs=[]; RAF.fails=0; RAF.paused=false; RAF.prev=null; RAF.stable=0; RAF.next=Date.now()+800; }
function guideRect(margin){
  const v=$('#vid'); const vw=v.videoWidth, vh=v.videoHeight; if(!vw) return null;
  const W=v.clientWidth, H=v.clientHeight; const sc=Math.max(W/vw,H/vh); const ox=(vw*sc-W)/2, oy=(vh*sc-H)/2;
  const g=$('#guide').getBoundingClientRect(), vr=v.getBoundingClientRect(); const m=margin;
  let gx=g.left-vr.left-g.width*m, gy=g.top-vr.top-g.height*m, gw=g.width*(1+2*m), gh=g.height*(1+2*m);
  let sx=(gx+ox)/sc, sy=(gy+oy)/sc, sw=gw/sc, sh=gh/sc;
  sx=Math.max(0,sx); sy=Math.max(0,sy); sw=Math.min(vw-sx,sw); sh=Math.min(vh-sy,sh);
  return {v,sx,sy,sw,sh};
}
function grab(){
  const r=guideRect(S.camMode==='page'?0.04:0.10); if(!r) return null;
  const cv=document.createElement('canvas'); cv.width=Math.round(r.sw); cv.height=Math.round(r.sh);
  cv.getContext('2d').drawImage(r.v,r.sx,r.sy,r.sw,r.sh,0,0,cv.width,cv.height); return cv;
}
async function shoot(auto){
  if(S.camMode==='photo'){ photoShot(); return; }
  if(!auto){ RAF.fails=0; RAF.paused=false; if(S.busy>=3){ toast('Analyses en cours, un instant…'); return; } }
  const cv=grab(); if(!cv){ if(!auto) toast('Caméra pas prête.'); return; }
  const g=$('#guide'); g.classList.remove('flash'); void g.offsetWidth; g.classList.add('flash');
  try{ navigator.vibrate && navigator.vibrate(30); }catch(e){}
  const raf=S.camMode==='raf';
  const items=await analyse(cv, S.camMode==='page'?'page':'one');
  if(!raf) return;
  if(S.lastErr===429) RAF.next=Date.now()+30000;
  else if(S.lastErr){ if(++RAF.fails>=2) RAF.paused=true; } else RAF.fails=0; // pas de rafale qui boucle sur des échecs
  const r=items[0]; if(!r) return;
  const dup = r.pick && RAF.lastId===mk(r.pick,r.v,r.l);
  if(r.pick && !r.amb && !dup){
    RAF.lastId=mk(r.pick,r.v,r.l); addResult(r); renderResults(); renderSession(); renderCamLast(); renderCamSess();
    try{ navigator.vibrate && navigator.vibrate([40,60,40]); }catch(e){}
  } else {
    if(dup) r.dup=true; renderCamLast();
    try{ navigator.vibrate && navigator.vibrate(250); }catch(e){}
  }
}
/* rafale : déclenche tout seul quand une nouvelle carte est posée et immobile */
const RAF={fails:0,paused:false,timer:null,prev:null,stable:0,sigs:[],next:0,lastId:null,cv:null};
let WAKE=null;
function sigNow(){
  const r=guideRect(0); if(!r) return null;
  const cv=RAF.cv||(RAF.cv=document.createElement('canvas')); cv.width=24; cv.height=32;
  const ctx=cv.getContext('2d',{willReadFrequently:true}); ctx.drawImage(r.v,r.sx,r.sy,r.sw,r.sh,0,0,24,32);
  const d=ctx.getImageData(0,0,24,32).data; const out=new Float32Array(768); let mean=0;
  for(let i=0;i<768;i++){ const l=0.3*d[i*4]+0.59*d[i*4+1]+0.11*d[i*4+2]; out[i]=l; mean+=l; }
  mean/=768; for(let i=0;i<768;i++) out[i]-=mean; return out;
}
function sdiff(a,b){ let t=0; for(let i=0;i<768;i++) t+=Math.abs(a[i]-b[i]); return t/768; }
function rafTick(){
  if(S.camMode!=='raf'||$('#cam').hidden) return;
  const s=sigNow(); if(!s) return;
  const mv=RAF.prev?sdiff(s,RAF.prev):99; RAF.prev=s; RAF.stable = mv<5 ? RAF.stable+1 : 0;
  const hint=$('#camHint'); const now=Date.now();
  if(S.busy){ hint.textContent='Analyse…'; return; }
  if(RAF.paused){ hint.textContent='Rafale en pause : touche le bouton photo pour reprendre'; return; }
  if(S.lastErr===429 && now<RAF.next){ hint.textContent='Limite gratuite atteinte : pause de quelques secondes…'; return; }
  if(RAF.stable<3){ hint.textContent=CAMHINT.raf; return; }
  if(RAF.sigs.some(x=>sdiff(x,s)<14)){ hint.textContent='Carte déjà scannée : pose la suivante'; return; }
  if(now<RAF.next) return;
  RAF.sigs.push(s); if(RAF.sigs.length>6) RAF.sigs.shift(); RAF.next=now+4000; shoot(true);
}
let busyT=null;
function renderBusy(){
  const sec=S.busy?Math.round((Date.now()-S.t0)/1000):0; const txt=(S.retry?'Second essai':'Analyse')+(sec>1?' · '+sec+' s':'');
  const b=$('#camBusy'); if(b){ b.style.visibility=S.busy?'visible':'hidden'; b.querySelector('span').textContent=txt; }
  const st=$('#scanStatus'); if(st) st.innerHTML=!$('#cam').hidden?'':S.busy?`<div class="card row"><div class="spin"></div><div>${txt}</div></div>`:S.errMsg?`<div class="note warn" role="alert">${esc(S.errMsg)}</div>`:'';
  if(S.busy&&!busyT) busyT=setInterval(renderBusy,1000); if(!S.busy&&busyT){ clearInterval(busyT); busyT=null; }
}
function renderCamSess(){ const el=$('#camSess'); if(el) el.textContent='Session · '+eur(S.session.v); }
function renderCamLast(){
  const el=$('#camLast'); if(!el||$('#cam').hidden) return; if(S.camMode==='photo'){ el.innerHTML=''; return; }
  if(S.errMsg){ el.innerHTML=`<div class="lastcard" role="alert"><div class="grow" style="font-size:14px">${esc(S.errMsg)}</div></div>`; return; }
  const items=S.results.filter(r=>r.batch===S.lastBatch); if(!items.length){ el.innerHTML=''; return; }
  if(items.length===1){
    const r=items[0]; const c=r.pick?BYID.get(r.pick):null;
    el.innerHTML = `<div class="lastcard"><img src="${r.thumb}" alt=""><div class="grow"><div class="t1 ell" style="font-weight:700">${c?esc(c.name):esc(r.d.name_fr||r.d.name_printed||'Carte inconnue')}</div><div class="sub ell">${c?`${esc(c.set.name)} · ${esc(c.num)}/${esc(c.set.off||'?')}`:'Pas trouvée dans la base'}</div>${langTag(r.l)}${r.dup&&c?'<span class="badge warn">Doublon ?</span>':(r.amb&&c?'<span class="badge warn">À vérifier</span>':'')}</div>${c?`<div class="price num" style="font-size:17px">${eur(price(c,r.v,r.l))}<small>${VLAB[r.v]}</small></div>`:''}${r.state==='new'&&c?`<button class="btn pri sm" data-act="resAdd" data-k="${r.k}">Ajouter</button>`:r.state==='added'?'<span class="badge ok">Ajoutée</span>':`<button class="btn sm" data-act="camToList">Voir</button>`}</div>`;
  } else {
    const ok=items.filter(r=>r.pick); const tot=ok.reduce((s,r)=>s+(price(BYID.get(r.pick),r.v,r.l)||0),0); const pend=ok.filter(r=>r.state==='new');
    el.innerHTML = `<div class="lastcard"><div class="grow"><div class="t1" style="font-weight:700">${items.length} cartes détectées</div><div class="sub num">${ok.length} reconnues · ${eur(tot)}</div></div><button class="btn sm" data-act="camToList">Détails</button>${pend.length?`<button class="btn pri sm" data-act="addBatch">Tout ajouter</button>`:'<span class="badge ok">Ajoutées</span>'}</div>`;
  }
}

/* ---------- photos recto / verso ---------- */
/* propriétaire d'une photo : 'c:'+carte rangée, ou 'a:'+annonce (chaque exemplaire en vente a les siennes) */
const PH=new Map(); // 'propriétaire#r' ou '#v' -> {b,at,url}
const SIDE={r:'Recto',v:'Verso'};
async function phInit(){ try{ const [k,v]=await Promise.all([IDB.keys('photos'),IDB.all('photos')]); k.forEach((x,i)=>PH.set(x,v[i])); }catch(e){}
  const old=Date.now()-30*864e5; // photos d'une carte retirée depuis longtemps
  [...PH.keys()].forEach(x=>{ const o=x.slice(0,-2); if(o.startsWith('c:')&&PH.get(x).at<old&&!holders(o.slice(2)).length&&!adsOf(o.slice(2)).length) phDel(x); }); }
function phUrl(x){ const p=PH.get(x); if(!p) return ''; return p.url||(p.url=URL.createObjectURL(p.b)); }
async function phSet(x,b){ try{ const p={b,at:Date.now()}; await IDB.set('photos',x,p); phDrop(x); PH.set(x,p); return true; }catch(e){ toast('Photo non enregistrée : mémoire du téléphone pleine ?'); return false; } }
function phDrop(x){ const p=PH.get(x); if(p&&p.url) URL.revokeObjectURL(p.url); PH.delete(x); }
function phDel(x){ phDrop(x); IDB.del('photos',x).catch(()=>{}); }
const phHas=o=>PH.has(o+'#r')||PH.has(o+'#v');
const phDelAll=o=>{ ['r','v'].forEach(s=>{ if(PH.has(o+'#'+s)) phDel(o+'#'+s); }); };
async function phCopy(a,b){ for(const s of ['r','v']) if(PH.has(a+'#'+s)&&!PH.has(b+'#'+s)) await phSet(b+'#'+s,PH.get(a+'#'+s).b); }
async function phMove(a,b){ if(!phHas(a)) return; await phCopy(a,b); if([...'rv'].every(s=>!PH.has(a+'#'+s)||PH.has(b+'#'+s))) phDelAll(a); }
function photoBlock(o){
  return `<div class="phs">${['r','v'].map(s=>{ const u=phUrl(o+'#'+s); return `<div class="phb"><button data-act="phShoot" data-o="${esc(o)}" data-s="${s}" aria-label="${u?'Reprendre':'Prendre'} la photo ${SIDE[s].toLowerCase()}">${u?`<img src="${u}" alt="${SIDE[s]}">`:`<b>+</b>`}<span>${SIDE[s]}</span></button>${u?`<button class="phx" data-act="phDel" data-x="${esc(o+'#'+s)}" aria-label="Supprimer la photo ${SIDE[s].toLowerCase()}">✕</button>`:''}</div>`; }).join('')}
  <div class="phside"><label class="btn sm" style="position:relative;overflow:hidden">Importer<input type="file" accept="image/*" data-ph="${esc(o)}" style="position:absolute;inset:0;opacity:0"></label>${phHas(o)?`<button class="btn sm" data-act="phSave" data-o="${esc(o)}">${NATIVE?'Vers la galerie':'Télécharger'}</button>`:''}</div></div>`;
}
const toBlob=cv=>new Promise(ok=>scaleCanvas(cv,1600).toBlob(ok,'image/jpeg',.88));
function photoHint(){ return S.ph?`Photo ${SIDE[S.ph.side].toLowerCase()} : cadre toute la carte, sans reflet`:''; }
function photoCam(o,side,back){ S.ph={o,side,back,mode:S.camMode}; closeSheet(); openCam(); }
function endPhoto(){ const p=S.ph; if(!p) return; S.ph=null; S.camMode=p.mode==='photo'?'one':p.mode; if(p.back) p.back(); }
async function photoShot(){
  const p=S.ph; if(!p||p.busy) return; const cv=grab(); if(!cv){ toast('Caméra pas prête.'); return; }
  p.busy=true; const g=$('#guide'); g.classList.remove('flash'); void g.offsetWidth; g.classList.add('flash');
  const b=await toBlob(cv), ok=b&&await phSet(p.o+'#'+p.side,b); p.busy=false; if(!ok||S.ph!==p) return;
  if(p.side==='r'&&!PH.has(p.o+'#v')){ p.side='v'; $('#camHint').textContent=photoHint(); toast('Recto enregistré : retourne la carte'); }
  else { closeCam(); toast('Photo enregistrée'); }
}
function loadImg(file){ return new Promise((ok,ko)=>{ const u=URL.createObjectURL(file), im=new Image(); im.onload=()=>{ const sc=Math.min(1,2000/Math.max(im.naturalWidth,im.naturalHeight)), cv=document.createElement('canvas'); cv.width=Math.round(im.naturalWidth*sc); cv.height=Math.round(im.naturalHeight*sc); cv.getContext('2d').drawImage(im,0,0,cv.width,cv.height); URL.revokeObjectURL(u); ok(cv); }; im.onerror=()=>{ URL.revokeObjectURL(u); ko(); }; im.src=u; }); }
async function phImport(o,file){
  const s=!PH.has(o+'#r')?'r':!PH.has(o+'#v')?'v':null; if(!s){ toast('Supprime d’abord une des deux photos.'); return; }
  try{ const b=await toBlob(await loadImg(file)); if(b&&await phSet(o+'#'+s,b)) toast(SIDE[s]+' enregistré'); }catch(e){ toast('Image illisible.'); }
  sheetAgain();
}
const sheetAgain=()=>{ if($('#ebSheet')){ ebReadPrice(); renderEbay(true); } else if($('#cardSheet')) renderCardSheet(true); };
async function phSave(o){
  const id=o.startsWith('a:')?(ADS.find(a=>'a:'+a.uid===o)||EB).id:o.slice(2).split('|')[0], c=BYID.get(id);
  const base=norm((c?c.name+' '+c.num:'carte')).replace(/ /g,'-'); let n=0;
  for(const s of ['r','v']){ const p=PH.get(o+'#'+s); if(!p) continue; const name=`coteo-${base}-${SIDE[s].toLowerCase()}-${Date.now().toString(36)}.jpg`;
    if(NATIVE){ const b64=await new Promise(ok=>{ const f=new FileReader(); f.onload=()=>ok(String(f.result).split(',')[1]); f.readAsDataURL(p.b); }); if(NATIVE.savePhoto(name,b64)) n++; }
    else { const a=document.createElement('a'); a.href=phUrl(o+'#'+s); a.download=name; document.body.appendChild(a); a.click(); a.remove(); n++; } }
  toast(n?n+' photo'+(n>1?'s':'')+(NATIVE?' dans la galerie, album Coteo':' enregistrée'+(n>1?'s':'')):'Photos non enregistrées dans la galerie (il faut Android 10 ou plus récent).');
}

/* ---------- scan results list ---------- */
function renderResults(){
  const box=$('#scanRes'); if(!box) return; saveScans();
  if(!S.results.length){ box.innerHTML=`<div class="empty"><div style="font-size:15px;color:var(--tx);font-weight:600;margin-bottom:4px">Aucun scan pour l'instant</div>Bien à plat, sans reflet : le numéro en bas de la carte doit être lisible.</div>`; return; }
  const pending=S.results.filter(r=>r.state==='new'&&r.pick);
  let html = pending.length>1 ? `<div class="row"><button class="btn pri grow" data-act="addAll">Tout ajouter (${pending.length}) · ${eur(pending.reduce((s,r)=>s+(price(BYID.get(r.pick),r.v,r.l)||0),0))}</button><button class="btn" data-act="clearRes">Effacer</button></div>` : `<div style="text-align:right"><button class="btn sm ghost" data-act="clearRes">Effacer les résultats</button></div>`;
  html += S.results.map(r=>{
    const c=r.pick?BYID.get(r.pick):null; const vs=c?variants(c):[];
    const status = r.state==='added'?'<span class="badge ok">Ajoutée</span>':r.state==='skip'?'<span class="badge">Ignorée</span>':(r.amb&&c?'<span class="badge warn">À vérifier</span>':'');
    const head = c ? `<div class="nm ell">${esc(c.name)}</div><div class="sub ell">${esc(c.set.name)} · ${esc(c.num)}/${esc(c.set.off||'?')}</div><div class="row" style="margin-top:4px;gap:6px"><span class="badge">${esc(c.rar||'—')}</span>${langTag(r.l)}${status}</div>`
      : `<div class="nm ell">${esc(r.d.name_fr||r.d.name_printed||'Carte inconnue')}</div><div class="sub">Pas trouvée dans la base${r.d.number?` (n° ${esc(r.d.number)}${r.d.total?'/'+esc(r.d.total):''})`:''}</div>`;
    let body = `<div class="row" style="align-items:flex-start"><img class="ph" src="${r.thumb}" alt=""><div class="grow">${head}</div>${c?`<div class="price num" style="font-size:18px">${eur(price(c,r.v,r.l))}<small>${VLAB[r.v]}</small></div>`:''}</div>`;
    if(r.state==='new'){
      if(c){
        if(vs.length>1) body+=`<div class="seg" style="margin-top:10px">${vs.map(v=>`<button data-act="resV" data-k="${r.k}" data-v="${v}" class="${v===r.v?'on':''}">${VLAB[v]}</button>`).join('')}</div>`;
        body+=`<div class="row" style="margin-top:10px"><label class="sub" for="l${r.k}" style="flex:none">Langue</label><select id="l${r.k}" data-resl="${r.k}">${langOpts(r.l)}</select></div>`;
        const tip=ASIE[r.l]?'Carte asiatique : sa numérotation est différente, vérifie bien la série. Pas de cote automatique, tu pourras saisir ta valeur dans la collection.':!r.d.number?'Numéro illisible : choisis la bonne série ci-dessous, ou rescanne en rapprochant le bas de la carte.':'';
        if(tip) body+=`<div class="note warn" style="margin-top:10px">${tip}</div>`;
        body+=`<div class="row" style="margin-top:10px"><button class="btn pri grow" data-act="resAdd" data-k="${r.k}">Ajouter</button><button class="btn" data-act="resAlt" data-k="${r.k}">${r.open?'Masquer':'Pas la bonne ?'}</button><button class="btn ghost" data-act="resSkip" data-k="${r.k}" aria-label="Ignorer">✕</button></div>`;
      } else body+=`<div class="row" style="margin-top:10px"><button class="btn pri grow" data-act="resSearch" data-k="${r.k}">Chercher à la main</button><button class="btn ghost" data-act="resSkip" data-k="${r.k}">Ignorer</button></div>`;
      if(r.open&&r.m.length) body+=`<div class="alts">${r.m.filter(x=>x.c.id!==r.pick).slice(0,6).map(x=>`<button class="alt" data-act="resPick" data-k="${r.k}" data-id="${esc(x.c.id)}">${tile(x.c)}<div class="grow"><div class="ell">${esc(x.c.name)}</div><div class="t2 ell">${esc(x.c.set.name)} · ${esc(x.c.num)}/${esc(x.c.set.off||'?')}</div></div><div class="price num">${eur(price(x.c,'N'))}</div></button>`).join('')}<button class="alt" data-act="resSearch" data-k="${r.k}" style="color:var(--ac);font-weight:600">Chercher une autre carte…</button></div>`;
    }
    return `<div class="res ${r.state!=='new'?'done':''}">${body}</div>`;
  }).join('');
  box.innerHTML=html;
}
const findRes=k=>S.results.find(r=>r.k===k);
function addResult(r){ const c=BYID.get(r.pick); if(!c||r.state!=='new') return; r.state='added'; S.session.n++; S.session.v+=price(c,r.v,r.l)||0; addCard(validTarget(),c.id,r.v,1,r.l); }
/* les scans restent là après fermeture de l'appli */
let scansOk=false, scanT=null;
function saveScans(now){ if(!scansOk) return; clearTimeout(scanT); const f=()=>{ scanT=null; IDB.set('kv','scans',{at:Date.now(),session:S.session,results:S.results.map(r=>Object.assign({},r,{m:r.m.map(x=>[x.c.id,x.s])}))}).catch(()=>{}); }; if(now) f(); else scanT=setTimeout(f,400); }
async function loadScans(){
  try{ const d=await IDB.get('kv','scans');
    if(d&&Array.isArray(d.results)){ const old=d.results.map(r=>Object.assign({},r,{m:(r.m||[]).map(([id,s])=>({c:BYID.get(id),s})).filter(x=>x.c),pick:BYID.has(r.pick)?r.pick:null})); S.results=S.results.concat(old).slice(0,80); if(!S.session.n&&d.session&&Date.now()-d.at<6*3600e3) S.session=d.session; }
  }catch(e){}
  scansOk=true;
}

/* ---------- collections ---------- */
function renderCols(){
  const el=$('#v-cols'); if(S.col&&!COLS[S.col]) S.col=null;
  if(!S.col){
    const ids=colIds(); let tv=0,tn=0; ids.forEach(id=>{ const s=colStats(COLS[id]); tv+=s.v; tn+=s.n; });
    el.innerHTML=`<h2>Collections</h2><div class="hero"><div class="sub">Valeur totale</div><div class="v num">${eur(tv)}</div><div class="sub num">${tn} carte${tn>1?'s':''} · ${ids.length} collection${ids.length>1?'s':''}</div></div>
    ${HOLD?`<div class="note warn" style="margin-top:12px">Une sauvegarde automatique attend d'être restaurée. <a href="#" data-act="autoAsk">Voir</a></div>`:''}${histBlock()}${moversBlock()}
    <div class="stack" style="margin-top:12px">${ids.length?ids.map(id=>{ const c=COLS[id], s=colStats(c); return `<button class="colcard" data-act="openCol" data-id="${esc(id)}"><div class="ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#9aa1ba" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/></svg></div><div class="grow"><div class="ell" style="font-weight:700">${esc(c.name)}</div><div class="sub num">${s.n} carte${s.n>1?'s':''}</div></div><div class="val num">${eur(s.v)}</div></button>`; }).join(''):`<div class="empty">Aucune carte pour l'instant.<br>Scanne ta première carte pour démarrer.</div>`}
    <button class="btn" style="width:100%" data-act="newCol">+ Nouvelle collection</button>
    <div class="row"><button class="btn grow" data-act="backup">Sauvegarder</button><label class="btn grow" style="position:relative;overflow:hidden">Restaurer<input type="file" accept="application/json,.json" id="restoreIn" style="position:absolute;inset:0;opacity:0"></label></div>
    <div class="note">${backupNote()}</div></div>`;
    bindHist();
    return;
  }
  const col=COLS[S.col], s=colStats(col), so=S.sort;
  const items=Object.entries(col.items||{}).map(([k,it])=>({k,it,c:BYID.get(it.id)})).filter(x=>x.c);
  items.sort((a,b)=> so==='name'?a.c.name.localeCompare(b.c.name,'fr'): so==='set'?((b.c.set.date||'').localeCompare(a.c.set.date||'')||numKey(a.c.num)-numKey(b.c.num)): so==='recent'?(b.it.t||0)-(a.it.t||0): (ival(b.it)||0)*b.it.q-(ival(a.it)||0)*a.it.q);
  let cost=0,worth=0; items.forEach(x=>{ if(x.it.pa!=null&&ival(x.it)!=null){ cost+=x.it.pa*x.it.q; worth+=ival(x.it)*x.it.q; } });
  el.innerHTML=`<button class="back" data-act="colBack">‹ Collections</button>
  <div class="hero"><div class="row"><div class="grow"><div class="ell" style="font-size:20px;font-weight:800">${esc(col.name)}</div><div class="sub num">${s.n} carte${s.n>1?'s':''}</div></div><button class="btn sm" data-act="colMenu">Options</button></div><div class="v num" style="margin-top:6px">${eur(s.v)}</div>${cost||worth?`<div class="sub num">Cartes au prix d'achat connu : payées ${eur(cost)}, valeur ${eur(worth)}</div>`:''}<button class="btn sm" style="margin-top:8px" data-act="refreshCol">Actualiser les prix</button></div>
  <div class="row" style="margin:12px 0"><label class="sub" for="sortSel" style="flex:none">Trier par</label><select id="sortSel">${[['value','Valeur'],['recent','Ajout récent'],['name','Nom'],['set','Série']].map(([v,l])=>`<option value="${v}" ${so===v?'selected':''}>${l}</option>`).join('')}</select></div>
  ${items.length?`<div class="list">${items.map(x=>`<div class="li"><button data-act="card" data-id="${esc(x.c.id)}" data-v="${x.it.v}" data-l="${esc(x.it.l||'fr')}" class="row grow" style="text-align:left">${tile(x.c)}<div class="grow"><div class="t1 ell">${esc(x.c.name)}${langTag(x.it.l)}</div><div class="t2 ell">${esc(x.c.set.name)} · ${esc(x.c.num)} · ${VLAB[x.it.v]}</div><div class="t2 num">${ival(x.it)==null?'Sans cote : ajoute ta valeur':eur(ival(x.it))+' pièce'}</div></div></button><div style="text-align:right"><div class="price num" style="margin-bottom:4px">${ival(x.it)==null?'—':eur(ival(x.it)*x.it.q)}</div><div class="step"><button data-act="qty" data-k="${esc(x.k)}" data-d="-1">−</button><span class="num">${x.it.q}</span><button data-act="qty" data-k="${esc(x.k)}" data-d="1">+</button></div></div></div>`).join('')}</div>`:`<div class="empty">Collection vide.</div>`}`;
}
async function refreshCol(){
  const ids=[...new Set(Object.values(COLS[S.col].items||{}).map(it=>it.id))]; if(!ids.length) return;
  toast('Actualisation de '+ids.length+' prix…'); let i=0;
  const worker=async()=>{ while(i<ids.length){ const id=ids[i++]; await livePrice(id,true); } };
  await Promise.all([worker(),worker(),worker(),worker()]); lset(K.prices,LIVE); recordHist(); renderAll(); toast('Prix à jour');
}

/* ---------- recherche ---------- */
const byDate=(a,b)=>(b.set.date||'').localeCompare(a.set.date||'');
let VOCAB=null;
function closeWord(w){ // mot connu le plus proche, pour les fautes de frappe
  if(!VOCAB){ VOCAB=new Map(); CARDS.forEach(c=>c.nw.forEach(x=>{ if(x.length>3&&!/\d/.test(x)) VOCAB.set(x,(VOCAB.get(x)||0)+1); })); }
  const max=w.length<6?1:2; let best=null,bd=max+1,bn=0;
  VOCAB.forEach((n,x)=>{ if(Math.abs(x.length-w.length)>max) return; const d=lev(w,x); if(d<bd||(d===bd&&n>bn)){ best=x; bd=d; bn=n; } });
  return best;
}
function searchCards(q){
  const m=q.match(/^\s*([a-z]{0,6}\s?\d+)\s*(?:\/\s*(\d+))?\s*$/i);
  if(m){ const nk=normNum(m[1]), tot=m[2]?parseInt(m[2],10):null, res=CARDS.filter(c=>c.nk===nk&&(!tot||c.set.off===tot||c.set.tot===tot)); if(res.length) return {res}; }
  const nq=norm(q); if(!nq) return {res:[]};
  const res=CARDS.filter(c=>c.nn.includes(nq)); if(res.length) return {res:res.sort((a,b)=>(b.nn.startsWith(nq)-a.nn.startsWith(nq))||byDate(a,b))};
  // plusieurs mots : nom, numéro et série dans n'importe quel ordre (« pikachu 25 », « mew 151 »)
  const toks=q.trim().split(/\s+/).flatMap(t=>{ const n=t.match(/^#?([a-z]{0,6}\d+)\/[a-z]{0,6}?(\d+)$/i); return n?[{nk:normNum(n[1]),tot:parseInt(n[2],10)}]:norm(t).split(' ').filter(Boolean).map(w=>({w,nk:/\d/.test(w)?normNum(w):null})); });
  const run=ts=>{ const out=[]; for(const c of CARDS){ let sc=0; for(const t of ts){
      const p = t.tot ? (c.nk===t.nk&&(c.set.off===t.tot||c.set.tot===t.tot)?3:0) : c.nw.includes(t.w)?4 : c.nw.some(x=>x.startsWith(t.w))?3 : t.nk&&c.nk===t.nk?2 : c.set.nw.some(x=>x.startsWith(t.w))?1 : 0;
      if(!p){ sc=0; break; } sc+=p; } if(sc) out.push({c,sc}); }
    return out.sort((a,b)=>b.sc-a.sc||byDate(a.c,b.c)).map(x=>x.c); };
  const r1=run(toks); if(r1.length) return {res:r1};
  let fixed=false; const t2=toks.map(t=>{ if(!t.w||t.nk||t.w.length<4||CARDS.some(c=>c.nw.some(x=>x.startsWith(t.w))||c.set.nw.some(x=>x.startsWith(t.w)))) return t; const w=closeWord(t.w); if(!w) return t; fixed=true; return {w,nk:null}; });
  return fixed ? {res:run(t2),fix:t2.map(t=>t.tot?t.nk+'/'+t.tot:t.w).join(' ')} : {res:[]};
}

/* ---------- explore ---------- */
function fmtMonth(d){ if(!d) return ''; const [y,m]=d.split('-'); try{ return new Date(+y,(+m||1)-1,1).toLocaleDateString('fr-FR',{month:'short',year:'numeric'}); }catch(e){ return d; } }
function cardRow(c,own){ const o=own.get(c.id); return `<button class="li" data-act="card" data-id="${esc(c.id)}">${tile(c)}<div class="grow"><div class="t1 ell">${esc(c.name)}${o?`<span class="own">×${o}</span>`:''}</div><div class="t2 ell">${esc(c.set.name)} · ${esc(c.num)}/${esc(c.set.off||'?')}</div><div class="t2 ell">${esc(c.rar||'')}</div></div><div class="price num">${eur(price(c,'N'))}${c.th!=null&&(c.vf&2)?`<small>Rev. ${eur(c.th)}</small>`:''}</div></button>`; }
function renderExplore(){
  const el=$('#exBody'), own=ownedMap(), q=S.q.trim();
  if(q){
    const f=searchCards(q), n=f.res.length, res=f.res.slice(0,80);
    el.innerHTML = n?`<div class="sub" style="margin-bottom:8px">${n} résultat${n>1?'s':''}${n>80?' (80 premiers)':''}${f.fix?` pour « ${esc(f.fix)} »`:''}</div><div class="list">${res.map(c=>cardRow(c,own)).join('')}</div>`:`<div class="empty">Aucune carte trouvée.<br>Essaie le nom français, le numéro « 025/198 », ou les deux : « pikachu 25 ».</div>`;
    return;
  }
  if(S.exSet!=null){
    const set=SETS[S.exSet], cards=BYSET.get(set.i)||[], have=cards.filter(c=>own.has(c.id)).length;
    el.innerHTML=`<button class="back" data-act="exBack">‹ Toutes les séries</button><div class="hero"><div class="sub">${esc(set.serie)} · ${esc(fmtMonth(set.date))}</div><div style="font-size:22px;font-weight:800">${esc(set.name)}</div><div class="sub num" style="margin-top:4px">${have}/${cards.length} possédées</div><div class="bar"><i style="width:${cards.length?Math.round(100*have/cards.length):0}%"></i></div></div><div class="list" style="margin-top:12px">${cards.map(c=>cardRow(c,own)).join('')}</div>`;
    return;
  }
  const groups=[], idx={};
  SETS.slice().reverse().forEach(s=>{ if(!(BYSET.get(s.i)||[]).length) return; if(idx[s.serie]==null){ idx[s.serie]=groups.length; groups.push({name:s.serie,sets:[]}); } groups[idx[s.serie]].sets.push(s); });
  el.innerHTML=groups.map(g=>`<div class="serie">${esc(g.name)}</div><div class="list">${g.sets.map(s=>{ const cs=BYSET.get(s.i), h=cs.filter(c=>own.has(c.id)).length; return `<button class="li" data-act="openSet" data-i="${s.i}"><div class="grow"><div class="t1 ell">${esc(s.name)}</div><div class="t2 num">${esc(fmtMonth(s.date))} · ${cs.length} cartes${h?` · <span style="color:var(--ok)">${h} possédée${h>1?'s':''}</span>`:''}</div>${h?`<div class="bar"><i style="width:${Math.round(100*h/cs.length)}%"></i></div>`:''}</div><span style="color:var(--mu2)">›</span></button>`; }).join('')}</div>`).join('');
}

/* ---------- card sheet ---------- */
let SH={};
function openCard(id,v,l){ const c=BYID.get(id); if(!c) return; const vs=variants(c);
  if(!v) for(const cid of colIds()){ const it=Object.values(COLS[cid].items||{}).find(x=>x.id===id); if(it){ v=it.v; l=it.l; break; } } // ouvre l'exemplaire possédé
  SH={id,v:vs.includes(v)?v:vs[0],l:LANG[l]?l:'fr',q:1,pa:'',col:validTarget()}; renderCardSheet(); livePrice(id).then(()=>{ if($('#cardSheet')&&$('#sheet').classList.contains('on')&&SH.id===id&&!typing()) renderCardSheet(true); }); }
const typing=()=>{ const a=document.activeElement; return !!(a&&a.closest&&a.closest('#sheet')&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); };
function ownedAt(k){ const cid=S.tab==='cols'&&S.col&&COLS[S.col]&&COLS[S.col].items[k]?S.col:holders(k)[0]; return cid?{cid,it:COLS[cid].items[k]}:null; }
function renderCardSheet(keep){
  const c=BYID.get(SH.id), vs=variants(c), own=ownedMap().get(c.id)||0;
  if(keep&&$('#shPa')) SH.pa=$('#shPa').value;
  const big=imgUrl(c,'high'), k=mk(c.id,SH.v,SH.l), mine=ownedAt(k), ads=adsOf(k), p1=price(c,SH.v,SH.l);
  const html=`<div id="cardSheet">${big?`<img class="bigimg" src="${big}" alt="${esc(c.name)}" onerror="this.remove()">`:''}<div class="row" style="align-items:flex-start">${big?'':tile(c)}<div class="grow"><div style="font-size:20px;font-weight:800">${esc(c.name)}</div><div class="sub">${esc(c.set.name)} · ${esc(c.num)}/${esc(c.set.off||'?')}</div><div class="sub">${esc(c.set.serie)} · ${esc(c.rar||'—')}${own?` · <span style="color:var(--ok)">${own} possédée${own>1?'s':''}</span>`:''}</div></div></div>
  <div class="ptab num" style="margin-top:14px"><div><small>Tendance</small><b>${eur(c.t)}</b></div><div><small>Moy. 30 jours</small><b>${eur(c.a)}</b></div><div><small>Reverse</small><b>${(c.vf&2)?eur(c.th??c.ah):'—'}</b></div></div>
  <div class="sub" style="margin-top:6px;font-size:12px">${c.pd?'Prix Cardmarket actualisés à '+new Date(c.pd).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}):'Prix Cardmarket du '+new Date(RAW.date).toLocaleDateString('fr-FR')}</div>
  ${ASIE[SH.l]?`<div class="note warn" style="margin-top:8px">Ces prix sont ceux de la carte occidentale : ils ne valent pas pour une carte en ${LANG[SH.l][0].toLowerCase()}.</div>`:''}
  <div class="stack" style="margin-top:12px">
    <div class="row">${vs.length>1?`<div class="seg grow">${vs.map(v=>`<button data-act="shV" data-v="${v}" class="${v===SH.v?'on':''}">${VLAB[v]}</button>`).join('')}</div>`:''}<select id="shLang" aria-label="Langue de la carte" style="${vs.length>1?'width:130px;flex:none':''}">${langOpts(SH.l)}</select></div>
    ${mine?`<div class="card"><div class="row"><div class="grow ell" style="font-weight:700">Dans « ${esc(COLS[mine.cid].name)} »</div><b class="num">×${mine.it.q}</b></div>
      <div class="row" style="margin-top:10px;align-items:flex-end"><div class="grow"><label class="fld" for="itPa">Prix d'achat à l'unité (€)</label><input type="text" inputmode="decimal" id="itPa" placeholder="Non renseigné" value="${numOut(mine.it.pa)}"></div><div class="grow"><label class="fld" for="itLang">Corriger la langue</label><select id="itLang">${langOpts(SH.l)}</select></div></div>
      ${ASIE[SH.l]?`<div style="margin-top:10px"><label class="fld" for="itPv">Ma valeur à l'unité (€)</label><input type="text" inputmode="decimal" id="itPv" placeholder="Pas de cote automatique" value="${numOut(mine.it.pv)}"></div>`:''}
      <div class="fld" style="font-size:13px;color:var(--mu);margin:12px 0 6px">Mes photos</div>${photoBlock('c:'+k)}</div>`:''}
    ${ads.length?`<div class="card"><div style="font-weight:700;margin-bottom:4px">${ads.length} en vente sur eBay${mine?` sur ${mine.it.q} possédée${mine.it.q>1?'s':''}`:''}</div>${ads.map(a=>`<button class="row" style="width:100%;padding:8px 0" data-act="ad" data-u="${esc(a.uid)}"><span class="grow sub" style="text-align:left">depuis le ${fmtDay(a.at)}</span><b class="num">${eur(a.p)}</b><span class="sub">›</span></button>`).join('')}</div>`:''}
    <button class="btn" style="width:100%" data-act="ebay">${ads.length?'Créer une autre annonce eBay':'Créer l\'annonce eBay'}</button>
    <div class="serie" style="margin-top:20px">Ajouter</div>
    <div><label class="fld" for="shCol">Collection</label><select id="shCol">${colOptions(SH.col)}</select></div>
    <div class="row" style="align-items:flex-end"><div class="grow"><label class="fld" for="shPa">Prix d'achat à l'unité (€, facultatif)</label><input type="text" inputmode="decimal" id="shPa" value="${esc(SH.pa)}"></div><div class="step" style="height:46px"><button data-act="shQ" data-d="-1" aria-label="Moins">−</button><span class="num">${SH.q}</span><button data-act="shQ" data-d="1" aria-label="Plus">+</button></div></div>
    <button class="btn pri" style="width:100%" data-act="shAdd">Ajouter${p1==null?'':' · '+eur(p1*SH.q)}</button>
    <a class="btn ghost" style="width:100%;text-decoration:none;color:var(--tx)" target="_blank" rel="noopener" href="https://www.cardmarket.com/fr/Pokemon/Products/Search?searchString=${encodeURIComponent(c.name)}">Voir sur Cardmarket</a>
  </div></div>`;
  if(keep){ const top=$('#sheet').scrollTop; $('#sheet').innerHTML='<div class="grab"></div>'+html; $('#sheet').scrollTop=top; } else openSheet(html);
}
/* prix d'achat et valeur personnelle, enregistrés dès la saisie */
function setItem(field,el){ const o=ownedAt(mk(SH.id,SH.v,SH.l)); if(!o) return; const v=numIn(el.value); if(Number.isNaN(v)){ toast('Montant invalide.'); el.value=numOut(o.it[field]); return; } if(v==null) delete o.it[field]; else o.it[field]=v; saveCols(); renderAll(); toast('Enregistré'); }

/* ---------- annonce eBay ---------- */
const EBDEF={marge:10,min:1,ship:'Envoi soigné : carte protégée par sleeve et toploader, sous enveloppe rigide avec suivi.',cond:'nm',feePct:0,feeFix:0,shipc:0};
function ebCfg(){ return Object.assign({},EBDEF,lget(K.ebay,{})); }
/* annonces : une entrée par exemplaire en vente. La v1 n'en gardait qu'une par carte (coteo.listed, laissé en place) */
const oldAds=L=>Object.entries(L||{}).filter(([,x])=>x).map(([k,x])=>{ const [id,v]=k.split('|'); return {uid:'m-'+k,id,v:v||'N',l:LANG[x.lang]?x.lang:'fr',p:x.p,cond:x.cond||'nm',at:x.at||Date.now()}; });
let ADS=lget(K.ads,null); if(!Array.isArray(ADS)){ ADS=oldAds(lget(K.listed,{})); lset(K.ads,ADS); }
function saveAds(){ if(!lset(K.ads,ADS)) toast('Mémoire du téléphone pleine : fais une sauvegarde.'); dirty(); }
const adKey=a=>mk(a.id,a.v,a.l);
function adsOf(k){ return ADS.filter(a=>adKey(a)===k); }
const feeOf=(p,cfg)=>Math.round((p*cfg.feePct/100+(cfg.feePct||cfg.feeFix?cfg.feeFix:0))*100)/100;
/* exemplaire de la collection qui correspond à une annonce (à défaut, la même carte rangée en français) */
function adItem(a){ for(const k of [adKey(a),mk(a.id,a.v)]){ const h=holders(k); if(h.length) return {cid:h[0],k,it:COLS[h[0]].items[k]}; } return null; }
const COND={nm:'Proche du neuf ou mieux',ex:'Légèrement jouée (Excellent)',vg:'Moyennement jouée (Très bon)',po:'Très jouée (Médiocre)'};
const FIN={N:'Normale',H:'Holo',R:'Reverse Holo'};
function ebRound(p){ if(p<=0) return 0; const r = p<20 ? Math.ceil(p*2)/2-0.01 : Math.ceil(p)-0.01; return Math.round(r*100)/100; }
function ebBase(e){ const o=adItem(e); return o&&o.it.pv!=null?o.it.pv:price(BYID.get(e.id),e.v,e.lang||e.l); }
function ebSuggest(e){ const cfg=ebCfg(); const base=ebBase(e); if(base==null) return Math.max(cfg.min,0.99); return Math.max(ebRound(base*(1+cfg.marge/100)), cfg.min); }
function ebTitle(c,v,lang){
  const rar = /^(commune|peu commune|sans rarete)$/.test(norm(c.rar)) ? '' : c.rar;
  let p=[['Carte Pokémon',3],[c.name,0],[c.num+'/'+(c.set.off||'?'),0],[v==='R'?'Reverse':(v==='H'?'Holo':''),1],[rar,4],[c.set.name,2],[(LANG[lang]||LANG.fr)[1],0]].filter(x=>x[0]);
  let t=p.map(x=>x[0]).join(' ');
  for(const lvl of [4,3,2,1]){ if(t.length<=80) break; p=p.filter(x=>x[1]!==lvl); t=p.map(x=>x[0]).join(' '); }
  return t.slice(0,80);
}
function ebDesc(c,v,e){ const cfg=ebCfg(); return [
  `Carte Pokémon à l'unité : ${c.name}`,'',
  `Série : ${c.set.name} (${c.set.serie}${c.set.date?', '+c.set.date.slice(0,4):''})`,
  `Numéro : ${c.num}/${c.set.off||'?'}`,
  c.rar?`Rareté : ${c.rar}`:null,
  `Version : ${FIN[v]||'Normale'}`,
  `Langue : ${(LANG[e.lang]||LANG.fr)[0]}`,
  `État : ${COND[e.cond]}`,'',
  'La carte envoyée est celle des photos.',
  cfg.ship||null].filter(x=>x!==null).join('\n').replace(/\n{3,}/g,'\n\n').trim(); }
function ebSpecs(c,v,e){ return [
  ['Jeu','Pokémon JCC'],['Personnage',c.name.replace(/[-\s](ex|EX|GX|V|VMAX|VSTAR|LV\.X|BREAK)$/,'')],['Nom de la carte',c.name],['Série',c.set.name],['Numéro de la carte',c.num+'/'+(c.set.off||'?')],
  ['Rareté',c.rar||'—'],['Finition',v==='R'?'Reverse Holo':(v==='H'?'Holo':'Normale')],['Langue',(LANG[e.lang]||LANG.fr)[0]],['Fabricant','The Pokémon Company'],
  ['Graduée','Non'],['État de la carte',COND[e.cond]],['Année de fabrication',c.set.date?c.set.date.slice(0,4):'—']]; }
let EB={};
function openEbay(uid){
  const ad=uid&&ADS.find(a=>a.uid===uid), cfg=ebCfg();
  EB = ad ? {uid,saved:true,id:ad.id,v:ad.v,l:ad.l,lang:ad.l,cond:ad.cond,p:ad.p} : {uid:'a'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),saved:false,id:SH.id,v:SH.v,l:SH.l,lang:SH.l,cond:cfg.cond};
  if(!ad) EB.p=ebSuggest(EB);
  const me=EB; renderEbay(); livePrice(EB.id).then(()=>{ if(EB!==me||!$('#ebSheet')||typing()) return; if(!EB.saved&&!EB.touched) EB.p=ebSuggest(EB); renderEbay(true); });
}
/* photos : celles de la carte pour une première annonce, sinon celles propres à cette annonce */
const ebOwner=()=>EB.saved||adsOf(mk(EB.id,EB.v,EB.l)).length?'a:'+EB.uid:'c:'+mk(EB.id,EB.v,EB.l);
function ebNet(){ const cfg=ebCfg(), o=adItem(EB), pa=o?o.it.pa:null, fee=feeOf(EB.p,cfg), net=EB.p-fee-cfg.shipc-(pa||0);
  return `${pa!=null?'Bénéfice estimé':'Reste après frais'} : <b style="color:${net<0?'var(--red)':'var(--ok)'}">${eur(net)}</b><br>${pa!=null?`achat ${eur(pa)} · `:''}frais eBay ${eur(fee)} · envoi ${eur(cfg.shipc)}${pa==null?' · prix d\'achat à saisir dans la fiche de la carte':''}`; }
function renderEbay(keep){
  const c=BYID.get(EB.id), cfg=ebCfg(), e=EB;
  const t=ebTitle(c,e.v,e.lang), d=ebDesc(c,e.v,e), sp=ebSpecs(c,e.v,e);
  const sold='https://www.ebay.fr/sch/i.html?_nkw='+encodeURIComponent('pokemon '+c.name+' '+c.num+'/'+(c.set.off||''))+'&LH_Sold=1&LH_Complete=1&_sop=13';
  const base=ebBase(e);
  const html=`<div id="ebSheet"><div style="font-size:20px;font-weight:800">Annonce eBay</div><div class="sub" style="margin-bottom:12px">${esc(c.name)} · ${esc(c.set.name)} · ${esc(c.num)}/${esc(c.set.off||'?')} · ${FIN[e.v]}</div>
  <div class="hero"><div class="row" style="align-items:flex-end"><div class="grow"><div class="sub">Prix de vente</div><div class="row" style="gap:6px"><input id="ebPrice" type="text" inputmode="decimal" value="${String(e.p.toFixed(2)).replace('.',',')}" style="width:130px;font-size:24px;font-weight:800;color:var(--ac);padding:6px 10px"><b style="font-size:22px">€</b></div></div><button class="btn sm" data-act="ebReset">Prix conseillé</button></div>
  <div class="sub num" style="margin-top:8px;font-size:13px">${base==null?'Pas de cote pour cette carte : fixe le prix toi-même, en regardant les ventes réussies.':`${ASIE[e.lang]?'Ta valeur':'Cote Cardmarket'} ${eur(base)}${c.a!=null&&e.v!=='R'&&!ASIE[e.lang]?` · moy. 30 j ${eur(c.a)}`:''} + marge ${cfg.marge} % → <b style="color:var(--tx)">${eur(ebSuggest(e))}</b>`}</div>
  <div class="sub num" id="ebNet" style="margin-top:8px;font-size:13px">${ebNet()}</div>
  <a class="btn sm" style="margin-top:10px;text-decoration:none;color:var(--tx)" target="_blank" rel="noopener" href="${sold}">Vérifier les ventes réussies sur eBay ↗</a></div>
  <div class="row" style="margin-top:12px"><div class="grow"><label class="fld" for="ebCond">État</label><select id="ebCond">${Object.entries(COND).map(([k,l])=>`<option value="${k}" ${k===e.cond?'selected':''}>${l}</option>`).join('')}</select></div><div style="width:120px"><label class="fld" for="ebLang">Langue</label><select id="ebLang">${langOpts(e.lang)}</select></div></div>
  <div class="stack" style="margin-top:14px">
    <div class="card"><div class="sub" style="margin-bottom:8px">Photos de l'exemplaire vendu</div>${photoBlock(ebOwner())}</div>
    <div class="card"><div class="row"><div class="grow sub">Titre <span class="num">(${t.length}/80)</span></div><button class="btn sm" data-act="ebCopy" data-w="title">Copier</button></div><div style="margin-top:6px;font-weight:600">${esc(t)}</div></div>
    <div class="card"><div class="row"><div class="grow sub">Description</div><button class="btn sm" data-act="ebCopy" data-w="desc">Copier</button></div><div style="margin-top:6px;white-space:pre-line;font-size:14px">${esc(d)}</div></div>
    <div class="card"><div class="row"><div class="grow sub">Caractéristiques</div><button class="btn sm" data-act="ebCopy" data-w="specs">Copier</button></div><div style="margin-top:6px;font-size:14px">${sp.map(([k,v])=>`<div class="row" style="justify-content:space-between;gap:12px;padding:3px 0;border-bottom:1px solid var(--line)"><span class="sub">${esc(k)}</span><span style="text-align:right">${esc(v)}</span></div>`).join('')}</div></div>
    <button class="btn" style="width:100%" data-act="ebCopy" data-w="all">Tout copier (titre, prix, description, caractéristiques)</button>
    <a class="btn pri" style="width:100%;text-decoration:none" target="_blank" rel="noopener" href="https://www.ebay.fr/sl/sell" data-act="ebOpen">Ouvrir eBay pour publier ↗</a>
    <div class="note">Dans eBay : colle le titre, choisis la catégorie « Cartes Pokémon à l'unité », ajoute tes photos (bouton « ${NATIVE?'Vers la galerie':'Télécharger'} » ci-dessus), puis colle la description et le prix. L'annonce est suivie dans l'onglet Ventes dès que tu copies un texte ou que tu ouvres eBay.</div>
    <button class="btn ghost" style="width:100%" data-act="close">Fermer</button>
  </div></div>`;
  if(keep&&$('#ebSheet')){ const top=$('#sheet').scrollTop; $('#sheet').innerHTML='<div class="grab"></div>'+html; $('#sheet').scrollTop=top; } else openSheet(html);
}
function ebReadPrice(){ const el=$('#ebPrice'); if(!el) return; const v=numIn(el.value); if(v>0){ if(v!==EB.p) EB.touched=true; EB.p=v; const n=$('#ebNet'); if(n) n.innerHTML=ebNet(); } }
function ebText(w){ const c=BYID.get(EB.id); ebReadPrice(); const t=ebTitle(c,EB.v,EB.lang), d=ebDesc(c,EB.v,EB), sp=ebSpecs(c,EB.v,EB).map(([k,v])=>k+' : '+v).join('\n');
  if(w==='title') return t; if(w==='desc') return d; if(w==='specs') return sp;
  return `TITRE\n${t}\n\nPRIX\n${EB.p.toFixed(2).replace('.',',')} €\n\nDESCRIPTION\n${d}\n\nCARACTÉRISTIQUES\n${sp}`; }
async function ebRemember(){ ebReadPrice(); const from=ebOwner(); let a=ADS.find(x=>x.uid===EB.uid);
  if(!a){ if(EB.saved) return; a={uid:EB.uid,at:Date.now()}; ADS.push(a); }
  Object.assign(a,{id:EB.id,v:EB.v,l:EB.lang,p:EB.p,cond:EB.cond}); EB.saved=true; saveAds();
  if(from!=='a:'+EB.uid){ const uid=EB.uid; await phCopy(from,'a:'+uid); if(EB.uid===uid&&$('#ebSheet')) sheetAgain(); } }
async function copyText(txt,label){ try{ if(NATIVE) NATIVE.copy(txt); else await navigator.clipboard.writeText(txt); toast(label+' copié'+(label==='Tout'?'':'')); return true; }catch(e){ openSheet(`<div style="font-weight:800;margin-bottom:8px">Copie manuelle</div><textarea readonly>${esc(txt)}</textarea><button class="btn" style="width:100%;margin-top:10px" data-act="close">Fermer</button>`); return false; } }

/* ---------- suivi des ventes ---------- */
let SALES=lget(K.sales,[]);
const fmtDay=t=>new Date(t).toLocaleDateString('fr-FR',{day:'numeric',month:'short',year:'numeric'});
function saveSales(){ if(!lset(K.sales,SALES)) toast('Mémoire du téléphone pleine : fais une sauvegarde.'); dirty(); }
const netOf=x=>Math.round((x.p-(x.fee||0)-(x.ship||0)-(x.pa||0))*100)/100;
function holders(k){ return colIds().filter(id=>COLS[id].items&&COLS[id].items[k]); }
function renderSales(){
  const el=$('#v-sales'); if(!el) return;
  const act=ADS.map(a=>({a,c:BYID.get(a.id)})).filter(x=>x.c).sort((x,y)=>(y.a.at||0)-(x.a.at||0));
  const sold=SALES.map((x,i)=>({i,x,c:BYID.get(x.id)})).filter(x=>x.c).sort((a,b)=>b.x.at-a.x.at);
  const tA=act.reduce((s,x)=>s+x.a.p,0), tS=sold.reduce((s,x)=>s+x.x.p,0), full=sold.filter(x=>x.x.pa!=null), tN=full.reduce((s,x)=>s+netOf(x.x),0), miss=sold.length-full.length;
  el.innerHTML=`<h2>Ventes eBay</h2>
  <div class="ptab num"><div><small>En vente · ${act.length}</small><b>${eur(tA)}</b></div><div><small>Vendues · ${sold.length}</small><b>${eur(tS)}</b></div><div><small>Bénéfice</small><b style="color:${tN<0?'var(--red)':'var(--ok)'}">${full.length?eur(tN):'—'}</b></div></div>
  <div class="sub" style="font-size:12px;margin-top:6px">Bénéfice : prix de vente moins l'achat, les frais eBay et l'envoi.${miss?` <b style="color:var(--warn)">${miss} vente${miss>1?'s':''} sans prix d'achat, non comptée${miss>1?'s':''}</b> : touche-la pour compléter.`:''}</div>
  <div class="serie">En vente</div>
  ${act.length?`<div class="list">${act.map(({a,c})=>`<div class="li"><button data-act="ad" data-u="${esc(a.uid)}" class="row grow" style="text-align:left">${tile(c)}<div class="grow"><div class="t1 ell">${esc(c.name)}${langTag(a.l)}</div><div class="t2 ell">${esc(c.set.name)} · ${esc(c.num)} · ${VLAB[a.v]||''}</div><div class="t2">depuis le ${fmtDay(a.at)}</div></div></button><div style="text-align:right"><div class="price num" style="margin-bottom:6px">${eur(a.p)}</div><button class="btn sm" data-act="saleSold" data-u="${esc(a.uid)}">Vendue ?</button></div></div>`).join('')}</div>`:`<div class="empty">Aucune annonce en cours.<br>Ouvre une carte puis « Créer l'annonce eBay ».</div>`}
  <div class="serie">Vendues</div>
  ${sold.length?`<div class="list">${sold.map(({i,x,c})=>`<button class="li" data-act="saleEdit" data-i="${i}">${tile(c)}<div class="grow"><div class="t1 ell">${esc(c.name)}${langTag(x.l)}</div><div class="t2 ell">${esc(c.set.name)} · ${esc(c.num)} · ${VLAB[x.v]||''}</div><div class="t2">vendue le ${fmtDay(x.at)}</div></div><div class="price num">${eur(x.p)}${x.pa!=null?`<small style="font-size:12px;font-weight:700;color:${netOf(x)<0?'var(--red)':'var(--ok)'}">${netOf(x)>0?'+':''}${eur(netOf(x))}</small>`:`<small style="font-size:12px;color:var(--warn)">à compléter</small>`}</div></button>`).join('')}</div>`:`<div class="empty">Aucune vente enregistrée.</div>`}`;
}
/* enregistre une vente (depuis une annonce) ou corrige une vente déjà enregistrée */
function openSale(uid,i){
  const ad=uid?ADS.find(a=>a.uid===uid):null, old=ad?null:SALES[i], x=ad||old; if(!x) return;
  const c=BYID.get(x.id), cfg=ebCfg(), own=ad?adItem(ad):null;
  const f=ad?{p:ad.p,pa:own?own.it.pa:null,fee:feeOf(ad.p,cfg),ship:cfg.shipc}:old;
  const fld=(id,lab,v)=>`<div class="grow"><label class="fld" for="${id}">${lab}</label><input type="text" inputmode="decimal" id="${id}" value="${numOut(v)}"></div>`;
  openSheet(`<div style="font-size:19px;font-weight:800">${esc(c.name)}</div><div class="sub" style="margin-bottom:12px">${esc(c.set.name)} · ${esc(c.num)}/${esc(c.set.off||'?')}${langTag(x.l)} · ${ad?'en vente à '+eur(ad.p):'vendue le '+fmtDay(old.at)}</div>
  <form id="soldForm" class="stack"><div class="row">${fld('soldP','Prix de vente (€)',f.p)}${fld('soldPa','Prix d\'achat (€)',f.pa)}</div><div class="row">${fld('soldFee','Frais eBay (€)',f.fee??0)}${fld('soldShip','Envoi à ta charge (€)',f.ship??0)}</div>
  <div class="hero num" id="soldNet"></div>
  ${own?`<label class="row" style="gap:10px"><input type="checkbox" id="soldRm" checked style="width:20px;height:20px"><span>Retirer 1 exemplaire de « ${esc(COLS[own.cid].name)} »</span></label>`:''}
  <button class="btn pri" style="width:100%">${ad?'Marquer comme vendue':'Enregistrer'}</button>
  ${ad?`<button type="button" class="btn danger" style="width:100%" data-act="saleDrop" data-u="${esc(uid)}">Retirer l'annonce (pas vendue)</button>`:`<button type="button" class="btn danger" style="width:100%" data-act="saleDel" data-i="${i}">Supprimer cette vente</button>`}
  <button type="button" class="btn ghost" style="width:100%" data-act="close">Fermer</button></form>`);
  let feeTouched=!ad; const read=()=>({p:numIn($('#soldP').value),pa:numIn($('#soldPa').value),fee:numIn($('#soldFee').value),ship:numIn($('#soldShip').value)});
  const show=()=>{ const v=read(), bad=v.p==null||Object.values(v).some(n=>Number.isNaN(n)), n=bad?null:netOf(v); $('#soldNet').innerHTML=`<div class="sub">${v.pa==null?'Reste après frais (prix d\'achat inconnu)':'Bénéfice'}</div><div style="font-size:24px;font-weight:800;color:${n<0?'var(--red)':'var(--ok)'}">${n==null?'—':eur(n)}</div>`; };
  show();
  $('#soldForm').addEventListener('input',e=>{ if(e.target.id==='soldFee') feeTouched=true; if(e.target.id==='soldP'&&!feeTouched){ const p=numIn(e.target.value); if(p!=null&&!Number.isNaN(p)) $('#soldFee').value=numOut(feeOf(p,cfg)); } show(); });
  $('#soldForm').addEventListener('submit',async e=>{ e.preventDefault(); const v=read();
    if(v.p==null||Object.values(v).some(n=>Number.isNaN(n))){ toast('Montant invalide.'); return; }
    const set=o=>{ o.p=v.p; o.fee=v.fee||0; o.ship=v.ship||0; if(v.pa==null) delete o.pa; else o.pa=v.pa; return o; };
    if(old){ set(old); saveSales(); closeSheet(); renderAll(); toast('Vente modifiée'); return; }
    if(!ADS.includes(ad)) return;
    SALES.push(set({id:ad.id,v:ad.v,l:ad.l,at:Date.now(),a:ad.uid})); saveSales(); ADS=ADS.filter(a=>a!==ad); saveAds();
    const rm=$('#soldRm'), doRm=rm&&rm.checked&&own; closeSheet();
    if(doRm&&COLS[own.cid]&&COLS[own.cid].items[own.k]) setQty(own.cid,own.k,COLS[own.cid].items[own.k].q-1); else renderAll();
    toast('Vente enregistrée');
    if(phHas('a:'+ad.uid)) phDelAll('c:'+adKey(ad)); // la carte photographiée est partie
  });
}
async function dropAd(uid){ const a=ADS.find(x=>x.uid===uid); if(!a) return; ADS=ADS.filter(x=>x!==a); saveAds(); closeSheet(); renderAll(); toast('Annonce retirée'); if(phHas('c:'+adKey(a))) phDelAll('a:'+uid); else await phMove('a:'+uid,'c:'+adKey(a)); }

/* ---------- évolution de la valeur ---------- */
let HIST=lget(K.hist,[]);
function dayKey(t){ const d=t?new Date(t):new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
function recordHist(){
  if(!RAW) return; let v=0,n=0; colIds().forEach(id=>{ const s=colStats(COLS[id]); v+=s.v; n+=s.n; }); v=Math.round(v*100)/100;
  const d=dayKey(), last=HIST[HIST.length-1];
  if(last&&last.d===d){ if(last.v===v&&last.n===n) return; last.v=v; last.n=n; }
  else { if(!n&&!HIST.length) return; HIST.push({d,v,n}); }
  if(HIST.length>1000) HIST=HIST.slice(-1000); lset(K.hist,HIST);
}
async function dailyRefresh(){
  if(navigator.onLine===false || Date.now()-lget(K.refAt,0)<20*3600e3) return;
  const ids=[...ownedMap().keys()].slice(0,500); if(!ids.length) return;
  let i=0; const w=async()=>{ while(i<ids.length) await livePrice(ids[i++]); };
  await Promise.all([w(),w(),w(),w()]); lset(K.prices,LIVE); lset(K.refAt,Date.now()); recordHist(); renderAll();
}
function histPts(){ const r=S.hr||'all'; if(r==='all') return HIST; const cut=dayKey(Date.now()-(+r)*864e5); return HIST.filter(p=>p.d>=cut); }
const dLab=d=>new Date(d+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'short'});
const HG={W:340,H:150,l:6,r:6,t:14,b:22};
function histGeom(pts){
  const t=pts.map(p=>new Date(p.d+'T12:00:00').getTime()); const t0=t[0], t1=t[t.length-1]||t0+1;
  let lo=Math.min(...pts.map(p=>p.v)), hi=Math.max(...pts.map(p=>p.v)); if(hi-lo<1){ hi+=1; lo=Math.max(0,lo-1); } const pad=(hi-lo)*0.12; lo=Math.max(0,lo-pad); hi+=pad;
  const x=i=>HG.l+(t1===t0?0.5:(t[i]-t0)/(t1-t0))*(HG.W-HG.l-HG.r), y=v=>HG.t+(1-(v-lo)/(hi-lo))*(HG.H-HG.t-HG.b);
  return {x,y,lo,hi};
}
function histBlock(){
  if(!HIST.length) return '';
  const pts=histPts(); const seg=`<div class="seg" style="width:190px">${[['30','30 j'],['90','90 j'],['all','Tout']].map(([v,l])=>`<button data-act="histRange" data-r="${v}" class="${(S.hr||'all')===v?'on':''}">${l}</button>`).join('')}</div>`;
  let body;
  if(pts.length<2){ body=`<div class="note" style="margin-top:10px">Le suivi a démarré le ${dLab(HIST[0].d)}. La valeur est relevée chaque jour où tu ouvres l'appli : la courbe apparaît dès le deuxième relevé.</div>`; }
  else {
    const g=histGeom(pts), a=pts[0], z=pts[pts.length-1], diff=z.v-a.v, pct=a.v>0?diff/a.v*100:null;
    const path=pts.map((p,i)=>(i?'L':'M')+g.x(i).toFixed(1)+' '+g.y(p.v).toFixed(1)).join(' ');
    const grid=[0,0.5,1].map(f=>{ const v=g.lo+(g.hi-g.lo)*f, yy=g.y(v).toFixed(1); return `<line x1="${HG.l}" x2="${HG.W-HG.r}" y1="${yy}" y2="${yy}" stroke="#2c3250" stroke-width="1"/><text x="${HG.l}" y="${yy-4}" fill="#9aa1ba" font-size="10" stroke="#171b2e" stroke-width="3" paint-order="stroke">${esc(eur(v))}</text>`; }).join('');
    body=`<div class="num" style="margin:10px 0 2px;font-weight:700;color:${diff>0?'var(--ok)':diff<0?'var(--red)':'var(--mu)'}">${diff>0?'▲ +':diff<0?'▼ ':'= '}${eur(diff)}${pct!=null?` (${pct>0?'+':''}${pct.toFixed(1).replace('.',',')} %)`:''} <span class="sub" style="font-weight:400">depuis le ${dLab(a.d)}</span></div>
    <div class="histwrap"><svg id="histSvg" viewBox="0 0 ${HG.W} ${HG.H}" role="img" aria-label="Valeur de la collection dans le temps">${grid}<path d="${path}" fill="none" stroke="#ffcb3d" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${pts.length<=40?pts.map((p,i)=>`<circle cx="${g.x(i).toFixed(1)}" cy="${g.y(p.v).toFixed(1)}" r="2.5" fill="#ffcb3d"/>`).join(''):''}<g id="histCur" style="display:none"><line id="histLine" y1="${HG.t}" y2="${HG.H-HG.b}" stroke="#9aa1ba" stroke-width="1"/><circle id="histDot" r="5" fill="#ffcb3d" stroke="#171b2e" stroke-width="2"/></g><text x="${HG.l}" y="${HG.H-6}" fill="#9aa1ba" font-size="11">${esc(dLab(a.d))}</text><text x="${HG.W-HG.r}" y="${HG.H-6}" fill="#9aa1ba" font-size="11" text-anchor="end">${esc(dLab(z.d))}</text></svg><div class="histtip num" id="histTip"></div></div>
    <details class="sub" style="margin-top:6px"><summary>Voir les relevés</summary><table class="histtab num">${pts.slice(-30).reverse().map(p=>`<tr><td>${esc(dLab(p.d))}</td><td>${p.n} cartes</td><td style="text-align:right">${eur(p.v)}</td></tr>`).join('')}</table></details>`;
  }
  return `<div class="card" style="margin-top:12px"><div class="row" style="justify-content:space-between"><div style="font-weight:700">Évolution de la valeur</div>${HIST.length>1?seg:''}</div>${body}</div>`;
}
function bindHist(){
  const svg=$('#histSvg'); if(!svg) return; const pts=histPts(); if(pts.length<2) return; const g=histGeom(pts);
  const move=e=>{ const r=svg.getBoundingClientRect(); const px=(e.clientX-r.left)/r.width*HG.W; let bi=0,bd=1e9; pts.forEach((p,i)=>{ const d=Math.abs(g.x(i)-px); if(d<bd){ bd=d; bi=i; } });
    const cx=g.x(bi), cy=g.y(pts[bi].v); $('#histCur').style.display=''; $('#histLine').setAttribute('x1',cx); $('#histLine').setAttribute('x2',cx); $('#histDot').setAttribute('cx',cx); $('#histDot').setAttribute('cy',cy);
    const tip=$('#histTip'); tip.innerHTML=`<b>${eur(pts[bi].v)}</b> · ${esc(dLab(pts[bi].d))} · ${pts[bi].n} cartes`; tip.style.display='block'; const tw=tip.offsetWidth, left=Math.min(Math.max(0,cx/HG.W*r.width-tw/2), r.width-tw); tip.style.left=left+'px'; };
  const out=()=>{ $('#histCur').style.display='none'; $('#histTip').style.display='none'; };
  svg.addEventListener('pointerdown',move); svg.addEventListener('pointermove',move); svg.addEventListener('pointerleave',out);
}
function moversBlock(){
  const seen=new Map();
  colIds().forEach(id=>Object.values(COLS[id].items||{}).forEach(it=>{ const c=BYID.get(it.id); if(!c||ASIE[it.l]) return; const now=it.v==='R'?c.th:c.t, avg=it.v==='R'?c.ah:c.a; if(now==null||avg==null||avg<1) return; const k=it.id+'|'+it.v; if(!seen.has(k)) seen.set(k,{c,v:it.v,now,pct:(now-avg)/avg*100}); }));
  const all=[...seen.values()].filter(x=>Math.abs(x.pct)>=3);
  const up=all.filter(x=>x.pct>0).sort((a,b)=>b.pct-a.pct).slice(0,3), down=all.filter(x=>x.pct<0).sort((a,b)=>a.pct-b.pct).slice(0,3);
  if(!up.length&&!down.length) return '';
  const row=x=>`<button class="li" data-act="card" data-id="${esc(x.c.id)}" data-v="${x.v}">${tile(x.c)}<div class="grow"><div class="t1 ell">${esc(x.c.name)}</div><div class="t2 ell">${esc(x.c.set.name)} · ${esc(x.c.num)}</div></div><div class="price num">${eur(x.now)}<small style="color:${x.pct>0?'var(--ok)':'var(--red)'};font-weight:700;font-size:12px">${x.pct>0?'▲ +':'▼ '}${x.pct.toFixed(0)} %</small></div></button>`;
  return `<div class="card" style="margin-top:12px;padding-bottom:6px"><div style="font-weight:700">Cartes qui bougent</div><div class="sub" style="font-size:12px;margin-bottom:8px">Prix actuel comparé à la moyenne des 30 derniers jours (Cardmarket).</div>${up.length?`<div class="sub" style="font-size:12px;font-weight:700">En hausse</div><div class="list flat">${up.map(row).join('')}</div>`:''}${down.length?`<div class="sub" style="font-size:12px;font-weight:700;margin-top:8px">En baisse</div><div class="list flat">${down.map(row).join('')}</div>`:''}</div>`;
}

/* ---------- settings ---------- */
function openSettings(){
  const k=apiKey(), m=modelPref();
  openSheet(`<div style="font-size:20px;font-weight:800;margin-bottom:4px">Réglages</div>
  <div class="sub" style="margin-bottom:14px">La reconnaissance utilise l'IA Gemini de Google avec ta propre clé d'API. La clé est gratuite, avec un nombre de scans limité par minute et par jour.</div>
  <form id="setForm" class="stack">
    <div><label class="fld" for="keyIn">Clé d'API Gemini</label><input type="text" id="keyIn" autocomplete="off" spellcheck="false" placeholder="AIza…" value="${esc(k)}"></div>
    <div class="note">Crée ta clé sur <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> avec ton compte Google (bouton « Create API key »), puis colle-la ici. Elle reste uniquement sur ce téléphone : ne la partage pas.</div>
    <div><label class="fld">Mode de reconnaissance</label><div class="seg" id="modelSeg">${Object.entries(MODELS).map(([id,o])=>`<button type="button" data-act="setModel" data-m="${id}" class="${id===m?'on':''}">${o.label}</button>`).join('')}</div><div class="sub" style="font-size:12px;margin-top:6px">Précis : Gemini Flash, plus fiable. Économique : Gemini Flash-Lite, plus rapide et avec plus de scans gratuits par jour.</div></div>
    <div class="row"><button type="button" class="btn grow" data-act="testKey">Tester la clé</button></div>
    <div id="testOut" class="sub"></div>
    <div style="font-size:17px;font-weight:800;margin-top:8px">Annonces eBay</div>
    <div class="row"><div class="grow"><label class="fld" for="ebMarge">Marge sur la cote (%)</label><input type="text" inputmode="decimal" id="ebMarge" value="${esc(ebCfg().marge)}"></div><div class="grow"><label class="fld" for="ebMin">Prix minimum (€)</label><input type="text" inputmode="decimal" id="ebMin" value="${esc(String(ebCfg().min).replace('.',','))}"></div></div>
    <div class="row"><div class="grow"><label class="fld" for="ebFeeP">Frais eBay (%)</label><input type="text" inputmode="decimal" id="ebFeeP" value="${esc(String(ebCfg().feePct).replace('.',','))}"></div><div class="grow"><label class="fld" for="ebFeeF">+ fixe (€)</label><input type="text" inputmode="decimal" id="ebFeeF" value="${numOut(ebCfg().feeFix)}"></div><div class="grow"><label class="fld" for="ebShipC">Envoi (€)</label><input type="text" inputmode="decimal" id="ebShipC" value="${numOut(ebCfg().shipc)}"></div></div>
    <div class="note">Frais eBay : 0 pour un vendeur particulier en France depuis septembre 2026. Vendeur professionnel : indique ta commission. Envoi : ce que tu paies toi-même (timbre, enveloppe), pas ce que paie l'acheteur.</div>
    <div><label class="fld" for="ebShip">Texte de fin d'annonce (envoi, conditions)</label><textarea id="ebShip" style="min-height:80px">${esc(ebCfg().ship)}</textarea></div>
    <button class="btn pri" style="width:100%">Enregistrer</button>
    ${k?'<button type="button" class="btn ghost danger" data-act="delKey">Supprimer la clé de ce téléphone</button>':''}
  </form>`);
  $('#setForm').addEventListener('submit',e=>{ e.preventDefault(); lset(K.key,$('#keyIn').value.trim());
    const num=x=>parseFloat(String(x).replace(',','.')); const cfg=ebCfg(); const mg=num($('#ebMarge').value), mn=num($('#ebMin').value);
    lset(K.ebay,Object.assign(cfg,{marge:isFinite(mg)?mg:cfg.marge,min:isFinite(mn)?mn:cfg.min,feePct:numIn($('#ebFeeP').value)||0,feeFix:numIn($('#ebFeeF').value)||0,shipc:numIn($('#ebShipC').value)||0,ship:$('#ebShip').value.trim()})); closeSheet(); renderAll(); toast('Réglages enregistrés'); });
}
async function testKey(){
  const k=$('#keyIn').value.trim(); const out=$('#testOut'); if(!k){ out.textContent='Colle d’abord ta clé.'; return; }
  out.innerHTML='<span class="spin" style="display:inline-block;vertical-align:-4px"></span> Test…';
  try{
    await discoverModels(k,true);
    await askModel(k,await modelId(k),[{text:'Return {"ok":true} as JSON.'}],2048,20000);
    out.innerHTML=`<span style="color:var(--ok)">Clé valide, tout est prêt.</span> <span style="font-size:12px">(modèle : ${esc(await modelId(k))})</span>`;
  }catch(e){ out.textContent=errText(e); }
}

/* ---------- dialogs / backup ---------- */
function askName(title,val,cb){
  openSheet(`<div style="font-size:19px;font-weight:800;margin-bottom:12px">${esc(title)}</div><form id="nmForm" class="stack"><input type="text" id="nmIn" maxlength="40" value="${esc(val||'')}" placeholder="Ex : Classeur Écarlate et Violet"><div class="row"><button type="button" class="btn grow" data-act="close">Annuler</button><button class="btn pri grow">Valider</button></div></form>`);
  const i=$('#nmIn'); setTimeout(()=>{ try{ i.focus(); i.select(); }catch(e){} },250);
  $('#nmForm').addEventListener('submit',e=>{ e.preventDefault(); const v=i.value.trim(); if(!v) return; closeSheet(); cb(v); });
}
function newCol(after){ askName('Nouvelle collection','',name=>{ const id='c'+Date.now().toString(36)+Math.random().toString(36).slice(2,6); COLS[id]={name,created:Date.now(),items:{}}; saveCols(); S.target=id; lset(K.target,id); renderAll(); if(after) after(id); toast('Collection créée'); }); }
function listText(col){ const s=colStats(col); return `${col.name} — ${s.n} cartes — ${eur(s.v)}\n\n`+Object.values(col.items||{}).map(it=>({it,c:BYID.get(it.id)})).filter(x=>x.c).sort((a,b)=>(ival(b.it)||0)-(ival(a.it)||0)).map(x=>`${x.it.q} × ${x.c.name} — ${x.c.set.name} ${x.c.num}/${x.c.set.off||'?'} (${VLAB[x.it.v]}${x.it.l&&LANG[x.it.l]?', '+LANG[x.it.l][0]:''}) — ${eur(ival(x.it))}`).join('\n'); }
function backupData(){ return {app:'coteo',v:3,date:new Date().toISOString(),cols:COLS,annonces:ADS,sales:SALES,hist:HIST,ebay:ebCfg()}; } // jamais la clé d'API
function backup(){
  const txt=JSON.stringify(backupData(),null,1), name='coteo-sauvegarde-'+dayKey()+'.json'; lset(K.bk,Object.assign(lget(K.bk,{}),{man:Date.now()}));
  if(NATIVE){ NATIVE.save(name,txt); return; }
  const blob=new Blob([txt],{type:'application/json'});
  const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=name; document.body.appendChild(a); a.click(); setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); },1000); renderAll();
}
function restoreData(d){
  if(!d||!d.cols||typeof d.cols!=='object') throw new Error('format');
  let n=0; Object.entries(d.cols).forEach(([id,c])=>{ if(!c||!c.items) return; if(COLS[id]){ const mine=ensureCol(id).items; Object.entries(c.items).forEach(([k,it])=>{ const cur=mine[k]; if(!cur||(it.t||0)>(cur.t||0)) mine[k]=it; }); } else COLS[id]=c; n++; });
  if(Array.isArray(d.sales)){ const have=new Set(SALES.map(x=>x.id+x.v+x.at)); d.sales.forEach(x=>{ if(x&&!have.has(x.id+x.v+x.at)) SALES.push(x); }); }
  const gone=new Set(SALES.map(x=>x.a).filter(Boolean)), seen=new Set(ADS.map(a=>a.uid));
  (Array.isArray(d.annonces)?d.annonces:oldAds(d.listed)).forEach(a=>{ if(a&&a.uid&&!seen.has(a.uid)&&!gone.has(a.uid)) ADS.push(a); });
  if(Array.isArray(d.hist)){ const m=new Map(d.hist.filter(p=>p&&p.d).map(p=>[p.d,p])); HIST.forEach(p=>m.set(p.d,p)); HIST=[...m.values()].sort((a,b)=>a.d.localeCompare(b.d)); lset(K.hist,HIST); }
  if(d.ebay&&!lget(K.ebay,null)) lset(K.ebay,d.ebay);
  saveSales(); saveAds(); saveCols(); renderAll(); toast(n+' collection'+(n>1?'s':'')+' restaurée'+(n>1?'s':''));
}
function restore(file){ const r=new FileReader(); r.onload=()=>{ try{ restoreData(JSON.parse(r.result)); HOLD=false; renderAll(); }catch(e){ toast('Fichier de sauvegarde invalide.'); } }; r.readAsText(file); }

/* sauvegarde automatique (appli Android) : après chaque changement, et quand l'appli passe en arrière-plan */
let bkT=null, HOLD=false; // HOLD : une ancienne sauvegarde attend une réponse, on ne l'écrase pas
const AUTO=!!(NATIVE&&NATIVE.autoSave);
const hasData=()=>ADS.length>0||SALES.length>0||colIds().some(id=>Object.keys(COLS[id].items||{}).length);
function dirty(){ if(!AUTO){ const b=lget(K.bk,{}); if(!b.chg||b.chg<=(b.man||0)) lset(K.bk,Object.assign(b,{chg:Date.now()})); return; } clearTimeout(bkT); bkT=setTimeout(autoBackup,8000); }
function autoBackup(){ clearTimeout(bkT); bkT=null; if(!AUTO||HOLD||!RAW||!hasData()) return;
  let ok='0'; try{ ok=String(NATIVE.autoSave(JSON.stringify(backupData()))); }catch(e){}
  lset(K.bk,Object.assign(lget(K.bk,{}),ok==='0'?{ko:Date.now()}:{at:Date.now(),dl:ok==='2',ko:0})); }
function readAuto(){ try{ const t=NATIVE.readAuto(); return t?JSON.parse(t):null; }catch(e){ return null; } }
function askAuto(){
  const d=readAuto(); if(!d||!d.cols){ HOLD=false; return; }
  let n=0; Object.values(d.cols).forEach(c=>Object.values(c&&c.items||{}).forEach(it=>n+=it.q||0)); const v=(d.sales||[]).length;
  if(!n&&!v&&!(d.annonces||[]).length){ HOLD=false; return; }
  HOLD=true; openSheet(`<div style="font-size:20px;font-weight:800;margin-bottom:6px">Sauvegarde retrouvée</div><div class="sub" style="margin-bottom:14px">Du ${fmtDay(d.date)} : ${n} carte${n>1?'s':''}${v?` et ${v} vente${v>1?'s':''}`:''}. Les photos n'en font pas partie.</div><div class="stack"><button class="btn pri" style="width:100%" data-act="autoYes">Tout restaurer</button><button class="btn ghost" style="width:100%" data-act="autoNo">Repartir de zéro</button></div>`);
}
function backupNote(){
  const b=lget(K.bk,{}), day=t=>fmtDay(t)+' à '+new Date(t).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});
  if(AUTO) return `${b.ko?'<b style="color:var(--red)">La dernière sauvegarde automatique a échoué.</b> Utilise « Sauvegarder ».':b.at?'Sauvegarde automatique : <b>'+day(b.at)+'</b>.':'La sauvegarde automatique se fait après chaque changement.'} ${b.dl?'Une copie est dans Téléchargements, dossier Coteo. ':''}Elle est aussi reprise par la sauvegarde Google de ton téléphone, si tu l'as activée. Les photos et la clé d'API n'y sont pas : garde tes photos avec « Vers la galerie ».`;
  const late=b.chg&&b.chg>(b.man||0)&&Date.now()-Math.max(b.man||0,b.chg)>7*864e5;
  return `${late?'<b style="color:var(--warn)">Des changements ne sont pas sauvegardés depuis plus d\'une semaine.</b> ':''}Tes collections sont gardées sur ce téléphone, dans Chrome. Fais une sauvegarde de temps en temps (fichier à garder ou à envoyer sur un autre téléphone). Les photos n'y sont pas.`;
}

/* ---------- events ---------- */
document.addEventListener('change',e=>{
  const t=e.target;
  if(t.matches('input[type=file][data-scan]')){ const f=t.files&&t.files[0]; t.value=''; if(f){ if(!apiKey()){ openSettings(); return; } onFile(f); } return; }
  if(t.dataset.ph){ const f=t.files&&t.files[0], o=t.dataset.ph; t.value=''; if(f) phImport(o,f); return; }
  if(t.dataset.resl){ const x=findRes(t.dataset.resl); if(x){ x.l=t.value; renderResults(); renderCamLast(); } return; }
  if(t.id==='shLang'){ SH.l=t.value; renderCardSheet(true); return; }
  if(t.id==='itLang'){ const k=mk(SH.id,SH.v,SH.l), o=ownedAt(k); if(o){ moveLang(o.cid,k,t.value); SH.l=t.value; renderCardSheet(true); toast('Langue corrigée'); } return; }
  if(t.id==='itPa'||t.id==='itPv'){ setItem(t.id==='itPa'?'pa':'pv',t); return; }
  if(t.id==='restoreIn'){ const f=t.files&&t.files[0]; t.value=''; if(f) restore(f); return; }
  if(t.id==='target'){ if(t.value==='__new'){ t.value=validTarget(); newCol(); } else { S.target=t.value; lset(K.target,t.value); } return; }
  if(t.id==='shCol'){ if(t.value==='__new'){ SH.pa=$('#shPa').value; const keep={...SH}; newCol(id=>{ SH=keep; SH.col=id; renderCardSheet(); }); } else SH.col=t.value; return; }
  if(t.id==='sortSel'){ S.sort=t.value; renderCols(); }
  if(t.id==='ebCond'||t.id==='ebLang'){ ebReadPrice(); EB[t.id==='ebCond'?'cond':'lang']=t.value; renderEbay(true); }
  if(t.id==='ebPrice'){ ebReadPrice(); }
});
let qT; $('#q').addEventListener('input',e=>{ clearTimeout(qT); qT=setTimeout(()=>{ S.q=e.target.value; renderExplore(); },180); });
document.addEventListener('click',e=>{
  const tb=e.target.closest('[data-tab]'); if(tb){ setTab(tb.dataset.tab); return; }
  const b=e.target.closest('[data-act]'); if(!b) return; const a=b.dataset.act, k=b.dataset.k;
  if(b.tagName==='A') e.preventDefault();
  switch(a){
    case 'close': closeSheet(); break;
    case 'ebay': openEbay(); break;
    case 'ad': openEbay(b.dataset.u); break;
    case 'saleSold': openSale(b.dataset.u); break;
    case 'saleEdit': openSale(null,+b.dataset.i); break;
    case 'phShoot': { const o=b.dataset.o; ebReadPrice(); if($('#shPa')) SH.pa=$('#shPa').value; const inEb=!!$('#ebSheet'); photoCam(o,b.dataset.s,()=>{ if(inEb) renderEbay(); else renderCardSheet(); }); break; }
    case 'phDel': phDel(b.dataset.x); sheetAgain(); break;
    case 'phSave': phSave(b.dataset.o); break;
    case 'autoAsk': askAuto(); break;
    case 'autoYes': { const d=readAuto(); try{ restoreData(d); HOLD=false; closeSheet(); renderAll(); }catch(err){ toast('Sauvegarde illisible.'); } break; }
    case 'autoNo': HOLD=false; closeSheet(); renderAll(); break;
    case 'saleDrop': dropAd(b.dataset.u); break;
    case 'saleDel': { const x=SALES.splice(+b.dataset.i,1)[0]; if(x&&x.a) phDelAll('a:'+x.a); saveSales(); closeSheet(); renderAll(); toast('Vente supprimée'); break; }
    case 'histRange': S.hr=b.dataset.r; renderCols(); break;
    case 'ebReset': EB.touched=false; EB.p=ebSuggest(EB); renderEbay(true); break;
    case 'ebCopy': { const w=b.dataset.w; copyText(ebText(w),{title:'Titre',desc:'Description',specs:'Caractéristiques',all:'Tout'}[w]); ebRemember(); break; }
    case 'ebOpen': ebRemember(); window.open(b.href,'_blank','noopener'); break;
    case 'settings': openSettings(); break;
    case 'setModel': lset(K.model,b.dataset.m); document.querySelectorAll('#modelSeg button').forEach(x=>x.classList.toggle('on',x===b)); break;
    case 'testKey': testKey(); break;
    case 'delKey': try{ localStorage.removeItem(K.key); }catch(err){} closeSheet(); renderAll(); toast('Clé supprimée'); break;
    case 'openCam': openCam(); break;
    case 'closeCam': closeCam(); break;
    case 'camMode': setCamMode(b.dataset.m); break;
    case 'torch': { const tr=STREAM&&STREAM.getVideoTracks()[0]; if(tr){ TORCH=!TORCH; tr.applyConstraints({advanced:[{torch:TORCH}]}).catch(()=>{}); b.classList.toggle('on',TORCH); } break; }
    case 'shoot': shoot(false); break;
    case 'camToList': closeCam(); setTab('scan'); break;
    case 'addBatch': { const p=S.results.filter(r=>r.batch===S.lastBatch&&r.state==='new'&&r.pick); p.forEach(addResult); renderCamLast(); renderCamSess(); toast(p.length+' cartes ajoutées'); break; }
    case 'goSearch': setTab('explore'); setTimeout(()=>$('#q').focus(),50); break;
    case 'resV': { const r=findRes(k); r.v=b.dataset.v; renderResults(); break; }
    case 'resAdd': { const r=findRes(k); addResult(r); renderResults(); renderSession(); renderCamLast(); renderCamSess(); toast('Ajoutée à « '+(COLS[validTarget()]||{}).name+' »'); break; }
    case 'resSkip': findRes(k).state='skip'; renderResults(); break;
    case 'resAlt': { const r=findRes(k); r.open=!r.open; renderResults(); break; }
    case 'resPick': { const r=findRes(k); r.pick=b.dataset.id; const vs=variants(BYID.get(r.pick)); if(!vs.includes(r.v)) r.v=vs[0]; r.open=false; r.amb=false; livePrice(r.pick).then(renderResults); renderResults(); break; }
    case 'resSearch': { const r=findRes(k); S.q=r.d.name_fr||r.d.name_printed||''; $('#q').value=S.q; setTab('explore'); break; }
    case 'addAll': { const p=S.results.filter(r=>r.state==='new'&&r.pick); p.forEach(addResult); renderResults(); renderSession(); toast(p.length+' cartes ajoutées'); break; }
    case 'clearRes': S.results=[]; renderResults(); break;
    case 'openCol': S.col=b.dataset.id; renderCols(); window.scrollTo(0,0); break;
    case 'colBack': S.col=null; renderCols(); break;
    case 'newCol': newCol(); break;
    case 'refreshCol': refreshCol(); break;
    case 'colMenu': openSheet(`<div style="font-size:19px;font-weight:800;margin-bottom:12px">${esc(COLS[S.col].name)}</div><div class="stack"><button class="btn" style="width:100%" data-act="rename">Renommer</button><button class="btn" style="width:100%" data-act="shareList">Partager la liste</button><button class="btn danger" style="width:100%" data-act="delAsk">Supprimer la collection</button><button class="btn ghost" style="width:100%" data-act="close">Fermer</button></div>`); break;
    case 'rename': { const col=COLS[S.col]; askName('Renommer',col.name,v=>{ col.name=v; saveCols(); renderAll(); }); break; }
    case 'shareList': { const txt=listText(COLS[S.col]); closeSheet();
        if(NATIVE) NATIVE.share(COLS[S.col].name,txt);
        else if(navigator.share){ navigator.share({title:COLS[S.col].name,text:txt}).catch(()=>{}); }
        else if(navigator.clipboard){ navigator.clipboard.writeText(txt).then(()=>toast('Liste copiée'),()=>toast('Copie impossible')); } break; }
    case 'delAsk': openSheet(`<div style="font-size:19px;font-weight:800;margin-bottom:6px">Supprimer « ${esc(COLS[S.col].name)} » ?</div><div class="sub" style="margin-bottom:14px">Toutes les cartes de cette collection seront retirées. C'est définitif.</div><div class="row"><button class="btn grow" data-act="close">Annuler</button><button class="btn grow danger" data-act="delYes">Supprimer</button></div>`); break;
    case 'delYes': delete COLS[S.col]; S.col=null; saveCols(); closeSheet(); renderAll(); toast('Collection supprimée'); break;
    case 'backup': backup(); break;
    case 'qty': { const it=COLS[S.col].items[k]; if(it) setQty(S.col,k,it.q+parseInt(b.dataset.d,10)); break; }
    case 'card': openCard(b.dataset.id,b.dataset.v,b.dataset.l); break;
    case 'shV': SH.v=b.dataset.v; renderCardSheet(true); break;
    case 'shQ': SH.q=Math.max(1,SH.q+parseInt(b.dataset.d,10)); renderCardSheet(true); break;
    case 'shAdd': { const pa=numIn($('#shPa').value); if(Number.isNaN(pa)){ toast('Prix d’achat invalide.'); break; } const cid=SH.col==='__new'?validTarget():SH.col; addCard(cid,SH.id,SH.v,SH.q,SH.l,pa); closeSheet(); toast(SH.q+' × '+BYID.get(SH.id).name+' ajoutée'+(SH.q>1?'s':'')); break; }
    case 'openSet': S.exSet=+b.dataset.i; renderExplore(); window.scrollTo(0,0); break;
    case 'exBack': S.exSet=null; renderExplore(); break;
  }
});
document.addEventListener('visibilitychange',()=>{ if(!document.hidden) return; if(STREAM) closeCam(); saveScans(true); if(bkT) autoBackup(); });
function setTab(t){ S.tab=t; document.querySelectorAll('[data-tab]').forEach(x=>x.classList.toggle('on',x.dataset.tab===t)); ['scan','cols','sales','explore'].forEach(v=>$('#v-'+v).classList.toggle('on',v===t)); window.scrollTo(0,0); renderAll(); }

/* bouton retour d'Android : ferme ce qui est ouvert, sinon laisse quitter l'appli */
window.coteoBack=()=>{
  if(STREAM||!$('#cam').hidden){ closeCam(); return true; }
  if($('#sheet').classList.contains('on')){ closeSheet(); return true; }
  if(S.tab==='cols'&&S.col){ S.col=null; renderCols(); return true; }
  if(S.tab==='explore'&&S.q){ S.q=''; $('#q').value=''; renderExplore(); return true; }
  if(S.tab==='explore'&&S.exSet!=null){ S.exSet=null; renderExplore(); return true; }
  if(S.tab!=='scan'){ setTab('scan'); return true; }
  return false;
};

/* ---------- start ---------- */
$('#scanRes').innerHTML='<div class="card row"><div class="spin"></div><div>Chargement de la base de cartes…</div></div>';
loadDB().then(async()=>{ await Promise.all([phInit(),loadScans()]); recordHist(); renderAll(); if(AUTO){ if(hasData()) autoBackup(); else askAuto(); } dailyRefresh(); }).catch(()=>{ $('#scanRes').innerHTML='<div class="note warn">Impossible de charger la base de cartes. Vérifie ta connexion puis recharge la page.</div>'; });
if(!NATIVE&&'serviceWorker' in navigator){ window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{})); }
})();
