let _shipmentLoadSeq = 0;
let _shipmentOrganizationSeq = 0;
let shipmentSending = false;
let shipmentRequestId = null;
let shipmentItems = [];
let shipmentReviewPending = false;

function resetShipmentPage() {
    ++_shipmentLoadSeq;
    closeQuantityKeyboard(false);
    shipmentItems = [];
    shipmentRequestId = null;
    shipmentSending = false;
}

function initShipmentPage() {
    const grid = document.getElementById('shipmentGrid');
    document.getElementById('shipmentAddBtn').addEventListener('click', () => {
        if (!shipmentSending && !shipmentReviewPending) openCatalogPage(true);
    });
    grid.addEventListener('click', event => {
        if (shipmentSending || shipmentReviewPending) return;
        if (pendingShipment()) return showToast('Спочатку перевірте результат попереднього відправлення.',true);
        const input = event.target.closest('.qty-input');
        if (input) return openQuantityKeyboard(input);
        const button = event.target.closest('.qty-btn');
        if (!button) return;
        const row = button.closest('[data-shipment-row]');
        const item = shipmentItems[Number(row.dataset.idx)];
        item.qty = Math.min(item.maxQty, Math.max(0, Number((item.qty + Number(button.dataset.step)).toFixed(3))));
        row.querySelector('.qty-input').value = item.qty;
        updateShipmentRow(row, Number(row.dataset.idx));
    });
    grid.addEventListener('keydown', event => {
        if (shipmentSending || shipmentReviewPending || !event.target.matches('.qty-input') || !['Enter', ' '].includes(event.key)) return;
        event.preventDefault();
        if (pendingShipment()) return showToast('Спочатку перевірте результат попереднього відправлення.',true);
        openQuantityKeyboard(event.target);
    });
}

function openShipmentPage() {
    if (!currentUser || shipmentSending || shipmentReviewPending) return;
    shipmentRequestId = newRequestId();
    restoreShipmentDraft();
    refreshShipmentRows();
    selectWorkspacePage('shipmentPage');
    loadShipmentOrganization();
}

async function loadShipmentOrganization() {
    const label = document.getElementById('shipmentOrganization');
    if (!label) return;
    const user = currentUser;
    const sequence = ++_shipmentOrganizationSeq;
    label.textContent = 'Завантажуємо організацію з 1С…';
    const selected = shipmentItems[0];
    if (selected && shipmentItems.some(item => !sameShipmentSource(item.source, selected.source))) {
        label.textContent = '';
        return;
    }
    if (selected?.organization) {
        label.textContent = '';
        return;
    }
    if (!navigator.onLine) {
        label.textContent = '';
        return;
    }
    let organization, store;
    try {
        ({organization, store} = await remoteSearchGoods('', undefined, false, 'customer-order'));
    } catch {
        // Сервер може бути недоступним або ще не повертає організацію.
    }
    if (currentUser !== user || sequence !== _shipmentOrganizationSeq) return;
    for (const item of shipmentItems) {
        if (!item.source && !item.organization && organization) { item.organization = organization; item.store = store; }
    }
    if (shipmentItems.length && organization) refreshShipmentRows();
    label.textContent = !shipmentItems.length && store ? 'Магазин: ' + store : '';
}

// собираем позиции по источнику для проверки остатков в 1с
function shipmentGroups() {
    const groups = [];
    for (const position of shipmentItems) {
        if (position.qty <= 0) continue;
        let group = groups.find(entry => sameShipmentSource(entry.source, position.source));
        if (!group) {
            group = {source: position.source, store: position.store, items: []};
            groups.push(group);
        } else if (!group.source && position.source) {
            group.source = position.source;
        }
        group.items.push({
            code: position.code, name: position.name, price: position.price, qty: position.qty,
            ...(position.source?.variant_id ? {variant_id: position.source.variant_id, variant: position.source.variant} : {})
        });
    }
    return groups;
}

function shipmentTotal(items) {
    return items.reduce((sum, item) => sum + Math.round(item.qty * item.price * 100), 0) / 100;
}

