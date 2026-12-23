const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');

(async()=>{
    const user={id:'worker'},storage=new Map(),elements=new Map();
    let scrolls=0;
    const element=id=>{
        if(!elements.has(id))elements.set(id,{value:'',textContent:'',innerHTML:'',hidden:false,disabled:false,classList:{toggle(){},remove(){}},
            scrollIntoView(){scrolls++;},querySelector(){return null;}});
        return elements.get(id);
    };
    const invoice={
        receipt_schema:1,acceptance_schema:1,partial_schema:1,revision:'initial',readonly:false,total_lines:2,completed_lines:0,
        document:{id:'bill',number:'001',source_type:'supplier_invoice',accepted:false},
        lines:[
            {line:1,product_id:'a',name:'A',ordered:10,expected:10,received_before:0,quantity:0,barcodes:[]},
            {line:2,product_id:'b',name:'B',ordered:20,expected:20,received_before:0,quantity:0,barcodes:[]}
        ]
    };
    let result,loseResponse=false,conflict=false,posts=0,created=0,operation,refreshes=0;
    const ctx=vm.createContext({
        console,currentUser:user,crypto:webcrypto,fmt:String,escapeHtml:String,navigator:{onLine:false},
        document:{getElementById:element,querySelectorAll:()=>[]},
        localStorage:{setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
        readJsonSafe:(key,fallback)=>storage.has(key)?JSON.parse(storage.get(key)):fallback,
        showConfirmDialog:async()=>true,saveReceiptCache:async()=>{},updateReceiptListCache:async()=>{},
        receiptFinished:doc=>doc.accepted===true,shipmentSending:false,shipmentReviewPending:false,
        selectWorkspacePage:page=>{element(page).hidden=false;}
    });
    vm.runInContext(fs.readFileSync('javascript/features/receipts.js','utf8'),ctx);
    const run=code=>vm.runInContext(code,ctx);
    ctx.receiptRequest=async(params,_user,options)=>{
        posts++;
        assert.equal(params.partial,'1');
        const payload=JSON.parse(options.body);
        if(conflict)return {ok:false,status:409,json:async()=>({error:'Залишок змінився'})};
        if(!result){
            operation=payload;
            assert.deepEqual(payload.lines.map(row=>row.quantity),[4,0]);
            created++;
            result={...invoice,document:{...invoice.document,has_stages:true},ok:true,revision:'after-partial',operation_id:payload.operation_id,
                created_receipt:{id:payload.operation_id,number:'ПП-001',posted:false},
                lines:[{...invoice.lines[0],expected:6,received_before:4},invoice.lines[1]]};
        }else assert.deepEqual(payload,operation,'retry must use exactly the same operation');
        if(loseResponse)throw new Error('connection lost after commit');
        return {ok:true,status:200,json:async()=>result};
    };
    ctx.renderReceiptDocument=()=>ctx.updateReceiptSummary();
    ctx.openReceipt=(id,_discard,options)=>{assert.equal(id,'bill');assert.equal(options.refresh,true);refreshes++;};
    ctx.restoreReceiptDraft(structuredClone(invoice),user);
    await ctx.submitReceipt();
    assert.match(element('receiptMessage').textContent,/хоча б одного/);
    run('receiptState.values[1]="-1"');
    await ctx.submitReceipt();
    assert.match(element('receiptMessage').textContent,/фактичні кількості/);
    run('receiptState.values[1]="4"');
    await ctx.submitReceipt();
    assert.equal(posts,0);
    assert(storage.has('receiptOperation:worker:bill'));
    assert.equal(ctx.receiptCanEdit(),false);

    // A reopened app restores the unchanged payload from storage.
    ctx.restoreReceiptDraft(structuredClone(invoice),user);
    ctx.navigator.onLine=true;
    loseResponse=true;
    ctx.renderReceiptRecents=()=>{};
    element('receiptsPage').hidden=true;
    ctx.retryPendingReceiptStage();
    assert.equal(posts,0,'returning online in a different tab does not send from the hidden receipt');
    ctx.openReceipts();
    await new Promise(setImmediate);
    assert.equal(created,1);
    assert.equal(posts,1,'returning to the open receipt retries the pending stage');
    assert(storage.has('receiptOperation:worker:bill'));
    loseResponse=false;
    await ctx.submitReceiptStage(true);
    assert.equal(posts,2);
    assert.equal(created,1);
    assert(!storage.has('receiptOperation:worker:bill'));
    assert.equal(run('receiptState.data.lines[0].expected'),6);
    assert.equal(ctx.receiptReceived(result.lines[0]),0);
    assert.equal(element('receiptSave').hidden,true);
    assert.equal(element('receiptContinue').hidden,false);
    await ctx.submitReceipt();
    assert.equal(posts,2);
    ctx.navigator.onLine=false;
    ctx.continueReceiptStage();
    assert.equal(refreshes,0,'a confirmed stage already provides the next stage');
    assert.equal(ctx.receiptCanEdit(),true);
    assert.equal(element('receiptSave').hidden,false);
    assert.equal(run('receiptState.data.revision'),'after-partial');
    assert.equal(scrolls,1);
    assert.match(element('receiptContinueStatus').textContent,/збереженим залишком/);

    ctx.restoreReceiptDraft(result,user);
    ctx.updateReceiptSummary();
    assert.equal(element('receiptContinue').hidden,false,'continuation remains available after reopening the invoice');
    run('receiptState.values[1]="0";receiptState.values[2]="3"');
    ctx.saveReceiptDraft();
    ctx.navigator.onLine=true;
    ctx.continueReceiptStage();
    assert.equal(refreshes,0,'continuation within an open receipt does not reload the document');
    assert.equal(ctx.receiptReceived(result.lines[0]),0);
    assert.equal(ctx.receiptReceived(result.lines[1]),3);
    assert.equal(JSON.parse(storage.get('receiptDraft:worker:bill')).values[1],'0');
    assert.equal(scrolls,2);
    run('receiptState.conflict=true');
    ctx.continueReceiptStage();
    assert.equal(refreshes,1,'a known conflict still has to be resolved with 1C');
    assert.equal(scrolls,2);
    storage.delete('receiptDraft:worker:bill');
    ctx.restoreReceiptDraft({...result,document:invoice.document},user);
    ctx.updateReceiptSummary();
    assert.equal(element('receiptContinue').hidden,false,'older stage responses can confirm partial receipt through row quantities');
    ctx.restoreReceiptDraft({...result,readonly:true,document:{...result.document,closed:true}},user);
    ctx.updateReceiptSummary();
    assert.equal(element('receiptContinue').hidden,true);
    const module=fs.readFileSync('1c/Module.bsl','utf8');
    const {handler}=require('../1c/receipts/prepare-quantities.cjs');
    assert.doesNotMatch(handler(module,'СчетПоставщикаЗаписатьЭтап')[0],/Количество > Остаток\.Количество - Остаток\.Принято/);
    assert.match(handler(module,'СчетПоставщикаЭтапДанные')[0],/Макс\(0, Строка\.expected - Остаток\.Принято\)/);
    assert.match(module,/Позиции\.Остаток <= 0 И Позиции\.СтрокСчета/);
    assert.doesNotMatch(module,/"create_item"/);
    const regularRequest=ctx.receiptRequest;
    const over={...invoice,lines:[{...invoice.lines[0],expected:5}]};
    ctx.restoreReceiptDraft(over,user);
    run('receiptState.values[1]="6"');
    ctx.receiptRequest=async(_params,_user,options)=>{
        const request=JSON.parse(options.body);
        assert.equal(request.lines[0].quantity,6);
        return {ok:true,json:async()=>({...over,ok:true,operation_id:request.operation_id,
            created_receipt:{id:request.operation_id,number:'ПП-002',posted:false},
            readonly:true,completed_lines:1,total_lines:1,overreceived_lines:1,document:{...over.document,accepted:true},lines:[]})};
    };
    await ctx.submitReceipt();
    assert.match(element('receiptMessage').textContent,/ПП-002/);
    assert.match(element('receiptProgress').textContent,/залишилось: 0 · понад рахунок: 1/);
    assert(!storage.has('receiptOperation:worker:bill'));
    ctx.receiptRequest=regularRequest;
    ctx.restoreReceiptDraft(result,user);
    run('receiptState.values[1]="5"');
    conflict=true;
    await ctx.submitReceipt();
    assert.equal(run('receiptState.conflict'),true);
    assert.equal(JSON.parse(storage.get('receiptDraft:worker:bill')).values[1],'5');
    assert(!storage.has('receiptOperation:worker:bill'));
    ctx.restoreReceiptDraft({...invoice,readonly:true,document:{...invoice.document,accepted:true,has_receipt:true}},user);
    ctx.updateReceiptSummary();
    assert.match(element('receiptProgress').textContent,/тільки перегляд/);
    assert.equal(element('receiptCheckProgress').hidden,true);
    assert.equal(element('receiptContinue').hidden,true);
    console.log('PASS: offline stage, numeric zero, overflow guard, durable retry after lost acknowledgment, next-stage balance, zero reset and conflict retention');
})().catch(error=>{console.error(error);process.exitCode=1;});
