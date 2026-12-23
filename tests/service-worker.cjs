const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

(async()=>{
    const handlers=new Map();
    const keys=new Set(['progres-electro-v0.8.17','progres-electro-v0.8.18','other-project-v1']);
    const context=vm.createContext({
        importScripts(){},APP_VERSION:'0.8.18',
        self:{addEventListener:(event,handler)=>handlers.set(event,handler),clients:{claim:async()=>{}}},
        caches:{keys:async()=>[...keys],delete:async cache=>keys.delete(cache)}
    });
    vm.runInContext(fs.readFileSync('sw.js','utf8'),context);
    let activation;
    handlers.get('activate')({waitUntil:task=>{activation=task;}});
    await activation;
    assert.deepEqual([...keys],['progres-electro-v0.8.18','other-project-v1']);
    console.log('PASS: service worker clears previous Progres Electro caches only');
})().catch(error=>{console.error(error);process.exitCode=1;});
