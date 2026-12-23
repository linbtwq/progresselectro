// приёмка по одной позиции; подтверждение здесь сохраняет черновик, отправка в 1с — из списка
let receiptPositionState=null;
let receiptCameraTimer=null;
let receiptCameraDeadline=0;
function updateReceiptCameraTime() {
    const seconds=Math.max(0,Math.ceil((receiptCameraDeadline-Date.now())/1000));
    if(!seconds){receiptCameraDeadline=0;closeBarcodeScanner();return;}
    document.getElementById('positionCameraTime').textContent=seconds+' с';
}
function receiptPositionActive() {
    return !!receiptPositionState && currentUser===receiptPositionState.user && receiptState.data===receiptPositionState.data;
}
function receiptPositionRow() {
    return receiptPositionActive() ? receiptState.data.lines.find(row=>row.line===receiptPositionState.line) : null;
}
function receiptLineVisible(row) {
    const checked=receiptReadOnly() || receiptReviewed(row), quantity=receiptReceived(row);
    switch(receiptState.view){
        case 'checked':return checked;
        case 'difference':return checked && (quantity===null || !!receiptDifference(row,quantity));
        case 'pending':return !checked;
        default:return true;
    }
}
function receiptThumbnailHtml(row) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm0 10 9-5m-9 5L3 7m9 5v10M7.5 4.5l9 5"/></svg>'+(typeof goodsPhotoHtml==='function' ? goodsPhotoHtml(row.code) : '');
}
function updateReceiptCounters({count,reviewed,differences}) {
    for(const [id,value] of Object.entries({receiptCountAll:count,receiptCountChecked:reviewed,receiptCountDifference:differences,receiptCountPending:count-reviewed}))document.getElementById(id).textContent=String(value);
    document.querySelectorAll('[data-receipt-view]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.receiptView===(receiptState.view||'all'))));
    for(const label of document.querySelectorAll('[data-receipt-delta]')){
        const row=receiptState.data.lines.find(row=>row.line===Number(label.dataset.receiptDelta));
        const value=receiptReceived(row),checked=receiptReadOnly() || receiptReviewed(row);
        const difference=receiptDifference(row,value);
        label.textContent=!checked || difference===null ? '—' : (difference>0 ? '+' : '')+fmt(difference);
        label.classList.toggle('is-mismatch',checked && (value===null || (difference!==null && difference!==0)));
        label.classList.toggle('is-match',checked && difference===0);
    }
}
function closeReceiptPosition(stop=true) {
    if(!receiptPositionState)return;
    receiptPositionState=null;
    if(stop)stopReceiptScanning();
    document.getElementById('receiptPosition').hidden=true;
    document.getElementById('receiptPosition').replaceChildren();
    document.getElementById('receiptOverview').hidden=false;
    document.getElementById('receiptsPage').classList.remove('receiving-position-open');
}
function focusReceiptPositionControl(fallback) {
    const scannerInput=typeof receiptWedgeTextInput!=='undefined' && receiptWedgeTextInput &&
        receiptWedgeSettings.mode!=='intent' && receiptWedgeAvailable();
    (scannerInput ? document.getElementById('receiptWedgeInput') : fallback)?.focus({preventScroll:true});
}
function openReceiptPosition(line) {
    const data=receiptState.data,user=currentUser;
    if(!data || !user || receiptState.saving || receiptState.review || !data.lines.some(row=>row.line===line))return;
    closeReceiptPosition();
    receiptPositionState={line,data,user,mode:'idle',code:'',operation:'replace'};
    receiptScanFlow={user,data,history:[],sequence:0};
    document.getElementById('receiptOverview').hidden=true;
    document.getElementById('receiptPosition').hidden=false;
    document.getElementById('receiptsPage').classList.add('receiving-position-open');
    renderReceiptPosition();
    document.getElementById('receiptPosition').setAttribute('tabindex','-1');
    focusReceiptPositionControl(document.getElementById('receiptPosition'));
    const viewport=document.querySelector('#receiptsPage .workspace-scroll');if(viewport)viewport.scrollTop=0;
}
function renderReceiptPosition() {
    const row=receiptPositionRow();if(!row)return;
    const data=receiptState.data,index=data.lines.indexOf(row),readonly=!receiptCanEdit(data);
    const article=row.article || receiptCachedArticle(row.code);
    document.getElementById('receiptPosition').innerHTML=`
        <nav class="position-navigation" aria-label="Позиції накладної"><button type="button" data-position-action="previous" aria-label="Попередня позиція" ${index===0 ? 'disabled' : ''}>‹</button><span>Позиція <b>${index+1}</b> з <b>${data.lines.length}</b></span><button type="button" data-position-action="next" aria-label="Наступна позиція" ${index===data.lines.length-1 ? 'disabled' : ''}>›</button></nav>
        <div class="position-product"><span class="position-photo">${receiptThumbnailHtml(row)}</span><div><h2>${escapeHtml(row.name)}</h2>${article ? `<p class="position-article">Артикул: ${escapeHtml(article)}</p>` : ''}<p class="position-code">Код: ${escapeHtml(row.code || '—')}</p>${row.variant ? `<p class="workspace-note">${escapeHtml(row.variant)}</p>` : ''}<button type="button" class="position-details" data-position-action="details">Штрихкоди та інформація</button></div></div>
        <div class="position-quantities"><div><span>К-сть очік., ${escapeHtml(row.unit||'од.')}</span><b class="position-expected">${row.expected===null ? '—' : fmt(row.expected)}</b></div><div><span>К-сть факт.</span><button type="button" id="positionActual" data-position-action="edit" aria-label="Ввести фактичну кількість" ${readonly ? 'disabled' : ''}>${fmt(receiptReceived(row))}</button></div><div><span>Розбіжність</span><b id="positionDifference">—</b></div></div>
        <div class="position-capture"><div id="positionStatus" class="position-status" role="status" aria-live="polite"></div>
        <div id="positionCamera" class="position-camera" ${readonly ? 'hidden' : ''}><div id="positionCameraFallback" class="position-camera-fallback"><span id="positionCameraMessage"></span><button type="button" data-position-action="scan">Увімкнути камеру</button></div></div>
        <button type="button" id="positionCameraStop" data-position-action="stop-camera" hidden>Вимкнути камеру <span id="positionCameraTime"></span></button></div>
        <div id="positionIdle" class="position-idle"><button type="button" data-position-action="edit" class="position-manual" ${readonly ? 'hidden' : ''}>Ввести кількість вручну</button></div>
        <form id="positionCodeForm" class="position-code-form" ${readonly ? 'hidden' : ''}><label class="sr-only" for="positionBarcode">Штрихкод, код або артикул</label><input id="positionBarcode" type="text" maxlength="100" autocomplete="off" placeholder="Штрихкод, код або артикул"><button type="submit" aria-label="Знайти товар">→</button></form>
        <div id="positionQuantityBox" class="position-quantity-box" hidden><label for="positionQuantity" id="positionQuantityLabel">Фактична кількість</label><input id="positionQuantity" type="text" inputmode="none" autocomplete="off" placeholder="1" aria-describedby="positionQuantityTotal"><output id="positionQuantityTotal" aria-live="polite"></output><div class="position-keypad" aria-label="Введення кількості">${['1','2','3','4','5','6','7','8','9',',','0','⌫'].map(key=>`<button type="button" data-position-key="${key}" aria-label="${key==='⌫' ? 'Стерти цифру' : key}">${key}</button>`).join('')}</div></div>
        <div id="positionNoticeActions" class="position-notice-actions" hidden></div>
        <p id="positionError" class="receipt-error" role="alert"></p>
        <footer class="position-footer"><button type="button" data-position-action="list" class="position-list">☷ <span>Список</span></button><button type="button" id="positionConfirm" data-position-action="confirm" class="position-confirm" disabled>Підтвердити<br>і далі →</button></footer>`;
    refreshReceiptPositionCounts();
    setReceiptPositionMode(readonly ? 'readonly' : 'idle');
}
function refreshReceiptPositionCounts() {
    const row=receiptPositionRow();if(!row)return;
    const checked=receiptReadOnly() || receiptReviewed(row),value=receiptReceived(row);
    const difference=receiptDifference(row,value);
    const displayed=receiptQuantity(receiptQuantityInputValue(row));
    document.getElementById('positionActual').textContent=displayed===null ? '—' : fmt(displayed);
    const output=document.getElementById('positionDifference');
    output.textContent=!checked || difference===null ? '—' : (difference>0 ? '+' : '')+fmt(difference);
    output.classList.toggle('is-mismatch',checked && (value===null || (difference!==null && difference!==0)));
    output.classList.toggle('is-match',checked && difference===0);
}
function setReceiptPositionMode(mode,message='') {
    if(!receiptPositionActive())return;
    receiptPositionState.mode=mode;
    document.getElementById('receiptPosition').dataset.state=mode;
    const status=document.getElementById('positionStatus');status.dataset.state=mode;
    status.textContent=message || ({idle:'Перевірте штрихкод або введіть кількість вручну',scanning:'Проскануйте товар',quantity:'✓ Товар знайдено. Введіть кількість!',manual:'Введіть фактичну кількість',wrong:'✕ Відскановано іншу позицію накладної!',unknown:'! Штрихкод у базі не знайдено',outside:'Товар є в каталозі, але відсутній у цій накладній',lookup:'Шукаємо товар у каталозі…',readonly:receiptReadOnlyMessage(),'lookup-error':'Не вдалося перевірити штрихкод'})[mode];
    document.getElementById('positionCamera').hidden=receiptReadOnly() || ['quantity','manual','lookup'].includes(mode);
    document.getElementById('positionCameraFallback').hidden=!!document.getElementById('positionCamera').querySelector('.scanner-inline.active');
    document.getElementById('positionIdle').hidden=!['idle','scanning'].includes(mode);
    document.getElementById('positionQuantityBox').hidden=!['quantity','manual'].includes(mode);
    document.getElementById('positionCodeForm').hidden=['quantity','manual','readonly'].includes(mode);
    document.getElementById('positionNoticeActions').hidden=!['wrong','unknown','outside','lookup-error'].includes(mode);
    document.getElementById('positionConfirm').disabled=true;
    document.getElementById('positionError').textContent='';
}
function receiptPositionCanScan() {
    return receiptPositionActive() && receiptScanActive() && !receiptState.conflict && document.visibilityState!=='hidden' &&
        ['idle','scanning'].includes(receiptPositionState.mode) && !receiptScanStep &&
        !getTopModal() && !document.querySelector('dialog[open]');
}
function receiptPositionCameraClosed() {
    clearInterval(receiptCameraTimer);
    receiptCameraTimer=null;
    receiptCameraDeadline=0;
    if(!receiptPositionActive())return;
    receiptPositionState.cameraOpening=false;
    document.getElementById('positionCameraFallback').hidden=false;
    document.getElementById('positionCameraStop').hidden=true;
    document.getElementById('positionCameraMessage').textContent='';
    if(receiptPositionState.mode==='scanning')setReceiptPositionMode('idle');
}
async function startReceiptPositionCamera() {
    if(!receiptPositionActive() || !receiptCanEdit() || receiptState.saving || receiptState.review || receiptState.conflict)return;
    if(receiptPositionState.cameraOpening)return;
    closeReceiptScanChoice();
    if(document.getElementById('positionCamera').querySelector('.scanner-inline.active')){setReceiptPositionMode('scanning');return;}
    closeBarcodeScanner();
    const position=receiptPositionState;
    const deadline=Date.now()+60000;
    position.cameraOpening=true;setReceiptPositionMode('scanning');
    document.getElementById('positionCameraMessage').textContent='Вмикаємо камеру…';
    document.getElementById('positionCameraStop').hidden=false;
    receiptCameraDeadline=deadline;
    receiptCameraTimer=setInterval(updateReceiptCameraTime,250);
    updateReceiptCameraTime();
    await openBarcodeScanner(false,handleReceiptScan,{continuous:true,mount:document.getElementById('positionCamera'),canScan:receiptPositionCanScan,onClose:receiptPositionCameraClosed});
    // разрешение на камеру могло прийти после закрытия экрана
    if(receiptPositionState!==position)return;
    position.cameraOpening=false;
    document.getElementById('positionCameraFallback').hidden=!!document.getElementById('positionCamera').querySelector('.scanner-inline.active');
    if(!document.getElementById('positionCamera').querySelector('.scanner-inline.active') && receiptCameraDeadline===deadline){
        receiptPositionCameraClosed();
        document.getElementById('positionCameraMessage').textContent='Камера недоступна. Перевірте дозвіл або введіть штрихкод вручну.';
    }
}
function receiptPositionScanned(row,code,quantity) {
    if(!receiptPositionActive())return;
    if(row.line!==receiptPositionState.line)openReceiptPosition(row.line);
    receiptPositionState.code=code;
    beginReceiptPositionQuantity(true,quantity);
}
function openReceiptPositionMatch(row) {
    if(!receiptPositionActive() || !receiptCanEdit())return;
    if(receiptPositionState.line!==row.line)openReceiptPosition(row.line);
    beginReceiptPositionQuantity();
}

function findReceiptPosition(query) {
    if(!query || !receiptPositionActive() || !receiptCanEdit() || receiptState.conflict)return;
    const data=receiptState.data;
    if(receiptScanMatches(data,query).length)return handleReceiptScan(query);
    const normalized=query.toLowerCase();
    const matches=data.lines.filter(row=>[row.code,row.article||receiptCachedArticle(row.code)]
        .some(value=>value!=null && String(value).trim().toLowerCase()===normalized));
    if(!matches.length)return handleReceiptScan(query);
    receiptScanFlow.lookup?.abort();
    ++receiptScanFlow.sequence;
    if(matches.length===1)openReceiptPositionMatch(matches[0]);
    else showReceiptScanChoice(query,matches,false,false,true);
}
function receiptCachedArticle(code) {
    buildGoodsIndex();
    return goodsByCode.get(String(code))?.article;
}
function beginReceiptPositionQuantity(scanned=false,quantity=1) {
    const row=receiptPositionRow();if(!row || !receiptCanEdit() || receiptState.conflict)return;
    closeBarcodeScanner();
    receiptPositionState.operation=scanned ? 'add' : 'replace';
    setReceiptPositionMode(scanned ? 'quantity' : 'manual');
    document.getElementById('positionQuantityLabel').textContent=(scanned ? 'Додати, ' : 'Фактична кількість, ')+(row.unit||'од.');
    const input=document.getElementById('positionQuantity');
    input.placeholder=quantity===null ? 'Вкажіть кількість' : '1';
    input.value=String((!scanned && receiptReviewed(row) ? receiptReceived(row) ?? 1 : quantity) ?? '');
    receiptPositionState.replaceSuggested=true;
    updateReceiptPositionQuantity();
    focusReceiptPositionControl(document.getElementById('positionConfirm'));
}
function receiptPositionTotal(value) {
    const row=receiptPositionRow(),quantity=receiptQuantity(value);
    if(!row || quantity===null)return null;
    try{return receiptPositionState.operation==='add' ? receiptCountAfterScan(row,receiptState.values,quantity) : quantity;}catch{return null;}
}
function updateReceiptPositionQuantity() {
    if(!receiptPositionActive())return;
    const row=receiptPositionRow(),input=document.getElementById('positionQuantity');
    input.value=normalizeReceiptQuantityInput(input.value);
    const total=receiptPositionTotal(input.value);
    const summary=receiptPositionState.operation==='add' ? 'Вже прийнято: '+fmt(receiptReceived(row))+' · разом: '+(total===null ? '—' : fmt(total))+' '+(row.unit||'') : 'По накладній: '+fmt(row.expected)+' '+(row.unit||'');
    document.getElementById('positionQuantityTotal').textContent=summary+(total!==null && total>row.expected ? ' · більше за накладну' : '');
    document.getElementById('positionConfirm').disabled=total===null || receiptState.conflict || receiptState.saving;
}
function handleReceiptPositionKey(key) {
    if(!receiptPositionActive() || !['quantity','manual'].includes(receiptPositionState.mode))return;
    const input=document.getElementById('positionQuantity');
    if(key==='OK'){if(!document.getElementById('positionConfirm').disabled)confirmReceiptPosition();return;}
    const value=receiptPositionState.replaceSuggested ? '' : input.value;
    receiptPositionState.replaceSuggested=false;
    if(key==='⌫')input.value=value.slice(0,-1);
    else if(key===',' || key==='.') {if(!/[.,]/.test(value))input.value=(value||'0')+',';}
    else if(/^\d$/.test(key)){
        const next=value==='0' ? key : value+key;
        if(/^\d+(?:,\d{0,3})?$/.test(next))input.value=next;
    }
    updateReceiptPositionQuantity();
}
function showReceiptPositionNotice(code,message,mode,row=null) {
    if(!receiptPositionActive())return;
    receiptPositionState.code=code;
    setReceiptPositionMode(mode,message);
    const actions=document.getElementById('positionNoticeActions');
    actions.innerHTML=`<p class="position-barcode-value">${escapeHtml(code)}</p>${mode==='unknown' ? '<button type="button" data-position-action="attach">Зберегти штрихкод для цієї позиції</button><button type="button" data-position-action="choose">Обрати іншу позицію для штрихкоду</button>' : ''}${mode==='wrong' && row ? `<button type="button" data-position-go="${row.line}">Перейти до цього товару</button>` : ''}${mode==='lookup-error' ? '<button type="button" data-position-action="retry">Повторити перевірку</button>' : ''}<button type="button" data-position-action="scan">Сканувати ще раз</button>`;
}
async function leaveReceiptPosition(action) {
    if(!receiptPositionActive() || receiptScanStep?.busy || receiptState.saving || receiptState.review)return;
    const position=receiptPositionState;
    if(['quantity','manual'].includes(position.mode) && document.getElementById('positionQuantity').value!==''){
        const discard=await showConfirmDialog({title:'Кількість ще не підтверджена',message:'Залишити цю позицію без застосування введеного числа?',okText:'Залишити',cancelText:'Повернутися'});
        if(!discard || receiptPositionState!==position)return;
    }
    const index=position.data.lines.findIndex(row=>row.line===position.line);
    if(action==='list'){
        closeReceiptPosition();renderReceiptLines();
        const row=document.querySelector(`[data-receipt-line="${position.line}"]`);row?.scrollIntoView({block:'center'});
        focusReceiptPositionControl(row?.querySelector('[data-receipt-product]'));
    }else{
        const line=typeof action==='number' ? action : position.data.lines[index+(action==='previous' ? -1 : 1)]?.line;
        if(line)openReceiptPosition(line);
    }
    if(typeof drainReceiptWedge==='function')drainReceiptWedge();
}
async function confirmReceiptPosition() {
    const row=receiptPositionRow();if(!row || !receiptCanEdit() || receiptState.saving || receiptState.review || receiptState.conflict || receiptScanStep?.busy)return;
    if(!['quantity','manual'].includes(receiptPositionState.mode))return;
    const total=receiptPositionTotal(document.getElementById('positionQuantity').value);
    if(total===null)return;
    try{applyReceiptScanValue(row,total);}catch(error){document.getElementById('positionError').textContent=error.message;return;}
    const data=receiptState.data,index=data.lines.indexOf(row);
    const next=data.lines.slice(index+1).find(row=>!receiptReviewed(row)) || data.lines.slice(0,index).find(row=>!receiptReviewed(row));
    if(next)openReceiptPosition(next.line);
    else {
        closeReceiptPosition();renderReceiptLines();receiptMessage('Усі позиції перевірено. Звірте розбіжності та завершіть приймання.');
        const save=document.getElementById('receiptSave');save.scrollIntoView({block:'center'});focusReceiptPositionControl(save);
    }
    if(typeof drainReceiptWedge==='function')drainReceiptWedge();
}
function initReceiptPosition() {
    document.getElementById('receiptCounters').addEventListener('click',event=>{
        const button=event.target.closest('[data-receipt-view]');if(!button)return;
        receiptState.view=button.dataset.receiptView;receiptState.shown=50;renderReceiptLines();
    });
    const screen=document.getElementById('receiptPosition');
    screen.addEventListener('click',event=>{
        const key=event.target.closest('[data-position-key]');
        if(key){
            handleReceiptPositionKey(key.dataset.positionKey);
            focusReceiptPositionControl(document.getElementById('positionConfirm'));
            return;
        }
        const go=event.target.closest('[data-position-go]');if(go){leaveReceiptPosition(Number(go.dataset.positionGo));return;}
        const action=event.target.closest('[data-position-action]')?.dataset.positionAction;
        switch(action){
            case 'previous':case 'next':case 'list':leaveReceiptPosition(action);break;
            case 'scan':startReceiptPositionCamera();break;
            case 'stop-camera':receiptCameraDeadline=0;closeBarcodeScanner();break;
            case 'edit':beginReceiptPositionQuantity();break;
            case 'confirm':confirmReceiptPosition();break;
            case 'details':{const row=receiptPositionRow();if(row)openReceiptProduct(row.line,event.target);break;}
            case 'retry':handleReceiptScan(receiptPositionState.code);break;
            case 'attach':{
                const row=receiptPositionRow();if(!row)return;
                receiptScanStep={code:receiptPositionState.code,unknown:true,busy:false};
                chooseReceiptScanRow(row.line);break;
            }
            case 'choose':showReceiptScanChoice(receiptPositionState.code,[],true,true);break;
        }
    });
    screen.addEventListener('submit',event=>{
        if(event.target.id!=='positionCodeForm')return;event.preventDefault();
        const code=document.getElementById('positionBarcode').value.trim();
        findReceiptPosition(code);
    });
    screen.addEventListener('input',event=>{
        if(event.target.id!=='positionQuantity')return;
        receiptPositionState.replaceSuggested=false;
        updateReceiptPositionQuantity();
    });
    screen.addEventListener('keydown',event=>{
        if(event.defaultPrevented || event.target.id!=='positionQuantity' || event.ctrlKey || event.metaKey || event.altKey)return;
        if(/^[\d.,]$/.test(event.key) || ['Backspace','Delete','Enter'].includes(event.key)){
            event.preventDefault();handleReceiptPositionKey(event.key==='Enter' ? 'OK' : ['Backspace','Delete'].includes(event.key) ? '⌫' : event.key);
        }
    });
}
