function goodsStockHtml(item) {
    const stock = item.stock != null ? Number(item.stock) : null;
    let stockHtml = '';
    // остатки показываются без неподтвержденных единиц измерения или порога малого запаса
    if (Array.isArray(item.stockLocations)) {
        const locations = item.stockLocations;
        const total = totalStockQuantity(locations);
        const orderable = totalStockQuantity(locations.filter(isOrderableStock));
        if (locations.some(isOrderableStock)) {
            stockHtml = `<span class="goods-stock ok">${orderable < total ? 'Всього ' + fmt(total) + ' · До замовлення ' + fmt(orderable) : 'В наявності: ' + fmt(total)}</span>`;
        } else if (total > 0) {
            stockHtml = `<span class="goods-stock warning">Залишок є в 1С: ${fmt(total)}</span>`;
        } else {
            stockHtml = '<span class="goods-stock zero">Немає в наявності</span>';
        }
    } else if (stock !== null && Number.isFinite(stock)) {
        const state = stock > 0 ? 'ok' : stock < 0 ? 'warning' : 'zero';
        const label = stock > 0 ? 'В наявності: ' + fmt(stock) : stock < 0 ? 'Недостача: ' + fmt(Math.abs(stock)) : 'Немає в наявності';
        stockHtml = `<span class="goods-stock ${state}">${label}</span>`;
    }

    return stockHtml;
}

// ============================================================
// javascript/features/goods-card.js
// ============================================================

// в заказ идут только доступные источники с остатком
function isOrderableStock(row) {
    const quantity = Number(row?.quantity);
    const price = Number(row?.price);
    return Boolean(row?.organization_id && row.store_id && (!row.variant || row.variant_id) &&
        Number.isFinite(quantity) && quantity > 0 && Number.isFinite(price) && price > 0);
}

function totalStockQuantity(locations) {
    return locations.reduce((total, row) => {
        const quantity = Number(row?.quantity);
        return Number.isFinite(quantity) && quantity > 0 ? total + quantity : total;
    }, 0);
}

// строит карточку с единой иерархией названия, цены и остатков
function goodsCardHtml(item, idx, query = '', ordered = 0, field = 'all') {
    const code = escapeHtml(item.code || '');
    const name = highlightText(item.name || '—', query);
    const price = Number(item.price) || 0;
    const id = escapeHtml(item.id || item.code || '');

    return `
        <button type="button" class="goods-card" aria-haspopup="dialog" data-rendered="1" data-id="${id}" data-code="${code}">
            <span class="goods-thumbnail" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm0 10 9-5m-9 5L3 7m9 5v10M7.5 4.5l9 5"/></svg>
                ${goodsPhotoHtml(item.code)}
            </span>
            <span class="goods-description">
                <span class="goods-title">${name}</span>
                <span class="goods-meta">${code ? `<span class="goods-code">${code}</span>` : ''}
                ${query ? `<span class="goods-match">${goodsMatchReason(item,query,field)}</span>` : ''}</span>
                ${goodsStockHtml(item)}
                <span class="goods-stock draft-quantity"${ordered ? '' : ' hidden'}>${ordered ? 'У замовленні: ' + fmt(ordered) : ''}</span>
            </span>
            <span class="price-val">${money(price)} ₴</span>
            <svg class="goods-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg>
        </button>
    `;
}

function goodsMatchReason(item,query,field='all') {
    if(field==='name')return 'Збіг у назві';
    if(field==='code')return 'Знайдено за кодом';
    if(field==='barcode')return 'Знайдено за штрихкодом';
    const text=String(query).trim().toLowerCase();
    if(String(item.code).toLowerCase().includes(text))return 'Знайдено за кодом';
    if([item.barcode,...(item.barcodes||[])].some(code=>String(code||'').toLowerCase().includes(text)))return 'Знайдено за штрихкодом';
    return 'Збіг у назві';
}

