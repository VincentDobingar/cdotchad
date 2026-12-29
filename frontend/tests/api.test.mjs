import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import axios from 'axios';
const memory=()=>{const data=new Map();return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k),clear:()=>data.clear()}};
globalThis.localStorage=memory();globalThis.sessionStorage=memory();
const redirects=[];
globalThis.window={location:{pathname:'/admin/actualites',search:'',assign:u=>redirects.push(u)}};
const {default:api}=await import('../src/utils/api.js');
const ok=(c,data={ok:true})=>({status:200,statusText:'OK',headers:{},config:c,data});
const reject=(c,status)=>Promise.reject(new axios.AxiosError('HTTP '+status,'ERR_BAD_RESPONSE',c,null,{status,config:c,data:{},headers:{}}));
const reset=()=>{localStorage.clear();sessionStorage.clear();redirects.length=0;delete api.defaults.headers.common.Authorization};
async function bounded(p){let timer;try{return await Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Requête bloquée')),1000)})])}finally{clearTimeout(timer)}}
test('client API et enregistrement des actualités',async t=>{
 await t.test('une requête 401 est rejouée après renouvellement',async()=>{
  reset();localStorage.setItem('userToken','expired');let refreshes=0;
  axios.defaults.adapter=async c=>{refreshes++;return ok(c,{accessToken:'fresh',utilisateur:{role:'candidat'}})};
  api.defaults.adapter=async c=>c.headers.Authorization==='Bearer fresh'?ok(c):reject(c,401);
  assert.equal((await bounded(api.get('/offres'))).status,200);assert.equal(refreshes,1);
 });
 await t.test('les requêtes concurrentes partagent un seul renouvellement',async()=>{
  reset();sessionStorage.setItem('userToken','expired');let refreshes=0;
  axios.defaults.adapter=async c=>{refreshes++;return ok(c,{accessToken:'fresh',utilisateur:{role:'candidat'}})};
  api.defaults.adapter=async c=>c.headers.Authorization==='Bearer fresh'?ok(c):reject(c,401);
  const results=await bounded(Promise.all([api.get('/a'),api.get('/b'),api.get('/c')]));
  assert.equal(results.length,3);assert.equal(refreshes,1);assert.equal(localStorage.getItem('userToken'),null);assert.equal(sessionStorage.getItem('userToken'),'fresh');
 });
 await t.test('403 conserve la session sans redirection',async()=>{
  reset();localStorage.setItem('adminToken','valid');api.defaults.adapter=c=>reject(c,403);
  await assert.rejects(api.get('/restricted'));assert.equal(localStorage.getItem('adminToken'),'valid');assert.equal(redirects.length,0);
 });
 await t.test('un renouvellement refusé renvoie vers la connexion admin et termine la requête',async()=>{
  reset();localStorage.setItem('adminToken','expired');api.defaults.adapter=c=>reject(c,401);axios.defaults.adapter=c=>reject(c,401);
  await assert.rejects(bounded(api.get('/actualites')));assert.equal(localStorage.getItem('adminToken'),null);assert.match(redirects[0],/^\/admin\/login/);
 });
 await t.test('un 401 public sans session ne déclenche pas de redirection',async()=>{
  reset();api.defaults.adapter=c=>reject(c,401);await assert.rejects(api.get('/public'));assert.equal(redirects.length,0);
 });
 await t.test('création et modification envoient le FormData au bon endpoint',async()=>{
  reset();const requests=[];api.defaults.adapter=async c=>{requests.push(c);return ok(c)};
  const source=(await readFile(new URL('../src/utils/adminApi.js',import.meta.url),'utf8')).replace('"@/utils/api"',JSON.stringify(new URL('../src/utils/api.js',import.meta.url).href));
  const {saveActualite}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
  const form=new FormData();form.append('titre','Test');form.append('image',new Blob(['image'],{type:'image/png'}),'image.png');
  await saveActualite(null,form);await saveActualite('42',form);await saveActualite({id:43,titre:'Objet'});
  assert.equal(requests[0].method,'post');assert.equal(requests[0].url,'/actualites');assert.equal(requests[0].data,form);
  assert.equal(requests[1].method,'put');assert.equal(requests[1].url,'/actualites/42');assert.equal(requests[1].data,form);assert.equal(requests[2].url,'/actualites/43');
 });
});
