const SEARCH_MIN_QUERY = 1;
let _searchTimer = null;
let _searchSeq = 0;
let _searchAbort = null;

const GOODS_PAGE_LIMIT = APP_CONFIG.pageSize || 60;
let _goodsResults = [];
let _goodsShown = 0;
let _goodsQuery = '';
let _goodsTruncated = false;
let _goodsSearchField = 'all';
let _goodsResultField = 'all';
const goodsNameOrder = new Intl.Collator('uk', {sensitivity:'base'});
function compareGoodsByName(left, right) {
    return goodsNameOrder.compare(String(left.name || '').trim(), String(right.name || '').trim()) ||
        goodsNameOrder.compare(String(left.code || ''), String(right.code || ''));
}
function validGoodsSearchField(field) {return ['name','code','barcode'].includes(field) ? field : 'all';}
function setGoodsSearchField(field, persist=true) {
    _goodsSearchField=validGoodsSearchField(field);
    const labels={all:'Усюди',name:'Назва',code:'Код',barcode:'Штрихкод (повний)'};
    const select=document.getElementById('goodsSearchField'),control=document.getElementById('goodsSearchFieldControl');
    if(select)select.value=_goodsSearchField;
    if(control){control.dataset.filtered=String(_goodsSearchField!=='all');control.title='Шукати: '+labels[_goodsSearchField];control.setAttribute('aria-label',control.title);}
    renderGoodsSearchPrompt();
    if(persist)try{localStorage.setItem('catalogSearchField',_goodsSearchField);}catch{}
}

function renderGoodsSearchPrompt() {
    const input = document.getElementById('goodsSearch');
    if (!input) return;
    const prompts = {all:'Назва, код або штрихкод', name:'Назва товару', code:'Код або його частина', barcode:'Повний штрихкод'};
    const compactPrompts = {all:'Пошук товару', name:'Назва товару', code:'Код товару', barcode:'Штрихкод'};
    const compact = document.documentElement?.classList.contains('receipt-wedge-mode');
    input.placeholder = (compact ? compactPrompts : prompts)[_goodsSearchField];
    input.setAttribute('aria-label', prompts[_goodsSearchField]);
}

