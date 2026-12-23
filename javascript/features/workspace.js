// дополнительные действия истории, сканера и проверки связи
async function shareWorkspaceFile(name, text, mime = 'text/plain') {
    const native = window.Capacitor?.Plugins?.AppFiles;
    if (native) { await native.share({name,text,mime}); return; }
    const file = new File([text], name, {type:mime});
    if (navigator.canShare?.({files:[file]})) { await navigator.share({files:[file]}); return; }
    const url = URL.createObjectURL(file);
    const anchor = document.createElement('a'); anchor.href=url; anchor.download=name; document.body.append(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}

let unmatchedScan = null;
function showUnmatchedBarcode(code, user) {
    if (!/^[0-9A-Za-z .$/+%_-]{1,30}$/.test(code)) return;
    const container=document.getElementById('resultsContainer');
    const button=document.createElement('button'); button.type='button'; button.className='action-btn btn-secondary'; button.textContent='Знайти товар і додати цей штрихкод';
    button.addEventListener('click',()=>{ if (currentUser !== user) return; unmatchedScan={code,user}; openCatalogPage(true); showToast('Знайдіть потрібний товар і відкрийте його картку'); });
    container.append(button);
}

function offerUnmatchedBarcode(dialog, user) {
    const pending=unmatchedScan;
    if (!pending || pending.user !== user) return;
    const section=dialog.querySelector('.goods-barcodes');
    const add=section.querySelector('[data-barcode-add]');
    const form=section.querySelector('form');
    const input=form.querySelector('input');
    const button=document.createElement('button'); button.type='button'; button.className='action-btn btn-secondary'; button.textContent='Підставити сканований код '+pending.code;
    button.addEventListener('click',()=>{
        if (currentUser !== user || unmatchedScan!==pending || add.disabled || add.hidden) return;
        section.open=true;
        add.click();
        if(form.hidden)return;
        input.value=pending.code;
        unmatchedScan=null;
        button.remove();
        input.focus();
    });
    section.before(button);
}

let connectionReport = '';
async function diagnoseConnection() {
    const button=document.getElementById('diagnoseBtn'), output=document.getElementById('connectionReport');
    if (!currentUser || button.disabled) return;
    const user=currentUser;
    button.disabled=true; output.hidden=false; output.textContent='Перевіряємо зв’язок із 1С…';
    const started=Date.now();
    let result;
    try {
        const response=await fetchWithTimeout(apiBase+'/goods?sync=state', {cache:'no-store',headers:{'X-User-Code':user.id}});
        if (response.ok) {
            const data=await response.json();
            result=data?.catalog_mode ? '1С відповідає. Обмін доступний.' : '1С відповідає. Перевірте версію HTTP-модуля.';
        } else result=[401,403].includes(response.status) ? '1С відхилила доступ. Перевірте права співробітника (HTTP '+response.status+').' : 'Помилка HTTP-модуля або публікації: HTTP '+response.status+'.';
    } catch (error) {
        result=error.name === 'AbortError' ? 'Час очікування відповіді 1С вичерпано.' : 'Не вдалося зв’язатися з 1С. Перевірте Wi-Fi магазину, адресу сервера та дозвіл на локальну мережу.';
        if (!navigator.onLine) result='Пристрій повідомляє, що мережі немає. Підключіться до Wi-Fi магазину.';
        else if (!window.Capacitor?.isNativePlatform?.()) {
            for (const name of ['local-network-access','local-network']) {
                try { const permission=await navigator.permissions?.query({name}); if (permission?.state === 'denied') result='Браузер заборонив локальну мережу. Дозвольте доступ у налаштуваннях сайту.'; } catch {}
            }
        }
    } finally { button.disabled=false; }
    if (currentUser !== user) return;
    // в отчёт не попадают пин, код сотрудника, заголовки и тело запросов
    const server=new URL(apiBase);
    connectionReport=['Прогрес Електро '+APP_VERSION,new Date().toISOString(),result,'Час перевірки: '+(Date.now()-started)+' мс','Сервер: '+server.protocol+'//'+server.host+server.pathname,'Клієнт: '+(window.Capacitor?.isNativePlatform?.() ? 'Android APK' : 'Браузер'),'Каталог: '+goodsData.length+' товарів',navigator.userAgent].join('\n');
    if (typeof lastCatalogCheckMetrics !== 'undefined' && lastCatalogCheckMetrics) {
        const metrics = lastCatalogCheckMetrics;
        connectionReport += '\nОстання перевірка каталогу: '+metrics.elapsed_ms+' мс · запитів: '+metrics.requests+' · порцій: '+metrics.pages;
        if (metrics.profiled_batches) connectionReport += '\nСервер: кеш '+metrics.cache_hits+' · перебудовано '+metrics.rebuilt+' · очікування блокування '+metrics.lock_ms+' мс · дані '+metrics.data_ms+' мс · запис кешу '+metrics.cache_write_ms+' мс';
        else connectionReport += '\nДля серверних замірів оновіть HTTP-модуль.';
    }
    output.textContent=connectionReport;
    document.getElementById('copyReportBtn').hidden=false;
}

function initConnectionDiagnostics() {
    document.getElementById('diagnoseBtn').addEventListener('click',diagnoseConnection);
    document.getElementById('copyReportBtn').addEventListener('click',async () => {
        try { if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(connectionReport); showToast('Звіт скопійовано'); } else await shareWorkspaceFile('ProgresElectro-connection.txt',connectionReport); }
        catch { showToast('Не вдалося скопіювати. Виділіть текст звіту або повторіть спробу.',true); }
    });
}
