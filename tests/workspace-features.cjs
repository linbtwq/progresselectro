const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=path=>fs.readFileSync(path,'utf8');
(async()=>{
    const search=vm.createContext({APP_CONFIG:{pageSize:60},goodsData:[{code:'1',name:'Кабель ВВГ 3*2,5',barcodes:['00012']},{code:'2',name:'Лампа'}]});
    vm.runInContext(source('javascript/features/search.js'),search);
    assert.equal(search.localSearchGoods('3 х 2.5 кабель')[0].code,'1');
    assert.equal(search.localSearchGoods('кабель 3×2,5')[0].code,'1');
    assert.equal(search.localSearchGoods('rf,tkm')[0].code,'1');
    assert.equal(search.localSearchGoods('00012')[0].code,'1');
    search.goodsData[0].barcodes=['777'];assert.equal(search.localSearchGoods('777')[0].code,'1');

    const user={id:'employee'},data=new Map(),shown=[];
    let requests=0,active=0,max=0,status=200;
    const photo=vm.createContext({currentUser:user,navigator:{onLine:true},apiBase:'http://store',
        localDB:{load:async key=>data.get(key),save:async(key,value)=>data.set(key,value)},
        async fetchWithTimeout(){requests++;active++;max=Math.max(max,active);await new Promise(setImmediate);active--;return {ok:status===200,status,headers:{get:()=> 'image/jpeg'},blob:async()=>({size:10,tag:'new'})};}
    });
    vm.runInContext(source('javascript/features/goods-card.js'),photo);
    await Promise.all(['1','2','3','1'].map(code=>photo.readFreshGoodsPhoto(code,user,'photo:'+code)));
    assert.equal(requests,3);assert.equal(max,2,'photo requests must have a shared concurrency limit');
    const key='catalogPhoto:employee:4';data.set(key,{tag:'old'});data.set(key+':checked',0);
    photo.showGoodsPhoto=(img,blob)=>{shown.push(blob.tag);img.src=blob.tag;};
    const img={isConnected:true,dataset:{photoCode:'4'},src:null,getAttribute(){return this.src;},removeAttribute(){this.src=null;}};
    await photo.loadGoodsPhoto(img);assert.deepEqual(shown,['old','new']);
    const count=requests;await photo.loadGoodsPhoto(img);assert.equal(requests,count,'fresh photo must not be fetched again');
    data.set(key+':checked',0);status=500;await photo.loadGoodsPhoto(img);assert.equal(img.src,'new','server errors preserve the offline photo');
    status=404;await photo.loadGoodsPhoto(img);assert.equal(img.src,null);assert.equal(data.get(key),null,'confirmed missing photo invalidates cache');

    let draft=null,confirmed=false,prompt,opened=0;
    const history=vm.createContext({currentUser:user,navigator:{onLine:true},shipmentSending:false,shipmentReviewPending:false,
        readShipmentDraftItems:()=>draft?.items || [],shipmentDraftKey:()=> 'draft',pendingShipment:()=>null,showToast(){},
        localStorage:{setItem:(_,value)=>{draft=JSON.parse(value);}},newRequestId:()=> 'new-id',openShipmentPage:()=>{opened++;},
        isOrderableStock:item=>item.quantity>0 && item.price>0,sameShipmentSource:(a,b)=>a.organization_id===b.organization_id && a.store_id===b.store_id,
        apiBase:'http://store',shipmentTotal:items=>items.reduce((sum,item)=>sum+item.qty*item.price,0),
        showConfirmDialog:async options=>{prompt=options;return confirmed;},
        fetchWithTimeout:async(_,options)=>{assert.equal(options.method,undefined);return {ok:true,json:async()=>({prices:[{code:'1',stock_locations:[{organization_id:'org',store_id:'store',quantity:3,price:38}]}]})};}
    });
    vm.runInContext(source('javascript/features/invoiceHistory.js'),history);
    const record={number:'100',items:[{code:'1',name:'Кабель',qty:2,price:12},{code:'2',name:'Лампа',qty:1,price:3}]};
    await history.repeatHistoryOrder(record);assert.equal(draft,null);assert.match(prompt.message,/Лампа/);
    confirmed=true;await history.repeatHistoryOrder(record);assert.equal(draft.items.length,1);assert.equal(draft.items[0].price,38);assert.equal(opened,1);
    await history.repeatHistoryOrder(record);assert.equal(opened,1,'repeat must preserve an existing order');
    const elements=new Map(['diagnoseBtn','connectionReport','copyReportBtn','scannerTorch','scannerZoom','scannerZoomLabel'].map(id=>[id,{disabled:false,hidden:true,setAttribute(name,value){this[name]=value;}}]));
    const diagnostics=vm.createContext({currentUser:{id:'private-employee',pin:'private-pin'},APP_VERSION:'0.7.26',apiBase:'http://login:private-password@store/path?pin=private-query',URL,
        navigator:{onLine:true,userAgent:'test'},window:{},goodsData:[],document:{getElementById:id=>elements.get(id)},fetchWithTimeout:async()=>({ok:false,status:403})});
    vm.runInContext(source('javascript/features/workspace.js'),diagnostics);
    await diagnostics.diagnoseConnection();
    assert.match(elements.get('connectionReport').textContent,/403/);assert.doesNotMatch(elements.get('connectionReport').textContent,/private-/);
    assert.equal(elements.get('copyReportBtn').hidden,false);
    const applied=[];
    const camera=vm.createContext({document:{getElementById:id=>elements.get(id),addEventListener(){}},window:{},navigator:{},showToast(){}});
    vm.runInContext(source('javascript/scanner.js'),camera);
    camera.initScannerControls({getVideoTracks:()=>[{getCapabilities:()=>({torch:true,zoom:{min:1,max:4,step:.5}}),getSettings:()=>({zoom:2}),applyConstraints:async value=>applied.push(value)}]},0);
    await elements.get('scannerTorch').onclick();assert.equal(applied[0].advanced[0].torch,true);
    elements.get('scannerZoom').value=3;await elements.get('scannerZoom').onchange();assert.equal(applied[1].advanced[0].zoom,3);
    vm.runInContext('_scanSession++',camera);await elements.get('scannerTorch').onclick();assert.equal(applied.length,2);
    console.log('PASS: smart search, photo refresh and concurrency, safe repeat, diagnostic redaction, torch and zoom with session cancellation');
})().catch(error=>{console.error(error);process.exitCode=1;});
