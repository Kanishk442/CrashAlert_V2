import {useEffect,useRef,useState} from 'react';import {useSearchParams} from 'react-router-dom';
import {socket,googleNav,hav} from './lib';import {Brand,Icon,SevBadge,fmtDist,useToast} from './ui';import MapView from './MapView';
// Ambulance crew view: opened from the link a hospital generates. Shares GPS live and shows the route target.
export default function Driver(){
 const [q]=useSearchParams(),token=q.get('t'),[st,setSt]=useState(null),[err,setErr]=useState(''),[pos,setPos]=useState(null),[live,setLive]=useState(false),[toast,say]=useToast();
 const R=useRef({}).current;
 useEffect(()=>{if(!token){setErr('This page needs the link from your hospital.');return}
  const s=socket();R.s=s;s.on('connect',()=>s.emit('driver:join',{token}));s.on('driver:state',setSt);s.on('driver:error',setErr);s.on('incident_update',u=>setSt(x=>x&&{...x,status:u.status}));
  return()=>{s.disconnect();R.w!=null&&navigator.geolocation.clearWatch(R.w)}},[]);
 const share=()=>{if(R.w!=null)return;R.w=navigator.geolocation.watchPosition(p=>{const c=p.coords,me={lat:c.latitude,lon:c.longitude};setPos(me);setLive(true);R.s.emit('driver:pos',{...me,heading:Number.isFinite(c.heading)?c.heading:null,speed:(c.speed||0)*3.6})},e=>say('Location: '+e.message),{enableHighAccuracy:true,maximumAge:0})};
 const stop=()=>{navigator.geolocation.clearWatch(R.w);R.w=null;setLive(false)};
 if(err)return <div className="driver"><div className="top"><Brand sub="Ambulance"/></div><div className="banner red"><Icon n="alert"/><div>{err}</div></div></div>;
 if(!st)return <div className="soon">Connecting...</div>;
 const dist=pos?hav(pos,st):null,on=st.status==='on_scene',done=['resolved','cleared'].includes(st.status);
 return <div className="driver"><div className="top"><Brand sub="Ambulance"/><span className="row small muted"><span className={'dot '+(live?'green':'')}/>{live?'Sharing location':'Not sharing'}</span></div>
  <section className="card"><div className="hd"><h3>{st.ambulance?.plate} - {st.hospital}</h3><SevBadge s={st.severity}/></div>
   {done?<div className="banner green"><Icon n="check"/><div>This incident is closed. Thank you.</div></div>:<>
   <div className="bigeta mono">{on?'On scene':dist==null?'--':fmtDist(dist)}</div><p className="muted">{on?'Hand over to the receiving hospital when ready.':dist==null?'Start sharing your location to see the distance.':'to the scene'}</p>
   <MapView className="" markers={[{id:'i',kind:'incident',lat:st.lat,lon:st.lon,label:'Scene'},...(pos?[{id:'me',kind:'amb',lat:pos.lat,lon:pos.lon,label:'You'}]:[])]} fitKey={pos?'p':'i'}/>
   <div className="row mt16"><a className="btn primary grow" href={googleNav(st)} target="_blank" rel="noreferrer"><Icon n="nav" sm/>Navigate</a><a className="btn danger" href="tel:112">112</a></div>
   <button className={'btn lg mt8'+(live?'':' primary')} onClick={live?stop:share}>{live?'Stop sharing location':'Start sharing location'}</button>
   {!on&&<button className="btn lg mt8" onClick={()=>R.s.emit('driver:status',{status:'on_scene'})}>Arrived on scene</button>}</>}</section>
  <section className="card"><h3>Occupants</h3><ul className="list mt8"><li><span>Name</span><b>{st.patient?.name||'Unknown'}</b></li><li><span>Blood group</span><b>{st.patient?.blood||'unknown'}</b></li><li><span>Occupants</span><b>{st.patient?.passengers||1}</b></li></ul></section>{toast}</div>}
