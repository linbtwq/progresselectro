// список предварительных накладных и сохранение фактических количеств
let receiptState = {list:[],cursor:null,loaded:false,data:null,values:{},shown:50,saving:false,review:false,conflict:false};
let receiptListSeq = 0, receiptDocSeq = 0;
let receiptListAbort = null, receiptDocAbort = null;

function receiptDraftKey(id, user = currentUser) { return user ? 'receiptDraft:' + user.id + ':' + id : null; }
function receiptDateInput(date) { return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-'); }
function receiptQuantity(value) {
    const text = String(value).trim();
    if (!/^\d+(?:[.,]\d{0,3})?$/.test(text)) return null;
    const quantity = Number(text.replace(',','.'));
    return Number.isFinite(quantity) && quantity >= 0 && quantity < 1e9 ? quantity : null;
}
function validReceipt(data) {
    return data?.receipt_schema === 1 && typeof data.document?.id === 'string' && typeof data.revision === 'string' &&
        typeof data.readonly === 'boolean' && Array.isArray(data.lines) && data.lines.length <= 2000 && new Set(data.lines.map(row=>row.line)).size === data.lines.length &&
        data.lines.every(row=>Number.isInteger(row.line) && row.line > 0 && typeof row.product_id === 'string' && typeof row.name === 'string' &&
            Number.isFinite(row.quantity) && Number.isFinite(row.expected) && Array.isArray(row.barcodes));
}
function receiptChanges(data, values) {
    return data.lines.filter(row=>Object.hasOwn(values,row.line)).map(row=>{
        const quantity=receiptQuantity(values[row.line]);
        if (quantity === null) throw new Error('Перевірте кількості: дозволені числа від нуля, до трьох знаків після коми.');
        return {...row,quantity};
    }).filter(row=>row.quantity !== data.lines.find(original=>original.line === row.line).quantity);
}
function receiptMessage(text, error = false) {
    const output=document.getElementById('receiptMessage'); output.textContent=text; output.classList.toggle('receipt-error',error);
}
function resetReceipts() {
    document.querySelectorAll('dialog[data-receipt-id]').forEach(dialog=>dialog.close());
    if(typeof stopReceiptScanning==='function')stopReceiptScanning();
    ++receiptListSeq; ++receiptDocSeq; receiptListAbort?.abort(); receiptDocAbort?.abort();
    if (receiptState.review) document.getElementById('confirmDialogCancel')?.click();
    setReceiptBusy(false);
    receiptState={list:[],cursor:null,loaded:false,data:null,values:{},shown:50,saving:false,review:false,conflict:false};
    for (const id of ['receiptList','receiptLines','receiptDocumentMeta']) document.getElementById(id)?.replaceChildren();
    document.getElementById('receiptDocument').hidden=true;
    document.getElementById('receiptsTitle').hidden=false;
    document.getElementById('receiptListSection').hidden=false;
    document.getElementById('receiptMessage').textContent='';
    document.getElementById('receiptLineSearch').value='';
    document.getElementById('receiptQuery').value='';
}
function openReceipts() {
    if (!currentUser || shipmentSending || shipmentReviewPending) return;
    selectWorkspacePage('receiptsPage');
    if (!receiptState.loaded && !receiptState.data) loadReceiptList();
}
async function receiptRequest(params, user, options = {}) {
    const query=new URLSearchParams(params);
    const controller=new AbortController();
    const abort=()=>controller.abort();
    options.signal?.addEventListener('abort',abort,{once:true});
    if(options.signal?.aborted)abort();
    const timeout=options.method === 'POST' ? APP_CONFIG.sendTimeoutMs : APP_CONFIG.loadTimeoutMs;
    let timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;abort();},timeout);
    try {
        const response=await fetchWithTimeout(apiBase+'/goods?'+query.toString(),{...options,signal:controller.signal,cache:'no-store',headers:{'X-User-Code':user.id,...options.headers}},timeout);
        let body=null;
        if(typeof response.text==='function') {
            const raw=await response.text();
            try{body=JSON.parse(raw);}catch{if(!response.ok && raw && !raw.trimStart().startsWith('<'))body={error:raw.slice(0,400)};}
        } else body=await response.json().catch(()=>null);
        if(controller.signal.aborted)throw Object.assign(new Error('Запит скасовано'),{name:'AbortError'});
        return {ok:response.ok,status:response.status,json:async()=>body};
    } catch(error) {
        if(timedOut)throw new Error('Час очікування відповіді 1С вичерпано. Введені кількості залишились на пристрої.');
        throw error;
    } finally {clearTimeout(timer);options.signal?.removeEventListener('abort',abort);}
}
async function receiptResponse(response) {
    const data=await response.json().catch(()=>null);
    if (!response.ok) throw Object.assign(new Error(data?.error || 'Не вдалося прочитати накладну · HTTP '+response.status),{status:response.status});
    return data;
}
function renderReceiptList() {
    const container=document.getElementById('receiptList');
    container.innerHTML=receiptState.list.length ? receiptState.list.map(item=>`<button type="button" class="receipt-card" data-receipt="${escapeHtml(item.id)}">
        <span class="receipt-card-columns"><span><small>Дата</small><span>${escapeHtml(receiptCardDate(item.date))}</span></span><span><small>Вид</small><span class="receipt-kind">Попередня</span></span><span class="receipt-card-amount"><small>Сума</small><b>${receiptCardAmount(item.sum)}</b></span></span>
        <strong class="receipt-card-supplier">${escapeHtml(item.supplier || 'Контрагента не вказано')}</strong>
        <span class="receipt-card-footer"><span><span>№ ${escapeHtml(item.number)}</span>${item.supplier_number ? `<small>№ постачальника: ${escapeHtml(item.supplier_number)}</small>` : ''}${item.status ? `<small>${escapeHtml(item.status)}</small>` : ''}</span><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></span></button>`).join('') : emptyStateHtml('Накладних за вибраний період немає','24px 12px','history');
    document.getElementById('receiptListMore').hidden=!receiptState.cursor;
}
function receiptCardDate(value) {
    if(!value)return '—';
    const date=invoiceDateParts(value);
    return date ? String(date.day).padStart(2,'0')+'.'+String(date.month).padStart(2,'0')+'.'+date.year : '—';
}
function receiptCardAmount(value) {
    if(typeof value==='string') {
        const normalized=value.replace(/\s/g,'').replace(',','.');
        value=/^-?\d+(?:\.\d+)?$/.test(normalized) ? Number(normalized) : null;
    }
    return Number.isFinite(value) ? money(value)+' ₴' : '—';
}
async function loadReceiptList(more = false) {
    if (!currentUser || receiptState.saving || receiptState.review) return;
    const user=currentUser, seq=++receiptListSeq;
    receiptListAbort?.abort(); receiptListAbort=new AbortController();
    const params={receipts:'list',from:document.getElementById('receiptFrom').value.replaceAll('-',''),to:document.getElementById('receiptTo').value.replaceAll('-',''),q:document.getElementById('receiptQuery').value.trim()};
    const signature=JSON.stringify({...params,before_date:undefined,before_number:undefined});
    if(more && receiptState.signature !== signature)more=false;
    if (more && receiptState.cursor) Object.assign(params,receiptState.cursor);
    const key='receipts:list:'+user.id;
    const button=document.getElementById('receiptListMore'); button.disabled=true;
    receiptMessage('Завантажуємо прихідні…');
    try {
        if (!navigator.onLine) {
            const saved=await localDB.load(key);
            if (user !== currentUser || seq !== receiptListSeq) return;
            if (!saved || saved.signature !== signature) throw new Error('Потрібен зв’язок із 1С для цього списку.');
            receiptState.list=saved.items; receiptState.cursor=null; receiptState.loaded=true; renderReceiptList();
            receiptMessage('Збережений список · без зв’язку з 1С'); return;
        }
        const data=await receiptResponse(await receiptRequest(params,user,{signal:receiptListAbort.signal}));
        if (user !== currentUser || seq !== receiptListSeq) return;
        if (data?.receipt_schema !== 1 || !Array.isArray(data.items) || data.items.some(item=>typeof item?.id !== 'string' || typeof item.number !== 'string')) throw new Error('Для прихідних потрібно оновити HTTP-модуль 1С.');
        const previous=more ? receiptState.list : [];
        receiptState.list=[...new Map([...previous,...data.items].map(item=>[item.id,item])).values()];
        receiptState.cursor=data.has_more ? {before_date:data.next_date,before_number:data.next_number} : null;
        receiptState.loaded=true; receiptState.signature=signature; renderReceiptList(); receiptMessage('');
        localDB.save(key,{signature,items:receiptState.list}).catch(()=>{});
    } catch (error) { if (user === currentUser && seq === receiptListSeq && error.name !== 'AbortError') receiptMessage(error.message || 'Немає зв’язку з 1С',true); }
    finally { if (user === currentUser && seq === receiptListSeq) button.disabled=false; }
}
async function openReceipt(id, discard = false) {
    if (!currentUser || receiptState.saving || receiptState.review) return;
    const user=currentUser, seq=++receiptDocSeq;
    receiptDocAbort?.abort(); receiptDocAbort=new AbortController();
    receiptMessage('Завантажуємо накладну…');
    try {
        const key='receipt:v1:'+user.id+':'+id;
        const data=navigator.onLine ? await receiptResponse(await receiptRequest({receipt:id},user,{signal:receiptDocAbort.signal})) : await localDB.load(key);
        if (user !== currentUser || seq !== receiptDocSeq) return;
        if (!validReceipt(data)) throw new Error('Накладна недоступна. Перевірте зв’язок і версію HTTP-модуля 1С.');
        const draftKey=receiptDraftKey(id,user), draft=readJsonSafe(draftKey,null);
        if (!discard && draft && draft.revision !== data.revision) {
            const confirmed=await showConfirmDialog({title:'Накладна змінилася в 1С',message:'Завантажити актуальну версію? Незбережені кількості цієї накладної на пристрої буде скинуто.',okText:'Завантажити',cancelText:'Залишити'});
            if (!confirmed || user !== currentUser || seq !== receiptDocSeq) return;
            localStorage.removeItem(draftKey);
        }
        if (discard) localStorage.removeItem(draftKey);
        receiptState.data=data; receiptState.values=!discard && draft?.revision === data.revision ? {...draft.values} : {};
        receiptState.shown=50; receiptState.conflict=false;
        document.getElementById('receiptLineSearch').value='';
        document.getElementById('receiptListSection').hidden=true; document.getElementById('receiptDocument').hidden=false;
        document.getElementById('receiptsTitle').hidden=true;
        renderReceiptDocument(); receiptMessage(navigator.onLine ? '' : 'Збережена накладна. Кількості можна звіряти; відправлення — після відновлення зв’язку.');
        if (navigator.onLine) localDB.save(key,data).catch(()=>{});
    } catch (error) { if (user === currentUser && seq === receiptDocSeq && error.name !== 'AbortError') receiptMessage(error.message || 'Не вдалося відкрити накладну',true); }
}
function renderReceiptDocument() {
    const data=receiptState.data;
    if (!data) return;
    const doc=data.document;
    document.getElementById('receiptNumber').textContent='№ '+doc.number;
    document.getElementById('receiptSupplier').textContent=doc.supplier || 'Постачальник не вказаний';
    document.getElementById('receiptDocumentMeta').textContent=[formatInvoiceDate(doc.date),doc.supplier_number ? 'Документ постачальника: '+doc.supplier_number : '',doc.comment].filter(Boolean).join(' · ');
    document.getElementById('receiptReadonly').hidden=!data.readonly;
    document.getElementById('receiptScan').hidden=data.readonly;
    renderReceiptLines();
}
function renderReceiptLines() {
    const data=receiptState.data;
    if (!data) return;
    const query=document.getElementById('receiptLineSearch').value.trim().toLowerCase();
    const matches=data.lines.filter(row=>[row.name,row.code,row.variant,...row.barcodes].join(' ').toLowerCase().includes(query));
    document.getElementById('receiptLines').innerHTML=matches.slice(0,receiptState.shown).map(row=>{
        const value=Object.hasOwn(receiptState.values,row.line) ? receiptState.values[row.line] : String(row.quantity);
        return `<article class="incoming-line" data-receipt-line="${row.line}"><button type="button" class="receipt-product-open" data-receipt-product="${row.line}" aria-haspopup="dialog"><strong>${escapeHtml(row.name)}</strong><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button><small>${escapeHtml([row.code,row.variant,row.unit].filter(Boolean).join(' · '))}</small>
            <div class="receipt-quantities"><span>По накладній<br><b>${fmt(row.expected)} ${escapeHtml(row.unit || '')}</b></span><label>Отримали, ${escapeHtml(row.unit || 'од.')}<input type="text" inputmode="decimal" autocomplete="off" maxlength="16" data-receipt-quantity="${row.line}" aria-label="Фактична кількість: ${escapeHtml(row.name)}" value="${escapeHtml(value)}" ${data.readonly ? 'disabled' : ''}></label></div>
            <small data-receipt-difference="${row.line}" role="status"></small></article>`;
    }).join('') || '<p class="workspace-note">Товарів не знайдено</p>';
    document.getElementById('receiptLinesMore').hidden=matches.length <= receiptState.shown;
    updateReceiptSummary();
}
function syncReceiptProductBarcodes(data,user,row,records,change) {
    if(currentUser!==user || receiptState.data!==data)return;
    const codes=records.map(record=>record.barcode);
    for(const line of data.lines.filter(line=>line.product_id===row.product_id)) {
        let mappings=(line.scan_codes||[]).flatMap(record=>{
            if(change.previous && record.barcode===change.previous)return [{...record,barcode:change.barcode}];
            return codes.includes(record.barcode) ? [record] : [];
        });
        if(change.scanCode)mappings=[...mappings.filter(record=>record.barcode!==change.scanCode.barcode),change.scanCode];
        line.scan_codes=mappings;line.barcodes=[...codes];
    }
    localDB.save('receipt:v1:'+user.id+':'+data.document.id,data).catch(()=>{});
}
function openReceiptProduct(line,trigger) {
    const data=receiptState.data,user=currentUser;
    if(!data || !user || receiptState.saving || receiptState.review || document.querySelector('dialog[open]'))return;
    const row=data.lines.find(row=>row.line===line);if(!row)return;
    const cached=goodsData.find(item=>item.code===row.code);
    const item={...cached,name:row.name,code:row.code,barcodes:row.barcodes,barcode:row.barcodes[0]||''};
    const receipt={...row,received:receiptQuantity(receiptState.values[row.line] ?? row.quantity)};
    openGoodsDetails(item,trigger,false,{receipt,receiptId:data.document.id,barcodes:{
        addContext:data.readonly ? undefined : {receipt_id:data.document.id,receipt_line:row.line,revision:data.revision},
        onChange:(records,change)=>syncReceiptProductBarcodes(data,user,row,records,change)
    }}).catch(()=>{if(currentUser===user)receiptMessage('Не вдалося відкрити картку товару',true);});
}
function updateReceiptSummary() {
    const data=receiptState.data;
    if (!data) return;
    let changed=0,differences=0,invalid=false;
    const labels=new Map(Array.from(document.querySelectorAll('[data-receipt-difference]'),label=>[Number(label.dataset.receiptDifference),label]));
    for (const row of data.lines) {
        const quantity=receiptQuantity(Object.hasOwn(receiptState.values,row.line) ? receiptState.values[row.line] : row.quantity);
        if (quantity === null) invalid=true;
        else if (quantity !== row.quantity) changed++;
        if(quantity !== null && quantity !== row.expected)differences++;
        const label=labels.get(row.line);
        if (label) {
            const difference=quantity === null ? null : Number((quantity-row.expected).toFixed(3));
            label.textContent=quantity === null ? 'Введіть число від нуля, до трьох знаків після коми' : difference ? (difference > 0 ? 'Зайвих: ' : 'Не вистачає: ')+fmt(Math.abs(difference))+' '+(row.unit || '') : '';
            label.classList.toggle('receipt-error',quantity === null || difference !== 0);
        }
    }
    const count=data.lines.length, last=count%10, suffix=count%100>=11 && count%100<=14 ? 'позицій' : last===1 ? 'позиція' : last>=2 && last<=4 ? 'позиції' : 'позицій';
    document.getElementById('receiptProgress').textContent=count+' '+suffix+(invalid ? ' · перевірте кількості' : differences ? ' · розбіжностей: '+differences : ' · кількості збігаються');
    document.getElementById('receiptSave').textContent=changed ? 'Зберегти в 1С' : 'Підтвердити кількості';
    document.getElementById('receiptSave').disabled=data.readonly || invalid || !count || receiptState.saving || receiptState.review || receiptState.conflict;
}
function saveReceiptDraft() {
    if (!currentUser || !receiptState.data) return;
    const key=receiptDraftKey(receiptState.data.document.id);
    if (!Object.keys(receiptState.values).length) localStorage.removeItem(key);
    else localStorage.setItem(key,JSON.stringify({revision:receiptState.data.revision,values:receiptState.values}));
}
function setReceiptBusy(busy) {
    document.getElementById('receiptDocument').inert=busy;
    document.querySelectorAll('.catalog-nav button').forEach(button=>button.disabled=busy);
}
async function submitReceipt() {
    if (!currentUser || !receiptState.data || receiptState.data.readonly || receiptState.saving || receiptState.review || receiptState.conflict) return;
    if (!navigator.onLine) return receiptMessage('Кількості збережені на пристрої. Для відправлення потрібен зв’язок із 1С.',true);
    const user=currentUser, data=receiptState.data;
    let changes,lines;
    try {
        changes=receiptChanges(data,receiptState.values);
        lines=changes.length ? changes : data.lines.map(row=>({...row,quantity:receiptQuantity(Object.hasOwn(receiptState.values,row.line) ? receiptState.values[row.line] : row.quantity)}));
        if(lines.some(row=>row.quantity===null))throw new Error('Перевірте отримані кількості перед підтвердженням.');
        saveReceiptDraft();
    } catch (error) { return receiptMessage(error.message,true); }
    if (!lines.length) return;
    receiptState.review=true; setReceiptBusy(true);
    try {
        const confirmed=await showConfirmDialog({title:changes.length ? 'Зберегти фактичні кількості?' : 'Підтвердити отримані кількості?',message:changes.length ? 'Зміни буде записано в попередню прихідну накладну. Остаточне оприбуткування виконується окремо в 1С.' : '1С перевірить кількості в попередній накладній. Остаточне оприбуткування виконується окремо в 1С.',
            details:lines.map(row=>row.name+': '+(changes.length ? fmt(data.lines.find(original=>original.line===row.line).quantity)+' → ' : '')+fmt(row.quantity)+' '+row.unit),okText:changes.length ? 'Зберегти в 1С' : 'Підтвердити',cancelText:'Редагувати'});
        if (!confirmed || currentUser !== user || receiptState.data !== data) return;
        receiptState.review=false; receiptState.saving=true; receiptMessage(changes.length ? 'Зберігаємо кількості в 1С…' : 'Підтверджуємо кількості в 1С…');
        const response=await receiptRequest({action:'receipt'},user,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:data.document.id,revision:data.revision,lines:lines.map(({line,product_id,quantity})=>({line,product_id,quantity}))})});
        const result=await receiptResponse(response);
        if (currentUser !== user || receiptState.data !== data) return;
        if (result.ok !== true || !validReceipt(result)) throw new Error('1С не підтвердила збереження. Введені кількості залишились на пристрої.');
        localStorage.removeItem(receiptDraftKey(data.document.id,user));
        receiptState.data=result; receiptState.values={}; receiptState.loaded=false;
        renderReceiptDocument(); receiptMessage(changes.length ? 'Фактичні кількості збережено в 1С' : 'Кількості підтверджено в 1С');
        localDB.save('receipt:v1:'+user.id+':'+data.document.id,result).catch(()=>{});
    } catch (error) {
        if (currentUser === user) { if (error.status === 409) receiptState.conflict=true; receiptMessage(error.message || 'Немає підтвердження з 1С. Кількості залишились на пристрої.',true); }
    } finally {
        if (currentUser === user) { receiptState.review=false; receiptState.saving=false; setReceiptBusy(false); updateReceiptSummary(); }
    }
}
function initReceipts() {
    const today=new Date(), from=new Date(today); from.setDate(from.getDate()-29);
    document.getElementById('receiptFrom').value=receiptDateInput(from); document.getElementById('receiptTo').value=receiptDateInput(today);
    document.getElementById('receiptsBtn').addEventListener('click',openReceipts);
    document.getElementById('receiptFilter').addEventListener('submit',event=>{event.preventDefault();loadReceiptList();});
    document.getElementById('receiptListMore').addEventListener('click',()=>loadReceiptList(true));
    document.getElementById('receiptList').addEventListener('click',event=>{const button=event.target.closest('[data-receipt]');if(button)openReceipt(button.dataset.receipt);});
    document.getElementById('receiptBack').addEventListener('click',()=>{
        if(receiptState.saving || receiptState.review)return;
        receiptState.data=null; ++receiptDocSeq; receiptDocAbort?.abort();
        document.getElementById('receiptsTitle').hidden=false;
        document.getElementById('receiptDocument').hidden=true;document.getElementById('receiptListSection').hidden=false;receiptMessage('');
        if(!receiptState.loaded)loadReceiptList();
    });
    document.getElementById('receiptReload').addEventListener('click',async()=>{
        if(!receiptState.data || receiptState.saving || receiptState.review)return;
        const user=currentUser,id=receiptState.data.document.id;
        if(Object.keys(receiptState.values).length && !await showConfirmDialog({title:'Оновити накладну?',message:'Незбережені кількості буде скинуто.',okText:'Оновити',cancelText:'Залишити'}))return;
        if(currentUser===user)openReceipt(id,true);
    });
    document.getElementById('receiptLineSearch').addEventListener('input',()=>{receiptState.shown=50;renderReceiptLines();});
    document.getElementById('receiptLinesMore').addEventListener('click',()=>{receiptState.shown+=50;renderReceiptLines();});
    document.getElementById('receiptLines').addEventListener('input',event=>{
        const input=event.target.closest('[data-receipt-quantity]');
        if(!input || !receiptState.data || receiptState.saving || receiptState.review || receiptState.data.readonly)return;
        receiptState.values[input.dataset.receiptQuantity]=input.value;
        try {saveReceiptDraft();}catch{receiptMessage('Не вдалося зберегти кількості на пристрої. Не закривайте накладну до відправлення в 1С.',true);}
        updateReceiptSummary();
    });
    document.getElementById('receiptLines').addEventListener('click',event=>{
        if(event.target.closest('input,label'))return;
        const row=event.target.closest('[data-receipt-line]');
        if(row)openReceiptProduct(Number(row.dataset.receiptLine),row.querySelector('[data-receipt-product]'));
    });
    document.getElementById('receiptScan').addEventListener('click',startReceiptScanning);
    initReceiptScanner();
    document.getElementById('receiptSave').addEventListener('click',submitReceipt);
}
