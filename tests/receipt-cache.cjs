const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
(async()=>{
 const db=new Map(),drafts=new Map();let now=Date.parse('2026-12-07T10:00:00Z');
 const ctx=vm.createContext({Intl,Date:class extends Date{static now(){return now;}},localStorage:{getItem:key=>drafts.get(key)||null,removeItem:key=>drafts.delete(key)},
 localDB:{save:async(key,value)=>{await Promise.resolve();db.set(key,structuredClone(value));},load:async key=>structuredClone(db.get(key)),remove:async key=>db.delete(key),keys:async prefix=>[...db.keys()].filter(key=>key.startsWith(prefix))}});
 for(const file of ['javascript/core/utils.js','javascript/features/receipt-cache.js'])vm.runInContext(fs.readFileSync(file,'utf8'),ctx);
 const user={id:'one'},other={id:'two'},document=id=>({document:{id,number:id,date:'2026-12-07 12:00:00',supplier:'Електро',supplier_number:'123'},lines:[{quantity:5}]});db.set('receipts:list:one',{items:[{id:'obsolete'}]});
 await Promise.all([ctx.saveReceiptCache(document('a'),user,true),ctx.saveReceiptCache(document('b'),user,true)]);
 assert.equal(Object.keys(db.get('receipts:index:one')).length,2,'parallel saves must not lose index entries');
 const downloaded=db.get('receipts:index:one').a.downloadedAt;now+=86400000;
 await ctx.saveReceiptCache(document('a'),user);assert.equal(db.get('receipts:index:one').a.downloadedAt,downloaded,'barcode refresh must not reset retention');
 drafts.set('receiptDraft:one:a',JSON.stringify({status:'pending',values:{1:'0'}}));drafts.set('receiptDraft:one:b',JSON.stringify({status:'saved',values:{1:'5'}}));
 now+=14*86400000;await ctx.pruneReceiptCache(user);assert(db.has('receipt:v1:one:a'),'unsent zero is also a protected draft');assert(!db.has('receipt:v1:one:b'));assert(!drafts.has('receiptDraft:one:b'));
 assert(!db.has('receipts:list:one'),'obsolete header cache must not outlive retained documents');
 assert.equal((await ctx.receiptCachedList(user,{from:'20261201',to:'20261231',q:'Електро'})).length,1);
 assert.equal((await ctx.receiptCachedList(other,{from:'20261201',to:'20261231',q:''})).length,0);
 const finished=document('a');finished.document.accepted=true;
 await ctx.saveReceiptCache(finished,user);
 assert((await ctx.loadReceiptCache('a',user)).document.accepted,'remote completion must not discard an unsent draft');
 assert.equal(JSON.parse(drafts.get('receiptDraft:one:a')).values[1],'0','an unsent explicit zero survives cache pruning of completed receipts');
 drafts.set('receiptDraft:one:a',JSON.stringify({status:'saved',values:{1:'0'}}));await ctx.pruneReceiptCache(user);assert.equal(await ctx.loadReceiptCache('a',user),undefined,'expired submitted receipt must not reappear');
 db.set('receipt:v1:one:legacy',document('legacy'));const migrated=await ctx.loadReceiptCache('legacy',user);assert.equal(migrated.document.id,'legacy');assert.equal(db.get('receipts:index:one').legacy.downloadedAt,now);
 console.log('PASS: 14-day retention, pending drafts protected, submitted cleanup, concurrent saves, offline filtering, user isolation, legacy migration');
})().catch(error=>{console.error(error);process.exitCode=1;});