function initGoodsSearchFieldMenu() {
    const control=document.getElementById('goodsSearchFieldControl');
    if(!control || document.getElementById('goodsSearchFieldDialog'))return;
    const dialog=document.createElement('dialog');
    dialog.id='goodsSearchFieldDialog';dialog.className='search-field-dialog';
    dialog.setAttribute('aria-labelledby','goodsSearchFieldTitle');
    const options=[
        ['all','Усюди','Назва, код або штрихкод','<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>'],
        ['name','Назва','Слова та фрагменти назви','<path d="M4 6h16M4 12h12M4 18h8"/>'],
        ['code','Код','Код товару або його частина','<path d="m9 4-2 16M17 4l-2 16M4 9h16M3 15h16"/>'],
        ['barcode','Штрихкод','Повний код зі сканера чи етикетки','<path d="M3 7V3h4m10 0h4v4M3 17v4h4m10 0h4v-4M7 8v8m3-8v8m4-8v8m3-8v8"/>']
    ];
    dialog.innerHTML='<div class="search-field-heading"><div><h2 id="goodsSearchFieldTitle">Шукати за</h2><p>Оберіть поле пошуку</p></div><button type="button" class="search-field-close" aria-label="Закрити">×</button></div><div class="search-field-options" role="menu" aria-label="Поле пошуку">'+options.map(([value,title,description,icon])=>
        '<button type="button" class="search-field-option" role="menuitemradio" aria-checked="false" tabindex="-1" data-field="'+value+'"><span class="search-field-symbol"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icon+'</svg></span><span class="search-field-copy"><strong>'+title+'</strong><small>'+description+'</small></span><svg class="search-field-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg></button>'
    ).join('')+'</div>';
    document.body.append(dialog);
    const rows=Array.from(dialog.querySelectorAll('[data-field]'));
    const position=()=>{
        const rect=control.getBoundingClientRect();
        dialog.style.setProperty('--field-menu-top',Math.max(12,Math.min(rect.bottom+8,window.innerHeight-dialog.offsetHeight-12))+'px');
        dialog.style.setProperty('--field-menu-right',Math.max(12,Math.min(window.innerWidth-rect.right,window.innerWidth-dialog.offsetWidth-12))+'px');
    };
    control.addEventListener('click',()=>{
        rows.forEach(row=>{const selected=row.dataset.field===_goodsSearchField;row.setAttribute('aria-checked',String(selected));row.tabIndex=selected?0:-1;});
        dialog.showModal();position();control.setAttribute('aria-expanded','true');
        rows.find(row=>row.dataset.field===_goodsSearchField).focus({preventScroll:true});
    });
    dialog.querySelector('.search-field-close').addEventListener('click',()=>dialog.close());
    dialog.addEventListener('click',event=>{
        const row=event.target.closest('[data-field]');
        if(row){const changed=row.dataset.field!==_goodsSearchField;setGoodsSearchField(row.dataset.field);dialog.close();if(changed)runGoodsSearch(document.getElementById('goodsSearch')?.value.trim()||'');return;}
        const rect=dialog.getBoundingClientRect();
        if(event.target===dialog && (event.clientX<rect.left || event.clientX>rect.right || event.clientY<rect.top || event.clientY>rect.bottom))dialog.close();
    });
    dialog.addEventListener('keydown',event=>{
        if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
        event.preventDefault();const index=rows.indexOf(document.activeElement);
        const next=event.key==='Home'?0:event.key==='End'?rows.length-1:(index+(event.key==='ArrowDown'?1:rows.length-1))%rows.length;
        rows.forEach((row,i)=>row.tabIndex=i===next?0:-1);rows[next].focus();
    });
    dialog.addEventListener('close',()=>{control.setAttribute('aria-expanded','false');control.focus({preventScroll:true});});
    window.addEventListener('resize',()=>{if(dialog.open)position();});
}

// отбор по полю не смешивает название, код и дополнительные штрихкоды
function filterGoodsSearchField(items, query, field) {
    field=validGoodsSearchField(field);if(field==='all')return items;
    const value=String(query).normalize('NFKC').trim().toLowerCase();
    if(field==='code')return items.filter(item=>String(item.code ?? item.Code ?? '').toLowerCase().includes(value));
    if(field==='barcode')return items.filter(item=>[item.barcode ?? item.Barcode,...(item.barcodes||[])].some(code=>String(code??'').trim()===String(query).trim()));
    const find=text=>{
        const tokens=normalizeGoodsQuery(text).split(/\s+/).filter(Boolean);
        return items.filter(item=>{
            const source=String(item.name ?? item.Name ?? ''),cached=goodsSearchText.get(item)||{};
            if(cached.nameSource!==source){cached.nameSource=source;cached.nameText=normalizeGoodsQuery(source);goodsSearchText.set(item,cached);}
            return tokens.every(token=>cached.nameText.includes(token));
        });
    };
    const result=find(query);return result.length ? result : find(switchGoodsKeyboard(query));
}
function cancelGoodsSearch() {
    const results = document.getElementById('resultsContainer');
    if (results?.dataset) delete results.dataset.scanSelection;
    clearTimeout(_searchTimer);
    ++_searchSeq;
    if (_searchAbort) _searchAbort.abort();
    _searchAbort = null;
}
function showMoreGoods() {
    const container = document.getElementById('resultsContainer');
    if (!container || _goodsShown >= _goodsResults.length) return;
    container.querySelector('.show-more-wrap')?.remove();
    const end = Math.min(_goodsShown + GOODS_PAGE_LIMIT, _goodsResults.length);
    const ordered = typeof shipmentDraftQuantities === 'function' ? shipmentDraftQuantities() : new Map();
    const page = _goodsResults.slice(_goodsShown, end);
    container.insertAdjacentHTML('beforeend', page.map((item, i) => goodsCardHtml(item, i, _goodsQuery, ordered.get(item.code), _goodsResultField)).join(''));
    if (container.dataset.renderKey?.endsWith(':loc')) refreshVisibleGoodsPrices(page, container);
    _goodsShown = end;
    if (end === _goodsResults.length && !_goodsTruncated) container.insertAdjacentHTML('beforeend', goodsListEndHtml());
    if (end < _goodsResults.length) container.insertAdjacentHTML('beforeend',
        '<div class="show-more-wrap"><div class="show-more-progress">' + end + ' із ' + _goodsResults.length + '</div><button class="action-btn btn-secondary" data-action="more">Показати ще</button></div>');
}