// создает место для фото и запрашивает файл при появлении карточки на экране
function goodsPhotoHtml(code) {
    return /^\d+$/.test(String(code || '')) ? `<img class="goods-photo" data-photo-code="${code}" alt="">` : '';
}

if (typeof IntersectionObserver === 'function' && typeof MutationObserver === 'function') {
    const photoObserver = new IntersectionObserver(entries => {
        for (const {target, isIntersecting} of entries) {
            if (!isIntersecting) continue;
            photoObserver.unobserve(target);
            const img = target.querySelector('[data-photo-code]');
            if (img) loadGoodsPhoto(img);
        }
    });
    new MutationObserver(records => {
        for (const record of records) {
            for (const node of record.addedNodes) {
                if (node.matches?.('[data-photo-code]')) photoObserver.observe(node.closest('.goods-card, .order-item, .goods-details-body') || node.parentElement);
                node.querySelectorAll?.('[data-photo-code]').forEach(img => photoObserver.observe(img.closest('.goods-card, .order-item, .goods-details-body') || img.parentElement));
            }
            for (const node of record.removedNodes) {
                if (node.matches?.('[data-photo-code]')) photoObserver.unobserve(node);
                node.querySelectorAll?.('[data-photo-code]').forEach(img => photoObserver.unobserve(img.closest('.goods-card, .order-item, .goods-details-body') || img.parentElement));
            }
        }
    }).observe(document.body, {childList: true, subtree: true});
}

// загружает фото с кодом сотрудника в заголовке запроса
const photoRequests = new Map();
const photoRevisions = new Map();
let activePhotoDownloads = 0;
const waitingPhotoDownloads = [];
async function withPhotoDownloadSlot(work) {
    if (activePhotoDownloads >= 2) await new Promise(resolve => waitingPhotoDownloads.push(resolve));
    else activePhotoDownloads++;
    try { return await work(); }
    finally { const next = waitingPhotoDownloads.shift(); if (next) next(); else activePhotoDownloads--; }
}

async function readFreshGoodsPhoto(code, user, key) {
    if (photoRequests.has(key)) return photoRequests.get(key);
    const revision = photoRevisions.get(key) || 0;
    const request = withPhotoDownloadSlot(async () => {
        if (currentUser !== user) return undefined;
        const response = await fetchWithTimeout(apiBase + '/goods?photo=' + encodeURIComponent(code), {
            cache:'no-store', headers:{'X-User-Code':user.id}
        });
        if (!response.ok && response.status !== 404) throw new Error('photo');
        let blob = null;
        if (response.ok) {
            if (!/^image\/(jpeg|png|gif)\b/i.test(response.headers.get('Content-Type') || '')) throw new Error('photo');
            blob = await response.blob();
            if (blob.size > 1024 * 1024) throw new Error('photo size');
        }
        if (currentUser !== user || revision !== (photoRevisions.get(key) || 0)) return undefined;
        await localDB.save(key, blob);
        await localDB.save('own:' + key, null);
        await localDB.save(key + ':checked', Date.now());
        return blob;
    });
    photoRequests.set(key, request);
    try { return await request; } finally { if (photoRequests.get(key) === request) photoRequests.delete(key); }
}

async function loadGoodsPhoto(img) {
    if (!currentUser || !img.isConnected) return;
    let originalSrc = img.getAttribute('src');
    try {
        const user = currentUser;
        const key = 'catalogPhoto:' + user.id + ':' + img.dataset.photoCode;
        let blob = await localDB.load('own:' + key).catch(() => null);
        if (!blob) blob = await localDB.load(key).catch(() => null);
        if (currentUser !== user || !img.isConnected || img.getAttribute('src') !== originalSrc) return;
        if (blob) { showGoodsPhoto(img, blob); originalSrc = img.getAttribute('src'); }
        const checked = await localDB.load(key + ':checked').catch(() => 0);
        if (!navigator.onLine || Date.now() - Number(checked || 0) < 300000) return;
        blob = await readFreshGoodsPhoto(img.dataset.photoCode, user, key);
        if (blob === undefined || currentUser !== user || !img.isConnected || img.getAttribute('src') !== originalSrc) return;
        if (blob) showGoodsPhoto(img, blob);
        else { if (img.dataset.photoUrl) URL.revokeObjectURL(img.dataset.photoUrl); delete img.dataset.photoUrl; img.removeAttribute('src'); }
    } catch {}
}

