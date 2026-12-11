const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
(async()=>{
 const user={id:'employee'},drafts=new Map(),db=new Map(),elements=new Map();
 const element=id=>{if(!elements.has(id))elements.set(id,{value:'',textContent:'',disabled:false,hidden:false,classList:{toggle(){}},replaceChildren(){}});return elements.get(id);};
 let server={receipt_schema:1,acceptance_schema:1,revision:'v1',readonly:false,document:{id:'receipt',number:'001',accepted:false,acceptance_status:false},lines:[
  {line:1,product_id:'p1',name:'Кабель',expected:5,quantity:5,barcodes:[]},
  {line:2,product_id:'p2',name:'Лампа',expected:3,quantity:3,barcodes:[]}]};
 let posts=0,revision=1,payload,confirm=true,mode='ok';
 const ctx=vm.createContext({console,currentUser:user,shipmentSending:false,shipmentReviewPending:false,AbortController,URLSearchParams,setTimeout,clearTimeout,navigator:{onLine:true},APP_CONFIG:{loadTimeoutMs:1000,sendTimeoutMs:1000},fmt:String,apiBase:'http://fixture',
  document:{getElementById:element,querySelectorAll:()=>[]},localStorage:{getItem:key=>drafts.get(key)||null,setItem:(key,value)=>drafts.set(key,value),removeItem:key=>drafts.delete(key)},
  localDB:{load:async key=>structuredClone(db.get(key)),save:async(key,value)=>db.set(key,structuredClone(value)),remove:async key=>db.delete(key),keys:async prefix=>[...db.keys()].filter(key=>key.startsWith(prefix))},showConfirmDialog:async()=>confirm,
  fetchWithTimeout:async(_,options)=>{posts++;payload=JSON.parse(options.body);if(mode==='conflict')return {ok:false,status:409,json:async()=>({error:'Інший співробітник змінив накладну'})};
   assert.equal(payload.revision,server.revision);if(payload.complete){assert.equal(payload.lines.length,server.lines.length);assert.equal(new Set(payload.lines.map(row=>row.line)).size,server.lines.length);}
   const result={...server,ok:true,revision:'v'+(++revision),document:{...server.document,accepted:mode==='missing-flag' ? false : payload.complete,acceptance_status:mode==='missing-status' ? false : payload.complete},lines:server.lines.map(row=>{const sent=payload.lines.find(line=>line.line===row.line);return sent ? {...row,quantity:sent.quantity} : row;})};
   if(!['missing-flag','missing-status'].includes(mode))server=result;return {ok:true,status:200,json:async()=>structuredClone(result)};
  }});
 for(const file of ['javascript/core/utils.js','javascript/features/receipt-cache.js','javascript/features/receipts.js'])vm.runInContext(fs.readFileSync(file,'utf8'),ctx);
 ctx.renderReceiptDocument=()=>ctx.updateReceiptSummary();
 ctx.restoreReceiptDraft(structuredClone(server),user);ctx.updateReceiptSummary();assert.equal(element('receiptSave').disabled,true);
 vm.runInContext('receiptState.values[1]="0"',ctx);await ctx.submitReceipt();assert.equal(posts,1);assert.equal(payload.complete,false);assert.equal(payload.lines.length,1);assert.equal(server.document.accepted,false);assert.equal(server.lines[1].quantity,3);
 assert.equal(element('receiptSave').disabled,true,'partial save is acknowledged without completing the document');
 vm.runInContext('receiptState.values[2]="3"',ctx);ctx.updateReceiptSummary();assert.equal(element('receiptSave').textContent,'Завершити приймання');
 confirm=false;await ctx.submitReceipt();assert.equal(posts,1,'cancel does not set the accepted flag');confirm=true;
 await ctx.submitReceipt();assert.equal(payload.complete,true);assert.equal(payload.lines.length,2,'completion includes previously acknowledged rows for server verification');assert.equal(payload.lines[0].quantity,0,'explicit zero is part of completion');assert.equal(server.document.accepted,true);assert.equal(element('receiptSave').disabled,true);
 await ctx.submitReceipt();assert.equal(posts,2,'completed receipt cannot be silently resubmitted');
 drafts.clear();ctx.restoreReceiptDraft(structuredClone(server),user);ctx.updateReceiptSummary();assert.equal(ctx.receiptReceived(server.lines[0]),0);assert.equal(ctx.receiptReceived(server.lines[1]),3);assert.equal(vm.runInContext('receiptState.data.lines.filter(receiptReviewed).length',ctx),2,'a new device recognizes the server flag');assert.equal(element('receiptSave').disabled,true);
 const lockedPosts=posts;vm.runInContext('receiptState.values[2]="4"',ctx);ctx.updateReceiptSummary();assert.match(element('receiptAcceptanceState').textContent,/тільки перегляд/);assert.equal(ctx.receiptReceived(server.lines[1]),3);assert.equal(ctx.receiptPending(server.lines[1]),false);await ctx.submitReceipt();assert.equal(posts,lockedPosts,'accepted document cannot be modified even when an old local draft has different quantities');assert.equal(element('receiptSave').hidden,true);
 // quantities acknowledged by an older version can be completed without changing them again
 drafts.clear();server={...server,revision:'older-client',document:{...server.document,accepted:false}};
 drafts.set('receiptDraft:employee:receipt',JSON.stringify({revision:server.revision,status:'saved',values:{1:'0',2:'3'}}));ctx.restoreReceiptDraft(structuredClone(server),user);ctx.updateReceiptSummary();assert.equal(element('receiptSave').disabled,false);
 mode='missing-flag';await ctx.submitReceipt();assert.equal(element('receiptSave').disabled,false,'missing server flag must not be treated as completed');assert.match(element('receiptMessage').textContent,/не підтвердила стан/);
 mode='ok';await ctx.submitReceipt();assert.equal(server.document.accepted,true);assert.equal(element('receiptSave').disabled,true);
 // Accepted documents from an older server are closed even without the new status or readonly flag.
 drafts.clear();server={...server,revision:'flag-without-status',document:{...server.document,accepted:true,acceptance_status:false}};
 drafts.set('receiptDraft:employee:receipt',JSON.stringify({revision:server.revision,status:'pending',values:{1:'99',2:'99'}}));
 ctx.restoreReceiptDraft(structuredClone(server),user);ctx.updateReceiptSummary();assert.equal(element('receiptSave').disabled,true);assert.equal(ctx.receiptReceived(server.lines[1]),3);assert.equal(vm.runInContext('receiptState.values[2]',ctx),'3');
 const oldAcceptedPosts=posts;await ctx.submitReceipt();assert.equal(posts,oldAcceptedPosts);assert.equal(server.document.acceptance_status,false,'fixing an accepted document status also belongs in 1C');
 const params={from:'20261201',to:'20261231',q:'',accepted:'0'};await ctx.saveReceiptListCache(user,params,[{...server.document,accepted:false}],null);await ctx.updateReceiptListCache(user,server.document);assert.equal((await ctx.loadReceiptListCache(user,params)).items.length,0,'accepted receipt leaves the pending cache');assert.equal(await ctx.loadReceiptListCache(user,{...params,accepted:'1'}),null,'filter caches are isolated');
 await ctx.saveReceiptCache(server,user,true);assert.equal((await ctx.receiptCachedList(user,{...params,accepted:'1'})).length,0,'missing dates cannot bypass a date filter');
 // a finalized stock receipt is closed independently of the acceptance flag
 const closed={...server,readonly:true,document:{...server.document,date:'2026-12-07',accepted:false,has_receipt:true},lines:server.lines.map(row=>({...row,quantity:7}))};
 ctx.restoreReceiptDraft(structuredClone(closed),user);vm.runInContext('receiptState.values={1:"99",2:"4"}',ctx);ctx.updateReceiptSummary();
 assert.equal(ctx.receiptReceived(closed.lines[0]),7,'read-only quantity must come from 1C, never the local draft');assert.equal(ctx.receiptPending(closed.lines[0]),false);assert.equal(ctx.receiptNeedsCompletion(),false);
 assert.equal(element('receiptSave').hidden,true);assert.equal(element('receiptCheckProgress').hidden,true);assert.doesNotMatch(element('receiptProgress').textContent,/до відправлення|Перевірено/);assert.match(element('receiptAcceptanceState').textContent,/Приход уже оформлено/);
 const beforeClosed=posts;await ctx.submitReceipt();assert.equal(posts,beforeClosed,'closed documents never POST');
 assert.equal(ctx.receiptMatchesAcceptance(closed.document,'0'),false);assert.equal(ctx.receiptMatchesAcceptance(closed.document,'1'),true);
 await ctx.saveReceiptCache(closed,user,true);assert.equal((await ctx.receiptCachedList(user,{...params,accepted:'0'})).length,0);assert.equal((await ctx.receiptCachedList(user,{...params,accepted:'1'})).length,1);
 ctx.restoreReceiptDraft(structuredClone({...server,document:{...server.document,accepted:false}}),user);ctx.updateReceiptSummary();assert.equal(element('receiptSave').hidden,false,'opening an editable document restores controls');
 // Supplier expected quantity is independent from the confirmed factual count.
 drafts.clear();mode='ok';server={...server,revision:'supplier-count',readonly:false,document:{...server.document,accepted:false,acceptance_status:false,has_receipt:false},lines:[{...server.lines[0],expected:10,quantity:5},server.lines[1]]};
 ctx.restoreReceiptDraft(structuredClone(server),user);assert.equal(ctx.receiptReceived(server.lines[0]),0);
 vm.runInContext('receiptState.values={1:"8",2:"3"}',ctx);await ctx.submitReceipt();
 assert.equal(payload.lines[0].quantity,8);assert.equal(payload.complete,true);assert.equal(server.document.accepted,true);
 assert.equal(server.lines[0].expected,10,'supplier quantity remains 10 after receiving 8');assert.equal(server.lines[0].quantity,8);
 ctx.restoreReceiptDraft(structuredClone(server),user);assert.equal(ctx.receiptReceived(server.lines[0]),8,'accepted receipt restores fact, independently of supplier expectation');
 drafts.clear();server={...server,revision:'supplier-zero',document:{...server.document,accepted:false,acceptance_status:false},lines:[{...server.lines[0],expected:0,quantity:5},server.lines[1]]};
 ctx.restoreReceiptDraft(structuredClone(server),user);vm.runInContext('receiptState.values={1:"2",2:"3"}',ctx);await ctx.submitReceipt();assert.equal(server.lines[0].expected,0);assert.equal(server.lines[0].quantity,2);
 console.log('PASS: partial save remains unaccepted, all-row completion, explicit zero, supplier 10 / actual 8, supplier zero, cancellation, repeated call, new-device accepted counts, conflict retention, completion of older saves, missing flag rejection, filtered caches');
})().catch(error=>{console.error(error);process.exitCode=1;});
