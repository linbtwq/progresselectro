const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
(async()=>{
 const db=new Map(),drafts=new Map(),nodes=new Map(),user={id:'warehouse-worker'};
 const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',hidden:false,disabled:false,textContent:'',innerHTML:'',classList:{toggle(){}},replaceChildren(){}});return nodes.get(id);};
 const invoice={receipt_schema:1,acceptance_schema:1,source_type:'supplier_invoice',revision:'invoice-v1:new',readonly:false,document:{id:'bill-1',number:'Р-001',date:'2026-12-11',supplier:'Постачальник',source_type:'supplier_invoice',accepted:false,has_receipt:false,acceptance_status:false},lines:[{line:1,product_id:'lamp',name:'Лампа',quantity:0,expected:10,barcodes:[]},{line:2,product_id:'cable',name:'Кабель',quantity:0,expected:3,barcodes:[]}]};
 const initial=structuredClone(invoice);let posts=0,payload,confirmed=false,review;
 const ctx=vm.createContext({console,currentUser:user,shipmentSending:false,shipmentReviewPending:false,AbortController,URLSearchParams,setTimeout,clearTimeout,navigator:{onLine:true},APP_CONFIG:{sendTimeoutMs:1000},apiBase:'http://fixture',fmt:String,
  document:{getElementById:node,querySelectorAll:()=>[]},localStorage:{getItem:key=>drafts.get(key)||null,setItem:(key,v)=>drafts.set(key,v),removeItem:key=>drafts.delete(key)},
  localDB:{load:async key=>structuredClone(db.get(key)),save:async(key,v)=>db.set(key,structuredClone(v)),remove:async key=>db.delete(key),keys:async prefix=>[...db.keys()].filter(key=>key.startsWith(prefix))},
  showConfirmDialog:async options=>{review=options;return confirmed;},fetchWithTimeout:async(url,options)=>{
   posts++;assert.equal(new URL(url).searchParams.get('source'),'supplier_invoice');payload=JSON.parse(options.body);assert.equal(payload.id,invoice.document.id);assert.equal(payload.complete,true);assert.equal(payload.lines.length,2);assert.equal(payload.revision,invoice.revision);
   const result={...invoice,ok:true,readonly:true,revision:'saved-receipt',created_receipt:{id:'new-incoming-document',number:'ПР-001',posted:false},document:{...invoice.document,accepted:true,has_receipt:true,acceptance_status:true},lines:invoice.lines.map(row=>({...row,quantity:payload.lines.find(x=>x.line===row.line).quantity}))};return {ok:true,status:200,json:async()=>result};
  }});
 for(const p of ['javascript/core/utils.js','javascript/features/receipt-cache.js','javascript/features/receipts.js'])vm.runInContext(fs.readFileSync(p,'utf8'),ctx);
 ctx.renderReceiptDocument=()=>ctx.updateReceiptSummary();ctx.restoreReceiptDraft(structuredClone(invoice),user);
 vm.runInContext('receiptState.values={1:"8"}',ctx);ctx.saveReceiptDraft();ctx.updateReceiptSummary();assert.equal(node('receiptSave').disabled,true);await ctx.submitReceipt();assert.equal(posts,0,'partial bill stays a local draft');
 vm.runInContext('receiptState.values[2]="0"',ctx);ctx.updateReceiptSummary();assert.equal(node('receiptSave').textContent,'Створити приходну в 1С');assert.equal(node('receiptSave').disabled,false);
 await ctx.submitReceipt();assert.equal(posts,0,'canceled creation never sends a POST');assert.match(review.title,/без проведення/);
 confirmed=true;await ctx.submitReceipt();assert.equal(posts,1);assert.deepEqual(payload.lines.map(row=>row.quantity),[8,0]);assert.deepEqual(invoice,initial,'source bill stays unchanged');assert.equal(node('receiptSave').hidden,true);assert.match(node('receiptMessage').textContent,/ПР-001.*без проведення/);
 vm.runInContext('receiptState.values[1]="999"',ctx);await ctx.submitReceipt();assert.equal(posts,1);assert.equal(vm.runInContext('receiptReceived(receiptState.data.lines[0])',ctx),8);
 const legacyReceipt=vm.runInContext('receiptState.data',ctx);
 legacyReceipt.lines[0].expected=null;
 assert.equal(ctx.validReceipt(legacyReceipt),true,'unmatched historical rows remain viewable');
 ctx.updateReceiptCounters=counts=>assert.equal(counts.differences,1,'unmatched row does not add a difference; known shortage still counts');
 ctx.updateReceiptSummary();delete ctx.updateReceiptCounters;
 assert.equal(ctx.validReceipt({...legacyReceipt,readonly:false,document:{...legacyReceipt.document,accepted:false}}),false,'an editable bill still requires expected quantities');
 // Recent documents: a separate pending draft for each warehouse document, including explicit zero.
 await ctx.saveReceiptCache(invoice,user,true);await ctx.markReceiptOpened(invoice,user);
 const second={...invoice,revision:'bill2:new',document:{...invoice.document,id:'bill-2',number:'Р-002'}};
 await ctx.saveReceiptCache(second,user,true);await ctx.markReceiptOpened(second,user);
 drafts.set('receiptDraft:warehouse-worker:bill-1',JSON.stringify({revision:invoice.revision,status:'pending',values:{1:'8'},updatedAt:Date.now()+1}));
 drafts.set('receiptDraft:warehouse-worker:bill-2',JSON.stringify({revision:second.revision,status:'pending',values:{2:'0'},updatedAt:Date.now()+2}));
 let recent=await ctx.recentReceiptItems(user);assert.equal(recent[0].id,'bill-2');assert.equal(recent[0].checked,1);assert.equal(recent[0].pending,true);assert.equal(recent[1].id,'bill-1');
 ctx.restoreReceiptDraft(invoice,user);assert.equal(ctx.receiptReceived(invoice.lines[0]),8);assert.equal(ctx.receiptReviewed(invoice.lines[1]),false);
 ctx.restoreReceiptDraft(second,user);assert.equal(ctx.receiptReceived(second.lines[1]),0);assert.equal(ctx.receiptReviewed(second.lines[0]),false);assert.equal(await ctx.recentReceiptItems({id:'another-worker'}).then(rows=>rows.length),0);
 const section=node('receiptRecentSection');await ctx.renderReceiptRecents();assert.equal(section.hidden,false);assert.match(node('receiptRecentList').innerHTML,/Р-002/);assert.match(node('receiptRecentList').innerHTML,/невідправлені/);
 const stale=await ctx.localDB.load('receipts:index:'+user.id);stale['bill-2'].downloadedAt=Date.now()-15*86400000;await ctx.localDB.save('receipts:index:'+user.id,stale);recent=await ctx.recentReceiptItems(user);assert(recent.some(row=>row.id==='bill-2'),'pending warehouse draft survives the retention window');
 const legacyIndex=await ctx.localDB.load('receipts:index:'+user.id);delete legacyIndex['bill-1'].lastOpenedAt;delete legacyIndex['bill-1'].lineCount;await ctx.localDB.save('receipts:index:'+user.id,legacyIndex);drafts.delete('receiptDraft:warehouse-worker:bill-1');recent=await ctx.recentReceiptItems(user);assert.equal(recent.find(row=>row.id==='bill-1').lineCount,2,'previously opened documents from 0.8.02 get their progress from the stored snapshot');
 await ctx.clearReceiptRecents(user);
 assert.deepEqual(Array.from(await ctx.recentReceiptItems(user),row=>row.id),['bill-2']);
 assert.equal((await ctx.loadReceiptCache('bill-1',user)).document.id,'bill-1');
 assert.equal(JSON.parse(drafts.get('receiptDraft:warehouse-worker:bill-2')).values[2],'0');
 await ctx.markReceiptOpened(invoice,user);
 assert((await ctx.recentReceiptItems(user)).some(row=>row.id==='bill-1'),'opening again restores the recent entry');
 for(let i=0;i<6;i++){const item={...invoice,document:{...invoice.document,id:'extra-'+i,number:'EXTRA-'+i}};await ctx.saveReceiptCache(item,user,true);drafts.set('receiptDraft:'+user.id+':'+item.document.id,JSON.stringify({status:'pending',values:{1:'1'},updatedAt:Date.now()+i}));}
 recent=await ctx.recentReceiptItems(user);assert.equal(recent.filter(row=>row.pending).length,7,'unfinished documents are never hidden by the five-recent limit');await ctx.renderReceiptRecents();assert.equal((node('receiptRecentList').innerHTML.match(/data-recent-receipt=/g)||[]).length,3);assert.equal(node('receiptRecentMore').hidden,false);assert.equal(node('receiptRecentClear').hidden,false);vm.runInContext('receiptRecentsExpanded=true',ctx);await ctx.renderReceiptRecents();assert.equal((node('receiptRecentList').innerHTML.match(/data-recent-receipt=/g)||[]).length,8);assert.match(node('receiptRecentList').innerHTML,/data-recent-receipt="bill-1"/);
 console.log('PASS: bill quantities, local partial drafts, confirmed unposted receipt contract, source untouched, locked result, recent progress, explicit zero, cross-document restore, user isolation and retained pending work');
})().catch(error=>{console.error(error);process.exitCode=1;});
