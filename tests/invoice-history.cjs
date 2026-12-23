const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const store=new Map(); const ctx=vm.createContext({currentUser:{id:'a'},clearTimeout,readJsonSafe:(key,f)=>store.has(key)?JSON.parse(store.get(key)):f,localStorage:{setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key)},fmt:String,money:String,showToast(){}});
vm.runInContext(fs.readFileSync('javascript/features/invoiceHistory.js','utf8'),ctx);
const payload={request_id:'one',items:[{code:'7',name:'товар',qty:2,price:5}]};
ctx.saveInvoiceHistory(ctx.currentUser,payload,{doc_number:'001',sum:10,doc_date:'2026-10-30'},'');
ctx.saveInvoiceHistory(ctx.currentUser,payload,{doc_number:'',sum:0},'');
assert.equal(ctx.readInvoiceHistory().length,1); assert.equal(ctx.readInvoiceHistory()[0].total,10); assert.equal(ctx.readInvoiceHistory()[0].number,'001');
ctx.saveInvoiceHistory(ctx.currentUser,{...payload,request_id:'two'},{doc_number:'002',sum:10},'помилка');
assert.equal(ctx.readInvoiceHistory()[0].error,'помилка');
ctx.currentUser={id:'b'};assert.equal(ctx.readInvoiceHistory().length,0);
let resolveReview, sent=0;
let sentPayload;
const overlay={inert:false};
Object.assign(ctx,{document:{getElementById:()=>overlay,querySelector:()=>({})},navigator:{onLine:true},closeQuantityKeyboard(){},newRequestId:()=> '12345678-abcd-4000-8000-123456abcdef',apiBase:'http://mock',
 fetchWithTimeout:async()=>({ok:true,json:async()=>({order_request_schema:1})}),showConfirmDialog:()=>new Promise(r=>resolveReview=r),
 submitDocument:async options=>{assert.equal(options.endpoint,'customer-order');assert(!options.validateResponse({ok:true,doc_number:'old'}));assert(options.validateResponse({ok:true,document_type:'customer_order',doc_number:'new',request_id:options.payload.request_id}));sent++;options.onRejected();},updateShipmentSummary(){}});
vm.runInContext(fs.readFileSync('javascript/shipment.js','utf8'),ctx);
vm.runInContext(fs.readFileSync('javascript/features/shipmentDraft.js','utf8'),ctx);
const submitDocument=ctx.submitDocument;
ctx.submitDocument=async options=>{sentPayload=options.payload; await submitDocument(options);};
ctx.updateShipmentSummary=()=>{};
vm.runInContext("shipmentItems=[{code:'7',name:'товар',qty:2,price:5}]",ctx);
(async()=>{
 const cancelled=ctx.submitShipment();assert.equal(sent,0);assert.equal(overlay.inert,true);resolveReview(false);await cancelled;assert.equal(sent,0);assert.equal(overlay.inert,false);
 const approved=ctx.submitShipment();const duplicate=ctx.submitShipment();await duplicate;assert.equal(sent,0);resolveReview(true);await approved;assert.equal(sent,1);
 assert.equal(sentPayload.order_sources[0].source,undefined);
 vm.runInContext("shipmentItems[0].source={organization_id:'org',store_id:'store'}",ctx);
 const alternate=ctx.submitShipment();resolveReview(true);await alternate;
 assert.deepEqual(JSON.parse(JSON.stringify(sentPayload.order_sources[0].source)),{organization_id:'org',store_id:'store'});
 vm.runInContext("shipmentItems[0].source.variant_id='cut-1'; shipmentItems.push({...shipmentItems[0], source:{organization_id:'org',store_id:'other-store',variant_id:'cut-2'}})",ctx);
 ctx.submitDocument=async options=>{
     sentPayload=options.payload;
     const document={ok:true,document_type:'customer_order',doc_number:'new',request_id:options.payload.request_id};
     assert(options.validateResponse(document));
     assert(!options.validateResponse({ok:true,documents:[document]}));
 };
 const mixed=ctx.submitShipment();resolveReview(true);await mixed;
 assert.deepEqual(JSON.parse(JSON.stringify(sentPayload.order_sources.map(group=>[group.source.store_id,group.items[0].variant_id]))),[['store','cut-1'],['other-store','cut-2']]);
 console.log('PASS: history deduplication, duplicate receipt metadata, posting error, user isolation, cancel review, confirmation gate, repeated click');
})().catch(e=>{console.error(e);process.exitCode=1});
