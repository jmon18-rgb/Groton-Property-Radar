"use strict";
const FEEDBACK_KEY="groton-radar-feedback-v1";
const REASONS={
  purchase_terms:"Occupancy, ownership or purchase restrictions",
  condition:"Too much renovation / poor condition",
  hoa:"HOA or assessment risk",
  value:"Price / value not appealing",
  size:"Too small or impractical layout",
  location:"Location / commute",
  outdoor:"No usable outdoor space",
  kitchen:"Kitchen finishes or cooking setup",
  kitchen_cramped:"Kitchen too cramped / insufficient prep space",
  theater:"No suitable bonus room / basement",
  availability:"Already sold / inaccurate listing",
  other:"Other personal preference"
};
const REASON_KEYS=Object.keys(REASONS);
const TERMS={age_restricted:"Age-restricted community",income_deed_restricted:"Income/deed-restricted resale",seasonal:"Seasonal occupancy",park_terms:"Park rent / approval",auction:"Auction-only sale",financing_restricted:"Financing restrictions",other_restriction:"Other purchase restriction"};
function snapshotTerms(terms){
  if(!Array.isArray(terms))return [];
  return [...new Set(terms.map(t=>t?.code).filter(c=>typeof c==="string"&&Object.hasOwn(TERMS,c)))].map(code=>({code,label:TERMS[code]}));
}
function hasPurchaseTerms(p){return snapshotTerms(p.purchase_terms).length>0;}

const KITCHEN_LABELS={promising_layout:"Promising kitchen layout",compact_review:"Potentially compact kitchen",layout_review:"Kitchen layout needs review"};
const KITCHEN_FEATURES={open_plan:"Open plan",pantry:"Pantry",island:"Island",galley:"Galley",peninsula:"Peninsula",breakfast_bar:"Breakfast bar",eat_in:"Eat-in kitchen",breakfast_nook:"Breakfast nook",kitchen_dining:"Kitchen/dining area"};
function snapshotKitchen(k){
 if(!k||!Object.hasOwn(KITCHEN_LABELS,k.status))return null;
 const dims=Array.isArray(k.dimensions_ft)&&k.dimensions_ft.length===2&&k.dimensions_ft.every(n=>Number.isFinite(n)&&n>=3&&n<=50)?k.dimensions_ft:null;
 const layout=Array.isArray(k.layout)?[...new Set(k.layout.filter(c=>typeof c==="string"&&Object.hasOwn(KITCHEN_FEATURES,c)))]:[];
 if(!dims&&!layout.length)return null;
 return {status:k.status,dimensions_ft:dims,area_sqft:dims?Math.round(dims[0]*dims[1]*10)/10:null,layout};
}
function kitchenLater(p,asOf){
 const k=p.kitchen_later_review,d=snapshotKitchen(k);
 const day=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s?Date.parse(s+"T00:00:00Z"):NaN;
 if(!d||!kitchenSource(k.source_url)||k.after_snapshot!==true||k.matched_snapshot!==asOf||day(k.observed_on)-day(asOf)!==86400000||p.status!=="Reported active"||p.link_kind!=="Matched listing"||!Number.isFinite(p.price)||p.price<=0||p.price!==k.matched_asking_price)return null;
 return {...d,source_url:k.source_url,observed_on:k.observed_on,after_snapshot:true,matched_snapshot:asOf,matched_asking_price:p.price};
}
function retainedReview(s,scan){
 const d=s?.unit_reviewed_on,age=Date.parse(scan)-Date.parse(d);
 return typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&s.inventory_as_of===scan&&
   Number.isFinite(age)&&age>=0&&age<=30*86400000&&Date.parse(s.as_of)-Date.parse(d)<=30*86400000&&
   s.as_of>=scan&&new Date(d).toISOString().slice(0,10)===d;
}
function kitchenDisplay(p,asOf){
 const prior=kitchenLater(p,asOf)||snapshotKitchen(p.kitchen_review);
 const s=currentScreen(p),k=s?.kitchen_summary;
 if(!k||s.inventory_as_of!==asOf||p.status!=="Reported active"||p.link_kind!=="Matched listing"||p.historical||s.later_availability||hasPurchaseTerms(p)||
    p.availability_note||p.availability_review?.latest?.provider_agrees===false||p.price!==k.matched_asking_price||
    !((k.observed_on===s.as_of&&Date.parse(k.observed_on)-Date.parse(asOf)===86400000)||
      (retainedReview(s,asOf)&&k.observed_on===s.unit_reviewed_on)))return prior;
 const pair=v=>Array.isArray(v)&&v.length===2&&v.every(n=>Number.isFinite(n)&&n>=4&&n<=35);
 const common={method:k.method,observed_on:k.observed_on,layout:prior?.layout||[],status:"layout_review",dimensions_ft:null,area_sqft:null};
 if(k.method==="size_conflict"&&pair(k.reported_ft)&&pair(k.plan_ft)){
  return {...common,conflict:k.reported_ft.join(" × ")+" ft listed vs "+k.plan_ft.join(" × ")+" ft on plan. Verify before touring."};
 }
 if(["listing_dimensions","floor_plan"].includes(k.method)&&pair(k.dimensions_ft)&&k.status==="layout_review"){
  if(k.method==="floor_plan"&&!["kitchen_only","includes_dining"].includes(k.footprint_scope))return prior;
  const d=k.dimensions_ft;
  const area=Math.round(d[0]*d[1]*10)/10,combined=k.footprint_scope==="includes_dining";
  // Match kitchen_screen.py for small or narrow dedicated kitchens.
  // Never promote a large footprint or infer the work area from a dining room.
  const compact=!combined&&(area<100||Math.min(...d)<=8);
  return {...common,dimensions_ft:d,area_sqft:area,combined,status:compact?"compact_review":"layout_review"};
 }
 if(["listing_layout","photo_layout"].includes(k.method)&&["compact_review","promising_layout"].includes(k.status)&&!prior?.dimensions_ft){
  if(prior?.status==="compact_review"&&k.status==="promising_layout")return prior;
  return {...common,status:k.status};
 }
 return prior;
}
function kitchenCaption(k,short=false){
 if(!k)return short?"Check layout":"Layout unverified";
 if(k.conflict)return short?"Size disputed":k.conflict;
 const origin=({listing_dimensions:"listing",floor_plan:"floor plan",listing_layout:"listing",photo_layout:"photos"})[k.method];
 const space=k.combined?"kitchen + dining":"kitchen";
 const desc=k.dimensions_ft?k.dimensions_ft.join(" × ")+" ft "+space:short?({compact_review:"Check kitchen size",promising_layout:"Promising kitchen"})[k.status]||"Check layout":KITCHEN_LABELS[k.status];
 const caution=k.dimensions_ft&&k.status==="compact_review"?" · potentially compact":"";
 return desc+caution+(origin&&!short?" · "+origin:"");
}

function kitchenPriority(p,verdict=null,asOf=null){
 if(verdict==="fit")return -1;if(verdict==="cramped")return 3;
 const status=kitchenDisplay(p,asOf)?.status;
 return status==="promising_layout"?0:status==="compact_review"?2:1;
}
function kitchenFilter(p,f,verdict=null,asOf=null){
 if(f==="my_fit")return verdict==="fit";if(f==="my_cramped")return verdict==="cramped";
 const status=kitchenDisplay(p,asOf)?.status;
 return !f||(f==="unknown"?!status||status==="layout_review":status===f);
}
function kitchenSource(url){
 return typeof url==="string"&&/^https:\/\/(?:www\.beaconandbondgroup\.com|www\.portsiderealestategroup\.com|www\.verani\.com|www\.coldwellbankerhomes\.com|careyandgiampa\.com|www\.zillow\.com|www\.highrises\.com|www\.redfin\.com|laerrealty\.rewsllc\.com|www\.proctorandgreene\.com)\/[a-zA-Z0-9_./~-]+$/.test(url)?url:null;
}

// Source-hosted galleries are links, not permission to embed or download images.
function sourceGallery(p,today=new Date().toISOString().slice(0,10)){
 const g=p.source_gallery;
 if(p.link_kind!=="Matched listing"||!g||typeof g.url!=="string"||!/^https:\/\/beangroup\.com\/(?:massachusetts|new-hampshire)\/[a-z0-9-]+\/[a-z0-9-]+\/\?listing=(?:68|268)%3AP?\d{6,10}$/.test(g.url))return null;
 const date=Date.parse(g.observed_on+"T00:00:00Z"),now=Date.parse(today+"T00:00:00Z");
 if(!Number.isFinite(date)||!Number.isFinite(now)||now<date||now-date>30*86400000||!Number.isInteger(g.total)||g.total<1||g.total>500)return null;
 if(["kitchen","bathroom","floorplan"].some(k=>g[k]!=null&&(!Number.isInteger(g[k])||g[k]<0||g[k]>g.total)))return null;
 if(!g.kitchen&&!g.bathroom&&!g.floorplan)return null;
 return {url:g.url,total:g.total,kitchen:g.kitchen??null,bathroom:g.bathroom??null,floorplan:g.floorplan??null};
}
const KITCHEN_VOTES_KEY="groton-radar-kitchen-votes-v1";
const VOTES={fit:"Kitchen fits",cramped:"Too cramped"};
function voteLink(v){return typeof v==="string"&&/^https:\/\/[a-z0-9.-]+(?:\/[a-zA-Z0-9_./~%-]+)$/.test(v);}
function makeKitchenVote(p,verdict,scan,at=new Date().toISOString()){
 if(p.link_kind!=="Matched listing"||!Object.hasOwn(VOTES,verdict)||!voteLink(p.url)||typeof p.id!=="string"||!p.id||!Number.isFinite(Date.parse(at)))return null;
 if(!["address","town","state"].every(k=>typeof p[k]==="string"))return null;
 const later=kitchenLater(p,scan);
 return {id:p.id,verdict,reviewed_at:at,scan_as_of:scan??null,property:{id:p.id,address:p.address,town:p.town,state:p.state,url:p.url,link_kind:"Matched listing",kitchen_review:snapshotKitchen(p.kitchen_review),...(later?{price:p.price,status:p.status,kitchen_later_review:later}:{})}};
}
function parseKitchenVotes(raw){
 const out=new Map();
 try{
  const list=JSON.parse(raw||"[]");if(!Array.isArray(list))return out;
  for(const r of list){if(!r||!r.property||r.id!==r.property.id||typeof r.reviewed_at!=="string")continue;
    const v=makeKitchenVote(r.property,r.verdict,r.scan_as_of,r.reviewed_at);if(v)out.set(v.id,v);}
 }catch{}
 return out;
}
function currentVote(p,votes){
 const v=votes.get(p.id);return v&&v.property.url===p.url&&p.link_kind==="Matched listing"?v.verdict:null;
}
function kitchenVoteExport(votes){
 return JSON.stringify({schema:"groton-radar-kitchen-votes-v1",exported_at:new Date().toISOString(),count:votes.size,entries:[...votes.values()].sort((a,b)=>b.reviewed_at.localeCompare(a.reviewed_at))},null,2);
}

const CONDITION_KEY="groton-radar-condition-decisions-v1";
const CONDITION_OPTIONS={livable:"Livable now",cosmetic:"Light updates",review:"Check in person",project:"Too much work"};
const ROOM_NAMES={kitchen:"Kitchen",bathroom:"Bathroom",living:"Living area",bedroom:"Bedroom"};
const ROOM_LOOK={updated_appearing:"Looks updated",maintained_appearing:"Looks maintained",cosmetic_wear:"Visible wear",repair_concern:"Possible repairs"};
const ROOM_METHOD={before:"identified before or current",paired:"less-furnished view",selected:"selected photo",gallery:"gallery reviewed"};
const CONDITION_LIMITS={kitchen_condition:3,bath_condition:2,living_condition:3,heating_condition:1.5,hot_water_condition:1.5,
 electrical_condition:1.5,roof_windows_condition:1,plumbing_condition:.5,association_structural:6};
const CONDITION_PARTS={kitchen_condition:"Kitchen",bath_condition:"Bathroom",living_condition:"Living and bedroom",heating_condition:"Heating",hot_water_condition:"Hot water",electrical_condition:"Electrical",roof_windows_condition:"Roof and windows",plumbing_condition:"Plumbing",association_structural:"Structure and shared costs"};
const PHOTO_TOPICS={living_ceiling:"Check the patchy living room ceiling.",bedroom_ceiling:"Bedroom ceiling material appears to be peeling.",heating_cabinet:"Check rust-colored areas at the base of the heating cabinet.",panel_cover:"Check spotting on the electrical panel cover."};
function photoNotes(x){
 const n=x?.photo_notes;
 if(!n||x.mixed_or_disclosed||!x.rooms.some(r=>r.method==="gallery"&&!r.partial)||
    typeof n.source!=="string"||!/^https:\/\/bmnboston\.com\/property\/\d{8}\/$/.test(n.source)||
    !Number.isInteger(n.count)||n.count<1||n.count>100||!n.topics||typeof n.topics!=="object")return null;
 const entries=Object.entries(n.topics),seen=new Set();
 for(const [topic,frames] of entries){
  if(!Object.hasOwn(PHOTO_TOPICS,topic)||!Array.isArray(frames)||!frames.length||frames.length>4)return null;
  for(const i of frames){
   if(!Number.isInteger(i)||i<1||i>n.count||seen.has(i))return null;
   seen.add(i);
  }
 }
 return entries.length?{source:n.source,count:n.count,entries}:null;
}
// The original listing page may reorder its gallery. Numbered references
// describe the observed order only. Never embed externally hosted pixels.
const PHOTO_PAGES=new Set(["bmnboston.com","www.movoto.com","www.redfin.com","www.smarthubboston.com",
 "rachnh.com","www.themccarthygrouprealty.com","nhmehomes.com","www.elliman.com","www.thecblife.com",
 "www.thecharlesrealty.com","www.nystatemls.com","careyandgiampa.com","www.verani.com","psutherlandgroup.com",
 "www.era-home.com","www.moorrealty.com","www.coldwellbankerhomes.com","laerrealty.rewsllc.com","www.realtor.com"]);
