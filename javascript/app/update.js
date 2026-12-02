let appUpdateCheck = null;

function checkAppUpdate(manual = false) {
    return appUpdateCheck?.(manual);
}

function initAppUpdate() {
    const updater = window.Capacitor?.Plugins?.AppUpdate;
    const button = document.getElementById('appUpdateBtn');
    if (!updater || !button) return;
    const downloadLink = document.getElementById('downloadApkLink');
    if (downloadLink) downloadLink.hidden = true;
    button.hidden = false;
    let checkedAutomatically = false;
    appUpdateCheck = async manual => {
        if (!manual && checkedAutomatically) return;
        if (button.disabled) return;
        button.disabled = true;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        try {
            const installed = await updater.getVersion();
            const response = await fetch('https://api.github.com/repos/linbtwq/progresselectro/releases/latest', {
                cache: 'no-store', signal: controller.signal
            });
            if (response.status === 404) {
                if (manual) showToast('Оновлень поки немає');
                return;
            }
            if (!response.ok) throw new Error('release');
            const release = await response.json();
            const match = /^android-(\d+)$/.exec(release.tag_name);
            const asset = release.assets?.find(item => item.name === 'ProgresElectro.apk' && item.state === 'uploaded');
            const versionCode = Number(match?.[1]);
            if (!asset || !Number.isSafeInteger(versionCode)) throw new Error('release');
            checkedAutomatically = true;
            if (versionCode <= installed.versionCode) {
                if (manual) showToast('У вас остання версія');
                return;
            }
            closeSettingsPanel();
            const confirmed = await showConfirmDialog({
                title: 'Доступне оновлення',
                message: 'Завантажити новий APK? Після завантаження відкрийте файл, щоб оновити застосунок.',
                okText: 'Завантажити', cancelText: 'Пізніше'
            });
            if (confirmed) await updater.download({versionCode});
        } catch {
            if (manual) showToast('Не вдалося перевірити або завантажити оновлення', true);
        } finally {
            clearTimeout(timeout);
            button.disabled = false;
        }
    };
    button.addEventListener('click', () => checkAppUpdate(true));
}
