// SYNTHETIC demo hospitals (fictional names/coordinates around Indore). If an accident is >40 km from all of them,
// 4 synthetic hospitals are generated around the accident so the demo works anywhere.
let s=42;const rnd=()=>(s=(s*16807)%2147483647)/2147483647;
const NAMES=["Sunrise Trauma Centre","Narmada Multispeciality Hospital","Malwa Heart & Trauma Institute","CityCare Emergency Hospital","Rajwada General Hospital","Lifeline Medical Institute","Apex Orthopaedic & Trauma","Vijay Nagar Emergency Care","Shree Dhanvantari Hospital","Holkar Super Speciality","Palasia Critical Care","Saraswati Accident & Burns Unit","Annapurna Medical College Hosp.","Bypass Road Trauma Hospital"];
const SPEC=["Level-I Trauma","Level-II Trauma","Neuro & Spine","Cardiac & Trauma","Orthopaedic","General Emergency"];
const mk=(id,name,lat,lon)=>({id,name,lat,lon,spec:SPEC[Math.floor(rnd()*SPEC.length)],beds:5+Math.floor(rnd()*30),ambulances:2+Math.floor(rnd()*4),phone:"+91 731 "+(2000000+Math.floor(rnd()*7999999))});
const list=NAMES.map((n,i)=>mk('H'+(i+1),n,22.7196+(rnd()-.5)*.18,75.8577+(rnd()-.5)*.18));
const hav=(a,b)=>{const r=Math.PI/180,x=Math.sin((b.lat-a.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lon-a.lon)*r/2)**2;return 12742000*Math.asin(Math.sqrt(x))};
const valid=p=>p&&typeof p.lat==='number'&&typeof p.lon==='number'&&(p.lat||p.lon);
function nearest(lat,lon,k=4){const p={lat,lon};if(!valid(p))return list.slice(0,k);
 let r=list.map(h=>({h,d:hav(p,h)})).sort((a,b)=>a.d-b.d);
 if(r[0].d>40000){const n=[1,2,3,4].map(i=>mk('S'+Date.now()%100000+'-'+i,NAMES[Math.floor(rnd()*NAMES.length)].replace(/ \(.*/,'')+' (demo '+i+')',lat+(rnd()-.5)*.06,lon+(rnd()-.5)*.06));list.push(...n);r=n.map(h=>({h,d:hav(p,h)})).sort((a,b)=>a.d-b.d)}
 return r.slice(0,k).map(x=>x.h)}
module.exports={list,nearest,byId:id=>list.find(h=>h.id===id)};