function reviewPage(ref,method){
 const url=ref?.source;
 if(typeof url!=="string"||url.length>=700)return null;
 const m=/^https:\/\/([a-z0-9.-]+)\/([a-zA-Z0-9_./~-]+)$/.exec(url);
 const bean=/^https:\/\/beangroup\.com\/(?:massachusetts|new-hampshire)\/[a-z0-9-]+\/[a-z0-9-]+\/\?listing=(?:68|268)%3AP?\d{6,10}$/.test(url);
 if(!bean&&(!m||!PHOTO_PAGES.has(m[1])||!/[0-9]/.test(m[2])||m[2].split("/").some(k=>k==="."||k==="..")||/\.(png|jpe?g|webp|gif|pdf|json)$/i.test(url)))return null;
 const nums=ref.photos;
 if(nums!==undefined&&(!Array.isArray(nums)||nums.length<1||nums.length>100||nums.some(v=>!Number.isInteger(v)||v<1||v>100)||
     new Set(nums).size!==nums.length||!(method==="gallery"||(method==="paired"&&nums.length===2))))return null;
 return {url,nums};
}
function conditionDay(day){
 return typeof day==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(Date.parse(day))&&new Date(day).toISOString().slice(0,10)===day;
}
const WASHINGTON_RULES="https://washingtonparkandover.com/images/2004_Condo_Rules_and_Regulations.pdf";
const WASHINGTON_MATCH={
 washington_resale:"1aa8f8c68813a653|90 Washington Park Dr #1|280000|432|500",
 washington_deck:"2dcd32abbd362b0b|30A Washington Park Dr #3|314500|783|960",
 washington_balcony:"529fca9e7f49e085|257 N Main St #8|349900|933|1000"
};
const CONDITION_ALERTS={
 washington_resale:"The listing allows pets, but archived rules prohibit them. Confirm in writing. The unit sold for $205,000 in July 2026. Verify the advertised renovations.",
 washington_deck:"The listing says no pets. Archived rules limit gas grills to ground-floor patios. Confirm current rules for this top-floor deck.",
 washington_balcony:"Archived rules limit gas grills to ground-floor patios. Confirm current balcony and pet restrictions.",
 outlet_covers:"Some outlet covers may be missing in the listing photos. Check them in person.",
 seller_credit:"The seller advertises a $10,000 credit for appliances, flooring or closing costs. Confirm the terms. The asking price is unchanged.",
 seller_license:"The sellers report that closing depends on their receipt of a license to sell. Confirm timing.",
 exterior_material:"The listing mentions asbestos among the exterior materials. The material, location and condition are unconfirmed.",
 electrical_conflict:"Electrical reports conflict. Verify the panel and service rating.",
 as_is:"The listing reports an as-is sale. Confirm which repairs and appliances you would take on.",
 bed_count:"The listing gives conflicting bedroom counts. Verify the legal count and ask for permits.",
 title_rights:"Confirm the ownership type and which spaces you have the exclusive right to use.",
 rental_ad:"Also advertised for rent. Confirm sale availability and vacant delivery.",
 sale_contingency:"The seller reports that the sale depends on finding replacement housing. Confirm the timing.",
 bath_count:"The listing describes one bath but also reports 1½. Confirm the half bath.",
 cooking_conflict:"The listing sources disagree on stove fuel. Verify the installed range.",
 historical_flood:"An older assessor card flags flood risk. Confirm the current building map and insurance.",
 complex_flood:"The complex has a flood history or mapped exposure. Check access and this building separately.",
 wall_opening:"One photo shows a wall opening. Check its purpose and whether any work is unfinished.",
 prior_assessment:"An earlier listing showed a $38,000 special assessment. The later listing omits the amount. Verify the balance and who pays.",
 septic_dates:"The town recorded septic approvals in 2024. The listing reports new septic in 2025. Confirm the work and dates.",
 workshop_ceiling:"Workshop photos show uneven ceiling color and an opening near the edge. Ask for a closer look.",
 carpet_shading:"The bedroom carpet looks uneven near the closet. Check whether it’s lighting or wear.",
 parcel_flood:"A mapped flood-risk warning applies to a parcel point. Verify the building location and insurance separately.",
 other_assessments:"Other units reported seller-paid assessments. Request this unit’s balance.",
 septic_assessment:"Another unit reported a paid septic assessment. Verify this unit’s share.",
 common_heat_outage:"Washington Park lost heat and hot water in January 2026. Verify this building’s repairs, backup and related costs.",
 sewer_conflict:"The listing says public sewer. The trust has a permit for on-site treatment. Confirm the connection and request the repair account report.",
 shared_treatment:"The listing reports shared private wastewater treatment. Check service records and planned costs.",
 private_sewer:"The listing reports private sewer. Confirm who maintains it and when it was last inspected.",
 water_order:"A water system with this complex’s name had an administrative order. The report identified no violation. Confirm the connection and follow-up."
};
function conditionAlerts(p,scan){
 const s=currentScreen(p),a=s?.condition_alerts;
 // Use only the current export’s controlled disclosure codes. Earlier notes
 // are background and cannot independently trigger an alert or a question.
 if(!Array.isArray(a)||s.later_availability||p.historical||p.status!=="Reported active"||p.link_kind!=="Matched listing"||
    s.condition_check?.matched_asking_price!==p.price||!conditionDay(scan)||s.inventory_as_of!==scan||
    !conditionDay(s.as_of)||s.as_of<scan||("unit_reviewed_on" in s&&!retainedReview(s,scan)))return [];
 return [...new Set(a.filter(k=>typeof k==="string"&&Object.hasOwn(CONDITION_ALERTS,k)&&
    (!Object.hasOwn(WASHINGTON_MATCH,k)||(s.unit_reviewed_on==="2026-12-30"&&s.as_of>="2026-12-31"&&s.as_of<="2027-01-29"&&
      p.town==="Andover"&&p.state==="MA"&&p.type==="Condo"&&
      WASHINGTON_MATCH[k]===[p.id,p.address,p.price,p.hoa,p.sqft].join("|")))&&
    (!["sewer_conflict","private_sewer","shared_treatment"].includes(k)||
     (s.unit_reviewed_on==="2026-12-30"&&scan>="2026-12-30"&&s.as_of>="2026-12-31"&&s.as_of<="2027-01-29"&&p.town==="Acton"&&p.state==="MA"&&
       ({sewer_conflict:"5beec596e1dc4079|386 Great Rd #A8|278300|670",private_sewer:"e203b48373729bb7|48 Great Rd #18|280000|458",
         shared_treatment:"f3021c7966981388|401 Great Rd #6|399900|722"})[k]===[p.id,p.address,p.price,p.hoa].join("|"))) &&
    (!["prior_assessment","septic_dates","workshop_ceiling","carpet_shading"].includes(k)||
     (s.unit_reviewed_on==="2026-12-30"&&p.state==="NH"&&s.as_of<="2027-01-29"&&
      (k!=="prior_assessment"||(s.as_of>="2026-12-31"&&p.hoa===565&&p.url==="https://www.zillow.com/homedetails/31-Pondview-Dr-Merrimack-NH-03054/74302139_zpid/"))&&
      (!["workshop_ceiling","carpet_shading"].includes(k)||(!p.visual_review?.caption_conflict&&!p.visual_review?.mixed_presentation&&
        s.condition_check.rooms?.some(r=>r?.method==="gallery"&&r.room===(k==="workshop_ceiling"?"living":"bedroom"))))&&
      ({prior_assessment:"4bf93b7b6f37f1e0|31 Pondview Dr|Merrimack|399000",septic_dates:"0668d902a6d03fe6|9 Old Nashua Rd #A3|Amherst|375000",
        workshop_ceiling:"a427218e2462277a|217 South St #29/96|Milford|395900",carpet_shading:"f1fcd974cc26ac3d|59 Ponemah Hill Rd #2-203|Milford|275000"})[k]===[p.id,p.address,p.town,p.price].join("|"))) &&
    (k!=="wall_opening"||(s.unit_reviewed_on==="2026-12-31"&&p.town==="Merrimack"&&p.state==="NH"&&p.price===350000&&
       p.hoa===385&&p.sqft===914&&p.url==="https://www.movoto.com/merrimack-nh/2-galloway-rd-36-merrimack-nh-03054/pid_fyfyvi3nih/"&&
       s.condition_check.rooms?.some(r=>r?.method==="gallery"&&r.room==="bathroom")))&&
    (k!=="outlet_covers"||(p.id==="d7cc6cdf40f35a27"&&p.address==="18 Westford Rd #20"&&p.price===350000&&
      p.visual_review?.reviewed_on==="2026-12-30"&&p.visual_review.caption_conflict===false&&p.visual_review.mixed_presentation===false&&
      p.visual_review.source==="https://www.redfin.com/MA/Ayer/18-Westford-Rd-01432/unit-20/home/11369681"&&s.as_of>="2026-12-31"&&s.as_of<="2027-01-29"))&&
    (k!=="seller_credit"||(p.id==="38f6b34a22472634"&&p.address==="15D Brookfield Dr #15D"&&p.price===399000&&
      p.component_audit?.observed_on==="2026-12-30"&&!p.component_audit.stale_source&&p.component_audit.source===p.url&&
      p.url==="https://laerrealty.rewsllc.com/ma-real-estate/groton/15d-brookfield-drive-15d-mls-73603548"&&s.as_of>="2026-12-31"&&s.as_of<="2027-01-29"))&&
    (k!=="seller_license"||(p.id==="e295ab672e511463"&&p.price===374900&&p.address==="142 Wellman Ave #142"&&s.as_of>="2026-12-31"&&s.as_of<="2027-01-30"))))];
}
function essentialRepair(p){
 // The export also carries this controlled label on unscored cards.
 return p.condition_key==="review"&&p.condition==="Essential repair indicated — verify scope";
}
function conditionCheck(p,scan){
 const s=currentScreen(p),x=s?.condition_check;
 if(!x||!conditionDay(scan)||!conditionDay(s.as_of)||s.as_of<scan||p.historical||p.photo_warning||(p.purchase_terms!=null&&(!Array.isArray(p.purchase_terms)||p.purchase_terms.length>0))||p.condition_key==="project"||p.status!=="Reported active"||
    p.link_kind!=="Matched listing"||s.inventory_as_of!==scan||x.matched_asking_price!==p.price||
    ("unit_reviewed_on" in s&&!retainedReview(s,scan))||
    typeof x.mixed_or_disclosed!=="boolean"||!Array.isArray(x.rooms)||!Array.isArray(s.factors))return null;
 if("unresolved_frames" in x&&(!x.mixed_or_disclosed||x.rooms.length||!Number.isInteger(x.unresolved_frames)||x.unresolved_frames<2||x.unresolved_frames>100))return null;
 // A conflicting gallery or broker disclosure must survive a damaged
 // summary. Use the independent record even if the room method changed.
 const review=p.visual_review,detail=p.listing_detail_context;
 const staged=review?.caption_conflict||review?.mixed_presentation||review?.excluded_staged>0||
  (!detail?.stale_source&&(detail?.staging_disclosed===true||Array.isArray(detail?.cautions)&&detail.cautions.includes("staging_disclosed")))||
  s.review_links?.unresolved;
 if(x.rooms.length&&staged&&!x.mixed_or_disclosed)return null;
 const seen=new Set(),rooms=[];
 for(const r of x.rooms){
  if(!r||typeof r.room!=="string"||typeof r.method!=="string"||typeof r.appearance!=="string"||
     !Object.hasOwn(ROOM_NAMES,r.room)||!Object.hasOwn(ROOM_LOOK,r.appearance)||!Object.hasOwn(ROOM_METHOD,r.method)||
     seen.has(r.room)||!conditionDay(r.observed_on)||
     Object.keys(r).some(k=>!["room","method","observed_on","appearance","flooring_differs","partial","display_only"].includes(k))||
     ("partial" in r&&(r.partial!==true||r.method!=="gallery"))||
     ("display_only" in r&&(r.display_only!==true||r.method!=="paired"))||
     (r.method==="paired"&&!x.mixed_or_disclosed)||
     r.observed_on>s.as_of||Date.parse(s.as_of)-Date.parse(r.observed_on)>60*86400000||
     ("flooring_differs" in r&&(r.flooring_differs!==true||!x.mixed_or_disclosed||r.method!=="paired"||!["living","kitchen"].includes(r.room)))||
     (x.mixed_or_disclosed&&!["paired","before"].includes(r.method)))return null;
  // A secondary caption conflict can never supply a grade on its own.
  // The only usable exception is a specifically identified source view.
  if(review?.caption_conflict&&r.method==="paired"&&!r.display_only)return null;
  if(r.method==="before"&&
     (review?.reviewed_on!==r.observed_on||!Array.isArray(review.current_room_types)||!review.current_room_types.includes(r.room)||
      !Array.isArray(review.rooms)||!review.rooms.some(v=>v?.room===r.room&&v.appearance===r.appearance&&
       ["before","current"].includes(v.presentation)&&[undefined,"unknown","verified_unaltered"].includes(v.staging)&&
       [undefined,"pixels_reviewed"].includes(v.basis)&&[v.partial,v.altered,v.display_only].every(flag=>flag===undefined||flag===false))))return null;
  seen.add(r.room);rooms.push(r);
 }
 // A duplicate could erase a warning. Reject damaged condition data instead
 // of silently dropping a negative factor or taking the last value.
 const factors=new Map();
 for(const f of s.factors){
  if(!f||typeof f.id!=="string")return null;
  if(!Object.hasOwn(CONDITION_PARTS,f.id)){
   if(f.id.endsWith("_condition"))return null;
   continue;
  }
  if(factors.has(f.id)||!Number.isFinite(f.rating)||f.rating<0||f.rating>100||
     !Number.isFinite(f.weight)||f.weight<=0||f.weight>CONDITION_LIMITS[f.id]||
     !["documented","estimated"].includes(f.kind)||typeof f.basis!=="string"||!f.basis.trim())return null;
  factors.set(f.id,f);
 }
 // If a condition factor disappears, the summary can no longer
 // substantiate a clean panel. Never silently display the remaining subset.
 const group=s.groups?.condition;
 if(s.groups&&(!group||group.total!==20||!Number.isFinite(group.modeled)||
    Math.abs(group.modeled-[...factors.values()].reduce((n,f)=>n+f.weight,0))>.00051))return null;
 const alerts=conditionAlerts(p,scan);
 const caution=essentialRepair(p)||alerts.length>0||rooms.some(r=>r.flooring_differs||["cosmetic_wear","repair_concern"].includes(r.appearance))||[...factors.values()].some(f=>f.id!=="association_structural"&&f.rating<=45);
 const usableRooms=new Set(rooms.filter(r=>!r.partial&&!r.display_only).map(r=>r.room));
 const usable=usableRooms.size;
 const pending=!!s.later_availability||!!p.availability_note||p.availability_review?.latest?.provider_agrees===false;
 const dates=x.reported_installation_years;
 if(dates!==undefined&&(!dates||typeof dates!=="object"||Array.isArray(dates)||!Object.keys(dates).length||
    Object.entries(dates).some(([key,year])=>!["heating","hot_water"].includes(key)||!factors.has(key+"_condition")||
      !Number.isInteger(year)||year<1900||year>Number(s.as_of.slice(0,4)))))return null;
 return {rooms,factors,caution,alerts,usable,years:pending?{}:dates||{},notes:photoNotes(x),unresolved:x.unresolved_frames,mixed:x.mixed_or_disclosed,missing:Object.keys(ROOM_NAMES).filter(k=>!usableRooms.has(k)),pending};
}
// Visible appearance only. Never reverse a listing caution, override an
// availability check, infer a hidden system result, or change a score.
function visibleCondition(p,c){
 if(!c)return null;
 const rooms=c.rooms.filter(r=>!r.display_only&&!r.partial);
 const repairs=rooms.filter(r=>r.appearance==="repair_concern");
 const wear=rooms.filter(r=>r.appearance==="cosmetic_wear");
 const names=items=>items.map(r=>ROOM_NAMES[r.room].toLowerCase()).join(", ");
 const flags=repairs.length?"Possible repairs in "+names(repairs):wear.length?"Visible wear in "+names(wear):"";
 if(c.pending)return {key:"verify",label:"Check availability"};
 if(c.rooms.some(r=>r.display_only))return {key:"verify",label:"Caption conflict"};
 if(!rooms.length)return {key:"verify",label:c.mixed?"No reliable before view":c.rooms.length?"Partial room view":"Request room photos"};
 if(flags)return {key:repairs.length?"repairs":"wear",label:flags+(c.mixed?" · Staging caution":"")};
 if(c.rooms.some(r=>r.flooring_differs))return {key:"verify",label:"Flooring differs between photos"};
 if(c.mixed)return {key:"verify",label:"Staging caution"};
 if(c.alerts?.length)return {key:"verify",label:"Check listing warnings"};
 if(c.caution||p.condition_key==="review"||p.condition_key==="cosmetic"||c.notes)
  return {key:"verify",label:"Check reported condition"};
 if(rooms.length<4)return {key:"verify",label:"Incomplete room photos"};
 return {key:"maintained",label:rooms.every(r=>r.appearance==="updated_appearing")?"Rooms look updated":"Rooms look maintained"};
}
// A personal pick belongs to one version of the condition report. This can
// change between scans, e.g. when an outlet warning or a before view arrives.
function assessmentEvidence(p){
 const s=currentScreen(p);
 if(!s?.condition_checksum)return null;
 const pending=!!s.later_availability||!!p.availability_note||p.availability_review?.latest?.provider_agrees===false;
 return s.condition_checksum+(pending?"-verify":"");
}
function assessmentRecord(r){
 if(!r||typeof r.id!=="string"||!r.id||typeof r.url!=="string"||
    !/^https:\/\/[a-z0-9.-]+\/[^\s\\]*$/i.test(r.url)||!Number.isFinite(r.price)||r.price<=0||
    !conditionDay(r.scan)||typeof r.verdict!=="string"||!Object.hasOwn(CONDITION_OPTIONS,r.verdict)||
    ("evidence" in r&&(typeof r.evidence!=="string"||!/^[0-9a-f]{8}(-verify)?$/.test(r.evidence))))return null;
 const {id,url,price,scan,verdict,evidence}=r;
 return {id,url,price,scan,verdict,...(evidence?{evidence}:{})};
}
function conditionDecision(p,verdict,scan){
 if(!p||p.current_screen?.inventory_as_of!==scan)return null;
 return assessmentRecord({id:p.id,url:p.url,price:p.price,scan,verdict,evidence:assessmentEvidence(p)});
}
function readConditions(raw){
 const out=new Map();
 try{const rows=JSON.parse(raw||"[]");if(Array.isArray(rows))for(const r of rows){
  const d=assessmentRecord(r);if(d)out.set(d.id,d);
 }}catch{}
 return out;
}
function matchingAssessment(p,votes,scan){
 const v=votes.get(p.id);
 return v&&p.link_kind==="Matched listing"&&v.url===p.url&&v.price===p.price&&scan===v.scan&&!p.historical?v:null;
}
function myCondition(p,votes,scan){
 const v=matchingAssessment(p,votes,scan);
 return v?.evidence&&v.evidence===assessmentEvidence(p)?v.verdict:null;
}

