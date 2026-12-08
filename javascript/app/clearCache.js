// ============================================================
// javascript/app/clearCache.js
//
// назначение
// этот файл отвечает за кнопку очистки кеша.
//
// ответственность
// - проверить что очередь пуста перед очисткой
// - спросить подтверждение через диалог
// - удалить кеши service worker
// - очистить indexedDB кроме очереди
// - сохранить пользовательские настройки и очередь
// - перезагрузить страницу
//
// зависимости
// - core/queue.js дает readQueue и QUEUE_LS_KEY, FAILED_LS_KEY
// - core/storage.js дает clearLocalDb
// - ui/dialog.js дает showConfirmDialog
// ============================================================


// ============================================================
// блок 1. инициализация кнопки
//
// если в очереди есть неотправленные записи, чистить нельзя.
// иначе показываем подтверждение и чистим.
//
// сохраняем пользователя, тему, режим поиска, очередь,
// список отклоненных и блокировки точек
// ============================================================

function initClearCacheButton() {
    const btn = document.getElementById('clearCacheBtn')
    if (!btn) return

    btn.addEventListener('click', async () => {
        if (btn.disabled) return;
        btn.disabled = true;
        const previousText = btn.textContent;
        closeSettingsPanel();
        // защищаем неотправленные записи от случайного удаления
        if (readQueue().length > 0) {
            await showConfirmDialog({
                title: 'Помилка',
                message: 'Неможливо очистити кеш: є невідправлені дані. Дочекайтеся появи мережі.',
                cancelText: 'Закрити'
            })
            btn.disabled = false;
            return
        }

        const ok = await showConfirmDialog({
            title: 'Очистити кеш?',
            message: 'Сторінка перезавантажиться. Авторизація залишиться.',
            details: ['Буде очищено каталог і кеш файлів', 'Накладні та введені кількості залишаться на пристрої'],
            okText: 'Очистити',
            cancelText: 'Скасувати',
            danger: true
        })
        if (!ok) { btn.disabled = false; return }

        btn.disabled = true
        btn.textContent = '⏳'

        try {
            // удаляем кешированные ресурсы приложения
            if ('caches' in window) {
                const keys = await caches.keys()
                await Promise.all(keys.filter(k => k.startsWith('progres-electro-v')).map(k => caches.delete(k)))
            }

            await clearLocalDb(true)

            // каталог хранится в IndexedDB. Настройки, адрес 1С и черновики
            // в localStorage не являются кешем и не требуют удаления.

        } catch (e) {
            console.warn('[clear cache]', e)
            btn.disabled = false;
            btn.textContent = previousText;
            showToast('Не вдалося повністю очистити кеш. Спробуйте ще раз; налаштування та чернетки збережено.', true);
            return;
        }

        setTimeout(() => location.reload(), 300)
    })
}
