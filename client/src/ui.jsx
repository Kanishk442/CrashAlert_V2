import {useEffect,useRef,useState,useCallback} from 'react';
// Small inline icon set (24px grid, stroke icons). 'cx,cy,r' = circle, 'r:x,y,w,h,rx' = rect, anything else = path.
const P={
 pulse:['M3 12h4l3-8 4 16 3-8h4'],pin:['M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z','c:12,10,2.5'],user:['c:12,8,4','M4 21c0-4 4-6 8-6s8 2 8 6'],
 hospital:['M4 21V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v16','M3 21h18','M12 8v6','M9 11h6'],amb:['M2 7h11v9H2z','M13 10h4l3 3v3h-7','c:6,18,2','c:17,18,2','M7.5 10v3M6 11.5h3'],
 phone:['M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z'],check:['M5 12l5 5 9-10'],x:['M6 6l12 12','M18 6L6 18'],
 alert:['M12 3l10 18H2L12 3z','M12 10v5','M12 18v.01'],clock:['c:12,12,9','M12 7v5l3 2'],list:['M8 6h12M8 12h12M8 18h12','M4 6h.01M4 12h.01M4 18h.01'],chart:['M4 20V10M10 20V4M16 20v-8M22 20H2'],
 sliders:['M4 7h10M18 7h2M4 17h2M10 17h10','M14 5v4M6 15v4'],logout:['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4','M16 17l5-5-5-5M21 12H9'],play:['M7 4l13 8-13 8z'],stop:['r:6,6,12,12,2'],
 nav:['M3 11l18-8-8 18-2-8-8-2z'],file:['M6 3h8l5 5v13H6z','M14 3v5h5'],wifi:['M2 9a15 15 0 0 1 20 0','M5 12.5a10 10 0 0 1 14 0','M8.5 16a5 5 0 0 1 7 0','M12 19.5v.01'],shield:['M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z'],
 map:['M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z','M9 4v14M15 6v14'],copy:['M9 9h11v11H9z','M5 15V4h11'],link:['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1','M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
 bell:['M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8','M10 21h4'],plus:['M12 5v14M5 12h14'],chev:['M9 6l6 6-6 6'],trash:['M4 7h16M9 7V4h6v3','M6 7l1 14h10l1-14'],lock:['r:5,11,14,10,2','M8 11V7a4 4 0 0 1 8 0v4'],
 grid:['r:4,4,6,6,1','r:14,4,6,6,1','r:4,14,6,6,1','r:14,14,6,6,1'],server:['r:3,4,18,7,2','r:3,13,18,7,2','M7 7.5h.01M7 16.5h.01'],building:['M4 21V4h10v17','M14 9h6v12','M8 8h2M8 12h2M8 16h2'],users:['c:9,8,3.5','M2 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5','M16 4.6a3.5 3.5 0 0 1 0 6.8','M18 14.8c2.4.7 4 2.3 4 5.2']};
export const Icon=({n,sm,...r})=><svg className={'ic'+(sm?' sm':'')} viewBox="0 0 24 24" aria-hidden="true" {...r}>{(P[n]||[]).map((d,i)=>d.startsWith('c:')?(a=>(<circle key={i} cx={a[0]} cy={a[1]} r={a[2]}/>))(d.slice(2).split(',')):d.startsWith('r:')?(a=>(<rect key={i} x={a[0]} y={a[1]} width={a[2]} height={a[3]} rx={a[4]}/>))(d.slice(2).split(',')):<path key={i} d={d}/>)}</svg>;
export const Logo=({size=26})=><svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#b42318"/><path d="M5 17h5l3-9 5 16 3-7h6" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/></svg>;
export const Brand=({sub,to})=>{const c=<><Logo/><span>CrashAlert{sub&&<small> {sub}</small>}</span></>;return to?<a className="brand" href={to}>{c}</a>:<div className="brand">{c}</div>};
export const SEV={Minor:'green',Moderate:'amber',Severe:'red'};
export const SevBadge=({s})=>s?<span className={'badge '+(SEV[s.level||s]||'')}>{s.level||s}</span>:null;
export const TRUST={verified:['green','Verified'],plausible:['amber','Plausible'],suspect:['red','Unverified'],simulated:['blue','Simulated']};
export const TrustBadge=({t})=>{const x=TRUST[t&&(t.label||t)];return x?<span className={'badge '+x[0]}>{x[1]}</span>:null};
export const STATUS={open:['red','Awaiting response'],dispatched:['amber','Ambulance en route'],on_scene:['blue','On scene'],resolved:['green','Completed'],cleared:['','Occupant safe']};
export const StatusBadge=({s})=>{const x=STATUS[s]||['',s];return <span className={'badge '+x[0]}>{x[1]}</span>};
export const fmtDist=m=>m==null?'unknown':m<950?Math.round(m/10)*10+' m':(m/1000).toFixed(1)+' km';
export const fmtTime=t=>new Date(t).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'});
export const fmtDur=s=>s==null?'-':s<90?Math.round(s)+' s':(s/60).toFixed(1)+' min';
export function useToast(){const [t,setT]=useState(''),tm=useRef();const say=useCallback(m=>{setT(m);clearTimeout(tm.current);tm.current=setTimeout(()=>setT(''),3500)},[]);return [t&&<div className="toast" role="status">{t}</div>,say]}
export const Errs=({e})=>e&&e.length?<div className="errs" role="alert">{e.map((x,i)=><div key={i}>{x}</div>)}</div>:null;
export function Field({label,children,...r}){return <label className="field" {...r}><span>{label}</span>{children}</label>}
// Trace of recent acceleration (g) with the trigger level marked
export function Spark({data,limit,max=8}){const W=300,H=64,n=data.length;if(n<2)return <svg className="spark" viewBox={`0 0 ${W} ${H}`}/>;
 const y=v=>H-2-(H-4)*Math.min(1,v/max),d=data.map((v,i)=>(i?'L':'M')+(W*i/(n-1)).toFixed(1)+' '+y(v).toFixed(1)).join('');
 return <svg className="spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Acceleration trace"><line x1="0" x2={W} y1={y(limit)} y2={y(limit)}/><path d={d} vectorEffect="non-scaling-stroke"/></svg>}