function showGoodsPhoto(img, blob) {
    if (img.dataset.photoUrl) URL.revokeObjectURL(img.dataset.photoUrl);
    const src = URL.createObjectURL(blob);
    img.dataset.photoUrl = src;
    img.onload = img.onerror = () => {
        if (img.naturalWidth) img.classList.add('loaded');
        URL.revokeObjectURL(src);
        delete img.dataset.photoUrl;
    };
    img.src = src;
}

// отправляем фото в 1с, локальную копию обновляем после подтверждения
async function uploadGoodsPhoto(file, code, user) {
    if (!file || currentUser !== user) return;
    if (!navigator.onLine) {
        showToast('Для завантаження фото потрібен зв’язок із 1С', true);
        return;
    }
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type) || file.size > 15 * 1024 * 1024) {
        showToast('Виберіть JPG, PNG, WebP або GIF до 15 МБ', true);
        return;
    }
    try {
        const bitmap = await createImageBitmap(file);
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        try {
            const context = canvas.getContext('2d');
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        }
        finally { bitmap.close(); }
        const format = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
        let photo;
        // уменьшаем изображение, если png после перекодирования не проходит лимит 1с
        while (true) {
            photo = await new Promise(resolve => canvas.toBlob(resolve, format, 0.85));
            if (!photo || photo.type !== format) throw new Error('photo');
            if (photo.size <= 1024 * 1024) break;
            const smaller = document.createElement('canvas');
            smaller.width = Math.max(1, Math.floor(canvas.width / 2));
            smaller.height = Math.max(1, Math.floor(canvas.height / 2));
            smaller.getContext('2d').drawImage(canvas, 0, 0, smaller.width, smaller.height);
            canvas.width = smaller.width;
            canvas.height = smaller.height;
            canvas.getContext('2d').drawImage(smaller, 0, 0);
        }
        if (currentUser !== user) return;
        const sendPhoto = async (replaceId = '') => {
            const url = new URL(apiBase + '/goods');
            url.searchParams.set('code', code);
            if (replaceId) url.searchParams.set('replace_photo_id', replaceId);
            if (window.Capacitor?.getPlatform() === 'android') {
                const reader = new FileReader();
                const data = await new Promise((resolve, reject) => {
                    reader.onload = () => resolve(reader.result.split(',')[1]);
                    reader.onerror = () => reject(reader.error);
                    reader.readAsDataURL(photo);
                });
                if (currentUser !== user) throw new Error('session');
                const {status, body} = await window.Capacitor.Plugins.GoodsPhoto.upload({
                    url: url.href, userCode: user.id, contentType: photo.type, data
                });
                return new Response(body, {status});
            }
            return fetchWithTimeout(url.href, {
                method: 'POST',
                headers: {'Content-Type': photo.type, 'X-User-Code': user.id},
                body: photo
            }, APP_CONFIG.sendTimeoutMs);
        };
        let response = await sendPhoto();
        if (currentUser !== user) return;
        if (response.status === 409) {
            const conflict = await response.json();
            if (currentUser !== user) return;
            if (typeof conflict?.photo_id !== 'string' || !conflict.photo_id) throw new Error('photo conflict');
            if (!window.confirm('У товару вже є фото в 1С. Замінити його новим?')) return;
            response = await sendPhoto(conflict.photo_id);
            if (currentUser !== user) return;
            if (response.status === 409) {
                showToast('Фото в 1С змінилося. Відкрийте картку й повторіть завантаження.', true);
                return;
            }
        }
        if (!response.ok || (await response.json())?.ok !== true) throw new Error('upload');
        const key = 'catalogPhoto:' + user.id + ':' + code;
        photoRevisions.set(key, (photoRevisions.get(key) || 0) + 1);
        await Promise.all([localDB.save(key, photo), localDB.save('own:' + key, null)]).catch(() => {});
        await localDB.save(key + ':checked', Date.now()).catch(() => {});
        if (currentUser !== user) return;
        for (const img of document.querySelectorAll('[data-photo-code]')) {
            if (img.dataset.photoCode === code) showGoodsPhoto(img, photo);
        }
        showToast('Фото збережено в 1С');
    } catch {
        if (currentUser === user) showToast('Не вдалося завантажити фото в 1С', true);
    }
}

