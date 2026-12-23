// список предварительных накладных и сохранение фактических количеств
let receiptState = {list:[],cursor:null,loaded:false,data:null,values:{},savedValues:{},shown:50,saving:false,review:false,conflict:false};
let receiptListSeq = 0, receiptDocSeq = 0;
let receiptListAbort = null, receiptDocAbort = null;
let receiptRecentSeq=0;
let receiptRecentsExpanded=false;
const receiptNameOrder=new Intl.Collator('uk',{sensitivity:'base',numeric:true});
async function renderReceiptRecents() {
    const user=currentUser,seq=++receiptRecentSeq,section=document.getElementById('receiptRecentSection'),list=document.getElementById('receiptRecentList');
    if(!section || !list)return;
    try {
        const items=user ? await recentReceiptItems(user) : [];
        if(user!==currentUser || seq!==receiptRecentSeq)return;
        section.hidden=!items.length;
        document.getElementById('receiptRecentClear').hidden=!items.some(entry=>!entry.pending);
        const more=document.getElementById('receiptRecentMore');more.hidden=items.length<=3;more.ariaExpanded=String(receiptRecentsExpanded);more.textContent=receiptRecentsExpanded ? 'Згорнути' : 'Ще '+Math.max(0,items.length-3);
        list.innerHTML=(receiptRecentsExpanded ? items : items.slice(0,3)).map(entry=>`<button type="button" class="receipt-recent" data-recent-receipt="${escapeHtml(entry.id)}" data-source="${escapeHtml(entry.document.source_type||'preliminary')}"><span><strong>№ ${escapeHtml(entry.document.number)} · ${escapeHtml(entry.document.supplier||'Постачальник')}</strong><small class="${entry.pending ? 'receipt-recent-pending' : ''}">${entry.document.source_type==='supplier_invoice' ? 'Рахунок' : 'Попередня'} · ${entry.pending ? 'Є невідправлені дані' : receiptFinished(entry.document) ? 'Приймання завершено' : 'Нещодавно відкрито'}${entry.lineCount ? ' · '+entry.checked+' із '+entry.lineCount : ''}</small></span><span aria-hidden="true">›</span></button>`).join('');
    } catch {if(seq===receiptRecentSeq)section.hidden=true;}
}
function receiptReadOnly(data=receiptState.data) {return data?.readonly===true || data?.document?.accepted===true || data?.missingStageSupport===true;}
function receiptStage(data=receiptState.data) {return data?.partial_schema===1;}
function receiptCanContinue(data=receiptState.data) {
    if(!receiptStage(data) || receiptReadOnly(data) || receiptStageOperation(data) || !data.lines.length)return false;
    return data.stageFinished || (data.document.has_stages ?? data.lines.some(row=>row.received_before>0));
}
function receiptStageKey(data,user=currentUser) {return 'receiptOperation:'+user.id+':'+data.document.id;}
function receiptStageOperation(data=receiptState.data,user=currentUser) {
    return user && receiptStage(data) ? readJsonSafe(receiptStageKey(data,user),null) : null;
}
function receiptCanEdit(data=receiptState.data) {
    return !receiptReadOnly(data) && !data?.stageFinished && !receiptStageOperation(data);
}
function receiptSourceType(data=receiptState.data) {return data?.document?.source_type||'preliminary';}
function receiptIsSupplierInvoice(data=receiptState.data) {return receiptSourceType(data)==='supplier_invoice';}
function receiptReadOnlyMessage(data=receiptState.data) {
    if(data?.missingStageSupport)return 'Для приймання потрібен оновлений HTTP-модуль 1С і актуальні залишки рахунку.';
    if(data?.conflict)return data.conflict;
    if(data?.document?.closed)return 'Рахунок закрито в 1С.';
    const created=data?.created_receipt;
    if(created)return 'Приходна № '+created.number+(created.posted ? ' · проведена в 1С' : ' · без проведення')+'. Зміни — лише в 1С.';
    return (data?.document?.has_receipt===true ? 'Приход уже оформлено' : 'Приймання завершено')+' · тільки перегляд. Кількості можна змінити лише в 1С.';
}
function receiptReceived(row) {return receiptQuantity(receiptReadOnly() ? row.quantity : Object.hasOwn(receiptState.values,row.line) ? receiptState.values[row.line] : 0);}
function receiptDifference(row,actual) {
    return actual===null || row.expected===null ? null : Number((actual-row.expected).toFixed(3));
}
function receiptReviewed(row) {return Object.hasOwn(receiptState.values,row.line);}
function receiptQuantityInputValue(row) {
    if(receiptReadOnly())return String(row.quantity);
    return receiptReviewed(row) ? receiptState.values[row.line] : '1';
}
function receiptAcceptanceSupported(data=receiptState.data) {return data?.acceptance_schema===1 && typeof data.document?.accepted==='boolean';}
function receiptFullyReviewed() {return !!receiptState.data?.lines.length && receiptState.data.lines.every(row=>receiptReviewed(row) && receiptReceived(row)!==null);}
function receiptNeedsCompletion() {return !receiptReadOnly() && receiptAcceptanceSupported() && (!receiptState.data.document.accepted || receiptState.data.document.acceptance_status===false) && receiptFullyReviewed();}
function updateReceiptListDocument(documentData) {
    const accepted=document.getElementById('receiptAcceptance').value;
    receiptState.list=receiptState.list.map(item=>item.id===documentData.id ? {...item,...documentData} : item).filter(item=>receiptMatchesAcceptance(item,accepted));
}
// проверено и отправлено — разные вещи; уже подтверждённое второй раз не шлём
function receiptPending(row) {
    return !receiptReadOnly() && receiptReviewed(row) && (!Object.hasOwn(receiptState.savedValues||{},row.line) ||
        receiptReceived(row)!==receiptQuantity(receiptState.savedValues[row.line]));
}
function restoreReceiptDraft(data,user) {
    const draft=readJsonSafe(receiptDraftKey(data.document.id,user),null);
    const matches=draft?.revision===data.revision;
    const locked=receiptReadOnly(data),accepted=locked ? Object.fromEntries(data.lines.map(row=>[row.line,String(row.quantity)])) : {};
    receiptState.data=data;receiptState.values=locked ? accepted : {...(matches ? draft.values : {})};
    receiptState.savedValues=locked ? {...accepted} : {...(matches ? draft.savedValues || (draft.status==='saved' ? draft.values : {}) : {})};
    receiptState.draftStatus=locked ? 'saved' : matches ? draft.status||'pending' : 'pending';
    receiptState.updatedLines=matches && Array.isArray(draft.updatedLines) ? draft.updatedLines : [];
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
function normalizeReceiptQuantityInput(value) {
    const text=String(value).trim();
    return text.length>7 ? '0' : text;
}
function validReceipt(data) {
    return data?.receipt_schema === 1 && typeof data.document?.id === 'string' && typeof data.revision === 'string' &&
        (data.acceptance_schema!==1 || typeof data.document.accepted==='boolean') &&
        typeof data.readonly === 'boolean' && Array.isArray(data.lines) && data.lines.length <= 2000 && new Set(data.lines.map(row=>row.line)).size === data.lines.length &&
        data.lines.every(row=>Number.isInteger(row.line) && row.line > 0 && typeof row.product_id === 'string' && typeof row.name === 'string' &&
            Number.isFinite(row.quantity) && (Number.isFinite(row.expected) || (row.expected===null && receiptReadOnly(data) && receiptIsSupplierInvoice(data))) && Array.isArray(row.barcodes));
}
function receiptMessage(text, error = false) {
    const output=document.getElementById('receiptMessage'); output.textContent=text; output.classList.toggle('receipt-error',error);
}
function resetReceipts() {
    ++receiptRecentSeq;receiptRecentsExpanded=false;
    document.getElementById('receiptRecentSection').hidden=true;document.getElementById('receiptRecentList').replaceChildren();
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
    renderReceiptRecents();
    retryPendingReceiptStage();
    if (!receiptState.data && (!receiptState.loaded || Date.now()-(receiptState.listCheckedAt||0)>=60000)) loadReceiptList();
}
async function receiptRequest(params, user, options = {}) {
    const query=new URLSearchParams(params);
    const {sourceType,...requestOptions}=options;options=requestOptions;
    if(sourceType)query.set('source',sourceType);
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
    if (!response.ok) throw Object.assign(new Error(data?.error || 'Не вдалося прочитати накладну · HTTP '+response.status),{status:response.status,stageRejected:data?.stage_rejected===true});
    return data;
}
function renderReceiptList() {
    renderReceiptRecents();
    const supplierMode=receiptState.listSource!=='preliminary';
    document.getElementById('receiptsTitle').textContent=supplierMode ? 'Рахунки постачальників' : 'Прихідні';
    document.getElementById('receiptSearchLabel').textContent=supplierMode ? 'Знайти рахунок' : 'Знайти накладну';
    const filter=document.getElementById('receiptAcceptance');
    if(filter.options){filter.options[0].textContent=supplierMode ? 'Усі рахунки' : 'Усі накладні';filter.options[2].textContent=supplierMode ? 'Завершені' : 'Прийняті';}
    receiptState.list=receiptState.list.filter(item=>item.closed!==true && item.multiple_receipts!==true);
    const container=document.getElementById('receiptList');
    container.innerHTML=receiptState.list.length ? receiptState.list.map(item=>`<button type="button" class="receipt-card${receiptFinished(item) ? ' receipt-card-accepted' : ''}" data-receipt="${escapeHtml(item.id)}">
        <span class="receipt-card-columns"><span><small>Дата</small><span>${escapeHtml(receiptCardDate(item.date))}</span></span><span><small>Вид</small><span class="receipt-kind">${item.source_type==='supplier_invoice' ? 'Рахунок' : 'Попередня'}</span></span><span class="receipt-card-amount"><small>Сума</small><b>${receiptCardAmount(item.sum)}</b></span></span>
        <strong class="receipt-card-supplier">${escapeHtml(item.supplier || 'Контрагента не вказано')}</strong>
        <span class="receipt-card-footer"><span><span>№ ${escapeHtml(item.number)}</span>${item.has_receipt===true ? '<small class="receipt-accepted-label">✓ Приход '+(item.source_type==='supplier_invoice' ? 'створено' : 'оформлено')+'</small>' : item.accepted===true ? '<small class="receipt-accepted-label">✓ Прийнято</small>' : ''}${item.supplier_number ? `<small>№ постачальника: ${escapeHtml(item.supplier_number)}</small>` : ''}${item.status ? `<small>${escapeHtml(item.status)}</small>` : ''}</span><svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></span></button>`).join('') : `<div class="receipt-empty"><strong>${document.getElementById('receiptAcceptance').value==='1' ? 'Завершених документів за цей період немає' : document.getElementById('receiptAcceptance').value==='0' ? 'Усі документи за цей період опрацьовані' : 'Документів за вибраний період немає'}</strong><p class="workspace-note">Змініть період або виберіть інший стан приймання.</p></div>`;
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
    const params={receipts:'list',source:'supplier_invoice',partial:'1',from:document.getElementById('receiptFrom').value.replaceAll('-',''),to:document.getElementById('receiptTo').value.replaceAll('-',''),q:document.getElementById('receiptQuery').value.trim(),accepted:document.getElementById('receiptAcceptance').value};
    const signature=JSON.stringify({...params,before_date:undefined,before_number:undefined});
    if(more && receiptState.signature !== signature)more=false;
    if (more && receiptState.cursor) Object.assign(params,receiptState.cursor);
    const button=document.getElementById('receiptListMore'); button.disabled=true;
    const refreshButton=document.getElementById('receiptListRefresh');refreshButton.disabled=true;refreshButton.textContent='Оновлюємо…';
    receiptMessage('Завантажуємо прихідні…');
    try {
        const saved=!more ? await loadReceiptListCache(user,params).catch(()=>null) || await loadReceiptListCache(user,{...params,source:'preliminary'}).catch(()=>null) : null;
        if(user!==currentUser || seq!==receiptListSeq)return;
        if(saved){receiptState.listSource=saved.source||saved.items[0]?.source_type||'preliminary';receiptState.list=saved.items;receiptState.cursor=navigator.onLine ? saved.cursor : null;receiptState.signature=signature;receiptState.loaded=true;renderReceiptList();receiptMessage(navigator.onLine ? 'Оновлюємо список…' : 'Збережений список · без зв’язку з 1С.');}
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
        const actualSource=data.source_type==='supplier_invoice' ? 'supplier_invoice' : 'preliminary';
        data.items=data.items.map(item=>({...item,source_type:actualSource}));
        if(receiptState.listSource && receiptState.listSource!==actualSource)more=false;
        receiptState.listSource=actualSource;
        const previous=more ? receiptState.list : [];
        receiptState.list=[...new Map([...previous,...data.items].map(item=>[item.id,item])).values()];
        receiptState.cursor=data.has_more ? {before_date:data.next_date,before_number:data.next_number} : null;
        receiptState.loaded=true; receiptState.signature=signature;receiptState.listCheckedAt=Date.now();renderReceiptList(); receiptMessage('');
        await saveReceiptListCache(user,{...params,source:actualSource},receiptState.list,receiptState.cursor).catch(()=>{});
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
async function openReceipt(id, discard = false, {refresh = false,continuing = false,sourceType=receiptState.data?.document.id===id ? receiptSourceType() : 'preliminary'} = {}) {
    if (!currentUser || receiptState.saving || receiptState.review) return;
    ++receiptListSeq;receiptListAbort?.abort();
    document.getElementById('receiptListMore').disabled=false;
    document.getElementById('receiptListRefresh').disabled=false;document.getElementById('receiptListRefresh').textContent='Оновити список';
    const user=currentUser, seq=++receiptDocSeq;
    const viewport=document.querySelector('#receiptsPage .workspace-scroll');
    const sameDocument=receiptState.data?.document.id===id,previousScroll=viewport?.scrollTop||0;
    if(!sameDocument && typeof receiptWedgeQueue!=='undefined')receiptWedgeQueue.length=0;
    if(!receiptState.data)receiptState.listScroll=previousScroll;
    receiptDocAbort?.abort(); receiptDocAbort=new AbortController();
    const reload=document.getElementById('receiptReload');reload.disabled=true;reload.textContent='Оновлюємо…';
    const continueButton=document.getElementById('receiptContinue');
    const continueLabel=document.getElementById('receiptContinueLabel');
    const continueStatus=document.getElementById('receiptContinueStatus');
    const report=(message,error=false)=>{
        if(!continuing || !continueStatus || document.getElementById('receiptDocument').hidden){receiptMessage(message,error);return;}
        continueStatus.textContent=message;
        continueStatus.classList.toggle('receipt-error',error);
    };
    if(continueStatus)continueStatus.textContent='';
    if(continuing && continueButton && continueLabel){
        continueButton.setAttribute('aria-busy','true');
        continueButton.disabled=true;
        continueLabel.textContent='Оновлюємо залишки…';
        updateReceiptSummary();
        receiptMessage('');
    }else receiptMessage('Завантажуємо накладну…');
    try {
        let shownCached=false;
        const showDocument=data=>{
            const missingStageSupport=receiptIsSupplierInvoice(data) && !receiptStage(data) && !receiptReadOnly(data);
            restoreReceiptDraft(missingStageSupport ? {...data,missingStageSupport} : data,user);
            markReceiptOpened(data,user).catch(()=>{});
            document.getElementById('receiptLineSearch').value='';
            document.getElementById('receiptListSection').hidden=true;document.getElementById('receiptDocument').hidden=false;
            document.getElementById('receiptsTitle').hidden=true;
            renderReceiptDocument();if(viewport)viewport.scrollTop=sameDocument ? previousScroll : 0;
        };
        // уже загруженную накладную открываем сразу, а не после ожидания сети
        if(!refresh && !discard) {
            const cached=await loadReceiptCache(id,user).catch(()=>null);
            if(user!==currentUser || seq!==receiptDocSeq)return;
            if(validReceipt(cached) && cached.document.closed!==true && cached.document.multiple_receipts!==true && receiptSourceType(cached)===sourceType){
                showDocument(cached);shownCached=true;
                receiptMessage(navigator.onLine ? 'Накладна відкрита · перевіряємо зміни в 1С…' : 'Збережена накладна · без зв’язку з 1С.');
            }
        }
        if(!navigator.onLine){if(shownCached)return;throw new Error(refresh ? 'Немає зв’язку з 1С. Введені кількості збережені; оновлення не виконано.' : 'Накладна ще не завантажена на цей пристрій. Потрібен зв’язок із 1С.');}
        const data=await receiptResponse(await receiptRequest({receipt:id,...(sourceType==='supplier_invoice' ? {partial:'1'} : {})},user,{signal:receiptDocAbort.signal,sourceType}));
        if (user !== currentUser || seq !== receiptDocSeq) return;
        if (!validReceipt(data)) throw new Error('Накладна недоступна. Перевірте зв’язок і версію HTTP-модуля 1С.');
        if(sourceType==='supplier_invoice' && (data.source_type!=='supplier_invoice' || data.document.source_type!=='supplier_invoice'))throw new Error('HTTP-модуль 1С ще не підтримує рахунки постачальника.');
        if(typeof data.document.has_receipt!=='boolean')data.document.has_receipt=data['readonly'];
        const draftKey=receiptDraftKey(id,user), draft=readJsonSafe(draftKey,null);
        const lockedWithDraft=!discard && receiptReadOnly(data) && draft?.status==='pending' && Object.keys(draft.values||{}).length>0;
        const changedAfterSave=!discard && draft?.status==='saved' && draft.revision!==data.revision;
        const queued=receiptStageOperation(data,user);
        const draftConflict=!queued && !receiptReadOnly(data) && !discard && draft && draft.status!=='saved' && draft.revision!==data.revision;
        const inlineQuantityOpen=typeof receiptPositionActive==='function' && receiptPositionActive() &&
            ['quantity','manual'].includes(receiptPositionState.mode);
        const receiptChanged=receiptState.data?.revision!==data.revision || receiptReadOnly()!==receiptReadOnly(data) ||
            receiptState.data?.document.accepted!==data.document.accepted ||
            receiptState.data?.document.acceptance_status!==data.document.acceptance_status ||
            receiptAcceptanceSupported()!==receiptAcceptanceSupported(data) || data.document.closed;
        if(!discard && !draftConflict && receiptState.data?.document.id===id && inlineQuantityOpen && receiptChanged &&
            (shownCached || refresh)){
            if(shownCached){
                receiptState.conflict=true;updateReceiptSummary();
                receiptMessage('Накладна змінилася в 1С. Введена кількість залишилася відкритою. Звірте зміни через «Оновити».',true);
                return;
            }
            const confirmed=await showConfirmDialog({title:'Накладна змінилася в 1С',message:'Завантажити актуальні дані? Непідтверджена кількість у відкритій позиції буде скинута.',okText:'Завантажити',cancelText:'Залишити'});
            if(!confirmed || user!==currentUser || seq!==receiptDocSeq)return;
        }
        if(data.document.closed && !queued){
            if(receiptState.data?.document.id===id){
                if(typeof stopReceiptScanning==='function')stopReceiptScanning();
                receiptState.data=null;
                document.getElementById('receiptDocument').hidden=true;
                document.getElementById('receiptListSection').hidden=false;
                document.getElementById('receiptsTitle').hidden=false;
            }
            receiptState.list=receiptState.list.filter(item=>item.id!==id);
            await Promise.allSettled([saveReceiptCache(data,user,true),updateReceiptListCache(user,data.document)]);
            if(user===currentUser && seq===receiptDocSeq){
                renderReceiptList();
                receiptMessage(lockedWithDraft ? 'Рахунок закрито в 1С. Невідправлені кількості залишилися на пристрої.' : 'Рахунок закрито в 1С.');
            }
            return;
        }
        if (draftConflict) {
            if(shownCached){receiptState.conflict=true;updateReceiptSummary();receiptMessage('Накладна змінилася в 1С. Натисніть «Оновити», щоб звірити нову версію. Введені кількості залишились на пристрої.',true);return;}
            const confirmed=await showConfirmDialog({title:'Накладна змінилася в 1С',message:'Завантажити актуальну версію? Незбережені кількості цієї накладної на пристрої буде скинуто.',okText:'Завантажити',cancelText:'Залишити'});
            if (user !== currentUser || seq !== receiptDocSeq) return;
            if (!confirmed){if(continuing)report('Чернетку збережено. Залишки не оновлено.');return;}
            localStorage.removeItem(draftKey);
        }
        if (discard) localStorage.removeItem(draftKey);
        if(receiptState.data?.document.id===id && receiptState.data.revision===data.revision && !discard && !receiptState.data.stageFinished) {
            // при том же документе не перерисовываем ввод под пальцами
            const readonlyChanged=receiptReadOnly()!==receiptReadOnly(data);
            const acceptanceChanged=receiptAcceptanceSupported(receiptState.data)!==receiptAcceptanceSupported(data) || receiptState.data.document.accepted!==data.document.accepted || receiptState.data.document.acceptance_status!==data.document.acceptance_status;
            if(acceptanceChanged)restoreReceiptDraft(data,user);else Object.assign(receiptState.data,data);
            receiptState.conflict=false;
            if(readonlyChanged || acceptanceChanged){if(typeof stopReceiptScanning==='function')stopReceiptScanning();renderReceiptDocument();}
            else updateReceiptSummary();
        } else showDocument(data);
        updateReceiptListDocument(data.document);
        if(continuing)report(data.conflict || (receiptReadOnly(data) ? receiptReadOnlyMessage(data) : '✓ Залишки оновлено. Вкажіть фактичну кількість.'),!!data.conflict);
        else receiptMessage(receiptReadOnly(data) ? '' : changedAfterSave ? 'Накладна змінилася в 1С після відправлення. Кількості потрібно звірити повторно.' : receiptState.draftStatus==='saved' && Object.keys(receiptState.values).length ? 'Кількості збережено в 1С.' : refresh ? 'Накладна актуальна.' : '');
        await saveReceiptCache(data,user,true).catch(()=>{if(user===currentUser)receiptMessage('Накладна відкрита, але її не вдалося зберегти для роботи без інтернету.',true);});
        if(lockedWithDraft && user===currentUser && seq===receiptDocSeq)receiptMessage('Документ у 1С закритий для змін. Невідправлені кількості залишилися на пристрої.',true);
        if(queued && user===currentUser && seq===receiptDocSeq)await submitReceiptStage(true);
    } catch (error) {
        if(user!==currentUser || seq!==receiptDocSeq || error.name==='AbortError')return;
        if(sourceType==='supplier_invoice' && error.message?.startsWith('За рахунком є кілька приходних.')){
            const documentData={id,multiple_receipts:true};
            receiptState.list=receiptState.list.filter(item=>item.id!==id);
            const cached=await loadReceiptCache(id,user).catch(()=>null);
            await Promise.allSettled([
                cached && saveReceiptCache({...cached,document:{...cached.document,...documentData}},user),
                updateReceiptListCache(user,documentData)
            ]);
            if(user!==currentUser || seq!==receiptDocSeq)return;
            if(receiptState.data?.document.id===id){
                if(typeof stopReceiptScanning==='function')stopReceiptScanning();
                receiptState.data=null;
                document.getElementById('receiptDocument').hidden=true;
                document.getElementById('receiptListSection').hidden=false;
                document.getElementById('receiptsTitle').hidden=false;
            }
            renderReceiptList();
        }
        report(error.message || 'Не вдалося відкрити накладну',true);
    }
    finally {
        if(continuing && continueButton?.getAttribute('aria-busy')==='true'){
            continueButton.removeAttribute('aria-busy');
            if(continueLabel)continueLabel.textContent='Продовжити прихід';
            if(user===currentUser)updateReceiptSummary();
        }
        if(user===currentUser && seq===receiptDocSeq){reload.disabled=false;reload.textContent='Оновити';}
    }
}
function continueReceiptStage() {
    const data=receiptState.data;
    const button=document.getElementById('receiptContinue');
    if(!receiptCanContinue(data) || receiptState.saving || receiptState.review || button?.getAttribute?.('aria-busy')==='true')return;
    if(receiptState.conflict)return openReceipt(data.document.id,false,{refresh:true,continuing:true});

    // The stage response already contains the remaining rows and their revision.
    if(data.stageFinished){
        data.stageFinished=false;
        renderReceiptLines();
    }
    const status=document.getElementById('receiptContinueStatus');
    status.textContent=navigator.onLine ? 'Можна продовжити приймання.' : 'Можна продовжити за збереженим залишком · без зв’язку з 1С.';
    status.classList.remove('receipt-error');
    const lines=document.getElementById('receiptLines');
    lines.scrollIntoView({block:'start'});
    lines.querySelector('[data-receipt-product]')?.focus({preventScroll:true});
}
function renderReceiptDocument() {
    const data=receiptState.data;
    if (!data) return;
    if(typeof closeReceiptPosition==='function')closeReceiptPosition();
    const wedgeNotice=document.getElementById('receiptWedgeNotice');
    if(wedgeNotice)wedgeNotice.textContent='';
    receiptState.view='all';
    const sort=document.getElementById('receiptLineSort');
    if(sort)sort.value=receiptState.lineSort||'recent';
    const doc=data.document;
    document.getElementById('receiptNumber').textContent='№ '+doc.number;
    const expectedHeading=document.getElementById('receiptExpectedHeading');
    if(expectedHeading)expectedHeading.textContent=receiptStage(data) && !doc.has_receipt ? 'Залишок' : 'Очік.';
    document.getElementById('receiptSupplier').textContent=doc.supplier || 'Постачальник не вказаний';
    document.getElementById('receiptDocumentMeta').textContent=[formatInvoiceDate(doc.date),doc.supplier_number ? 'Документ постачальника: '+doc.supplier_number : '',doc.comment].filter(Boolean).join(' · ');
    document.getElementById('receiptLineSearch').placeholder=receiptIsSupplierInvoice(data) ? 'Знайти товар у рахунку' : 'Знайти товар у накладній';
    renderReceiptLines();
}
function sortReceiptLines(rows) {
    if(receiptState.lineSort==='quantity'){
        return rows.sort((left,right)=>(right.ordered??right.expected??0)-(left.ordered??left.expected??0));
    }
    if(receiptState.lineSort==='alphabet'){
        return rows.sort((left,right)=>receiptNameOrder.compare(left.name,right.name));
    }
    const updated=receiptState.updatedLines||[];
    const recent=new Map(updated.map((line,index)=>[line,index]));
    return rows.sort((left,right)=>(recent.get(left.line)??updated.length)-(recent.get(right.line)??updated.length));
}
function renderReceiptLines() {
    const data=receiptState.data;
    if (!data) return;
    receiptState.lineSortPending=false;
    const query=document.getElementById('receiptLineSearch').value.trim().toLowerCase();
    const matches=data.lines.filter(row=>[row.name,row.code,row.article,row.variant,...row.barcodes].join(' ').toLowerCase().includes(query) && (typeof receiptLineVisible!=='function' || receiptLineVisible(row)));
    document.getElementById('receiptLines').innerHTML=sortReceiptLines(matches).slice(0,receiptState.shown).map(row=>{
        const value=receiptQuantityInputValue(row);
        const progress=Number.isFinite(row.ordered) ? ' · За рахунком: '+fmt(row.ordered)+' · Прийнято: '+fmt(row.received_before) : '';
        return `<article class="incoming-line receiving-row" data-receipt-line="${row.line}"><button type="button" class="receipt-product-open" data-receipt-product="${row.line}" aria-label="Перевірити: ${escapeHtml(row.name)}"><span class="receiving-thumb">${typeof receiptThumbnailHtml==='function' ? receiptThumbnailHtml(row) : ''}</span><span class="receiving-row-name"><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml([row.code ? 'Код: '+row.code : '',row.variant,row.unit].filter(Boolean).join(' · ')+progress)}</small></span></button>
            <b class="receiving-expected" aria-label="${receiptStage(data) ? 'Залишок до отримання' : 'Очікується'}">${row.expected===null ? '—' : fmt(row.expected)}</b><label class="receiving-actual"><span class="sr-only">Фактична кількість, ${escapeHtml(row.unit || 'од.')}</span><input type="text" inputmode="decimal" autocomplete="off" data-receipt-quantity="${row.line}" aria-label="Фактична кількість: ${escapeHtml(row.name)}" value="${escapeHtml(value)}" ${!receiptCanEdit(data) ? 'disabled' : ''}></label><b class="receiving-delta" data-receipt-delta="${row.line}" aria-label="Розбіжність">—</b>
            <small data-receipt-difference="${row.line}" role="status"></small></article>`;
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
    if(typeof invalidateReceiptBarcodeIndex==='function')invalidateReceiptBarcodeIndex(data);
    saveReceiptCache(data,user).catch(()=>{});
}
function openReceiptProduct(line,trigger) {
    const data=receiptState.data,user=currentUser;
    if(!data || !user || receiptState.saving || receiptState.review || document.querySelector('dialog[open]'))return;
    const row=data.lines.find(row=>row.line===line);if(!row)return;
    closeBarcodeScanner();
    const cached=goodsData.find(item=>item.code===row.code);
    const item={...cached,name:row.name,code:row.code,barcodes:row.barcodes,barcode:row.barcodes[0]||''};
    const receipt={...row,received:receiptReceived(row)};
    openGoodsDetails(item,trigger,false,{receipt,receiptId:data.document.id,barcodes:{
        readonly:receiptReadOnly(data),addContext:receiptReadOnly(data) ? undefined : {receipt_id:data.document.id,receipt_line:row.line,revision:data.revision,receipt_source:receiptSourceType(data)},
        onChange:(records,change)=>syncReceiptProductBarcodes(data,user,row,records,change)
    }}).catch(()=>{if(currentUser===user)receiptMessage('Не вдалося відкрити картку товару',true);});
}
function updateReceiptSummary() {
    const data=receiptState.data;
    if (!data) return;
    let reviewed=0,differences=0,pending=0,saved=0,invalid=false;
    const labels=new Map(Array.from(document.querySelectorAll('[data-receipt-difference]'),label=>[Number(label.dataset.receiptDifference),label]));
    for (const row of data.lines) {
        const quantity=receiptReceived(row),checked=receiptReviewed(row)||receiptReadOnly(data);
        if (quantity === null) invalid=true;
        if(checked)reviewed++;
        if(receiptPending(row))pending++;
        else if(receiptReviewed(row))saved++;
        const difference=receiptDifference(row,quantity);
        if(checked && difference!==null && difference!==0)differences++;
        const label=labels.get(row.line);
        if (label) {
            label.textContent=(!receiptReadOnly(data) && receiptReviewed(row) && !receiptPending(row) ? 'Збережено в 1С · ' : '')+(!checked ? '○ Ще не перевірено' : quantity === null ? 'Введіть число від нуля, до трьох знаків після коми' : difference===null ? 'Не вдалося звірити з рахунком' : difference ? (difference > 0 ? 'Зайвих: ' : 'Не вистачає: ')+fmt(Math.abs(difference))+' '+(row.unit || '') : '✓ Кількість збігається');
            const mismatch=checked && (quantity===null || (difference!==null && difference!==0));
            label.classList.toggle('receipt-error',mismatch);
            const article=label.closest('[data-receipt-line]');
            article?.classList.toggle('receipt-checked',checked && quantity!==null && difference===0);
            article?.classList.toggle('receipt-mismatch',mismatch);
        }
    }
    const count=data.lines.length;
    const wedgeManual=document.getElementById('receiptWedgeManual');
    if(wedgeManual)wedgeManual.hidden=!receiptCanEdit(data) || !count;
    if(typeof updateReceiptCounters==='function')updateReceiptCounters({count,reviewed,differences});
    const continueButton=document.getElementById('receiptContinue');
    const continuing=continueButton?.getAttribute?.('aria-busy')==='true';
    if(continueButton){continueButton.hidden=!receiptCanContinue(data);continueButton.disabled=continuing || receiptState.saving || receiptState.review;}
    if(receiptStage(data)){
        const operation=receiptStageOperation(data),button=document.getElementById('receiptSave');
        button.hidden=!operation && (receiptReadOnly(data) || data.stageFinished);
        button.disabled=continuing || receiptState.saving || receiptState.review || receiptState.conflict;
        button.textContent=receiptState.saving ? 'Відправляємо…' : operation ? 'Повторити відправлення' : 'Створити попередній прихід';
        const done=data.completed_lines||0,total=data.total_lines??count;
        const historical=data.document.has_receipt===true;
        const over=data.overreceived_lines>0 ? ' · понад рахунок: '+data.overreceived_lines : '';
        document.getElementById('receiptProgress').textContent=historical ? 'Кількості з оформленої приходної · тільки перегляд' : 'Прийнято позицій: '+done+' із '+total+' · залишилось: '+count+over+(!navigator.onLine ? ' · немає зв’язку' : '');
        const progress=document.getElementById('receiptCheckProgress');
        progress.hidden=historical || !total;progress.max=total||1;progress.value=done;
        document.getElementById('receiptAcceptanceState').textContent=operation ? 'Етап збережено на пристрої · очікуємо підтвердження 1С.' : data.stageFinished || receiptReadOnly(data) ? receiptReadOnlyMessage(data) : '';
        return;
    }
    document.getElementById('receiptSave').hidden=receiptReadOnly(data);
    document.getElementById('receiptCheckProgress').hidden=receiptReadOnly(data);
    if(receiptReadOnly(data)){
        document.getElementById('receiptProgress').textContent='Позицій: '+count+' · кількості з 1С';
        document.getElementById('receiptAcceptanceState').textContent='✓ '+receiptReadOnlyMessage(data);
        document.getElementById('receiptSave').disabled=true;return;
    }
    document.getElementById('receiptProgress').textContent='Перевірено '+reviewed+' із '+count+(saved ? ' · збережено в 1С: '+saved : '')+(pending ? ' · до відправлення: '+pending : '')+(invalid ? ' · перевірте введені числа' : differences ? ' · розбіжностей: '+differences : reviewed ? ' · без розбіжностей' : '');
    const progress=document.getElementById('receiptCheckProgress');progress.max=count||1;progress.value=reviewed;
    const complete=receiptNeedsCompletion();
    document.getElementById('receiptAcceptanceState').textContent=data.document.accepted===true ? pending ? 'У 1С прийнято · є незбережені зміни' : data.document.acceptance_status===false ? 'Прийнято · підтвердьте статус приймання' : '✓ Приймання завершено' : '';
    document.getElementById('receiptSave').textContent=receiptState.saving ? 'Зберігаємо…' : complete ? 'Завершити приймання' : !pending && saved ? 'Збережено в 1С' : saved ? 'Відправити зміни в 1С' : 'Відправити в 1С';
    document.getElementById('receiptSave').disabled=receiptReadOnly(data) || invalid || (!pending && !complete) || !count || receiptState.saving || receiptState.review || receiptState.conflict;
    if(receiptIsSupplierInvoice(data)){
        document.getElementById('receiptSave').textContent=receiptState.saving ? 'Створюємо приходну…' : 'Створити приходну в 1С';
        document.getElementById('receiptSave').disabled ||= !receiptFullyReviewed();
    }
}
function recordReceiptQuantity(line,value) {
    const previous=receiptState.values[line],updated=receiptState.updatedLines||[];
    if(previous===value)return;
    receiptState.values[line]=value;
    receiptState.updatedLines=[line,...updated.filter(number=>number!==line)];
    try{saveReceiptDraft();}
    catch(error){
        if(previous===undefined)delete receiptState.values[line];else receiptState.values[line]=previous;
        receiptState.updatedLines=updated;
        throw error;
    }
}
function saveReceiptDraft() {
    if (!currentUser || !receiptState.data) return;
    const key=receiptDraftKey(receiptState.data.document.id);
    if (!Object.keys(receiptState.values).length) localStorage.removeItem(key);
    const actualStatus=receiptState.data.lines.some(receiptPending) || receiptNeedsCompletion() ? 'pending' : 'saved';
    if(Object.keys(receiptState.values).length)localStorage.setItem(key,JSON.stringify({revision:receiptState.data.revision,values:receiptState.values,savedValues:receiptState.savedValues||{},updatedLines:receiptState.updatedLines||[],status:actualStatus,updatedAt:Date.now()}));
    receiptState.draftStatus=actualStatus;
}
function setReceiptBusy(busy) {
    document.getElementById('receiptDocument').inert=busy;
    document.querySelectorAll('.catalog-nav button').forEach(button=>button.disabled=busy);
}
async function submitReceipt() {
    if(receiptStage())return submitReceiptStage();
    if (!currentUser || !receiptState.data || receiptReadOnly() || receiptState.saving || receiptState.review || receiptState.conflict) return;
    if (!navigator.onLine) return receiptMessage('Кількості збережені на пристрої. Для відправлення потрібен зв’язок із 1С.',true);
    const user=currentUser, data=receiptState.data;
    if(receiptIsSupplierInvoice(data) && !receiptFullyReviewed())return receiptMessage('Перевірте всі товари рахунку. Введені кількості збережені на цьому пристрої.',true);
    const acceptance=receiptAcceptanceSupported(data),complete=acceptance && receiptFullyReviewed();
    let lines;
    try {
        // для отметки «Принят» сервер проверяет всю накладную, в том числе ранее сохранённые строки
        lines=data.lines.filter(row=>complete || receiptPending(row)).map(row=>({...row,quantity:receiptReceived(row)}));
        if(lines.some(row=>row.quantity===null))throw new Error('Перевірте отримані кількості перед підтвердженням.');
        if(receiptIsSupplierInvoice(data) && !lines.some(row=>row.quantity>0))throw new Error('Вкажіть кількість хоча б одного отриманого товару.');
        saveReceiptDraft();
    } catch (error) { return receiptMessage(error.message,true); }
    if (!lines.length || (!data.lines.some(receiptPending) && !receiptNeedsCompletion())) return;
    ++receiptDocSeq;receiptDocAbort?.abort();
    document.getElementById('receiptReload').disabled=false;document.getElementById('receiptReload').textContent='Оновити';
    receiptState.review=true; setReceiptBusy(true);
    try {
        const remaining=data.lines.filter(row=>!receiptReviewed(row)).length;
        const confirmed=await showConfirmDialog({title:receiptIsSupplierInvoice(data) ? 'Створити приходну без проведення?' : complete ? 'Завершити приймання?' : 'Відправити кількості в 1С?',message:receiptIsSupplierInvoice(data) ? 'За рахунком № '+data.document.number+' буде створено нову приходну накладну. Без проведення. Виправлення після створення — у 1С.' : 'До відправлення '+lines.length+' із '+data.lines.length+'. '+(remaining ? 'Неперевірені '+remaining+' позицій залишаться в 1С без змін. ' : '')+'Буде оновлено попередню накладну № '+data.document.number+'. '+(complete ? 'Усі товари перевірено — накладну буде позначено прийнятою. ' : '')+'Остаточний приход оформлюється окремо в 1С.',
            details:lines.map(row=>row.name+': по накладній '+fmt(row.expected)+' · отримали '+fmt(row.quantity)+' '+row.unit),okText:remaining ? 'Відправити перевірені' : 'Відправити',cancelText:'Повернутися'});
        if (!confirmed || currentUser !== user || receiptState.data !== data) return;
        receiptState.review=false; receiptState.saving=true;updateReceiptSummary();receiptMessage('Відправляємо кількості в 1С…');
        const response=await receiptRequest({action:'receipt'},user,{sourceType:receiptSourceType(data),method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:data.document.id,revision:data.revision,...(acceptance ? {complete} : {}),lines:lines.map(({line,product_id,quantity})=>({line,product_id,quantity}))})});
        const result=await receiptResponse(response);
        if (currentUser !== user || receiptState.data !== data) return;
        if (result.ok !== true || !validReceipt(result) || result.document.id!==data.document.id) throw new Error('1С не підтвердила збереження. Введені кількості залишились на пристрої.');
        if(receiptIsSupplierInvoice(data) && (result.source_type!=='supplier_invoice' || result.document.source_type!=='supplier_invoice' || typeof result.created_receipt?.id!=='string' || !result.created_receipt.id || result.created_receipt.id===data.document.id || typeof result.created_receipt.number!=='string' || !result.created_receipt.number || typeof result.created_receipt.posted!=='boolean'))throw new Error('1С не підтвердила створення приходної. Кількості залишились на пристрої; оновіть рахунок.');
        if(acceptance && (!receiptAcceptanceSupported(result) || result.document.accepted!==complete))throw new Error('1С не підтвердила стан приймання. Введені кількості залишились на пристрої; оновіть накладну.');
        if(complete && Object.hasOwn(data.document,'acceptance_status') && result.document.acceptance_status!==true)throw new Error('1С не підтвердила статус «Прийнято». Оновіть накладну перед повторною перевіркою.');
        if(lines.some(row=>!result.lines.some(saved=>saved.line===row.line && saved.product_id===row.product_id && saved.quantity===row.quantity)))throw new Error('Відповідь 1С містить інші кількості. Введені значення залишились на пристрої; перевірте накладну.');
        receiptState.data=result;receiptState.savedValues={...receiptState.savedValues,...Object.fromEntries(lines.map(row=>[row.line,String(row.quantity)]))};
        updateReceiptListDocument(result.document);
        let savedLocally=true;try{saveReceiptDraft();await saveReceiptCache(result,user);await updateReceiptListCache(user,result.document);}catch{savedLocally=false;}
        renderReceiptDocument(); receiptMessage((receiptIsSupplierInvoice(result) ? receiptReadOnlyMessage(result) : 'Попередня накладна № '+result.document.number+': у 1С збережено '+lines.length+' позицій.'+(result.document.accepted===true ? ' Приймання завершено.' : ''))+(savedLocally ? '' : ' Не вдалося оновити локальне збереження.'),!savedLocally);
    } catch (error) {
        if (currentUser === user) { if (error.status === 409) receiptState.conflict=true; receiptMessage(error.message || 'Немає підтвердження з 1С. Кількості залишились на пристрої.',true); }
    } finally {
        if (currentUser === user) { receiptState.review=false; receiptState.saving=false; setReceiptBusy(false); updateReceiptSummary(); }
    }
}
async function submitReceiptStage(retryOnly=false) {
    const user=currentUser,data=receiptState.data;
    if(!user || !receiptStage(data) || receiptState.saving || receiptState.review || receiptState.conflict)return;
    let operation=receiptStageOperation(data,user);
    if(!operation && (retryOnly || !receiptCanEdit(data)))return;
    const key=receiptStageKey(data,user);
    ++receiptDocSeq;receiptDocAbort?.abort();
    document.getElementById('receiptReload').disabled=false;
    document.getElementById('receiptReload').textContent='Оновити';
    receiptState.review=true;setReceiptBusy(true);
    try {
        if(!operation){
            const lines=data.lines.map(row=>({line:row.line,product_id:row.product_id,quantity:receiptReceived(row)}));
            if(lines.some(row=>row.quantity===null))throw new Error('Перевірте фактичні кількості.');
            const count=lines.filter(row=>row.quantity>0).length;
            if(!count)throw new Error('Вкажіть кількість хоча б одного отриманого товару.');
            const confirmed=await showConfirmDialog({title:'Створити попередній прихід?',message:'До документа увійдуть '+count+' отриманих позицій. '+(navigator.onLine ? 'Документ буде записано без проведення.' : 'Етап буде збережено для відправлення після відновлення зв’язку.'),okText:'Підтвердити',cancelText:'Повернутися'});
            if(!confirmed || currentUser!==user || receiptState.data!==data)return;
            const bytes=crypto.getRandomValues(new Uint8Array(16));
            bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
            const uuid=Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('').replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');
            operation={id:data.document.id,revision:data.revision,operation_id:uuid,lines};
            saveReceiptDraft();
            localStorage.setItem(key,JSON.stringify(operation));
        }
        if(!navigator.onLine){receiptMessage('Етап збережено на пристрої. Очікуємо зв’язку з 1С.');return;}
        receiptState.review=false;receiptState.saving=true;updateReceiptSummary();
        const result=await receiptResponse(await receiptRequest({action:'receipt',partial:'1'},user,{sourceType:'supplier_invoice',method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(operation)}));
        if(currentUser!==user || receiptState.data!==data)return;
        if(!validReceipt(result) || !receiptStage(result) || result.ok!==true || result.document.id!==operation.id || result.operation_id!==operation.operation_id || result.created_receipt?.id!==operation.operation_id || typeof result.created_receipt?.posted!=='boolean')throw new Error('1С не підтвердила створення попереднього приходу. Етап збережено на пристрої.');
        await saveReceiptCache(result,user);
        if(receiptStageOperation(data,user)?.operation_id===operation.operation_id){
            localStorage.removeItem(receiptDraftKey(operation.id,user));
            localStorage.removeItem(key);
        }
        if(currentUser!==user || receiptState.data!==data)return;
        restoreReceiptDraft(result,user);
        receiptState.data={...result,stageFinished:true};
        updateReceiptListDocument(result.document);
        await updateReceiptListCache(user,result.document).catch(()=>{});
        renderReceiptDocument();
        receiptMessage('Попередній прихід № '+result.created_receipt.number+' збережено в 1С.');
    } catch(error){
        if(currentUser===user && receiptState.data===data){
            if(error.status===409 || error.stageRejected){
                if(receiptStageOperation(data,user)?.operation_id===operation?.operation_id)localStorage.removeItem(key);
                receiptState.conflict=error.status===409;
            }
            receiptMessage(error.message||'Немає підтвердження з 1С. Етап збережено на пристрої.',true);
        }
    } finally {
        if(currentUser===user){receiptState.review=false;receiptState.saving=false;setReceiptBusy(false);renderReceiptLines();}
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
    document.getElementById('receiptList').addEventListener('click',event=>{const button=event.target.closest('[data-receipt]');if(button){const item=receiptState.list.find(row=>row.id===button.dataset.receipt);openReceipt(button.dataset.receipt,false,{sourceType:item?.source_type||'preliminary'});}});
    document.getElementById('receiptRecentList').addEventListener('click',event=>{const button=event.target.closest('[data-recent-receipt]');if(button)openReceipt(button.dataset.recentReceipt,false,{sourceType:button.dataset.source});});
    document.getElementById('receiptRecentMore').addEventListener('click',()=>{receiptRecentsExpanded=!receiptRecentsExpanded;renderReceiptRecents();});
    document.getElementById('receiptRecentClear').addEventListener('click',async event=>{
        const user=currentUser,button=event.currentTarget;
        if(!user || button.disabled)return;
        button.disabled=true;
        try {
            await clearReceiptRecents(user);
            if(currentUser===user){receiptRecentsExpanded=false;await renderReceiptRecents();}
        } catch {
            if(currentUser===user)receiptMessage('Не вдалося очистити недавні документи.',true);
        } finally {button.disabled=false;}
    });
    document.getElementById('receiptBack').addEventListener('click',()=>{
        if(receiptState.saving || receiptState.review)return;
        if(typeof receiptPositionActive==='function' && receiptPositionActive()){leaveReceiptPosition('list');return;}
        stopReceiptScanning();
        if(typeof receiptWedgeQueue!=='undefined')receiptWedgeQueue.length=0;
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
    document.getElementById('receiptLineSort')?.addEventListener('change',event=>{
        receiptState.lineSort=event.target.value;
        receiptState.shown=50;
        renderReceiptLines();
    });
    document.getElementById('receiptLinesMore').addEventListener('click',()=>{receiptState.shown+=50;renderReceiptLines();});
    document.getElementById('receiptLines').addEventListener('input',event=>{
        const input=event.target.closest('[data-receipt-quantity]');
        if(!input || !receiptState.data || receiptState.saving || receiptState.review || !receiptCanEdit())return;
        input.value=normalizeReceiptQuantityInput(input.value);
        try {
            const line=Number(input.dataset.receiptQuantity);
            const changed=receiptState.values[line]!==input.value;
            recordReceiptQuantity(line,input.value);
            if(changed)receiptState.lineSortPending=true;
        }
        catch{
            const row=receiptState.data.lines.find(item=>item.line===Number(input.dataset.receiptQuantity));
            if(row)input.value=receiptQuantityInputValue(row);
            receiptMessage('Не вдалося зберегти кількість на пристрої.',true);
        }
        updateReceiptSummary();
    });
    document.getElementById('receiptLines').addEventListener('focusout',event=>{
        if(!event.target.matches('[data-receipt-quantity]') || event.relatedTarget?.matches('[data-receipt-quantity]'))return;
        const data=receiptState.data;
        setTimeout(()=>{
            if(data!==receiptState.data || document.activeElement?.matches('[data-receipt-quantity]'))return;
            if(receiptState.lineSortPending && (receiptState.lineSort||'recent')==='recent')renderReceiptLines();
        },0);
    });
    document.getElementById('receiptLines').addEventListener('keydown',event=>{
        if(event.defaultPrevented || event.key!=='Enter' || event.isComposing || !event.target.matches('[data-receipt-quantity]') || event.target.disabled)return;
        event.preventDefault();
        if(receiptQuantity(event.target.value)===null)return;
        event.target.dispatchEvent(new Event('input',{bubbles:true}));
        event.target.blur();
    });
    document.getElementById('receiptLines').addEventListener('focusin',event=>{
        const input=event.target.closest('[data-receipt-quantity]');
        if(input && !input.disabled)input.select();
    });
    document.getElementById('receiptLines').addEventListener('click',event=>{
        const input=event.target.closest('[data-receipt-quantity]');
        if(input && !input.disabled){input.select();return;}
        if(event.target.closest('input,label'))return;
        const row=event.target.closest('[data-receipt-line]');
        if(row){const line=Number(row.dataset.receiptLine);if(typeof openReceiptPosition==='function')openReceiptPosition(line);else openReceiptProduct(line,row.querySelector('[data-receipt-product]'));}
    });
    initReceiptScanner();
    if(typeof initReceiptPosition==='function')initReceiptPosition();
    if(typeof initReceiptWedge==='function')initReceiptWedge();
    document.getElementById('receiptSave').addEventListener('click',submitReceipt);
    document.getElementById('receiptContinue')?.addEventListener('click',continueReceiptStage);
    window.addEventListener('online',retryPendingReceiptStage);
}
function retryPendingReceiptStage() {
    if(!navigator.onLine || document.getElementById('receiptsPage')?.hidden || document.getElementById('receiptDocument')?.hidden)return;
    if(receiptStageOperation())submitReceiptStage(true);
}
