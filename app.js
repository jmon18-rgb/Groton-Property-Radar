"use strict";
const el = id => document.getElementById(id);
const cash = n => n == null ? "" : new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(n);
const fmtDate = d => d ? new Date(d+"T12:00:00").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}) : "unknown";
let rows=[], view="shortlist", saved=new Set();
try { saved=new Set(JSON.parse(localStorage.getItem("groton-radar-saved")||"[]")); } catch {}
function node(tag, cls, text) {const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;}
function saveItem(id){if(saved.has(id))saved.delete(id);else saved.add(id);try{localStorage.setItem("groton-radar-saved",JSON.stringify([...saved]));}catch{}render();}
function tag(text,style){return node("span","tag "+(style||""),text);}
function card(p){
 const c=node("article","card"), top=node("div","cardtop"), info=node("div");
 info.append(node("div","price",cash(p.price)),node("h2","address",p.address),node("div","town",p.town+", "+p.state));
 const heart=node("button","save",saved.has(p.id)?"♥":"♡");heart.type="button";heart.setAttribute("aria-label",(saved.has(p.id)?"Unsave ":"Save ")+p.address);heart.setAttribute("aria-pressed",String(saved.has(p.id)));heart.addEventListener("click",()=>saveItem(p.id));top.append(info,heart);c.append(top);
 const facts=node("div","facts");
 for(const f of [p.type,p.beds!==null?p.beds+" bd":null,p.baths!==null?p.baths+" ba":null,p.sqft!==null?p.sqft.toLocaleString()+" sqft":null,p.hoa!==null?cash(p.hoa)+"/mo HOA":p.type==="Condo"||p.type==="Townhouse"?"HOA unverified":null]) if(f) facts.append(node("span","",f));c.append(facts);
 const tags=node("div","tagrow");tags.append(tag(p.condition,["ready","cosmetic"].includes(p.condition_key)?"good":p.condition_key==="project"?"risk":"warn"),tag(p.status,p.status==="Reported active"?"":"warn"));c.append(tags);
 if(p.score!==null){const score=node("div","score",p.score.toFixed(1)+"/100 ");score.append(node("small","","Provisional screening score"));c.append(score);}
 else c.append(node("div","seen","Score withheld · more evidence needed"));
 const a=node("a","open",p.link_kind==="Matched listing"?"View listing & photos ↗":"Find listing & photos ↗");a.href=p.url;a.target="_blank";a.rel="noopener noreferrer";c.append(a,node("p","seen","Last seen "+fmtDate(p.observed)+" · "+p.link_kind));return c;
}
function render(){
 el("shortcount").textContent=rows.filter(p=>p.shortlist).length;el("allcount").textContent=rows.length;el("savedcount").textContent=rows.filter(p=>saved.has(p.id)).length;
 const q=el("search").value.toLowerCase().trim(),type=el("type").value,sort=el("sort").value;
 const items=rows.filter(p=>(view==="all"||(view==="shortlist"&&p.shortlist)||(view==="saved"&&saved.has(p.id)))&&(!type||p.type===type)&&(!q||(p.address+" "+p.town+" "+p.state).toLowerCase().includes(q)));
 items.sort((a,b)=>sort==="price"?a.price-b.price:sort==="newest"?(b.observed||"").localeCompare(a.observed||"")||a.price-b.price:(b.score??-1)-(a.score??-1)||Number(b.shortlist)-Number(a.shortlist)||a.price-b.price);
 el("resultcount").textContent=items.length+" "+(items.length===1?"property":"properties");el("viewnote").textContent=view==="shortlist"?"Promising leads; verify condition and status":view==="all"?"Includes unverified and project listings":"Saved on this device";
 const list=el("list");list.replaceChildren();if(!items.length)list.append(node("p","empty",view==="saved"?"Tap the heart on a listing to save it.":"No properties match these filters."));else for(const p of items)list.append(card(p));
}
document.querySelectorAll("[data-view]").forEach(btn=>btn.addEventListener("click",()=>{view=btn.dataset.view;document.querySelectorAll("[data-view]").forEach(b=>b.setAttribute("aria-pressed",String(b===btn)));render();}));
["search","type","sort"].forEach(id=>el(id).addEventListener(id==="search"?"input":"change",render));
fetch("inventory.json",{cache:"no-store"}).then(r=>{if(!r.ok)throw Error();return r.json();}).then(d=>{rows=d.properties;const age=(Date.now()-Date.parse(d.as_of+"T00:00:00Z"))/86400000;el("updated").textContent="Last collection: "+fmtDate(d.as_of)+(age>5?" · Older snapshot; verify status":" · Listing availability not independently confirmed");if(age>5)el("updated").classList.add("stale");render();}).catch(()=>{el("updated").classList.add("stale");el("updated").textContent="Listings could not be loaded. Please reload the page.";});
