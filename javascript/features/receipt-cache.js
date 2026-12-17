// накладная хранится две недели; незавершённая приёмка остаётся до отправления
const RECEIPT_KEEP_MS=14*86400000;
const receiptCacheQueues=new Map();
function receiptHasPendingDraft(id,user,document) {
    if(readJsonSafe('receiptOperation:'+user.id+':'+id,null))return true;
    if(document && receiptFinished(document) && document.source_type!=='supplier_invoice')return false;
    const draft=readJsonSafe('receiptDraft:'+user.id+':'+id,null);
    return draft && draft.status!=='saved' && Object.keys(draft.values||{}).length>0;
}
function receiptCacheTask(user,task) {
    const previous=receiptCacheQueues.get(user.id)||Promise.resolve();
    const next=previous.catch(()=>{}).then(task);receiptCacheQueues.set(user.id,next);
    next.finally(()=>{if(receiptCacheQueues.get(user.id)===next)receiptCacheQueues.delete(user.id);}).catch(()=>{});
    return next;
}
async function saveReceiptCache(data,user,downloaded=false) {
    return receiptCacheTask(user,async()=>{
        const key='receipts:index:'+user.id,index=await localDB.load(key)||{};
        const id=data.document.id,previous=index[id];
        await localDB.save('receipt:v1:'+user.id+':'+id,data);
        index[id]={...previous,downloadedAt:downloaded ? Date.now() : previous?.downloadedAt||Date.now(),document:data.document,lineCount:data.lines.length};
        await localDB.save(key,index);
    });
}
async function markReceiptOpened(data,user) {
    return receiptCacheTask(user,async()=>{
        const key='receipts:index:'+user.id,index=await localDB.load(key)||{},id=data.document.id;
        index[id]={...index[id],downloadedAt:index[id]?.downloadedAt||Date.now(),lastOpenedAt:Date.now(),hiddenFromRecents:false,document:data.document,lineCount:data.lines.length};
        await localDB.save(key,index);
    });
}
async function clearReceiptRecents(user) {
    return receiptCacheTask(user,async()=>{
        const key='receipts:index:'+user.id;
        const index=await localDB.load(key)||{};
        for(const entry of Object.values(index))entry.hiddenFromRecents=true;
        await localDB.save(key,index);
    });
}
async function recentReceiptItems(user,limit=5) {
    const index=await localDB.load('receipts:index:'+user.id)||{};
    const items=Object.entries(index).map(([id,entry])=>{
        const draft=readJsonSafe('receiptDraft:'+user.id+':'+id,null),finished=receiptFinished(entry.document);
        const pending=receiptHasPendingDraft(id,user,entry.document);
        const checked=Object.values(draft?.values||{}).filter(value=>typeof receiptQuantity==='function' ? receiptQuantity(value)!==null : /^\d+(?:[.,]\d{0,3})?$/.test(String(value))).length;
        return {...entry,id,pending,checked:finished ? entry.lineCount : Math.min(checked,entry.lineCount||checked),lastUsed:Math.max(entry.lastOpenedAt||entry.downloadedAt||0,draft?.updatedAt||0)};
    }).filter(entry=>receiptVisible(entry.document) && entry.lastUsed && (entry.pending || (!entry.hiddenFromRecents && Date.now()-entry.downloadedAt<RECEIPT_KEEP_MS)))
        .sort((a,b)=>Number(b.pending)-Number(a.pending)||b.lastUsed-a.lastUsed);
    const selected=items.slice(0,items.filter(entry=>entry.pending).length+limit);
    return Promise.all(selected.map(async(entry,position)=>{
        if(position<5 && !Number.isInteger(entry.lineCount)){
            const data=await localDB.load('receipt:v1:'+user.id+':'+entry.id);
            entry.lineCount=data?.lines?.length;
            if(receiptFinished(entry.document))entry.checked=entry.lineCount;
        }
        return entry;
    }));
}
async function pruneReceiptCache(user,now=Date.now()) {
    return receiptCacheTask(user,async()=>{
        const key='receipts:index:'+user.id,index=await localDB.load(key)||{};
        if(!Object.keys(index).length) {
            for(const legacyKey of await localDB.keys('receipt:v1:'+user.id+':')) {
                const data=await localDB.load(legacyKey);
                if(data?.document?.id)index[data.document.id]={downloadedAt:now,document:data.document};
            }
        }
        for(const [id,entry] of Object.entries(index)) {
            if(now-entry.downloadedAt<RECEIPT_KEEP_MS || receiptHasPendingDraft(id,user,entry.document))continue;
            await localDB.remove('receipt:v1:'+user.id+':'+id);
            const draft=readJsonSafe('receiptDraft:'+user.id+':'+id,null);
            if(draft && (draft.status==='saved' || receiptFinished(entry.document)))localStorage.removeItem('receiptDraft:'+user.id+':'+id);
            delete index[id];
        }
        await localDB.save(key,index);await localDB.remove('receipts:list:'+user.id);return index;
    });
}
async function loadReceiptCache(id,user) {
    const index=await localDB.load('receipts:index:'+user.id)||{};
    if(index[id] && Date.now()-index[id].downloadedAt>=RECEIPT_KEEP_MS && !receiptHasPendingDraft(id,user,index[id].document)){
        await pruneReceiptCache(user);return undefined;
    }
    const data=await localDB.load('receipt:v1:'+user.id+':'+id);
    // старые сохранения получают срок при первом открытии после обновления
    if(data && !index[id])await saveReceiptCache(data,user,true);
    return data;
}
function receiptFinished(doc) {return doc.closed===true || doc.accepted===true || doc.has_receipt===true;}
function receiptVisible(doc) {return doc.closed!==true && doc.multiple_receipts!==true;}
function receiptMatchesAcceptance(doc,filter) {return receiptVisible(doc) && (!filter || receiptFinished(doc)===(filter==='1'));}
function receiptListCacheSignature(params) {return JSON.stringify([params.from,params.to,params.q,params.accepted||'','receipt-state-v3',params.source||'preliminary']);}
async function loadReceiptListCache(user,params) {
    const queries=await localDB.load('receipts:queries:'+user.id)||{};
    const saved=queries[receiptListCacheSignature(params)];
    return saved && Date.now()-saved.downloadedAt<RECEIPT_KEEP_MS && Array.isArray(saved.items) ? saved : null;
}
async function saveReceiptListCache(user,params,items,cursor) {
    return receiptCacheTask(user,async()=>{
        const key='receipts:queries:'+user.id,queries=await localDB.load(key)||{};
        queries[receiptListCacheSignature(params)]={items,cursor,source:params.source||'preliminary',downloadedAt:Date.now()};
        const recent=Object.entries(queries).filter(([,entry])=>Date.now()-entry.downloadedAt<RECEIPT_KEEP_MS).sort((a,b)=>b[1].downloadedAt-a[1].downloadedAt).slice(0,10);
        await localDB.save(key,Object.fromEntries(recent));
    });
}
async function updateReceiptListCache(user,document) {
    return receiptCacheTask(user,async()=>{
        const key='receipts:queries:'+user.id,queries=await localDB.load(key);
        if(!queries)return;
        for(const [signature,query] of Object.entries(queries)){
            const accepted=JSON.parse(signature)[3]||'';
            query.items=query.items.map(item=>item.id===document.id ? {...item,...document} : item).filter(item=>receiptMatchesAcceptance(item,accepted));
        }
        await localDB.save(key,queries);
    });
}
async function receiptCachedList(user,params) {
    const index=await pruneReceiptCache(user),from=params.from,to=params.to,q=params.q.toLowerCase();
    return Object.values(index).map(entry=>entry.document).filter(doc=>{
        if(params.source && (doc.source_type||'preliminary')!==params.source)return false;
        if(!receiptMatchesAcceptance(doc,params.accepted))return false;
        const date=invoiceDateParts(doc.date);
        const day=date ? String(date.year)+String(date.month).padStart(2,'0')+String(date.day).padStart(2,'0') : '';
        return day>=from && day<=to && [doc.number,doc.supplier,doc.supplier_number].join(' ').toLowerCase().includes(q);
    }).sort((a,b)=>{
        const date=doc=>{const d=invoiceDateParts(doc.date);return d ? Date.UTC(d.year,d.month-1,d.day,d.hour,d.minute) : 0;};
        return date(b)-date(a)||b.number.localeCompare(a.number);
    });
}
