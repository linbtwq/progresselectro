// ============================================================
// app/load.js — завантаження та кешування номенклатури
// ============================================================

let _goodsLoadSeq = 0;
let _goodsLoadAbort = null;
// отменяем запрос и сбрасываем номер загрузки, чтобы старый ответ не попал в новую сессию
function cancelGoodsLoad() {
    ++_goodsLoadSeq;
    _goodsLoadAbort?.abort();
    _goodsLoadAbort = null;
    catalogCapabilityCheckedAt = 0;
    lastCatalogCheckMetrics = null;
    catalogSnapshot=null;catalogSnapshotUser=null;
    pendingCreatedGoods.clear();
}

let catalogSavedAt = 0;
let lastCatalogCheckMetrics = null;
const CATALOG_REFRESH_INTERVAL = 60000;
let catalogCapabilityCheckedAt = 0;
let catalogSnapshot=null, catalogSnapshotUser=null;
const pendingCreatedGoods=new Map();

async function rememberCreatedGoods(item,user) {
    pendingCreatedGoods.set(item.id,item);
    goodsData=[...goodsData.filter(product=>product.id!==item.id),item];
    goodsIndexBuilt=false;
    catalogCapabilityCheckedAt=0;
    let cached=true;
    try { await localDB.saveCreatedGoods(user.id,item); }
    catch { cached=false; }
    if(currentUser===user && navigator.onLine)loadGoodsData({silent:true}).catch(()=>{});
    return cached;
}

function renderCatalogStatus(text) {
    const status = document.getElementById('offlineCatalogStatus');
    if (status) status.textContent = text;
}

function catalogRefreshMessage(outcome) {
    if (outcome?.kind === 'http') {
        const page = outcome.cursor ? 'після коду ' + outcome.cursor : 'перша порція';
        return 'Помилка сервера · HTTP ' + outcome.status + ' · ' + page;
    }
    if (outcome === 'catalog-schema') return 'Несумісний формат каталогу. Перевірте версію модуля 1С.';
    if (outcome === 'timeout') return '1С не відповіла вчасно.';
    if (outcome === 'failed') return 'Не вдалося прочитати або зберегти каталог.';
    return '1С недоступна. Перевірте Wi-Fi магазину й доступ до локальної мережі.';
}

function renderCatalogActivity(text, retry = false) {
    const activity = document.getElementById('offlineCatalogActivity');
    if (activity) activity.textContent = text;
    const button = document.getElementById('catalogRefreshBtn');
    if (button && !button.disabled) setCatalogRefreshLabel(button, retry ? 'Повторити оновлення' : 'Оновити каталог');
}

function setCatalogRefreshLabel(button, label) {
    (document.getElementById('catalogRefreshLabel') || button).textContent = label;
    button.title = label;
}

// один каталог на пользователя обновляет только одна вкладка
async function loadGoodsData({silent = false, manual = false} = {}) {
    if (navigator.locks && currentUser) {
        return navigator.locks.request('catalog:' + currentUser.id, {ifAvailable:true}, lock =>
            lock ? syncGoodsData({silent, manual}) : 'busy');
    }
    return syncGoodsData({silent, manual});
}

async function syncGoodsData(options) {
    if (!currentUser || isLoading) return isLoading ? 'busy' : undefined;
    const user = currentUser;
    const outcome = await downloadGoodsData(options);
    if (currentUser !== user || !outcome || outcome === 'busy') return outcome;
    if (outcome === 'updated') renderCatalogActivity('');
    else renderCatalogActivity(catalogRefreshMessage(outcome), true);
    return outcome;
}

