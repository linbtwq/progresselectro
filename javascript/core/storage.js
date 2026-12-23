// ============================================================
// javascript/core/storage.js
//
// назначение
// этот файл отвечает за локальное хранилище приложения.
//
// ответственность
// - работать с indexedDB для кеша справочника и ассортимента
// - читать и писать локальные блокировки точек в localStorage
// - очищать кеш indexedDB кроме очереди и отклоненных записей
//
// особенности
// блокировки читаются часто, поэтому в памяти держится кеш
// срок жизни кеша одна секунда
//
// зависимости
// - core/utils.js для readJsonSafe
// ============================================================


// ============================================================
// блок 1. обертка над indexedDB
//
// одна база, одно хранилище ключ значение.
// версия схемы первая, апгрейд не нужен.
// ============================================================

const localDB = {
    name: 'CoffeeMetersDB',
    store: 'cache',
    _db: null,

    // открывает базу или возвращает уже открытую
    async getDb() {
        if (this._db) return this._db

        return new Promise((resolve, reject) => {
            const req = indexedDB.open(this.name, 1)
            req.onupgradeneeded = e => e.target.result.createObjectStore(this.store)
            req.onsuccess = () => {
                this._db = req.result
                resolve(req.result)
            }
            req.onerror = () => reject(req.error)
        })
    },

    // сохраняет значение по ключу
    async save(key, data) {
        const db = await this.getDb()
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.store, 'readwrite')
            tx.objectStore(this.store).put(data, key)
            tx.oncomplete = () => resolve()
            tx.onerror = () => reject(tx.error)
        })
    },

    // сохраняем полный каталог и убираем промежуточные порции одной транзакцией
    async commitCatalog(key, snapshot, changedPhotoCodes = []) {
        const db = await this.getDb()
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.store, 'readwrite')
            const store = tx.objectStore(this.store)
            store.put(snapshot, key)
            store.put({savedAt:snapshot.savedAt}, key + ':meta')
            const user = key.slice('catalog:v1:'.length)
            const createdKey = 'catalog:created:' + user
            const created = store.get(createdKey)
            created.onsuccess = () => {
                if (!Array.isArray(created.result)) return
                const confirmed = new Set(snapshot.items.map(item => item.id))
                const pending = created.result.filter(item => !confirmed.has(item.id))
                if (pending.length) store.put(pending, createdKey)
                else store.delete(createdKey)
            }
            for (const code of changedPhotoCodes) store.delete('catalogPhoto:' + user + ':' + code)
            store.delete(key + ':pending')
            store.delete(IDBKeyRange.bound(key + ':page:', key + ':page:\uffff'))
            tx.oncomplete = resolve
            tx.onabort = () => reject(tx.error)
        })
    },

    // New items are kept separately until a server snapshot includes them.
    async saveCreatedGoods(user, item) {
        const db = await this.getDb()
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.store, 'readwrite'), store = tx.objectStore(this.store)
            const key = 'catalog:created:' + user
            const request = store.get(key)
            request.onsuccess = () => {
                const previous = Array.isArray(request.result) ? request.result : []
                store.put([...previous.filter(product => product.id !== item.id), item], key)
            }
            tx.oncomplete = resolve
            tx.onabort = () => reject(tx.error)
            tx.onerror = () => reject(tx.error)
        })
    },

    // порция и её курсор должны сохраниться вместе, без второй транзакции
    async saveCatalogCheckpoint(key,index,items,checkpoint) {
        const db=await this.getDb()
        return new Promise((resolve,reject)=>{
            const tx=db.transaction(this.store,'readwrite'),store=tx.objectStore(this.store)
            store.put(items,key+':page:'+index);store.put(checkpoint,key+':pending')
            tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error)
        })
    },

    // старому каталогу добавляем маленькую метку версии в той же транзакции
    async loadCatalogSnapshot(key) {
        const db=await this.getDb()
        return new Promise((resolve,reject)=>{
            const tx=db.transaction(this.store,'readwrite'),store=tx.objectStore(this.store),request=store.get(key)
            let snapshot
            request.onsuccess=()=>{snapshot=request.result;if(snapshot)store.put({savedAt:snapshot.savedAt},key+':meta')}
            tx.oncomplete=()=>resolve(snapshot);tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error)
        })
    },

    async saveGoodsBarcodes(user, code, barcodes) {
        const db = await this.getDb()
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.store, 'readwrite')
            const store = tx.objectStore(this.store)
            const key = 'catalog:v1:' + user
            const request = store.get(key)
            const update = items => {
                for (const item of items) {
                    if (item.code === code) { item.barcodes = barcodes; item.barcode = barcodes[0] || '' }
                }
            }
            request.onsuccess = () => {
                const saved = request.result
                if (!Array.isArray(saved?.items)) return
                update(saved.items)
                store.put(saved, key)
            }
            const createdKey = 'catalog:created:' + user
            const created = store.get(createdKey)
            created.onsuccess = () => {
                if (!Array.isArray(created.result)) return
                update(created.result)
                store.put(created.result, createdKey)
            }
            tx.oncomplete = resolve
            tx.onabort = () => reject(tx.error)
            tx.onerror = () => reject(tx.error)
        })
    },

    async remove(key) {
        const db=await this.getDb();
        return new Promise((resolve,reject)=>{
            const tx=db.transaction(this.store,'readwrite');tx.objectStore(this.store).delete(key);
            tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);
        });
    },

    async keys(prefix) {
        const db=await this.getDb();
        return new Promise((resolve,reject)=>{
            const tx=db.transaction(this.store,'readonly');
            const request=tx.objectStore(this.store).getAllKeys(IDBKeyRange.bound(prefix,prefix+'\uffff'));
            request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
        });
    },

    // читает значение по ключу
    async load(key) {
        const db = await this.getDb()
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.store, 'readonly')
            const req = tx.objectStore(this.store).get(key)
            req.onsuccess = () => resolve(req.result)
            req.onerror = () => reject(tx.error)
        })
    }
}

