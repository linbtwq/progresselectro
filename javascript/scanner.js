// ============================================================
// javascript/scanner.js
//
// назначение
// этот файл отвечает за сканирование штрих-кодов.
//
// ответственность
// - открыть камеру устройства
// - распознать QR-код или штрих-код
// - вставить результат в строку поиска номенклатуры
//
// особенности
// нативный BarcodeDetector есть не везде.
// на ios safari и части firefox его нет вообще.
// поэтому подключаем полифилл: barcode-polyfill.js + zbar-wasm.js.
// полифилл экспортирует класс BarcodeDetectorPolyfill в глобальной области.
// если ни нативного, ни полифилла нет — показываем тост и выходим.
//
// порядок подключения в index.html:
//   zbar-wasm.js -> barcode-polyfill.js -> scanner.js
// полифилл тянет zbar.wasm с cdn при первом детекторе,
// значит первый скан требует интернет.
//
// зависимости
// - BarcodeDetector API (chrome на android) или BarcodeDetectorPolyfill
// - goods.js для searchGoodsByBarcode
// - ui/toast.js для showToast
// ============================================================

// состояние сканера
// пока сканер открыт, эти переменные живут.
// после closeBarcodeScanner всё обнуляется.
let _scanSession = 0;
let _videoStream = null;
let _scanTimerId = null;
let _barcodeDetector = null;
let _scanInFlight = false;

// короткий бип на успешный скан
// на ios вибро нет, без звука пользователь не поймёт что сработало
let _scanAudioCtx = null;

function playScanBeep() {
    try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        if (!_scanAudioCtx) _scanAudioCtx = new Ctx();
        if (_scanAudioCtx.state === 'suspended') _scanAudioCtx.resume();

        const t = _scanAudioCtx.currentTime;
        const osc = _scanAudioCtx.createOscillator();
        const gain = _scanAudioCtx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, t);
        osc.frequency.setValueAtTime(1320, t + 0.06);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.exponentialRampToValueAtTime(0.1, t + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);

        osc.connect(gain).connect(_scanAudioCtx.destination);
        osc.start(t);
        osc.stop(t + 0.15);
    } catch (e) {}
}

// ============================================================
// блок 1. выбор класса детектора
//
// порядок такой
// 1. нативный BarcodeDetector (chrome на android)
// 2. полифилл BarcodeDetectorPolyfill (ios/firefox с wasm)
// 3. null значит ни того ни другого нет
//
// возвращаем сам класс а не инстанс,
// потому что форматы поддерживаемые мы узнаём до создания.
// ============================================================

function resolveBarcodeDetectorClass() {
    if (typeof window !== 'undefined' && window.BarcodeDetector) {
        return window.BarcodeDetector;
    }
    if (typeof barcodeDetectorPolyfill !== 'undefined' && barcodeDetectorPolyfill.BarcodeDetectorPolyfill) {
        return barcodeDetectorPolyfill.BarcodeDetectorPolyfill;
    }
    return null;
}

// ============================================================
// блок 2. открытие камеры
// ============================================================

let lastBatchBarcode = '';
let emptyScanFrames = 0;
let scannerResultHandler = null;
let scannerCloseHandler = null;
let scannerCanScan = null;
let scannerContinuous = false;
let scannerLastAcceptedAt = 0;

