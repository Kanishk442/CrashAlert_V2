// SYNTHETIC demo data: 12 hospitals (login h1@demo.hospital … h12@demo.hospital / demo123), 2–4 ambulances each, treated history.
const db=require('./db'),A=require('./auth'),HOS=require('./hospitals');
const DRV=["Ramesh Yadav","Sunil Patel","Imran Khan","Deepak Verma","Manoj Sharma","Arjun Singh","Vikas Joshi","Rohit Chouhan","Pappu Malviya","Sanjay Dubey","Ravi Tiwari","Mukesh Rathore"];
const PAT=["Amit Jain","Priya Nair","Rahul Mehta","Sneha Kulkarni","Farhan Ali","Neha Gupta","Karan Thakur","Divya Rao"],BG=["A+","B+","O+","AB+","O-","A-","B-"];
const L="ABCDEFGHJKLMNPRSTUVWXYZ",pick=a=>a[Math.floor(Math.random()*a.length)];
const plate=()=>`MP09 ${pick(L)}${pick(L)} ${1000+Math.floor(Math.random()*9000)}`;
async function seed(force){
 if(force)for(const n of['hospitals','ambulances','treated','incidents','logs','users','blackbox'])await db(n).remove({});
 const pw=A.hash('demo123');let ti=0;
 for(const[i,h]of HOS.list.slice(0,12).entries()){
  await db('hospitals').insert({id:h.id,name:h.name,email:`${h.id.toLowerCase()}@demo.hospital`,pw,lat:h.lat,lon:h.lon,spec:h.spec,beds:h.beds+10,icu:[0,2,4,6,8,10][i%6]+(i%3),hasER:true,phone:h.phone,address:`Synthetic demo address ${i+1}, Indore`,status:'active',createdAt:Date.now()});
  for(let k=0;k<2+i%3;k++)await db('ambulances').insert({id:`A${h.id}-${k+1}`,hospitalId:h.id,plate:plate(),driver:pick(DRV),driverPhone:'+91 9'+(100000000+Math.floor(Math.random()*899999999)),type:k%2?'BLS':'ALS',status:'available'});
  for(let k=0;k<[0,2,6,11,3,27,1,8,0,5,13,4][i];k++)await db('treated').insert({id:`T${++ti}`,hospitalId:h.id,incidentId:'INC-demo'+ti,ts:Date.now()-k*864e5,patient:{name:pick(PAT),blood:pick(BG),passengers:1+k%3},outcome:'Treated & discharged'});
 }

 // SYNTHETIC incident history (clearly flagged synthetic:true) so the analytics page has something to show
 let sd=7;const rn=()=>(sd=(sd*16807)%2147483647)/2147483647,CL=[[22.7196,75.8577,.5],[22.7533,75.8937,.3],[22.6916,75.8317,.35],[22.7244,75.9150,.25]];
 for(let k=0;k<70;k++){const c=CL[Math.floor(rn()*CL.length)],lat=c[0]+(rn()-.5)*.012,lon=c[1]+(rn()-.5)*.012,ts=Date.now()-Math.floor(rn()*60*864e5),hr=[8,9,18,19,20,13,22][Math.floor(rn()*7)];
  const d=new Date(ts);d.setHours(hr,Math.floor(rn()*60));const t0=Math.min(d.getTime(),Date.now()-36e5),lv=rn()<.55?'Minor':rn()<.75?'Moderate':'Severe',h=HOS.list[Math.floor(rn()*12)],disp=t0+(25+rn()*90)*1e3,scene=disp+(180+rn()*540)*1e3;
  await db('incidents').insert({id:'INC-demo'+k,synthetic:true,name:'Synthetic record',lat,lon,acc:8,g:98,ts:t0,status:'resolved',by:h.name,byId:h.id,hospitals:[h.id],dispatchedAt:disp,onSceneAt:scene,resolvedAt:scene+(600+rn()*1500)*1e3,
   severity:{level:lv,score:null,factors:['synthetic'],basis:'synthetic'},trust:{score:.9,label:'verified',reasons:[]},sources:[{kind:'v2v-verified'}],confidence:.85,timeline:[],ranking:[]})}
 await db('users').insert({deviceId:'demo-device-1',name:'Demo Driver',passengers:2,blood:'O+',contactName:'Demo Contact',contactPhone:'+91 90000 00000',updatedAt:Date.now()});
 console.log('Seeded demo data');
}
module.exports={seed};
