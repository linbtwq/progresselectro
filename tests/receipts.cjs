const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
(async()=>{
    const user={id:'employee'},storage=new Map(),elements=new Map(),db=new Map();
    const element=id=>{if(!elements.has(id))elements.set(id,{textContent:'',value:'',hidden:false,disabled:false,classList:{toggle(){}},replaceChildren(){}});return elements.get(id);};
    let confirmed=false,posted=0,mode='ok',payload;
    const data={receipt_schema:1,revision:'version-one',readonly:false,document:{id:'receipt-id',number:'001'},lines:[
        {line:1,product_id:'product-1',code:'1',name:'Кабель',unit:'м',expected:10,quantity:10,barcodes:['0001']},
        {line:2,product_id:'product-2',code:'2',name:'Лампа',unit:'шт',expected:3,quantity:3,barcodes:['0002']} ]};
    const ctx=vm.createContext({console,currentUser:user,shipmentSending:false,shipmentReviewPending:false,URLSearchParams,AbortController,setTimeout,clearTimeout,APP_CONFIG:{loadTimeoutMs:100,sendTimeoutMs:100},
        navigator:{onLine:true},document:{getElementById:element,querySelectorAll:()=>[]},fmt:String,
        readJsonSafe:(key,fallback)=>storage.has(key)?JSON.parse(storage.get(key)):fallback,
        localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
        localDB:{save:async(key,value)=>db.set(key,structuredClone(value)),load:async key=>db.get(key),remove:async key=>db.delete(key),keys:async prefix=>[...db.keys()].filter(key=>key.startsWith(prefix))},apiBase:'http://store',showConfirmDialog:async()=>confirmed,
        async fetchWithTimeout(url,options){posted++;payload=JSON.parse(options.body);assert.equal(options.method,'POST');assert.match(url,/action=receipt/);
            if(mode==='timeout')throw new Error('Failed to fetch');
            if(mode==='conflict')return {ok:false,status:409,json:async()=>({error:'Накладну змінив інший співробітник'})};
            return {ok:true,json:async()=>({...data,ok:true,revision:'version-two',lines:mode==='same' ? data.lines : [{...data.lines[0],quantity:0},data.lines[1]]})};
        }
    });
    vm.runInContext(fs.readFileSync('javascript/core/utils.js','utf8'),ctx);
    vm.runInContext(fs.readFileSync('javascript/features/receipt-cache.js','utf8'),ctx);
    vm.runInContext(fs.readFileSync('javascript/features/receipts.js','utf8'),ctx);
    for(const date of ['2026-12-02 16:06:24','02.12.2026 16:06:24','02.12.2026','2026-12-02'])assert.equal(ctx.receiptCardDate(date),'02.12.2026');
    assert.equal(ctx.receiptCardDate('31.11.2026'),'—');assert.equal(ctx.receiptCardDate(null),'—');
    assert.match(ctx.receiptCardAmount(1200),/1\s200,00 ₴/);assert.match(ctx.receiptCardAmount('1 200,00'),/1\s200,00 ₴/);
    assert.equal(ctx.receiptCardAmount(null),'—');assert.equal(ctx.receiptCardAmount(''),'—');assert.equal(ctx.receiptCardAmount(0),'0,00 ₴');
    for(const [value,expected] of [['0',0],['1,25',1.25],['2.125',2.125],['-1',null],['1e3',null],['1.1234',null],['',null],['1000000000',null]])assert.equal(ctx.receiptQuantity(value),expected);
    assert.equal(ctx.validReceipt(data),true);assert.equal(ctx.validReceipt({...data,lines:[data.lines[0],data.lines[0]]}),false);
    ctx.testData=data;vm.runInContext('receiptState.data=testData;receiptState.values={1:"0"}',ctx);
    ctx.renderReceiptDocument=()=>{};
    await ctx.submitReceipt();assert.equal(posted,0,'cancel must not write');
    confirmed=true;mode='conflict';await ctx.submitReceipt();assert.equal(posted,1);
    assert.equal(vm.runInContext('receiptState.conflict',ctx),true);assert(storage.has('receiptDraft:employee:receipt-id'));
    assert.equal(payload.lines.length,1);assert.equal(payload.lines[0].quantity,0);assert.equal(payload.lines[0].product_id,'product-1');assert.equal(payload.revision,'version-one');
    await ctx.submitReceipt();assert.equal(posted,1,'conflict requires reload before next write');
    vm.runInContext('receiptState.conflict=false',ctx);mode='timeout';await ctx.submitReceipt();assert(storage.has('receiptDraft:employee:receipt-id'));
    mode='ok';await ctx.submitReceipt();assert.equal(JSON.parse(storage.get('receiptDraft:employee:receipt-id')).status,'saved');
    assert.equal(vm.runInContext('receiptState.data.lines[0].quantity',ctx),0);
    assert.equal(vm.runInContext('receiptState.saving',ctx),false);
    assert.equal(element('receiptSave').disabled,true,'acknowledged rows cannot be sent again');
    assert.equal(element('receiptSave').textContent,'Збережено в 1С');
    const acknowledged=posted;await ctx.submitReceipt();assert.equal(posted,acknowledged,'direct repeated call must not POST either');
    vm.runInContext('receiptState.values[1]="2"',ctx);ctx.saveReceiptDraft();ctx.updateReceiptSummary();
    assert.equal(element('receiptSave').disabled,false,'editing a saved row enables sending');
    assert.equal(JSON.parse(storage.get('receiptDraft:employee:receipt-id')).savedValues[1],'0');
    vm.runInContext('receiptState.values[1]="0"',ctx);ctx.saveReceiptDraft();ctx.updateReceiptSummary();
    assert.equal(element('receiptSave').disabled,true,'returning to the acknowledged quantity cancels the pending change');
    const restored=JSON.parse(storage.get('receiptDraft:employee:receipt-id'));assert.equal(restored.status,'saved');
    ctx.restoreReceiptDraft(vm.runInContext('receiptState.data',ctx),user);ctx.updateReceiptSummary();
    assert.equal(element('receiptSave').disabled,true,'reopening preserves the acknowledged state');
    vm.runInContext('receiptState.data=testData;receiptState.values={}',ctx);ctx.updateReceiptSummary();
    assert.equal(ctx.receiptReceived(data.lines[0]),0,'new receiving starts at zero');
    assert.equal(element('receiptSave').disabled,true,'unchecked zero must not overwrite quantities in 1C');
    assert.equal(element('receiptSave').textContent,'Відправити в 1С');
    vm.runInContext('receiptState.values={1:"10"}',ctx);ctx.updateReceiptSummary();assert.equal(element('receiptSave').disabled,false);
    const beforeConfirmation=posted;confirmed=false;await ctx.submitReceipt();assert.equal(posted,beforeConfirmation,'cancel unchanged confirmation must not post');
    confirmed=true;mode='same';await ctx.submitReceipt();assert.equal(posted,beforeConfirmation+1);
    assert.equal(payload.lines.length,1,'unchecked lines must not be sent');assert.equal(payload.lines[0].quantity,10);
    assert.match(element('receiptMessage').textContent,/№ 001.*збережено 1/);
    vm.runInContext('receiptState.values[2]="3"',ctx);ctx.saveReceiptDraft();
    await ctx.submitReceipt();assert.equal(payload.lines.length,1,'previously acknowledged rows stay out of a partial follow-up');assert.equal(payload.lines[0].line,2);
    assert.equal(vm.runInContext('Object.keys(receiptState.values).length',ctx),2,'partial follow-up keeps all checked quantities');
    assert.equal(element('receiptSave').disabled,true);
    const syncData={...data,lines:[{...data.lines[0],barcodes:['old'],scan_codes:[{barcode:'old',factor:12,variant_id:'variant'}]}]};
    ctx.syncData=syncData;vm.runInContext('receiptState.data=syncData',ctx);
    ctx.syncReceiptProductBarcodes(syncData,user,syncData.lines[0],[{barcode:'new'}],{previous:'old',barcode:'new',source:'save'});
    assert.equal(syncData.lines[0].barcodes[0],'new');assert.equal(syncData.lines[0].scan_codes[0].barcode,'new');assert.equal(syncData.lines[0].scan_codes[0].factor,12);assert.equal(syncData.lines[0].quantity,10);
    ctx.syncReceiptProductBarcodes(syncData,user,syncData.lines[0],[{barcode:'new'},{barcode:'extra'}],{source:'save',scanCode:{barcode:'extra',factor:1,variant_id:'variant'}});
    assert.equal(syncData.lines[0].scan_codes.find(code=>code.barcode==='extra').factor,1);
    ctx.syncReceiptProductBarcodes(syncData,{id:'other'},syncData.lines[0],[],{source:'read'});assert.equal(syncData.lines[0].barcodes.length,2,'another user must not overwrite receipt codes');
    vm.runInContext('receiptState.data.readonly=true;receiptState.values={1:"1"}',ctx);const count=posted;await ctx.submitReceipt();assert.equal(posted,count);
    ctx.currentUser={id:'other'};assert.equal(ctx.receiptDraftKey('receipt-id'),'receiptDraft:other:receipt-id');
    ctx.fetchWithTimeout=async(_,options)=>({ok:true,status:200,json:()=>new Promise((resolve,reject)=>{const abort=()=>reject(Object.assign(new Error('aborted'),{name:'AbortError'}));if(options.signal.aborted)abort();else options.signal.addEventListener('abort',abort,{once:true});})});
    await assert.rejects(ctx.receiptRequest({receipt:'receipt-id'},user),error=>error.name!=='AbortError' && /Час очікування/.test(error.message),'body timeout must show an error, not leave a loading message');
    const canceled=new AbortController();const request=ctx.receiptRequest({receipt:'receipt-id'},user,{signal:canceled.signal});
    await Promise.resolve();canceled.abort();await assert.rejects(request,error=>error.name==='AbortError');
    console.log('PASS: receipt quantities, row identity, confirmation cancellation, unchanged confirmation, conflict, timeout retains draft, successful partial save, readonly receipt, user isolation');
})().catch(error=>{console.error(error);process.exitCode=1;});
