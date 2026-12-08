const c=require('crypto'),SECRET=process.env.SECRET||'crashalert-dev-secret';
const hash=(p,s=c.randomBytes(8).toString('hex'))=>s+':'+c.scryptSync(p,s,32).toString('hex');
const eq=(a,b)=>{const x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&c.timingSafeEqual(x,y)};
const verify=(p,h)=>eq(hash(p,h.split(':')[0]),h);
const sign=(o,ttl=864e5)=>{const b=Buffer.from(JSON.stringify({...o,exp:Date.now()+ttl})).toString('base64url');return b+'.'+c.createHmac('sha256',SECRET).update(b).digest('base64url')};
const check=t=>{try{const[b,s]=t.split('.');if(!eq(c.createHmac('sha256',SECRET).update(b).digest('base64url'),s))return null;const o=JSON.parse(Buffer.from(b,'base64url'));return o.exp>Date.now()?o:null}catch{return null}};
module.exports={hash,verify,sign,check};
