// One tiny API, two backends: MongoDB (set MONGODB_URI) or in-memory + JSON file (zero setup, local demo).
// find(filter,{sort:[key,±1],limit}) · findOne · insert · update(filter,set) · remove · count
const fs=require('fs'),FILE=process.env.DB_FILE||'data/db.json';
function mem(){let d={};try{d=JSON.parse(fs.readFileSync(FILE))}catch{}
 const save=()=>{try{fs.mkdirSync('data',{recursive:true});fs.writeFileSync(FILE,JSON.stringify(d))}catch{}};
 const m=(o,f={})=>Object.entries(f).every(([k,v])=>v&&v.$in?v.$in.includes(o[k]):o[k]===v);
 return n=>{d[n]??=[];const a=()=>d[n];return{
  find:async(f,o={})=>{let r=a().filter(x=>m(x,f));if(o.sort){const[k,s]=o.sort;r.sort((x,y)=>(x[k]>y[k]?1:x[k]<y[k]?-1:0)*s)}if(o.limit)r=r.slice(0,o.limit);return r.map(x=>({...x}))},
  findOne:async f=>{const x=a().find(x=>m(x,f));return x?{...x}:null},
  insert:async x=>{a().push({...x});save();return x},
  update:async(f,s)=>{a().filter(x=>m(x,f)).forEach(x=>Object.assign(x,s));save()},
  remove:async f=>{d[n]=a().filter(x=>!m(x,f));save()},
  count:async f=>a().filter(x=>m(x,f)).length}}}
function mongo(uri){const{MongoClient}=require('mongodb');const ready=new MongoClient(uri).connect().then(c=>c.db(process.env.MONGODB_DB||'crashalert'));
 return n=>{const C=()=>ready.then(db=>db.collection(n));const P={projection:{_id:0}};return{
  find:async(f={},o={})=>{let q=(await C()).find(f,P);if(o.sort)q=q.sort({[o.sort[0]]:o.sort[1]});if(o.limit)q=q.limit(o.limit);return q.toArray()},
  findOne:async f=>(await C()).findOne(f,P),insert:async x=>{await(await C()).insertOne({...x});return x},
  update:async(f,s)=>{await(await C()).updateMany(f,{$set:s})},remove:async f=>{await(await C()).deleteMany(f)},count:async f=>(await C()).countDocuments(f)}}}
module.exports=process.env.MONGODB_URI?mongo(process.env.MONGODB_URI):mem();