// обновляем цены показанных товаров одним запросом на порцию
async function refreshVisibleGoodsPrices(items, container) {
    const user = currentUser;
    if (!user || !navigator.onLine || !container.querySelectorAll) return;
    const codes = [...new Set(items.map(item => item.code).filter(code => /^\d+$/.test(code)))];
    if (!codes.length) return;
    const seq = _searchSeq;
    const results = _goodsResults;
    const previousPrices = new Map(items.map(item => [item, item.price]));
    try {
        const url = apiBase + '/goods?price_codes=' + encodeURIComponent(codes.join(','));
        const response = await fetchWithTimeout(url, {cache:'no-store', headers:{'X-User-Code': user.id}});
        if (!response.ok) return;
        const data = await response.json();
        if (seq !== _searchSeq || currentUser !== user || results !== _goodsResults || !Array.isArray(data.prices)) return;
        const prices = new Map(data.prices.filter(row => Number.isFinite(row?.price)).map(row => [row.code, row]));
        const rows = new Map(Array.from(container.querySelectorAll('.goods-card'), row => [row.dataset.code, row]));
        for (const item of items) {
            if (!prices.has(item.code) || item.price !== previousPrices.get(item)) continue;
            const current = prices.get(item.code);
            item.price = current.price;
            const row = rows.get(item.code);
            if (Array.isArray(current.stock_locations)) {
                item.stockLocations = current.stock_locations;
                const stock = row?.querySelector('.goods-stock:not(.draft-quantity)');
                if (stock) stock.outerHTML = goodsStockHtml(item);
                else row?.querySelector('.goods-description')?.insertAdjacentHTML('beforeend', goodsStockHtml(item));
            }
            const label = row?.querySelector('.price-val');
            if (label) label.textContent = money(item.price) + ' ₴';
        }
    } catch {
        // при обрыве связи оставляем цены из кеша
    }
}

function buildGoodsIndex() {
    if (goodsIndexBuilt) return;
    goodsIndexBuilt = true;
    goodsByCode.clear();
    goodsByBarcode.clear();
    for (const g of goodsData) {
        if (g.code) goodsByCode.set(String(g.code), g);
        for (const barcode of new Set([g.barcode, ...(g.barcodes || [])])) {
            if (!barcode) continue;
            const matches = goodsByBarcode.get(barcode) || [];
            matches.push(g);
            goodsByBarcode.set(barcode, matches);
        }
    }
}

function normalizeGoodsQuery(value) {
    return String(value || '').normalize('NFKC').toLowerCase().replace(/,/g, '.')
        .replace(/(\d)\s*[хx×*]\s*(?=\d)/g, '$1x').replace(/[^\p{L}\p{N}.]+/gu, ' ').trim();
}

function switchGoodsKeyboard(value) {
    const latin = "qwertyuiop[]asdfghjkl;'zxcvbnm,.";
    const cyrillic = 'йцукенгшщзхъфывапролджэячсмитьбю';
    return String(value).toLowerCase().split('').map(letter => {
        const index = latin.indexOf(letter);
        if (index >= 0) return cyrillic[index];
        const reverse = cyrillic.indexOf(letter);
        return reverse >= 0 ? latin[reverse] : letter;
    }).join('');
}

