// сканер считает приёмку локально; количества уходят в 1с только по кнопке сохранения
let receiptScanFlow=null, receiptScanStep=null;
const receiptBarcodeIndexes=new WeakMap();
const emptyReceiptVariant=id=>!id || id==='00000000-0000-0000-0000-000000000000';
function receiptScanActive() {
    return receiptScanFlow && currentUser===receiptScanFlow.user && receiptState.data===receiptScanFlow.data &&
        (typeof receiptCanEdit==='function' ? receiptCanEdit(receiptScanFlow.data) : !receiptReadOnly(receiptScanFlow.data)) && !receiptState.saving && !receiptState.review && !document.getElementById('receiptsPage').hidden;
}
function receiptBarcodeVariantMatches(row,code) {
    const mappings=(row.scan_codes||[]).filter(record=>record.barcode===code);
    return !mappings.length || mappings.some(record=>emptyReceiptVariant(record.variant_id)||record.variant_id===row.variant_id);
}
function receiptScanMatches(data,code) {
    let index=receiptBarcodeIndexes.get(data.lines);
    if(!index){
        index=new Map();
        for(const row of data.lines){
            for(const barcode of new Set(row.barcodes)){
                if(!index.has(barcode))index.set(barcode,[]);
                index.get(barcode).push(row);
            }
        }
        receiptBarcodeIndexes.set(data.lines,index);
    }
    return (index.get(code)||[]).filter(row=>receiptBarcodeVariantMatches(row,code));
}
function invalidateReceiptBarcodeIndex(data) {receiptBarcodeIndexes.delete(data.lines);}
function receiptCountAfterScan(row,values,delta) {
    const base=Object.hasOwn(values,row.line) ? receiptQuantity(values[row.line]) : 0;
    const addition=receiptQuantity(String(delta));
    if(base===null || addition===null)throw new Error('Спочатку виправте кількість у цьому рядку.');
    const total=Number((base+addition).toFixed(3));
    if(receiptQuantity(String(total))===null)throw new Error('Завелика кількість товару.');
    return total;
}
function closeReceiptScanChoice() {
    if(receiptScanStep?.busy)return;
    const resumeWedge=receiptScanStep?.hardware;
    receiptScanStep?.formRequest?.abort();
    if(receiptScanStep?.mode==='lookup'){receiptScanFlow?.lookup?.abort();if(receiptScanFlow)receiptScanFlow.sequence++;}
    if(receiptScanStep && typeof receiptPositionActive==='function' && receiptPositionActive() &&
        receiptPositionState.mode==='lookup')setReceiptPositionMode('idle');
    receiptScanStep=null;
    document.getElementById('receiptScanOverlay')?.classList.remove('active');
    document.getElementById('receiptsPage').inert=false;
    // Дайте завершитися обробці поточного штрихкоду до читання черги ТЗД.
    if(resumeWedge)queueMicrotask(()=>drainReceiptWedge());
}
function stopReceiptScanning() {
    const active=!!receiptScanFlow;
    receiptScanStep?.formRequest?.abort();
    receiptScanFlow?.lookup?.abort();
    receiptScanFlow=null; receiptScanStep=null;
    document.getElementById('receiptScanOverlay')?.classList.remove('active');
    document.getElementById('receiptsPage').inert=false;
    if(active)closeBarcodeScanner();
    if(typeof closeReceiptPosition==='function')closeReceiptPosition(false);
}
function startReceiptScanning() {
    if(!currentUser || !receiptState.data || (typeof receiptCanEdit==='function' ? !receiptCanEdit() : receiptReadOnly()) || receiptState.saving || receiptState.review || receiptState.conflict)return;
    if(typeof openReceiptPosition==='function'){
        const row=receiptState.data.lines.find(row=>!receiptReviewed(row)) || receiptState.data.lines[0];
        if(row)openReceiptPosition(row.line);return;
    }
    receiptScanFlow={user:currentUser,data:receiptState.data,history:[],sequence:0};
    resumeReceiptCamera(false);
}
async function resumeReceiptCamera(continuing=true) {
    if(!receiptScanActive())return;
    if(typeof receiptPositionActive==='function' && receiptPositionActive()){closeReceiptScanChoice();startReceiptPositionCamera();return;}
    closeReceiptScanChoice();
    await openBarcodeScanner(continuing,handleReceiptScan,{continuous:true});
    if(receiptScanActive() && receiptScanFlow.lastText)showReceiptCameraResult(receiptScanFlow.lastText);
}
function showReceiptCameraResult(text) {
    const overlay=document.getElementById('barcodeScannerOverlay');
    if(!overlay?.classList.contains('active'))return;
    let result=document.getElementById('receiptCameraResult');
    if(!result) {
        result=document.createElement('div'); result.id='receiptCameraResult'; result.className='receipt-camera-result';
        const output=document.createElement('p');output.setAttribute('role','status');
        const undo=document.createElement('button');undo.type='button';undo.textContent='Скасувати останній скан';undo.addEventListener('click',undoReceiptScan);
        result.append(output,undo);overlay.querySelector('.scanner-box').append(result);
    }
    result.querySelector('p').textContent=text;
    result.querySelector('button').disabled=!receiptScanFlow?.history.length;
}
function applyReceiptScanValue(row,quantity,hardware=false) {
    if(!receiptScanActive())return;
    const previous=receiptState.values[row.line];
    receiptState.values[row.line]=String(quantity);
    try{saveReceiptDraft();}catch(error){if(previous===undefined)delete receiptState.values[row.line];else receiptState.values[row.line]=previous;throw new Error('Не вдалося зберегти підрахунок на пристрої. Звільніть пам’ять і повторіть скан.');}
    receiptScanFlow.history.push({line:row.line,previous,value:String(quantity)});
    if(hardware){
        const input=document.querySelector('[data-receipt-quantity="'+row.line+'"]');
        if(input)input.value=String(quantity);
        updateReceiptSummary();
    }else{
        document.getElementById('receiptLineSearch').value='';renderReceiptLines();
    }
    const extra=quantity>row.expected ? ' · більше за накладну' : '';
    const text=row.name+' · отримали '+fmt(quantity)+' з '+fmt(row.expected)+' '+row.unit+extra;
    receiptScanFlow.lastText=text;
    receiptMessage(text);showReceiptCameraResult(text);
}
function undoReceiptScan() {
    if(!receiptScanActive())return;
    const item=receiptScanFlow.history.at(-1);if(!item)return;
    if(receiptState.values[item.line]!==item.value)return showReceiptCameraResult('Кількість уже змінена вручну. Виправте її в накладній.');
    if(item.previous===undefined)delete receiptState.values[item.line];else receiptState.values[item.line]=item.previous;
    try{saveReceiptDraft();}catch{receiptState.values[item.line]=item.value;return showReceiptCameraResult('Не вдалося зберегти скасування на пристрої.');}
    receiptScanFlow.history.pop();receiptScanFlow.lastText='Останній скан скасовано';renderReceiptLines();receiptMessage(receiptScanFlow.lastText);showReceiptCameraResult(receiptScanFlow.lastText);
}
async function handleReceiptScan(code, hardware, candidates=receiptBarcodeCandidates(code)) {
    if(!receiptScanActive())return;
    // ручной ввод нового кода отменяет незавершённый поиск предыдущего
    receiptScanFlow.lookup?.abort();
    ++receiptScanFlow.sequence;
    const flow=receiptScanFlow,sequence=flow.sequence;
    const active=()=>receiptScanFlow===flow && sequence===flow.sequence && receiptScanActive();
    const accept=(matches,matchedCode)=>{
        if(hardware)return hardware(matches,matchedCode);
        if(matches.length===1)acceptReceiptScannedRow(matches[0],matchedCode);
        else showReceiptScanChoice(matchedCode,matches,false);
    };
    const matchProducts=(products,candidate)=>flow.data.lines.filter(row=>products.some(product=>product.id===row.product_id || product.code===row.code) && receiptBarcodeVariantMatches(row,candidate));
    for(const candidate of candidates){
        const matches=receiptScanMatches(flow.data,candidate);
        if(matches.length)return accept(matches,candidate);
    }
    if(!hardware){
        if(!(typeof receiptPositionActive==='function' && receiptPositionActive()))closeBarcodeScanner();
        showReceiptCatalogNotice(code,'Шукаємо товар у каталозі…','lookup');
    }
    flow.lookup=new AbortController();
    try {
        buildGoodsIndex();
        let outside=null;
        for(const candidate of candidates){
            const products=goodsByBarcode.get(candidate)||[];
            if(!products.length)continue;
            const matches=matchProducts(products,candidate);
            if(matches.length)return accept(matches,candidate);
            outside={products,candidate};
        }
        if(!outside){
            if(!navigator.onLine)throw new Error('Код не знайдено у збереженому каталозі. Для перевірки в 1С потрібне підключення.');
            for(const candidate of candidates){
                const result=await remoteSearchGoods(candidate,flow.lookup.signal,true);
                if(!active())return;
                const products=result.items.map(normalizeGoods).filter(item=>item.type!=='folder');
                if(!products.length)continue;
                const matches=matchProducts(products,candidate);
                if(matches.length)return accept(matches,candidate);
                outside={products,candidate};
            }
        }
        if(outside){
            const {products,candidate}=outside;
            return showReceiptCatalogNotice(candidate,'Товар є в каталозі, але відсутній у цій накладній: '+products.map(product=>product.name+' · код '+product.code).join('; '),'outside',hardware);
        }
        // Для GS1 пропонуємо зберегти GTIN, а не весь рядок з номером партії.
        showReceiptScanChoice(candidates[1]||code,[],true,false,false,!!hardware);
    } catch(error) {
        if(active() && error.name!=='AbortError'){
            if(hardware)throw error;
            showReceiptCatalogNotice(code,error.message || 'Не вдалося перевірити каталог. Повторіть пошук.','lookup-error');
        }
    }
}
function receiptBarcodeCandidates(code) {
    const result=[code];
    const gs1=/^(?:\]C1|\]d2|\]Q3|\x1d)?(?:\(01\)|01)(\d{14})/.exec(code);
    if(gs1){
        result.push(gs1[1]);
        if(gs1[1].startsWith('0'))result.push(gs1[1].slice(1));
        if(gs1[1].startsWith('00'))result.push(gs1[1].slice(2));
    }
    return [...new Set(result)];
}
function acceptReceiptScannedRow(row,code) {
    if(!receiptScanActive())return;
    if(typeof receiptPositionActive==='function' && receiptPositionActive()){receiptPositionScanned(row,code);return;}
    showReceiptScanQuantity(row,code);
}
function showReceiptCatalogNotice(code,message,mode,hardware=false) {
    if(!hardware && typeof receiptPositionActive==='function' && receiptPositionActive()){showReceiptPositionNotice(code,message,mode);return;}
    receiptScanStep={code,mode,hardware,busy:false};
    document.getElementById('receiptScanTitle').textContent=mode==='outside' ? 'Товар відсутній у накладній' : 'Перевірка каталогу';
    document.getElementById('receiptScanDescription').textContent=message;
    document.getElementById('receiptScanSearch').hidden=true;document.getElementById('receiptScanChoices').replaceChildren();
    document.getElementById('receiptScanQuantityBox').hidden=true;
    const apply=document.getElementById('receiptScanApply');apply.hidden=mode!=='lookup-error';apply.disabled=false;apply.textContent='Повторити перевірку';
    document.getElementById('receiptScanContinue').hidden=!!hardware;
    openReceiptScanChoice();
}
function showReceiptScanChoice(code,matches,unknown,selecting=false,positionSearch=false,hardware=false) {
    if(unknown && !selecting){showReceiptUnknownBarcode(code,hardware);return;}
    if(!(typeof receiptPositionActive==='function' && receiptPositionActive()))closeBarcodeScanner();
    receiptScanStep={code,matches,unknown,positionSearch,hardware,mode:'select',selected:null,busy:false};
    document.getElementById('receiptScanTitle').textContent=unknown ? 'Новий штрихкод' : 'Оберіть товар';
    document.getElementById('receiptScanDescription').textContent=unknown ? 'Код '+code+' не знайдено в накладній. До якого товару його додати?' : 'Цей штрихкод є в кількох рядках. Оберіть потрібну характеристику й одиницю.';
    if(positionSearch)document.getElementById('receiptScanDescription').textContent='Знайдено кілька позицій. Оберіть потрібний товар, характеристику й одиницю.';
    document.getElementById('receiptScanSearch').hidden=false;document.getElementById('receiptScanSearch').value='';
    document.getElementById('receiptScanQuantityBox').hidden=true;
    document.getElementById('receiptScanApply').hidden=true;
    document.getElementById('receiptScanContinue').hidden=hardware;
    openReceiptScanChoice();renderReceiptScanChoices();
}
function openReceiptScanChoice() {
    document.getElementById('receiptNewGoodsForm').hidden=receiptScanStep.mode!=='create';
    document.getElementById('receiptUnknownActions').hidden=receiptScanStep.mode!=='unknown';
    document.getElementById('receiptScanError').textContent='';
    document.getElementById('receiptScanOverlay').classList.add('active');
    document.getElementById('receiptsPage').inert=true;
    document.getElementById('receiptScanClose').focus({preventScroll:true});
}
function renderReceiptScanChoices() {
    if(!receiptScanStep || receiptScanStep.mode!=='select' || !receiptScanActive())return;
    const query=document.getElementById('receiptScanSearch').value.trim().toLowerCase();
    const rows=(receiptScanStep.unknown ? receiptScanFlow.data.lines : receiptScanStep.matches).filter(row=>[row.name,row.code,row.article,row.variant,row.unit].join(' ').toLowerCase().includes(query));
    document.getElementById('receiptScanChoices').innerHTML=rows.slice(0,50).map(row=>`<button type="button" data-receipt-scan-row="${row.line}">${escapeHtml(row.name)}<small>${escapeHtml([row.code,row.variant,row.unit].filter(Boolean).join(' · '))} · по накладній ${fmt(row.expected)}</small></button>`).join('') || '<p class="workspace-note">Товарів не знайдено</p>';
    if(rows.length>50)document.getElementById('receiptScanChoices').insertAdjacentHTML('beforeend','<p class="workspace-note">Знайдіть потрібний товар за назвою або кодом</p>');
}
function chooseReceiptScanRow(line) {
    if(!receiptScanActive() || receiptScanStep?.busy)return;
    const row=receiptScanFlow.data.lines.find(item=>item.line===line);if(!row)return;
    const {code,unknown,positionSearch}=receiptScanStep;
    if(positionSearch){closeReceiptScanChoice();openReceiptPositionMatch(row);return;}
    if(unknown && typeof receiptPositionActive==='function' && receiptPositionActive() && receiptPositionState.line!==line){
        const {hardware}=receiptScanStep;
        openReceiptPosition(line);receiptScanStep={code,unknown,hardware,busy:false};
    }
    if(unknown) {
        receiptScanStep.selected=row;receiptScanStep.mode='barcode';
        document.getElementById('receiptScanTitle').textContent='Додати додатковий код?';
        document.getElementById('receiptScanDescription').textContent=code+' → '+row.name+' · '+[row.variant,row.unit].filter(Boolean).join(' · ')+'. Код буде записано в 1С. Наявні штрихкоди залишаться.';
        document.getElementById('receiptScanSearch').hidden=true;document.getElementById('receiptScanChoices').replaceChildren();
        const apply=document.getElementById('receiptScanApply');apply.hidden=false;apply.disabled=false;apply.textContent='Додати код і продовжити';
        document.getElementById('receiptScanContinue').hidden=true;
        openReceiptScanChoice();
    } else {
        closeReceiptScanChoice();acceptReceiptScannedRow(row,code);
        if(!receiptScanStep && !(typeof receiptPositionActive==='function' && receiptPositionActive()))resumeReceiptCamera();
    }
}
function showReceiptScanQuantity(row,code) {
    closeBarcodeScanner();receiptScanStep={code,selected:row,mode:'quantity',busy:false};
    document.getElementById('receiptScanTitle').textContent='Скільки додати?';
    document.getElementById('receiptScanDescription').textContent=row.name+' · '+[row.variant,row.unit].filter(Boolean).join(' · ')+' · по накладній '+fmt(row.expected);
    document.getElementById('receiptScanSearch').hidden=true;document.getElementById('receiptScanChoices').replaceChildren();
    document.getElementById('receiptScanQuantityBox').hidden=false;
    document.getElementById('receiptScanUnit').textContent='Додати, '+row.unit;
    document.getElementById('receiptScanQuantity').value='';
    const apply=document.getElementById('receiptScanApply');apply.hidden=false;apply.textContent='Застосувати й сканувати далі';
    document.getElementById('receiptScanContinue').hidden=true;
    openReceiptScanChoice();updateReceiptScanTotal();document.getElementById('receiptScanQuantity').focus();
}
function updateReceiptScanTotal() {
    const step=receiptScanStep;if(step?.mode!=='quantity')return;
    const addition=receiptQuantity(document.getElementById('receiptScanQuantity').value);
    let total=null;try{if(addition!==null)total=receiptCountAfterScan(step.selected,receiptState.values,addition);}catch{}
    const base=receiptReceived(step.selected);
    document.getElementById('receiptScanTotal').textContent='Вже прийнято: '+(base===null ? 'перевірте кількість' : fmt(base))+' · додаємо: '+(addition===null ? '—' : fmt(addition))+' · разом: '+(total===null ? '—' : fmt(total))+' '+step.selected.unit;
    const exceedsBalance=receiptStage() && total!==null && total>step.selected.expected;
    document.getElementById('receiptScanApply').disabled=total===null || exceedsBalance;
    document.getElementById('receiptScanError').textContent=exceedsBalance ? 'Кількість перевищує залишок за рахунком.' : '';
}
async function submitReceiptScanChoice() {
    if(!receiptScanActive() || !receiptScanStep || receiptScanStep.busy)return;
    const step=receiptScanStep,flow=receiptScanFlow,row=step.selected;
    const error=document.getElementById('receiptScanError');error.textContent='';
    if(step.mode==='lookup-error'){await handleReceiptScan(step.code);return;}
    if(step.mode==='quantity') {
        const quantity=receiptQuantity(document.getElementById('receiptScanQuantity').value);
        if(quantity===null){error.textContent='Введіть кількість від нуля, до трьох знаків після коми.';return;}
        try{
            const total=receiptCountAfterScan(row,receiptState.values,quantity);
            if(receiptStage() && total>row.expected)throw new Error('Кількість перевищує залишок за рахунком.');
            applyReceiptScanValue(row,total);resumeReceiptCamera();
        }catch(failure){error.textContent=failure.message;}
        return;
    }
    if(step.mode!=='barcode')return;
    if(!navigator.onLine){error.textContent='Для нового штрихкоду потрібен зв’язок із 1С. Наявні коди можна сканувати без мережі.';return;}
    if(!/^[0-9A-Za-z .$/+%_-]{1,30}$/.test(step.code)){error.textContent='Цей код не підходить для штрихкоду товару: дозволено до 30 символів.';return;}
    step.busy=true;document.getElementById('receiptScanApply').disabled=true;error.textContent='Зберігаємо код у 1С…';
    try {
        const data=await receiptResponse(await receiptRequest({action:'barcode'},flow.user,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:row.code,product_id:row.product_id,barcode:step.code,id:'',previous:'',receipt_id:flow.data.document.id,receipt_line:row.line,revision:flow.data.revision,receipt_source:receiptSourceType(flow.data)})}));
        if(data?.ok!==true || data.scan_code?.barcode!==step.code || !Array.isArray(data.barcodes))throw new Error('1С не підтвердила новий код. Перевірте зв’язок і версію модуля.');
        if(receiptScanFlow!==flow || receiptScanStep!==step || !receiptScanActive())return;
        for(const item of flow.data.lines.filter(item=>item.product_id===row.product_id)) {
            if(!item.barcodes.includes(step.code))item.barcodes.push(step.code);
            item.scan_codes=[...(item.scan_codes||[]).filter(code=>code.barcode!==step.code),data.scan_code];
        }
        invalidateReceiptBarcodeIndex(flow.data);
        const codes=data.barcodes.map(record=>record.barcode);
        for(const item of [...goodsData,..._goodsResults])if(item.code===row.code){item.barcodes=codes;item.barcode=codes[0]||'';}
        goodsIndexBuilt=false;
        localDB.saveGoodsBarcodes(flow.user.id,row.code,codes).catch(()=>{});
        saveReceiptCache(flow.data,flow.user).catch(()=>{});
        step.busy=false;closeReceiptScanChoice();
        if(step.hardware){
            showToast('Штрихкод збережено. Проскануйте товар ще раз.');
            return;
        }
        acceptReceiptScannedRow(row,step.code);
        if(!receiptScanStep && !(typeof receiptPositionActive==='function' && receiptPositionActive()))resumeReceiptCamera();
    } catch(failure) {if(receiptScanFlow===flow && receiptScanStep===step)error.textContent=failure.message || 'Немає підтвердження з 1С. Код не зараховано; повторіть перевірку.';}
    finally {step.busy=false;if(receiptScanStep===step)document.getElementById('receiptScanApply').disabled=false;else if(receiptScanStep?.mode==='quantity')updateReceiptScanTotal();}
}
function initReceiptScanner() {
    const overlay=document.createElement('div');overlay.id='receiptScanOverlay';overlay.className='modal-overlay';
    overlay.innerHTML=`<section class="modal-box" role="dialog" aria-modal="true" aria-labelledby="receiptScanTitle"><div class="modal-header"><h3 id="receiptScanTitle"></h3><button type="button" id="receiptScanClose" class="modal-close" aria-label="Закрити">×</button></div><div class="modal-body"><p id="receiptScanDescription" class="workspace-note"></p><input type="search" id="receiptScanSearch" class="receipt-scan-input" placeholder="Назва або код товару" aria-label="Знайти товар для штрихкоду"><div id="receiptScanChoices" class="receipt-scan-choice"></div><label id="receiptScanQuantityBox" hidden><span id="receiptScanUnit"></span><input id="receiptScanQuantity" class="receipt-scan-input" type="text" inputmode="decimal" autocomplete="off" maxlength="16"><output id="receiptScanTotal" class="receipt-scan-total" aria-live="polite"></output></label><p id="receiptScanError" class="workspace-note receipt-error" role="status"></p></div><div class="modal-footer"><button type="button" id="receiptScanApply" class="action-btn"></button><button type="button" id="receiptScanContinue" class="action-btn btn-secondary">Пропустити й сканувати далі</button></div></section>`;
    document.body.append(overlay);
    document.getElementById('receiptScanError').insertAdjacentHTML('beforebegin',`
        <div id="receiptUnknownActions" class="receipt-scan-choice" hidden>
            <button type="button" id="receiptUnknownAttach">Прив’язати до існуючого товару</button>
            <button type="button" id="receiptNewGoodsStart">Створити новий товар</button>
            <button type="button" id="receiptUnknownCancel">Скасувати</button>
        </div>
        <form id="receiptNewGoodsForm" class="receipt-new-goods" hidden>
            <fieldset disabled>
                <label>Назва товару<input class="receipt-scan-input" name="name" required autocomplete="off"></label>
                <label>Штрихкод<input class="receipt-scan-input" name="barcode" readonly></label>
                <label>Одиниця виміру<select class="receipt-scan-input" name="unit" required></select></label>
                <label>Група номенклатури<select class="receipt-scan-input" name="group" required></select></label>
                <div data-goods-extra></div>
                <button class="action-btn" type="submit">Зберегти товар у 1С</button>
            </fieldset>
            <button class="action-btn btn-secondary" id="receiptNewGoodsRetry" type="button" hidden>Повторити завантаження</button>
        </form>`);
    document.getElementById('receiptUnknownAttach').addEventListener('click',()=>{
        if(receiptScanActive() && receiptScanStep?.mode==='unknown')
            showReceiptScanChoice(receiptScanStep.code,[],true,true,false,receiptScanStep.hardware);
    });
    document.getElementById('receiptUnknownCancel').addEventListener('click',closeReceiptScanChoice);
    document.getElementById('receiptNewGoodsStart').addEventListener('click',openReceiptNewGoods);
    document.getElementById('receiptNewGoodsRetry').addEventListener('click',openReceiptNewGoods);
    document.getElementById('receiptNewGoodsForm').addEventListener('submit',submitReceiptNewGoods);
    overlay.addEventListener('click',event=>{if(event.target===overlay)closeReceiptScanChoice();});
    document.getElementById('receiptScanClose').addEventListener('click',closeReceiptScanChoice);
    document.getElementById('receiptScanContinue').addEventListener('click',()=>resumeReceiptCamera());
    document.getElementById('receiptScanApply').addEventListener('click',submitReceiptScanChoice);
    document.getElementById('receiptScanSearch').addEventListener('input',renderReceiptScanChoices);
    document.getElementById('receiptScanQuantity').addEventListener('input',updateReceiptScanTotal);
    document.getElementById('receiptScanQuantity').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();if(!document.getElementById('receiptScanApply').disabled)submitReceiptScanChoice();}});
    document.getElementById('receiptScanChoices').addEventListener('click',event=>{const button=event.target.closest('[data-receipt-scan-row]');if(button)chooseReceiptScanRow(Number(button.dataset.receiptScanRow));});
}
