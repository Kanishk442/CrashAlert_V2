import {useEffect,useMemo,useRef,useState} from 'react';
import {api,userApi,deviceId,deviceToken,socket,audio,beep,unlockAudio,brg,cmp,hav,googleNav} from '../lib';
import {loadModel,loadHgb,getHgb,evaluateTelemetryPipeline,extractWindowFeatures,Recorder} from '../detector';
import {Icon,Brand,Spark,SevBadge,TrustBadge,Field,useToast,fmtDist,fmtTime} from '../ui';
import MapView from '../MapView';
import {InstallBanner} from '../Install';

const BLOOD=['A+','A-','B+','B-','AB+','AB-','O+','O-','Unknown'],EMPTY={name:'',passengers:1,blood:'',contactName:'',contactPhone:'',consent:false};
const QKEY='ca_queue';

function Steps({items}){return <ol className="steps">{items.map(([state,title,sub],i)=><li key={i} className={state}><i>{state==='done'&&<Icon n="check" sm style={{width:11,height:11,strokeWidth:3}}/>}</i><div><b>{title}</b>{sub&&<small>{sub}</small>}</div></li>)}</ol>}

// Full-screen warning shown on OTHER phones near a reported crash
function NearbyAlert({a,me,help,onClose}){
 const has=a.lat||a.lon,here=me.lat||me.lon,dist=a.dist??(has&&here?hav(me,a):null);
 let dir='nearby',ahead=false;if(me.heading!=null&&me.speed>2&&has){const rel=(brg(me,a)-me.heading+360)%360;dir=rel<45||rel>315?'ahead':rel<135?'to your right':rel<225?'behind you':'to your left';ahead=dir==='ahead'}else if(has&&here)dir=cmp(brg(me,a))+' of you';
 const markers=[{id:'i',kind:'incident',lat:a.lat,lon:a.lon,label:'Reported collision'},...(here?[{id:'me',kind:'me',lat:me.lat,lon:me.lon,label:'You'}]:[])];
 return <div className="sheet" role="alertdialog" aria-label="Collision reported nearby"><div className="in"><div className={'band'+(ahead?'':' amber')}><div className="row"><Icon n="alert"/><b>Collision reported nearby</b></div><h1>{fmtDist(dist)} {dir}</h1>{ahead&&<p>Slow down and keep clear of the lane.</p>}</div>
  <div className="row wrap mb8"><SevBadge s={a.severity}/><TrustBadge t={a.trust}/><span className="muted small">Reported {fmtTime(a.ts||Date.now())}</span></div>
  {help&&<div className="banner green mb8"><Icon n="amb"/><div>Ambulance dispatched by {help.hospital}, ETA about {help.eta} min.</div></div>}
  {has&&<MapView className="" markers={markers} fitKey={a.id||'a'}/>}
  <div className="row mt16"><a className="btn primary grow" href={googleNav(a)} target="_blank" rel="noreferrer"><Icon n="nav" sm/>Navigate around</a><a className="btn danger grow" href="tel:112"><Icon n="phone" sm/>Call 112</a></div>
  <button className="btn lg mt8" onClick={onClose}>Dismiss</button></div></div>}

