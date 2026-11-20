const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

(async () => {
    const item = (id, price = 1) => ({id, code:id, name:'Товар ' + id, price, barcodes:[], stock_locations:[]});
    let persisted = {items:[item('1'), item('2')], savedAt:1, sync:{epoch:'base', revision:0}};
    let failSave = false;
    let failNetwork = false;
    const requests = [];
    const context = vm.createContext({
        AbortController, setTimeout, clearTimeout, apiBase:'http://store', APP_CONFIG:{loadTimeoutMs:100},
        document:{getElementById:()=>null}, goodsData:[], currentUser:{id:'user'},
        goodsIndexBuilt:false, _dataRevision:0, fmt:String,
        localDB:{async commitCatalog(key, data) {
            if (failSave) throw new Error('disk full');
            persisted = structuredClone(data);
        }},
        async fetchFrom1C(url) {
            const params = new URL(url).searchParams;
            const after = Number(params.get('after'));
            requests.push(after);
            if (failNetwork && after === 1) throw new Error('network');
            const page = after === 0
                ? {items:[item('1', 10)], deleted:[], revision:1, more:true}
                : {items:[item('3', 30)], deleted:['2'], revision:3, more:false};
            return {ok:true,json:async()=>({sync_schema:1, epoch:'base', until:3, ...page})};
        }
    });
    vm.runInContext(fs.readFileSync('javascript/app/load.js','utf8'), context);
    const signal = new AbortController().signal;
    failNetwork = true;
    await assert.rejects(context.updateCatalogChanges(persisted,'catalog',context.currentUser,signal,()=>true));
    assert.equal(persisted.sync.revision,1);
    assert.equal(persisted.items.find(row=>row.id==='1').price,10);
    failNetwork = false;
    await context.updateCatalogChanges(persisted,'catalog',context.currentUser,signal,()=>true);
    assert.deepEqual(persisted.items.map(row=>row.id), ['1','3']);
    assert.deepEqual(requests, [0,1,1]);
    assert.equal(persisted.sync.revision,3);
    failSave = true;
    await assert.rejects(context.updateCatalogChanges(persisted,'catalog',context.currentUser,signal,()=>true));
    assert.equal(persisted.sync.revision,3);
    failSave = false;
    const previous = persisted;
    await context.updateCatalogChanges(persisted,'catalog',context.currentUser,signal,()=>false);
    assert.equal(persisted, previous);
    console.log('PASS: changed prices, new and deleted goods, page resume, failed disk write, cancelled session');
})().catch(error => {console.error(error);process.exitCode=1;});
