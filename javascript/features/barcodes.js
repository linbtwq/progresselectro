// список читаем из 1с, чтобы редактировать конкретную единицу измерения
async function copyGoodsBarcode(code, dialog) {
    try {
        if(navigator.clipboard?.writeText) {await navigator.clipboard.writeText(code);return;}
    } catch {}
    const previous=document.activeElement;
    const field=document.createElement('textarea');field.value=code;field.readOnly=true;
    field.style.cssText='position:fixed;opacity:0;pointer-events:none';
    dialog.append(field);field.focus();field.select();
    try {if(!document.execCommand('copy'))throw new Error('Не вдалося скопіювати. Виділіть код і скопіюйте вручну.');}
    finally {field.remove();if(previous?.isConnected)previous.focus({preventScroll:true});}
}

function initGoodsBarcodes(dialog, item, user, options = {}) {
    const section = dialog.querySelector('.goods-barcodes');
    const list = section.querySelector('.goods-barcode-list');
    const form = section.querySelector('form');
    const input = form.querySelector('input');
    const save = form.querySelector('button[type="submit"]');
    const cancel = form.querySelector('[data-barcode-cancel]');
    const status = section.querySelector('[role="status"]');
    const add=section.querySelector('[data-barcode-add]');
    const readonly=options.readonly===true;
    if(readonly){form.hidden=true;if(add)add.hidden=true;}
    let selected = null;
    let records = (item.barcodes?.length ? item.barcodes : [item.barcode]).filter(Boolean).map(barcode => ({barcode}));
    const active = () => dialog.open && currentUser === user;
    const render = () => {
        list.replaceChildren();
        for (const record of records) {
            const row = document.createElement('li');
            const code = document.createElement('span');
            code.textContent = record.barcode;
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'barcode-edit';
            edit.textContent = 'Змінити';
            edit.hidden = readonly;
            edit.disabled = !record.id || save.disabled;
            edit.addEventListener('click', () => {
                if (readonly || save.disabled) return;
                selected = record;
                form.hidden=false;
                input.value = record.barcode;
                save.textContent = 'Зберегти зміну';
                cancel.hidden = false;
                input.focus();
            });
            const copy=document.createElement('button');copy.type='button';copy.className='barcode-copy';copy.textContent='Копіювати';
            copy.ariaLabel='Копіювати штрихкод '+record.barcode;
            copy.addEventListener('click',async()=>{
                try {await copyGoodsBarcode(record.barcode,dialog);if(active())status.textContent='Штрихкод скопійовано';}
                catch(error){if(active())status.textContent=error.message || 'Не вдалося скопіювати штрихкод';}
            });
            row.append(code, edit, copy);
            list.append(row);
        }
    };
    const reset = () => {
        selected = null;
        input.value = '';
        save.textContent = 'Додати штрихкод';
        cancel.hidden = true;
        form.hidden=true;
    };
    cancel.addEventListener('click', reset);
    add?.addEventListener('click',()=>{if(readonly || save.disabled)return;reset();form.hidden=false;cancel.hidden=false;input.focus();});
    const read = async () => {
        save.disabled = true;
        status.textContent = 'Завантажуємо штрихкоди…';
        try {
            const response = await fetchWithTimeout(apiBase + '/goods?barcodes=' + encodeURIComponent(item.code), {headers:{'X-User-Code':user.id}, cache:'no-store'});
            if (!response.ok) throw new Error('load');
            const data = await response.json();
            if (!active()) return;
            if (!Array.isArray(data.barcodes)) throw new Error('format');
            records = data.barcodes;
            save.disabled = false;
            if(add)add.disabled=false;
            render();
            options.onChange?.(records,{source:'read'});
            status.textContent = records.length ? '' : 'Штрихкодів поки немає';
            return !readonly;
        } catch {
            if (active()) status.textContent = 'Для редагування потрібен зв’язок із 1С. Закрийте й відкрийте картку, щоб повторити.';
        }
    };
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (readonly || save.disabled || !active()) return;
        const barcode = input.value.trim();
        if (!/^[0-9A-Za-z .$/+%_-]{1,30}$/.test(barcode)) {
            status.textContent = 'Введіть штрихкод до 30 символів латиницею або цифрами';
            return;
        }
        if (selected && !window.confirm('Замінити штрихкод ' + selected.barcode + ' на ' + barcode + '?')) return;
        save.disabled = true;
        input.disabled = true;
        cancel.disabled = true;
        if(add)add.disabled=true;
        status.textContent = 'Зберігаємо в 1С…';
        try {
            const response = await fetchWithTimeout(apiBase + '/goods?action=barcode', {
                method:'POST', headers:{'Content-Type':'application/json','X-User-Code':user.id},
                body:JSON.stringify({code:item.code, barcode, id:selected?.id || '', previous:selected?.barcode || '',...(!selected ? options.addContext : {})})
            }, APP_CONFIG.sendTimeoutMs);
            const data = await response.json();
            if (!response.ok || data.ok !== true || !Array.isArray(data.barcodes) || !data.barcodes.some(record=>record.barcode===barcode)) throw new Error(data.error || 'Не вдалося записати штрихкод у 1С');
            if (currentUser !== user) return;
            const previous=selected?.barcode || '';
            records = data.barcodes;
            const codes = records.map(record => record.barcode);
            for (const product of [...goodsData, ..._goodsResults, item]) {
                if (product.code === item.code) { product.barcodes = codes; product.barcode = codes[0] || ''; }
            }
            goodsIndexBuilt = false;
            options.onChange?.(records,{source:'save',previous,barcode,scanCode:data.scan_code});
            if(active()) {
                save.disabled=false;
                render();
                reset();
                status.textContent = 'Збережено в 1С';
            }
            try { await localDB.saveGoodsBarcodes(user.id, item.code, codes); }
            catch { if (active()) status.textContent = 'Збережено в 1С. Локальний кеш оновиться після синхронізації.'; }
        } catch (error) {
            if (active()) status.textContent = error.message === 'Failed to fetch' ? 'Немає зв’язку з 1С. Перевірте штрихкоди повторним відкриттям картки.' : error.message;
        } finally {
            if (active()) { save.disabled = false; input.disabled = false; cancel.disabled = false; }
            if(active() && add)add.disabled=false;
        }
    });
    render();
    return read();
}