const goodsSearchText = new WeakMap();
function localSearchGoods(query, field = _goodsSearchField) {
    field=validGoodsSearchField(field);
    if(field!=='all') {
        const result=filterGoodsSearchField(goodsData,query,field),exact=String(query).trim();
        return field==='code' ? result.sort((a,b)=>Number(String(b.code)===exact)-Number(String(a.code)===exact)) : result;
    }
    const find = text => {
        const tokens = normalizeGoodsQuery(text).split(/\s+/).filter(Boolean);
        return goodsData.filter(item => {
            const source = [item.name, item.code, item.barcode, ...(item.barcodes || [])].join(' ');
            let cached = goodsSearchText.get(item);
            if (!cached || cached.source !== source) { cached = {source, text:normalizeGoodsQuery(source)}; goodsSearchText.set(item,cached); }
            const haystack = cached.text;
            return tokens.every(token => haystack.includes(token));
        });
    };
    let results = find(query);
    if (!results.length && query) results = find(switchGoodsKeyboard(query));
    const exact = String(query).trim();
    return results.sort((a, b) => Number(b.code === exact || b.barcodes?.includes(exact)) - Number(a.code === exact || a.barcodes?.includes(exact)));
}

// повторяет только безопасный поиск при временном сбое, не повторяя отправку документов
async function remoteSearchGoods(query, signal, byBarcode = false, endpoint = 'goods', exact = false) {
    for (let attempt = 0; attempt < 2; attempt++) {
        try { return await requestGoodsSearch(query, signal, byBarcode, endpoint, exact); }
        catch (error) {
            if (signal?.aborted || error.name === 'AbortError') throw error;
            const retryable = error instanceof TypeError || error instanceof SyntaxError || error.code === 'timeout' || [408,429,500,502,503,504].includes(error.status);
            if (attempt || !retryable || !navigator.onLine) throw error;
            await waitGoodsRetry(signal);
        }
    }
}

// ограничивает время всего запроса, включая чтение json, и снимает обработчики отмены
async function requestGoodsSearch(query, signal, byBarcode, endpoint, exact) {
    const controller = new AbortController();
    const abortError = () => Object.assign(new Error('Пошук скасовано'), {name:'AbortError'});
    let rejectInterrupted;
    const interrupted = new Promise((_, reject) => { rejectInterrupted = reject; });
    const cancel = () => { controller.abort(); rejectInterrupted(abortError()); };
    if (signal?.aborted) throw abortError();
    signal?.addEventListener('abort', cancel, {once:true});
    const timer = setTimeout(() => {
        controller.abort();
        rejectInterrupted(Object.assign(new Error('Час очікування пошуку вичерпано'), {code:'timeout'}));
    }, APP_CONFIG.loadTimeoutMs);
    try {
        const request = (async () => {
            const u = currentUser ? encodeURIComponent(currentUser.id) : '';
            const parameter = byBarcode ? 'barcode' : 'q';
            const url = apiBase + '/' + endpoint + '?u=' + u + '&' + parameter + '=' + encodeURIComponent(query) + (exact ? '&exact=1' : '') + '&t=' + Date.now();
            const response = await fetchWithTimeout(url, {method:'GET', cache:'no-store', signal:controller.signal}, APP_CONFIG.loadTimeoutMs);
            if (!response.ok) {
                // текст отказа помогает отличить ограничение поиска от отсутствия связи
                const detail = typeof response.text === 'function' ? (await response.text()).slice(0, 240) : '';
                // передает окну заказа понятную причину ошибки настройки
                let orderDetail;
                if (endpoint === 'customer-order' && response.status === 400) {
                    try {
                        const message = JSON.parse(detail).error;
                        if (typeof message === 'string' && /^(Перевірте довідник |Не налаштовано тип цін)/.test(message)) {
                            orderDetail = message;
                        }
                    } catch {}
                }
                throw Object.assign(new Error('Пошук: HTTP ' + response.status + (detail ? ' · ' + detail : '')), {status:response.status, orderDetail});
            }
            const data = await response.json();
            if (!Array.isArray(data) && (!data || !Array.isArray(data.items))) throw new Error('Некоректна відповідь пошуку');
            const items = Array.isArray(data) ? data : data.items;
            if (items.some(item => !item || typeof item !== 'object' || Array.isArray(item))) throw new Error('Некоректний товар у відповіді пошуку');
            return {items, truncated: data.truncated === true,
                ...(Number.isFinite(data.price) ? {price: data.price} : {}),
                ...(Number.isInteger(data.matched_count) ? {matchedCount: data.matched_count, unavailableReason: data.unavailable_reason, stockLocations: data.stock_locations} : {}),
                ...(typeof data.organization === 'string' ? {organization: data.organization, store: typeof data.store === 'string' ? data.store : ''} : {})};
        })();
        return await Promise.race([request, interrupted]);
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
}

// отменяет короткую задержку повтора сразу при новом вводе
function waitGoodsRetry(signal) {
    return new Promise((resolve, reject) => {
        const cancel = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); reject(Object.assign(new Error('Пошук скасовано'), {name:'AbortError'})); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', cancel); resolve(); }, 300);
        if (signal?.aborted) cancel();
        else signal?.addEventListener('abort', cancel, {once:true});
    });
}

