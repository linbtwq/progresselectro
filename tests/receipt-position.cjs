const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
(async()=>{
    const user={id:'employee'},elements=new Map(),drafts=new Map();
    const element=id=>{
        if(!elements.has(id))elements.set(id,{value:'',textContent:'',hidden:false,disabled:false,innerHTML:'',dataset:{},focus(){},scrollIntoView(){},replaceChildren(){},setAttribute(){},querySelector:()=>null,classList:{add(){},remove(){},toggle(){},contains:()=>false}});
        return elements.get(id);
    };
    const row=(line,expected)=>({line,product_id:'p'+line,code:String(line),name:'Товар '+line,expected,quantity:expected,unit:'шт',barcodes:['code'+line]});
    const data={receipt_schema:1,acceptance_schema:1,revision:'v1',readonly:false,document:{id:'receipt',accepted:false},lines:[row(1,10),row(2,3)]};
    let cameraClosed=0,cameraResumed=0,navigated=null,confirm=false,posted=0;
    let now=1000,tick,closeCamera;
    const ctx=vm.createContext({console,currentUser:user,goodsData:[],_goodsResults:[],goodsIndexBuilt:false,fmt:String,escapeHtml:String,
        navigator:{onLine:true},AbortController,document:{getElementById:element,querySelectorAll:()=>[],querySelector:()=>null},
        readJsonSafe:(key,fallback)=>drafts.has(key)?JSON.parse(drafts.get(key)):fallback,
        localStorage:{setItem:(key,value)=>drafts.set(key,value),removeItem:key=>drafts.delete(key)},
        localDB:{saveGoodsBarcodes:async()=>{}},saveReceiptCache:async()=>{},showConfirmDialog:async()=>confirm,
        Date:{now:()=>now},setInterval(callback){tick=callback;return 1;},clearInterval(){tick=null;},
        closeBarcodeScanner(){cameraClosed++;const onClose=closeCamera;closeCamera=null;onClose?.();},getTopModal:()=>null,showToast(){},testData:data
    });
    for(const file of ['receipts','receipt-scanner','receipt-position'])vm.runInContext(fs.readFileSync('javascript/features/'+file+'.js','utf8'),ctx);
    const run=source=>vm.runInContext(source,ctx);
    const reset=()=>run('receiptState.data=testData;receiptState.values={};receiptState.savedValues={};receiptState.conflict=false;receiptState.saving=false;receiptState.review=false;receiptPositionState={user:currentUser,data:testData,line:1,mode:"idle",operation:"replace"};receiptScanFlow={user:currentUser,data:testData,history:[],sequence:0};receiptScanStep=null');
    ctx.renderReceiptLines=()=>{};reset();
    data.lines[0].article='ART-001';
    data.lines[1].article='ART-002';
    const openMatch=ctx.openReceiptPositionMatch,scan=ctx.handleReceiptScan,chooseMatch=ctx.showReceiptScanChoice;
    let manualLine,scanned,choices;
    ctx.openReceiptPositionMatch=row=>{manualLine=row.line;};
    ctx.handleReceiptScan=code=>{scanned=code;};
    ctx.showReceiptScanChoice=(_code,rows,_unknown,_selecting,manual)=>{choices={lines:Array.from(rows,row=>row.line),manual};};
    ctx.findReceiptPosition('2');assert.equal(manualLine,2,'manual code locates another invoice row');
    ctx.findReceiptPosition('art-001');assert.equal(manualLine,1,'article search is case-insensitive');
    ctx.findReceiptPosition('code2');assert.equal(scanned,'code2','known barcode keeps scan behavior');
    data.lines[1].article='ART-001';
    ctx.findReceiptPosition('ART-001');assert.deepEqual(choices,{lines:[1,2],manual:true});
    Object.assign(ctx,{openReceiptPositionMatch:openMatch,handleReceiptScan:scan,showReceiptScanChoice:chooseMatch});
    ctx.receiptPositionScanned(data.lines[1],'code2');
    assert.equal(run('receiptPositionState.mode'),'wrong');assert.equal(Object.keys(run('receiptState.values')).length,0,'wrong item cannot alter actual quantities');
    assert(element('positionConfirm').disabled);
    ctx.receiptPositionScanned(data.lines[0],'code1');
    assert.equal(run('receiptPositionState.mode'),'quantity');assert(element('positionConfirm').disabled,'blank quantity is not zero confirmation');
    assert.equal(element('positionCamera').hidden,false,'camera preview remains visible while entering quantities');
    assert.equal(ctx.receiptPositionCanScan(),false,'decoding must wait for quantity confirmation');
    for(const key of ['0',',','1','2','5','9'])ctx.handleReceiptPositionKey(key);
    assert.equal(element('positionQuantity').value,'0,125','keypad must limit fractions to three digits');
    assert.equal(ctx.receiptPositionTotal('0,125'),0.125);
    run('receiptState.values[1]="2"');assert.equal(ctx.receiptPositionTotal('0,125'),2.125,'scan adds to already counted stock');
    ctx.beginReceiptPositionQuantity(false);element('positionQuantity').value='0';ctx.updateReceiptPositionQuantity();
    assert.equal(ctx.receiptPositionTotal('0'),0,'manual input replaces the count');assert(!element('positionConfirm').disabled);
    ctx.openReceiptPosition=line=>{navigated=line;};
    await ctx.confirmReceiptPosition();assert.equal(run('receiptState.values[1]'),'0');assert.equal(navigated,2);
    assert.equal(JSON.parse(drafts.get('receiptDraft:employee:receipt')).values[1],'0');
    run('receiptState.view="difference"');assert(ctx.receiptLineVisible(data.lines[0]));assert(!ctx.receiptLineVisible(data.lines[1]));
    run('receiptState.view="pending"');assert(!ctx.receiptLineVisible(data.lines[0]));assert(ctx.receiptLineVisible(data.lines[1]));
    run('receiptPositionState.mode="manual"');element('positionQuantity').value='4';navigated=null;
    await ctx.leaveReceiptPosition('next');assert.equal(navigated,null,'canceling navigation keeps an unconfirmed quantity');
    assert.equal(element('positionQuantity').value,'4');assert.equal(run('receiptState.values[1]'),'0');
    confirm=true;await ctx.leaveReceiptPosition('next');assert.equal(navigated,2);assert.equal(run('receiptState.values[1]'),'0','leaving cannot apply an unconfirmed number');
    reset();ctx.openBarcodeScanner=async()=>ctx.receiptPositionScanned(data.lines[0],'code1');
    await ctx.startReceiptPositionCamera();assert.equal(run('receiptPositionState.mode'),'quantity','instant recognition must not be overwritten by camera fallback');
    reset();
    element('positionCamera').querySelector=()=>closeCamera ? {} : null;
    ctx.openBarcodeScanner=async (_batch,_handler,options)=>{closeCamera=options.onClose;};
    await ctx.startReceiptPositionCamera();
    assert.equal(element('positionCameraTime').textContent,'60 с');
    run('receiptState.values[1]="2"');
    now+=59000;tick();
    assert.equal(element('positionCameraTime').textContent,'1 с');
    now+=1000;tick();
    assert.equal(tick,null);
    assert.equal(element('positionCameraStop').hidden,true);
    assert.equal(run('receiptState.values[1]'),'2','camera timeout preserves quantities');
    await ctx.startReceiptPositionCamera();
    assert.equal(element('positionCameraTime').textContent,'60 с');
    ctx.closeReceiptPosition();
    assert.equal(tick,null,'leaving the position stops the camera timer');
    element('positionCamera').querySelector=()=>null;
    reset();ctx.resumeReceiptCamera=()=>{cameraResumed++;};
    ctx.receiptRequest=async()=>{posted++;return {};};ctx.receiptResponse=async()=>({ok:true,barcodes:[{barcode:'NEW'}],scan_code:{barcode:'NEW',factor:1,variant_id:''}});
    run('receiptScanStep={mode:"barcode",code:"NEW",selected:testData.lines[0],busy:false}');
    await ctx.submitReceiptScanChoice();assert.equal(posted,1);assert.equal(cameraResumed,0,'saving a barcode must proceed to quantity entry');assert.equal(run('receiptPositionState.mode'),'quantity');
    assert.equal(element('positionQuantity').value,'');assert(element('positionConfirm').disabled);
    reset();let release;ctx.openBarcodeScanner=()=>new Promise(resolve=>release=resolve);
    const opening=ctx.startReceiptPositionCamera();run('receiptPositionState={user:currentUser,data:testData,line:2,mode:"scanning"}');
    const beforeClose=cameraClosed;release();await opening;assert.equal(cameraClosed,beforeClose,'late camera response cannot stop the next position camera');
    reset();run('receiptState.data.readonly=true');const beforePosted=posted;await ctx.confirmReceiptPosition();assert.equal(posted,beforePosted);
    reset();run('receiptState.data.readonly=false;receiptState.data.document.accepted=true');await ctx.confirmReceiptPosition();assert.equal(posted,beforePosted,'accepted flag alone blocks scanner quantity changes');assert.equal(ctx.receiptPositionCanScan(),false);
    let detections=0,handled=0,scheduled=0,allowed=false,finishDetection;
    const camera=vm.createContext({console,navigator:{},setTimeout:()=>++scheduled,clearTimeout(){},document:{addEventListener(){},getElementById:id=>id==='scannerVideo'?{paused:false,ended:false,readyState:4}:{classList:{contains:()=>true}}}});
    vm.runInContext(fs.readFileSync('javascript/scanner.js','utf8'),camera);
    camera.canScan=()=>allowed;camera.detect=()=>{detections++;return new Promise(resolve=>finishDetection=resolve);};camera.handle=()=>{handled++;};
    vm.runInContext('_barcodeDetector={detect};scannerCanScan=canScan;scannerResultHandler=handle;scannerContinuous=true',camera);
    await camera.startScanLoop();assert.equal(detections,0,'paused recognition must not spend work on frames');assert(scheduled>0);
    allowed=true;const detecting=camera.startScanLoop();allowed=false;const beforeSchedule=scheduled;
    finishDetection([{rawValue:'late-frame'}]);await detecting;
    assert.equal(handled,0,'an in-flight frame cannot interrupt quantity entry');assert(scheduled>beforeSchedule,'paused camera must schedule a future recognition attempt');
    console.log('PASS: wrong item protection, explicit zero, decimal keypad, additive scans, manual replacement, draft save, row filters, navigation cancellation, camera transitions, visible preview, paused recognition, stale frame/camera and readonly');
})().catch(error=>{console.error(error);process.exitCode=1;});