function refreshShipmentRows() {
    const renderRow = (item, index) => `
        <article class="order-item" data-shipment-row data-idx="${index}">
            <div class="order-product-photo" aria-hidden="true">${goodsPhotoHtml(item.code)}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm0 10 9-5m-9 5L3 7m9 5v10"/></svg></div>
            <div class="order-product">
                <strong>${escapeHtml(item.name)}</strong>
                <span class="goods-code">${escapeHtml(item.code)}</span>
                ${item.store || item.source?.store ? `<small class="order-source">Магазин: ${escapeHtml(item.store || item.source.store)}</small>` : ''}
                ${item.source?.variant ? `<small class="order-source">${escapeHtml(item.source.variant)}</small>` : ""}
                <div class="order-line">
                    <div class="qty" role="group" aria-label="Кількість">
                        <button type="button" class="qty-btn" data-step="-1" aria-label="Зменшити кількість">−</button>
                        <input type="text" class="qty-input" value="${item.qty}" readonly inputmode="none" aria-label="Кількість товару" aria-haspopup="dialog">
                        <button type="button" class="qty-btn" data-step="1" aria-label="Збільшити кількість">+</button>
                    </div>
                    <b class="row-total">${money(item.qty * item.price)} ₴</b>
                </div>
            </div>
        </article>`;
    document.getElementById('shipmentGrid').innerHTML = shipmentItems.map(renderRow).join('');
    updateShipmentSummary();
}

function updateShipmentRow(row, index) {
    const item = shipmentItems[index];
    if (!item.qty) {
        shipmentItems.splice(index, 1);
        refreshShipmentRows();
        const grid = document.getElementById('shipmentGrid');
        const rows = grid.querySelectorAll('[data-shipment-row]');
        const next = rows[Math.min(index, rows.length - 1)];
        (next?.querySelector('.qty-input') || document.getElementById('shipmentAddBtn')).focus();
        return;
    }
    row.querySelector('.row-total').textContent = `${money(item.qty * item.price)} ₴`;
    updateShipmentSummary();
}

function updateShipmentSummary() {
    const count = shipmentItems.length;
    const total = shipmentTotal(shipmentItems);
    const documents = document.getElementById('shipmentDocuments');
    const pending = pendingShipment();
    const organizations = new Set(shipmentItems.map(item => item.source?.organization_id).filter(Boolean));
    documents.textContent = pending ? 'Очікуємо підтвердження 1С. Повторне відправлення перевірить те саме замовлення.' :
        organizations.size > 1 ? 'Для одного замовлення виберіть товари однієї організації.' : '';
    documents.hidden = !pending && organizations.size <= 1;
    const countLabel = document.getElementById('shipmentCount');
    const plural = new Intl.PluralRules('uk').select(count);
    const unit = {one: 'позиція', few: 'позиції', many: 'позицій'};
    countLabel.textContent = `${count} ${unit[plural] || 'позиції'}`;
    countLabel.hidden = !count;
    document.getElementById('shipmentStart').hidden = Boolean(count);
    document.getElementById('shipmentGrid').hidden = !count;
    document.getElementById('shipmentFooter').hidden = !count && !pending;
    document.getElementById('shipmentSummary').innerHTML = `<span>Разом</span><b>${money(total)} ₴</b>`;
    const submit=document.getElementById('shipmentSendBtn');
    submit.disabled = shipmentSending || (!pending && (!count || organizations.size > 1));
    if (!shipmentSending) submit.textContent = pending ? 'Повторити відправлення' : 'Оформити замовлення';
    saveShipmentDraft();
}

