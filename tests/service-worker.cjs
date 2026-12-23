const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

(async()=>{
    const handlers=new Map();
    const keys=new Set(['progres-electro-v0.8.17','progres-electro-v0.8.18','other-project-v1']);
    const context=vm.createContext({
        importScripts(){},APP_VERSION:'0.8.18',
        self:{addEventListener:(event,handler)=>handlers.set(event,handler),clients:{claim:async()=>{}}},
        Response,clearTimeout,setTimeout:()=>0,
        caches:{keys:async()=>[...keys],delete:async cache=>keys.delete(cache)}
    });
    vm.runInContext(fs.readFileSync('sw.js','utf8'),context);
    let activation;
    handlers.get('activate')({waitUntil:task=>{activation=task;}});
    await activation;
    assert.deepEqual([...keys],['progres-electro-v0.8.18','other-project-v1']);
    const shell=new Response('offline shell');
    context.fetch=async()=>new Response('temporary outage',{status:503});
    context.caches.match=async request=>typeof request==='string' ? shell : undefined;
    assert.equal(await context.networkFirst({mode:'navigate'}),shell,'a server 503 can fall back to the app shell');
    assert.equal((await context.networkFirst({mode:'cors'})).status,503,'no unrelated HTML is returned for a missing resource');
    context.caches.match=async()=>shell;
    assert.equal(await context.networkFirst({mode:'cors'}),shell,'cached resource survives a server outage');
    console.log('PASS: service worker clears previous Progres Electro caches only');
})().catch(error=>{console.error(error);process.exitCode=1;});