function handleGoodsSearchInput(e) {
    const query = (e.target.value || '').trim();
    const clearBtn = document.getElementById('searchClear');
    if (clearBtn) clearBtn.hidden = !query;

    cancelGoodsSearch();
    _searchTimer = setTimeout(() => runGoodsSearch(query), 200); // 200мс дебаунс
}

// отменяем предыдущий поиск, чтобы его ответ не перерисовал новую выдачу
async function runGoodsSearch(query) {
    cancelGoodsSearch();
    const seq = _searchSeq;
    _goodsResults = [];
    _goodsShown = 0;

    const appWrapper = document.getElementById('appWrapper');
    const resultsContainer = document.getElementById('resultsContainer');
    
    if (!appWrapper || !resultsContainer) return;

    // Если поле пустое — возвращаем все на место
    if (!query) {
        appWrapper.classList.remove('has-results');
        resultsContainer.innerHTML = '';
        renderRecentSearches();
        return;
    }

    // Включаем компактный режим (прячем иконку)
    appWrapper.classList.add('has-results');

    if (_goodsSearchField==='barcode' || (_goodsSearchField==='all' && /^\d{8,}$/.test(query))) {
        return searchGoodsByBarcode(query,{barcodeOnly:_goodsSearchField==='barcode',keepInput:_goodsSearchField==='barcode'});
    }

    const local = typeof catalogSavedAt !== 'undefined' && catalogSavedAt ? localSearchGoods(query) : [];
    if (!navigator.onLine) {
        if (typeof catalogSavedAt !== 'undefined' && catalogSavedAt) renderGoodsResults(local, query, false);
        else renderCachedGoodsSearch(query, 'Немає мережі. Показано лише збережені товари; ціни та залишки можуть бути неактуальними.');
        return;
    }

    _searchAbort = new AbortController();
    if (local.length) renderGoodsResults(local, query, false);
    else resultsContainer.innerHTML = goodsSkeletonHtml();
    const signal=_searchAbort.signal,field=_goodsSearchField;
    let result,filtered;
    try {
        result = await remoteSearchGoods(query, signal);
        if(seq!==_searchSeq)return;
        filtered=filterGoodsSearchField(result.items,query,field);
        if(!filtered.length && local.length && ['name','all'].includes(field)){
            // 1С ищет буквальную подстроку. Для другой раскладки или порядка слов
            // получаем кандидатов по опорному слову и снова проверяем весь запрос.
            const variants=[query,switchGoodsKeyboard(query)];
            const alternate=variants.flatMap(value=>value.match(/[\p{L}\p{N}]{2,}/gu)||[])
                .sort((left,right)=>right.length-left.length)
                .find(token=>token.toLowerCase()!==query.toLowerCase() && local.some(item=>String(item.name ?? item.Name).toLowerCase().includes(token.toLowerCase())));
            if(alternate){
                result=await remoteSearchGoods(alternate,signal);
                filtered=filterGoodsSearchField(result.items,query,'name');
            }
        }
    } catch (err) {
        if (err.name === 'AbortError') return;
        if (seq !== _searchSeq) return;
        // ошибка сервера или формата ответа не означает отсутствие интернета
        console.warn('[goods search]', err);
        renderCachedGoodsSearch(query, navigator.onLine
            ? 'Не вдалося оновити пошук. Показано лише збережені товари; ціни та залишки можуть бути неактуальними.'
            : 'Немає мережі. Показано лише збережені товари; ціни та залишки можуть бути неактуальними.');
        return;
    }
    if (seq !== _searchSeq) return;
    // ошибки отображения не маскируются под сетевой сбой
    const cachedByCode = new Map(local.map(item => [String(item.code ?? item.Code), item]));
    const current=filtered.map(item=>({...cachedByCode.get(String(item.code ?? item.Code)),...item}));
    renderGoodsResults(current, query, true, result.truncated);
    if (result.truncated) resultsContainer.insertAdjacentHTML('beforeend', '<p class="search-note">'+(_goodsSearchField==='all' ? 'Показано перші ' + result.items.length + ' товарів.' : '1С повернула лише першу частину результатів. Відбір застосовано до отриманих товарів.')+' Уточніть пошук.</p>');
}

