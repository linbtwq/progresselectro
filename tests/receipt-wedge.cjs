const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

(async()=>{
    const row={line:1,code:'01',name:'Товар',expected:2,unit_factor:1,scan_codes:[]};
    const notice={textContent:'',classList:{toggle(){}}};
    let quantity=0;
    const context=vm.createContext({
        currentUser:{id:'test'},receiptState:{data:{lines:[row]},values:{}},
        receiptCanEdit:()=>true,receiptPositionActive:()=>false,receiptStage:()=>true,receiptScanActive:()=>true,
        fmt:String,window:{},navigator:{},
        document:{getElementById:id=>id==='receiptWedgeNotice'?notice:{hidden:false},querySelector:()=>null}
    });
    vm.runInContext(fs.readFileSync('javascript/features/receipt-scanner.js','utf8'),context);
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