export default function UserApp(){
 const [tab,setTab]=useState('home'),[prof,setProf]=useState(EMPTY),[saved,setSaved]=useState(false);
 const [run,setRun]=useState(false),[armed,setArmed]=useState(false),[conn,setConn]=useState(false),[online,setOnline]=useState(0);
 const [read,setRead]=useState({g:0,rot:0,speed:0,acc:null}),[trace,setTrace]=useState([]),[peak,setPeak]=useState(0);
 const [mode,setMode]=useState(25),[cd,setCd]=useState(null),[dec,setDec]=useState(null),[alert,setAlert]=useState(null),[help,setHelp]=useState(null),[amb,setAmb]=useState(null);
 const [pipe,setPipe]=useState({algo:'NORMAL',mlLabel:'-',mlConf:0,hgb:null,suppressed:0,models:{mlp:false,hgb:false}});
 const [toast,say]=useToast();
 const R=useRef({me:{lat:0,lon:0,speed:0,heading:null,acc:0},sent:false,pk:0,rotPk:0,armed:false,cd:null,t:0,grav:[0,0,9.8],buf:[],lastBrake:0,lastPipe:null,rec:new Recorder(50),hp:[],tr:[]}).current;R.prof=prof;R.mode=mode;

 useEffect(()=>{
  userApi('/api/users/'+deviceId).then(u=>{if(u&&u.name){setProf({...EMPTY,...u,consent:!!u.consentAt});setSaved(true)}else setTab('profile')}).catch(()=>setTab('profile'));
  loadModel().then(()=>setPipe(p=>({...p,models:{...p.models,mlp:true}}))).catch(()=>{});
  loadHgb().then(m=>{if(m){R.rec.setRate(m.hz);setPipe(p=>({...p,models:{...p.models,hgb:true}}))}});
  return()=>stop();
 },[]);

 const F=(k,v)=>setProf(p=>({...p,[k]:v}));
 const saveProf=async()=>{if(!prof.name.trim())return say('Enter your name');if(!prof.consent)return say('Please accept the data-sharing notice');
  try{const u=await userApi('/api/users/'+deviceId,{method:'PUT',body:prof});setProf(p=>({...p,consent:!!u.consentAt}));setSaved(true);say('Profile saved');setTab('home')}catch{say('Could not save - check your connection')}};
 const erase=async()=>{if(!confirm('Erase your profile from the server? Monitoring will stop.'))return;try{await userApi('/api/users/'+deviceId,{method:'DELETE'});stop();setProf(EMPTY);setSaved(false);say('Your data was erased');setTab('profile')}catch{say('Could not erase - try again')}};

 // ---- alerts & siren ----
 const startSiren=()=>{let hi=false;clearInterval(R.si);R.si=setInterval(()=>{beep(hi?600:950,.38);hi=!hi},400);clearInterval(R.vi);R.vi=setInterval(()=>navigator.vibrate&&navigator.vibrate(400),700)};
 const stopAlert=()=>{setAlert(null);clearInterval(R.si);clearInterval(R.vi);navigator.vibrate&&navigator.vibrate(0)};
 const onCrash=e=>{setHelp(null);setAlert(e);startSiren()};

 // ---- declaring an emergency ----
 const sendCrash=payload=>{
  const s=R.sock;
  if(s&&s.connected){s.emit('crash',payload);clearTimeout(R.ackT);R.ackT=setTimeout(()=>setDec(d=>d&&!d.ack?{...d,noAck:true}:d),8000)}
  else{try{localStorage.setItem(QKEY,JSON.stringify({payload,at:Date.now()}))}catch{}setDec(d=>d&&{...d,offline:true})}
 };
 const declare=customPipe=>{
  R.sent=true;const feats=R.buf.length>=10?extractWindowFeatures(R.buf.slice(-50)):null;
  const pipeline=customPipe||R.lastPipe||evaluateTelemetryPipeline({sensor:{accelMag:R.pk||25,linearPeak:Math.max(0,(R.pk||25)-9.8),rotRate:R.rotPk||0},windowSamples:R.buf,threshold:R.mode});
  const payload={...R.me,name:R.prof.name,deviceId,g:R.pk||25,rotRate:R.rotPk||0,threshold:R.mode,features:feats,pipeline,blackbox:R.rec.snapshot(25),ts:Date.now()};
  setDec({ts:Date.now(),ack:null,status:'open',help:null,offline:false,noAck:false,payload});sendCrash(payload);
 };
 const countdown=customPipe=>{if(R.cd||R.sent)return;if(!R.sock)return say('Start monitoring first');let n=10;setCd(n);navigator.vibrate&&navigator.vibrate([500,200,500]);
  R.cd=setInterval(()=>{n--;setCd(n);beep(1000,.2);if(n<=0){clearInterval(R.cd);R.cd=null;setCd(null);declare(customPipe)}},1000)};
 const cancel=()=>{clearInterval(R.cd);R.cd=null;setCd(null);R.sock&&R.sock.emit('countdown_cancel');say('Cancelled - nothing was sent')};
 const imOk=()=>{R.sock&&R.sock.emit('clear');localStorage.removeItem(QKEY);R.sent=false;R.pk=0;R.rotPk=0;setDec(null);setAmb(null);setPeak(0)};

 // ---- sensors ----
 const onMotion=e=>{
  const a=e.accelerationIncludingGravity;if(!a)return;const ax=a.x||0,ay=a.y||0,az=a.z||0,m=Math.hypot(ax,ay,az),r=e.rotationRate||{},rot=Math.hypot(r.alpha||0,r.beta||0,r.gamma||0);
  const now=performance.now();R.rec.push(now,ax,ay,az,r.alpha||0,r.beta||0,r.gamma||0);
  R.grav=R.grav.map((v,i)=>.9*v+.1*[ax,ay,az][i]);const gn=Math.hypot(...R.grav)||9.8,u=R.grav.map(v=>v/gn),lin=[ax-R.grav[0],ay-R.grav[1],az-R.grav[2]],v=lin.reduce((s,x,i)=>s+x*u[i],0),h=lin.map((x,i)=>x-v*u[i]);
  R.buf.push({h,v});if(R.buf.length>200)R.buf.shift();
  if(m>R.pk&&!R.sent){R.pk=m;setPeak(m/9.8)}if(rot>R.rotPk&&!R.sent)R.rotPk=rot;
  if(now-R.t>100){
   R.t=now;const win=R.buf.slice(-50),hmMax=win.length?Math.max(...win.map(s=>Math.hypot(s.h[0],s.h[1]))):Math.max(0,m-9.8),vMax=win.length?Math.max(...win.map(s=>Math.abs(s.v))):0;
   const p=R.rec.score();if(p!=null){R.hp.push([now,p]);while(R.hp.length&&now-R.hp[0][0]>1500)R.hp.shift()}const hgbMax=p==null?null:Math.max(...R.hp.map(x=>x[1]));
   const ev=evaluateTelemetryPipeline({sensor:{accelMag:m,linearPeak:hmMax,verticalPeak:vMax,rotRate:rot,speedKmh:R.me.speed||0},windowSamples:win,threshold:R.mode,hgbMax});R.lastPipe=ev;
   R.tr.push(m/9.8);if(R.tr.length>80)R.tr.shift();setTrace([...R.tr]);setRead(x=>({...x,g:m/9.8,rot,speed:R.me.speed||0}));
   setPipe(q=>({...q,algo:ev.algorithm.verdict,mlLabel:ev.ml.label,mlConf:ev.ml.confidence,hgb:p,suppressed:q.suppressed+(ev.suppressedFalsePositive?1:0)}));
   if(R.armed&&!R.cd&&!R.sent){
    if(ev.decision==='CRASH'){R.pk=m;countdown(ev)}
    else if(ev.decision==='HARD_BRAKE'&&Date.now()-R.lastBrake>5000&&R.sock){R.lastBrake=Date.now();R.sock.emit('brake',{...R.me,decel:hmMax,ts:Date.now()})}
   }
  }
 };
 const start=async()=>{
  if(!prof.name.trim()||!prof.consent){setTab('profile');return say('Complete your profile and accept the notice first')}
  unlockAudio();try{navigator.wakeLock&&navigator.wakeLock.request('screen').catch(()=>{})}catch{}
  if(window.DeviceMotionEvent&&DeviceMotionEvent.requestPermission){const p=await DeviceMotionEvent.requestPermission();if(p!=='granted')return say('Motion access was denied')}
  R.watch=navigator.geolocation.watchPosition(p=>{const c=p.coords;Object.assign(R.me,{lat:c.latitude,lon:c.longitude,speed:(c.speed||0)*3.6,heading:Number.isFinite(c.heading)?c.heading:null,acc:c.accuracy});R.rec.speed(performance.now(),R.me.speed);setRead(x=>({...x,acc:c.accuracy}))},e=>say('Location: '+e.message),{enableHighAccuracy:true,maximumAge:0});
  const token=await deviceToken().catch(()=>null),s=socket(token?{token}:{});R.sock=s;const tel=()=>s.emit('telemetry',{...R.me,deviceId,name:R.prof.name});
  s.on('connect',()=>{setConn(true);tel();try{const q=JSON.parse(localStorage.getItem(QKEY)||'null');if(q&&Date.now()-q.at<15*60e3){s.emit('crash',q.payload);localStorage.removeItem(QKEY);setDec(d=>d&&{...d,offline:false})}}catch{}});
  s.on('disconnect',()=>setConn(false));s.on('online',setOnline);s.on('crash',onCrash);s.on('alert',()=>{});
  s.on('incident_ack',a=>{clearTimeout(R.ackT);setDec(d=>d&&{...d,ack:a,noAck:false})});
  s.on('help',h=>h.sid===s.id?setDec(d=>d&&{...d,help:h,status:'dispatched'}):setHelp(h));
  s.on('incident_update',u=>setDec(d=>d&&{...d,status:u.status}));s.on('amb:pos',setAmb);s.on('cleared',stopAlert);s.on('error_msg',m=>say(m));
  R.tel=setInterval(tel,2000);addEventListener('devicemotion',onMotion);setTimeout(()=>{R.armed=true;setArmed(true)},2000);setRun(true);
 };
 function stop(){removeEventListener('devicemotion',onMotion);clearInterval(R.tel);clearInterval(R.cd);R.armed=false;if(R.watch!=null)navigator.geolocation.clearWatch(R.watch);if(R.sock)R.sock.disconnect();R.sock=null;setRun(false);setArmed(false);setConn(false)}

 const here=R.me.lat||R.me.lon,markers=useMemo(()=>[...(dec&&(dec.payload.lat||dec.payload.lon)?[{id:'inc',kind:'incident',lat:dec.payload.lat,lon:dec.payload.lon,label:'Your location'}]:[]),...(amb?[{id:'amb',kind:'amb',lat:amb.lat,lon:amb.lon,label:'Ambulance'}]:[])],[dec,amb]);
 const hg=pipe.models.hgb;
 const smsHref=prof.contactPhone?`sms:${prof.contactPhone}?body=${encodeURIComponent(`I may have been in a crash${here?` near https://maps.google.com/?q=${R.me.lat},${R.me.lon}`:''}. Sent from CrashAlert.`)}`:null;
 const emSteps=dec&&[
  ['done','Impact detected',fmtTime(dec.ts)+(dec.ack?.severity?` - ${dec.ack.severity.level} severity estimate`:'')],
  [dec.offline?'now':'done','Nearby drivers alerted',dec.offline?'Waiting for a connection':null],
  [dec.ack?'done':'now','Hospitals alerted',dec.ack?dec.ack.hospitals.map(h=>`${h.name}${h.eta?` (${h.eta} min)`:''}`).join(', '):dec.offline?'Queued - will send when online':'Contacting the best-matched hospitals'],
  [dec.help?'done':dec.ack?'now':'',dec.help?'Ambulance dispatched':'Waiting for a hospital to accept',dec.help&&`${dec.help.hospital} - ${dec.help.ambulance?.plate}${amb?` - about ${amb.eta} min away`:`, ETA ${dec.help.eta} min`}`],
  [dec.status==='on_scene'?'done':'','Ambulance on scene',null]];

 return <div className="app">
  <header><Brand/><span className="row small muted"><span className={'dot '+(run?conn?'green':'amber':'')}/>{run?conn?'Connected':'Reconnecting':'Offline'}</span></header>
  {tab==='home'&&<main>
   <InstallBanner/>
   {!saved&&<div className="banner amber mb8"><Icon n="user"/><div>Add your details and accept the data notice before starting. <a href="#" onClick={e=>{e.preventDefault();setTab('profile')}}>Open profile</a></div></div>}
   <section className="card">
    <div className="state"><span className={'lamp'+(run&&armed?' on':'')}/><div className="grow"><h2>{run?armed?'Monitoring':'Calibrating':'Not monitoring'}</h2><p className="muted small">{run?'Watching impact, rotation and location.':'Start to detect crashes and receive nearby alerts.'}</p></div></div>
    <button className={'btn lg mt16 '+(run?'':'primary')} onClick={run?stop:start}><Icon n={run?'stop':'play'} sm/>{run?'Stop monitoring':'Start monitoring'}</button>
    {run&&<p className="faint small mt8">Keep this screen open and the phone mounted. Browsers pause sensors when the page is in the background.</p>}
   </section>
   <div className="readouts mt8" style={{marginTop:12}}>
    <div><span>Impact</span><b>{read.g.toFixed(2)}<small> g</small></b></div><div><span>Rotation</span><b>{Math.round(read.rot)}<small> °/s</small></b></div><div><span>Speed</span><b>{Math.round(read.speed)}<small> km/h</small></b></div>
    <div><span>GPS</span><b>{read.acc!=null?'±'+Math.round(read.acc):'-'}<small> m</small></b></div><div><span>Peak</span><b>{peak.toFixed(1)}<small> g</small></b></div><div><span>Phones online</span><b>{online}</b></div>
   </div>
   <section className="card" style={{marginTop:12}}>
    <div className="hd"><h3>Detection</h3><span className="small muted mono">trigger {(mode/9.8).toFixed(1)} g</span></div>
    <Spark data={trace} limit={mode/9.8}/>
    <ul className="list mt8">
     <li><span>Rule engine</span><b className="mono small">{pipe.algo}</b></li>
     <li><span>Motion classifier</span><b className="mono small">{pipe.models.mlp?`${pipe.mlLabel} ${Math.round(pipe.mlConf*100)}%`:'not loaded'}</b></li>
     <li><span>Crash model (HGB)</span><b className="mono small">{hg?(pipe.hgb==null?'warming up':Math.round(pipe.hgb*100)+'% / thr '+Math.round(getHgb().threshold*100)+'%'):'not deployed'}</b></li>
     <li><span>False alarms filtered</span><b className="mono small">{pipe.suppressed}</b></li></ul>
    <div className="seg mt8"><button className={mode===25?'on':''} onClick={()=>setMode(25)}>Demo (2.5 g)</button><button className={mode===40?'on':''} onClick={()=>setMode(40)}>Vehicle (4 g)</button></div>
   </section>
   {dec&&<section className="card" style={{borderColor:'var(--red-line)'}}>
    <div className="hd"><h3>Emergency in progress</h3><span className="row"><SevBadge s={dec.ack?.severity}/><TrustBadge t={dec.ack?.trust}/></span></div>
    {dec.offline&&<div className="banner red mb8"><Icon n="wifi"/><div>No connection. Your alert is queued and will send as soon as you are online. Call <a href="tel:112">112</a>{smsHref&&<> or <a href={smsHref}>text your emergency contact</a></>}.</div></div>}
    {dec.noAck&&!dec.offline&&<div className="banner red mb8"><Icon n="alert"/><div>The server has not confirmed the alert. Call <a href="tel:112">112</a>{smsHref&&<> or <a href={smsHref}>text your contact</a></>}.</div></div>}
    {markers.length>0&&dec.help&&<MapView markers={markers} fitKey={amb?'ha':'h'}/>}
    <div className="mt8"><Steps items={emSteps}/></div>
    <div className="row wrap mt8">{dec.help?.ambulance?.driverPhone&&<a className="btn grow" href={'tel:'+dec.help.ambulance.driverPhone}><Icon n="phone" sm/>Call driver</a>}<a className="btn grow" href="tel:112"><Icon n="phone" sm/>Call 112</a></div>
    <button className="btn primary lg mt8" onClick={imOk}>I'm OK - close this emergency</button></section>}
   <details className="dev"><summary>Test tools</summary><div className="row mt8"><button className="btn" onClick={()=>countdown()}>Simulate crash</button><button className="btn" onClick={()=>{if(!audio.ctx)return say('Press Start first');onCrash({id:'test',lat:R.me.lat,lon:R.me.lon,g:80,ts:Date.now(),dist:120,severity:'Moderate',trust:'simulated'})}}>Test nearby alert</button></div></details>
  </main>}
  {tab==='profile'&&<main><section className="card"><h2>Emergency profile</h2><p className="muted small mt8">Used only when you have a crash. The hospital that accepts the call sees these details; other alerted hospitals see blood group and occupants only.</p>
   <Field label="Full name"><input value={prof.name} onChange={e=>F('name',e.target.value)} autoComplete="name"/></Field>
   <Field label="Occupants in the vehicle"><div className="row"><button className="btn" onClick={()=>F('passengers',Math.max(1,prof.passengers-1))} aria-label="Fewer">-</button><b className="mono" style={{minWidth:28,textAlign:'center'}}>{prof.passengers}</b><button className="btn" onClick={()=>F('passengers',Math.min(10,prof.passengers+1))} aria-label="More">+</button></div></Field>
   <Field label="Blood group"><div className="chips">{BLOOD.map(b=><button key={b} className={'chip'+(prof.blood===b?' on':'')} onClick={()=>F('blood',b)}>{b}</button>)}</div></Field>
   <div className="g2"><Field label="Emergency contact"><input value={prof.contactName} onChange={e=>F('contactName',e.target.value)}/></Field><Field label="Contact phone"><input type="tel" value={prof.contactPhone} onChange={e=>F('contactPhone',e.target.value)} placeholder="+91"/></Field></div>
   <label className="chk"><input type="checkbox" checked={!!prof.consent} onChange={e=>F('consent',e.target.checked)}/><span>I agree that when a crash is detected my location, sensor recording, profile and an alert are shared with nearby CrashAlert users, hospitals and my emergency contact. I can erase my data at any time in Privacy.</span></label>
   <button className="btn primary lg mt16" onClick={saveProf}>Save profile</button></section></main>}
  {tab==='privacy'&&<main><section className="card"><h2>Privacy</h2>
   <ul className="list mt8"><li><span>While monitoring</span><span className="right small">Position and speed go to the server every 2 s. Nothing is stored.</span></li><li><span>On a crash</span><span className="right small">15 s of sensor data, your location and profile go to the hospitals and your contact.</span></li><li><span>Nearby drivers</span><span className="right small">See location and severity only, never your name.</span></li><li><span>Retention</span><span className="right small">Incident records are kept for the capstone evaluation.</span></li></ul>
   <p className="faint small mt16 mono">Device ID {deviceId}</p><button className="btn lg mt8" onClick={erase}><Icon n="trash" sm/>Erase my profile</button></section></main>}
  <nav className="tabbar">{[['home','Monitor','pulse'],['profile','Profile','user'],['privacy','Privacy','lock']].map(([k,t,i])=><button key={k} className={tab===k?'on':''} onClick={()=>setTab(k)}><Icon n={i}/>{t}</button>)}</nav>
  {cd!=null&&<div className="countdown" role="alertdialog" aria-label="Crash detected"><b>Crash detected</b><div className="num">{cd}</div><p>An emergency alert is sent automatically when this reaches zero.</p><button className="btn lg" onClick={cancel}>I'm OK - cancel</button><a href="tel:112">Call 112 now</a></div>}
  {alert&&<NearbyAlert a={alert} me={R.me} help={help} onClose={stopAlert}/>}{toast}</div>}
