const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// проверяем загрузку порциями и поиск после отключения сети
(async () => {
    const data = new Map();
    const requests = [];
    let checkpoints=0;
    const navigator = {onLine: true};
    const localDB = {
        load: async key => data.get(key),
        save: async (key, value) => data.set(key, structuredClone(value)),
        saveCreatedGoods: async (user,product) => {
            const key='catalog:created:'+user,previous=data.get(key)||[];
            data.set(key,[...previous.filter(item=>item.id!==product.id),structuredClone(product)]);
        },
        saveCatalogCheckpoint:async(key,index,items,checkpoint)=>{checkpoints++;data.set(key+':page:'+index,structuredClone(items));data.set(key+':pending',structuredClone(checkpoint));},
        commitCatalog: async (key, value) => {
            data.set(key, structuredClone(value));
            data.delete(key + ':pending');
        }
    };
    const item = (code, barcodes = []) => ({id: code, code, name: 'Кабель ' + code, barcodes, stock_locations: []});
    let interrupted = true;
    let rejectPage = false;
    let secondPageRemoved = false;
    let createdOnServer = false;
    const reused = [];
    let cachedPagesSupported = false;
    let checkToken = 'window-one';
    const box = {classList:{add(){},remove(){}},dataset:{}};
    const ctx = vm.createContext({
        AbortController, setTimeout, clearTimeout, navigator, localDB,
        apiBase: 'http://store', APP_CONFIG:{loadTimeoutMs:100,pageSize:60}, currentUser:{id:'a'},
        document:{getElementById:()=>box}, goodsData:[], goodsIndexBuilt:false, goodsByCode:new Map(), goodsByBarcode:new Map(),
        isLoading:false, renderStatus(){}, setConnectionStatus(){}, showToast(){},
        rememberRecentSearch(){}, goodsCardHtml: row => row.name, fmt:String, escapeHtml:String,
        async fetchFrom1C(url) {
            const params = new URL(url).searchParams;
            if (params.has('sync')) {
                if (params.has('refresh')) checkToken += '-manual';
                return {ok:true, json:async()=>({sync_schema:0, ...(cachedPagesSupported ? {catalog_mode:'cached-pages',check_token:checkToken} : {})})};
            }
            const cursor = params.get('cursor');
            requests.push(cursor);
            if (cursor && rejectPage) return {ok:false,status:500};
            if (cursor && interrupted) throw new Error('disconnected');
            const page = cursor
                ? {schema:1, items:[item('2',['12345678','87654321'])], next_cursor:''}
                : {schema:1, items:[item('1'),...(createdOnServer ? [item('03',['AB 12'])] : [])], next_cursor:secondPageRemoved ? '' : '1'};
            page.fingerprint = cursor ? 'page-two' : createdOnServer ? 'page-one-created' : secondPageRemoved ? 'page-one-short' : 'page-one';
            if (params.get('fingerprint') === page.fingerprint) {
                delete page.items;
                page.unchanged = true;
                reused.push(cursor);
            }
            return {ok:true,json:async()=>page};
        }
    });
    for (const file of ['javascript/app/load.js','javascript/features/search.js']) {
        vm.runInContext(fs.readFileSync(file,'utf8'),ctx);
    }

    await ctx.loadGoodsData({silent:true});
    assert.equal(data.has('catalog:v1:a'), false);
    assert.equal(data.get('catalog:v1:a:pending').cursor, '1');
    assert.equal(checkpoints,1,'page and resume cursor are saved through the atomic checkpoint');
    interrupted = false;
    await ctx.loadGoodsData();
    assert.deepEqual(requests, ['', '1', '1']);
    assert.equal(data.get('catalog:v1:a').items.length, 2);
    rejectPage = true;
    const failedPage = await ctx.loadGoodsData({manual:true,silent:true});
    assert.equal(failedPage.kind, 'http');
    assert.equal(failedPage.status, 500);
    assert.equal(failedPage.cursor, '1');
    assert.deepEqual(reused, ['']);
    assert.equal(data.get('catalog:v1:a:pending').cursor, '1');
    assert.equal(data.get('catalog:v1:a').items.length, 2);
    rejectPage = false;
    await ctx.searchGoodsByBarcode('87654321');
    assert.match(box.innerHTML, /Кабель 2/);
    interrupted = true;
    await ctx.loadGoodsData({manual:true,silent:true});
    assert.equal(ctx.goodsData.length, 2);
    assert.equal(data.get('catalog:v1:a').items.length, 2);
    navigator.onLine = false;
    await ctx.runGoodsSearch('Кабель');
    assert.match(box.innerHTML, /Кабель 1.*Кабель 2/s);
    navigator.onLine = true;
    interrupted = false;
    await ctx.loadGoodsData({manual:true,silent:true});
    assert.ok(reused.includes('1'));
    secondPageRemoved = true;
    await ctx.loadGoodsData({manual:true,silent:true});
    assert.deepEqual(Array.from(ctx.goodsData, product => product.code), ['1']);
    assert.equal(data.get('catalog:v1:a').items.length, 1);
    // архивный товар, исчезнувший из серверных порций, не остаётся в офлайн-поиске и индексе штрихкодов
    navigator.onLine = false;
    ctx.emptyStateHtml = () => 'Немає товару';
    await ctx.searchGoodsByBarcode('87654321');
    assert.equal(vm.runInContext('_goodsResults.length',ctx),0);
    assert.equal(ctx.localSearchGoods('Кабель 2').length,0);
    navigator.onLine = true;
    // переход со старого журнала без удаления сохраненного каталога
    const stored = data.get('catalog:v1:a');
    stored.sync = {epoch:'old', revision:12};
    stored.savedAt = Date.now() - 600000;
    cachedPagesSupported = true;
    vm.runInContext('catalogCapabilityCheckedAt = 0', ctx);
    const previousCount = requests.length;
    await ctx.loadGoodsData({silent:true});
    assert.equal(requests.length, previousCount + 1);
    assert.equal(data.get('catalog:v1:a').sync, undefined);
    assert.equal(data.get('catalog:v1:a').items.length, 1);
    assert.ok(reused.includes(''));
    const countBeforeCheck = requests.length;
    vm.runInContext('catalogCapabilityCheckedAt = 0', ctx);
    await ctx.loadGoodsData({silent:true});
    assert.equal(requests.length, countBeforeCheck, 'unchanged cache token must skip page requests');
    checkToken = 'window-two';
    vm.runInContext('catalogCapabilityCheckedAt = 0', ctx);
    await ctx.loadGoodsData({silent:true});
    assert.equal(requests.length, countBeforeCheck + 1, 'expired server window must check page fingerprints');
    await ctx.loadGoodsData({manual:true,silent:true});
    assert.match(data.get('catalog:v1:a').checkToken, /manual/);
    const created=ctx.normalizeGoods({...item('03',['AB 12']),name:'Щойно створено'});
    navigator.onLine=false;
    assert.equal(await ctx.rememberCreatedGoods(created,ctx.currentUser),true);
    assert.equal(data.get('catalog:v1:a').items.length,1,'pending creation leaves server offsets and fingerprints intact');
    ctx.cancelGoodsLoad();
    ctx.goodsData=[];
    vm.runInContext('catalogSavedAt=0',ctx);
    await ctx.loadGoodsData({silent:true});
    await ctx.searchGoodsByBarcode('AB 12',{barcodeOnly:true});
    assert.match(box.innerHTML,/Щойно створено/,'new item survives a reload without a network connection');

    navigator.onLine=true;
    createdOnServer=true;
    await ctx.loadGoodsData({manual:true,silent:true});
    assert.deepEqual(Array.from(ctx.goodsData,product=>product.code),['1','03']);
    assert.equal(ctx.goodsData[1].name,'Кабель 03','server snapshot takes precedence once it confirms the item');
    ctx.cancelGoodsLoad();
    ctx.currentUser={id:'b'};
    ctx.goodsData=[];
    vm.runInContext('catalogSavedAt=0',ctx);
    navigator.onLine=false;
    await ctx.loadGoodsData({silent:true});
    const standalone=ctx.normalizeGoods(item('04',['CASE 24']));
    assert.equal(await ctx.rememberCreatedGoods(standalone,ctx.currentUser),true);
    ctx.cancelGoodsLoad();
    ctx.goodsData=[];
    await ctx.loadGoodsData({silent:true});
    assert.deepEqual(Array.from(ctx.goodsData,product=>product.code),['04'],'created goods are restored without a full snapshot and stay scoped to their user');
    console.log('PASS: catalog resume, complete snapshot, alternate barcode, offline search, failed refresh preserves data');
})().catch(error => { console.error(error); process.exitCode = 1; });
