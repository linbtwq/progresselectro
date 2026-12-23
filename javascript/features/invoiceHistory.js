// возвращает ключ локальной истории для выбранного пользователя
function invoiceHistoryKey(user = currentUser) { return user ? 'invoiceHistory:' + user.id : null; }

// читает последние сто подтвержденных сервером документов текущего пользователя
function readInvoiceHistory(user = currentUser) {
    const key = invoiceHistoryKey(user);
    const saved = key ? readJsonSafe(key, []) : [];
    return Array.isArray(saved) ? saved.filter(item => item && typeof item.requestId === 'string' && Array.isArray(item.items)).slice(0, 100) : [];
}

// сохраняет подтвержденный результат и объединяет повторный ответ по идентификатору запроса
// сохраняем ответ 1с в истории сотрудника на этом устройстве
function saveInvoiceHistory(user, payload, response, conductError) {
    const key = invoiceHistoryKey(user);
    if (!key) return;
    const list = readInvoiceHistory(user);
    const previous = list.find(item => item.requestId === payload.request_id);
    const number = String(response?.doc_number || previous?.number || '');
    const serverSum = response?.sum;
    const calculated = payload.items.reduce((sum, item) => sum + item.qty * item.price, 0);
    // повторный ответ сервиса содержит пустой номер и нулевую сумму: сохраняем уже известные данные
    const total = previous && !response?.doc_number ? previous.total
        : serverSum != null && Number.isFinite(Number(serverSum)) ? Number(serverSum) : calculated;
    const record = { requestId:payload.request_id, number, documentType:response?.document_type || previous?.documentType,
        date:String(response?.doc_date || previous?.date || ''),
        organization:String(response?.organization || previous?.organization || ''),
        store:String(response?.store || previous?.store || ''),
        savedAt:previous?.savedAt || Date.now(), total, error:String(conductError || previous?.error || ''),
        items:payload.items.map(item => ({code:item.code, name:item.name, qty:item.qty, price:item.price, variant:item.variant || item.source?.variant,
            source:item.source, organization:item.organization,store:item.store})) };
    try { localStorage.setItem(key, JSON.stringify([record, ...list.filter(item => item.requestId !== record.requestId)].slice(0, 100))); }
    catch (e) { showToast('Документ створено, але історію не вдалося зберегти на пристрої', true); }
}

function openInvoiceHistory() {
    if (!currentUser || shipmentSending || shipmentReviewPending) return;
    const query = document.getElementById('historySearch')?.value?.trim().toLowerCase() || '';
    const from = document.getElementById('historyFrom')?.value || '';
    const to = document.getElementById('historyTo')?.value || '';
    const list = readInvoiceHistory().filter(record => {
        const date = historyRecordDay(record);
        const text = [record.number,...record.items.flatMap(item => [item.name,item.code])].join(' ').toLowerCase();
        return (!query || text.includes(query)) && (!from || (date && date >= from)) && (!to || (date && date <= to));
    });
    const body = document.getElementById('invoiceHistoryBody');
    body.innerHTML = list.length ? list.map(record => `<article class="invoice-card">
        <div class="invoice-heading"><strong>${record.number ? (record.documentType === 'customer_order' ? 'Замовлення № ' : 'Накладна № ') + escapeHtml(record.number) : 'Документ без номера'}</strong><b>${money(record.total)} ₴</b></div>
        <p class="history-note">${escapeHtml(formatInvoiceDate(record.date, record.savedAt))}</p>
        ${record.organization ? `<p class="history-note">${escapeHtml([record.organization, record.store].filter(Boolean).join(' · '))}</p>` : ''}
        <span class="invoice-status ${record.error ? 'warning' : ''}">${record.error ? 'Потребує перевірки' : record.documentType === 'customer_order' ? 'Створено' : record.number ? 'Проведено' : 'Підтверджено сервером'}</span>
        ${record.error ? `<p class="invoice-error">${escapeHtml(record.error)}</p>` : ''}
        <details><summary>Надісланий склад · ${record.items.length} поз.</summary><ul>${record.items.map(item => `<li><span>${escapeHtml([item.name, item.variant].filter(Boolean).join(" · "))}<small>${escapeHtml(item.code)}</small></span><b>${fmt(item.qty)} × ${money(item.price)} ₴</b></li>`).join('')}</ul></details>
        <div class="workspace-actions"><button type="button" data-history-repeat="${escapeHtml(record.requestId)}">Повторити</button><button type="button" data-history-share="${escapeHtml(record.requestId)}">Поділитися списком</button></div>
    </article>`).join('') : emptyStateHtml('Тут з’являться документи, створені з цього пристрою', '24px 12px', 'history');
    selectWorkspacePage('invoiceHistoryPage');
}

function historyRecordDay(record) {
    const date = String(record.date || '');
    if (/^\d{4}-\d{2}-\d{2}/.test(date)) return date.slice(0,10);
    const fallback = new Date(record.savedAt);
    return Number.isFinite(fallback.getTime()) ? [fallback.getFullYear(),String(fallback.getMonth()+1).padStart(2,'0'),String(fallback.getDate()).padStart(2,'0')].join('-') : '';
}

