import {useEffect,useState} from 'react';import {Icon} from './ui';
let deferred=null;const subs=new Set(),ping=()=>subs.forEach(f=>f());
addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferred=e;ping()});addEventListener('appinstalled',()=>{deferred=null;ping()});
const standalone=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
const ios=()=>/iphone|ipad|ipod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
export function useInstall(){const [,f]=useState(0);useEffect(()=>{const s=()=>f(x=>x+1);subs.add(s);return()=>subs.delete(s)},[]);
 return{standalone:standalone(),ios:ios(),can:!!deferred,install:async()=>{if(!deferred)return;deferred.prompt();await deferred.userChoice;deferred=null;ping()}}}
export function InstallBanner(){const{can,install,ios:i,standalone:s}=useInstall(),[hide,setHide]=useState(localStorage.getItem('ca_hide_install')==='1');
 if(s||hide||(!can&&!i))return null;
 return <div className="banner blue mb8"><Icon n="plus"/><div className="grow">Install CrashAlert for full-screen use. {i&&'Tap Share, then Add to Home Screen.'}</div>{can&&<button className="btn sm" onClick={install}>Install</button>}<button className="btn sm ghost" aria-label="Dismiss" onClick={()=>{localStorage.setItem('ca_hide_install','1');setHide(true)}}><Icon n="x" sm/></button></div>}
export function InstallButton(){const{can,install,ios:i,standalone:s}=useInstall();if(s||(!can&&!i))return null;
 return <button className="btn" onClick={()=>can?install():alert('On iPhone: tap Share, then Add to Home Screen.')}>Install app</button>}
