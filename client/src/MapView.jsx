import {useEffect,useRef} from 'react';
const TILES='https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=cb1_5myb_1_38fad19517a49a584497fabf';
// Leaflet map with CARTO Voyager tiles. markers: [{id,lat,lon,kind,label}], heat: [{lat,lon,count}], fitKey: re-fit when it changes.
const mk=(L,k)=>L.divIcon({className:'',html:`<div class="mk mk-${k}"></div>`,iconSize:k==='incident'?[20,20]:[16,16],iconAnchor:k==='incident'?[10,10]:[8,8]});
export default function MapView({markers=[],heat=[],fitKey,className='',center=[22.7196,75.8577],zoom=12}){
 const el=useRef(),S=useRef({}),last=useRef();
 const draw=()=>{const s=S.current;if(!s.ready)return;const{L,m}=s,seen=new Set(),pts=[];
  for(const p of markers){if(!(p.lat||p.lon))continue;seen.add(p.id);pts.push([p.lat,p.lon]);const kind=p.kind+(p.off?' off':'');let x=s.mk[p.id];
   if(!x){x=s.mk[p.id]=L.marker([p.lat,p.lon],{icon:mk(L,kind),zIndexOffset:p.kind==='incident'?1000:p.kind==='amb'?900:0}).addTo(m);x._k=kind}else{x.setLatLng([p.lat,p.lon]);if(x._k!==kind){x.setIcon(mk(L,kind));x._k=kind}}
   p.label?x.bindTooltip(p.label):x.unbindTooltip()}
  for(const id of Object.keys(s.mk))if(!seen.has(id)){s.mk[id].remove();delete s.mk[id]}
  s.hg.clearLayers();const mx=Math.max(1,...heat.map(h=>h.count));for(const h of heat){const r=Math.round(60+220*Math.sqrt(h.count/mx));L.circle([h.lat,h.lon],{radius:r,color:'#d92d20',weight:1,fillColor:'#d92d20',fillOpacity:.18+.3*h.count/mx}).bindTooltip(`${h.count} incident${h.count>1?'s':''}`).addTo(s.hg);pts.push([h.lat,h.lon])}
  const key=fitKey??'init';if(pts.length&&last.current!==key){last.current=key;pts.length===1?m.setView(pts[0],15):m.fitBounds(pts,{padding:[36,36],maxZoom:15})}};
 useEffect(()=>{let dead=false;(async()=>{const L=(await import('leaflet')).default;await import('leaflet/dist/leaflet.css');if(dead||!el.current)return;
  const m=L.map(el.current).setView(center,zoom);L.tileLayer(TILES,{attribution:'&copy; OpenStreetMap contributors &copy; CARTO',maxZoom:19}).addTo(m);
  S.current={L,m,mk:{},hg:L.layerGroup().addTo(m),ready:true};draw();setTimeout(()=>m.invalidateSize(),200)})();return()=>{dead=true;S.current.m&&S.current.m.remove();S.current={}}},[]);
 useEffect(draw,[markers,heat,fitKey]);
 return <div ref={el} className={'map '+className}/>}