async function searchGoodsByBarcode(barcode, {barcodeOnly=false,keepInput=false} = {}) {
    cancelGoodsSearch();
    const seq = _searchSeq;
    _searchAbort = new AbortController();
    const clean = String(barcode || '').trim();
    if (!clean) return;

    const input = document.getElementById('goodsSearch');
    const appWrapper = document.getElementById('appWrapper');
    
    if (input && !keepInput) {
        input.value = '';
        const cb = document.getElementById('searchClear');
        if (cb) cb.hidden = true;
    }

    if (appWrapper) appWrapper.classList.add('has-results');

    const resultsContainer = document.getElementById('resultsContainer');
    const searchContainer = document.getElementById('searchContainer');
    if (searchContainer) {
        searchContainer.classList.remove('center');
        searchContainer.classList.add('top');
    }
    if (resultsContainer) resultsContainer.classList.add('active');

    buildGoodsIndex();
    const matches = goodsByBarcode.get(clean);
    const byCode = goodsByCode.get(clean);
    const local = matches?.length ? matches : !barcodeOnly && byCode ? [byCode] : [];
    const localField=matches?.length ? 'barcode' : 'code';
    if(local.length)renderGoodsResults(local,clean,false,false,localField);

    if (!navigator.onLine) {
        if(local.length)return _goodsResults;
        if (typeof catalogSavedAt !== 'undefined' && catalogSavedAt) renderGoodsResults([], clean, false, false, 'barcode');
        else renderCachedGoodsSearch(clean, 'Повний каталог ще не збережено.',barcodeOnly ? 'barcode' : 'all');
        return;
    }
    if (resultsContainer && !local.length) resultsContainer.innerHTML = goodsSkeletonHtml();
    const signal=_searchAbort.signal;
    try {
        const result = await remoteSearchGoods(clean, signal, true);
        let items=result.items,field='barcode';
        if(seq!==_searchSeq)return;
        if(!items.length && !barcodeOnly && byCode){
            const byCodeResult=await remoteSearchGoods(clean,signal);
            items=byCodeResult.items.filter(item=>String(item.code ?? item.Code)===clean);
            field='code';
        }

        if (seq !== _searchSeq) return;
        if (!items.length) {
            if (typeof showUnmatchedBarcode === 'function') setTimeout(() => { if (seq === _searchSeq && currentUser) showUnmatchedBarcode(clean, currentUser); }, 0);
            renderGoodsResults([],clean,true,false,'barcode');
            showToast(`Не знайдено: ${clean}`, true);
            return;
        }
        renderGoodsResults(items, clean, true, false, field);
        showToast(`Знайдено: ${items[0].name || 'товар'}`, false);
        return _goodsResults;
    } catch (err) {
        if (seq !== _searchSeq || err.name === 'AbortError') return;
        if(local.length){
            resultsContainer?.insertAdjacentHTML('afterbegin','<p class="search-source-note">Не вдалося перевірити в 1С. Показано збережені товари.</p>');
            return _goodsResults;
        }
        if (resultsContainer) resultsContainer.innerHTML = emptyStateHtml('Помилка пошуку', '36px 20px', 'alert');
        showToast('Помилка пошуку за штрихкодом', true);
    }
}

