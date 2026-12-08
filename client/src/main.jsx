import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route,Navigate} from 'react-router-dom';
import UserApp from './user/UserApp';import Hospital from './hospital/Hospital';import Admin from './admin/Admin';import Landing from './Landing';import Driver from './Driver';import './Install';import './styles.css';
if('serviceWorker' in navigator&&(location.protocol==='https:'||location.hostname==='localhost'))addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}));
createRoot(document.getElementById('root')).render(<BrowserRouter><Routes>
 <Route path="/" element={<Landing/>}/><Route path="/app/*" element={<UserApp/>}/><Route path="/hospital/*" element={<Hospital/>}/><Route path="/admin/*" element={<Admin/>}/><Route path="/driver" element={<Driver/>}/>
 <Route path="*" element={<Navigate to="/" replace/>}/></Routes></BrowserRouter>);