async function downloadGoodsData({silent, manual}) {
    if (!currentUser) return;
    if (isLoading) return 'busy';
    const user = currentUser;
    const seq = ++_goodsLoadSeq;
    const controller = new AbortController();
    _goodsLoadAbort = controller;
    const active = () => seq === _goodsLoadSeq && currentUser === user;
    const key = 'catalog:v1:' + user.id;
    let serverResponded = false;
    isLoading = true;
    try {
        if(!manual && catalogSnapshotUser===user.id && catalogSnapshot && Date.now()-catalogCapabilityCheckedAt<CATALOG_REFRESH_INTERVAL)return;
        // сначала показываем сохраненный каталог
        const meta=catalogSnapshotUser===user.id && catalogSnapshot ? await localDB.load(key+':meta').catch(()=>null) : null;
        const stored=catalogSnapshot && meta?.savedAt===catalogSnapshot.savedAt && catalogSnapshotUser===user.id ? catalogSnapshot :
            await (localDB.loadCatalogSnapshot ? localDB.loadCatalogSnapshot(key) : localDB.load(key)).catch(()=>null);
        if (!active()) return;
        const created=await localDB.load('catalog:created:'+user.id).catch(()=>null);
        if (!active()) return;
        if(Array.isArray(created)){
            for(const item of created)if(!pendingCreatedGoods.has(item.id))pendingCreatedGoods.set(item.id,item);
        }
        catalogSnapshot=stored;catalogSnapshotUser=user.id;
        if (stored?.savedAt > catalogSavedAt && Array.isArray(stored.items)) {
            const first = !catalogSavedAt;
            applyCatalog(stored);
            if (first) refreshInitialCatalogSearch();
        } else if (!catalogSavedAt && !goodsData.length) {
            const cached = await localDB.load('cachedGoods:' + user.id).catch(() => null);
            if (!active()) return;
            if (!goodsData.length && Array.isArray(cached)) {
                goodsData = cached.map(normalizeGoods).filter(item => item.type !== 'folder');
                goodsIndexBuilt = false;
            }
        }
        if(pendingCreatedGoods.size){
            const loaded=new Set(goodsData.map(item=>item.id));
            const missing=[...pendingCreatedGoods.values()].filter(item=>!loaded.has(item.id));
            if(missing.length){
                goodsData=[...goodsData,...missing];
                goodsIndexBuilt=false;
            }
        }
        if (!navigator.onLine) {
            if (!catalogSavedAt) renderCatalogStatus('Повний каталог ще не збережено. Підключіться до мережі магазину');
            return 'offline';
        }
        if (!manual && stored && Date.now() - catalogCapabilityCheckedAt < CATALOG_REFRESH_INTERVAL) return;
        const checkpoint = await localDB.load(key + ':pending').catch(() => null);
        if (!active()) return;
        const capability = await fetchCatalogPage(apiBase + '/goods?sync=state&u=' + encodeURIComponent(user.id) + (manual && !checkpoint?.cursor ? '&refresh=1' : ''), controller.signal);
        if (!active()) return;
        if (!capability.ok) return {kind:'http', status:capability.status};
        serverResponded = true;
        setConnectionStatus(true);
        catalogCapabilityCheckedAt = Date.now();
        const cachedPages = capability.page?.catalog_mode === 'cached-pages';
        const checkToken = typeof capability.page?.check_token === 'string' ? capability.page.check_token : undefined;
        if (!manual && checkToken && stored?.checkToken === checkToken) return 'updated';
        const lastCheck = stored && checkToken ? await localDB.load(key + ':checked').catch(() => null) : null;
        if (!active()) return;
        if (!manual && lastCheck && checkToken && lastCheck.snapshotSavedAt === stored?.savedAt && lastCheck.checkToken === checkToken) return 'updated';
        // старый модуль обновляем по кнопке, новый проверяет только контрольные суммы
        if (stored && !cachedPages && !manual) return;
        // продолжаем незавершенную загрузку, если с ее начала прошло меньше суток
        const resume = checkpoint?.startedAt > catalogSavedAt && Date.now() - checkpoint.startedAt < 86400000 &&
            (!checkToken || checkpoint.checkToken === checkToken);
        const startedAt = resume ? checkpoint.startedAt : Date.now();
        let cursor = resume ? checkpoint.cursor : '';
        let pageCount = resume ? checkpoint.pageCount : 0;
        const pages = [];
        const pageInfo = resume ? (checkpoint.pageInfo || []).slice() : [];
        const savedPages = new Map((stored?.pageInfo || []).map(info => [info.cursor, info]));
        const checkedPages = capability.page?.batch_pages === 1 && stored?.pageInfo?.length
            ? await fetchCatalogBatches(stored.pageInfo, user, controller.signal, active, capability.page.batch_size, capability.page.batch_parallelism) : new Map();
        if (!active()) return;
        // если все отпечатки и цепочка курсоров прежние, товары вообще не перебираем
        if(!resume && stored?.pageInfo?.length && stored.pageInfo.every((info,index)=>{
            const page=checkedPages.get(info.cursor),next=stored.pageInfo[index+1]?.cursor||'';
            return page?.unchanged===true && page.fingerprint===info.fingerprint && page.next_cursor===next;
        })) {
            await localDB.save(key+':checked',{snapshotSavedAt:stored.savedAt,checkToken,checkedAt:Date.now()});
            if(!active())return;
            lastLoadedAt=Date.now();return 'updated';
        }
        for (let index = 0; index < pageCount; index++) {
            const page = await localDB.load(key + ':page:' + index);
            if (!active()) return;
            if (!Array.isArray(page)) {
                await localDB.save(key + ':pending', null);
                throw new Error('Не вдалося відновити завантаження каталогу');
            }
            pages.push(page);
        }
        const seen = new Set(pages.flatMap(page => page.map(item => item.id)));
        const base = apiBase + '/goods?offline=1&fingerprints=1&u=' + encodeURIComponent(user.id);
        let offset = pages.reduce((total, page) => total + page.length, 0);
        let catalogChanged = !!(resume && pageCount);
        do {
            renderCatalogActivity('Оновлюємо каталог… · ' + fmt(seen.size) + ' товарів');
            const previous = savedPages.get(cursor);
            const fingerprint = previous ? '&fingerprint=' + encodeURIComponent(previous.fingerprint) : '';
            const response = checkedPages.has(cursor) ? {ok:true,page:checkedPages.get(cursor)}
                : await fetchCatalogPage(base + '&cursor=' + encodeURIComponent(cursor) + fingerprint, controller.signal);
            if (!active()) return;
            serverResponded = true;
            if (!response.ok) return {kind:'http', status:response.status, cursor};
            const page = response.page;
            if (page?.schema !== 1) return 'catalog-schema';
            const reuse = page.unchanged === true && previous && previous.fingerprint === page.fingerprint;
            if (!reuse) catalogChanged = true;
            const rows = reuse ? stored.items.slice(previous.offset, previous.offset + previous.count) : page.items;
            if (!Array.isArray(rows) || typeof page.next_cursor !== 'string' ||
                (page.next_cursor && (!rows.length || !/^\d+$/.test(page.next_cursor) || (cursor && Number(page.next_cursor) <= Number(cursor))))) {
                throw new Error('1С не повернула сторінку офлайн-каталогу');
            }
            const items = reuse ? rows : rows.map(raw => {
                if (!raw || typeof raw.id !== 'string' || typeof raw.code !== 'string' ||
                    typeof raw.name !== 'string' || !Array.isArray(raw.barcodes) || !Array.isArray(raw.stock_locations)) {
                    throw new Error('Пошкоджена позиція офлайн-каталогу');
                }
                return normalizeGoods(raw);
            });
            for (const item of items) {
                if (!item.id || !item.code || item.type !== 'item' || seen.has(item.id)) {
                    await localDB.save(key + ':pending', null);
                    throw new Error('Некоректні дані офлайн-каталогу');
                }
                seen.add(item.id);
            }
            pages.push(items);
            if (typeof page.fingerprint === 'string' && page.fingerprint) {
                pageInfo.push({cursor, fingerprint:page.fingerprint, offset, count:items.length});
            }
            offset += items.length;
            cursor = page.next_cursor;
            if (cursor && !checkedPages.size) {
                // сначала сохраняем порцию, потом курсор для следующей попытки
                const index=pageCount++,checkpoint={cursor,pageCount,startedAt,pageInfo,checkToken};
                if(localDB.saveCatalogCheckpoint)await localDB.saveCatalogCheckpoint(key,index,items,checkpoint);
                else {await localDB.save(key+':page:'+index,items);if(!active())return;await localDB.save(key+':pending',checkpoint);}
                if(!active())return;
            }
        } while (cursor && active());
        if (!active()) return;
        if (!catalogChanged && checkedPages.size) {
            await localDB.save(key + ':checked', {snapshotSavedAt:stored.savedAt,checkToken,checkedAt:Date.now()});
            if (!active()) return;
            lastLoadedAt = Date.now();
            setConnectionStatus(true);
            return 'updated';
        }
        // заменяем рабочий каталог только после получения всех порций
        const saved = {items: pages.flat(), savedAt: Date.now(), pageInfo, ...(checkToken ? {checkToken} : {})};
        await localDB.commitCatalog(key, saved);
        if (!active()) return;
        catalogSnapshot=saved;catalogSnapshotUser=user.id;
        applyCatalog(saved);
        lastLoadedAt = saved.savedAt;
        setConnectionStatus(true);
        refreshInitialCatalogSearch();
        return 'updated';
    } catch (error) {
        if (!active()) return;
        if (!serverResponded && error.name === 'AbortError') {
            setConnectionStatus(false);
            return 'timeout';
        }
        if (!serverResponded && error instanceof TypeError) {
            setConnectionStatus(false);
            return 'network';
        }
        if (!catalogSavedAt) renderCatalogStatus('Підключіться до мережі магазину й натисніть «Оновити дані»');
        if (!silent && !manual && !catalogSavedAt) showToast('Не вдалося завантажити повний каталог', true);
        return 'failed';
    } finally {
        if (active()) {
            isLoading = false;
            if (serverResponded) setConnectionStatus(true);
            else renderStatus();
        }
    }
}