function renderGoodsResults(items, query, fromServer, truncated = false, field = _goodsSearchField) {
    _goodsResultField=validGoodsSearchField(field);
    _goodsQuery = query || '';
    _goodsTruncated = truncated;
    const container = document.getElementById('resultsContainer');
    if (!container) return;

    _goodsResults = items.map(normalizeGoods).filter(item => item.type !== 'folder').sort(compareGoodsByName);
    if (_goodsResults.length && query) rememberRecentSearch(query);
    if (fromServer && currentUser && !(typeof catalogSavedAt !== 'undefined' && catalogSavedAt)) {
        // сохраняем найденные товары отдельно от папок для поиска без сети
        const merged = new Map(goodsData.map(item => [item.id || item.code, item]));
        for (const item of _goodsResults) merged.set(item.id || item.code, item);
        goodsData = Array.from(merged.values()); goodsIndexBuilt = false;
        localDB.save('cachedGoods:' + currentUser.id, goodsData).catch(() => {});
    }
    items = _goodsResults;
    _goodsShown = Math.min(GOODS_PAGE_LIMIT, items.length);
    if (!items.length) {
        container.innerHTML = resultCountHtml(0) + emptyStateHtml(
            fromServer && truncated && field!=='all' ? 'Серед отриманих від 1С товарів збігів немає. Уточніть запит: відповідь сервера обмежена.' : query ? `Немає збігів для «${query}». Спробуйте іншу назву або код.` : 'Спробуйте іншу назву, код або штрихкод',
            '36px 20px', 'search'
        );
        return;
    }

    const shown = items.slice(0, GOODS_PAGE_LIMIT);
    const remaining = items.length - shown.length;

    const ordered = typeof shipmentDraftQuantities === 'function' ? shipmentDraftQuantities() : new Map();
    let html = resultCountHtml(items.length, truncated) + shown.map((it, i) => goodsCardHtml(it, i, _goodsQuery, ordered.get(it.code), _goodsResultField)).join('');

    if (remaining > 0) {
        html += `
            <div class="show-more-wrap">
                <div class="show-more-progress">${shown.length} із ${items.length}</div>
                <button class="action-btn btn-secondary" data-action="more">Показати ще</button>
            </div>
        `;
    }

    if (!remaining && !truncated) html += goodsListEndHtml();
    container.innerHTML = html;
    container.dataset.renderKey = `q:${query}:${fromServer ? 'srv' : 'loc'}`;
    if (!fromServer) refreshVisibleGoodsPrices(shown, container);
    container.scrollTop = 0;
    if (typeof updateBackToTop === 'function') updateBackToTop();
}

