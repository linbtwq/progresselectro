function initAppUpdate() {
    const updater = window.Capacitor?.Plugins?.AppUpdate;
    const button = document.getElementById('appUpdateBtn');
    if (!updater || !button) return;
    button.hidden = false;
    button.addEventListener('click', async () => {
        if (button.disabled) return;
        button.disabled = true;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        try {
            const installed = await updater.getVersion();
            const response = await fetch('https://api.github.com/repos/linbtwq/progresselectro/releases/latest', {
                cache: 'no-store', signal: controller.signal
            });
            if (response.status === 404) return;
            if (!response.ok) throw new Error('release');
            const release = await response.json();
            const match = /^android-(\d+)$/.exec(release.tag_name);
            const asset = release.assets?.find(item => item.name === 'ProgresElectro.apk' && item.state === 'uploaded');
            const versionCode = Number(match?.[1]);
            if (!asset || !Number.isSafeInteger(versionCode) || versionCode <= installed.versionCode) return;
            closeSettingsPanel();
            const confirmed = await showConfirmDialog({
                title: 'Доступне оновлення',
                message: 'Завантажити новий APK? Після завантаження відкрийте файл, щоб оновити застосунок.',
                okText: 'Завантажити', cancelText: 'Пізніше'
            });
            if (confirmed) await updater.download({versionCode});
        } catch {
            showToast('Не вдалося перевірити або завантажити оновлення', true);
        } finally {
            clearTimeout(timeout);
            button.disabled = false;
        }
    });
}
