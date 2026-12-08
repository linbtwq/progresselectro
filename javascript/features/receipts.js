// список предварительных накладных и сохранение фактических количеств
let receiptState = {list:[],cursor:null,loaded:false,data:null,values:{},savedValues:{},shown:50,saving:false,review:false,conflict:false};
let receiptListSeq = 0, receiptDocSeq = 0;
let receiptListAbort = null, receiptDocAbort = null;
function receiptReceived(row) {return receiptQuantity(receiptState.data?.readonly ? row.quantity : Object.hasOwn(receiptState.values,row.line) ? receiptState.values[row.line] : 0);}
function receiptReviewed(row) {return Object.hasOwn(receiptState.values,row.line);}
function receiptAcceptanceSupported(data=receiptState.data) {return data?.acceptance_schema===1 && typeof data.document?.accepted==='boolean';}
function receiptFullyReviewed() {return !!receiptState.data?.lines.length && receiptState.data.lines.every(row=>receiptReviewed(row) && receiptReceived(row)!==null);}
function receiptNeedsCompletion() {return !receiptState.data?.readonly && receiptAcceptanceSupported() && (!receiptState.data.document.accepted || receiptState.data.document.acceptance_status===false) && receiptFullyReviewed();}
function updateReceiptListDocument(documentData) {
    const accepted=document.getElementById('receiptAcceptance').value;
    receiptState.list=receiptState.list.map(item=>item.id===documentData.id ? {...item,...documentData} : item).filter(item=>receiptMatchesAcceptance(item,accepted));
}
// проверено и отправлено — разные вещи; уже подтверждённое второй раз не шлём
function receiptPending(row) {
    return !receiptState.data?.readonly && receiptReviewed(row) && (!Object.hasOwn(receiptState.savedValues||{},row.line) ||
        receiptReceived(row)!==receiptQuantity(receiptState.savedValues[row.line]));
}
function restoreReceiptDraft(data,user) {
    const draft=readJsonSafe(receiptDraftKey(data.document.id,user),null);
    const matches=draft?.revision===data.revision;
    const accepted=receiptAcceptanceSupported(data) && data.document.accepted ? Object.fromEntries(data.lines.map(row=>[row.line,String(row.quantity)])) : {};
    receiptState.data=data;receiptState.values={...accepted,...(matches ? draft.values : {})};
    receiptState.savedValues={...accepted,...(matches ? draft.savedValues || (draft.status==='saved' ? draft.values : {}) : {})};
    receiptState.draftStatus=matches ? draft.status||'pending' : 'pending';
    receiptState.shown=50;receiptState.conflict=false;
}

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
        (data.acceptance_schema!==1 || typeof data.document.accepted==='boolean') &&
        typeof data.readonly === 'boolean' && Array.isArray(data.lines) && data.lines.length <= 2000 && new Set(data.lines.map(row=>row.line)).size === data.lines.length &&
        data.lines.every(row=>Number.isInteger(row.line) && row.line > 0 && typeof row.product_id === 'string' && typeof row.name === 'string' &&
            Number.isFinite(row.quantity) && Number.isFinite(row.expected) && Array.isArray(row.barcodes));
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
    receiptState={list:[],cursor:null,loaded:false,data:null,values:{},savedValues:{},shown:50,saving:false,review:false,conflict:false};
    for (const id of ['receiptList','receiptLines','receiptDocumentMeta']) document.getElementById(id)?.replaceChildren();
    document.getElementById('receiptDocument').hidden=true;
    document.getElementById('receiptsTitle').hidden=false;
    document.getElementById('receiptListSection').hidden=false;
    document.getElementById('receiptMessage').textContent='';
    document.getElementById('receiptLineSearch').value='';
    document.getElementById('receiptQuery').value='';
    document.getElementById('receiptAcceptance').value='';
}
function openReceipts() {
    if (!currentUser || shipmentSending || shipmentReviewPending) return;
    selectWorkspacePage('receiptsPage');
    if (!receiptState.data && (!receiptState.loaded || Date.now()-(receiptState.listCheckedAt||0)>=60000)) loadReceiptList();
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
    container.innerHTML=receiptState.list.length ? receiptState.list.map(item=>`<button type="button" class="receipt-card${receiptFinished(item) ? ' receipt-card-accepted' : ''}" data-receipt="${escapeHtml(item.id)}">
        <span class="receipt-card-columns"><span><small>Дата</small><span>${escapeHtml(receiptCardDate(item.date))}</span></span><span><small>Вид</small><span class="receipt-kind">Попередня</span></span><span class="receipt-card-amount"><small>Сума</small><b>${receiptCardAmount(item.sum)}</b></span></span>
        <strong class="receipt-card-supplier">${escapeHtml(item.supplier || 'Контрагента не вказано')}</strong>
        <span class="receipt-card-footer"><span><span>№ ${escapeHtml(item.number)}</span>${item.has_receipt===true ? '<small class="receipt-accepted-label">✓ Приход оформлено</small>' : item.accepted===true ? '<small class="receipt-accepted-label">✓ Прийнято</small>' : ''}${item.supplier_number ? `<small>№ постачальника: ${escapeHtml(item.supplier_number)}</small>` : ''}${item.status ? `<small>${escapeHtml(item.status)}</small>` : ''}</span><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></span></button>`).join('') : `<div class="receipt-empty"><strong>${document.getElementById('receiptAcceptance').value==='1' ? 'Прийнятих накладних за цей період немає' : document.getElementById('receiptAcceptance').value==='0' ? 'Усі накладні за цей період опрацьовані' : 'Накладних за цей період немає'}</strong><p class="workspace-note">Змініть період або виберіть інший стан приймання.</p></div>`;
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
    const params={receipts:'list',from:document.getElementById('receiptFrom').value.replaceAll('-',''),to:document.getElementById('receiptTo').value.replaceAll('-',''),q:document.getElementById('receiptQuery').value.trim(),accepted:document.getElementById('receiptAcceptance').value};
    const signature=JSON.stringify({...params,before_date:undefined,before_number:undefined});
    if(more && receiptState.signature !== signature)more=false;
    if (more && receiptState.cursor) Object.assign(params,receiptState.cursor);
    const button=document.getElementById('receiptListMore'); button.disabled=true;
    const refreshButton=document.getElementById('receiptListRefresh');refreshButton.disabled=true;refreshButton.textContent='Оновлюємо…';
    receiptMessage('Завантажуємо прихідні…');
    try {
        const saved=!more ? await loadReceiptListCache(user,params).catch(()=>null) : null;
        if(user!==currentUser || seq!==receiptListSeq)return;
        if(saved){receiptState.list=saved.items;receiptState.cursor=navigator.onLine ? saved.cursor : null;receiptState.signature=signature;receiptState.loaded=true;renderReceiptList();receiptMessage(navigator.onLine ? 'Оновлюємо список…' : 'Збережений список · без зв’язку з 1С.');}
        if (!navigator.onLine) {
            if(saved)return;
            const items=await receiptCachedList(user,params);
            if (user !== currentUser || seq !== receiptListSeq) return;
            receiptState.list=items; receiptState.cursor=null; receiptState.loaded=true; renderReceiptList();
            receiptMessage(items.length ? 'Збережені накладні · доступні без інтернету' : 'За цей період немає завантажених накладних.'); return;
        }
        const data=await receiptResponse(await receiptRequest(params,user,{signal:receiptListAbort.signal}));
        if (user !== currentUser || seq !== receiptListSeq) return;
        if (data?.receipt_schema !== 1 || !Array.isArray(data.items) || data.items.some(item=>typeof item?.id !== 'string' || typeof item.number !== 'string')) throw new Error('Для прихідних потрібно оновити HTTP-модуль 1С.');
        if(params.accepted && data.acceptance_schema!==1)throw Object.assign(new Error('Для відбору прийнятих накладних потрібно оновити HTTP-модуль 1С.'),{status:400});
        if(data.acceptance_schema===1 && data.items.some(item=>typeof item.accepted!=='boolean'))throw Object.assign(new Error('1С не повернула стан приймання накладних.'),{status:400});
        const previous=more ? receiptState.list : [];
        receiptState.list=[...new Map([...previous,...data.items].map(item=>[item.id,item])).values()];
        receiptState.cursor=data.has_more ? {before_date:data.next_date,before_number:data.next_number} : null;
        receiptState.loaded=true; receiptState.signature=signature;receiptState.listCheckedAt=Date.now();renderReceiptList(); receiptMessage('');
        await saveReceiptListCache(user,params,receiptState.list,receiptState.cursor).catch(()=>{});
    } catch (error) {
        if(user!==currentUser || seq!==receiptListSeq || error.name==='AbortError')return;
        if(error.status && error.status<500){receiptMessage(error.message,true);return;}
        const cached=await loadReceiptListCache(user,params).catch(()=>null);
        const items=cached?.items || await receiptCachedList(user,params).catch(()=>[]);
        if(user!==currentUser || seq!==receiptListSeq)return;
        if(items.length){receiptState.list=items;receiptState.cursor=null;receiptState.loaded=true;renderReceiptList();receiptMessage('Немає зв’язку з 1С · показані збережені накладні',true);}
        else receiptMessage(error.message || 'Немає зв’язку з 1С',true);
    }
    finally { if (user === currentUser && seq === receiptListSeq) {button.disabled=false;refreshButton.disabled=false;refreshButton.textContent='Оновити список';} }
}
async function openReceipt(id, discard = false, {refresh = false} = {}) {
    if (!currentUser || receiptState.saving || receiptState.review) return;
    ++receiptListSeq;receiptListAbort?.abort();
    document.getElementById('receiptListMore').disabled=false;
    document.getElementById('receiptListRefresh').disabled=false;document.getElementById('receiptListRefresh').textContent='Оновити список';
    const user=currentUser, seq=++receiptDocSeq;
    const viewport=document.querySelector('#receiptsPage .workspace-scroll');
    const sameDocument=receiptState.data?.document.id===id,previousScroll=viewport?.scrollTop||0;
    if(!receiptState.data)receiptState.listScroll=previousScroll;
    receiptDocAbort?.abort(); receiptDocAbort=new AbortController();
    const reload=document.getElementById('receiptReload');reload.disabled=true;reload.textContent='Оновлюємо…';
    receiptMessage('Завантажуємо накладну…');
    try {
        let shownCached=false;
        const showDocument=data=>{
            restoreReceiptDraft(data,user);
            document.getElementById('receiptLineSearch').value='';
            document.getElementById('receiptListSection').hidden=true;document.getElementById('receiptDocument').hidden=false;
            document.getElementById('receiptsTitle').hidden=true;
            renderReceiptDocument();if(viewport)viewport.scrollTop=sameDocument ? previousScroll : 0;
        };
        // уже загруженную накладную открываем сразу, а не после ожидания сети
        if(!refresh && !discard) {
            const cached=await loadReceiptCache(id,user).catch(()=>null);
            if(user!==currentUser || seq!==receiptDocSeq)return;
            if(validReceipt(cached)){
                showDocument(cached);shownCached=true;
                receiptMessage(navigator.onLine ? 'Накладна відкрита · перевіряємо зміни в 1С…' : 'Збережена накладна · без зв’язку з 1С.');
            }
        }
        if(!navigator.onLine){if(shownCached)return;throw new Error(refresh ? 'Немає зв’язку з 1С. Введені кількості збережені; оновлення не виконано.' : 'Накладна ще не завантажена на цей пристрій. Потрібен зв’язок із 1С.');}
        const data=await receiptResponse(await receiptRequest({receipt:id},user,{signal:receiptDocAbort.signal}));
        if (user !== currentUser || seq !== receiptDocSeq) return;
        if (!validReceipt(data)) throw new Error('Накладна недоступна. Перевірте зв’язок і версію HTTP-модуля 1С.');
        data.document.has_receipt=data.readonly;
        const draftKey=receiptDraftKey(id,user), draft=readJsonSafe(draftKey,null);
        const changedAfterSave=!discard && draft?.status==='saved' && draft.revision!==data.revision;
        if (!data.readonly && !discard && draft && draft.status!=='saved' && draft.revision !== data.revision) {
            if(shownCached){receiptState.conflict=true;updateReceiptSummary();receiptMessage('Накладна змінилася в 1С. Натисніть «Оновити», щоб звірити нову версію. Введені кількості залишились на пристрої.',true);return;}
            const confirmed=await showConfirmDialog({title:'Накладна змінилася в 1С',message:'Завантажити актуальну версію? Незбережені кількості цієї накладної на пристрої буде скинуто.',okText:'Завантажити',cancelText:'Залишити'});
            if (!confirmed || user !== currentUser || seq !== receiptDocSeq) return;
            localStorage.removeItem(draftKey);
        }
        if (discard) localStorage.removeItem(draftKey);
        if(receiptState.data?.document.id===id && receiptState.data.revision===data.revision && !discard) {
            // при том же документе не перерисовываем ввод под пальцами
            const readonlyChanged=receiptState.data.readonly!==data.readonly;
            const acceptanceChanged=receiptAcceptanceSupported(receiptState.data)!==receiptAcceptanceSupported(data) || receiptState.data.document.accepted!==data.document.accepted || receiptState.data.document.acceptance_status!==data.document.acceptance_status;
            if(acceptanceChanged)restoreReceiptDraft(data,user);else Object.assign(receiptState.data,data);
            receiptState.conflict=false;
            if(readonlyChanged || acceptanceChanged){if(typeof stopReceiptScanning==='function')stopReceiptScanning();renderReceiptDocument();}
            else updateReceiptSummary();
        } else showDocument(data);
        updateReceiptListDocument(data.document);
        receiptMessage(changedAfterSave ? 'Накладна змінилася в 1С після відправлення. Кількості потрібно звірити повторно.' : receiptState.draftStatus==='saved' && Object.keys(receiptState.values).length ? 'Кількості збережено в 1С.' : refresh ? 'Накладна актуальна.' : '');
        await saveReceiptCache(data,user,true).catch(()=>{if(user===currentUser)receiptMessage('Накладна відкрита, але її не вдалося зберегти для роботи без інтернету.',true);});
    } catch (error) { if (user === currentUser && seq === receiptDocSeq && error.name !== 'AbortError') receiptMessage(error.message || 'Не вдалося відкрити накладну',true); }
    finally {if(user===currentUser && seq===receiptDocSeq){reload.disabled=false;reload.textContent='Оновити';}}
}
function renderReceiptDocument() {
    const data=receiptState.data;
    if (!data) return;
    if(typeof closeReceiptPosition==='function')closeReceiptPosition();
    receiptState.view='all';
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
    const matches=data.lines.filter(row=>[row.name,row.code,row.variant,...row.barcodes].join(' ').toLowerCase().includes(query) && (typeof receiptLineVisible!=='function' || receiptLineVisible(row)));
    document.getElementById('receiptLines').innerHTML=matches.slice(0,receiptState.shown).map(row=>{
        const value=data.readonly ? String(row.quantity) : Object.hasOwn(receiptState.values,row.line) ? receiptState.values[row.line] : '0';
        return `<article class="incoming-line receiving-row" data-receipt-line="${row.line}"><button type="button" class="receipt-product-open" data-receipt-product="${row.line}" aria-label="Перевірити: ${escapeHtml(row.name)}"><span class="receiving-thumb">${typeof receiptThumbnailHtml==='function' ? receiptThumbnailHtml(row) : ''}</span><span class="receiving-row-name"><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml([row.code ? 'Код: '+row.code : '',row.variant,row.unit].filter(Boolean).join(' · '))}</small></span></button>
            <b class="receiving-expected" aria-label="Очікується">${fmt(row.expected)}</b><label class="receiving-actual"><span class="sr-only">Фактична кількість, ${escapeHtml(row.unit || 'од.')}</span><input type="text" inputmode="decimal" autocomplete="off" maxlength="16" data-receipt-quantity="${row.line}" aria-label="Фактична кількість: ${escapeHtml(row.name)}" value="${escapeHtml(value)}" ${data.readonly ? 'disabled' : ''}></label><b class="receiving-delta" data-receipt-delta="${row.line}" aria-label="Розбіжність">—</b>
            <small data-receipt-difference="${row.line}" role="status"></small>${!data.readonly && !receiptReviewed(row) ? `<button type="button" class="receipt-zero" data-receipt-zero="${row.line}">Підтвердити 0 ${escapeHtml(row.unit||'')}</button>` : ''}</article>`;
    }).join('') || `<p class="receipt-empty workspace-note">${!query && receiptState.view==='pending' ? 'Усі позиції перевірено' : !query && receiptState.view==='difference' ? 'Розбіжностей немає' : !query && receiptState.view==='checked' ? 'Ще немає перевірених позицій' : 'Товарів не знайдено'}</p>`;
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
    saveReceiptCache(data,user).catch(()=>{});
}
function openReceiptProduct(line,trigger) {
    const data=receiptState.data,user=currentUser;
    if(!data || !user || receiptState.saving || receiptState.review || document.querySelector('dialog[open]'))return;
    const row=data.lines.find(row=>row.line===line);if(!row)return;
    const cached=goodsData.find(item=>item.code===row.code);
    const item={...cached,name:row.name,code:row.code,barcodes:row.barcodes,barcode:row.barcodes[0]||''};
    const receipt={...row,received:receiptReceived(row)};
    openGoodsDetails(item,trigger,false,{receipt,receiptId:data.document.id,barcodes:{
        addContext:data.readonly ? undefined : {receipt_id:data.document.id,receipt_line:row.line,revision:data.revision},
        onChange:(records,change)=>syncReceiptProductBarcodes(data,user,row,records,change)
    }}).catch(()=>{if(currentUser===user)receiptMessage('Не вдалося відкрити картку товару',true);});
}
function updateReceiptSummary() {
    const data=receiptState.data;
    if (!data) return;
    let reviewed=0,differences=0,pending=0,saved=0,invalid=false;
    const labels=new Map(Array.from(document.querySelectorAll('[data-receipt-difference]'),label=>[Number(label.dataset.receiptDifference),label]));
    for (const row of data.lines) {
        const quantity=receiptReceived(row),checked=receiptReviewed(row)||data.readonly;
        if (quantity === null) invalid=true;
        if(checked)reviewed++;
        if(receiptPending(row))pending++;
        else if(receiptReviewed(row))saved++;
        if(checked && quantity !== null && quantity !== row.expected)differences++;
        const label=labels.get(row.line);
        if (label) {
            const difference=quantity === null ? null : Number((quantity-row.expected).toFixed(3));
            label.textContent=(!data.readonly && receiptReviewed(row) && !receiptPending(row) ? 'Збережено в 1С · ' : '')+(!checked ? '○ Ще не перевірено' : quantity === null ? 'Введіть число від нуля, до трьох знаків після коми' : difference ? (difference > 0 ? 'Зайвих: ' : 'Не вистачає: ')+fmt(Math.abs(difference))+' '+(row.unit || '') : '✓ Кількість збігається');
            label.classList.toggle('receipt-error',checked && (quantity === null || difference !== 0));
            const article=label.closest('[data-receipt-line]');
            article?.classList.toggle('receipt-checked',checked && quantity!==null && difference===0);
            article?.classList.toggle('receipt-mismatch',checked && (quantity===null || difference!==0));
            article?.querySelector('[data-receipt-zero]')?.toggleAttribute('hidden',checked);
        }
    }
    const count=data.lines.length;
    if(typeof updateReceiptCounters==='function')updateReceiptCounters({count,reviewed,differences});
    document.getElementById('receiptSave').hidden=data.readonly;
    document.getElementById('receiptCheckProgress').hidden=data.readonly;
    if(data.readonly){
        document.getElementById('receiptProgress').textContent='Позицій: '+count+' · кількості з 1С';
        document.getElementById('receiptAcceptanceState').textContent='✓ Приход уже оформлено · тільки перегляд';
        document.getElementById('receiptSave').disabled=true;return;
    }
    document.getElementById('receiptProgress').textContent='Перевірено '+reviewed+' із '+count+(saved ? ' · збережено в 1С: '+saved : '')+(pending ? ' · до відправлення: '+pending : '')+(invalid ? ' · перевірте введені числа' : differences ? ' · розбіжностей: '+differences : reviewed ? ' · без розбіжностей' : '');
    const progress=document.getElementById('receiptCheckProgress');progress.max=count||1;progress.value=reviewed;
    const complete=receiptNeedsCompletion();
    document.getElementById('receiptAcceptanceState').textContent=data.document.accepted===true ? pending ? 'У 1С прийнято · є незбережені зміни' : data.document.acceptance_status===false ? 'Прийнято · підтвердьте статус приймання' : '✓ Приймання завершено' : '';
    document.getElementById('receiptSave').textContent=receiptState.saving ? 'Зберігаємо…' : complete ? 'Завершити приймання' : !pending && saved ? 'Збережено в 1С' : saved ? 'Відправити зміни в 1С' : 'Відправити в 1С';
    document.getElementById('receiptSave').disabled=data.readonly || invalid || (!pending && !complete) || !count || receiptState.saving || receiptState.review || receiptState.conflict;
}
function saveReceiptDraft() {
    if (!currentUser || !receiptState.data) return;
    const key=receiptDraftKey(receiptState.data.document.id);
    if (!Object.keys(receiptState.values).length) localStorage.removeItem(key);
    const actualStatus=receiptState.data.lines.some(receiptPending) || receiptNeedsCompletion() ? 'pending' : 'saved';
    if(Object.keys(receiptState.values).length)localStorage.setItem(key,JSON.stringify({revision:receiptState.data.revision,values:receiptState.values,savedValues:receiptState.savedValues||{},status:actualStatus,updatedAt:Date.now()}));
    receiptState.draftStatus=actualStatus;
}
function setReceiptBusy(busy) {
    document.getElementById('receiptDocument').inert=busy;
    document.querySelectorAll('.catalog-nav button').forEach(button=>button.disabled=busy);
}
async function submitReceipt() {
    if (!currentUser || !receiptState.data || receiptState.data.readonly || receiptState.saving || receiptState.review || receiptState.conflict) return;
    if (!navigator.onLine) return receiptMessage('Кількості збережені на пристрої. Для відправлення потрібен зв’язок із 1С.',true);
    const user=currentUser, data=receiptState.data;
    const acceptance=receiptAcceptanceSupported(data),complete=acceptance && receiptFullyReviewed();
    let lines;
    try {
        // для отметки «Принят» сервер проверяет всю накладную, в том числе ранее сохранённые строки
        lines=data.lines.filter(row=>complete || receiptPending(row)).map(row=>({...row,quantity:receiptReceived(row)}));
        if(lines.some(row=>row.quantity===null))throw new Error('Перевірте отримані кількості перед підтвердженням.');
        saveReceiptDraft();
    } catch (error) { return receiptMessage(error.message,true); }
    if (!lines.length || (!data.lines.some(receiptPending) && !receiptNeedsCompletion())) return;
    ++receiptDocSeq;receiptDocAbort?.abort();
    document.getElementById('receiptReload').disabled=false;document.getElementById('receiptReload').textContent='Оновити';
    receiptState.review=true; setReceiptBusy(true);
    try {
        const remaining=data.lines.filter(row=>!receiptReviewed(row)).length;
        const confirmed=await showConfirmDialog({title:complete ? 'Завершити приймання?' : 'Відправити кількості в 1С?',message:'До відправлення '+lines.length+' із '+data.lines.length+'. '+(remaining ? 'Неперевірені '+remaining+' позицій залишаться в 1С без змін. ' : '')+'Буде оновлено попередню накладну № '+data.document.number+'. '+(complete ? 'Усі товари перевірено — накладну буде позначено прийнятою. ' : '')+'Остаточний приход оформлюється окремо в 1С.',
            details:lines.map(row=>row.name+': по накладній '+fmt(row.expected)+' · отримали '+fmt(row.quantity)+' '+row.unit),okText:remaining ? 'Відправити перевірені' : 'Відправити',cancelText:'Повернутися'});
        if (!confirmed || currentUser !== user || receiptState.data !== data) return;
        receiptState.review=false; receiptState.saving=true;updateReceiptSummary();receiptMessage('Відправляємо кількості в 1С…');
        const response=await receiptRequest({action:'receipt'},user,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:data.document.id,revision:data.revision,...(acceptance ? {complete} : {}),lines:lines.map(({line,product_id,quantity})=>({line,product_id,quantity}))})});
        const result=await receiptResponse(response);
        if (currentUser !== user || receiptState.data !== data) return;
        if (result.ok !== true || !validReceipt(result) || result.document.id!==data.document.id) throw new Error('1С не підтвердила збереження. Введені кількості залишились на пристрої.');
        if(acceptance && (!receiptAcceptanceSupported(result) || result.document.accepted!==complete))throw new Error('1С не підтвердила стан приймання. Введені кількості залишились на пристрої; оновіть накладну.');
        if(complete && Object.hasOwn(data.document,'acceptance_status') && result.document.acceptance_status!==true)throw new Error('1С не підтвердила статус «Прийнято». Оновіть накладну перед повторною перевіркою.');
        if(lines.some(row=>!result.lines.some(saved=>saved.line===row.line && saved.product_id===row.product_id && saved.quantity===row.quantity)))throw new Error('Відповідь 1С містить інші кількості. Введені значення залишились на пристрої; перевірте накладну.');
        receiptState.data=result;receiptState.savedValues={...receiptState.savedValues,...Object.fromEntries(lines.map(row=>[row.line,String(row.quantity)]))};
        updateReceiptListDocument(result.document);
        let savedLocally=true;try{saveReceiptDraft();await saveReceiptCache(result,user);await updateReceiptListCache(user,result.document);}catch{savedLocally=false;}
        renderReceiptDocument(); receiptMessage('Попередня накладна № '+result.document.number+': у 1С збережено '+lines.length+' позицій.'+(result.document.accepted===true ? ' Приймання завершено.' : '')+(savedLocally ? '' : ' Не вдалося оновити локальне збереження.'),!savedLocally);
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
    document.getElementById('receiptListRefresh').addEventListener('click',()=>loadReceiptList());
    document.getElementById('receiptAcceptance').addEventListener('change',()=>loadReceiptList());
    document.getElementById('receiptList').addEventListener('click',event=>{const button=event.target.closest('[data-receipt]');if(button)openReceipt(button.dataset.receipt);});
    document.getElementById('receiptBack').addEventListener('click',()=>{
        if(receiptState.saving || receiptState.review)return;
        if(typeof receiptPositionActive==='function' && receiptPositionActive()){leaveReceiptPosition('list');return;}
        if(typeof closeReceiptPosition==='function')closeReceiptPosition();
        receiptState.data=null; ++receiptDocSeq; receiptDocAbort?.abort();
        document.getElementById('receiptsTitle').hidden=false;
        document.getElementById('receiptDocument').hidden=true;document.getElementById('receiptListSection').hidden=false;receiptMessage('');
        const viewport=document.querySelector('#receiptsPage .workspace-scroll');if(viewport)viewport.scrollTop=receiptState.listScroll||0;
        renderReceiptList();
        if(!receiptState.loaded || Date.now()-(receiptState.listCheckedAt||0)>=60000)loadReceiptList();
    });
    document.getElementById('receiptReload').addEventListener('click',()=>{
        if(!receiptState.data || receiptState.saving || receiptState.review)return;
        openReceipt(receiptState.data.document.id,false,{refresh:true});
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
        const zero=event.target.closest('[data-receipt-zero]');
        if(zero){
            if(receiptState.saving || receiptState.review || receiptState.data?.readonly)return;
            receiptState.values[zero.dataset.receiptZero]='0';
            try{saveReceiptDraft();}catch{receiptMessage('Не вдалося зберегти кількість на пристрої.',true);}
            renderReceiptLines();return;
        }
        if(event.target.closest('input,label'))return;
        const row=event.target.closest('[data-receipt-line]');
        if(row){const line=Number(row.dataset.receiptLine);if(typeof openReceiptPosition==='function')openReceiptPosition(line);else openReceiptProduct(line,row.querySelector('[data-receipt-product]'));}
    });
    document.getElementById('receiptScan').addEventListener('click',startReceiptScanning);
    initReceiptScanner();
    if(typeof initReceiptPosition==='function')initReceiptPosition();
    document.getElementById('receiptSave').addEventListener('click',submitReceipt);
}
