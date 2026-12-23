const receiptNewGoodsAction='create_item';
const receiptWritableBarcode=/^[0-9A-Za-z .$/+%_-]{1,30}$/;

function showReceiptUnknownBarcode(code,hardware) {
    receiptScanStep={code,hardware,mode:'unknown',busy:false};
    document.getElementById('receiptScanTitle').textContent='Штрихкод не знайдено';
    document.getElementById('receiptScanDescription').textContent='Товар не знайдено в каталозі за штрихкодом '+code+'.';
    document.getElementById('receiptScanSearch').hidden=true;
    document.getElementById('receiptScanChoices').replaceChildren();
    document.getElementById('receiptScanQuantityBox').hidden=true;
    document.getElementById('receiptScanApply').hidden=true;
    document.getElementById('receiptScanContinue').hidden=true;
    const supported=receiptWritableBarcode.test(code);
    document.getElementById('receiptNewGoodsStart').disabled=!supported;
    document.getElementById('receiptUnknownAttach').disabled=!supported;
    openReceiptScanChoice();
    if(!supported)document.getElementById('receiptScanError').textContent='Для запису потрібен штрихкод до 30 дозволених символів.';
}

async function openReceiptNewGoods() {
    if(!receiptScanActive() || !['unknown','create'].includes(receiptScanStep?.mode) || receiptScanStep.busy ||
        !receiptWritableBarcode.test(receiptScanStep.code))return;
    const step=receiptScanStep,flow=receiptScanFlow;
    const form=document.getElementById('receiptNewGoodsForm');
    const fields=form.querySelector('fieldset');
    const error=document.getElementById('receiptScanError');
    const retry=document.getElementById('receiptNewGoodsRetry');
    if(step.mode==='unknown'){
        step.mode='create';
        // getRandomValues is also available on deployments served over local HTTP.
        const bytes=crypto.getRandomValues(new Uint8Array(16));
        bytes[6]=(bytes[6]&15)|64;
        bytes[8]=(bytes[8]&63)|128;
        step.requestId=Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5');
        form.reset();
        form.elements.barcode.value=step.code;
        document.getElementById('receiptScanTitle').textContent='Створити новий товар';
        document.getElementById('receiptScanDescription').textContent='';
        openReceiptScanChoice();
    }
    step.formRequest?.abort();
    const request=step.formRequest=new AbortController();
    fields.disabled=true;
    retry.hidden=true;
    error.textContent='Завантажуємо групи й одиниці виміру з 1С…';
    const active=()=>receiptScanStep===step && receiptScanFlow===flow && !request.signal.aborted && receiptScanActive();
    try {
        const data=await receiptResponse(await receiptRequest({action:receiptNewGoodsAction},flow.user,{signal:request.signal}));
        if(!active())return;
        if(!Array.isArray(data?.groups) || !Array.isArray(data.units) || !Array.isArray(data.fields))throw new Error('Оновіть HTTP-модуль 1С для створення товарів.');
        for(const [name,options] of [['group',data.groups],['unit',data.units]]){
            const select=form.elements[name];
            select.replaceChildren(new Option('Оберіть зі списку',''),...options.map(option=>new Option(option.name,option.id)));
            if(options.length===1)select.value=options[0].id;
        }
        const details=form.querySelector('[data-goods-extra]');
        details.replaceChildren();
        for(const field of data.fields){
            const label=document.createElement('label');
            const input=document.createElement(field.type==='select' ? 'select' : 'input');
            label.textContent=field.label;
            input.className='receipt-scan-input';
            input.dataset.goodsField=field.name;
            input.required=true;
            if(field.type==='select'){
                input.replaceChildren(new Option('Оберіть зі списку',''),...field.options.map(option=>new Option(option.name,option.id)));
                if(field.options.length===1)input.value=field.options[0].id;
                if(!field.options.length)throw new Error('Попросіть заповнити в 1С варіанти для поля «'+field.label+'».');
            }else{
                input.type=field.type;
                if(input.type==='number')input.step='any';
                else if(field.length>0)input.maxLength=field.length;
            }
            label.append(input);
            details.append(label);
        }
        if(Number.isInteger(data.name_length) && data.name_length>0)form.elements.name.maxLength=data.name_length;
        if(!data.groups.length || !data.units.length)throw new Error('У 1С потрібні доступні групи та одиниці виміру.');
        fields.disabled=false;
        error.textContent='';
        form.elements.name.focus();
    } catch(failure){
        if(!active())return;
        error.textContent=failure.message==='Failed to fetch' ? 'Немає зв’язку з 1С.' : failure.message;
        retry.hidden=false;
    }
}

async function submitReceiptNewGoods(event) {
    event.preventDefault();
    const step=receiptScanStep,flow=receiptScanFlow,form=event.currentTarget;
    if(step?.mode!=='create' || step.busy || !receiptScanActive())return;
    const fields=form.querySelector('fieldset');
    const error=document.getElementById('receiptScanError');
    if(fields.disabled || !form.reportValidity())return;
    if(!navigator.onLine){error.textContent='Для створення товару потрібен зв’язок із 1С.';return;}
    const name=form.elements.name.value.trim();
    if(!name){error.textContent='Введіть назву товару.';return;}
    const extra=Object.fromEntries(Array.from(form.querySelectorAll('[data-goods-field]'),field=>[
        field.dataset.goodsField,field.type==='number' ? field.valueAsNumber : field.value.trim()
    ]));
    const body=JSON.stringify({request_id:step.requestId,barcode:step.code,name,group:form.elements.group.value,unit:form.elements.unit.value,extra});
    const active=()=>receiptScanStep===step && receiptScanFlow===flow && receiptScanActive();
    step.busy=true;
    fields.disabled=true;
    error.textContent='Зберігаємо товар у 1С…';
    try {
        const data=await receiptResponse(await receiptRequest({action:receiptNewGoodsAction},flow.user,{
            method:'POST',headers:{'Content-Type':'application/json'},body
        }));
        if(data?.ok!==true || data.item?.id!==step.requestId || data.item.barcode!==step.code || !data.item.code)
            throw new Error('1С не підтвердила створення товару. Повторіть збереження.');
        if(currentUser===flow.user){
            const item=normalizeGoods(data.item);
            const index=goodsData.findIndex(product=>product.id===item.id || product.code===item.code);
            if(index===-1)goodsData.push(item);
            else goodsData[index]=item;
            goodsIndexBuilt=false;
            loadGoodsData({silent:true}).catch(()=>{});
        }
        if(!active())return;
        step.busy=false;
        closeReceiptScanChoice();
        showToast('Товар створено в каталозі. Для приймання потрібен рядок у накладній.');
    } catch(failure){
        if(active())error.textContent=failure.message==='Failed to fetch' ? 'Немає зв’язку з 1С. Повторіть збереження після підключення.' : failure.message;
    } finally {
        step.busy=false;
        if(active())fields.disabled=false;
    }
}
