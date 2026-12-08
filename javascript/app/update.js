let appUpdateCheck = null;

function checkAppUpdate(manual = false) {
    return appUpdateCheck?.(manual);
}

function appUpdateWorkspaceBusy() {
    return document.visibilityState === 'hidden' ||
        !!document.querySelector?.('.modal-overlay.active, dialog[open]') ||
        (typeof shipmentSending !== 'undefined' && shipmentSending) ||
        (typeof shipmentReviewPending !== 'undefined' && shipmentReviewPending) ||
        (typeof receiptState !== 'undefined' && (receiptState.saving || receiptState.review)) ||
        (typeof receiptPositionActive === 'function' && receiptPositionActive());
}

function initAppUpdate() {
    const updater = window.Capacitor?.Plugins?.AppUpdate;
    const button = document.getElementById('appUpdateBtn');
    if (!updater || !button) return;
    const downloadLink = document.getElementById('downloadApkLink');
    if (downloadLink) downloadLink.hidden = true;
    button.hidden = false;
    let checkedAutomatically = false;
    let retryAfter = 0;
    appUpdateCheck = async manual => {
        if (!manual && checkedAutomatically) return;
        if (!manual && Date.now() < retryAfter) return;
        if (!manual && appUpdateWorkspaceBusy()) return;
        if (button.disabled) return;
        const user = typeof currentUser === 'undefined' ? null : currentUser;
        button.disabled = true;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        try {
            const installed = await updater.getVersion();
            const response = await fetch('https://api.github.com/repos/linbtwq/progresselectro/releases/latest', {
                cache: 'no-store', signal: controller.signal
            });
            if (response.status === 404) {
                checkedAutomatically = true;
                if (manual) showToast('Оновлень поки немає');
                return;
            }
            if (!response.ok) throw new Error('release');
            const release = await response.json();
            clearTimeout(timeout);
            if (user && user !== currentUser) return;
            const match = /^android-(\d+)$/.exec(release.tag_name);
            const asset = release.assets?.find(item => item.name === 'ProgresElectro.apk' && item.state === 'uploaded');
            const versionCode = Number(match?.[1]);
            if (!asset || !Number.isSafeInteger(versionCode)) throw new Error('release');
            if (versionCode <= installed.versionCode) {
                checkedAutomatically = true;
                if (manual) showToast('У вас остання версія');
                return;
            }
            // фоновая проверка не прерывает сканирование, ввод и отправку документов
            if (!manual && appUpdateWorkspaceBusy()) return;
            checkedAutomatically = true;
            if (manual) closeSettingsPanel();
            const confirmed = await showConfirmDialog({
                title: 'Доступне оновлення',
                message: 'Завантажити новий APK? Після завантаження відкрийте файл, щоб оновити застосунок.',
                okText: 'Завантажити', cancelText: 'Пізніше'
            });
            if (confirmed && (!user || user === currentUser)) await updater.download({versionCode});
        } catch {
            retryAfter = Date.now() + 5 * 60 * 1000;
            if (manual) showToast('Не вдалося перевірити або завантажити оновлення', true);
        } finally {
            clearTimeout(timeout);
            button.disabled = false;
        }
    };
    button.addEventListener('click', () => checkAppUpdate(true));
}