// подключает поиск, историю запросов и действия главного экрана
function initGoodsSearch() {
    initRecentSearches();
    const input = document.getElementById('goodsSearch');
    const clearBtn = document.getElementById('searchClear');
    const numericBtn = document.getElementById('numericToggle');
    const scanBtn = document.getElementById('scanBtn');
    let savedField='all';try{savedField=localStorage.getItem('catalogSearchField');}catch{}
    setGoodsSearchField(savedField,false);
    initGoodsSearchFieldMenu();
    if (typeof updateMainOrderCount === 'function') updateMainOrderCount();

    if (input) {
        input.addEventListener('input', handleGoodsSearchInput);
        input.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            clearTimeout(_searchTimer);
            const q = input.value.trim();
            if (!q) return;
            runGoodsSearch(q);
        });
    }

    if (clearBtn) {
        clearBtn.addEventListener('click', () => {
            if (input) input.value = '';
            clearBtn.hidden = true;
            runGoodsSearch('');
            if (window.matchMedia('(pointer: fine)').matches) input?.focus();
        });
    }

    if (numericBtn && input) {
        let isNum = false;
        numericBtn.addEventListener('click', () => {
            isNum = !isNum;
            numericBtn.classList.toggle('active', isNum);
            numericBtn.setAttribute('aria-pressed', isNum ? 'true' : 'false');
            input.setAttribute('inputmode', isNum ? 'numeric' : 'text');
            input.focus();
        });
    }

    if (scanBtn) {
        scanBtn.addEventListener('click', () => {
            if (typeof openBarcodeScanner === 'function') openBarcodeScanner();
        });
    }

}
// показывает число результатов с правильной формой слова и учетом ограничения сервера
function resultCountHtml(count, truncated = false) {
    const tail = count % 100;
    const word = tail >= 11 && tail <= 14 ? 'товарів' : count % 10 === 1 ? 'товар' : count % 10 >= 2 && count % 10 <= 4 ? 'товари' : 'товарів';
    const scope={name:'За назвою',code:'За кодом',barcode:'За штрихкодом'}[_goodsResultField] || 'Знайдено';
    return '<div class="results-summary" role="status"><span>'+scope+'</span><b>' + fmt(count) + (truncated ? '+' : '') + ' ' + word + '</b></div>';
}

// завершает только полностью показанную выдачу, без обещания полноты при ограничении сервера
function goodsListEndHtml() {
    return '<div class="results-end"><span>Усі знайдені товари показано</span></div>';
}

// повторяет геометрию будущих карточек, не выдавая заглушки за реальные данные
function goodsSkeletonHtml(layout = 'goods') {
    const assortment = layout === 'assort';
    const card = '<div class="loading-card" aria-hidden="true"><div class="loading-head"><div class="loading-name"><span class="skeleton loading-line"></span><span class="skeleton loading-line short"></span></div>' +
        (assortment ? '' : '<span class="skeleton loading-price"></span>') + '</div><div class="loading-meta"><span class="skeleton loading-code"></span><span class="skeleton loading-stock"></span></div>' +
        (assortment ? '<div class="loading-meta loading-controls"><span class="skeleton loading-quantity"></span><span class="skeleton loading-price"></span></div>' : '') + '</div>';
    return '<div class="loading-list ' + (assortment ? 'loading-assort' : '') + '" role="status" aria-label="Завантаження товарів"><span class="visually-hidden">Завантаження товарів…</span>' + card.repeat(3) + '</div>';
}

// показывает источник данных внутри выдачи без повторяющихся всплывающих уведомлений
function renderCachedGoodsSearch(query, message, field = _goodsSearchField) {
    const container = document.getElementById('resultsContainer');
    renderGoodsResults(localSearchGoods(query,field), query, false, true,field);
    if (!_goodsResults.length) container.innerHTML = emptyStateHtml('У збережених товарах немає збігів. Повний пошук зараз недоступний.', '36px 20px', 'search');
    container.insertAdjacentHTML('afterbegin', '<p class="search-source-note" role="status">' + escapeHtml(message) + '</p>');
}