async function fetchCatalogBatches(pageInfo, user, signal, active, batchSize = 3, concurrency = 2) {
    const size = Number.isInteger(batchSize) && batchSize > 0 ? Math.min(batchSize, 6) : 3;
    const workers = Number.isInteger(concurrency) && concurrency > 0 ? Math.min(concurrency, 2) : 2;
    const started = Date.now();
    const metrics = {requests:0,pages:pageInfo.length,batch_size:size,workers,profiled_batches:0,cache_hits:0,rebuilt:0,lock_ms:0,data_ms:0,cache_write_ms:0,server_total_ms:0,elapsed_ms:0,complete:false};
    lastCatalogCheckMetrics = metrics;
    const queue=[];
    for (let index=0; index<pageInfo.length; index+=size) queue.push(pageInfo.slice(index,index+size).map(({cursor,fingerprint})=>({cursor,fingerprint})));
    const pages=new Map();
    let completed=0;
    let failed=false;
    const worker=async()=>{
        while (queue.length && active() && !failed) {
            const batch=queue.shift();
            metrics.requests++;
            const response=await fetchCatalogPage(apiBase+'/goods?check_pages='+encodeURIComponent(JSON.stringify(batch))+'&u='+encodeURIComponent(user.id),signal);
            if (!active()) return;
            if (!response.ok || response.page?.schema !== 1 || !Array.isArray(response.page.pages) || response.page.pages.length !== batch.length) throw new Error('Не вдалося перевірити порції каталогу');
            const timings = response.page.timings;
            if (timings && Number.isFinite(timings.total_ms)) {
                metrics.profiled_batches++;
                metrics.server_total_ms += Math.max(0, timings.total_ms);
                for (const key of ['cache_hits','rebuilt','lock_ms','data_ms','cache_write_ms']) if (Number.isFinite(timings[key])) metrics[key] += Math.max(0, timings[key]);
            }
            for (const expected of batch) {
                const matches=response.page.pages.filter(page=>page?.cursor === expected.cursor);
                if (matches.length !== 1 || matches[0].schema !== 1) throw new Error('Некоректний пакет каталогу');
                pages.set(expected.cursor,matches[0]);
            }
            completed+=batch.length;
            renderCatalogActivity('Перевіряємо зміни · '+completed+' із '+pageInfo.length+' порцій');
        }
    };
    const run=async()=>{ try { await worker(); } catch(error) { failed=true; throw error; } };
    const results=await Promise.allSettled(Array.from({length:workers},()=>run()));
    metrics.elapsed_ms = Date.now() - started;
    const failure=results.find(result=>result.status === 'rejected');
    if (failure) throw failure.reason;
    metrics.complete = true;
    return pages;
}