async function openBarcodeScanner(continueBatch = false, onResult = null, options = {}) {
    // сначала решаем каким классом будем пользоваться
    const DetectorClass = resolveBarcodeDetectorClass();
    if (!DetectorClass) {
        if (typeof showToast === 'function') {
            showToast('На жаль, ваш браузер не підтримує сканер штрих-кодів. Введіть код вручну.', true);
        }
        return;
    }

    // создаем оверлей со сканером, если его еще нет
    let overlay = document.getElementById('barcodeScannerOverlay');

    // защита от двойного клика
    if (overlay && overlay.classList.contains('active')) return;
    scannerResultHandler = onResult;
    scannerCloseHandler = options.onClose || null;
    scannerCanScan = options.canScan || null;
    scannerContinuous = options.continuous === true;
    if (continueBatch !== true) lastBatchBarcode = '';
    emptyScanFrames = 0;

    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'barcodeScannerOverlay';
        overlay.className = 'modal-overlay';
        overlay.innerHTML = `
            <div class="scanner-box" role="dialog" aria-modal="true" aria-label="Сканування товарів">
                <video id="scannerVideo" playsinline></video>
                <div class="scanner-overlay">
                    <div class="scanner-target">
                        <div class="scanner-laser"></div>
                    </div>
                    <p class="scanner-hint">Наведіть камеру на штрих-код</p>
                </div>
                <button id="scannerCloseBtn" type="button">Завершити сканування</button>
                <div class="scanner-controls"><button type="button" id="scannerTorch" hidden aria-pressed="false">Ліхтарик</button><label id="scannerZoomLabel" hidden>Збільшення<input type="range" id="scannerZoom" aria-label="Збільшення камери"></label></div>
            </div>
        `;
        document.body.appendChild(overlay);

        overlay.querySelector('#scannerCloseBtn').addEventListener('click', closeBarcodeScanner);
        // закрытие по клику вне видео (на черном фоне)
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeBarcodeScanner();
        });
    }

    // в приёмке камера находится прямо под карточкой текущего товара
    const inline=!!options.mount;
    overlay.classList.toggle('scanner-inline',inline);
    (options.mount || document.body).appendChild(overlay);
    const box=overlay.querySelector('.scanner-box');
    box.setAttribute('role',inline ? 'region' : 'dialog');
    if(inline)box.removeAttribute('aria-modal');else box.setAttribute('aria-modal','true');
    const session = ++_scanSession;
    const oldResult=overlay.querySelector?.('#receiptCameraResult');
    if(oldResult)oldResult.remove();
    const hint=overlay.querySelector?.('.scanner-hint');
    if(hint)hint.textContent=scannerContinuous ? 'Скануйте товар. Для повтору приберіть код із кадру.' : 'Наведіть камеру на штрих-код';
    overlay.classList.add('active');
    overlay.querySelector?.('#scannerCloseBtn')?.focus();

    try {
        // запрашиваем камеру (facingMode: environment - задняя камера)
        const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'environment' }
        });

        if (session !== _scanSession) {
            stream.getTracks().forEach(track => track.stop());
            return;
        }
        _videoStream = stream;
        const video = document.getElementById('scannerVideo');
        video.srcObject = _videoStream;
        await video.play();
        if (session !== _scanSession) return;

        // настраиваем детектор.
        // запрашиваем поддерживаемые форматы у самого класса,
        // чтобы не уронить конструктор полифилла лишними именами.
        initScannerControls(stream, session);
        const desiredFormats = ['qr_code', 'ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e'];
        let formats = desiredFormats;

        if (typeof DetectorClass.getSupportedFormats === 'function') {
            const available = await DetectorClass.getSupportedFormats();
            formats = desiredFormats.filter(f => available.includes(f));
            // если нужных форматов нет, но какие-то есть — берём всё что умеет
            if (formats.length === 0) formats = available;
        }

        // пустой список форматов роняет конструктор.
        // поэтому проверяем и не запускаем скан если совсем ничего нет.
        if (session !== _scanSession) return;
        if (!formats || formats.length === 0) {
            if (typeof showToast === 'function') {
                showToast('Сканер штрих-кодів не підтримує жодного формату', true);
            }
            closeBarcodeScanner();
            return;
        }

        if (session !== _scanSession) return;
        _barcodeDetector = new DetectorClass({ formats });

        startScanLoop();

    } catch (err) {
        if (session !== _scanSession) return;
        console.error('Помилка камери:', err);
        if (typeof showToast === 'function') {
            showToast('Немає доступу до камери або вона зайнята іншим додатком', true);
        }
        closeBarcodeScanner();
    }
}

// ============================================================
// блок 3. цикл распознавания
//
// защита от параллельных detect().
// если видео на паузе — не убиваем цикл, а ждём.
// между кадрами пауза 150 мс чтобы не жечь батарею.
// ============================================================

async function startScanLoop() {
    _scanTimerId = null;
    const session = _scanSession;
    if (!_barcodeDetector || !document.getElementById('barcodeScannerOverlay')?.classList.contains('active')) return;
    const video = document.getElementById('scannerVideo');
    if (!video) return;
    if (video.ended) return;

    if (video.paused) {
        _scanTimerId = setTimeout(startScanLoop, 300);
        return;
    }

    // видео остаётся живым, но во время ввода количества распознавание ждёт
    if(scannerCanScan && !scannerCanScan()){
        _scanTimerId=setTimeout(startScanLoop,200);
        return;
    }

    if (_scanInFlight) {
        _scanTimerId = setTimeout(startScanLoop, 80);
        return;
    }

    _scanInFlight = true;
    try {
        const barcodes = await _barcodeDetector.detect(video);
        if (session !== _scanSession) return;

        if(scannerCanScan && !scannerCanScan()){_scanTimerId=setTimeout(startScanLoop,200);return;}

        if (!barcodes?.length && video.readyState >= 2 && ++emptyScanFrames >= (scannerContinuous ? 3 : 2)) {
            lastBatchBarcode = '';
        }
        if (barcodes?.length) {
            emptyScanFrames = 0;
            const code = barcodes[0].rawValue;
            if (code && code !== lastBatchBarcode && (!scannerContinuous || Date.now()-scannerLastAcceptedAt >= 900)) {
                lastBatchBarcode = code;
                scannerLastAcceptedAt = Date.now();
                if (navigator.vibrate) navigator.vibrate(100);
                playScanBeep();

                const resultHandler = scannerResultHandler;
                if(resultHandler && scannerContinuous) {
                    await resultHandler(code);
                    if(session === _scanSession)_scanTimerId=setTimeout(startScanLoop,150);
                    return;
                }
                closeBarcodeScanner();

                if (resultHandler) Promise.resolve().then(() => resultHandler(code)).catch(() => showToast('Не вдалося обробити штрихкод', true));
                else handleBatchBarcode(code).catch(() => showToast('Не вдалося відкрити товар', true));
                return;
            }
        }
    } catch (e) {
        // ошибка распознавания — просто продолжаем
    } finally {
        if (session === _scanSession) _scanInFlight = false;
    }

    if (session === _scanSession) _scanTimerId = setTimeout(startScanLoop, 150);
}

