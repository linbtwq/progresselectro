const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');

(async()=>{
    const storage=new Map();
    const user={id:'employee'};
    const draftKey='customerOrderDraft:employee', operationKey='customerOrderOperation:employee';
    const original={code:'42',name:'Кабель',price:2,maxQty:10,qty:4};
    storage.set(draftKey,JSON.stringify({requestId:'old-http-id',items:[original]}));
    const orders=new Map(),sent=[],history=[],messages=[],reviews=[];
    let versionSupported=false,loseAnswer=false,reject=false,mismatch=false,blockDraftRemoval=false;
    const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
    const crypto={getRandomValues:bytes=>webcrypto.getRandomValues(bytes)};
    const api=vm.createContext({crypto});
    vm.runInContext(fs.readFileSync('javascript/core/api.js','utf8'),api);
    assert.match(api.newRequestId(),uuid,'HTTP contexts without randomUUID still issue valid UUIDs');

    const makeApp=()=>{
        const button={dataset:{},textContent:'Оформити замовлення',classList:{add(){},remove(){}}};
        const context=vm.createContext({
            currentUser:user,navigator:{onLine:true},newRequestId:()=>api.newRequestId(),apiBase:'http://mock',
            document:{getElementById:id=>id==='shipmentSendBtn' ? button : {inert:false}},
            readJsonSafe:(key,fallback)=>storage.has(key) ? JSON.parse(storage.get(key)) : fallback,
            localStorage:{setItem:(key,value)=>storage.set(key,value),removeItem:key=>{
                if(key===draftKey && blockDraftRemoval)throw Error('storage blocked');
                storage.delete(key);
            }},
            closeQuantityKeyboard(){},showToast:message=>messages.push(message),money:String,
            showConfirmDialog:async options=>{reviews.push(options);return true;},
            fetchWithTimeout:async url=>{
                assert.match(url,/\/customer-order\?order_request_schema=1$/);
                return {ok:true,json:async()=>({order_request_schema:versionSupported ? 1 : undefined})};
            },
            postJson:async(endpoint,payload)=>{
                assert.equal(endpoint,'customer-order');
                assert(storage.has(operationKey),'the operation is durable before posting');
                assert.match(payload.request_id,uuid);
                sent.push(JSON.parse(JSON.stringify(payload)));
                if(reject)return {ok:false,text:async()=>JSON.stringify({error:'Недостатній залишок',order_rejected:true})};
                const duplicate=orders.has(payload.request_id);
                if(!duplicate)orders.set(payload.request_id,String(orders.size+1));
                if(loseAnswer)throw new Error('Failed to fetch');
                return {ok:true,json:async()=>({
                    ok:true,document_type:'customer_order',doc_number:orders.get(payload.request_id),
                    request_id:mismatch ? api.newRequestId() : payload.request_id,duplicate
                })};
            },
            saveInvoiceHistory:(_user,detail,response)=>history.push({detail,response})
        });
        for(const path of ['javascript/shipment.js','javascript/features/shipmentDraft.js','javascript/app/submit.js']){
            vm.runInContext(fs.readFileSync(path,'utf8'),context);
        }
        Object.assign(context,{refreshShipmentRows(){},loadShipmentOrganization(){},updateShipmentSummary(){}});
        context.restoreShipmentDraft();
        return context;
    };
    let app=makeApp();
    await app.submitShipment();
    assert.equal(sent.length,0);
    assert(!storage.has(operationKey));
    assert(storage.has(draftKey),'old HTTP service must not receive an unsafe order');

    versionSupported=true;
    loseAnswer=true;
    await app.submitShipment();
    assert.equal(orders.size,1);
    assert(storage.has(operationKey),'network failure keeps the original submission');

    // A reload and a stale edited draft must not change the already submitted lines.
    storage.set(draftKey,JSON.stringify({items:[{...original,qty:8}]}));
    app=makeApp();
    loseAnswer=false;
    await app.submitShipment();
    assert.deepEqual(sent[1],sent[0]);
    assert.equal(reviews.at(-2).receiptItems[0].qty,4);
    assert.equal(history[0].detail.items[0].qty,4);
    assert.equal(history[0].response.duplicate,true);
    assert.equal(orders.size,1);
    assert(!storage.has(draftKey));
    assert(!storage.has(operationKey));

    storage.set(draftKey,JSON.stringify({items:[original]}));
    app=makeApp();
    reject=true;
    await app.submitShipment();
    assert(!storage.has(operationKey),'a confirmed rollback permits editing');
    assert(storage.has(draftKey),'a confirmed rollback retains the editable draft');
    assert.match(messages.at(-1),/Недостатній залишок/);

    reject=false;
    mismatch=true;
    await app.submitShipment();
    assert(storage.has(operationKey),'confirmation for a different operation cannot clear the retry payload');
    assert(storage.has(draftKey));
    mismatch=false;
    blockDraftRemoval=true;
    await app.submitShipment();
    assert(storage.has(operationKey),'failing to remove the draft must not discard the confirmed operation');
    assert(storage.has(draftKey));
    blockDraftRemoval=false;
    await app.submitShipment();
    assert(!storage.has(operationKey));
    assert(!storage.has(draftKey));

    const {handler}=require('../1c/receipts/prepare-quantities.cjs');
    const module=fs.readFileSync('1c/Module.bsl','utf8');
    const get=handler(module,'customerOrderGet')[0];
    const post=handler(module,'customerOrderPost')[0];
    assert.match(get,/order_request_schema[\s\S]*Сотрудник[\s\S]*Новый Структура\("order_request_schema", 1\)/);
    assert.match(post,/НачатьТранзакцию[\s\S]*Элемент\.УстановитьЗначение\("Ссылка", СсылкаЗаказа\)[\s\S]*Блокировка\.Заблокировать\(\)[\s\S]*СсылкаЗаказа\.ПолучитьОбъект\(\)[\s\S]*ДанныеОтветаЗаказа\(Сохраненный, Истина\)[\s\S]*Возврат Ответ[\s\S]*Документы\.ЗаказПокупателя\.СоздатьДокумент\(\)/);
    assert.match(post,/Документ\.УстановитьСсылкуНового\(СсылкаЗаказа\)[\s\S]*Документ\.Записать\([\s\S]*Документ\.Ссылка <> СсылкаЗаказа/);
    assert.match(post,/ОтменитьТранзакцию\(\)[\s\S]*"ok, error, order_rejected"/);
    console.log('PASS: order UUIDs, compatibility check, persistent exact replay, lost response, positive confirmation and confirmed rollback');
})().catch(error=>{console.error(error);process.exitCode=1;});