async function fetchCatalogPage(url, signal) {
    const timeout = new AbortController();
    const abort = () => timeout.abort();
    signal.addEventListener('abort', abort, {once:true});
    if (signal.aborted) abort();
    const timer = setTimeout(abort, APP_CONFIG.loadTimeoutMs);
    try {
        const response = await fetchFrom1C(url, {cache:'no-store', signal:timeout.signal});
        if (!response.ok) return {ok:false, status:response.status};
        try {
            return {ok:true, page:await response.json()};
        } catch (error) {
            if (error.name === 'AbortError') throw error;
            return {ok:true, page:null};
        }
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
    }
}

function applyCatalog(saved) {
    for(const item of saved.items)pendingCreatedGoods.delete(item.id);
    goodsData = [...saved.items,...pendingCreatedGoods.values()];
    goodsIndexBuilt = false;
    catalogSavedAt = saved.savedAt;
    lastLoadedAt = saved.savedAt;
    _dataRevision++;
    renderCatalogStatus('Готовий офлайн · ' + fmt(saved.items.length) + ' товарів · збережено ' + new Date(saved.savedAt).toLocaleString('uk-UA', {dateStyle:'short', timeStyle:'short'}));
}

function refreshInitialCatalogSearch() {
    const query = document.getElementById('goodsSearch')?.value?.trim();
    if (query) runGoodsSearch(query);
}

// приводит ответы справочника и поиска к единому виду, сохраняя признак группы
function normalizeGoods(raw) {
    return {
        type: raw.type === 'folder' ? 'folder' : 'item',
        id: String(raw.id ?? raw.Code ?? ''),
        code: String(raw.code ?? raw.Code ?? ''),
        name: String(raw.name ?? raw.Name ?? ''),
        price: Number(raw.price ?? raw.Price ?? 0) || 0,
        stock: raw.stock != null ? Number(raw.stock) : (raw.Quantity != null ? Number(raw.Quantity) : null),
        barcode: String(raw.barcode ?? raw.Barcode ?? raw.Штрихкод ?? raw.barcodes?.[0] ?? '').trim(),
        barcodes: Array.isArray(raw.barcodes) ? raw.barcodes.map(String) : [],
        stockLocations: Array.isArray(raw.stock_locations ?? raw.stockLocations) ? (raw.stock_locations ?? raw.stockLocations) : null
    };
}