// при одном совпадении сразу открываем карточку, при нескольких просим выбрать товар
async function handleBatchBarcode(code) {
    const user = currentUser;
    const session = _scanSession;
    const search = searchGoodsByBarcode(code);
    const sequence = _searchSeq;
    const items = await search;
    if (!user || user !== currentUser || session !== _scanSession || sequence !== _searchSeq ||
        document.getElementById('catalogPage')?.hidden || getTopModal() || document.querySelector('dialog[open]')) return;
    const results = document.getElementById('resultsContainer');
    if (items?.length === 1) {
        await openGoodsDetails(items[0], results.querySelector('.goods-card'), true);
    } else if (items?.length > 1) {
        results.dataset.scanSelection = '1';
        showToast('Виберіть товар, щоб продовжити сканування');
    }
}

// ============================================================
// блок 4. закрытие сканера
//
// останавливаем таймер, гасим камеру,
// сбрасываем флаг inflight и детектор,
// иначе следующий запуск может подхватить полуживое состояние.
// ============================================================

function initScannerControls(stream, session) {
    const torch=document.getElementById('scannerTorch'), zoom=document.getElementById('scannerZoom'), label=document.getElementById('scannerZoomLabel');
    if (!torch || !zoom || !label) return;
    torch.hidden=true; label.hidden=true; torch.disabled=false; zoom.disabled=false;
    const track=stream.getVideoTracks?.()[0];
    if (!track?.getCapabilities) return;
    let capabilities;
    try { capabilities=track.getCapabilities(); } catch { return; }
    let lit=false;
    torch.setAttribute('aria-pressed','false');
    if (capabilities.torch) {
        torch.hidden=false;
        torch.onclick=async()=>{
            if (session !== _scanSession || torch.disabled) return;
            torch.disabled=true;
            try { await track.applyConstraints({advanced:[{torch:!lit}]}); if (session === _scanSession) { lit=!lit; torch.setAttribute('aria-pressed',String(lit)); } }
            catch { if (session === _scanSession) showToast('Камера не дозволила ввімкнути ліхтарик',true); }
            finally { torch.disabled=false; }
        };
    }
    if (capabilities.zoom && Number.isFinite(capabilities.zoom.min) && capabilities.zoom.max > capabilities.zoom.min) {
        label.hidden=false; zoom.min=capabilities.zoom.min; zoom.max=capabilities.zoom.max; zoom.step=capabilities.zoom.step || .1; zoom.value=track.getSettings?.().zoom || capabilities.zoom.min;
        zoom.onchange=async()=>{
            if (session !== _scanSession) return;
            zoom.disabled=true;
            try { await track.applyConstraints({advanced:[{zoom:Number(zoom.value)}]}); }
            catch { if (session === _scanSession) showToast('Камера не дозволила змінити збільшення',true); }
            finally { zoom.disabled=false; }
        };
    }
}

function closeBarcodeScanner() {
    const onClose=scannerCloseHandler;scannerCloseHandler=null;
    scannerResultHandler = null;
    scannerContinuous = false;
    scannerCanScan = null;
    ++_scanSession;
    const video = document.getElementById('scannerVideo');
    if (video) { video.pause(); video.srcObject = null; }
    if (_scanTimerId) {
        clearTimeout(_scanTimerId);
        _scanTimerId = null;
    }

    _scanInFlight = false;
    _barcodeDetector = null;

    if (_videoStream) {
        _videoStream.getTracks().forEach(track => track.stop());
        _videoStream = null;
    }

    const overlay = document.getElementById('barcodeScannerOverlay');
    if (overlay) overlay.classList.remove('active');
    if(onClose)onClose();
}

// ============================================================
// блок 5. возврат на вкладку
//
// если пользователь свернул вкладку во время скана,
// браузер поставит видео на паузу.
// при возврате надо запустить play() и цикл заново.
// ============================================================

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;

    const overlay = document.getElementById('barcodeScannerOverlay');
    if (!overlay || !overlay.classList.contains('active')) return;

    const video = document.getElementById('scannerVideo');
    if (video && video.paused) {
        video.play().catch(() => {});
        if (!_scanTimerId) startScanLoop();
    }
});
