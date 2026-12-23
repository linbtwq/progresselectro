// сканер считает приёмку локально; количества уходят в 1с только по кнопке сохранения
let receiptScanFlow=null, receiptScanStep=null;
const receiptBarcodeIndexes=new WeakMap();
const emptyReceiptVariant=id=>!id || id==='00000000-0000-0000-0000-000000000000';
function receiptScanActive() {
    return receiptScanFlow && currentUser===receiptScanFlow.user && receiptState.data===receiptScanFlow.data &&
        (typeof receiptCanEdit==='function' ? receiptCanEdit(receiptScanFlow.data) : !receiptReadOnly(receiptScanFlow.data)) &&
        !receiptState.conflict && !receiptState.saving && !receiptState.review && !document.getElementById('receiptsPage').hidden;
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
function receiptScanSuggestedQuantity(row,code,scanCodes=row.scan_codes||[],fallback=1) {
    const factors=scanCodes.filter(item=>item.barcode===code &&
        (emptyReceiptVariant(item.variant_id)||item.variant_id===row.variant_id)).map(item=>item.factor);
    if(!factors.length)return fallback;
    if(factors.some(factor=>factor!==factors[0]))return null;
    const quantity=factors[0]/row.unit_factor;
    return Number.isFinite(quantity) && quantity>0 && String(quantity).length<=7 && receiptQuantity(quantity)!==null ? quantity : null;
}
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
    const wasOpen=!!receiptScanStep;
    if(receiptScanStep?.mode==='lookup'){receiptScanFlow?.lookup?.abort();if(receiptScanFlow)receiptScanFlow.sequence++;}
    if(receiptScanStep && typeof receiptPositionActive==='function' && receiptPositionActive() &&
        receiptPositionState.mode==='lookup')setReceiptPositionMode('idle');
    receiptScanStep=null;
    document.getElementById('receiptScanOverlay')?.classList.remove('active');
    document.getElementById('receiptsPage').inert=false;
    // Дайте завершитися обробці поточного штрихкоду до читання черги ТЗД.
    if(wasOpen && typeof drainReceiptWedge==='function')queueMicrotask(()=>drainReceiptWedge());
}
function stopReceiptScanning() {
    const active=!!receiptScanFlow;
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
function applyReceiptScanValue(row,quantity) {
    if(!receiptScanActive())return;
    const previous=receiptState.values[row.line];
    try{recordReceiptQuantity(row.line,String(quantity));}
    catch{throw new Error('Не вдалося зберегти підрахунок на пристрої. Звільніть пам’ять і повторіть скан.');}
    receiptScanFlow.history.push({line:row.line,previous,value:String(quantity)});
    if(typeof receiptPositionActive!=='function' || !receiptPositionActive()){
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
async function handleReceiptScan(code) {
    if(!receiptScanActive())return;
    code=String(code??'').trim();
    if(!code || code.length>4096)return;
    closeBarcodeScanner();
    const candidates=receiptBarcodeCandidates(code);
    // ручной ввод нового кода отменяет незавершённый поиск предыдущего
    receiptScanFlow.lookup?.abort();
    ++receiptScanFlow.sequence;
    const flow=receiptScanFlow,sequence=flow.sequence;
    const active=()=>receiptScanFlow===flow && sequence===flow.sequence && receiptScanActive();
    const accept=(matches,matchedCode,suggestions)=>{
        if(matches.length===1)acceptReceiptScannedRow(matches[0],matchedCode,suggestions?.get(matches[0].line));
        else showReceiptScanChoice(matchedCode,matches,false,false,false,suggestions);
    };
    const matchProducts=(products,candidate)=>{
        const suggestions=new Map(),matches=[];
        for(const row of flow.data.lines){
            const productsForRow=products.filter(product=>product.id && product.id!==product.code && row.product_id ?
                product.id===row.product_id : product.code && product.code===row.code);
            if(!productsForRow.length)continue;
            const records=productsForRow.flatMap(product=>Array.isArray(product.scan_codes) ? product.scan_codes : []);
            const mappedRow=records.length ? {...row,scan_codes:records} : row;
            if(!receiptBarcodeVariantMatches(mappedRow,candidate))continue;
            matches.push(row);
            suggestions.set(row.line,receiptScanSuggestedQuantity(mappedRow,candidate,mappedRow.scan_codes||[],null));
        }
        return {matches,suggestions};
    };
    for(const candidate of candidates){
        const matches=receiptScanMatches(flow.data,candidate);
        if(matches.length)return accept(matches,candidate);
    }
    flow.lookup=new AbortController();
    try {
        let outside=null;
        const online=navigator.onLine;
        if(online){
            showReceiptCatalogNotice(code,'Шукаємо товар у каталозі…','lookup');
        }else buildGoodsIndex();
        for(const candidate of candidates){
            const products=online ? (await remoteSearchGoods(candidate,flow.lookup.signal,true)).items.map(raw=>({
                ...normalizeGoods(raw), id:raw.id ? String(raw.id) : '',scan_codes:raw.scan_codes
            })).filter(item=>item.type!=='folder') : goodsByBarcode.get(candidate)||[];
            if(!active())return;
            if(!products.length)continue;
            const {matches,suggestions}=matchProducts(products,candidate);
            if(matches.length)return accept(matches,candidate,suggestions);
            outside={products,candidate};
        }
        if(outside){
            const {products,candidate}=outside;
            return showReceiptCatalogNotice(candidate,'Товар є в каталозі, але відсутній у цій накладній: '+products.map(product=>product.name+' · код '+product.code).join('; '),'outside');
        }
        if(!online)throw new Error('Код не знайдено у збереженому каталозі. Для перевірки в 1С потрібне підключення.');
        // Для GS1 пропонуємо зберегти GTIN, а не весь рядок з номером партії.
        showReceiptScanChoice(candidates[1]||code,[],true);
    } catch(error) {
        if(active() && error.name!=='AbortError'){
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
function acceptReceiptScannedRow(row,code,quantity=receiptScanSuggestedQuantity(row,code)) {
    if(!receiptScanActive())return;
    if(receiptScanStep)closeReceiptScanChoice();
    if(typeof openReceiptPosition==='function' && !receiptPositionActive())openReceiptPosition(row.line);
    if(typeof receiptPositionActive==='function' && receiptPositionActive()){receiptPositionScanned(row,code,quantity);return;}
    showReceiptScanQuantity(row,code,quantity);
}
function showReceiptCatalogNotice(code,message,mode) {
    if(typeof receiptPositionActive==='function' && receiptPositionActive()){showReceiptPositionNotice(code,message,mode);return;}
    receiptScanStep={code,mode,busy:false};
    document.getElementById('receiptScanTitle').textContent=mode==='outside' ? 'Товар відсутній у накладній' : 'Перевірка каталогу';
    document.getElementById('receiptScanDescription').textContent=message;
    document.getElementById('receiptScanSearch').hidden=true;document.getElementById('receiptScanChoices').replaceChildren();
    document.getElementById('receiptScanQuantityBox').hidden=true;
    const apply=document.getElementById('receiptScanApply');apply.hidden=mode!=='lookup-error';apply.disabled=false;apply.textContent='Повторити перевірку';
    document.getElementById('receiptScanContinue').hidden=mode==='lookup';
    openReceiptScanChoice();
}
function showReceiptScanChoice(code,matches,unknown,selecting=false,positionSearch=false,suggestions) {
    if(unknown && !selecting){
        if(!/^[0-9A-Za-z .$/+%_-]{1,30}$/.test(code)){
            showReceiptCatalogNotice(code,'Цей штрихкод не можна додати. Перевірте код і проскануйте ще раз.','lookup-error');
            return;
        }
        const row=typeof receiptPositionRow==='function' ? receiptPositionRow() : null;
        if(row){
            receiptScanStep={code,unknown:true,mode:'select',busy:false};
            chooseReceiptScanRow(row.line);
            return;
        }
    }
    if(!(typeof receiptPositionActive==='function' && receiptPositionActive()))closeBarcodeScanner();
    receiptScanStep={code,matches,unknown,positionSearch,suggestions,mode:'select',selected:null,busy:false};
    document.getElementById('receiptScanTitle').textContent=unknown ? 'Новий штрихкод' : 'Оберіть товар';
    document.getElementById('receiptScanDescription').textContent=unknown ? 'Код '+code+' не знайдено в накладній. До якого товару його додати?' : 'Цей штрихкод є в кількох рядках. Оберіть потрібну характеристику й одиницю.';
    if(positionSearch)document.getElementById('receiptScanDescription').textContent='Знайдено кілька позицій. Оберіть потрібний товар, характеристику й одиницю.';
    document.getElementById('receiptScanSearch').hidden=false;document.getElementById('receiptScanSearch').value='';
    document.getElementById('receiptScanQuantityBox').hidden=true;
    document.getElementById('receiptScanApply').hidden=true;
    document.getElementById('receiptScanContinue').hidden=true;
    openReceiptScanChoice();renderReceiptScanChoices();
}
function openReceiptScanChoice() {
    closeBarcodeScanner();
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
    if(!receiptScanActive() || !receiptScanStep || receiptScanStep.busy)return;
    const row=receiptScanFlow.data.lines.find(item=>item.line===line);if(!row)return;
    const {code,unknown,positionSearch,suggestions}=receiptScanStep;
    if(positionSearch){closeReceiptScanChoice();openReceiptPositionMatch(row);return;}
    if(unknown && typeof receiptPositionActive==='function' && receiptPositionActive() && receiptPositionState.line!==line){
        openReceiptPosition(line);receiptScanStep={code,unknown,busy:false};
    }
    if(unknown) {
        receiptScanStep.selected=row;receiptScanStep.mode='barcode';
        document.getElementById('receiptScanTitle').textContent='Додати штрихкод до цього товару?';
        document.getElementById('receiptScanDescription').textContent=code+' → '+row.name+' · '+[row.variant,row.unit].filter(Boolean).join(' · ')+'. Код буде записано в 1С. Наявні штрихкоди залишаться.';
        document.getElementById('receiptScanSearch').hidden=true;document.getElementById('receiptScanChoices').replaceChildren();
        const apply=document.getElementById('receiptScanApply');apply.hidden=false;apply.disabled=false;apply.textContent='Додати код і продовжити';
        document.getElementById('receiptScanContinue').hidden=true;
        openReceiptScanChoice();
    } else {
        closeReceiptScanChoice();acceptReceiptScannedRow(row,code,suggestions?.get(line));
        if(!receiptScanStep && !(typeof receiptPositionActive==='function' && receiptPositionActive()))resumeReceiptCamera();
    }
}
function showReceiptScanQuantity(row,code,quantity=receiptScanSuggestedQuantity(row,code)) {
    closeBarcodeScanner();receiptScanStep={code,selected:row,mode:'quantity',busy:false};
    document.getElementById('receiptScanTitle').textContent='Скільки додати?';
    document.getElementById('receiptScanDescription').textContent=row.name+' · '+[row.variant,row.unit].filter(Boolean).join(' · ')+' · по накладній '+fmt(row.expected);
    document.getElementById('receiptScanSearch').hidden=true;document.getElementById('receiptScanChoices').replaceChildren();
    document.getElementById('receiptScanQuantityBox').hidden=false;
    document.getElementById('receiptScanUnit').textContent='Додати, '+row.unit;
    document.getElementById('receiptScanQuantity').value=String(quantity ?? '');
    const apply=document.getElementById('receiptScanApply');apply.hidden=false;apply.textContent='Застосувати й сканувати далі';
    document.getElementById('receiptScanContinue').hidden=true;
    openReceiptScanChoice();updateReceiptScanTotal();document.getElementById('receiptScanQuantity').focus();
}
function updateReceiptScanTotal() {
    const step=receiptScanStep;if(step?.mode!=='quantity')return;
    const input=document.getElementById('receiptScanQuantity');
    input.value=normalizeReceiptQuantityInput(input.value);
    const addition=receiptQuantity(input.value);
    let total=null;try{if(addition!==null)total=receiptCountAfterScan(step.selected,receiptState.values,addition);}catch{}
    const base=receiptReceived(step.selected);
    document.getElementById('receiptScanTotal').textContent='Вже прийнято: '+(base===null ? 'перевірте кількість' : fmt(base))+' · додаємо: '+(addition===null ? '—' : fmt(addition))+' · разом: '+(total===null ? '—' : fmt(total))+' '+step.selected.unit;
    document.getElementById('receiptScanApply').disabled=total===null;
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
            applyReceiptScanValue(row,total);closeReceiptScanChoice();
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
        acceptReceiptScannedRow(row,step.code);
        if(!receiptScanStep && !(typeof receiptPositionActive==='function' && receiptPositionActive()))resumeReceiptCamera();
    } catch(failure) {if(receiptScanFlow===flow && receiptScanStep===step)error.textContent=failure.message || 'Немає підтвердження з 1С. Код не зараховано; повторіть перевірку.';}
    finally {step.busy=false;if(receiptScanStep===step)document.getElementById('receiptScanApply').disabled=false;else if(receiptScanStep?.mode==='quantity')updateReceiptScanTotal();}
}
function initReceiptScanner() {
    const overlay=document.createElement('div');overlay.id='receiptScanOverlay';overlay.className='modal-overlay';
    overlay.innerHTML=`<section class="modal-box" role="dialog" aria-modal="true" aria-labelledby="receiptScanTitle"><div class="modal-header"><h3 id="receiptScanTitle"></h3><button type="button" id="receiptScanClose" class="modal-close" aria-label="Закрити">×</button></div><div class="modal-body"><p id="receiptScanDescription" class="workspace-note"></p><input type="search" id="receiptScanSearch" class="receipt-scan-input" placeholder="Назва або код товару" aria-label="Знайти товар для штрихкоду"><div id="receiptScanChoices" class="receipt-scan-choice"></div><label id="receiptScanQuantityBox" hidden><span id="receiptScanUnit"></span><input id="receiptScanQuantity" class="receipt-scan-input" type="text" inputmode="decimal" autocomplete="off" ><output id="receiptScanTotal" class="receipt-scan-total" aria-live="polite"></output></label><p id="receiptScanError" class="workspace-note receipt-error" role="status"></p></div><div class="modal-footer"><button type="button" id="receiptScanApply" class="action-btn"></button><button type="button" id="receiptScanContinue" class="action-btn btn-secondary">Пропустити й сканувати далі</button></div></section>`;
    document.body.append(overlay);
    overlay.addEventListener('click',event=>{if(event.target===overlay)closeReceiptScanChoice();});
    document.getElementById('receiptScanClose').addEventListener('click',closeReceiptScanChoice);
    document.getElementById('receiptScanContinue').addEventListener('click',()=>resumeReceiptCamera());
    document.getElementById('receiptScanApply').addEventListener('click',submitReceiptScanChoice);
    document.getElementById('receiptScanSearch').addEventListener('input',renderReceiptScanChoices);
    document.getElementById('receiptScanQuantity').addEventListener('input',updateReceiptScanTotal);
    document.getElementById('receiptScanQuantity').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();if(!document.getElementById('receiptScanApply').disabled)submitReceiptScanChoice();}});
    document.getElementById('receiptScanChoices').addEventListener('click',event=>{const button=event.target.closest('[data-receipt-scan-row]');if(button)chooseReceiptScanRow(Number(button.dataset.receiptScanRow));});
}