// очищает кеш приложения, сохраняя очередь и отклоненные записи
// ключи очереди импортируются как глобальные из core/queue.js
// storage.js грузится до queue.js (в index.html порядок utils → storage → api → queue → locks → state).
// работает только потому, что QUEUE_DB_KEY и FAILED_DB_KEY
// используются внутри clearLocalDb в момент вызова, а не при загрузке

async function clearLocalDb(throwOnError = false) {
    try {
        const db = await localDB.getDb()

        await new Promise((resolve, reject) => {
            const tx = db.transaction(localDB.store, 'readwrite')
            const store = tx.objectStore(localDB.store)
            const req = store.getAllKeys()

            req.onsuccess = () => {
                for (const key of req.result || []) {
                    if (key !== QUEUE_DB_KEY && key !== FAILED_DB_KEY && !String(key).startsWith('own:catalogPhoto:') && !String(key).startsWith('receipt:v1:') && !String(key).startsWith('receipts:index:') && !String(key).startsWith('receipts:queries:')) {
                        store.delete(key)
                    }
                }
            }

            tx.oncomplete = () => resolve()
            tx.onerror = () => reject(tx.error)
            tx.onabort = () => reject(tx.error)
        })
    } catch (e) {
        console.warn('[clearLocalDb]', e)
        if (throwOnError) throw e
    }
}

// публикуем в window чтобы auth.js мог вызвать при выходе
window.clearLocalDb = clearLocalDb


// ============================================================
// блок 2. локальные блокировки точек
//
// блокировки хранятся в localStorage под ключом pointLocks.
// чтобы не читать их на каждый рендер карточки держим кеш в памяти.
// срок жизни кеша одна секунда, этого достаточно для отзывчивости.
// ============================================================

let _locksCache = null
let _locksCacheAt = 0

// читает блокировки из localStorage или из памяти
function getLocks() {
    const now = Date.now()
    // используем свежую копию из памяти
    if (_locksCache && now - _locksCacheAt < 1000) return _locksCache

    try {
        _locksCache = JSON.parse(localStorage.getItem('pointLocks')) || {}
    } catch (e) {
        _locksCache = {}
    }

    _locksCacheAt = now
    return _locksCache
}

// сохраняет блокировки и обновляет кеш
function saveLocks(locks) {
    localStorage.setItem('pointLocks', JSON.stringify(locks))
    _locksCache = locks
    _locksCacheAt = Date.now()
}
