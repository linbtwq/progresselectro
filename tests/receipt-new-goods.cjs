const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');

(async()=>{
    const fieldset={disabled:false};
    const fields={name:{value:''}, barcode:{}, group:{replaceChildren(){}}, unit:{replaceChildren(){}}};
    const form={
        elements:fields, reset(){}, reportValidity:()=>true, querySelectorAll:()=>[],
        querySelector:selector=>selector==='fieldset' ? fieldset : {replaceChildren(){}}
    };
    const nodes=new Map([['receiptNewGoodsForm',form]]);
    const node=id=>{
        if(!nodes.has(id))nodes.set(id,{classList:{add(){},remove(){}},replaceChildren(){},focus(){}});
        return nodes.get(id);
    };
    fields.name.focus=()=>{};
    const row={line:4,product_id:'match',code:'42',name:'Лампа',barcodes:['known']};
    const data={document:{id:'receipt-1'},revision:'stage-2',lines:[row]};
    const values={4:'0',5:'2.5'};
    const currentUser={id:'employee'};
    const notices=[],lookups=[],accepted=[],requests=[];
    let reloads=0;
    const context=vm.createContext({
        AbortController,crypto:webcrypto,queueMicrotask,navigator:{onLine:true},currentUser,
        receiptState:{data,values},document:{getElementById:node},
        goodsData:[],goodsByBarcode:new Map(),goodsIndexBuilt:true,drainReceiptWedge(){},
        buildGoodsIndex(){for(const item of context.goodsData)context.goodsByBarcode.set(item.barcode,[item]);},
        normalizeGoods:item=>item,rememberCreatedGoods:async item=>{context.goodsData.push(item);reloads++;return true;},saveReceiptCache:async()=>{},
        showToast(){},closeBarcodeScanner(){},receiptReadOnly:()=>false,
        Option:class {constructor(name,id){this.name=name;this.id=id;}},
        receiptResponse:async response=>response,
        remoteSearchGoods:async code=>{
            lookups.push(code);
            if(code==='unreachable')throw Error('offline');
            if(code==='remote-row')return {items:[{id:'match',code:'42',name:'Лампа'}]};
            if(code==='outside')return {items:[{id:'outside',code:'43',name:'Кабель'}]};
            return {items:[]};
        },
        receiptRequest:async(_params,_user,options)=>{
            if(options.method!=='POST')return {groups:[{id:'group',name:'Група'}],units:[{id:'unit',name:'шт'}],fields:[],name_length:100};
            const payload=JSON.parse(options.body);
            requests.push(payload);
            if(requests.length===1)throw Error('Failed to fetch');
            return {ok:true,item:{id:payload.request_id,code:'44',name:payload.name,barcode:payload.barcode}};
        }
    });
    for(const file of ['receipt-new-goods','receipt-scanner']){
        vm.runInContext(fs.readFileSync('javascript/features/'+file+'.js','utf8'),context);
    }
    vm.runInContext('receiptScanFlow={user:currentUser,data:receiptState.data,sequence:0};',context);
    context.showReceiptCatalogNotice=(code,_message,mode)=>notices.push([code,mode]);
    context.acceptReceiptScannedRow=(found,code)=>accepted.push([found,code]);

    await context.handleReceiptScan('known');
    assert.deepEqual(accepted.at(-1),[row,'known']);
    const hardware=(rows,code)=>accepted.push([rows[0],code]);
    await context.handleReceiptScan('remote-row',hardware);
    assert.deepEqual(accepted.at(-1),[row,'remote-row']);
    assert.deepEqual(lookups,['remote-row']);
    await context.handleReceiptScan('outside',hardware);
    assert.deepEqual(notices.at(-1),['outside','outside']);
    await assert.rejects(context.handleReceiptScan('unreachable',hardware),/offline/);
    assert.equal(vm.runInContext('receiptScanStep',context),null);
    context.navigator.onLine=false;
    await context.handleReceiptScan('missing-offline');
    assert.deepEqual(notices.at(-1),['missing-offline','lookup-error']);
    assert(!lookups.includes('missing-offline'));
    context.navigator.onLine=true;

    await context.handleReceiptScan('000123',hardware);
    assert.equal(node('receiptScanTitle').textContent,'Штрихкод не знайдено');
    assert.equal(node('receiptUnknownActions').hidden,false);
    await context.openReceiptNewGoods();
    assert.equal(fields.barcode.value,'000123');
    assert.equal(fields.group.value,'group');
    assert.equal(fields.unit.value,'unit');
    fields.name.value='Новий товар';
    const event={currentTarget:form,preventDefault(){}};
    await Promise.all([context.submitReceiptNewGoods(event),context.submitReceiptNewGoods(event)]);
    assert.equal(requests.length,1,'double click while the request is in flight');
    assert.match(node('receiptScanError').textContent,/Немає зв’язку/);
    assert.equal(context.goodsData.length,0,'no optimistic creation');
    await context.submitReceiptNewGoods(event);
    assert.deepEqual(requests[1],requests[0],'retry sends the same id and barcode');
    assert.equal(reloads,1);
    assert.equal(context.goodsData[0].barcode,'000123');
    assert.equal(vm.runInContext('receiptScanStep',context),null);
    assert.equal(context.receiptState.data,data);
    assert.equal(context.receiptState.values,values);
    assert.deepEqual(values,{4:'0',5:'2.5'});
    assert.equal(data.revision,'stage-2');
    assert.equal(data.lines.length,1);
    const previousLookups=lookups.length;
    await context.handleReceiptScan('000123',hardware);
    assert.deepEqual(notices.at(-1),['000123','outside']);
    assert.equal(lookups.length,previousLookups);

    const module=fs.readFileSync('1c/Module.bsl','utf8');
    const {handler}=require('../1c/receipts/prepare-quantities.cjs');
    const create=handler(module,'СоздатьТоварПриемки')[0];
    assert.match(create,/НачатьТранзакцию[\s\S]*ЗаблокироватьЗаписьШтрихкодов\(\)[\s\S]*ЕдиницыПоШтрихкоду\(Код\)[\s\S]*КодОшибки = 409/);
    assert.match(create,/Товар\.Записать\(\);[\s\S]*Единица\.Записать\(\);[\s\S]*ЗафиксироватьТранзакцию\(\);[\s\S]*ОтменитьТранзакцию\(\)/);
    assert.doesNotMatch(create,/Документы\.|\.Состав/);
    console.log('PASS: camera and HID lookup, 1C-only absence, prefilled barcode, retry, offline, immediate rescan, unchanged draft and stage');
})().catch(error=>{console.error(error);process.exitCode=1;});