// большую картинку открываем из того же кеша, без повторной загрузки из 1с
async function openGoodsPhotoPreview(code,parent,user,trigger) {
    if(currentUser!==user || !parent.open || parent.dataset.photoPreviewPending || document.querySelector('.goods-photo-preview[open]'))return;
    parent.dataset.photoPreviewPending='true';
    try {
        const key='catalogPhoto:'+user.id+':'+code;
        const photo=await localDB.load('own:'+key) || await localDB.load(key);
        if(!photo || currentUser!==user || !parent.open)return;
        const url=URL.createObjectURL(photo),preview=document.createElement('dialog');
        preview.className='goods-photo-preview';preview.setAttribute('aria-label','Фото товару');
        preview.innerHTML='<form method="dialog"><button type="submit" class="modal-close" aria-label="Закрити фото">×</button></form><img alt="">';
        preview.querySelector('img').src=url;
        const closeWithParent=()=>{if(preview.open)preview.close();};
        preview.addEventListener('close',()=>{URL.revokeObjectURL(url);parent.removeEventListener('close',closeWithParent);preview.remove();if(trigger?.isConnected)trigger.focus({preventScroll:true});},{once:true});
        parent.addEventListener('close',closeWithParent,{once:true});
        document.body.append(preview);preview.showModal();
    } catch {if(currentUser===user && parent.open)showToast('Не вдалося відкрити фото',true);}
    finally {delete parent.dataset.photoPreviewPending;}
}

