const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
(async()=>{
 const db=new Map(),drafts=new Map(),elements=new Map(),user={id:'employee'},viewport={scrollTop:150};
 const element=id=>{if(!elements.has(id))elements.set(id,{value:'',textContent:'',hidden:false,disabled:false,classList:{toggle(){}},replaceChildren(){}});return elements.get(id);};
 const data={receipt_schema:1,revision:'v1',readonly:false,document:{id:'receipt',number:'001',date:'2026-12-07',sum:10},lines:[{line:1,product_id:'product',name:'Кабель',quantity:5,expected:5,barcodes:[]}]};
 let resolveRequest,confirmed=false,renders=0,requests=0;
 const ctx=vm.createContext({console,currentUser:user,shipmentSending:false,shipmentReviewPending:false,AbortController,URLSearchParams,setTimeout,clearTimeout,APP_CONFIG:{loadTimeoutMs:2000},fmt:String,navigator:{onLine:true},
 document:{getElementById:element,querySelector:()=>viewport,querySelectorAll:()=>[]},localStorage:{getItem:key=>drafts.get(key)||null,setItem:(key,value)=>drafts.set(key,value),removeItem:key=>drafts.delete(key)},
 localDB:{load:async key=>structuredClone(db.get(key)),save:async(key,value)=>db.set(key,structuredClone(value)),remove:async key=>db.delete(key),keys:async prefix=>[...db.keys()].filter(key=>key.startsWith(prefix))},apiBase:'http://mock',showConfirmDialog:async()=>confirmed,
 fetchWithTimeout:async()=>{requests++;return new Promise(resolve=>resolveRequest=value=>resolve({ok:true,status:200,json:async()=>value}));}});
 for(const file of ['javascript/core/utils.js','javascript/features/receipt-cache.js','javascript/features/receipts.js'])vm.runInContext(fs.readFileSync(file,'utf8'),ctx);
 ctx.renderReceiptDocument=()=>{renders++;ctx.updateReceiptSummary();};
 await ctx.saveReceiptCache(data,user,true);drafts.set('receiptDraft:employee:receipt',JSON.stringify({revision:'v1',values:{1:'2'},status:'pending'}));
 const opening=ctx.openReceipt('receipt');while(!resolveRequest)await new Promise(setImmediate);
 assert.equal(renders,1,'cached receipt is visible before the server response');assert.equal(ctx.receiptReceived(data.lines[0]),2);
 vm.runInContext('receiptState.values[1]="3"',ctx);ctx.saveReceiptDraft();resolveRequest(data);await opening;
 assert.equal(ctx.receiptReceived(data.lines[0]),3,'background response keeps edits made while loading');assert.equal(renders,1,'unchanged receipt does not rebuild focused inputs');
 ctx.navigator.onLine=false;await ctx.openReceipt('receipt',false,{refresh:true});assert.equal(requests,1);assert.equal(ctx.receiptReceived(data.lines[0]),3);assert.match(element('receiptMessage').textContent,/оновлення не виконано/);
 ctx.navigator.onLine=true;resolveRequest=null;const same=ctx.openReceipt('receipt',false,{refresh:true});while(!resolveRequest)await new Promise(setImmediate);resolveRequest(data);await same;assert.equal(ctx.receiptReceived(data.lines[0]),3,'manual refresh keeps counts when the revision matches');
 const changed={...data,revision:'v2'};
 resolveRequest=null;const conflict=ctx.openReceipt('receipt');while(!resolveRequest)await new Promise(setImmediate);resolveRequest(changed);await conflict;assert.equal(ctx.receiptReceived(data.lines[0]),3);assert.equal(vm.runInContext('receiptState.conflict',ctx),true);
 resolveRequest=null;const canceled=ctx.openReceipt('receipt',false,{refresh:true});while(!resolveRequest)await new Promise(setImmediate);resolveRequest(changed);await canceled;assert.equal(ctx.receiptReceived(data.lines[0]),3,'canceling a changed revision keeps the draft');
 confirmed=true;resolveRequest=null;const accepted=ctx.openReceipt('receipt',false,{refresh:true});while(!resolveRequest)await new Promise(setImmediate);resolveRequest(changed);await accepted;assert.equal(ctx.receiptReceived(data.lines[0]),0);assert.equal(drafts.has('receiptDraft:employee:receipt'),false);
 await ctx.saveReceiptListCache(user,{from:'20261201',to:'20261231',q:''},[data.document],null);
 await ctx.updateReceiptListCache(user,{...data.document,sum:50});assert.equal((await ctx.loadReceiptListCache(user,{from:'20261201',to:'20261231',q:''})).items[0].sum,50);
 assert.equal(await ctx.loadReceiptListCache({id:'other'},{from:'20261201',to:'20261231',q:''}),null);
 ctx.receiptPositionActive=()=>true;
 ctx.receiptPositionState={mode:'quantity'};
 element('positionQuantity').value='6';
 confirmed=false;resolveRequest=null;
 const whileEditing=ctx.openReceipt('receipt');while(!resolveRequest)await new Promise(setImmediate);
 const initialRenders=renders;resolveRequest({...changed,revision:'v3'});await whileEditing;
 assert.equal(renders,initialRenders,'a new background revision must not replace an open quantity');
 assert.equal(element('positionQuantity').value,'6');assert.equal(vm.runInContext('receiptState.conflict',ctx),true);
 resolveRequest=null;const canceledEditing=ctx.openReceipt('receipt',false,{refresh:true});while(!resolveRequest)await new Promise(setImmediate);resolveRequest({...changed,revision:'v3'});await canceledEditing;
 assert.equal(renders,initialRenders,'canceling manual replacement keeps the in-progress quantity');
 console.log('PASS: cached receipt before network, draft-safe refresh, background conflict, canceled replacement, confirmed replacement, list cache update and user isolation');
})().catch(error=>{console.error(error);process.exitCode=1;});