// Match the exporter's canonical public fields. This detects accidental
// swaps and missing warnings, not intentional changes or bad source data.
const crcTable=Array.from({length:256},(_,i)=>{
 let c=i;
 for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);
 return c;
});
function conditionChecksum(s){
 if(!Array.isArray(s?.factors)||!s.condition_check)return null;
 const parts=[];
 for(const f of s.factors){
  if(!f||typeof f.id!=="string")return null;
  if(Object.hasOwn(CONDITION_PARTS,f.id))
   parts.push([f.id,Math.round(1000*f.rating),Math.round(1000*f.weight),f.kind,f.basis]);
 }
 const fields=[s.condition_check,s.review_links,s.condition_alerts,parts];
 const raw=JSON.stringify(fields,(_,v)=>v&&typeof v==="object"&&!Array.isArray(v)?
   Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
   .replace(/[\x7f-\uffff]/g,ch=>"\\u"+ch.charCodeAt(0).toString(16).padStart(4,"0"));
 let crc=-1;
 for(let i=0;i<raw.length;i++)crc=(crc>>>8)^crcTable[(crc^raw.charCodeAt(i))&255];
 return ((~crc)>>>0).toString(16).padStart(8,"0");
}
// A synchronous draw reads one immutable inventory snapshot. Validate each
// property once for that draw, including sort comparisons and nested cards.
// Outside a draw (e.g. copy or save) always recheck the actual input.
let drawingScreens=null;
function currentScreen(p){
 if(!drawingScreens||!p||typeof p!=="object")return validateScreen(p);
 if(!drawingScreens.has(p))drawingScreens.set(p,validateScreen(p));
 return drawingScreens.get(p);
}
function validateScreen(p){
 const s=p?.current_screen;
 // Suppress a mismatched report everywhere, including saved verdicts and
 // summary badges. Equal asking prices are common, even in the same town.
 if(s?.condition_check||s?.model_version==="3.4-current-preview"){
  const x=s.condition_check,b=x?.subject;
  if(!b||typeof b!=="object"||Array.isArray(b)||Object.keys(b).length!==6||
     !["id","address","town","state","type","url"].every(k=>Object.hasOwn(b,k)&&typeof b[k]==="string"&&b[k].trim()&&b[k]===p[k])||
     !Number.isFinite(p.price)||p.price<=0||p.price>400000||p.price!==x.matched_asking_price||
     ("essential_repair" in x&&x.essential_repair!==true)||essentialRepair(p)!==(x.essential_repair===true)||
     typeof s.condition_checksum!=="string"||conditionChecksum(s)!==s.condition_checksum)return null;
 }
 return s?.schema==="current-screen-v1"&&[s.score,s.modeled_weight,s.documented_weight,s.estimated_weight,s.unknown_weight,s.range_low,s.range_high].every(x=>Number.isFinite(x)&&x>=0&&x<=100)&&Math.abs(s.documented_weight+s.estimated_weight+s.unknown_weight-100)<.02?s:null;
}
// Separate personal-fit rank: 20 points for garden potential and 80 for all
// other existing criteria. This intentionally does not modify the evidence
// model, original scores, buying gates, or historical coverage denominators.
// Missing outdoor evidence earns no *ranking* bonus, not a claim of absence.
// Laundry is a hard buyer requirement, separate from the original screening cohort.
function laundryState(p,scan){
 const x=p?.buyer_laundry;
 if(!x||!conditionDay(scan)||x.inventory_as_of!==scan||x.id!==p.id||x.url!==p.url||x.price!==p.price||
    !conditionDay(x.observed_on)||Date.parse(scan)-Date.parse(x.observed_on)<0||Date.parse(scan)-Date.parse(x.observed_on)>14*86400000||
    p.historical||p.status!=="Reported active"||p.availability_note||p.availability_review?.latest?.provider_agrees===false||
    p.current_screen?.later_availability||hasPurchaseTerms(p))return x?.state==="conflict"?"conflict":"unknown";
 return ["reported_in_unit","reported_hookups","reported_shared_only","reported_prohibited"].includes(x.state)?x.state:"unknown";
}
function laundryTier(p,scan){
 const s=laundryState(p,scan);
 return ["reported_in_unit","reported_hookups"].includes(s)?0:["reported_shared_only","reported_prohibited"].includes(s)?2:1;
}
function buyerShortlist(p,scan){return p.shortlist===true&&laundryTier(p,scan)===0;}
const OUTDOOR_SCOPE={deck:"Deck reported",deck_common_lawn:"Deck overlooking common lawn",patio_common_lawn:"Patio adjoining common lawn",enclosed_balcony:"Enclosed balcony — verify direct sunlight and ventilation",covered_porch:"Covered porch — verify light",private_enclosed_patio:"Private enclosed patio reported — verify enclosure and usable space"};
function gardenPriorityFit(p,asOf){
 const s=currentScreen(p);
 if(!s||s.model_version!=="3.4-current-preview"||p.historical||p.status!=="Reported active"||
    hasPurchaseTerms(p)||s.later_availability||p.availability_note||p.availability_review?.latest?.provider_agrees===false||
    !conditionDay(asOf)||s.inventory_as_of!==asOf||!conditionDay(s.as_of)||s.as_of<asOf||
    !Array.isArray(s.factors)||s.groups?.lifestyle?.total!==10)return null;
 const matches=s.factors.filter(f=>f?.id==="outdoor");
 if(matches.length>1)return null;
 const f=matches[0];
 if(f&&(!Number.isFinite(f.weight)||f.weight<=0||f.weight>2||
        !Number.isFinite(f.rating)||f.rating<0||f.rating>100||
        !["documented","estimated"].includes(f.kind)||typeof f.basis!=="string"||!f.basis.trim()))return null;
 const w=f?.weight??0,r=f?.rating??0;
 // Remove the old two-point midpoint contribution, including its unknown
 // portion, before applying the new allocation. No double count.
 const baseOutdoor=w*r/100+(2-w)/2;
 const gardenPoints=laundryTier(p,asOf)===0&&p.buyer_laundry.outdoor==="enclosed_balcony"?Math.min(6,10*w*r/100):10*w*r/100;
 const remaining=Math.max(0,Math.min(98,s.score-baseOutdoor));
 const score=Math.max(0,Math.min(100,remaining*80/98+gardenPoints));
 return {score:Math.round(score*10)/10,points:Math.round(gardenPoints*10)/10,original:s.score,
   state:f&&r>0?(w===2&&!(laundryTier(p,asOf)===0&&p.buyer_laundry.outdoor==="enclosed_balcony")?"reported":"limited"):"unverified",basis:f?.basis??null};
}
// Rank by the displayed model, independent of the separate eligibility gates.
function compareModelRanking(a,b,asOf,mode="garden"){
 const base=p=>{const n=currentScreen(p)?.score??p.score??p.review_score;return Number.isFinite(n)?n:-1;};
 if(mode==="garden"){
  const ga=gardenPriorityFit(a,asOf),gb=gardenPriorityFit(b,asOf);
  const delta=Number(!ga)-Number(!gb)||(gb?.score??-1)-(ga?.score??-1);
  if(delta)return delta;
 }
 return base(b)-base(a)||(a.price??Infinity)-(b.price??Infinity)||String(a.id??"").localeCompare(String(b.id??""));
}
const TOUR_TOPICS={
 verify_hvac_and_photos:"Request unstaged room photos and the invoice and warranty for the reported heating and cooling replacement.",
 included_utilities:"Confirm heat, hot water, water and sewer are in the fee.",
 financing_return:"The previous buyer’s financing fell through. Ask about lender eligibility.",
 verify_carpet:"The latest listing reports new bedroom carpet. Check both rooms.",
 broker_owner:"The listing broker discloses ownership. Ask for furnace and water heater receipts.",
 included_gas:"Confirm the dues cover gas heat and hot water.",
 water_records:"Request the association’s water system records and follow-up reports.",
 stairs:"Check third-floor access and any occupancy restrictions.",
 mixed_use:"Confirm permitted uses and ask which windows were replaced.",
 road_flood:"Verify the flood zone, insurance and who maintains the private road.",
 as_is:"Sold as-is. Test appliances and ask for boiler and water heater records."
};
function monthlyBase(p,asOf){
 // Never treat an unreported fee or tax as zero. Compare only like subtotals.
 if(!currentScreen(p)||p.historical||p.status!=="Reported active"||hasPurchaseTerms(p)||p.current_screen?.later_availability||p.availability_note||p.availability_review?.latest?.provider_agrees===false)return null;
 const extra=p.ownership_later_evidence,year=Number(asOf?.slice(0,4));
 if(!Number.isInteger(year)||year<2000||!Number.isFinite(p.hoa)||p.hoa<=0)return null;
 if(extra&&(extra.after_snapshot!==true||extra.matched_snapshot!==asOf||extra.matched_asking_price!==p.price||Date.parse(extra.observed_on)-Date.parse(asOf)!==86400000))return null;
 const fees=[p.ownership_evidence,extra].filter(Boolean);
 if(!fees.some(e=>e.fee_state==="corroborated"&&Number.isFinite(e.listing_fee_monthly)&&Math.abs(e.listing_fee_monthly-p.hoa)<1))return null;
 if(fees.some(e=>["conflicting","stale_conflict","prior_source_differs"].includes(e.fee_state)||["conflicting","anomaly"].includes(e.tax_state)||e.additional_fee_claims?.length||e.alternate_fee_claim!=null||e.anomalous_tax_claim!=null||e.listing_fee_monthly!=null&&(!Number.isFinite(e.listing_fee_monthly)||Math.abs(e.listing_fee_monthly-p.hoa)>=1)))return null;
 const taxes=fees.filter(x=>x.tax_state==="documented");
 const h=p.heating_context;
 if(h?.observed_on===asOf&&h.annual_tax!=null)taxes.push(h);
 if(!taxes.length||taxes.some(t=>!Number.isFinite(t.annual_tax)||t.annual_tax<=0||!Number.isInteger(t.tax_year)||t.tax_year<year-1||t.tax_year>year||t.tax_year!==taxes[0].tax_year||Math.abs(t.annual_tax-taxes[0].annual_tax)>1))return null;
 return {total:p.hoa+taxes[0].annual_tax/12,year:taxes[0].tax_year,tax:taxes[0].annual_tax/12};
}
// Explain why an otherwise-active comparison is withheld, without converting
// partial or older claims into a comparable subtotal or a score.
function monthlyEvidence(p,asOf){
 const year=Number(asOf?.slice(0,4)),s=currentScreen(p);
 if(!s||s.inventory_as_of!==asOf||p.historical||p.status!=="Reported active"||hasPurchaseTerms(p)||s.later_availability||p.availability_note||p.availability_review?.latest?.provider_agrees===false||!Number.isInteger(year)||year<2000)return {state:"held"};
 const extra=p.ownership_later_evidence;
 if(extra&&(extra.after_snapshot!==true||extra.matched_snapshot!==asOf||extra.matched_asking_price!==p.price||Date.parse(extra.observed_on)-Date.parse(asOf)!==86400000))return {state:"held"};
 const claims=[p.ownership_evidence,extra].filter(Boolean);
 if(claims.some(e=>["conflicting","stale_conflict","prior_source_differs"].includes(e.fee_state)||e.additional_fee_claims?.length||e.alternate_fee_claim!=null||e.listing_fee_monthly!=null&&(!Number.isFinite(e.listing_fee_monthly)||!Number.isFinite(p.hoa)||Math.abs(e.listing_fee_monthly-p.hoa)>=1)))return {state:"fee_conflict"};
 if(claims.some(e=>["conflicting","anomaly"].includes(e.tax_state)||e.anomalous_tax_claim!=null))return {state:"tax_conflict"};
 const dues=Number.isFinite(p.hoa)&&p.hoa>0&&claims.some(e=>e.fee_state==="corroborated"&&Number.isFinite(e.listing_fee_monthly)&&Math.abs(e.listing_fee_monthly-p.hoa)<1)?p.hoa:null;
 const validTax=e=>Number.isFinite(e.annual_tax)&&e.annual_tax>0&&Number.isInteger(e.tax_year)&&e.tax_year>=year-1&&e.tax_year<=year;
 const taxes=claims.filter(e=>e.tax_state==="documented"&&validTax(e));
 const h=p.heating_context,ageDays=(Date.parse(asOf)-Date.parse(h?.observed_on))/86400000;
 // Older heating context contains a reported annual tax, not a current bill.
 // Show only a separately labeled claim with exact exported identity and link.
 if(h&&typeof p.id==="string"&&p.id&&typeof p.url==="string"&&p.url&&h.property_id===p.id&&h.listing_url===p.url&&Number.isInteger(ageDays)&&ageDays>=0&&ageDays<=7&&validTax(h))taxes.push(h);
 if(taxes.some(t=>t.tax_year!==taxes[0].tax_year||Math.abs(t.annual_tax-taxes[0].annual_tax)>1))return {state:"tax_conflict"};
 const tax=taxes[0];
 return {state:"partial",dues,tax:tax?tax.annual_tax/12:null,year:tax?.tax_year??null,older:tax===h&&ageDays>0,observed:tax?.observed_on??null};
}
function tourInfo(p){
 const s=currentScreen(p),x=s?.tour_check;
 if(x?.topic==="verify_hvac_and_photos"){
  const d=p.listing_detail_context,c=conditionCheck(p,s.inventory_as_of);
  return p.shortlist&&c?.unresolved&&!c.pending&&!p.availability_note&&p.availability_review?.latest?.provider_agrees===true&&
   c.mixed&&!c.rooms.length&&d?.staging_disclosed===true&&d.identified_current_photos===0&&
   d.matched_asking_price===p.price&&d.matched_snapshot===s.inventory_as_of&&d.source===x.source&&
   (x.observed_on===s.as_of||(d.after_snapshot===false&&retainedReview(s,s.inventory_as_of)&&
    conditionDay(x.observed_on)&&x.observed_on<=s.inventory_as_of&&Date.parse(x.observed_on)-Date.parse(s.unit_reviewed_on)===86400000&&
    p.availability_review.latest.source_date===s.unit_reviewed_on))&&x.observed_on===d.observed_on&&d.source_date===x.source_date&&
   /^https:\/\/bmnboston\.com\/property\/\d{8}\/$/.test(x.source)?x:null;
 }
 return x&&p.shortlist&&!p.historical&&!s.later_availability&&p.status==="Reported active"&&!hasPurchaseTerms(p)&&(x.observed_on===s.as_of||(retainedReview(s,s.inventory_as_of)&&x.observed_on===s.unit_reviewed_on))&&Object.hasOwn(TOUR_TOPICS,x.topic)&&kitchenSource(x.source)?x:null;
}

function snapshotContext(c){
  if(!c||![c.modeled_weight,c.range_low,c.range_high].every(n=>typeof n==="number"&&Number.isFinite(n)&&n>=0&&n<=100)||c.range_low>c.range_high)return null;
  return {modeled_weight:c.modeled_weight,range_low:c.range_low,range_high:c.range_high,model_version:typeof c.model_version==="string"&&/^[0-9.]{1,15}(?:-preview)?$/.test(c.model_version)?c.model_version:null};
}
function makeFeedback(p,reasons,note,scan,at=new Date().toISOString()){
  const later=kitchenLater(p,scan);
  const current=currentScreen(p),prior=p.current_screen_snapshot;
  const snapshotSource=current||prior;
  const currentSnapshot=snapshotSource&&[snapshotSource.score,snapshotSource.modeled_weight].every(n=>Number.isFinite(n)&&n>=0&&n<=100)&&/^\d{4}-\d{2}-\d{2}$/.test(snapshotSource.as_of)&&["2.0-current-preview","2.1-current-preview","2.2-current-preview","2.3-current-preview","2.4-current-preview","2.5-current-preview","2.6-current-preview","2.7-current-preview","2.8-current-preview","3.1-current-preview","3.2-current-preview","3.3-current-preview","3.4-current-preview"].includes(snapshotSource.model_version)?{score:snapshotSource.score,modeled_weight:snapshotSource.modeled_weight,as_of:snapshotSource.as_of,model_version:snapshotSource.model_version}:null;
  return {id:p.id,rejected_at:at,scan_as_of:scan??null,reasons:[...new Set(reasons)].filter(r=>REASON_KEYS.includes(r)),note:String(note||"").trim().slice(0,1000),
    property:{id:p.id,address:p.address,town:p.town,state:p.state,price:p.price,type:p.type,beds:p.beds,baths:p.baths,sqft:p.sqft,hoa:p.hoa,condition:p.condition,condition_key:p.condition_key,status:p.status,score:p.score,score_context:snapshotContext(p.score_context),...(currentSnapshot?{current_screen_snapshot:currentSnapshot}:{}),association_review:p.association_review??null,purchase_terms:snapshotTerms(p.purchase_terms),kitchen_review:snapshotKitchen(p.kitchen_review),...(later?{kitchen_later_review:later}:{}),shortlist:p.shortlist,observed:p.observed,url:p.url,link_kind:p.link_kind}};
}
function parseFeedback(raw){
  try{
    const rows=JSON.parse(raw||"[]"),out=new Map();
    if(!Array.isArray(rows))return out;
    for(const r of rows){
      if(!r||typeof r.id!=="string"||!r.id||!r.property||r.property.id!==r.id||!Array.isArray(r.reasons)||typeof r.rejected_at!=="string"||!Number.isFinite(Date.parse(r.rejected_at)))continue;
      const p=r.property;
      if(!["address","town","state","url"].every(k=>typeof p[k]==="string")||!Number.isFinite(p.price)||p.price<=0)continue;
      // Only allow absolute HTTPS links without a userinfo segment or backslash.
      if(!/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?(?:[/?#][^\s\\]*)?$/i.test(p.url))continue;
      const score=typeof p.score==="number"&&Number.isFinite(p.score)&&p.score>=0&&p.score<=100?p.score:null;
      out.set(r.id,makeFeedback({...p,score},r.reasons,r.note,r.scan_as_of,r.rejected_at));
    }
    return out;
  }catch{return new Map();}
}
function parseSaved(raw){
  try{const ids=JSON.parse(raw||"[]");return new Set(Array.isArray(ids)?ids.filter(x=>typeof x==="string"&&x):[]);}catch{return new Set();}
}
function editFeedback(p,old,reasons,note,scan){
  return old?makeFeedback(old.property,reasons,note,old.scan_as_of,old.rejected_at):makeFeedback(p,reasons,note,scan);
}
// Keep condition-review candidates discoverable without adding project, stale
// or exceptional-only leads to the ordinary shortlist.
function needsConditionReview(p){return !hasPurchaseTerms(p)&&!p.shortlist&&p.status==="Reported active"&&p.condition_key==="review";}
function feedbackExport(map){
  const entries=[...map.values()].sort((a,b)=>b.rejected_at.localeCompare(a.rejected_at));
  return JSON.stringify({schema:"groton-radar-feedback-v1",exported_at:new Date().toISOString(),count:entries.length,entries},null,2);
}
// Only URLs vetted by the private exporter reach the public manifest. Reject malformed input again.
function listingPhotos(p, today=new Date().toISOString().slice(0,10)){
 if(p.photo_warning)return [];
 if(typeof p.photos_valid_through!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(p.photos_valid_through)||p.photos_valid_through<today)return [];
 if(p.link_kind!=="Matched listing"||!Array.isArray(p.photo_urls))return [];
 return [...new Set(p.photo_urls.filter(s=>typeof s==="string"&&s.length<=1000&&/^https:\/\/[a-z0-9.-]+\/[a-zA-Z0-9_./~-]+\.(?:jpg|jpeg|png|webp)$/i.test(s)&&!s.split("/").includes("..")))].slice(0,5);
}
// Personal photo packs contain source references only; never upload them to a server.
const PERSONAL_PHOTO_KEY="groton-radar-personal-photos-v1";
const PERSONAL_HOSTS=new Set(["photos.zillowstatic.com","dvvjkgh94f2v6.cloudfront.net","ssl.cdn-redfin.com","zimg.paragon.ice.com","dlajgvw9htjpb.cloudfront.net","ap.rdcpix.com","m1.cbhomes.com","d1u39ah4l74ffy.cloudfront.net","cdn.listingphotos.sierrastatic.com","m.cbhomes.com"]);
function personalPhotoUrl(s){
 if(typeof s!=="string"||s.length>1000)return null;
 const m=/^https:\/\/([a-z0-9.-]+)(\/[A-Za-z0-9_./~-]+\.(?:jpeg|jpg|png|webp))(?:\?t=(\d{1,12}))?$/i.exec(s);
 return m&&PERSONAL_HOSTS.has(m[1])&&!m[2].split("/").includes("..")&&(!m[3]||m[1]==="d1u39ah4l74ffy.cloudfront.net")?s:null;
}
function personalPack(raw){
 try{
 const d=typeof raw==="string"?JSON.parse(raw):raw;
 if(!d||d.schema!==PERSONAL_PHOTO_KEY||!Array.isArray(d.entries)||d.entries.length>500||!/^\d{4}-\d{2}-\d{2}$/.test(d.as_of))return null;
 const entries=new Map();
 for(const r of d.entries){
   if(!r||!/^[a-f0-9]{16}$/.test(r.id)||typeof r.listing_url!=="string"||!/^https:\/\/[a-z0-9.-]+\/[a-zA-Z0-9_./~-]+$/i.test(r.listing_url)||!Array.isArray(r.photos))continue;
   const photos=[],seen=new Set();
   for(const v of r.photos.slice(0,12)){
     if(!v||!personalPhotoUrl(v.url)||seen.has(v.url)||typeof v.source!=="string"||!/^https:\/\/[a-z0-9.-]+\/[a-zA-Z0-9_./~-]+$/i.test(v.source)||typeof v.observed_on!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v.observed_on)||!["Kitchen (image visually checked)","Less-furnished listing view — verify current state","Kitchen presentation — verify staging","Staged / furnished presentation","Exterior / development","Listing photo — room unclassified"].includes(v.label))continue;
     seen.add(v.url);photos.push({url:v.url,source:v.source,label:v.label,observed_on:v.observed_on});
   }
   if(photos.length)entries.set(r.id,{id:r.id,listing_url:r.listing_url,photos});
 }
 return {schema:PERSONAL_PHOTO_KEY,as_of:d.as_of,entries:[...entries.values()]};
 }catch{return null;}
}
function personalPhotos(p,pack,today=new Date().toISOString().slice(0,10)){
 if(p.photo_warning)return [];
 if(!pack||p.link_kind!=="Matched listing"||p.status!=="Reported active"&&p.status!=="Exceptional only"&&p.status!=="On hold"&&p.status!=="Verify listing details"&&p.status!=="Verify availability")return [];
 const r=pack.entries.find(x=>x.id===p.id&&x.listing_url===p.url);
 if(!r)return [];
 return r.photos.filter(v=>{const age=(Date.parse(today+"T00:00:00Z")-Date.parse(v.observed_on+"T00:00:00Z"))/86400000;return age>=0&&age<=30;});
}
const PHOTO_UNLOCK_KEY="groton-radar-photo-unlock-v1";
const PHOTO_CIPHER_SCHEMA="groton-radar-personal-photos-encrypted-v1";
function decodePhoto64(s){
 if(typeof s!=="string"||!/^[A-Za-z0-9_-]+$/.test(s))throw Error("Invalid encoding");
 return Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
}
function validPhotoKey(k){return typeof k==="string"&&/^[A-Za-z0-9_-]{43}$/.test(k);}
async function decryptPersonalPack(envelope,key,subtle=globalThis.crypto?.subtle){
 if(!validPhotoKey(key)||!subtle||envelope?.schema!==PHOTO_CIPHER_SCHEMA||typeof envelope.ciphertext!=="string"||envelope.ciphertext.length>2000000)throw Error("Invalid photo bundle");
 const iv=decodePhoto64(envelope.iv),raw=decodePhoto64(key);
 if(iv.length!==12||raw.length!==32)throw Error("Invalid photo encryption");
 const aes=await subtle.importKey("raw",raw,"AES-GCM",false,["decrypt"]);
 const data=await subtle.decrypt({name:"AES-GCM",iv,additionalData:new TextEncoder().encode(PHOTO_CIPHER_SCHEMA)},aes,decodePhoto64(envelope.ciphertext));
 const pack=personalPack(new TextDecoder().decode(data));
 if(!pack)throw Error("Invalid decrypted photo pack");
 return pack;
}
// BEGIN shared address matcher
const STREET_WORDS={dr:"drive",rd:"road",st:"street",ave:"avenue",blvd:"boulevard",ct:"court",cir:"circle",ln:"lane",pl:"place",ter:"terrace",sq:"square",trl:"trail",pkwy:"parkway",hwy:"highway",holw:"hollow"};
const STREET_SUFFIXES=new Set([...Object.values(STREET_WORDS),"way"]);
function addressWords(value){
 const words=String(value||"").toLowerCase().replace(/[’']/g,"").replace(/\b(?:unit|apt|apartment)\b[.\s#]*/g," # ");
 return (words.match(/#|[a-z0-9]+(?:[-/][a-z0-9]+)*/g)||[]).map(w=>Object.hasOwn(STREET_WORDS,w)?STREET_WORDS[w]:w);
}
function matchesAddress(p,query){
 const q=addressWords(query);
 if(!q.length)return true;
 const address=addressWords(p.address),mark=address.indexOf("#");
 const street=mark<0?address:address.slice(0,mark),unit=mark<0?null:address[mark+1];
 const place=addressWords(p.town+" "+p.state);
 // A pasted ZIP after the town/state is optional when the export has no ZIP.
 if(p.zip){place.push(String(p.zip));if(/^\d{5}-\d{4}$/.test(q.at(-1)))q[q.length-1]=q.at(-1).slice(0,5);}
 else if(/^\d{5}(-\d{4})?$/.test(q.at(-1))&&place.includes(q.at(-2))&&q.at(-3)!=="#")q.pop();
 const streets=[street];
 if(STREET_SUFFIXES.has(street.at(-1)))streets.push(street.slice(0,-1));
 // Match contiguous words, allowing a partial final word but never a partial number or unit.
 return streets.some(s=>(unit?[[],[unit],["#",unit]]:[[]]).some(u=>{
  const words=[...s,...u,...place],unitIndex=u.length?s.length+u.length-1:-1;
  return words.some((_,i)=>q.every((word,j)=>{
   const candidate=words[i+j];
   if(unit&&!u.length&&i<s.length&&i+j===s.length&&word.length===1)return false;
   return candidate===word||(j===q.length-1&&i+j!==unitIndex&&/^[a-z]+$/.test(word)&&candidate?.includes(word));
  }));
 }));
}
// END shared address matcher

function matchesType(p,type){
 return !type||p.type===type||(type==="Townhouse"&&p.classification_review?.architectural_form==="townhouse")
  ||(type==="House"&&p.classification_review?.parallel_class==="single_family")
  ||(Array.isArray(p.other_types)&&p.other_types.includes(type));
}
// Combine the existing authorized public feed and private device references.
// An unavailable private URL must not mask a valid approved public photo.
function inlinePhotoCandidates(p,pack,today){
 const privateRefs=personalPhotos(p,pack,today), approved=listingPhotos(p,today);
 const priority=ref=>({"Less-furnished listing view — verify current state":0,"Kitchen (image visually checked)":1,"Listing photo — room unclassified":2,"Exterior / development":3,"Listing photo":4,"Kitchen presentation — verify staging":5,"Staged / furnished presentation":6}[ref.label]??7);
 const seen=new Set();
 return [...privateRefs,...approved.map(url=>({url,label:"Listing photo",source:p.url}))].sort((a,b)=>priority(a)-priority(b)).filter(ref=>{
   if(seen.has(ref.url))return false;seen.add(ref.url);return true;
 });
}
if(typeof module!=="undefined"&&module.exports)module.exports={compareModelRanking,laundryState,laundryTier,buyerShortlist,gardenPriorityFit,conditionChecksum,matchesAddress,matchesType,reviewPage,conditionCheck,visibleCondition,conditionDecision,readConditions,myCondition,monthlyBase,monthlyEvidence,tourInfo,makeFeedback,parseFeedback,parseSaved,editFeedback,feedbackExport,REASONS,needsConditionReview,hasPurchaseTerms,snapshotTerms,listingPhotos,inlinePhotoCandidates,snapshotKitchen,kitchenLater,kitchenDisplay,kitchenPriority,kitchenFilter,kitchenSource,sourceGallery,makeKitchenVote,parseKitchenVotes,currentVote,kitchenVoteExport,personalPhotoUrl,personalPack,personalPhotos,decryptPersonalPack,validPhotoKey};
if(typeof document!=="undefined"){
const el=id=>document.getElementById(id);
const cash=n=>n==null?"":new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(n);
const fmtDate=d=>d?new Date(d+"T12:00:00").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}):"unknown";
let rows=[],watchRows=[],unmatched=[],view="all",saved=new Set(),feedback=new Map(),kitchenVotes=new Map(),scan=null,editing=null,photoPack=null,photoUnlock=null,photoRefreshStatus="",photoRequest=0;
let conditionVotes=new Map();
try{conditionVotes=readConditions(localStorage.getItem(CONDITION_KEY));}catch{}
try{saved=parseSaved(localStorage.getItem("groton-radar-saved"));}catch{}
try{feedback=parseFeedback(localStorage.getItem(FEEDBACK_KEY));}catch{}
try{kitchenVotes=parseKitchenVotes(localStorage.getItem(KITCHEN_VOTES_KEY));}catch{}
try{photoPack=personalPack(localStorage.getItem(PERSONAL_PHOTO_KEY));}catch{}
try{const stored=localStorage.getItem(PHOTO_UNLOCK_KEY);if(validPhotoKey(stored))photoUnlock=stored;}catch{}
function node(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;}
function persist(key,value){
  try{localStorage.setItem(key,value);return true;}catch{el("storagewarning").hidden=false;return false;}
}
async function refreshPersonalPhotos(key){
 const req=++photoRequest;
 photoRefreshStatus="Refreshing personal photos…";render();
 try{
   const r=await fetch("personal-photos.enc.json",{cache:"no-store",credentials:"omit"});
   if(!r.ok)throw Error("Photo file unavailable");
   const pack=await decryptPersonalPack(await r.json(),key);
   if(req!==photoRequest)return;
   photoPack=pack;photoUnlock=key;
   const saved=persist(PHOTO_UNLOCK_KEY,key);persist(PERSONAL_PHOTO_KEY,JSON.stringify(pack));
   photoRefreshStatus=saved?"Photos refresh automatically":"Photos loaded for this session";
   render();
 }catch{
   if(req!==photoRequest)return;
   photoRefreshStatus=photoPack?"Refresh unavailable; showing saved photo references":"Photo unlock or refresh failed";render();
 }
}
function saveItem(id){if(saved.has(id))saved.delete(id);else saved.add(id);persist("groton-radar-saved",JSON.stringify([...saved]));render();}
function storeFeedback(){persist(FEEDBACK_KEY,JSON.stringify([...feedback.values()]));}
function tag(text,style){return node("span","tag "+(style||""),text);}
function action(text,cls,handler){const b=node("button",cls,text);b.type="button";b.addEventListener("click",handler);return b;}
function openFeedback(p){
  editing=p;const old=feedback.get(p.id);
  el("feedback-address").textContent=p.address+", "+p.town+", "+p.state;
  const reasons=el("feedback-reasons");reasons.replaceChildren(node("legend","","Reasons (optional)"));
  for(const [id,label] of Object.entries(REASONS)){
    const l=node("label","reason"),check=node("input");check.type="checkbox";check.name="reason";check.value=id;check.checked=Boolean(old?.reasons.includes(id));l.append(check,node("span","",label));reasons.append(l);
  }
  el("feedback-note").value=old?.note||"";el("feedback-confirm").textContent=old?"Save feedback":"Hide listing";
  el("feedback-dialog").showModal();
}
function restoreItem(id){feedback.delete(id);storeFeedback();render();el("notice").textContent="Listing restored."; }
function gallery(p){
 const photos=inlinePhotoCandidates(p,photoPack);
 if(p.photo_warning)return node("p","association-warning","Some listing photos depict another unit. Check actual unit before judging condition.");
 if(!photos.length){
   if(p.link_kind!=="Matched listing")return node("p","photo-note","No matched photo source");
   const g=sourceGallery(p);
   const link=node("a","photo-fallback",g?"View "+g.total+" source photos ↗":"View listing photos ↗");
   link.href=g?.url||p.url;link.target="_blank";link.rel="noopener noreferrer";
   const box=node("div","photo-placeholder");box.append(node("span","photo-placeholder-icon","▧"),node("span","photo-note","No current inline photo available"),link);return box;
 }
 const frame=node("div","property-gallery"),img=node("img","property-photo"),caption=node("div","photo-caption"),controls=node("div","photo-controls");
 const source=node("a","kitchen-source","Photo source ↗");source.target="_blank";source.rel="noopener noreferrer";
 let index=0;const failed=new Set();
 const fallback=node("a","photo-fallback","View source gallery ↗");fallback.href=sourceGallery(p)?.url||p.url;fallback.target="_blank";fallback.rel="noopener noreferrer";fallback.hidden=true;
 img.loading="lazy";img.decoding="async";img.referrerPolicy="no-referrer";
 function show(){
   fallback.hidden=true;source.hidden=false;img.hidden=false;img.alt=p.address+" — listing photo "+(index+1);
   caption.textContent=photos[index].label+" · "+(index+1)+" of "+photos.length;
   source.href=photos[index].source;img.src=photos[index].url;
 }
 function step(direction){
   for(let i=1;i<=photos.length;i++){
     const target=(index+i*direction+photos.length)%photos.length;
     if(!failed.has(target)){if(target!==index){index=target;show();}return true;}
   }
   return false;
 }
 img.addEventListener("error",()=>{
   failed.add(index);
   if(step(1))return;
   img.hidden=true;source.hidden=true;fallback.hidden=false;caption.textContent="Inline photos unavailable at the source";
   if(prev)prev.disabled=true;if(next)next.disabled=true;
 });
 let prev=null,next=null;
 if(photos.length>1){
   prev=action("‹","photo-step",()=>step(-1));next=action("›","photo-step",()=>step(1));
   prev.setAttribute("aria-label","Previous photo of "+p.address);next.setAttribute("aria-label","Next photo of "+p.address);
   controls.append(prev,caption,next);
 }else controls.append(caption);
 frame.append(img,controls,fallback,source);show();return frame;
}
function sourceGalleryCard(p){
 const g=sourceGallery(p);
 if(!g)return null;
 const box=node("div","gallery-link-card");
 const link=node("a","kitchen-source","Open categorized listing gallery ↗");
 link.href=g.url;link.target="_blank";link.rel="noopener noreferrer";
 box.append(link,node("p","seen",[g.total+" listed photos",g.kitchen?g.kitchen+" kitchen":null,g.bathroom?g.bathroom+" bathroom":null,g.floorplan?g.floorplan+" floor plan":null].filter(Boolean).join(" · ")+" · Source-reported"));
 return box;
}
function setKitchenVote(p,verdict){
 if(currentVote(p,kitchenVotes)===verdict)kitchenVotes.delete(p.id);
 else{const vote=makeKitchenVote(p,verdict,scan);if(!vote)return;kitchenVotes.set(p.id,vote);}
 persist(KITCHEN_VOTES_KEY,JSON.stringify([...kitchenVotes.values()]));render();
 el("notice").textContent="Kitchen preference updated on this device.";
}
function kitchenCard(p){
 const k=kitchenDisplay(p,scan),later=k?.method?null:kitchenLater(p,scan);
 const block=node("div","kitchen-card "+(k?.status==="compact_review"?"compact":k?.status==="promising_layout"?"promising":""));
 block.append(node("strong","",k?KITCHEN_LABELS[k.status]:"Kitchen layout unverified"));
 if(k){
   if(later)block.append(node("p","seen","Reviewed "+later.observed_on+" after the inventory snapshot; exact active listing and asking price matched. Review context only; not included in snapshot score."));
   const details=[k.method?kitchenCaption(k):k.dimensions_ft?k.dimensions_ft.join(" × ")+" ft · approx. "+k.area_sqft+" sq ft (listed room)":null,...k.layout.map(x=>KITCHEN_FEATURES[x])].filter(Boolean);
   block.append(node("p","",details.join(" · ")));
   block.append(node("p","seen","Check usable counters, storage and walking space; listing dimensions may include dining."));
   const url=k.method?null:kitchenSource(later?.source_url||p.kitchen_review?.source_url);
   if(url){const link=node("a","kitchen-source","Room details source ↗");link.href=url;link.target="_blank";link.rel="noopener noreferrer";block.append(link);}
 }else block.append(node("p","seen","Need kitchen photos or room measurements."));
 const g=sourceGalleryCard(p);if(g)block.append(g);
 if(p.link_kind==="Matched listing"&&voteLink(p.url)){
    const buttons=node("div","kitchen-votes"),current=currentVote(p,kitchenVotes);
    for(const v of Object.keys(VOTES)){const b=action(VOTES[v],"kitchen-vote",()=>setKitchenVote(p,v));b.setAttribute("aria-pressed",String(current===v));b.setAttribute("aria-label",VOTES[v]+": "+p.address);buttons.append(b);}
    block.append(buttons);
 }
 return block;
}
function townPreferenceDetail(ctx){
 const t=ctx?.town_preference;if(!t||!Array.isArray(t.factors))return null;
 const box=node("div","seen");
 for(const f of t.factors)box.append(node("p","",f.name+": "+f.points+" / "+f.weight+" points"));
 if(Number.isFinite(t.drawdown_5y))box.append(node("p","","Five-year historical peak-to-trough change: "+t.drawdown_5y.toFixed(1)+"%"));
 if(Number.isFinite(t.gfc_drawdown))box.append(node("p","","2006–2012 historical peak-to-trough change: "+t.gfc_drawdown.toFixed(1)+"%"));
 box.append(node("p","","Historical downside and graduation preference only; no future appreciation or resale prediction."));return box;
}
function reviewLink(url,label){
 const a=node("a","kitchen-source",label+" ↗");a.href=url;a.target="_blank";a.rel="noopener noreferrer";return a;
}
function currentDisclosure(p,record){
 const s=currentScreen(p);
 if(!s||!record||record.stale_source||s.later_availability||p.historical||p.status!=="Reported active"||
    p.link_kind!=="Matched listing"||s.inventory_as_of!==scan||!conditionDay(s.as_of)||
    (record.matched_asking_price!=null&&record.matched_asking_price!==p.price))return false;
 const recent=d=>conditionDay(d)&&d<=s.as_of&&Date.parse(s.as_of)-Date.parse(d)<=30*86400000;
 return recent(record.observed_on)&&(!record.source_date||recent(record.source_date));
}
function repairDisclosure(p){
 const ld=p.listing_detail_context;
 if(p.ownership_evidence?.closing_disclosure==="seller_reports_deck_road_fee")return p.ownership_evidence.closing_disclosure_source;
 if(currentDisclosure(p,ld)&&Array.isArray(ld.cautions)&&ld.cautions.includes("seller_reports_deck_road_fee")&&ld.matched_asking_price===p.price)return ld.source;
 return null;
}
function installationSummary(years){
 return [["heating","heating"],["hot_water","water heater"]].filter(([k])=>years[k])
   .map(([k,label])=>label+" "+years[k]).join(" · ");
}
function systemDetails(box,p,factors,years){
 if(Object.keys(years).length){
  box.append(node("p","seen","Reported installation years · "+installationSummary(years)+". Confirm with invoices."));
 }else if(!p.current_screen.later_availability&&["heating_condition","hot_water_condition"].some(k=>factors.has(k))){
  box.append(node("p","seen","No installation years confirmed in the reviewed claims."));
 }
 const missing=["heating_condition","hot_water_condition"].filter(k=>!factors.has(k));
 if(missing.length){
  const which=missing.length===2?"heating and water heater":missing[0]==="heating_condition"?"heating system":"water heater";
  box.append(node("p","seen","Ask for "+which+" installation dates and service records."));
 }
 const systems=Object.keys(CONDITION_PARTS).slice(3,8);
 for(const [state,title] of [[true,"Some condition evidence"],[false,"Condition unverified"]]){
  const parts=systems.filter(k=>factors.has(k)===state).map(k=>CONDITION_PARTS[k]);
  if(parts.length)box.append(node("p","seen",title+" — "+parts.join(", ")+"."));
 }
 // A scored listing claim is still a claim. Keep the dated description
 // accessible in this panel even after the model has used it.
 const reports=systemReports(p);
 const list=node("ul");
 for(const report of reports){
  const item=node(report.warning?"p":"li",report.warning?"check-warn":"",report.label+" · "+report.text+" ");
  item.append(reviewLink(report.source,"Reviewed "+fmtDate(report.date)));
  if(report.warning)box.append(item);
  else list.append(item);
 }
 if(!p.current_screen.later_availability){
  for(const k of systems){
   const f=factors.get(k);
   if(!f||sellerHistory(f)||f.basis.startsWith("Prior exact-unit listing for the "))continue;
   // A generic basis is already explained by its linked, dated disclosure.
   // Preserve fixture-only limits, service amps and the distinction between a
   // prior unit claim and work reported at a different unit in the building.
   const field=k==="plumbing_condition"?"plumbing_structure":k.replace("_condition","");
   if(f.basis==="Specific reported system replacement or caution; actual operation/inspection unknown"&&reports.some(r=>r.field===field))continue;
   list.append(node("li","",CONDITION_PARTS[k]+" · "+f.basis));
  }
 }
 if(list.children.length){
  const details=node("details","system-claims");
  details.append(node("summary","","What the listing reports about systems and repairs"),list);
  box.append(details);
 }
}
function systemReports(p){return componentReports(p,["heating","hot_water","electrical","roof_windows","plumbing_structure"]);}
const ROOM_CLAIMS={kitchen:"Kitchen",bathroom:"Bathroom",floors_walls:"Floors and walls"};
function roomReports(p){return componentReports(p,Object.keys(ROOM_CLAIMS));}
function roomDetails(box,p){
 const claims=roomReports(p);
 if(!claims.length)return;
 const details=node("details","system-claims room-claims"),list=node("ul");
 details.append(node("summary","","What the listing says about the rooms"));
 for(const report of claims){
  const item=node("li",report.warning?"check-warn":"");
  item.append(node("strong","",report.label+" · "),node("span","",report.text+" "),reviewLink(report.source,"Reviewed "+fmtDate(report.date)));
  list.append(item);
 }
 details.append(list);box.append(details);
}
function componentReports(p,fields){
 const reports=[],seen=new Set();
 for(const rec of [p.listing_detail_context,p.component_audit]){
  if(!currentDisclosure(p,rec)||typeof rec.source!=="string"||rec.source.length>700||
     !/^https:\/\/[a-z0-9.-]+\/[^\s\\]*$/i.test(rec.source))continue;
  for(const field of fields){
   const claim=rec.components?.[field];
   if(typeof claim!=="string"||!claim.trim()||seen.has(field+"|"+claim.trim()))continue;
   const label=ROOM_CLAIMS[field]||(field==="plumbing_structure"?"Plumbing or structure":CONDITION_PARTS[field+"_condition"]);
   reports.push({field,label,text:claim.trim(),date:rec.observed_on,source:rec.source,warning:/^caution:/i.test(claim.trim())});
   seen.add(field+"|"+claim.trim());
  }
 }
 return reports;
}
const FOLLOW_UP={
 washington_resale:"Can you confirm the pet policy in writing and provide invoices, permits and final sign-offs for work since the July 2026 sale?",
 washington_deck:"Are pets or gas grills allowed under the current rules for this unit and its top-floor deck?",
 washington_balcony:"Can you confirm the current pet policy and permitted uses of the balcony?",
 outlet_covers:"Can you confirm whether outlet covers are in place and send a current photo?",
 seller_credit:"Is the $10,000 credit still offered, what can it cover, and can you share the terms in writing?",
 seller_license:"Have the sellers received the license to sell, and could that affect the closing date?",
 exterior_material:"Which siding contains or may contain asbestos, and can you share any testing, inspection and repair records?",
 electrical_conflict:"Can you confirm the electrical service rating and share a photo of the main panel label?",
 as_is:"Which known issues or nonworking appliances are included in the as-is sale?",
 bed_count:"How many legal bedrooms are there, and can you share permits or other records confirming the count?",
 title_rights:"What form of ownership is offered, and which areas does the deed reserve for this unit’s exclusive use?",
 rental_ad:"Has anyone signed a lease, and can you confirm the unit will be vacant at closing?",
 sale_contingency:"Is the sale still contingent on the seller finding replacement housing, and what deadlines apply?",
 bath_count:"Does the unit have a half bath in addition to the full bath?",
 cooking_conflict:"Is the installed stove gas or electric?",
 historical_flood:"Can you share the current flood determination and any flood insurance requirements?",
 complex_flood:"Has flooding affected this building, the unit or its access routes?",
 parcel_flood:"Can you share a building-specific flood determination and any insurance requirements?",
 wall_opening:"Can you explain the wall opening in the gallery, confirm whether any work remains and send a current photo?",
 prior_assessment:"Can you share the assessment notice, current ledger and written payoff for the previously listed $38,000 assessment, including who pays any balance?",
 septic_dates:"Can you share the 2024 septic approvals, confirm the scope of the 2025 work and provide the final declaration and maintenance records?",
 workshop_ceiling:"Can you send a current close-up of the workshop ceiling opening and describe any related work?",
 carpet_shading:"Can you send a current daylight photo of the bedroom carpet near the closet?",
 other_assessments:"Can you confirm this unit’s assessment balance and any upcoming projects?",
 septic_assessment:"Does this unit have a septic assessment or outstanding balance?",
 common_heat_outage:"Can you provide the records for boiler/hot-water repairs after January 2026, any remaining charges, and the plan for another outage?",
 sewer_conflict:"Does this unit use public sewer or the trust’s treatment plant? Can I see the latest repair account report for permit 259-6?",
 shared_treatment:"Can I see the shared wastewater system’s service records, reserve balance and planned repairs?",
 private_sewer:"Who maintains the private sewer system, and when was it last inspected?",
 water_order:"Which water system serves this unit, and are any follow-up records available for the administrative order?"
};
const PERMIT_SCOPE={
 kitchen_finishes:"kitchen cabinets and tile floor",roof_scope:"roof replacement, possibly shared",
 electric:"electrical work",plumbing:"plumbing",gas_pipe:"gas piping",deck:"deck work",
 furnace:"gas furnace replacement",bath_valve:"tub and shower valve and drain"
};
function permitWork(p){
 const s=currentScreen(p),rows=s?.issued_work;
 if(!Array.isArray(rows)||!rows.length||rows.length>5||!retainedReview(s,scan)||s.later_availability||
    p.historical||p.availability_note||p.status!=="Reported active"||p.link_kind!=="Matched listing"||
    s.condition_check?.matched_asking_price!==p.price)return "";
 const items=[];
 for(const x of rows){
  if(!x||Object.keys(x).length!==2||typeof x.scope!=="string"||!Object.hasOwn(PERMIT_SCOPE,x.scope)||
     !Number.isInteger(x.year)||x.year<1900||x.year>Number(scan.slice(0,4)))return "";
  const label=PERMIT_SCOPE[x.scope]+" ("+x.year+")";
  if(items.includes(label))return "";
  items.push(label);
 }
 return items.join(", ");
}
function sellerHistory(f){
 return typeof f.basis==="string"&&f.basis.startsWith("Exact-unit September 2026 owner advertisement");
}
function conditionQuestions(p,check){
 // Share only property identification and controlled questions, never votes,
 // price limits, scores, source notes or privately entered feedback.
 const lines=["Questions about "+p.address+", "+p.town+", "+p.state];
 const ask=q=>lines.push("• "+q);
 if(check.pending){
  ask("Is this exact unit still available for sale and showings?");
  return lines.join("\n");
 }
 if(essentialRepair(p))ask("Which essential repairs are outstanding? Can you provide the inspection report, estimates and receipts for completed work?");
 for(const key of check.alerts)if(Object.hasOwn(FOLLOW_UP,key))ask(FOLLOW_UP[key]);
 if(check.alerts.some(key=>Object.hasOwn(WASHINGTON_MATCH,key)))
  ask("Can you provide the current condo rules, including in-unit laundry and who pays for window, slider and wall AC repairs?");
 const work=permitWork(p);
 if(work)ask("Can you share the final inspections or closeout records for the permitted work covering "+work+"?");
 if(check.factors.get("electrical_condition")?.basis?.startsWith("Prior exact-unit listing for the "))
  ask("Can you share the scope and date of the previous electrical work and any final inspection records?");
 if(check.factors.get("roof_windows_condition")?.basis.startsWith("Listing for a different unit sold "))
  ask("Did the roof or window project cover this unit, and can you share the completion records, warranties and any remaining charges?");
 if([...check.factors.values()].some(sellerHistory))
  ask("Can you document when the furnace, water heater and windows were replaced, provide service records and share any warranties?");
 const kitchen=kitchenDisplay(p,scan);
 if(kitchen?.conflict)ask("The listing and floor plan give different kitchen sizes. Can you confirm the measurements and clear width between counters?");
 else if(kitchen?.combined)ask("What are the kitchen dimensions without the dining area, including the clear width between counters?");
 else if(!kitchen?.dimensions_ft)ask("Can you share the kitchen dimensions, usable counter length and clear width between counters?");
 else if(kitchen.status==="compact_review")ask("How much usable counter space and clear walking space does the kitchen have?");
 if(repairDisclosure(p))ask("What is the deck, patio and road fee, and can you document the seller’s payment and any remaining balance?");
 const needed=Object.keys(ROOM_NAMES).filter(k=>!check.rooms.some(r=>r.room===k&&!r.partial&&!r.display_only&&(!check.mixed||r.method==="before")));
 if(needed.length)ask("Can you share current, unstaged photos of these rooms in this unit — "+needed.map(k=>ROOM_NAMES[k].toLowerCase()).join(", ")+"?");
 if(check.notes){
  const topics={living_ceiling:"patches on the living room ceiling",bedroom_ceiling:"bedroom ceiling finish",heating_cabinet:"discoloration on the heating cabinet",panel_cover:"spotting on the electrical panel cover"};
  for(const [key,frames] of check.notes.entries)ask("Can you clarify the "+topics[key]+" in "+(frames.length===1?"photo ":"photos ")+frames.join(", ")+" and whether repairs were made?");
 }
 else{
  const concerns=check.rooms.filter(r=>!r.partial&&!r.display_only&&["repair_concern","cosmetic_wear"].includes(r.appearance));
  if(concerns.length)ask("Is any work needed in the "+concerns.map(r=>ROOM_NAMES[r.room].toLowerCase()).join(" or ")+"?");
 }
 if(roomReports(p).some(r=>r.field==="floors_walls"&&r.text==="Some flooring updated; carpet replacement suggested"))
  ask("Which rooms still need new carpet, and is there a replacement quote?");
 if(check.rooms.some(r=>r.room==="bathroom"&&r.partial))
  ask("Can you send a full bathroom photo showing the fixtures, floor and tub or shower?");
 const reports=systemReports(p);
 if(reports.some(r=>r.field==="electrical"&&r.text==="Caution: fuse panel disclosed; electrician review"))
  ask("Is the fuse panel still installed, and can you share an electrician’s assessment or an upgrade estimate?");
 if(reports.some(r=>r.field==="roof_windows"&&r.text==="Caution: association roof replaced in 2006; verify capital plan"))
  ask("What does the latest reserve study say about the roof’s remaining life and funds for replacement?");
 // A seller description alone does not verify equipment history.
 if(check.years.heating&&check.years.hot_water)
  ask("Can you share invoices for the reported "+check.years.heating+" heating system and "+check.years.hot_water+" water heater, along with service records?");
 else if(check.years.heating)
  ask("Can you confirm the reported "+check.years.heating+" heating installation, provide the water heater installation date and share service records for both?");
 else if(check.years.hot_water)
  ask("Can you confirm the reported "+check.years.hot_water+" water heater installation, provide the heating system installation date and share service records for both?");
 else if(![...check.factors.values()].some(sellerHistory))
  ask("Can you share installation dates and service records for the heating system and water heater?");
 if(tourInfo(p)?.topic==="verify_hvac_and_photos")ask("Can you share the invoice and warranty for the heating and cooling replacement?");
 if(p.type!=="House"&&!repairDisclosure(p)&&!check.alerts.some(k=>k.endsWith("assessment")||k.endsWith("assessments")))
  ask("Are there planned shared repairs, special assessments or outstanding fees for this unit?");
 ask("Are any repairs, leaks or equipment problems still unresolved?");
 return lines.join("\n");
}
function questionControl(p,check){
 const group=node("div","condition-questions"),text=conditionQuestions(p,check);
 const message=node("span","seen");message.setAttribute("role","status");
 const area=node("textarea");area.hidden=true;area.readOnly=true;area.rows=6;
 area.setAttribute("aria-label","Questions for "+p.address);
 const copy=action("Copy questions for the agent","secondary",async()=>{
  try{
   await navigator.clipboard.writeText(text);
   area.hidden=true;message.textContent="Copied. Nothing was sent.";
  }catch{
   area.hidden=false;area.value=text;area.focus();area.select();
   message.textContent="Select and copy these questions.";
  }
 });
 group.append(copy,message,area);return group;
}
function conditionCard(p){
 const check=conditionCheck(p,scan);
 if(!check)return null;
 const {rooms,factors,caution,mixed,pending}=check;
 const box=node("details","condition-panel"),picked=myCondition(p,conditionVotes,scan);
 const previous=!picked&&matchingAssessment(p,conditionVotes,scan);
 const summary=node("summary"),count=check.usable;
 const result=visibleCondition(p,check);
 summary.append(node("strong","","Condition check"),node("span",result.key==="maintained"?"":"check-warn",result.label+" · "+count+"/4 room types"));
 const reminder=previous?node("p","check-warn","Earlier pick: "+CONDITION_OPTIONS[previous.verdict]+". "+(previous.evidence?"Condition evidence changed.":"This pick predates evidence tracking.")+" Review and choose again."):null;
 const changed=previous?node("span","check-warn","Recheck my pick"):null;
 if(essentialRepair(p))summary.append(node("span","check-warn","Essential repair reported"));
 if(previous)summary.append(changed);
 box.append(summary);
 if(previous)box.append(reminder);
 const later=p.current_screen.later_availability;
 if(pending){
  if(later?.status==="reported_pending")box.append(node("p","check-warn","Offer reported accepted. Confirm whether backup offers are welcome before arranging a tour."));
  else if(later?.status==="availability_disputed"&&later.broker_unavailable_on==="2026-12-31"&&
      later.observed_on==="2026-12-30"&&p.id==="b55b39b0664e3289"&&p.price===305000&&p.sqft===1058&&
      p.address==="16 Hammond Rd #1"&&p.town==="Milford"&&p.state==="NH"&&
      p.url==="https://laerrealty.rewsllc.com/nh-real-estate/milford/16-hammond-road-1-mls-5117479"&&
      later.corroboration==="https://www.movoto.com/milford-nh/16-hammond-rd-apt-1-milford-nh-03055-890_5037535/"&&
      p.current_screen.as_of>=later.broker_unavailable_on&&p.current_screen.as_of<="2027-01-29"){
   const warning=node("p","check-warn","The broker marked this unit unavailable. Movoto also showed it off market on "+fmtDate(later.broker_unavailable_on)+". No sale confirmed. ");
   warning.append(reviewLink(later.corroboration,"Check listing status"));box.append(warning);
  }else box.append(node("p","check-warn","Confirm that this unit is still for sale before relying on these photos."));
 }
 if(pending&&later?.status==="reported_pending"&&p.current_screen.condition_check.prior_parcel_caution===true&&
    conditionDay(later.observed_on)&&later.observed_on<=scan&&
    Date.parse(p.current_screen.as_of)-Date.parse(later.observed_on)<=30*86400000)
  box.append(node("p","check-warn","If this home becomes available, check flood exposure. An earlier map flagged the parcel. Confirm the building location and insurance requirements separately."));
 if(retainedReview(p.current_screen,scan))box.append(node("p","seen","Same listing and asking price. Unit evidence reviewed "+fmtDate(p.current_screen.unit_reviewed_on)+"."));
 const list=node("ul"),links=p.current_screen.review_links||{};
 let numbered=false;
 for(const [key,label] of Object.entries(ROOM_NAMES)){
  const r=rooms.find(r=>r.room===key);
  const item=node("li",r&&["cosmetic_wear","repair_concern"].includes(r.appearance)?"check-warn":"",
    label+" — "+(r?ROOM_LOOK[r.appearance]+(r.partial?" in a partial view":"")+" · "+ROOM_METHOD[r.method]+" · "+fmtDate(r.observed_on)+(r.display_only?" · Caption conflict, excluded from scoring":"") :"No eligible photo"));
  const ref=r&&reviewPage(links[key],r.method);
  if(ref){
   const nums=ref.nums;
   const txt=!nums?"Gallery":r.method==="paired"?"Less furnished #"+nums[0]+" · Alternate #"+nums[1]:
      (nums.length===1?"Photo ":"Photos ")+nums.join(", ");
   const a=reviewLink(ref.url,txt);
   a.setAttribute("aria-label",label+" · "+txt+" · Open reviewed listing");
   const line=node("div");line.append(a);item.append(line);
   numbered=numbered||!!nums;
  }
  list.append(item);
 }
 if(check.unresolved)box.append(node("p","check-warn","Staging or conflicting views. Reviewed all "+check.unresolved+" photos. No reliable before view. Photos excluded from scoring. Ask for current, unstaged photos."));
 else if(mixed)box.append(node("p","check-warn","Staging or conflicting views. Only identified before photos or matched less-furnished views are shown. Dates and actual state need confirmation."));
 const flooring=rooms.filter(r=>r.flooring_differs).map(r=>ROOM_NAMES[r.room].toLowerCase());
 if(flooring.length)box.append(node("p","check-warn","Flooring differs between photos of the "+flooring.join(" and ")+". Confirm which floor is there before budgeting."));
 box.append(list);
 roomDetails(box,p);
 const original=check.unresolved&&reviewPage(links.unresolved,"unresolved");
 if(original)box.append(reviewLink(original.url,"Open reviewed gallery"));
 if(numbered&&!check.notes)box.append(node("p","seen","Photo order can change after review."));
 if(check.notes){
  const link=node("a","kitchen-source","Review all "+check.notes.count+" listing photos ↗");
  link.href=check.notes.source;link.target="_blank";link.rel="noopener noreferrer";
  const cues=node("ul");
  for(const [topic,frames] of check.notes.entries)cues.append(node("li","check-warn",(frames.length>1?"Photos ":"Photo ")+frames.join(", ")+" · "+PHOTO_TOPICS[topic]));
  box.append(link,cues,node("p","seen","Photo numbers follow the gallery at review. Verify the cause and repair scope in person."));
 }
 if(check.alerts.some(key=>Object.hasOwn(WASHINGTON_MATCH,key))){
  const rules=node("p","check-warn","Archived rules assigned window, sliding door and wall AC repairs to owners and prohibited in-unit laundry. Confirm current terms. ");
  rules.append(reviewLink(WASHINGTON_RULES,"Archived condo rules"));
  box.append(rules);
 }
 const flagged=[...factors.values()].filter(f=>f.id!=="association_structural"&&f.rating<=45).map(f=>CONDITION_PARTS[f.id]);
 if(flagged.length)box.append(node("p","check-warn","Check in person — "+flagged.join(", ")+". See the scoring details for the source and scope."));
 if(repairDisclosure(p))box.append(node("p","check-warn","The seller says they’ll pay the deck, patio and road repair fee at closing. Confirm the amount and get proof of payment."));
 const historical=[...factors.values()].filter(f=>/^Prior exact-unit listing for the \d{4}-\d{2}-\d{2} sale reported /.test(f.basis));
 for(const f of historical)box.append(node("p","check-warn",CONDITION_PARTS[f.id]+" — "+f.basis));
 const work=permitWork(p);
 if(work)box.append(node("p","seen","Town permit records cover "+work+". Completion and final inspections are unconfirmed. No score credit."));
 if([...factors.values()].some(sellerHistory))
  box.append(node("p","seen","A September 2026 owner ad reported a newer furnace and water heater and new windows. Dates and current condition are unconfirmed."));
 systemDetails(box,p,factors,check.years);
 box.append(questionControl(p,check));
 box.append(node("p","seen","Photos show visible finishes only. Confirm equipment operation, hidden damage and any shared repairs in person and with records."));
 const label=node("label","condition-label","My assessment"),select=node("select");select.setAttribute("aria-label","My condition assessment for "+p.address);
 for(const [v,txt] of Object.entries({"":"No assessment",...CONDITION_OPTIONS})){const option=node("option","",txt);option.value=v;select.append(option);}
 select.value=picked||"";
 select.addEventListener("change",()=>{
  const entry=conditionDecision(p,select.value,scan);
  if(entry)conditionVotes.set(p.id,entry);else if(!select.value)conditionVotes.delete(p.id);else return;
  if(reminder){reminder.hidden=true;changed.hidden=true;}
  const saved=persist(CONDITION_KEY,JSON.stringify([...conditionVotes.values()]));
  el("notice").textContent=saved?"Assessment updated on this device.":"Assessment applies to this session.";
  if(el("condition-filter").value)render();
 });
 label.append(select);box.append(label,node("p","seen","Private to this device and listing snapshot. Your assessment leaves scores and eligibility unchanged."));
 return box;
}

function visualReviewCard(p){
 const v=p.visual_review;if(!v)return null;
 const box=node("div","kitchen-card");box.append(node("strong","",currentScreen(p)?.condition_check?"Earlier visual audit · original review only":"Visual condition audit"));
 const names={kitchen:"Kitchen",bathroom:"Bathroom",living:"Living area",bedroom:"Bedroom"},appearance={updated_appearing:"Updated-looking",maintained_appearing:"Maintained-looking",cosmetic_wear:"Cosmetic wear",visible_disrepair:"Visible disrepair",unfinished:"Unfinished"};
 if(v.after_snapshot)box.append(node("p","seen","Reviewed "+v.reviewed_on+" after the inventory snapshot; matched the active listing and asking price. Context only, not proof as of the snapshot."));
 box.append(node("p","seen",v.photos_viewed+" listing images viewed · "+(v.pixel_room_types?.length||0)+"/4 interior room types pictured · "+v.visual_coverage+"% eligible for conditional appearance rubric"));
 for(const r of v.rooms||[])box.append(node("p","",names[r.room]+": "+appearance[r.appearance]+(r.staging==="unknown"?" · staging unverified":"")+(r.furnishings==="not_visible"?" · no furnishings visible":"")));
 if(v.photos_viewed)box.append(node("p","seen",(v.current_state_coverage||0)+"% explicitly identified as current / before imagery; even identified images are not an inspection."));
 if(v.paired_baseline_coverage){const sparse=(v.paired_baseline_rooms||[]).some(r=>r.baseline_furnishings==="main_furnishings_absent");box.append(node("p","association-warning",sparse?"Same-room views with different main furnishings: use the less-furnished alternatives as a conservative viewing baseline, not source-confirmed current photos or proof of AI alteration.":"Furnished and empty same-room views: use the empty alternatives as a conservative viewing baseline, not source-confirmed current photos or proof of AI alteration."));
 for(const r of v.paired_baseline_rooms||[])box.append(node("p","",names[r.room]+": "+appearance[r.appearance]+(r.baseline_furnishings==="main_furnishings_absent"?" · less-furnished alternative":" · empty alternative")));
 box.append(node("p","seen",v.paired_baseline_coverage+"% of the room-weighted rubric has paired conservative alternatives; no current-state or purchase-score credit."));}
 if(v.exterior_viewed)box.append(node("p","seen",v.exterior_viewed+" exterior photo"+(v.exterior_viewed===1?"":"s")+" — no interior credit"));
 if(v.mixed_presentation){box.append(node("p","seen","Only source- or owner-identified current-state / before photos enter the appearance rubric. "+(v.excluded_staged||0)+" after / alternate or altered frames and "+(v.excluded_unclassified||0)+" unclassified viewed photos excluded."));if(v.caption_only)box.append(node("p","seen","Some source captions were available, but captions alone do not establish condition."));if(v.visual_coverage===0)box.append(node("p","association-warning","Current-state image evidence not verified; no visual score."));}
 else if(v.caption_conflict)box.append(node("p","association-warning","Gallery captions describe worn and updated-looking presentations. Actual unit and staging need verification."));
 else if(v.caption_only)box.append(node("p","seen","Source captions only; image pixels not accessible."));
 if(v.visible_concerns?.length)box.append(node("p","association-warning","Visible concern: "+v.visible_concerns.map(s=>s.replaceAll("_"," ")).join(", ")));
 if(v.appearance_range)box.append(node("p","seen","Conditional appearance range "+v.appearance_range.join("–")+"/100; not a condition or purchase score."));
 box.append(node("p","seen","Review date is not the photo capture date. Photos cannot establish system function, hidden damage or structural condition. No purchase score points awarded."));
 const a=node("a","kitchen-source","Review source gallery ↗");a.href=v.source;a.target="_blank";a.rel="noopener noreferrer";box.append(a);return box;
}
const evidenceNames={listing_link:"Matched listing",status_price:"Dated status / price",kitchen_layout:"Kitchen dimensions and layout",condition_components:"Eight component claims",current_state_photos:"Current/before interior photos",tax_claim:"Listing tax and year",heat_fuel:"Heating fuel",hoa_fee:"Sourced HOA fee",heat_included:"Heat included",closed_comps:"Comparable sale sample",parcel:"Assessor parcel context",school_context:"Official district context",cooking:"Cooking appliance",outdoor:"Outdoor space",theater:"Potential theater room",association_docs:"Association documents",inspection:"Physical inspection",qualified_valuation:"Validated valuation"};
const evidenceLabels={documented:"Documented",partial:"Partial",missing:"Unknown",external:"Requires external verification",not_applicable:"Not applicable"};
function evidenceCard(p){
 const a=p.evidence_audit;if(!a)return null;
 const names=Object.keys(evidenceNames).filter(k=>a[k]&&a[k]!=="not_applicable");
 const n=names.filter(k=>a[k]==="documented").length;
 const box=node("details","score-evidence");
 box.append(node("summary","",n+"/"+names.length+" evidence categories documented"));
 for(const k of names)box.append(node("p","",evidenceNames[k]+": "+evidenceLabels[a[k]]));
 box.append(node("p","seen","Coverage is not a property score. Listing claims, sample comps and district data are not independent inspections, appraisals or school assignments."));
 return box;
}
function tourPreview(p){
 const box=node("div","tour-preview"),x=tourInfo(p),m=monthlyBase(p,scan);
 if(m){
  box.append(node("strong","subtotal",cash(m.total)+"/mo · HOA + property tax"),
             node("div","seen",cash(p.hoa)+" dues + "+cash(m.tax)+" tax ("+m.year+"). Other ownership costs excluded."));
 }else if(currentScreen(p)&&!p.historical){
  const own=p.ownership_later_evidence||p.ownership_evidence;
  if(Number.isFinite(own?.alternate_fee_claim)&&Number.isFinite(p.hoa)&&Math.abs(own.alternate_fee_claim-p.hoa)>=1)
    box.append(node("strong","association-warning","Verify dues · "+cash(p.hoa)+" vs "+cash(own.alternate_fee_claim)+"/mo reported"));
  else{
   const detail=monthlyEvidence(p,scan);
   if(detail.state==="fee_conflict")box.append(node("div","association-warning","Dues or additional charges disagree. Confirm association costs; subtotal withheld."));
   else if(detail.state==="tax_conflict")box.append(node("div","association-warning","Tax claims disagree or are anomalous. Confirm the current tax bill; subtotal withheld."));
   else if(detail.state==="partial"&&(detail.dues!=null||detail.tax!=null)){
    const parts=[];
    if(detail.dues!=null)parts.push(cash(detail.dues)+"/mo dues corroborated");
    if(detail.tax!=null)parts.push(cash(detail.tax)+"/mo reported tax ("+detail.year+(detail.older?", reviewed "+fmtDate(detail.observed):"")+")");
    const check=detail.dues==null?"Confirm dues.":detail.tax==null?"Confirm the current tax bill.":"Confirm both against current bills.";
    box.append(node("div","seen",parts.join(" · ")+". Subtotal withheld. "+check));
   }else box.append(node("div","seen",p.type==="House"?"Check taxes and any shared costs separately.":"HOA + tax subtotal unavailable. Verify both amounts."));
  }
 }
 if(x){
  const check=node("p","tour-check");check.append(node("strong","","Before touring · "),node("span","",TOUR_TOPICS[x.topic]));
  const a=node("a","kitchen-source","Advertised at this price on "+fmtDate(x.observed_on)+" ↗");
  a.href=x.source;a.target="_blank";a.rel="noopener noreferrer";
  box.append(check,a,node("div","seen","Source updated "+fmtDate(x.source_date)+". Confirm showings."));
 }
 const alerts=conditionAlerts(p,scan);
 const caution=currentDisclosure(p,p.component_audit)&&p.component_audit.caution;
 if(caution&&(!x||caution!==TOUR_TOPICS[x.topic])&&!alerts.some(k=>k==="bed_count"||k==="sale_contingency"))
  box.append(node("p","tour-check",caution));
 for(const key of alerts){
  if(key==="as_is"&&x?.topic==="as_is")continue;
  const warning=node("p","association-warning",CONDITION_ALERTS[key]);
  if(key==="washington_resale")warning.append(reviewLink("https://www.homes.com/property/90-washington-park-dr-andover-ma-unit-1/hx67n2djsnsx8/"," Listing and sale history"));
  if(key==="washington_deck")warning.append(reviewLink("https://jacobrealty.com/andover-ma/andover-73601397/"," Unit listing"));
  if(key==="seller_credit")warning.append(reviewLink(p.url," Credit terms"));
  if(key==="outlet_covers")warning.append(reviewLink(p.visual_review.source," Listing photos"));
  if(key==="seller_license"&&p.id==="e295ab672e511463"&&p.price===374900)
   warning.append(reviewLink("https://bmnboston.com/property/73598783/"," Seller disclosures"));
  if(key==="exterior_material"&&p.id==="a427218e2462277a"&&p.price===395900)
   warning.append(reviewLink("https://www.equinehomes.com/listing/5114136/217-south-street-milford-nh-03055/"," Listing construction details"));
  warning.setAttribute("data-condition-alert",key);box.append(warning);
 }
 const fee=repairDisclosure(p);
 if(fee){
  const warning=node("p","association-warning","Seller says they will pay the deck, patio and road fee at closing. Verify the balance and ask for proof of payment. ");
  if(typeof fee==="string"&&/^https:\/\//.test(fee)){
   const a=node("a","kitchen-source","Seller disclosure ↗");a.href=fee;a.target="_blank";a.rel="noopener noreferrer";warning.append(a);
  }
  box.append(warning);
 }
 return box;
}

function renderComparison(items){
 const root=el("comparison"),head=el("comparison-title"),body=el("comparison-list");
 if(!root||!body||!head)return;
 const visible=items.filter(p=>currentScreen(p)&&!p.historical);
 root.hidden=!["all","shortlist","saved"].includes(view)||visible.length<2;
 body.replaceChildren();
 if(root.hidden)return;
 const covered=visible.filter(p=>currentScreen(p).modeled_weight>=80).length;
 head.textContent="Compare "+visible.length+" scored homes · "+covered+" with 80%+ evidence";
 const row=(parent,values,heading=false)=>{
   const line=node("tr");
   for(const value of values){const cell=node(heading?"th":"td");if(heading)cell.setAttribute("scope","col");if(typeof value==="string")cell.textContent=value;else cell.append(value);line.append(cell);}
   parent.append(line);
 };
 const table=node("table","compare-table"),thead=node("thead"),tbody=node("tbody");
 row(thead,["Home","Ask","HOA + tax /mo","Garden fit"],true);
 for(const p of visible){
  const m=monthlyBase(p,scan),s=currentScreen(p),k=kitchenDisplay(p,scan);
  const link=node("a","compare-link",p.address);link.href="#home-"+p.id;
  const name=node("div");name.append(link,node("div","seen",p.town+" · "+kitchenCaption(k,true)));
  if(s.later_availability||p.availability_note||p.availability_review?.latest?.provider_agrees===false)name.append(node("div","association-warning","Check status"));
  const g=gardenPriorityFit(p,scan);
  row(tbody,[name,cash(p.price),m?cash(m.total):"Verify",g?g.score.toFixed(1):"Not ranked"]);
 }
 table.append(thead,tbody);
 body.append(node("p","seen","Tap an address for details. Monthly figures include only reported HOA dues and property tax. Verify means the pair is incomplete or disputed. Financing, insurance, upkeep and utilities are separate."),table);
}

function saleHighlight(p,asOf){
 const s=currentScreen(p),x=s?.sale_comparison;
 if(!x||p.historical||p.status!=="Reported active"||hasPurchaseTerms(p)||s.later_availability||
    !conditionDay(asOf)||s.inventory_as_of!==asOf||!conditionDay(s.as_of)||s.as_of<asOf||
    s.condition_check?.matched_asking_price!==p.price||x.matched_asking_price!==p.price||x.sqft!==p.sqft||
    ![x.matched_asking_price,x.sqft,x.median_ppsf].every(v=>Number.isFinite(v)&&v>0)||
    !Number.isInteger(x.count)||x.count<3||x.count>6||!["close","broader"].includes(x.scope)||
    !Number.isFinite(x.spread_pct)||x.spread_pct<0||!Number.isFinite(x.ask_vs_median_ppsf_pct)||
    !Array.isArray(s.factors)||s.condition_alerts?.includes?.("bed_count"))return null;
 const factors=s.factors.filter(f=>f?.id==="closed_sale_context"),f=factors[0];
 const broad=x.scope==="broader",pct=(p.price/p.sqft/x.median_ppsf-1)*100;
 if(factors.length!==1||f.kind!=="estimated"||!Number.isFinite(f.rating)||
    Math.abs(x.ask_vs_median_ppsf_pct-pct)>.011||Math.abs(f.rating-Math.min(100,Math.max(0,50-2.5*pct)))>.02||
    !String(f.basis).startsWith((broad?"Broader":"Current")+" same-town/type listing-reported sale context: "+x.count+" distinct ")||
    (broad?![6,7.5].includes(f.weight):![10,15].includes(f.weight))||
    x.spread_pct>(broad?(f.weight===6?45:35):(f.weight===10?65:35)))return null;
 const project=f.basis.includes("Same development, year, MLS size and room counts.")&&
    !broad&&x.count===3&&p.id==="5beec596e1dc4079";
 const studio=p.listing_detail_context?.cautions?.includes?.("studio_partition_not_separate_bedroom");
 return cash(p.price/p.sqft)+" ask vs "+cash(x.median_ppsf)+" median per sq ft · "+x.count+(broad?" broader":" close")+
   " matches · "+x.spread_pct.toFixed(1)+"% spread · unadjusted"+
   (project?" · Same complex, all top floor. Verify one bath count.":"")+(studio?" · studio layout, verify bedroom count":"");
}

function researchHighlights(p){
 const list=node("ul","property-highlights research-highlights");
 const add=(label,value)=>{if(!value)return;const li=node("li");li.append(node("strong","",label+": "),node("span","",value));list.append(li);};
 const k=kitchenDisplay(p,scan);
 add("Kitchen",kitchenCaption(k));
 const n=p.negotiation_context;
 if(n)add("Negotiation",[Number.isFinite(n.elapsed_days)?n.elapsed_days+" calendar days since listed":null,Number.isFinite(n.cut_count)?n.cut_count+" price cut"+(n.cut_count===1?"":"s"):null,n.cut_pct?n.cut_pct+"% net reduction":null,n.required_cut?cash(n.required_cut)+" cut needed to meet ceiling":null].filter(Boolean).join(" · "));
 const cp=p.comp_review,sale=saleHighlight(p,scan);
 if(sale)add("Sales used in score",sale);
 else if(cp?.count&&(!p.current_screen||(!p.current_screen.later_availability&&p.current_screen.inventory_as_of===scan&&
   p.current_screen.condition_check?.matched_asking_price===p.price&&p.current_screen.factors?.some?.(f=>f?.id==="closed_sale_context"&&f.basis?.startsWith?.("Earlier size/form-matched")))))add("Snapshot sales",cp.count+" matched sales"+(Number.isFinite(cp.ask_vs_median_ppsf_pct)?" · ask "+(cp.ask_vs_median_ppsf_pct>0?"+":"")+cp.ask_vs_median_ppsf_pct+"% vs sample $/sqft (unadjusted)":""));
 const h=p.heating_context;
 if(h)add("Heat / tax",[h.heat?h.heat.replaceAll("_"," "):"Heat unknown",h.heat_included===true?"heat included in HOA":h.heat_included===false?"heat not listed as included":null,Number.isFinite(h.annual_tax)?cash(h.annual_tax/12)+"/mo tax ("+h.tax_year+")":null].filter(Boolean).join(" · "));
 const sc=p.school_context;if(sc)add("Schools",sc.district+" · "+sc.rate+"% graduation ("+sc.year+")");
 const cur=currentScreen(p),ctx=cur||p.score_context||p.review_context;
 if(Number.isFinite(ctx?.modeled_weight))add("Score evidence",ctx.modeled_weight.toFixed(1)+"% modeled · not verification");
 if(["conflicting","stale_conflict"].includes(p.ownership_evidence?.fee_state))add("Cost caution","HOA fee discrepancy — verify");
 const own=p.ownership_evidence;
 if(own?.fee_state==="prior_source_differs"&&Number.isFinite(own.alternate_fee_claim))add("Dues","Another listing shows "+cash(own.alternate_fee_claim)+"/mo. Confirm the current amount.");
 if(repairDisclosure(p))add("At closing","Seller reportedly pays the extra deck, patio and road repair fee. Verify payment and any balance.");
 if(p.ownership_evidence?.additional_fee_claims?.length)add("Cost caution","Additional fee claims — verify buyer liability");
 if(p.availability_note)add("Availability",p.availability_note);
 else if(p.availability_review?.latest?.provider_agrees===false)add("Availability","Provider/source discrepancy — verify");
 if(p.listing_detail_context?.cautions?.length)add("Condition","Listing reports "+p.listing_detail_context.cautions.map(x=>x.replaceAll("_"," ")).join("; "));
 return list;
}
// Keep the quick facts in view and the detailed, source-linked research collapsed.
function propertyHighlights(p){
 const list=node("ul","property-highlights");
 const add=(label,value)=>{if(!value)return;const li=node("li");li.append(node("strong","",label+": "),node("span","",value));list.append(li);};
 const k=kitchenDisplay(p,scan),g=gardenPriorityFit(p,scan),m=monthlyBase(p,scan);
 add("Kitchen",kitchenCaption(k,true));
 const scope=laundryTier(p,scan)===0?OUTDOOR_SCOPE[p.buyer_laundry?.outdoor]:null;
 add("Garden",g&&g.points>0?(scope||"Outdoor space reported")+" · "+g.points.toFixed(1)+"/20 potential":scope||"Usability unverified");
 if(m)add("HOA + tax",cash(m.total)+"/mo · partial cost");
 const alerts=conditionAlerts(p,scan),own=p.ownership_evidence,flags=[];
 if(essentialRepair(p))flags.push("essential repair");
 if(alerts.length)flags.push(alerts.length+" listing warning"+(alerts.length===1?"":"s"));
 if(p.availability_note||p.availability_review?.latest?.provider_agrees===false)flags.push("verify availability");
 if(repairDisclosure(p)||own?.additional_fee_claims?.length||["conflicting","stale_conflict","prior_source_differs"].includes(own?.fee_state))flags.push("check charges");
 if(p.association_review)flags.push("HOA documents");
 if(!flags.length&&(tourInfo(p)||p.component_audit?.caution||p.listing_detail_context?.cautions?.length))flags.push("check disclosures");
 if(flags.length)add("Review",flags.join(" · ")+" — details below");
 return list;
}
const complexNames=["Washington Park","Williamsburg I","Curtis Hill","The Courtyard","Berkshire Estates","Aberdeen","Sanford Place Condominium"];
function verifiedComplex(p){
 const s=currentScreen(p);
 if(!s||s.inventory_as_of!==scan||s.later_availability||p.historical||p.availability_note||
   p.availability_review?.latest?.provider_agrees===false||!complexNames.includes(s.complex_name))return null;
 const check=conditionCheck(p,scan);
 return check&&!check.pending?s.complex_name:null;
}
function matchesListing(p,q){
 if(matchesAddress(p,q))return true;
 // Match a complex as a name only. Unit numbers still require the
 // original address and cannot match other buildings in the association.
 if(/[0-9#]/.test(q))return false;
 const name=verifiedComplex(p);
 return !!name&&matchesAddress({address:name,town:p.town,state:p.state},q);
}
function card(p,expandCheck=false){
 const c=node("article","card"),top=node("div","cardtop"),info=node("div"),rejected=feedback.get(p.id);
 c.id="home-"+p.id;
 const complex=verifiedComplex(p);
 info.append(node("div","price",cash(p.price)),node("h2","address",p.address),node("div","town",p.town+", "+p.state+(complex?" · "+complex:"")));
 if(!rejected){const heart=action(saved.has(p.id)?"♥":"♡","save",()=>saveItem(p.id));heart.setAttribute("aria-label",(saved.has(p.id)?"Unsave ":"Save ")+p.address);heart.setAttribute("aria-pressed",String(saved.has(p.id)));top.append(info,heart);}else top.append(info);
 c.append(gallery(p));
 c.append(top);
 if(p.listing_detail_context?.staging_disclosed)c.append(node("p","association-warning","Listing discloses staging. Use identified before views and verify the finishes in person."));
 if(p.visual_review?.mixed_presentation&&!p.listing_detail_context?.staging_disclosed)c.append(node("p","association-warning",p.visual_review.presentation_basis==="visual_pair_review"?"This gallery shows different setups. Use the original views when identified and verify finishes in person.":"Staging or alternate views flagged. Check the original photos for current condition."));
 const facts=node("div","facts"),alerts=conditionAlerts(p,scan);
 for(const f of [p.classification_review?"Condo · townhouse style":p.type,alerts.includes("bed_count")?"Bedroom count disputed":p.listing_detail_context?.cautions?.includes("studio_partition_not_separate_bedroom")?(p.beds!=null?"Provider "+p.beds+" bd; studio partition reported":"Studio-style partition reported"):p.beds!=null?p.beds+" bd":null,alerts.includes("bath_count")?"Bath count disputed":p.baths!=null?p.baths+" ba":null,p.sqft!=null?p.sqft.toLocaleString()+" sqft":null,p.hoa!=null?cash(p.hoa)+"/mo HOA"+(["conflicting","stale_conflict"].includes(p.ownership_evidence?.fee_state)?" (provider; verify)":""):p.type==="Condo"||p.type==="Townhouse"?"HOA unverified":null])if(f)facts.append(node("span","",f));c.append(facts);const panel=conditionCard(p);if(panel)panel.open=expandCheck;const research=node("details","property-research"),body=node("div","research-body");research.append(node("summary","","Costs, listing warnings & research"),body);body.append(tourPreview(p),researchHighlights(p),kitchenCard(p));const vr=visualReviewCard(p);if(vr)body.append(vr);const ec=evidenceCard(p);if(ec)body.append(ec);
 
 const ca=p.component_audit;if(ca){const audit=node("details","score-evidence");audit.append(node("summary","",ca.documented+"/"+ca.total+" condition component groups documented"));const names={kitchen:"Kitchen",bathroom:"Bathroom",floors_walls:"Floors / walls",heating:"Heating",hot_water:"Hot water",electrical:"Electrical",roof_windows:"Roof / windows",plumbing_structure:"Plumbing / structure"};for(const [k,label] of Object.entries(names))audit.append(node("p","",label+": "+(ca.components[k]||"Unknown")));if(ca.after_snapshot)audit.append(node("p","seen","Claim reviewed "+ca.observed_on+" after the inventory snapshot; context only."));if(ca.caution)audit.append(node("p","",ca.caution));audit.append(node("p","seen","Listing claims only; not an inspection or visual assessment."));const a=node("a","kitchen-source","Source disclosure");a.href=ca.source;a.target="_blank";a.rel="noopener noreferrer";audit.append(a);body.append(audit);}
 const ld=p.listing_detail_context;if(ld){
  const box=node("details","score-evidence"),names={kitchen:"Kitchen",bathroom:"Bathroom",floors_walls:"Floors / walls",heating:"Heating",hot_water:"Hot water",electrical:"Electrical",roof_windows:"Roof / windows",plumbing_structure:"Plumbing / structure",cooking:"Cooking",outdoor:"Outdoor space",theater:"Potential theater space"};
  const cautions={seller_reports_deck_road_fee:"Check the repair fee balance and proof of payment at closing.",original_kitchen_baths:"Original kitchen and baths; verify condition and update budget.",carpet_replacement_suggested:"Listing suggests carpet replacement.",as_is_bath_cosmetics:"Sold as-is; listing reports cosmetic bathroom work needed.",staging_disclosed:"Staging disclosed. Ask which views show the current rooms.",lower_level_finish_unclear:"Lower-level completion, legal use and suitability unverified.",title_or_rights_unknown:"Legal ownership and exclusive-use rights unverified.",studio_partition_not_separate_bedroom:"Listing describes studio-style sleeping space separated by a curtain; not a verified enclosed bedroom.",cosmetic_updates_suggested:"Listing suggests cosmetic updating; scope and cost unknown.",partial_renovation_unspecified:"Partial renovation reported; work completed and remaining scope unverified.",unfinished_basement:"Listing describes unfinished basement; not a verified finished theater or habitable room.",sweat_equity_reported:"Older listing describes sweat-equity opportunity; verify condition and update budget."};
  box.append(node("summary","",ld.stale_source?"Older listing details — refresh needed":ld.after_snapshot?"Later listing details":"Dated listing details"));
  if(ld.stale_source){box.append(node("p","association-warning","Source display is older than the current-evidence window. Historical context only — not counted in current condition or lifestyle coverage and not used for scoring."));}
  if(ld.cautions?.length){for(const k of ld.cautions)if(cautions[k])box.append(node("p","association-warning",cautions[k]));}
  for(const [k,value] of Object.entries(ld.components||{}))box.append(node("p","",(names[k]||k)+": "+value));
  if(alerts.includes("cooking_conflict"))box.append(node("p","association-warning",CONDITION_ALERTS.cooking_conflict));
  for(const [k,value] of Object.entries(ld.facts||{}))if(k!=="cooking"||!alerts.includes("cooking_conflict"))box.append(node("p","",(names[k]||k)+": "+value.replaceAll("_"," ")));
  if(ld.note)box.append(node("p","seen",ld.note));
  box.append(node("p","seen","Reviewed "+fmtDate(ld.observed_on)+"; source display date "+fmtDate(ld.source_date)+". Listing claims may inform the current estimate. Confirm room fit and equipment condition in person."));
  const a=node("a","kitchen-source","Dated listing source ↗");a.href=ld.source;a.target="_blank";a.rel="noopener noreferrer";box.append(a);
  if(ld.staging_source&&ld.staging_source!==ld.source){const b=node("a","kitchen-source","Prior staging disclosure ↗");b.href=ld.staging_source;b.target="_blank";b.rel="noopener noreferrer";box.append(b);}
  body.append(box);
 }
 if(p.availability_note)body.append(node("p","association-warning",p.availability_note));
 if(p.availability_review){
  const b=node("div","association");
  for(const [label,v] of [["Latest direct source",p.availability_review.latest],["Snapshot-date source",p.availability_review.snapshot]]){
   if(!v||!Array.isArray(v.source_statuses)||!Array.isArray(v.source_prices))continue;
   b.append(node("p","",label+" · "+fmtDate(v.source_date)+(v.after_snapshot?" (after collection)":"")+": "+v.source_statuses.join(" / ")+" · "+v.source_prices.map(x=>"$"+Number(x).toLocaleString("en-US")).join(" / ")));
   b.append(node("p","seen",!v.provider_match?"No exact active provider row; verify, not a confirmed lead.":v.provider_agrees?"Matches provider status and asking price; not a live guarantee.":"Source and provider disagree; verify before proceeding."));
   for(const url of v.source_urls||[]){
    if(typeof url!=="string"||!url.startsWith("https://"))continue;
    const link=node("a","seen","Direct source ↗");link.href=url;link.target="_blank";link.rel="noopener noreferrer";b.append(link);
   }
  }
  body.append(b);
 }
 const cp=p.condition_proxy;if(cp){const cpd=node("details","score-evidence");cpd.append(node("summary","",cp.weight+" additional condition rubric points modeled"));for(const f of cp.factors)cpd.append(node("p","",f.component.replaceAll("_"," ")+": "+f.points+" / "+f.weight+" points ("+f.code.replaceAll("_"," ")+")"));cpd.append(node("p","seen","Listing-reported scope only; not actual system function or inspection. No shortlist promotion."));body.append(cpd);}
 const le=p.lifestyle_evidence;if(le){const box=node("details","score-evidence");box.append(node("summary","","Lifestyle evidence · "+le.modeled_weight+" additional rubric points modeled"));for(const [k,v] of Object.entries(le.facts))box.append(node("p","",k+": "+v.replaceAll("_"," ")));for(const f of le.factors)box.append(node("p","seen",f.name+": "+f.points+" / "+f.weight+" points"));box.append(node("p","seen","Listing claims, not verified cooking conversion, outdoor rights or theater suitability."));const l=node("a","kitchen-source","Source listing");l.href=le.source;l.target="_blank";l.rel="noopener noreferrer";box.append(l);body.append(box);}
 const cl=p.classification_review;
 if(cl?.parallel_class==="single_family")c.append(node("div","seen","Marketed as both a condo and a house · one unit"));
 if(cl){const box=node("details","score-evidence");box.append(node("summary","","Condo listing · townhouse architecture"));box.append(node("p","seen","Legal ownership, association maintenance duties and title are not verified. Cost scenarios retain the broader townhouse maintenance and insurance ranges."));for(const [name,url] of [["Listing class and style",cl.class_source],["Dated listing",cl.dated_source],...(cl.alternate_source?[["Condo listing",cl.alternate_source]]:[])]){const a=node("a","kitchen-source",name+" ↗");a.href=url;a.target="_blank";a.rel="noopener noreferrer";box.append(a);}body.append(box);}
 const cr=p.comp_review;
 if(cr&&Number.isFinite(cr.count)&&cr.count>0){
   const detail=node("details","score-evidence");detail.append(node("summary","","Original sale sample · "+cr.count+(cr.form_matched?" same-form listing-reported comparison":" listing-reported comparison")+(cr.count===1?"":"s")+(cr.scope==="same_town_form"?" · same town, different street":" · "+cr.same_street+" same street")));
   detail.append(node("p","","Asking $/sq ft "+(cr.ask_vs_median_ppsf_pct>=0?"+":"")+cr.ask_vs_median_ppsf_pct+"% relative to sample median."));
   if(cr.count>=3&&!cr.form_matched)detail.append(node("p","","Size-scaled sample median "+cash(cr.reference_price)+" · observed sample range "+cash(cr.sample_low)+"–"+cash(cr.sample_high)+". This is not a valuation interval."));
   if(cr.form_matched)detail.append(node("p","seen","Architectural form matched; title and association obligations unverified. Context only, not valuation points."));
   else if(cr.proxy_eligible===false)detail.append(node("p","seen",Number.isFinite(cr.spread_pct)&&cr.spread_pct>30?"Sample spread exceeds 30%; insufficient agreement for the valuation screen.":"Sample too small for the strict valuation screen."));
   detail.append(node("p","seen","Supplemental review sample; may differ from the score sample below. Condition, HOA, financing eligibility and transaction terms are not independently adjusted. No additional score points."));
   for(const r of cr.rows||[]){const link=node("a","kitchen-source",r.address+" · "+cash(r.price)+" · "+fmtDate(r.sale_date));link.href=r.source;link.target="_blank";link.rel="noopener noreferrer";const line=node("p","seen");line.append(link);if(r.form_source){const a=node("a","kitchen-source"," · form evidence ↗");a.href=r.form_source;a.target="_blank";a.rel="noopener noreferrer";line.append(a);}detail.append(line);}
   body.append(detail);
 }

 const ns=p.nearby_sales;
 if(ns&&ns.same_street_count>0){
   const detail=node("details","score-evidence");
   detail.append(node("summary","","Nearby closed listings · "+ns.same_street_count+" same-street sales"));
   detail.append(node("p","seen",ns.shape_compatible_count+" match basic size, bed and bath screen. Observed "+fmtDate(ns.observed_on)+(ns.after_snapshot?" (after listing snapshot)":"")+". Not a price estimate or verified condition / transaction qualification."));
   const labels={area_sources_disagree:"area sources disagree",area_differs:"size differs",bedrooms_differ:"bedroom count differs",bathrooms_differ:"bathroom count differs",subject_form_review:"subject architectural form under review"};
   for(const r of ns.rows){const line=node("p","seen"),a=node("a","kitchen-source",r.street+" · "+cash(r.price)+" · "+fmtDate(r.sale_date));a.href=r.source;a.target="_blank";a.rel="noopener noreferrer";line.append(a);detail.append(line);
     const [full,quarter,half]=r.bath_parts;detail.append(node("p","seen",r.sqft.toLocaleString()+" sq ft · "+r.beds+" bed · "+full+" full / "+quarter+" ¾ / "+half+" half bath"+(r.flags.length?" · "+r.flags.map(k=>labels[k]).join("; "):" · basic shape match")));
     if(r.alternate_sqft){const alt=node("a","kitchen-source","Alternate reported area: "+r.alternate_sqft.toLocaleString()+" sq ft");alt.href=r.alternate_source;alt.target="_blank";alt.rel="noopener noreferrer";detail.append(alt);}
   }body.append(detail);
 }
 const nc=p.negotiation_context;
 if(nc){
   const block=node("div","kitchen-card");
   block.append(node("strong","",nc.flags.length?"Negotiation signals":"Listing history"));
   block.append(node("p","",nc.elapsed_days+" calendar days since listed"+(Number.isFinite(nc.cut_count)?" · "+nc.cut_count+" price cuts":" · Price-cut history unavailable")));
   if(Number.isFinite(nc.provider_dom))block.append(node("p","seen","Provider reported "+nc.provider_dom+" days on market."));
   if(Number.isFinite(nc.original_ask))block.append(node("p","",cash(nc.original_ask)+" original asking price · "+nc.cut_pct+"% net reduction"));
   if(nc.watch_tier==="deep_discount_research")block.append(node("strong","","Deep-discount research only — no evidence seller will accept the required reduction."));
   if(nc.watch_tier==="stretch_research")block.append(node("p","seen","Stretch research only — requires substantial negotiation."));
   if(nc.prior_listed)block.append(node("p","seen","Earlier campaign began "+fmtDate(nc.prior_listed)+"; not continuous days on market."));
   if(nc.local_median_dom)block.append(node("p","seen","Local same-type median DOM "+nc.local_median_dom+" days ("+nc.local_sales+" reported sales)."));
   if(nc.comp_count)block.append(node("p","seen","Ask vs screening-model sale sample $/sqft: "+(nc.ask_vs_sample_ppsf_pct>=0?"+":"")+nc.ask_vs_sample_ppsf_pct+"% · "+nc.comp_count+" comps; unadjusted, not fair value."));
   if(nc.required_cut)block.append(node("strong","",cash(nc.required_cut)+" ("+nc.required_cut_pct+"%) reduction needed to meet ceiling — not an offer estimate."));
   if(nc.caution)block.append(node("p","seen",nc.caution));
   block.append(node("p","seen","Signals only; verify availability, condition and comparable sales. Calendar elapsed time may include time off market."));
   const source=node("a","kitchen-source",nc.source_kind==="address_search"?"Find listing to verify ↗":"Listing history source ↗");source.href=nc.source;source.target="_blank";source.rel="noopener noreferrer";block.append(source);body.append(block);
 }

 const lf=p.listing_features;
 if(lf){const box=node("div","kitchen-card"),kind={assigned:"assigned",common:"common/shared",deeded:"deeded",open:"open",off_street:"off-street"},pets={allowed:"Pets reportedly allowed",restricted:"Pets subject to restrictions",prohibited:"No pets reported"};box.append(node("strong","","Parking and pet policy"));if(Number.isInteger(lf.parking_spaces))box.append(node("p","",lf.parking_spaces+" "+(kind[lf.parking_type]||"reported")+" parking space"+(lf.parking_spaces===1?"":"s")));if(pets[lf.pet_policy])box.append(node("p",lf.pet_policy==="prohibited"?"association-warning":"",pets[lf.pet_policy]));else box.append(node("p","seen","Pet policy unknown"));box.append(node("p","seen","Listing claims; verify actual parking rights and current association rules."));const link=node("a","kitchen-source","Listing facts source");link.href=lf.source;link.target="_blank";link.rel="noopener noreferrer";box.append(link);body.append(box);}
 const ac=p.assessor_context;
 if(ac&&Number.isInteger(ac.fiscal_year)&&Number.isFinite(ac.assessed_value)){
   const box=node("div","kitchen-card");box.append(node("strong","","Municipal assessor · FY"+ac.fiscal_year));
   box.append(node("p","","Assessed value: "+cash(ac.assessed_value)+" · not an independent market valuation"));
   const facts=[];if(Number.isFinite(ac.assessor_sqft))facts.push(ac.assessor_sqft.toLocaleString()+" assessor sq ft");if(Number.isInteger(ac.year_built))facts.push("Built "+ac.year_built);
   if(facts.length)box.append(node("p","",facts.join(" · ")));
   if(Number.isFinite(ac.historical_tax_estimate))box.append(node("p","","FY"+ac.fiscal_year+" calculated tax: "+cash(ac.historical_tax_estimate/12)+"/mo"));
   if(ac.match_context&&typeof ac.match_context.method==="string"){
     box.append(node("p","seen",ac.match_context.method+(ac.match_context.source_date?" · listing evidence dated "+fmtDate(ac.match_context.source_date):"")+"; verify legal designation with assessor."));
     if(typeof ac.match_context.source==="string"&&/^https:\/\/(?:www\.coldwellbankerhomes\.com|www\.redfin\.com)\/[^\s?#]+$/.test(ac.match_context.source)){const l=node("a","kitchen-source","Parcel crosswalk source");l.href=ac.match_context.source;l.target="_blank";l.rel="noopener noreferrer";box.append(l);}
   }
   const tr=ac.last_recorded_transfer;
   if(tr&&typeof tr.date==="string"){
     const price=tr.classification==="qualification_unknown"&&Number.isFinite(tr.reported_price)?" · reported "+cash(tr.reported_price):" · amount unavailable or nominal";
     box.append(node("p","","Last transfer in archive: "+fmtDate(tr.date)+price));
     box.append(node("p","seen","July 2026 archive; transaction qualification unknown. Not necessarily the last sale today, an arm’s-length purchase, or a basis for an offer."));
   }
   box.append(node("p","seen","Historical assessor record; verify current tax bill, area and unit with the town. No appraisal or inspection."));
   const link=node("a","kitchen-source","MassGIS assessor data ↗");link.href="https://www.mass.gov/info-details/massgis-data-property-tax-parcels";link.target="_blank";link.rel="noopener noreferrer";box.append(link);body.append(box);
 }
 const ar=p.archived_transfer_context;
 if(ar&&ar.qualification==="unknown_recorded_last_transfer"&&Number.isInteger(ar.n)&&ar.n>=10&&Number.isInteger(ar.at_or_below_400k)&&ar.at_or_below_400k>=0&&ar.at_or_below_400k<=ar.n&&Number.isFinite(ar.median_recorded_price)){
   const box=node("details","score-evidence");box.append(node("summary","","Archived town transfer sample · "+(ar.segment==="house"?"houses":"condos")));
   box.append(node("p","",ar.at_or_below_400k.toLocaleString()+" of "+ar.n.toLocaleString()+" recorded transfers at or below $400,000 · median "+cash(ar.median_recorded_price)));
   box.append(node("p","seen","FY"+ar.fiscal_year+" assessor archive · recorded dates "+fmtDate(ar.first_date)+" – "+fmtDate(ar.last_date)+"."));
   box.append(node("p","seen","Latest recorded transfer per parcel only; qualification, concessions and condition unknown. Incomplete historical sample, not market inventory, an appraisal or an appreciation forecast. Not used for scoring."));
   const link=node("a","kitchen-source","MassGIS archive source");link.href="https://www.mass.gov/info-details/massgis-data-property-tax-parcels";link.target="_blank";link.rel="noopener noreferrer";box.append(link);body.append(box);
 }
 for(const own of [p.ownership_evidence,p.ownership_later_evidence].filter(Boolean)){
   const box=node("details","score-evidence"),fee=own.listing_fee_monthly;
   box.append(node("summary","",own.after_snapshot?"Later ownership claims — not in snapshot":["conflicting","stale_conflict"].includes(own.fee_state)?"HOA fee discrepancy — verify":"Dated listing ownership claims"));
   if(own.after_snapshot)box.append(node("p","seen","Observed after the inventory date; not used to fill historical costs or confirm actual dues. A discrepancy can withhold decisions."));
   if(own.identity_scope==="mls_address_only")box.append(node("p","seen","Exact MLS/address match; no unit number or legal title inferred."));
   if(own.additional_fee_claims?.length){
     box.open=true;box.append(node("p","association-warning","Additional listing charges reported. Actual buyer liability, overlap with base dues and whether already paid are unverified. Cost range and score withheld."));
     for(const claim of own.additional_fee_claims){const line=node("p","association-warning",cash(claim.amount)+(claim.frequency==="monthly"?"/mo":" one-time")+(claim.kind==="special_assessment"?" special-assessment claim":" additional fee claim")+(claim.source_date?" ("+fmtDate(claim.source_date)+")":""));const a=node("a","kitchen-source","Source ↗");a.href=claim.source;a.target="_blank";a.rel="noopener noreferrer";line.append(a);box.append(line);}
   }
   if(own.fee_state==="source_only")box.append(node("p","seen","Source-only fee claim; provider amount is unverified. Not used to infer actual dues or shared maintenance obligations."));
   if(Number.isFinite(fee))box.append(node("p","", "Monthly fee stated by source: $"+fee.toLocaleString(undefined,{minimumFractionDigits:0,maximumFractionDigits:2})));
   else if(Number.isFinite(own.listing_fee_display))box.append(node("p","seen","Fee field: "+cash(own.listing_fee_display)+"; billing frequency not established."));
   if(own.fee_state==="stale_conflict")box.append(node("p","seen","Prior discrepancy remains unresolved; listing data is stale."));
   if(["conflicting","stale_conflict"].includes(own.fee_state))box.append(node("p","association-warning","Provider fee "+cash(p.hoa)+" vs source "+cash(fee)+"/mo. Cost midpoint and score withheld; confirm actual dues."));
   if(own.fee_state==="prior_source_differs")box.append(node("p","association-warning","Another source shows "+cash(own.alternate_fee_claim)+". Confirm the dues with the association."));
   if(own.closing_disclosure==="seller_reports_deck_road_fee"&&kitchenSource(own.closing_disclosure_source)){
     const link=node("a","kitchen-source","Seller payment disclosure ↗");
     link.href=own.closing_disclosure_source;link.target="_blank";link.rel="noopener noreferrer";box.append(link);
   }
   if(own.fee_state==="corroborated")box.append(node("p","seen","Source explicitly states monthly frequency and agrees with provider (allowing sub-dollar display rounding)."));
   if(own.alternate_fee_source_date)box.append(node("p","association-warning","Earlier dated listing ("+fmtDate(own.alternate_fee_source_date)+") showed "+cash(own.alternate_fee_claim)+"; newer dated claim agrees with current provider. Verify actual dues."));
   if(own.tax_state==="anomaly")box.append(node("p","association-warning","Implausible annual tax source claim ("+own.anomalous_tax_year+"): "+cash(own.anomalous_tax_claim)+". Not used for costs. Verify actual bill."));
   if(Number.isFinite(own.annual_tax))box.append(node("p","", "Listing tax ("+own.tax_year+"): "+cash(own.annual_tax)+"/yr"+(own.tax_state==="conflicting"?" — differs from saved claim":own.tax_state==="historical"?" — historical, not current":"")));
   if(own.heat)box.append(node("p","", "Heating claim: "+own.heat.replaceAll("_"," ")));
   if(own.heat_included===true)box.append(node("p","","Heat explicitly listed as included."));
   if(own.listed_utilities?.length)box.append(node("p","seen","Listed fee utilities: "+own.listed_utilities.join(", ")+". Other inclusions unknown."));
   box.append(node("p","seen","Broker display date "+fmtDate(own.source_date)+". Listing claims only; verify current bill, fee inclusions and assessments."));
   for(const [name,url] of [["Dated listing",own.source],["Monthly fee source",own.fee_source],["Earlier alternative fee source",own.alternate_fee_source]])if(url){const a=node("a","kitchen-source",name+" ↗");a.href=url;a.target="_blank";a.rel="noopener noreferrer";box.append(a);}
   body.append(box);
 }
 const hc=p.heating_context, sc=p.school_context;
 if(hc){
   const names={natural_gas:"Natural gas",electric_baseboard:"Electric baseboard — higher-cost caution",electric_unspecified:"Electric — system unverified",oil_pellet:"Oil / pellet",oil_electric_baseboard:"Oil + electric baseboard",forced_air_fuel_unknown:"Forced air — fuel unknown",heat_pump:"Heat pump — check efficiency",baseboard_fuel_unknown:"Baseboard — fuel unverified",gas_heat_pump:"Natural gas / heat pump — verify operating mode"};
   const heat=node("div","kitchen-card");
   heat.append(node("strong","",names[hc.heat]||"Heating unverified"));
   heat.append(node("p","seen",hc.heat_included===true?"Heat reported included in HOA":hc.heat_included===false?"Heat not listed among HOA inclusions":"Heat billing unverified"));
   if(hc.utilities?.length)heat.append(node("p","","Reported HOA utilities: "+hc.utilities.map(x=>x.replaceAll("_"," ")).join(", ")));
   if(Number.isFinite(hc.annual_tax))heat.append(node("p","","Listing tax: "+cash(hc.annual_tax/12)+"/mo ("+hc.tax_year+")"));
   heat.append(node("p","seen","Request 12 months of bills; confirm fee inclusions and heating system."));
   const link=node("a","kitchen-source","Heating / fee source ↗");link.href=hc.source;link.target="_blank";link.rel="noopener noreferrer";heat.append(link);body.append(heat);
 }
 if(sc){const school=node("details","score-evidence");school.append(node("summary","",sc.district+" · school outcomes"));const secondary=sc.measure==="nh_secondary_four_year";school.append(node("p","",sc.year+" "+(secondary?"reported four-year":"MA standard four-year")+" graduation: "+sc.rate+"%"+(sc.cohort?" · cohort "+sc.cohort:" · cohort count unverified")));
 if(sc.adjusted){school.append(node("p","",sc.adjusted.year+" adjusted cohort: "+sc.adjusted.rate+"% · cohort "+sc.adjusted.cohort));const a=node("a","kitchen-source","Official adjusted data ↗");a.href=sc.adjusted.source;a.target="_blank";a.rel="noopener noreferrer";school.append(a);}
 if(sc.prior_rates?.length)school.append(node("p","seen","Prior secondary reports: "+sc.prior_rates.map(x=>x.year+" "+x.rate+"%").join(" · ")));
 if(sc.alternate_report){const a=node("a","kitchen-source","District plan reports "+sc.alternate_report.rate+"% ↗");a.href=sc.alternate_report.source;a.target="_blank";a.rel="noopener noreferrer";school.append(node("p","association-warning","Separate district report differs. Reconcile definition before using either figure."),a);}
 school.append(node("p","seen",secondary?"Secondary summary; not cross-state comparable; no historical score points. Verify district and assignment.":"Standard rate is a provisional preference proxy; adjusted rate is descriptive. Verify assignment. Neither predicts appreciation."));const link=node("a","kitchen-source",secondary?"Secondary district summary ↗":"Official district report ↗");link.href=sc.source;link.target="_blank";link.rel="noopener noreferrer";school.append(link);body.append(school);}

 const tags=node("div","tagrow");
 if(buyerShortlist(p,scan)&&view==="all")tags.append(tag("Shortlist","good"));
 const ls=laundryState(p,scan),lt=laundryTier(p,scan);
 tags.append(tag(ls==="reported_in_unit"?"In-unit laundry reported":ls==="reported_hookups"?"In-unit hookups reported":lt===2?"Laundry requirement not met":ls==="conflict"?"Laundry claims conflict":"Laundry unverified · review",lt===0?"good":lt===2?"risk":"warn"));
 if(lt===0){const ev=p.buyer_laundry;const line=node("p","seen", (OUTDOOR_SCOPE[ev.outdoor]||"Outdoor usability unknown")+". Gardening permission, size, sun and water unverified. ");if(/^https:\/\/[a-z0-9.-]+\/[^\s\\?#]+$/i.test(ev.source))line.append(reviewLink(ev.source,"Listing claims"));body.append(line);}
 const visible=visibleCondition(p,conditionCheck(p,scan));
 const badge=visible?tag(visible.label,visible.key==="maintained"?"good":visible.key==="repairs"?"risk":"warn"):
  tag(p.photo_warning?"Verify actual unit photos":p.condition_key==="project"?"Project · condition ungraded":"Condition ungraded","warn");
 badge.setAttribute("data-condition-status",visible?.key||"ungraded");
 tags.append(badge,tag(p.status,p.status==="Reported active"?"":"warn"));
 if(essentialRepair(p))tags.append(tag("Essential repair reported · verify scope","risk"));
 if(p.historical)tags.append(tag("Not in latest scan","warn"));
 c.append(tags);
 const current=currentScreen(p);
 if(current){
   const later=current.later_availability;
   const pending=later?.status==="reported_pending"&&/^\d{4}-\d{2}-\d{2}$/.test(later.observed_on)&&typeof later.source==="string"&&later.source.startsWith("https://");
   if(later?.status==="availability_disputed")c.append(node("p","association-warning","Listing sites disagree on availability. Confirm the current listing with the agent before touring."));
   if(pending){const warning=node("p","association-warning",(later.observed_on>scan?"Later exact listing reports pending (":"Listing reported pending (")+fmtDate(later.observed_on)+"). Verify availability before pursuing; kept in the frozen scan coverage, not confirmed active. ");const source=node("a","kitchen-source","Source ↗");source.href=later.source;source.target="_blank";source.rel="noopener noreferrer";warning.append(source);c.append(warning);}
   const garden=gardenPriorityFit(p,scan);
   const score=node("div","score",(garden?garden.score:current.score).toFixed(1)+"/100 ");score.append(node("small","",garden?"Garden-priority fit":pending?"Frozen-cohort provisional screening score":"Current provisional screening score"));c.append(score);
   if(garden){
     body.append(node("p","seen",garden.state==="reported"?"Outdoor space reported · "+garden.points.toFixed(1)+"/20 garden-potential points":garden.state==="limited"?"Limited outdoor-space evidence · "+garden.points.toFixed(1)+"/20 garden-potential points":"Garden potential unverified · no ranking bonus"));
   }
   const details=node("details","score-evidence");
   details.append(node("summary","",current.modeled_weight.toFixed(1)+"% of rubric modeled · "+current.unknown_weight.toFixed(1)+"% unknown"));
   details.append(node("p","","Current as of "+fmtDate(current.as_of)+" · "+current.documented_weight.toFixed(1)+"% source-documented inputs, "+current.estimated_weight.toFixed(1)+"% estimated preferences/proxies. Unverified criteria are not coverage."));
   if(garden){
     details.append(node("p","","Original screening score: "+current.score.toFixed(1)+"/100. Personal fit uses 20 points for reported outdoor garden potential and 80 for remaining criteria. Missing garden evidence receives no ranking bonus; it is not proof of absence."));
     details.append(node("p","seen","Verify usable deck/yard area, direct sunlight, unit-specific access, condo gardening rules and safe container placement. "+(garden.basis||"No usable outdoor-space evidence yet.")));
   }
   details.append(node("p","","Conditional range: "+current.range_low.toFixed(1)+"–"+current.range_high.toFixed(1)+"/100. Midpoint for sorting, not an appraisal, inspection, or purchase recommendation. Existing holds and shortlist criteria are unchanged."));
   const names={town:"Town & commute",value:"Relative value",condition:"Condition",cost:"Carrying cost",lifestyle:"Lifestyle"};
   for(const [key,label] of Object.entries(names)){const g=current.groups?.[key];if(g&&Number.isFinite(g.modeled)&&Number.isFinite(g.total))details.append(node("p","seen",label+": "+g.modeled.toFixed(1)+" / "+g.total+" rubric points modeled"));}
   if(Array.isArray(current.factors))for(const f of current.factors)if(f&&typeof f.id==="string"&&typeof f.basis==="string"&&Number.isFinite(f.weight))details.append(node("p","seen",f.id.replaceAll("_"," ")+": "+f.weight.toFixed(1)+" modeled · "+f.basis));
   if(Number.isFinite(current.historical_score))details.append(node("p","seen","Historical score: "+current.historical_score.toFixed(1)+"/100 · "+current.historical_weight+"% modeled · "+fmtDate(current.inventory_as_of)+"."));
   body.append(details);
 }
 else if(typeof p.score==="number"&&Number.isFinite(p.score)){
   const score=node("div","score",p.score.toFixed(1)+"/100 ");score.append(node("small","","Provisional screening score"));c.append(score);
   const ctx=p.score_context;
   if(ctx&&[ctx.modeled_weight,ctx.range_low,ctx.range_high].every(Number.isFinite)){
     const evidence=node("details","score-evidence");
     evidence.append(node("summary","",ctx.modeled_weight.toFixed(1).replace(/\.0$/,"")+"% of rubric modeled"));
     evidence.append(node("p","","Conditional score range: "+ctx.range_low.toFixed(1)+"–"+ctx.range_high.toFixed(1)+"/100. Remaining criteria have not been modeled. The score is a midpoint for sorting, not a validated valuation or statistical confidence interval."));
     if(["1.5-preview","1.6-preview","1.7-preview","1.8-preview","1.9-preview"].includes(ctx.model_version)) evidence.append(node("p","","Kitchen layout: "+(Number.isFinite(ctx.kitchen_points)?ctx.kitchen_points.toFixed(2)+" / 5 points":"not scored — insufficient size/layout evidence")+". Listing proxy; confirm usable space and clearances in person."));
     if(Number.isFinite(ctx.heating_points))evidence.append(node("p","","Heating preference: "+ctx.heating_points+" / 3 points (provisional; not actual energy costs)."));
     const h=ctx.town_history, cc=ctx.closed_comps;
     if(h&&Number.isFinite(h.cagr_5y)) evidence.append(node("p","","Town / property type: "+h.cagr_5y.toFixed(2)+"% annualized over 5 years (Zillow ZHVI, "+fmtDate(h.as_of)+"). Historical only; no forecast points awarded."));
     if(cc&&Number.isFinite(cc.count)) evidence.append(node("p","","Screening-model sale sample: "+cc.count+(Number.isFinite(cc.ask_vs_median_ppsf_pct)?" · asking $/sqft "+(cc.ask_vs_median_ppsf_pct>=0?"+":"")+cc.ask_vs_median_ppsf_pct.toFixed(1)+"% vs sample median":"")+". "+(cc.modeled_weight>0?cc.modeled_weight+" points of rubric modeled":"Not enough validated evidence for closed-sale score points")+". Not an appraisal."));
     const townDetail=townPreferenceDetail(ctx);if(townDetail)evidence.append(townDetail);
     body.append(evidence);
   }else body.append(node("p","seen","Evidence coverage unavailable for this saved snapshot."));
 }
 else if(Number.isFinite(p.review_score)&&p.review_context){
   const score=node("div","score",p.review_score.toFixed(1)+"/100 ");score.append(node("small","",p.shortlist?"Review priority":"Review priority · not shortlisted"));c.append(score);
   const rc=p.review_context;
   const evidence=node("details","score-evidence");
   evidence.append(node("summary","",rc.modeled_weight+"% of rubric modeled"));
   evidence.append(node("p","","Conditional range: "+rc.range_low+"–"+rc.range_high+"/100. Condition and other essential factors may be unknown. This is a triage midpoint, not a deal score or a recommendation."));
   const townDetail=townPreferenceDetail(rc);if(townDetail)evidence.append(townDetail);
   body.append(evidence);
 }else c.append(node("div","seen","Score withheld · more evidence needed"));
 if(hasPurchaseTerms(p))c.append(node("p","association-warning",snapshotTerms(p.purchase_terms).map(t=>t.label).join(" · ")+" — listing-reported; confirm before pursuing."));
 if(p.association_review)body.append(node("p","association-warning",p.association_review+" — ask for documents."));
 c.append(propertyHighlights(p));
 if(rejected){
   const detail=node("div","feedback-detail");detail.append(node("strong","","Your feedback"),node("p","",rejected.reasons.map(r=>REASONS[r]).filter(Boolean).join(" · ")||"No reason specified"));
   if(rejected.note)detail.append(node("p","note",rejected.note));
   detail.append(node("p","seen","Score when flagged: "+((rejected.property.current_screen_snapshot?.score??rejected.property.score)==null?"Not assigned":(rejected.property.current_screen_snapshot?.score??rejected.property.score).toFixed(1)+"/100")+" · Scan: "+fmtDate(rejected.scan_as_of)));
   c.append(detail);
 }
 const a=node("a","open",p.link_kind==="Matched listing"?"View listing & photos ↗":"Find listing & photos ↗");a.href=p.url;a.target="_blank";a.rel="noopener noreferrer";c.append(a);
 if(rejected){
   const group=node("div","feedback-actions");group.append(action("Edit feedback","secondary",()=>openFeedback(p)),action("Restore listing","secondary",()=>restoreItem(p.id)));c.append(group);
 }else{
   const b=action("Not for me","reject",()=>openFeedback(p));b.setAttribute("aria-label","Not for me: "+p.address);c.append(b);
 }
 if(panel)c.append(panel);
 c.append(research);
 c.append(node("p","seen","Last seen "+fmtDate(p.observed)+" · "+p.link_kind));return c;
}
function renderCurrentCoverage(h){
 const box=el("current-scoring-coverage");if(!box||h?.schema!=="current-screen-v1"||!Number.isFinite(h.active_mean))return;
 const tag=el("summary-line");if(tag)tag.textContent=h.scored+" scored · "+h.active_mean.toFixed(2)+"% average evidence coverage";
 box.hidden=false;const n=h.ordinary_active_candidates;
 box.textContent="Current scoring coverage: "+(Number.isInteger(h.active_mean)?h.active_mean.toFixed(1):h.active_mean.toFixed(2))+"% across "+n+" ordinary active listings in frozen scan · "+h.scored+" scored · "+(h.documented_weight_sum/n).toFixed(1)+"% source-documented + "+(h.estimated_weight_sum/n).toFixed(1)+"% estimated · "+(100-h.active_mean).toFixed(1)+"% unknown. Historical coverage: "+(h.historical_mean??"Unknown")+"%. Target: 80%. Updated "+fmtDate(h.as_of)+".";
}
// Short-lived broker observations are intentionally outside the scored roster.
function showUnmatched(q,type,kf,cf){
 const box=el("broker-leads");
 if(!box)return false;
 box.hidden=true;box.replaceChildren();
 if(kf||!(view==="all"||view==="checks"&&!cf))return false;
 for(const p of unmatched){
  if(!p||p.type!=="Condo"||!conditionDay(p.observed)||!conditionDay(p.listed)||!conditionDay(scan)||
     p.listed>scan||p.listed>p.observed||Date.parse(scan)-Date.parse(p.listed)>172800000||
     Math.abs(Date.parse(scan)-Date.parse(p.observed))>86400000||
     Date.now()<Date.parse(p.observed)||Date.now()-Date.parse(p.observed)>=172800000||
     !/^https:\/\/www\.ksrjsignature\.com\/southern-nh-real-estate\/P\d+\/RES\/[a-z0-9-]+\/$/.test(p.url)||
     !/^https:\/\/www\.movoto\.com\/[a-z0-9-]+\/[a-z0-9-]+\/pid_[a-z0-9]+\/$/.test(p.mirror)||
     !Array.isArray(p.kitchen_ft)||p.kitchen_ft.length!==2||
     ![p.price,p.hoa,p.beds,p.baths,p.sqft,...p.kitchen_ft].every(v=>Number.isFinite(v)&&v>0)||
     p.price>400000||!matchesType(p,type)||(q&&!matchesAddress(p,q))||
     [...rows,...watchRows].some(r=>matchesAddress(r,p.address+" "+p.town+" "+p.state)))continue;
  const link=(label,url)=>{
   const a=node("a","",label);a.href=url;a.target="_blank";a.rel="noopener noreferrer";return a;
  };
  const heading=node("h2");
  heading.append(link(p.address+", "+p.town+" · "+cash(p.price),p.url));
  const facts=node("p","",p.beds+" bed · "+p.baths+" bath · "+p.sqft+" sq ft · "+cash(p.hoa)+"/mo HOA");
  const note=node("p","seen","Listed "+fmtDate(p.listed)+". No scan match yet. Verify availability and condition. ");
  note.append(link("Photos and fee details",p.mirror));
  box.append(node("p","notice","Broker listing · Unscored"),heading,facts,
    node("strong","","Check kitchen size · "+p.kitchen_ft.join(" × ")+" ft reported"),note);
  if(p.photo_check==="galley_wall_opening"&&p.address==="2 Galloway Rd #36"&&p.town==="Merrimack"&&p.state==="NH"&&
     p.price===350000&&p.hoa===385&&p.sqft===914&&p.beds===2&&p.baths===1&&p.kitchen_ft.join(",")==="8,6"&&
     p.observed==="2026-12-31"&&p.listed==="2026-12-30"&&
     p.url==="https://www.ksrjsignature.com/southern-nh-real-estate/P5121047/RES/2-galloway-road-unit-36-merrimack-nh/"&&
     p.mirror==="https://www.movoto.com/merrimack-nh/2-galloway-rd-36-merrimack-nh-03054/pid_fyfyvi3nih/"){
   const details=node("details","system-claims"),list=node("ul");
   for(const line of ["Narrow galley with a pass-through. Measure space between counters.",
       "One photo shows a wall opening. Ask what it is and whether work remains.",
       "The furnace and water heater are visible. Ask for installation and service dates."])
    list.append(node("li","",line));
   details.append(node("summary","","Photo review · 23 photos · "+fmtDate(p.observed)),list);
   box.append(details);
  }
  box.hidden=false;
 }
 return !box.hidden;
}
function render(){
 const prior=drawingScreens;
 drawingScreens=new WeakMap();
 try{return drawInventory();}
 finally{drawingScreens=prior;}
}
function drawInventory(){
 const active=rows.filter(p=>!feedback.has(p.id));
 const watch=watchRows.filter(p=>!feedback.has(p.id));
 const negotiations=[...active.filter(p=>p.negotiation_context?.flags?.length),...watch];
 el("negcount").textContent=negotiations.length;
 el("shortcount").textContent=active.filter(p=>buyerShortlist(p,scan)).length;el("termscount").textContent=active.filter(hasPurchaseTerms).length;el("allcount").textContent=active.length;el("savedcount").textContent=[...active,...watch].filter(p=>saved.has(p.id)).length;el("rejectcount").textContent=feedback.size;
 const q=el("search").value.toLowerCase().trim(),type=el("type").value,sort=el("sort").value,kf=el("kitchen-filter").value;
 const cf=el("condition-filter").value;
 el("condition-tools").hidden=view!=="checks";
 const hasLead=showUnmatched(q,type,kf,cf);
 // Per-render only. The summary, badge and displayed cards must use the
 // same eligible IDs, including when the user changes a vote or filter.
 const validatedChecks=new Map();
 function includeCheck(p){
  const check=conditionCheck(p,scan);if(!check)return false;
  validatedChecks.set(p,check);
  if(cf==="shortlisted")return buyerShortlist(p,scan);
  if(cf==="no_views")return check.usable===0;
  const vote=myCondition(p,conditionVotes,scan);
  if(cf.startsWith("photos_"))return cf==="photos_"+visibleCondition(p,check).key;
  if(cf==="gaps")return check.usable<4;
  if(cf==="four")return check.usable===4;
  if(cf==="mixed")return check.mixed;
  if(cf==="availability")return check.pending;
  if(cf==="flags")return check.pending||check.caution||check.mixed||!!check.notes||["review","cosmetic"].includes(p.condition_key);
  if(cf==="warnings")return essentialRepair(p)||check.pending||check.alerts.length>0||!!repairDisclosure(p);
  if(cf==="dated_equipment")return !!(check.years.heating||check.years.hot_water);
  if(cf==="one_equipment")return check.factors.has("heating_condition")!==check.factors.has("hot_water_condition");
  if(cf==="no_equipment")return !check.factors.has("heating_condition")&&!check.factors.has("hot_water_condition");
  if(cf==="recheck")return !vote&&!!matchingAssessment(p,conditionVotes,scan);
  if(cf==="unrated")return !vote;
  return !cf||cf===vote;
 }
 const matchesFilters=p=>matchesType(p,type)&&kitchenFilter(p,kf,currentVote(p,kitchenVotes),scan)&&(!q||matchesListing(p,q));
 const filtered=active.filter(matchesFilters);
 const matchingChecks=new Set(filtered.filter(includeCheck));
 if(view==="checks"){
  const checks=Array.from(matchingChecks,home=>validatedChecks.get(home));
  const results={maintained:0,wear:0,repairs:0,verify:0};
  for(const home of matchingChecks){
    const result=visibleCondition(home,validatedChecks.get(home));
    if(result)results[result.key]++;
  }
  el("photo-results").textContent=results.maintained+(results.maintained===1?" looks":" look")+" maintained · "+results.wear+(results.wear===1?" shows":" show")+" wear · "+results.repairs+" with possible repairs · "+results.verify+(results.verify===1?" needs":" need")+" more checks";
  const four=checks.filter(c=>c.usable===4).length;
  const some=checks.filter(c=>c.usable>0).length;
  const dated=checks.filter(c=>c.years.heating||c.years.hot_water).length;
  const bothDated=checks.filter(c=>c.years.heating&&c.years.hot_water).length;
  const neither=checks.filter(c=>!c.factors.has("heating_condition")&&!c.factors.has("hot_water_condition")).length;
  const one=checks.filter(c=>c.factors.has("heating_condition")!==c.factors.has("hot_water_condition")).length;
  el("condition-results").textContent=checks.length+" checked · "+some+" with usable room photos · "+four+" with all four room types · "+(checks.length-four)+" with gaps · "+checks.filter(c=>c.mixed).length+" with staging cautions. "+
   (checks.length?"Heating and water heater claims · "+neither+" missing both · "+one+" missing one. "+dated+" with a reported installation year · "+bothDated+" with both years.":"");
  if(checks.length&&kf==="promising_layout"){
   const unmeasured=Array.from(matchingChecks).filter(home=>!kitchenDisplay(home,scan)?.dimensions_ft).length;
   if(unmeasured)el("condition-results").textContent+=" Kitchen dimensions unavailable for "+unmeasured+" of "+checks.length+". Confirm counter space and aisle width.";
  }
 }
 el("checkcount").textContent=matchingChecks.size;
 el("reviewcount").textContent=filtered.filter(needsConditionReview).length;
 let pool=view==="rejected"?[...feedback.values()].map(f=>[...rows,...watchRows].find(p=>p.id===f.id)||{...f.property,historical:true}):view==="negotiation"?negotiations:view==="saved"?[...active,...watch]:active;
 const items=pool.filter(p=>((view==="checks"&&matchingChecks.has(p))||view==="all"||view==="rejected"||view==="negotiation"||(view==="review"&&needsConditionReview(p))||(view==="terms"&&hasPurchaseTerms(p))||(view==="shortlist"&&buyerShortlist(p,scan))||(view==="saved"&&saved.has(p.id)))&&matchesFilters(p));
 // Keep the entire in-budget inventory discoverable. An uncertain home is
 // still searchable, but cannot displace an ordinary lead in the opening view.
 const tier=p=>p.status!=="Reported active"||hasPurchaseTerms(p)||currentScreen(p)?.later_availability?2:p.shortlist?0:1;
 const byScore=(a,b)=>compareModelRanking(a,b,scan,"score");
 const byGarden=(a,b)=>compareModelRanking(a,b,scan,"garden");
 items.sort((a,b)=>sort==="monthly"?((monthlyBase(a,scan)?.total??Infinity)-(monthlyBase(b,scan)?.total??Infinity)||byScore(a,b)):sort==="price"?a.price-b.price:sort==="newest"?(b.observed||"").localeCompare(a.observed||"")||a.price-b.price:view==="negotiation"?(({"near_ceiling":0,"stretch_research":1,"deep_discount_research":2}[a.negotiation_context?.watch_tier]??0)-({"near_ceiling":0,"stretch_research":1,"deep_discount_research":2}[b.negotiation_context?.watch_tier]??0))||(b.negotiation_context?.priority??0)-(a.negotiation_context?.priority??0)||(b.negotiation_context?.elapsed_days??0)-(a.negotiation_context?.elapsed_days??0)||a.price-b.price:sort==="kitchen"?(view==="all"?tier(a)-tier(b):Number(b.shortlist)-Number(a.shortlist))||kitchenPriority(a,currentVote(a,kitchenVotes),scan)-kitchenPriority(b,currentVote(b,kitchenVotes),scan)||byScore(a,b):sort==="evidence"?Number(b.shortlist)-Number(a.shortlist)||(currentScreen(b)?.modeled_weight??(b.score_context??b.review_context)?.modeled_weight??0)-(currentScreen(a)?.modeled_weight??(a.score_context??a.review_context)?.modeled_weight??0)||byScore(a,b):sort==="garden"?byGarden(a,b):byScore(a,b));
 renderComparison(items);
 const number=el("showing-count");if(number)number.textContent=items.length+(items.length===1?" home":" homes");
 el("resultcount").textContent=items.length+" "+(items.length===1?"property":"properties")+" · "+items.filter(p=>inlinePhotoCandidates(p,photoPack).length).length+" with inline photo references · "+items.filter(p=>sourceGallery(p)).length+" categorized galleries · "+items.filter(p=>kitchenDisplay(p,scan)).length+" with kitchen evidence · "+items.filter(p=>p.visual_review?.visual_coverage>0).length+" interior visual audits · "+items.filter(p=>Number.isFinite(p.score)||Number.isFinite(p.review_score)).length+" with screening/review scores";

 el("kitchen-review-tools").hidden=kitchenVotes.size===0;
 el("copy-kitchen-votes").textContent="Copy "+kitchenVotes.size+" kitchen review"+(kitchenVotes.size===1?"":"s");
 el("viewnote").textContent=view==="checks"?"Expand Condition check on each home to review the photos, see gaps and record your assessment.":view==="negotiation"?"Stale listings and cuts; research asking prices up to $1M. Above-ceiling leads are watch only, never affordable at asking price.":view==="shortlist"?"Previously shortlisted leads with listing-reported dedicated laundry; verify condition, rules and status":view==="review"?"Potentially livable; partial updates or repair scope need checking":view==="terms"?"Listing-reported purchase or occupancy restrictions; verify eligibility":view==="all"?items.filter(p=>buyerShortlist(p,scan)).length+" shortlisted · "+items.filter(p=>laundryTier(p,scan)===1).length+" need laundry verification":view==="rejected"?"Hidden from your searches on this device":"Saved on this device";
 el("feedback-tools").hidden=view!=="rejected";el("copy-feedback").disabled=feedback.size===0;
 if(view==="rejected"){
   const counts={};for(const f of feedback.values())for(const r of f.reasons)if(REASONS[r])counts[r]=(counts[r]||0)+1;
   const summary=Object.entries(counts).sort((a,b)=>b[1]-a[1]).map(([r,n])=>REASONS[r]+": "+n).join(" · ");
   el("feedback-summary").textContent=summary||"Reasons are optional. Your feedback helps identify scoring mistakes.";
 }
 const photoStatus=el("photo-status");if(photoStatus){photoStatus.textContent=photoRefreshStatus||(!photoUnlock?"Inline photos are device-specific. Open your private photo-enabled bookmark to activate them; source galleries work without it.":"");photoStatus.hidden=!photoStatus.textContent;}
 const list=el("list");list.replaceChildren();
 // A user can narrow any tab. Always identify additional address matches,
 // even when a few homes matched the narrow tab or another filter is set.
 const more=el("more-homes");
 if(more){
   const shown=new Set(items.map(p=>p.id));
   const others=q&&view!=="rejected"?active.filter(p=>!shown.has(p.id)&&matchesListing(p,q)).length:0;
   more.hidden=!others;
   more.textContent=others?"Show "+others+" more "+(others===1?"match":"matches")+" in All listings · clear filters":"";
 }
 if(view==="checks"&&items.length===1&&q)el("viewnote").textContent="Condition check open below. Clear the search to see other homes.";
 if(!items.length&&!hasLead)list.append(node("p","empty",view==="saved"?"Tap the heart on a listing to save it.":view==="rejected"?"No hidden properties match these filters.":"No properties match these filters."));
 else for(const p of items)list.append(card(p,view==="checks"&&items.length===1&&!!q));
}
el("feedback-form").addEventListener("submit",event=>{
 event.preventDefault();if(!editing)return;
 const values=[...el("feedback-reasons").querySelectorAll("input:checked")].map(c=>c.value);
 const old=feedback.get(editing.id),entry=editFeedback(editing,old,values,el("feedback-note").value,scan);
 feedback.set(editing.id,entry);storeFeedback();el("feedback-dialog").close();editing=null;render();el("notice").textContent=old?"Feedback updated.":"Listing hidden. You can restore it from Not for me.";
});
el("copy-kitchen-votes").addEventListener("click",async()=>{
 const value=kitchenVoteExport(kitchenVotes),area=el("kitchen-vote-export");
 try{await navigator.clipboard.writeText(value);area.hidden=true;el("notice").textContent="Kitchen reviews copied for scoring calibration.";}
 catch{area.value=value;area.hidden=false;area.focus();area.select();el("notice").textContent="Select and copy the kitchen reviews below.";}
});
el("feedback-cancel").addEventListener("click",()=>{el("feedback-dialog").close();editing=null;});
el("feedback-dialog").addEventListener("close",()=>{editing=null;});
el("copy-feedback").addEventListener("click",async()=>{
 const value=feedbackExport(feedback);const area=el("feedback-export");
 try{await navigator.clipboard.writeText(value);el("notice").textContent="Feedback copied. Paste it into the property research chat when you want to review scoring.";area.hidden=true;}
 catch{area.hidden=false;area.value=value;area.focus();area.select();el("notice").textContent="Select and copy the feedback text below.";}
});
// Keep public condition links attached to the current unit. Never serialize
// free-form input, local filters, assessments, private feedback or a fragment.
// Match against the full public roster so private hidden rows cannot disambiguate.
// Only public filter values may leave the device. Never serialize a vote,
// personal assessment, typed note, local rejection or arbitrary query text.
const publicChecks=[
 ["condition","condition-filter",["shortlisted","photos_maintained","photos_wear","photos_repairs","photos_verify","four","flags","warnings","availability","dated_equipment","one_equipment","no_equipment","no_views","gaps","mixed"]],
 ["kitchen","kitchen-filter",["promising_layout","compact_review","unknown"]],
 ["type","type",["Condo","House","Townhouse"]]
];
function updateConditionLink(){
 if(typeof history==="undefined"||typeof location==="undefined"||typeof URLSearchParams==="undefined")return;
 try{
  const params=new URLSearchParams(location.search);
  if(location.hash||[...params.keys()].some(k=>!["view","q",...publicChecks.map(f=>f[0])].includes(k)))return;
  const next=new URLSearchParams();
  if(view==="checks"){
   next.set("view","checks");
   for(const [key,id,allowed] of publicChecks){
    const value=el(id).value;
    if(allowed.includes(value))next.set(key,value);
   }
   const q=el("search").value.trim();
   if(q){
    const hits=rows.filter(p=>matchesListing(p,q));
    const group=complexNames.find(name=>name.toLowerCase()===q.toLowerCase());
    if(group&&hits.some(p=>verifiedComplex(p)===group))next.set("q",group);
    else if(hits.length===1&&conditionCheck(hits[0],scan)){
     const p=hits[0];
     next.set("q",p.address+", "+p.town+", "+p.state);
    }
   }
  }else if(!params.has("q")&&params.get("view")!=="checks")return;
  const path=location.pathname+(next.toString()?"?"+next:"");
  if(path!==location.pathname+location.search)history.replaceState(null,"",path);
 }catch{} // Storage and URL restrictions never break local search.
}
function selectView(name){
 view=name;
 document.querySelectorAll("[data-view]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.view===name)));
 el("feedback-export").hidden=true;
 render();updateConditionLink();
}
document.querySelectorAll("[data-view]").forEach(btn=>btn.addEventListener("click",()=>selectView(btn.dataset.view)));
el("more-homes")?.addEventListener("click",()=>{
 for(const id of ["type","kitchen-filter","condition-filter"])el(id).value="";
 selectView("all");
});
if(typeof location!=="undefined"&&typeof URLSearchParams!=="undefined"){
 const params=new URLSearchParams(location.search);
 if(params.get("view")==="checks"){
  view="checks";
  for(const [key,id,allowed] of publicChecks){
   const values=params.getAll(key);
   if(values.length===1&&allowed.includes(values[0]))el(id).value=values[0];
  }
  document.querySelectorAll("[data-view]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.view===view)));
 }
 const q=params.get("q");
 if(q)el("search").value=q.slice(0,160);
}
el("search").addEventListener("input",()=>{render();updateConditionLink();});
el("sort").addEventListener("change",render);
for(const [,id] of publicChecks)el(id).addEventListener("change",()=>{render();if(view==="checks")updateConditionLink();});
try{
 const fragment=typeof location!=="undefined"?location.hash:"";
 if(fragment.startsWith("#photos=")){
   const key=fragment.slice(8);
   if(validPhotoKey(key))photoUnlock=key;
   history.replaceState(null,"",location.pathname+location.search);
 }
}catch{}
if(photoUnlock)refreshPersonalPhotos(photoUnlock);
function renderEvidenceCoverage(h){
 const box=el("evidence-coverage"),content=el("evidence-coverage-content");
 if(!box||!content||h?.schema!=="evidence-coverage-v1")return;
 content.replaceChildren();
 for(const [name,cohort] of [["All in-budget properties",h.all],["Standard active review cohort",h.standard_active]]){
  if(!cohort||!Number.isInteger(cohort.properties))continue;
  content.append(node("p","",name+" ("+cohort.properties+")"));
  for(const [k,a] of Object.entries(cohort.axes||{})){
   if(!evidenceNames[k])continue;
   const summary=a.kind==="external"?a.documented+"/"+a.applicable+" documented; "+a.external+" external":a.documented+"/"+a.applicable+" documented; "+a.partial+" partial";
   content.append(node("p","seen",evidenceNames[k]+": "+summary));
  }
  const v=cohort.visual_observations;
  if(v&&v.properties===cohort.properties){
   content.append(node("p","","Visual evidence (not physical inspection)"));
   for(const [label,b] of [["Snapshot-date or earlier",v.snapshot],["Later exact-price active listing review",v.subsequent]]){
    if(!b)continue;
    content.append(node("p","seen",label+": "+b.pixel_properties+"/"+v.properties+" properties with reviewed pixels; "+b.interior_pixel_properties+" with interiors ("+b.interior_room_types+"/"+v.room_types_possible+" room types; "+b.interior_weight+"/"+v.weighted_points_possible+" weighted room points)."));
    content.append(node("p","seen",b.identified_current_properties+" properties with explicitly identified current/before rooms ("+b.identified_current_room_types+"/"+v.room_types_possible+" rooms); "+b.paired_baseline_properties+" with reviewer-paired less-furnished alternatives ("+b.paired_baseline_room_types+" rooms, not explicitly current); "+b.mixed_galleries+" mixed galleries."));
   }
  }
  if(cohort.subsequent_listing_details){const n=cohort.subsequent_listing_details;content.append(node("p","","Later listing-detail claims (not snapshot completion)"));content.append(node("p","seen",n.properties+"/"+cohort.properties+" reviewed; "+n.component_properties+" with "+n.component_claims+" component descriptions; "+n.cooking+" cooking, "+n.outdoor+" outdoor, "+n.theater+" finished-room claims; "+n.staging_disclosures+" staging disclosures; "+n.repair_cautions+" repair/update cautions."));}
  if(cohort.stale_listing_details?.properties){const n=cohort.stale_listing_details;content.append(node("p","seen",n.properties+"/"+cohort.properties+" older exact listing descriptions ("+n.component_claims+" component claims) retained as historical context only; refresh required."));}
  if(cohort.subsequent_ownership){
   content.append(node("p","","Later dated ownership claims (not snapshot coverage)"));
   for(const [k,v] of Object.entries(cohort.subsequent_ownership)){
    if(!evidenceNames[k])continue;
    content.append(node("p","seen",evidenceNames[k]+": "+v.reported+"/"+v.applicable+" later reported; "+v.additional+" without documented snapshot claim"));
   }
  }
 }
 content.append(node("p","seen","Applicable denominators exclude only known association-inapplicable screening cases. Claims are not verification of actual condition; independent market recall and calibrated valuations remain unknown."));
 box.hidden=false;
}
function renderInventoryHealth(h){
 const box=el("inventory-health"),content=el("inventory-health-content");
 if(!box||!content||!h||!Number.isInteger(h.provider_active_in_budget))return;
 content.replaceChildren();
 const add=t=>content.append(node("p","seen",t));
 add(h.provider_total_reconciled?"Provider pagination: "+h.provider_returned+" / "+h.provider_reported_total+" regional results reconciled (provider scope only).":"Provider pagination not fully reconciled.");
 add(h.provider_fresh+" / "+h.provider_active_in_budget+" in-budget provider records dated within 7 days of the snapshot; "+h.provider_stale+" stale, "+h.provider_missing_or_conflicting_date+" missing or conflicting dates.");
 add(h.canonical_in_budget+" distinct in-budget listings across "+h.towns_with_canonical_rows+" / "+h.towns_configured+" configured towns."+(h.canonical_aliases_consolidated?" "+h.canonical_aliases_consolidated+" duplicate aliases consolidated.":""));
 add(h.recent_dated_reference?"Recent dated independent direct-listing sample: "+h.recent_exact+" / "+h.recent_dated_reference+" exact matches.":"No recent, dated, unrestricted direct-listing reference sample.");
 if(Number.isInteger(h.targeted_direct_sample))add("Exact direct checks: "+h.direct_availability_sample+" unique provider matches ("+h.discovery_direct_sample+" convenience discovery; "+h.targeted_direct_sample+" targeted, overlapping); "+h.direct_snapshot_agrees+" snapshot-date status/price agreements; "+h.targeted_source_only+" source-only observations not in active provider rows. Targeted checks are not market recall.");
 if(Number.isInteger(h.direct_availability_sample))add("Exact MLS/address direct-listing checks (unit when available): "+h.direct_availability_sample+" sampled; "+h.direct_status_conflicts+" status discrepancies, "+h.direct_price_conflicts+" asking-price discrepancies. "+h.direct_next_day_agrees+" next-day agreements are separate from historical verification.");
 if(h.index_active>0)add("Dated broker-index sample: "+h.index_exact+" / "+h.index_active+" active-looking exact matches; "+h.index_mls_only+" MLS-only identity review; "+h.index_not_found+" not found; "+h.index_nonactive_in_provider+" status conflicts. Index status is not direct verification.");
 if(Array.isArray(h.towns)){const empty=h.towns.filter(t=>t.canonical_count===0).map(t=>t.town+", "+t.state);if(empty.length)add("No in-budget rows observed: "+empty.join(" · ")+". This does not confirm empty markets.");}
 add("Independent market-wide recall remains unknown. No added paid calls for this audit.");
 box.hidden=false;
}
fetch("inventory.json",{cache:"no-store"}).then(r=>{if(!r.ok)throw Error();return r.json();}).then(d=>{renderInventoryHealth(d.inventory_health);renderEvidenceCoverage(d.evidence_coverage);renderCurrentCoverage(d.current_screening_coverage);rows=d.properties;unmatched=Array.isArray(d.unmatched_leads)?d.unmatched_leads:[];watchRows=Array.isArray(d.negotiation_watchlist)?d.negotiation_watchlist:[];scan=d.as_of;const age=(Date.now()-Date.parse(d.as_of+"T00:00:00Z"))/86400000;el("updated").textContent="Last collection: "+fmtDate(d.as_of)+(age>5?" · Older snapshot; verify status":" · Listing availability not independently confirmed");if(age>5)el("updated").classList.add("stale");render();}).catch(()=>{el("updated").classList.add("stale");el("updated").textContent="Listings could not be loaded. Please reload the page.";render();});
}
