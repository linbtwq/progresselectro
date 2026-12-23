const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

(async()=>{
    const row={line:1,code:'01',name:'Товар',expected:2,unit_factor:1,scan_codes:[{barcode:'00123456',factor:1,variant_id:''}]};
    const notice={textContent:'',classList:{toggle(){}}};
    let quantity=0;
    const context=vm.createContext({
        currentUser:{id:'test'},receiptState:{data:{lines:[row]},values:{}},
        receiptCanEdit:()=>true,receiptPositionActive:()=>false,receiptStage:()=>true,receiptScanActive:()=>true,
        fmt:String,window:{},navigator:{},receiptQuantity:value=>Number(value),
        document:{getElementById:id=>id==='receiptWedgeNotice'?notice:{hidden:false},querySelector:()=>null}
    });
    vm.runInContext(fs.readFileSync('javascript/features/receipt-scanner.js','utf8'),context);
    const scan=context.handleReceiptScan;
    context.receiptScanActive=()=>true;
    context.receiptCountAfterScan=(_row,_values,delta)=>quantity+delta;
    context.applyReceiptScanValue=(_row,value)=>{quantity=value;};
    context.handleReceiptScan=async(code,found)=>{if(code==='00123456')found([row],code);};
    vm.runInContext(fs.readFileSync('javascript/features/receipt-wedge.js','utf8'),context);
    const settings={prefix:'',suffix:'',end:'auto',delay:90};
    const frame=(code,intervals,end,overrides={})=>context.receiptWedgeFrame(Array.from(code),intervals,end,{...settings,...overrides});
    assert.equal(frame('00123456',Array(7).fill(7),'Enter').code,'00123456');
    assert.equal(frame('00123456',Array(7).fill(7),'Tab').code,'00123456');
    assert.equal(frame('00123456',Array(7).fill(7),'idle').code,'00123456');
    assert.equal(frame('00123456',[7,7,70,7,7,7,7],'Enter'),null);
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
    await Promise.all([context.enqueueReceiptWedge('00123456'),context.enqueueReceiptWedge('unknown'),context.enqueueReceiptWedge('00123456')]);
    assert.equal(quantity,2,'an unknown barcode does not stop a repeated scan');
    await context.enqueueReceiptWedge('00123456');
    assert.equal(quantity,2,'scans cannot exceed the open amount');
    assert.match(notice.textContent,/Перевищено/);

    const packageCode='BOX12';
    const invoiceRow={...row,product_id:'product',expected:30,variant_id:'v1',barcodes:['00123456']};
    const invoice={revision:'v1',partial_schema:1,document:{id:'invoice',source_type:'supplier_invoice'},lines:[invoiceRow]};
    let reads=0,factor=12,revision='v1',variant='v1';
    Object.assign(context,{
        AbortController,handleReceiptScan:scan,receiptState:{data:invoice,values:{}},
        buildGoodsIndex(){},goodsByBarcode:new Map([[packageCode,[{id:'product',code:'01'}]]]),
        receiptSourceType:data=>data.document.source_type,validReceipt:()=>true,receiptReadOnly:()=>false,
        saveReceiptCache:async()=>{},updateReceiptSummary(){},receiptResponse:async response=>response,
        receiptRequest:async(params,_user,options)=>{
            reads++;
            assert.equal(params.receipt,'invoice');
            assert.equal(params.partial,'1');
            assert.equal(options.sourceType,'supplier_invoice');
            return {...invoice,revision,lines:[{...invoiceRow,barcodes:[...invoiceRow.barcodes,packageCode],
                scan_codes:[...invoiceRow.scan_codes,{barcode:packageCode,factor,variant_id:variant}]}]};
        }
    });
    vm.runInContext('receiptScanFlow={user:currentUser,data:receiptState.data,sequence:0}',context);
    quantity=0;
    await context.enqueueReceiptWedge(packageCode);
    assert.equal(quantity,0,'offline catalog-only scan must not assume one piece');
    assert.equal(reads,0);
    assert(!invoiceRow.barcodes.includes(packageCode),'unverified mapping must not enter the draft');
    context.navigator.onLine=true;
    variant='v2';
    await context.enqueueReceiptWedge(packageCode);
    assert.equal(quantity,0,'a different characteristic must not be counted');
    variant='v1';
    await context.enqueueReceiptWedge(packageCode);
    assert.equal(quantity,12,'the first scan uses the authoritative unit coefficient');
    assert.equal(invoiceRow.scan_codes.at(-1).factor,12);
    context.navigator.onLine=false;
    await context.enqueueReceiptWedge(packageCode);
    assert.equal(quantity,24,'subsequent offline scans use the verified mapping');
    assert.equal(reads,2);
    await context.enqueueReceiptWedge(packageCode);
    assert.equal(quantity,24,'a package cannot exceed the stage balance');
    context.navigator.onLine=true;
    invoiceRow.scan_codes=invoiceRow.scan_codes.filter(record=>record.barcode!==packageCode);
    revision='v2';
    await context.enqueueReceiptWedge(packageCode);
    assert.equal(quantity,24,'changed receipt cannot receive an automatic increment');
    assert.equal(context.receiptState.conflict,true);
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
    console.log('PASS: HID frames, timing, suffixes, leading zeros, GS1, consecutive scans and quantity limits');
})().catch(error=>{console.error(error);process.exitCode=1;});