async function submitShipment() {
    if (!currentUser || shipmentSending || shipmentReviewPending) return;
    closeQuantityKeyboard();

    const reviewUser = currentUser;
    const pending = pendingShipment(reviewUser);
    const groups = shipmentGroups();
    const items = pending?.reviewItems || groups.flatMap(group => group.items.map(item => ({
        ...item, name: [item.name, item.variant, group.store].filter(Boolean).join(' · ')
    })));
    if (!items.length) return showToast('Додайте хоча б одну позицію', true);
    if (!navigator.onLine) return showToast('Немає мережі. Чернетку збережено.', true);

    const reviewSeq = _shipmentLoadSeq;
    const overlay = document.getElementById('shipmentPage');
    const total = shipmentTotal(items);
    // блокируем экран заказа, пока открыто окно проверки
    shipmentReviewPending = true;
    overlay.inert = true;
    let confirmed = false;
    try {
        confirmed = await showConfirmDialog({title:pending ? 'Повторити відправлення?' : 'Перевірте замовлення',
            message: pending ? 'Перевіримо попереднє відправлення з цими самими позиціями.' : 'Документів у 1С: 1 · Позицій: ' + items.length,
            receiptItems: items,
            receiptTotal: total, okText:'Відправити в 1С', cancelText:'Редагувати'});
    } finally { shipmentReviewPending = false; overlay.inert = false; }
    if (!confirmed && currentUser === reviewUser) document.getElementById('shipmentSendBtn')?.focus?.();
    if (!confirmed || currentUser !== reviewUser || _shipmentLoadSeq !== reviewSeq) return;
    if (!navigator.onLine) return showToast('Немає мережі. Чернетку збережено.', true);

    const orderGroups = groups.map(({source, items}) => ({
        items,
        ...(source ? {source: {organization_id: source.organization_id, store_id: source.store_id}} : {})
    }));
    const payload = pending?.payload || {
        point_id: '0',
        technician_id: reviewUser.id,
        request_id: /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(shipmentRequestId || '') ? shipmentRequestId : newRequestId(),
        order_sources: orderGroups
    };

    const btn = document.getElementById('shipmentSendBtn');
    const historyItems = pending?.historyItems || shipmentItems.filter(item => item.qty > 0).map(item => ({...item,source:item.source ? {...item.source} : undefined}));

    const sendingUser = currentUser;
    const draftKey = shipmentDraftKey();
    const operationKey=shipmentOperationKey(sendingUser);
    shipmentSending = true;
    btn.disabled = true;
    btn.textContent = 'Перевіряємо 1С…';

    const clearOperation=()=>{
        if(pendingShipment(sendingUser)?.payload.request_id!==payload.request_id)return false;
        localStorage.removeItem(operationKey);
        return true;
    };
    try {
        const response=await fetchWithTimeout(apiBase+'/customer-order?order_request_schema=1',{
            cache:'no-store',headers:{'X-User-Code':sendingUser.id}
        });
        if(!response.ok)throw new Error('Не вдалося перевірити готовність 1С приймати замовлення.');
        if((await response.json())?.order_request_schema!==1)throw new Error('Оновіть HTTP-модуль 1С для безпечного повтору замовлення. Чернетку збережено.');
        if(currentUser!==sendingUser || _shipmentLoadSeq!==reviewSeq)return;
        const currentOperation=pendingShipment(sendingUser);
        if(currentOperation?.payload.request_id!==pending?.payload.request_id){
            showToast('Стан відправлення змінився. Перевірте поточне замовлення.',true);
            return;
        }
        if(!pending)localStorage.setItem(operationKey,JSON.stringify({payload,reviewItems:items,historyItems}));
        const validDocument = document => document?.ok === true && document.document_type === 'customer_order' &&
            document.request_id === payload.request_id && Boolean(document.doc_number);
        btn.disabled = false;
        btn.textContent = pending ? 'Повторити відправлення' : 'Оформити замовлення';
        await submitDocument({
            endpoint: 'customer-order',
            validateResponse: validDocument,
            payload, btn,
            successText: '',
            errorPrefix: 'Не вдалося додати',
            onRejected: clearOperation,
            onSuccess: (response, conductError) => {
                saveInvoiceHistory(sendingUser, {request_id: payload.request_id, items:historyItems}, response, conductError);
                if(pendingShipment(sendingUser)?.payload.request_id!==payload.request_id)return;
                // Keep the confirmed operation until the draft is gone so that a reload can only retry the same order.
                try { localStorage.removeItem(draftKey); clearOperation(); }
                catch {
                    if(currentUser===sendingUser)showToast('1С підтвердила замовлення, але чернетку не вдалося очистити. Повтор перевірить той самий документ.',true);
                    return;
                }
                if (currentUser !== sendingUser) return;
                shipmentItems = [];
                shipmentRequestId = newRequestId();
                refreshShipmentRows();
                loadShipmentOrganization();
                showConfirmDialog({title: conductError ? 'Замовлення створено з помилкою' : 'Замовлення створено',
                    message: conductError ? 'Перевірте замовлення в 1С перед повторною відправкою.' : 'Сервер підтвердив створення замовлення.',
                    documentResult: shipmentDocumentResult(response, items, conductError), okText: 'Зрозуміло', cancelText: 'Закрити'});
            }
        });
    } catch (error) {
        if(currentUser===sendingUser)showToast(error.message || 'Не вдалося підготувати відправлення замовлення.',true);
    } finally {
        if (currentUser === sendingUser && _shipmentLoadSeq===reviewSeq) {
            shipmentSending = false;
            updateShipmentSummary();
        }
    }
}