async function repeatHistoryOrder(record) {
    if (!record || !currentUser || shipmentSending || shipmentReviewPending) return;
    if (pendingShipment()) return showToast('Спочатку перевірте результат попереднього відправлення.',true);
    if (readShipmentDraftItems().length) return showToast('Спочатку завершіть поточне замовлення. Воно залишилось збереженим.',true);
    if (!navigator.onLine) return showToast('Для повтору потрібно перевірити ціни та залишки в 1С',true);
    const user=currentUser, positions=[], problems=[];
    const codes=[...new Set(record.items.map(item=>item.code))];
    const fresh=new Map();
    for (let offset=0; offset<codes.length; offset+=60) {
        const response=await fetchWithTimeout(apiBase+'/goods?price_codes='+encodeURIComponent(codes.slice(offset,offset+60).join(',')),{cache:'no-store',headers:{'X-User-Code':user.id}});
        if (!response.ok) throw new Error('Не вдалося перевірити залишки');
        const data=await response.json();
        if (!Array.isArray(data.prices)) throw new Error('Оновіть HTTP-модуль 1С');
        for (const item of data.prices) fresh.set(item.code,item);
    }
    if (currentUser !== user) return;
    for (const item of record.items) {
        const locations=(fresh.get(item.code)?.stock_locations || []).filter(isOrderableStock).filter(location =>
            item.source ? sameShipmentSource(location,item.source) && (location.variant_id || '') === (item.source.variant_id || '') : !item.variant || location.variant === item.variant);
        const location=locations.length === 1 ? locations[0] : null;
        if (!location || item.qty > Number(location.quantity)) { problems.push(item.name + ': ' + (locations.length > 1 ? 'виберіть магазин у каталозі' : 'немає потрібного залишку')); continue; }
        positions.push({code:item.code,name:item.name,qty:item.qty,price:Number(location.price),maxQty:Number(location.quantity),source:location,organization:location.organization,store:location.store});
    }
    if (!positions.length) {
        await showConfirmDialog({title:'Замовлення не можна повторити',message:'Виберіть товари в каталозі.',details:problems,okText:'Зрозуміло',cancelText:'Закрити'}); return;
    }
    const confirmed=await showConfirmDialog({title:'Повторити замовлення?',message:(problems.length ? 'Не буде додано: '+problems.join('; ')+'. ' : '')+'Ціни та залишки перевірено. В 1С нічого не надсилається — відкриється замовлення для редагування.',
        details:problems.length ? ['Не буде додано:',...problems] : [],receiptItems:positions,receiptTotal:shipmentTotal(positions),okText:'Створити чернетку',cancelText:'Скасувати'});
    if (!confirmed || currentUser !== user || shipmentSending || shipmentReviewPending) return;
    if (pendingShipment() || readShipmentDraftItems().length) return showToast('Поточне замовлення вже змінено. Повтор не замінив його.',true);
    localStorage.setItem(shipmentDraftKey(),JSON.stringify({requestId:newRequestId(),items:positions,at:Date.now()}));
    openShipmentPage();
}

function initHistoryTools() {
    for (const id of ['historySearch','historyFrom','historyTo']) document.getElementById(id).addEventListener('input',openInvoiceHistory);
    document.getElementById('historyReset').addEventListener('click',()=>{ for (const id of ['historySearch','historyFrom','historyTo']) document.getElementById(id).value=''; openInvoiceHistory(); });
    let pending=false;
    document.getElementById('invoiceHistoryBody').addEventListener('click',async event=>{
        const button=event.target.closest('[data-history-repeat], [data-history-share]');
        if (!button || pending) return;
        const record=readInvoiceHistory().find(item=>item.requestId === (button.dataset.historyRepeat || button.dataset.historyShare));
        if (!record) return;
        pending=true; button.disabled=true;
        try {
            if (button.dataset.historyRepeat) await repeatHistoryOrder(record);
            else await shareWorkspaceFile('ProgresElectro-order.txt',['Замовлення '+record.number,...record.items.map(item=>item.name+' · '+fmt(item.qty)+' × '+money(item.price)+' ₴'), 'Разом: '+money(record.total)+' ₴'].join('\n'));
        } catch(error) { if (error.name !== 'AbortError') showToast(error.message || 'Не вдалося виконати дію',true); }
        finally { pending=false; button.disabled=false; }
    });
}

// формирует проверочный список из снимка позиций перед отправкой
function shipmentReviewDetails(items) {
    return items.map(item => `${item.name} · ${fmt(item.qty)} × ${money(item.price)} ₴ = ${money(item.qty * item.price)} ₴`);
}

// передает визуальному результату только подтвержденные сервером поля документа
function shipmentDocumentResult(response, items, error) {
    const serverTotal = response?.sum;
    return {number:String(response?.doc_number || ''), documentType:response?.document_type, date:String(response?.doc_date || ''), count:items.length,
        total:serverTotal != null && Number.isFinite(Number(serverTotal)) ? Number(serverTotal) : items.reduce((sum,item)=>sum+item.qty*item.price,0),
        error:String(error || '')};
}