// открывает сведения о товаре и проверяет доступность в 1с
async function openGoodsDetails(item, trigger, batch = false, options = {}) {
    const user = currentUser;
    const scrollHost=trigger?.closest?.('.results-container, .workspace-scroll');
    const scrollPosition=scrollHost?.scrollTop;
    const receipt=options.receipt;
    const dialog = document.createElement('dialog');
    dialog.className = 'goods-details';
    dialog.setAttribute('aria-label', item.name);
    dialog.innerHTML = '<form method="dialog"><button class="modal-close" aria-label="Закрити">×</button></form>' +
        '<div class="goods-details-body"><h3></h3><p class="goods-details-code"></p><p class="goods-details-price"></p><p class="goods-details-stock-status" role="status"></p>' +
        '<div class="goods-stock-locations" hidden></div>' +
        '<div class="goods-details-photo">' + goodsPhotoHtml(item.code) + '<button type="button" class="goods-photo-enlarge" aria-label="Збільшити фото"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"/></svg></button></div>' +
        '<div class="goods-detail-tools"><h4 class="goods-detail-tools-title">Додатково</h4>' +
        (goodsPhotoHtml(item.code) ? '<button type="button" class="action-btn btn-secondary goods-photo-button"><svg class="goods-tool-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 6h4l2-3h4l2 3h4v14H4z"/><circle cx="12" cy="12" r="4"/></svg><span>Завантажити фото</span></button><input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden>' : '') +
        '<details class="goods-barcodes"'+(receipt ? ' open' : '')+'><summary><svg class="goods-tool-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 7V3h4m10 0h4v4M3 17v4h4m10 0h4v-4M7 7v10m3-10v10m4-10v10m3-10v10"/></svg>Штрихкоди</summary><ul class="goods-barcode-list"></ul>' +
        '<button type="button" class="action-btn btn-secondary" data-barcode-add disabled>Додати штрихкод</button><form hidden><label>Штрихкод<input type="text" maxlength="30" autocomplete="off" required></label>' +
        '<button type="submit" class="action-btn btn-secondary" disabled>Додати штрихкод</button>' +
        '<button type="button" data-barcode-cancel hidden>Скасувати зміну</button></form><p role="status"></p></details></div>' +
        '</div>' + (batch ? '<footer class="goods-details-footer"><button type="button" class="action-btn btn-secondary" data-scan-next>Наступний штрихкод</button></footer>' : '');
    dialog.querySelector('h3').textContent = item.name;
    dialog.querySelector('.goods-details-code').textContent = 'Код ' + item.code;
    if(receipt) {
        dialog.dataset.receiptId=options.receiptId;
        const info=document.createElement('dl');info.className='receipt-product-info';
        const fields=[['Характеристика',receipt.variant],['Одиниця виміру',receipt.unit],['По накладній',receipt.expected===null ? 'Не вдалося звірити' : fmt(receipt.expected)+' '+receipt.unit],['Отримали',receipt.received===null ? 'Не вказано' : fmt(receipt.received)+' '+receipt.unit]];
        if(Number.isFinite(receipt.price))fields.push(['Закупівельна ціна',money(receipt.price)+' ₴']);
        if(Number.isFinite(receipt.sum))fields.push(['Сума рядка в 1С',money(receipt.sum)+' ₴']);
        info.innerHTML=fields.filter(([,value])=>value).map(([label,value])=>'<div><dt>'+escapeHtml(label)+'</dt><dd>'+escapeHtml(String(value))+'</dd></div>').join('');
        dialog.querySelector('.goods-details-code').after(info);
    }
    const price = dialog.querySelector('.goods-details-price');
    price.hidden=!Number.isFinite(item.price);
    price.textContent = (receipt ? 'Ціна продажу: ' : '')+money(item.price) + ' ₴';
    const status = dialog.querySelector('.goods-details-stock-status');
    if(receipt)price.after(dialog.querySelector('.goods-barcodes'));
    status.textContent = 'Перевіряємо наявність…';
    const controller = new AbortController();
    let scanNext = false;
    const nextScan = () => {
        scanNext = true;
        dialog.close();
    };
    dialog.querySelector('[data-scan-next]')?.addEventListener('click', nextScan);
    dialog.addEventListener('close', () => {
        controller.abort();
        if (dialog.contains(document.getElementById('quantityKeyboardOverlay'))) closeQuantityKeyboard(false);
        dialog.remove();
        if (scanNext && currentUser === user) openBarcodeScanner(true);
        else if (trigger?.isConnected) trigger.focus({preventScroll:true});
        if(scrollHost?.isConnected)scrollHost.scrollTop=scrollPosition;
    }, {once: true});
    document.body.append(dialog);
    dialog.showModal();
    const enlarge=dialog.querySelector('.goods-photo-enlarge');
    enlarge.addEventListener('click',()=>openGoodsPhotoPreview(String(item.code),dialog,user,enlarge));
    const barcodesReady=initGoodsBarcodes(dialog, item, user,options.barcodes);
    if (!receipt && typeof offerUnmatchedBarcode === 'function') {
        barcodesReady.then(ready=>{if(ready && dialog.open && currentUser===user)offerUnmatchedBarcode(dialog,user);});
    }
    if (typeof IntersectionObserver !== 'function' || typeof MutationObserver !== 'function') {
        const img = dialog.querySelector('[data-photo-code]');
        if (img) loadGoodsPhoto(img);
    }
    const photoInput = dialog.querySelector('input[type="file"]');
    if (photoInput) {
        const photoButton = dialog.querySelector('.goods-photo-button');
        photoButton.onclick = () => photoInput.click();
        photoInput.onchange = async () => {
            const file = photoInput.files[0];
            photoInput.value = '';
            photoButton.disabled = true;
            try { await uploadGoodsPhoto(file, String(item.code), user); }
            finally { photoButton.disabled = false; }
        };
    }
    const section = dialog.querySelector('.goods-stock-locations');
    const note = document.createElement('p');
    note.className = 'goods-stock-date';
    status.after(note);
    const render = (result, saved, autoChoose) => {
        const match = result.items.find(row => String(row.Code) === item.code && Number(row.quantity) > 0 && Number(row.price) > 0);
        const reasons = {
            stock: 'Немає доступного залишку для організації та магазину замовлення',
            price: 'У 1С немає ціни для замовлення',
            unit: 'Перевірте основну одиницю виміру товару в 1С'
        };
        const locations = Array.isArray(result.stockLocations) ? result.stockLocations.filter(row =>
            row && Number.isFinite(Number(row.quantity)) && Number(row.quantity) > 0) : [];
        const available = locations.filter(isOrderableStock);
        const unavailable = locations.filter(row => !isOrderableStock(row));
        if (match && !available.some(row => row.is_default && !row.variant_id)) {
            available.unshift({...match, organization: result.organization, store: result.store, is_default: true});
        }
        available.sort((a, b) => Number(Boolean(b.is_default)) - Number(Boolean(a.is_default)));
        status.hidden = available.length > 0;
        status.textContent = reasons[result.unavailableReason] || 'Немає залишку, доступного для замовлення';
        if (saved && catalogSavedAt) {
            const timestamp = new Date(catalogSavedAt).toLocaleString('uk-UA', {dateStyle:'short', timeStyle:'short'});
            note.textContent = 'Збережені залишки · ' + timestamp;
        } else note.textContent = saved ? 'Збережені залишки' : '';
        section.hidden = !available.length && !unavailable.length;
        section.onclick = null;
        const sourceOf = row => row.organization_id && row.store_id ? row : null;
        const matchesPosition = (position, location) => position.code === item.code
            && sameShipmentSource(position.source, sourceOf(location))
            && (position.source?.variant_id || '') === (location.variant_id || '');
        const buttonText = qty => qty > 0 ? 'У замовленні: ' + fmt(qty) + ' · Змінити' : 'Додати до замовлення';
        const choose = (location, triggerButton) => {
            if (currentUser !== user) return;
            if (pendingShipment()) return showToast('Спочатку перевірте результат попереднього відправлення.',true);
            restoreShipmentDraft();
            const source = sourceOf(location);
            const samePosition = row => matchesPosition(row, location);
            const previous = shipmentItems.find(samePosition);
            const position = {
                code: item.code, name: item.name, price: Number(location.price),
                maxQty: Number(location.quantity), qty: Math.min(previous?.qty ?? 0, Number(location.quantity)),
                source,
                organization: location.organization || result.organization || '',
                store: location.store || result.store || ''
            };
            showQuantityKeyboard(position, triggerButton, null, dialog, qty => {
                if (currentUser !== user) return;
                if (pendingShipment()) return showToast('Спочатку перевірте результат попереднього відправлення.',true);
                shipmentItems = shipmentItems.filter(row => !samePosition(row));
                if (qty > 0) shipmentItems.push({...position, qty});
                if (!saveShipmentDraft()) return;
                triggerButton.textContent = buttonText(qty);
                showToast(qty > 0 ? 'Додано до замовлення' : 'Позицію прибрано із замовлення');
                if (batch && qty > 0) nextScan();
            });
        };
        if (available.length || unavailable.length) {
            const draft = readShipmentDraftItems();
            const renderStockGroups = (rows, canAdd) => {
                const groups = new Map();
                for (const row of rows) {
                    const key = JSON.stringify([row.organization_id || row.organization, row.store_id || row.store]);
                    if (!groups.has(key)) groups.set(key, []);
                    groups.get(key).push(row);
                }
                return Array.from(groups.values(), group => {
                    const {store} = group[0];
                    return `<div class="stock-source">
                        ${store ? `<strong>Магазин: ${escapeHtml(String(store))}</strong>` : ''}
                        <ul>${group.map(row => {
                            const qty = draft.find(position => matchesPosition(position, row))?.qty || 0;
                            return `<li class="stock-offer" data-empty-variant="${!String(row.variant || '').trim()}"><span class="stock-offer-name"><span class="stock-variant-original">${escapeHtml(String(row.variant || 'Без характеристики'))}</span><span class="stock-variant-simple">В наявності</span>${canAdd ? `<small class="stock-offer-price">${money(Number(row.price))} ₴</small>` : ''}</span>
                                <b>${fmt(Number(row.quantity))}</b>
                                ${canAdd ? `<button type="button" class="stock-order-button" data-stock-index="${available.indexOf(row)}">${buttonText(qty)}</button>` : ''}
                            </li>`;
                        }).join('')}</ul></div>`;
                }).join('');
            };
            const total = totalStockQuantity([...available, ...unavailable]);
            const orderable = totalStockQuantity(available);
            section.dataset.singleOffer=String(available.length===1 && unavailable.length===0);
            section.innerHTML = `<div class="stock-total"><strong>Загальний залишок</strong><b>${fmt(total)}</b></div>` +
                (orderable < total ? `<div class="stock-total"><strong>До замовлення</strong><b>${fmt(orderable)}</b></div>` : '') +
                (available.length ? '<section class="stock-group"><h4>'+(receipt ? 'Доступні залишки' : 'Можна замовити')+'</h4>' + renderStockGroups(available, !receipt) + '</section>' : '') +
                (unavailable.length ? '<section class="stock-group"><h4>Інші залишки в 1С</h4>' + renderStockGroups(unavailable, false) + '</section>' : '');
            section.hidden = false;
            section.onclick = event => {
                const button = event.target.closest('[data-stock-index]');
                if (button) choose(available[Number(button.dataset.stockIndex)], button);
            };
            if (autoChoose && batch && available.length === 1) choose(available[0], section.querySelector('[data-stock-index]'));
        }
        const currentPrice = result.price ?? match?.price ?? available[0]?.price;
        if (!saved && Number.isFinite(currentPrice)) {
            const priceText = (receipt ? 'Ціна продажу: ' : '')+money(currentPrice) + ' ₴';
            item.price = currentPrice;
            price.hidden=false;
            price.textContent = priceText;
            const rowPrice = trigger?.querySelector('.price-val');
            if (rowPrice) rowPrice.textContent = priceText;
        }
    };

    // показываем кеш сразу и уточняем остатки только для открытого товара
    const savedLocations = item.stockLocations;
    const cached = Array.isArray(savedLocations) ? {
        items: savedLocations.filter(row => row.is_default && !row.variant).map(row => ({...row, Code:item.code})),
        stockLocations: savedLocations
    } : null;
    if (cached) render(cached, true, !navigator.onLine);
    if (!navigator.onLine) {
        if (!cached) status.textContent = 'Залишки ще не збережено на цьому пристрої';
        return;
    }
    const canUpdate = () => dialog.open && currentUser === user &&
        !dialog.contains(document.getElementById('quantityKeyboardOverlay'));
    try {
        const current = await remoteSearchGoods(item.code, controller.signal, false, 'customer-order', true);
        if (canUpdate()) render(current, false, true);
    } catch {
        if (!canUpdate()) return;
        if (cached && batch) render(cached, true, true);
        else if (!cached) status.textContent = 'Не вдалося перевірити наявність';
    }
}

if (typeof document !== 'undefined') {
    document.getElementById('resultsContainer')?.addEventListener?.('click', event => {
        const trigger = event.target.closest('.goods-card');
        if (!trigger || !currentUser) return;
        const item = _goodsResults.find(product => (product.id || product.code) === trigger.dataset.id);
        if (item) {
            const batch = event.currentTarget.dataset.scanSelection === '1';
            delete event.currentTarget.dataset.scanSelection;
            openGoodsDetails(item, trigger, batch);
        }
    });
}
