const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

(async()=>{
    const row={line:1,code:'01',name:'Товар',expected:2,unit_factor:1,scan_codes:[{barcode:'00123456',factor:1,variant_id:''}]};
    const notice={textContent:'',classList:{toggle(){},remove(){}}};
    const scanned=[];
    const context=vm.createContext({
        currentUser:{id:'test'},receiptState:{data:{lines:[row]},values:{}},
        receiptCanEdit:()=>true,receiptPositionActive:()=>false,receiptStage:()=>true,receiptScanActive:()=>true,
        fmt:String,window:{},navigator:{},receiptQuantity:value=>Number(value),
        document:{getElementById:id=>id==='receiptWedgeNotice'?notice:{hidden:false},querySelector:()=>null}
    });
    vm.runInContext(fs.readFileSync('javascript/features/receipt-scanner.js','utf8'),context);
    context.receiptScanActive=()=>true;
    context.handleReceiptScan=async code=>{
        scanned.push(code);
        vm.runInContext('receiptScanStep={mode:"quantity"}',context);
    };
    vm.runInContext(fs.readFileSync('javascript/features/receipt-wedge.js','utf8'),context);
    const settings={prefix:'',suffix:'',end:'auto',delay:90};
    const frame=(code,intervals,end,overrides={})=>context.receiptWedgeFrame(Array.from(code),intervals,end,{...settings,...overrides});
    assert.equal(frame('00123456',Array(7).fill(7),'Enter').code,'00123456');
    assert.equal(frame('00123456',Array(7).fill(7),'Tab').code,'00123456');
    assert.equal(frame('00123456',Array(7).fill(7),'idle').code,'00123456');
    assert.equal(frame('00123456',[7,7,70,7,7,7,7],'Enter'),null);
    assert.equal(frame('012',[70,70],'Enter',{mode:'wedge'}).code,'012');
    assert.equal(frame('012',[7,7],'Enter').code,'012');
    assert.equal(frame('7',[],'Tab').code,'7');
    assert.equal(frame('012',[7,7],'idle'),null,'auto mode does not treat short unframed keyboard bursts as a scan');
    assert.equal(frame('012',[7,7],'idle',{end:'idle'}).code,'012');
    assert.equal(context.receiptWedgeFrame(['0','1','2'],[],'idle',settings,true).code,'012','the dedicated input accepts short scans without a terminator');
    assert.equal(frame('00123456',Array(7).fill(7),'Tab',{end:'Enter'}),null);
    assert.equal(frame('>00123456#',Array(9).fill(8),'suffix',{prefix:'>',suffix:'#'}).code,'00123456');
    assert.equal(frame('0100012345678905\x1d10A',[],'Enter').raw,'0100012345678905\x1d10A');
    assert(Array.from(context.receiptBarcodeCandidates(']C1010001234567890510A')).includes('00012345678905'));
    assert.match(context.receiptDiagnosticMessage(['Unidentified [–/229]'],'',''),/ще не отримано/);
    assert.match(context.receiptDiagnosticMessage(['Unidentified [–/229]'],'00123456',''),/текстовий ввід/);
    assert.match(context.receiptDiagnosticMessage([],'','00123456'),/через Intent/);
    assert.equal(context.summarizeDiagnosticKeys(['ArrowDown','ArrowDown','Enter']), 'ArrowDown ×2 · Enter');
    await Promise.all([context.enqueueReceiptWedge('00123456'),context.enqueueReceiptWedge('012'),context.enqueueReceiptWedge('SECOND')]);
    assert.deepEqual(scanned,['00123456'],'queue pauses until the first quantity is confirmed');
    for (const code of ['012','SECOND']) {
        vm.runInContext('receiptScanStep=null',context);
        await context.drainReceiptWedge();
        assert.equal(scanned.at(-1),code);
    }
    assert.equal(context.receiptScanSuggestedQuantity(row,'00123456'),1);
    assert.equal(context.receiptScanSuggestedQuantity({...row,scan_codes:[{barcode:'BOX',factor:12,variant_id:''}]},'BOX'),12);
    const events = new Map(), css = new Map(), classes = new Map();
    const listen = target => (event, callback) => events.set(target + ':' + event, callback);
    const viewport = {height: 618, addEventListener: listen('visual')};
    const window = {innerHeight: 618, innerWidth: 361, visualViewport: viewport, addEventListener: listen('window')};
    const document = {
        activeElement: null,
        addEventListener: listen('document'),
        documentElement: {
            classList: {toggle: (name, active) => classes.set(name, active)},
            style: {setProperty: (name, value) => css.set(name, value), removeProperty: name => css.delete(name)}
        }
    };
    Object.assign(context, {window, document});
    context.initReceiptWedgeViewport();
    document.activeElement = {matches: () => true};
    events.get('document:focusin')();
    assert.equal(classes.get('wedge-keyboard-open'), false, 'hardware input focus alone does not hide navigation');
    viewport.height = 315;
    events.get('visual:resize')();
    assert.equal(classes.get('wedge-keyboard-open'), true);
    assert.equal(css.get('--wedge-viewport-height'), '315px');
    document.activeElement = null;
    viewport.height = 618;
    events.get('visual:resize')();
    assert.equal(classes.get('wedge-keyboard-open'), false);
    assert.equal(css.has('--wedge-viewport-height'), false);
    window.visualViewport = undefined;
    context.initReceiptWedgeViewport();
    document.activeElement = {matches: () => true};
    window.innerHeight = 315;
    events.get('window:resize')();
    assert.equal(classes.get('wedge-keyboard-open'), true, 'WebView resizing the layout viewport also works');
    const fields=new Map(),manualKeys=[];
    const field=id=>{
        if(!fields.has(id))fields.set(id,{id,dataset:{},classList:{contains:()=>false,add(){},remove(){}},addEventListener:listen(id),add(){},appendChild(){}});
        return fields.get(id);
    };
    Object.assign(document,{getElementById:id=>id==='receiptWedgeNotice'?notice:field(id),querySelector:()=>null,createElement:field});
    field('receiptsPage').hidden=false;
    field('catalogPage').hidden=true;
    document.documentElement.classList.contains=name=>classes.get(name)===true;
    const input=field('positionQuantity');input.matches=()=>true;
    document.activeElement=input;
    let now=0,idle;
    Object.assign(context,{Option:function(){},MutationObserver:class{observe(){}},innerWidth:361,localStorage:{getItem:()=>null},renderGoodsSearchPrompt(){},
        performance:{now:()=>now},setTimeout:fn=>{idle=fn;return 1;},clearTimeout:()=>{idle=null;},
        handleReceiptPositionKey:key=>manualKeys.push(key),receiptPositionActive:()=>true,focusReceiptPositionControl(){}});
    vm.runInContext('receiptScanStep=null;var receiptPositionState={mode:"quantity"}',context);
    const nativeEvents=new Map(),nativeStarts=[];
    let nativeStops=0;
    window.Capacitor={isPluginAvailable:name=>name==='ScannerDiagnostics',Plugins:{ScannerDiagnostics:{
        startReceiptIntent:async options=>{nativeStarts.push(options);},stopReceiptIntent:async()=>{nativeStops++;},
        addListener(name,handler){nativeEvents.set(name,handler);return {remove:async()=>{}};}
    }}};
    context.initReceiptWedge();
    await Promise.resolve();
    assert.deepEqual([...nativeEvents.keys()],['receiptBarcode','receiptScannerResumed']);
    const type=(key,gap=7)=>{
        now+=gap;
        const event={key,target:input,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;}};
        events.get('document:keydown')(event);
        return event.defaultPrevented;
    };
    for(const key of '4827')assert.equal(type(key),true);
    assert.equal(type('Enter'),true,'scanner Enter must not confirm the open quantity');
    assert.deepEqual(manualKeys,[],'digits of a barcode never enter the focused quantity');
    assert.deepEqual(Array.from(vm.runInContext('receiptWedgeQueue',context),task=>task.code),['4827']);
    assert.equal(type('6',1000),true);idle();
    assert.deepEqual(manualKeys,['6'],'a separated manual keystroke still edits the quantity');
    assert.equal(type('Enter',150),false,'a separate manual Enter can confirm');
    const injection={target:input,inputType:'insertText',data:'109876',defaultPrevented:false,preventDefault(){this.defaultPrevented=true;}};
    events.get('document:beforeinput')(injection);
    assert.equal(injection.defaultPrevented,true);
    idle();
    assert.deepEqual(Array.from(vm.runInContext('receiptWedgeQueue',context),task=>task.code),['4827','109876']);
    assert.equal(vm.runInContext('receiptWedgeTextInput',context),true);
    vm.runInContext('receiptWedgeSettings.end="Enter"',context);
    events.get('document:beforeinput')({...injection,data:'4567'});
    assert.equal(type('Enter'),true);
    assert.deepEqual(Array.from(vm.runInContext('receiptWedgeQueue',context),task=>task.code),['4827','109876','4567']);

    const native=window.Capacitor.Plugins.ScannerDiagnostics;
    const queue=()=>Array.from(vm.runInContext('receiptWedgeQueue',context),task=>task.code);
    const sync=()=>vm.runInContext('syncReceiptIntent()',context);
    const broadcast=code=>nativeEvents.get('receiptBarcode')({action:'scan.rcv.message',code});
    vm.runInContext('receiptWedgeSettings.end="auto";receiptWedgeQueue.length=0',context);
    await sync();
    assert.equal(nativeStarts[0].action,'scan.rcv.message','auto mode listens for the stock TSD broadcast');
    assert.equal(nativeStarts[0].extra,'barocode');
    assert.equal(nativeStarts[0].automatic,true);
    broadcast('0001234567890');
    await context.enqueueReceiptWedge('0001234567890','keyboard');
    broadcast('0001234567890');
    broadcast('0001234567890');
    assert.deepEqual(queue(),['0001234567890','0001234567890','0001234567890'],'paired deliveries are collapsed but repeat scans are kept');
    await context.enqueueReceiptWedge('NEXT','keyboard');
    broadcast('NEXT');
    assert.deepEqual(queue(),['0001234567890','0001234567890','0001234567890','NEXT'],'pairing also works when the keyboard arrives first');
    field('settingsMenu').classList.contains=()=>true;
    await sync();
    broadcast('SETTINGS');
    assert.equal(nativeStops,1);assert(!queue().includes('SETTINGS'));
    field('settingsMenu').classList.contains=()=>false;

    let finishStart,startsAfterPause=0;
    native.startReceiptIntent=options=>{
        nativeStarts.push(options);
        if(++startsAfterPause===1)return new Promise(resolve=>{finishStart=resolve;});
        return Promise.resolve();
    };
    const opening=sync();await new Promise(setImmediate);
    assert.equal(typeof finishStart,'function');
    nativeEvents.get('receiptScannerResumed')();
    finishStart();await opening;await sync();
    assert.equal(startsAfterPause,2,'resume invalidates an unfinished native registration');
    vm.runInContext('receiptWedgeSettings.mode="wedge"',context);
    await sync();broadcast('BROADCAST_DISABLED');
    assert.equal(nativeStops,2);assert(!queue().includes('BROADCAST_DISABLED'));

    const catalogScans=[];
    let modal=false;
    context.getTopModal=()=>modal ? {} : null;
    context.searchGoodsByBarcode=async(code,options)=>catalogScans.push([code,options.barcodeOnly]);
    field('receiptsPage').hidden=true;
    field('catalogPage').hidden=false;
    vm.runInContext('receiptWedgeSettings.mode="auto"',context);
    const beforeCatalog=queue();
    await sync();broadcast(' 0001234567890 ');
    assert.deepEqual(catalogScans,[['0001234567890',true]],'catalog broadcasts use exact barcode lookup with leading zeros');
    assert.deepEqual(queue(),beforeCatalog);
    const catalogKey=key=>{
        now+=8;
        const event={key,target:field('catalogPage'),defaultPrevented:false,preventDefault(){this.defaultPrevented=true;}};
        events.get('document:keydown')(event);
        return event.defaultPrevented;
    };
    for(const key of '0001234567890')catalogKey(key);
    assert.equal(catalogKey('Enter'),true);
    assert.equal(catalogScans.length,1,'catalog pairing suppresses the matching keyboard delivery');
    for(const key of '0012')catalogKey(key);
    assert.equal(catalogKey('Enter'),true);
    assert.deepEqual(catalogScans.at(-1),['0012',true],'a keyboard scanner uses the same catalog lookup');
    nativeEvents.get('receiptBarcode')({action:'com.datalogic.decodewedge.decode_action',code:'vendor-001'});
    assert.deepEqual(catalogScans.at(-1),['vendor-001',true],'Auto accepts a verified vendor channel from the native bridge');
    vm.runInContext('receiptWedgeSettings.mode="intent"',context);
    await sync();assert.equal(nativeStarts.at(-1).automatic,false);
    nativeEvents.get('receiptBarcode')({action:'com.datalogic.decodewedge.decode_action',code:'OTHER'});
    assert.equal(catalogScans.length,3,'manual intent mode ignores broadcasts outside its configured action');
    modal=true;broadcast('MODAL');modal=false;
    document.querySelector=selector=>selector==='dialog[open]' ? {} : null;
    broadcast('DIALOG');document.querySelector=()=>null;
    field('settingsMenu').classList.contains=()=>true;broadcast('DIAGNOSTIC');field('settingsMenu').classList.contains=()=>false;
    field('catalogPage').hidden=true;await sync();broadcast('ORDERS');
    assert.equal(catalogScans.length,3,'scans within a dialog, settings or another screen do not start a catalog search');
    console.log('PASS: HID frames, timing, suffixes, leading zeros, GS1, consecutive scans and quantity limits');
})().catch(error=>{console.error(error);process.exitCode=1;});
