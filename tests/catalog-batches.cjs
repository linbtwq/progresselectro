const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
(async()=>{
    const raw=code=>({id:code,code,name:'Кабель '+code,price:10,barcodes:[],stock_locations:[]});
    const stored={items:[1,2,3,4].map(value=>({...raw(String(value)),type:'item',stockLocations:[]})),savedAt:100,checkToken:'old',pageInfo:[0,1,2,3].map((value,index)=>({cursor:value ? String(value) : '',fingerprint:'p'+value,offset:index,count:1}))};
    const data=new Map([['catalog:v1:a',stored]]), box={textContent:'',value:'',disabled:false};
    let token='new',changed=false,malformed=false,commits=0,batches=0,individual=0,inFlight=0,maxInFlight=0;
    let serverOptions={};
    const context=vm.createContext({AbortController,setTimeout,clearTimeout,console,navigator:{onLine:true},currentUser:{id:'a'},
        goodsData:[],goodsIndexBuilt:false,_dataRevision:0,isLoading:false,apiBase:'http://store',APP_CONFIG:{loadTimeoutMs:1000},fmt:String,
        document:{getElementById:()=>box},setConnectionStatus(){},renderStatus(){},showToast(){},
        localDB:{load:async key=>data.get(key),save:async(key,value)=>data.set(key,structuredClone(value)),commitCatalog:async(key,value)=>{commits++;data.set(key,structuredClone(value));data.delete(key+':pending');}},
        async fetchFrom1C(url){
            const params=new URL(url).searchParams;
            if(params.has('sync'))return {ok:true,json:async()=>({catalog_mode:'cached-pages',batch_pages:1,check_token:token,...serverOptions})};
            if(!params.has('check_pages')){individual++;throw new Error('unexpected page request');}
            batches++;inFlight++;maxInFlight=Math.max(maxInFlight,inFlight);
            await new Promise(setImmediate);inFlight--;
            const batch=JSON.parse(params.get('check_pages'));
            const pages=batch.map(item=>{
                const index=item.cursor ? Number(item.cursor) : 0;
                const updated=changed && index===1;
                const fingerprint=updated ? 'changed' : 'p'+index;
                return {schema:1,cursor:item.cursor,fingerprint,next_cursor:index===3 ? '' : String(index+1),
                    ...(item.fingerprint === fingerprint ? {unchanged:true} : {items:[{...raw(String(index+1)),price:updated ? 99 : 10}]})};
            });
            return {ok:true,json:async()=>({schema:1,pages:malformed ? [] : pages,timings:{cache_hits:batch.length,rebuilt:0,lock_ms:0,data_ms:0,cache_write_ms:0,total_ms:12}})};
        }
    });
    vm.runInContext(fs.readFileSync('javascript/app/load.js','utf8'),context);
    assert.equal(await context.loadGoodsData({silent:true}),'updated');
    assert.equal(batches,2);assert.equal(maxInFlight,2);assert.equal(individual,0);assert.equal(commits,0);
    assert.equal([...data.keys()].some(key=>key.includes(':page:')),false,'unchanged pages should not be rewritten');
    vm.runInContext('catalogCapabilityCheckedAt=0',context);
    await context.loadGoodsData({silent:true});assert.equal(batches,2,'same check token skips the batch scan');
    changed=true;token='changed';vm.runInContext('catalogCapabilityCheckedAt=0',context);
    await context.loadGoodsData({silent:true});assert.equal(commits,1);assert.equal(data.get('catalog:v1:a').items[1].price,99);
    const saved=data.get('catalog:v1:a');malformed=true;token='bad';vm.runInContext('catalogCapabilityCheckedAt=0',context);
    assert.equal(await context.loadGoodsData({silent:true}),'failed');assert.equal(data.get('catalog:v1:a'),saved);
    malformed=false;token='bulk';serverOptions={batch_size:6,batch_parallelism:1};maxInFlight=0;
    vm.runInContext('catalogCapabilityCheckedAt=0',context);
    const previousBatches=batches;
    assert.equal(await context.loadGoodsData({silent:true}),'updated');
    assert.equal(batches-previousBatches,1,'new server checks six pages in one request');
    assert.equal(maxInFlight,1,'requests do not wait on their own shared server lock');
    const metrics=vm.runInContext('lastCatalogCheckMetrics',context);
    assert.equal(metrics.cache_hits,4);assert.equal(metrics.profiled_batches,1);assert.equal(metrics.server_total_ms,12);assert.equal(metrics.complete,true);
    console.log('PASS: bounded parallel catalog batches, no unchanged snapshot writes, cheap token check, changed page commit, failed scan preserves catalog');
})().catch(error=>{console.error(error);process.exitCode=1;});
