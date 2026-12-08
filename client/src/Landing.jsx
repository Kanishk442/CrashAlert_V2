import {Link} from 'react-router-dom';import {Brand,Icon} from './ui';import {useInstall} from './Install';
const ENTRIES=[['/app','phone','Driver app','Crash detection and nearby alerts on a phone. Opens in the browser, installable.'],['/hospital','hospital','Hospital portal','Receive ranked incident alerts, dispatch an ambulance, track it live.'],['/admin','chart','Admin console','Live monitoring, incident review, response-time analytics and system health.']];
const HOW=[['Detect','Accelerometer, gyroscope and GPS feed a rule engine and a trained classifier. The driver has 10 seconds to cancel.'],['Assess','The last 25 seconds of sensor data are analysed for peak g, delta-V, speed and rollover to estimate severity.'],['Alert','Drivers within 5 km are warned. Hospitals are ranked by road ETA, trauma capability, capacity and free ambulances.'],['Dispatch','The first hospital to accept sends an ambulance. Its position is shared live with the victim and the hospital.']];
export default function Landing(){const{can,install,standalone}=useInstall();
 return <div className="land"><header><Brand/>{!standalone&&can&&<button className="btn sm" onClick={install}>Install</button>}</header>
  <h1>Crash detection and emergency dispatch from a phone</h1>
  <p className="lead">CrashAlert detects a collision from the phone's motion sensors, warns nearby drivers, and routes the alert to the hospitals best placed to respond.</p>
  <nav className="entries" aria-label="Choose an application">{ENTRIES.map(([to,ic,t,d])=><Link key={to} to={to}><Icon n={ic}/><div className="grow"><b>{t}</b><small>{d}</small></div><Icon n="chev" sm/></Link>)}</nav>
  <section className="how" aria-label="How it works">{HOW.map(([t,d])=><div key={t}><b>{t}</b><p>{d}</p></div>)}</section>
  <footer>Capstone project, VIT Bhopal University. Hospitals, ambulances and incident history in this deployment are synthetic demo data. Not for real-world emergency use.</footer></div>}
