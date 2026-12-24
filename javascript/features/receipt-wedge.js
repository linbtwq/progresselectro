// ТЗД передает клавиши. Адаптеры могут передавать готовый код через enqueueReceiptWedge.
const receiptWedgeDefaults={mode:'auto',end:'auto',delay:90,prefix:'',suffix:'',intentAction:'scan.rcv.message',intentExtra:'barocode',F1:'search',F2:'manual',F3:'continue'};
let receiptWedgeSettings=Object.assign({},receiptWedgeDefaults);
let receiptWedgeLearned=false,receiptWedgeAudio=null,receiptWedgeQueue=[],receiptWedgeWorking=false;
let receiptWedgeTextInput=false;
let receiptWedgeRecentInputs=[];
let syncReceiptIntent=()=>{};

function receiptWedgeFrame(keys, intervals, end, settings, dedicatedInput=false) {
    const raw=keys.join('');
    const prefix=settings.prefix, suffix=settings.suffix;
    if(prefix && raw.indexOf(prefix)!==0)return null;
    if(suffix && raw.slice(-suffix.length)!==suffix)return null;
    const code=raw.slice(prefix.length,suffix ? -suffix.length : undefined);
    if(!code)return null;
    if(code.length<4 && end==='idle' && settings.end==='auto' && settings.mode!=='wedge' && !prefix && !suffix && !dedicatedInput)return null;
    const maxGap=settings.mode==='wedge' ? settings.delay : Math.min(45,settings.delay);
    if(!prefix && intervals.some(ms=>ms>maxGap))return null;
    if(settings.end!=='auto' && settings.end!==end)return null;
    return {code,raw,end,intervals:intervals.slice()};
}

function receiptWedgeCompact() {
    const handheld=/\b(pda|zebra|honeywell|datalogic|urovo|newland|chainway|sunmi)\b/i.test(navigator.userAgent);
    const classes = document.documentElement.classList;
    const compact = ['wedge','intent'].includes(receiptWedgeSettings.mode) ||
        (receiptWedgeSettings.mode === 'auto' && (receiptWedgeLearned || (handheld && innerWidth <= 600)));
    const changed = classes.contains('receipt-wedge-mode') !== compact;
    classes.toggle('receipt-wedge-mode', compact);
    const field=document.getElementById?.('receiptWedgeField');
    if(field)field.hidden=receiptWedgeSettings.mode==='intent';
    if (changed) renderGoodsSearchPrompt();
}

function initReceiptWedgeViewport() {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    let fullHeight = window.innerHeight;
    let width = window.innerWidth;
    let keyboardOpen = false;
    const update = () => {
        const height = Math.min(window.innerHeight, viewport?.height ?? window.innerHeight);
        if (width !== window.innerWidth) {
            width = window.innerWidth;
            fullHeight = window.innerHeight;
        }
        fullHeight = Math.max(fullHeight, window.innerHeight);
        const editing = document.activeElement?.matches('input:not([readonly]), textarea:not([readonly]), [contenteditable="true"]');
        keyboardOpen = (editing || keyboardOpen) && fullHeight - height > 100;
        root.classList.toggle('wedge-keyboard-open', keyboardOpen);
        if (keyboardOpen) root.style.setProperty('--wedge-viewport-height', Math.floor(height) + 'px');
        else root.style.removeProperty('--wedge-viewport-height');
    };
    window.addEventListener('resize', update);
    viewport?.addEventListener('resize', update);
    document.addEventListener('focusin', update);
}

function receiptWedgeSignal(ok) {
    if(typeof navigator.vibrate==='function')navigator.vibrate(ok ? 45 : [60,40,60]);
    try {
        const Audio=window.AudioContext||window.webkitAudioContext;
        if(!Audio)return;
        receiptWedgeAudio=receiptWedgeAudio||new Audio();
        if(receiptWedgeAudio.state==='suspended')receiptWedgeAudio.resume().catch(()=>{});
        const tone=receiptWedgeAudio.createOscillator(),gain=receiptWedgeAudio.createGain();
        tone.frequency.value=ok ? 880 : 330;
        gain.gain.value=.08;
        tone.connect(gain);gain.connect(receiptWedgeAudio.destination);
        tone.onended=()=>{tone.disconnect();gain.disconnect();};
        tone.start();tone.stop(receiptWedgeAudio.currentTime+.08);
    }catch(error){}
}

function receiptWedgeAvailable() {
    return receiptWedgeSettings.mode!=='normal' && currentUser && receiptState.data && receiptCanEdit() &&
        !receiptState.saving && !receiptState.review && !receiptState.conflict &&
        document.visibilityState!=='hidden' && !document.getElementById('receiptsPage').hidden &&
        !document.querySelector('.modal-overlay.active:not(#receiptScanOverlay):not(.scanner-inline), dialog[open]');
}
function receiptWedgeReady() {
    return receiptWedgeAvailable() && !receiptScanStep &&
        (!receiptPositionActive() || !['quantity','manual','lookup'].includes(receiptPositionState.mode));
}

function receiptDiagnosticMessage(keys,text,intent) {
    if(text)return 'Штрихкод отримано через текстовий ввід.';
    if(intent)return 'Штрихкод отримано через Intent.';
    if(keys.some(key=>key.startsWith('Unidentified')))return 'Надійшла клавіша Unidentified. Штрихкод ще не отримано.';
    return keys.length ? 'Клавіші надходять. Очікуємо дані штрихкоду.' : 'Проскануйте код.';
}

function summarizeDiagnosticKeys(keys) {
    const groups=[];
    for(const key of keys){
        const last=groups[groups.length-1];
        if(last && last.key===key)last.count++;
        else groups.push({key,count:1});
    }
    return groups.map(item=>item.count>1 ? item.key+' ×'+item.count : item.key).join(' · ');
}

function receiptWedgeDuplicate(code,input,screen) {
    if(!input || receiptWedgeSettings.mode!=='auto')return false;
    const now=performance.now(),user=currentUser;
    // Pair deliveries from different channels without suppressing repeated physical scans.
    receiptWedgeRecentInputs=receiptWedgeRecentInputs.filter(entry=>entry.screen===screen && entry.user===user && now-entry.at<=300);
    const duplicate=receiptWedgeRecentInputs.findIndex(entry=>entry.code===code && entry.input!==input);
    if(duplicate!==-1){receiptWedgeRecentInputs.splice(duplicate,1);return true;}
    if(receiptWedgeRecentInputs.length>=80)receiptWedgeRecentInputs.shift();
    receiptWedgeRecentInputs.push({code,input,at:now,screen,user});
    return false;
}

async function enqueueReceiptWedge(code, input='') {
    if(!receiptWedgeAvailable() || typeof code!=='string' || !code)return;
    const clean=code.trim();
    if(!clean || clean.length>4096 || receiptWedgeDuplicate(clean,input,receiptState.data))return;
    if(receiptWedgeQueue.length>=80){
        const notice=document.getElementById('receiptWedgeNotice');
        notice.textContent='Черга сканування заповнена. Повторіть останній скан.';
        notice.classList.add('receipt-error');
        receiptWedgeSignal(false);
        return;
    }
    receiptWedgeQueue.push({code:clean,data:receiptState.data,user:currentUser});
    if(receiptWedgeWorking || !receiptWedgeReady()){
        const notice=document.getElementById('receiptWedgeNotice');
        notice.textContent='Сканів у черзі: '+receiptWedgeQueue.length;
        notice.classList.remove('receipt-error');
    }
    return drainReceiptWedge();
}

async function drainReceiptWedge() {
    if(receiptWedgeWorking)return;
    receiptWedgeWorking=true;
    try {
        while(receiptWedgeQueue.length && receiptWedgeReady()){
            const task=receiptWedgeQueue.shift();
            if(task.data!==receiptState.data || task.user!==currentUser)continue;
            if(!receiptScanActive())receiptScanFlow={user:task.user,data:task.data,history:[],sequence:0};
            await handleReceiptScan(task.code);
        }
    }finally{
        receiptWedgeWorking=false;
        if(!receiptWedgeQueue.length){
            const notice=document.getElementById('receiptWedgeNotice');
            if(notice?.textContent?.startsWith('Сканів у черзі:'))notice.textContent='';
        }
    }
}

function initReceiptWedge() {
    const panel=document.getElementById('wedgeSettings');
    if(!panel || panel.dataset.ready)return;
    panel.dataset.ready='true';
    const fields={mode:'wedgeMode',end:'wedgeEnd',delay:'wedgeDelay',prefix:'wedgePrefix',suffix:'wedgeSuffix',intentAction:'wedgeIntentAction',intentExtra:'wedgeIntentExtra'};
    const report=document.getElementById('wedgeReport');
    const test=document.getElementById('wedgeTest');
    const testInput=document.getElementById('wedgeTestInput');
    const receiptInput=document.getElementById('receiptWedgeInput');
    const settings=document.getElementById('settingsMenu');
    const actions={none:'Без дії',search:'Пошук у рахунку',manual:'Ввести кількість',continue:'Продовжити прихід'};
    for(const key of ['F1','F2','F3']){
        const label=document.createElement('label'),select=document.createElement('select');
        select.id='wedge'+key;label.textContent=key+' ';
        for(const value of Object.keys(actions))select.add(new Option(actions[value],value));
        label.appendChild(select);document.getElementById('wedgeShortcuts').appendChild(label);
        fields[key]=select.id;
    }
    const render=()=>{
        for(const key of Object.keys(fields))document.getElementById(fields[key]).value=receiptWedgeSettings[key];
        receiptWedgeCompact();
    };
    try{Object.assign(receiptWedgeSettings,JSON.parse(localStorage.getItem('receiptWedgeSettings'))||{});}catch(error){}
    render();
    let keys=[],intervals=[],previousAt=0,timer=null,testing=false,suffixAt=-Infinity,quantityTarget=null,quantityText=false;
    let diagnosticKeys=[], androidKeys=[], diagnosticText='', diagnosticEnd='', diagnosticIntervals=[], diagnosticIntent='';
    const reset=()=>{clearTimeout(timer);timer=null;keys=[];intervals=[];previousAt=0;quantityTarget=null;quantityText=false;};
    const save=()=>{
        try{localStorage.setItem('receiptWedgeSettings',JSON.stringify(receiptWedgeSettings));}
        catch(error){report.textContent='Не вдалося зберегти налаштування на пристрої.';}
    };
    const testActive=()=>testing && panel.open && settings.classList.contains('active');
    const showTestReport=()=>{
        report.textContent=[receiptDiagnosticMessage(diagnosticKeys,diagnosticText,diagnosticIntent),
            diagnosticText && 'Дані вводу: '+JSON.stringify(diagnosticText),
            diagnosticIntent && 'Дані Intent: '+JSON.stringify(diagnosticIntent),
            diagnosticEnd && 'Завершення: '+diagnosticEnd,
            diagnosticIntervals.length && 'Інтервали, мс: '+diagnosticIntervals.join(', '),
            diagnosticKeys.length && 'WebView: '+summarizeDiagnosticKeys(diagnosticKeys),
            androidKeys.length && 'Android: '+summarizeDiagnosticKeys(androidKeys),
            'Екран: '+innerWidth+'×'+innerHeight].filter(Boolean).join('\n');
    };
    const nativeStatus=document.getElementById('wedgeNativeStatus');
    const usbRefresh=document.getElementById('wedgeUsbRefresh');
    const usbDevice=document.getElementById('wedgeUsbDevice');
    const usbProbe=document.getElementById('wedgeUsbProbe');
    const intentTest=document.getElementById('wedgeIntentTest');
    const capacitor=window.Capacitor;
    const native=capacitor?.isPluginAvailable?.('ScannerDiagnostics') ? capacitor.Plugins.ScannerDiagnostics : null;
    const catalogVisible=()=>document.getElementById('catalogPage')?.hidden===false;
    const receiptsVisible=()=>document.getElementById('receiptsPage')?.hidden===false;
    const catalogAvailable=()=>receiptWedgeSettings.mode!=='normal' && currentUser && document.visibilityState!=='hidden' &&
        catalogVisible() && !getTopModal() && !document.querySelector('dialog[open]');
    const routeBarcode=(raw,input)=>{
        const code=raw.trim();
        if(!code || code.length>4096)return;
        if(receiptsVisible() && receiptWedgeAvailable())enqueueReceiptWedge(code,input);
        else if(catalogAvailable() && !receiptWedgeDuplicate(code,input,'catalog')){
            searchGoodsByBarcode(code,{barcodeOnly:true}).catch(()=>showToast('Не вдалося виконати пошук за штрихкодом',true));
        }
    };
    const shouldListen=()=>['auto','intent'].includes(receiptWedgeSettings.mode) && currentUser && document.visibilityState!=='hidden' &&
        (catalogVisible() || receiptsVisible()) && !settings.classList.contains('active');
    let intentConfig='', intentUpdates=Promise.resolve(),receiverGeneration=0;
    if(typeof native?.startReceiptIntent==='function'){
        // The Android bridge can return a listener handle directly.
        const listenNative=(event,handler)=>Promise.resolve().then(()=>native.addListener(event,handler))
            .catch(error=>{nativeStatus.textContent=error.message;});
        const barcodeListener=listenNative('receiptBarcode',sample=>{
            if(!shouldListen() || typeof sample?.code!=='string' || (receiptWedgeSettings.mode==='intent' &&
                sample.action!==receiptWedgeSettings.intentAction.trim()))return;
            const code=sample.code.trim();
            if(!code || code.length>4096)return;
            if(!catalogAvailable() && !receiptWedgeAvailable())return;
            suffixAt=performance.now();
            receiptWedgeLearned=true;receiptWedgeCompact();
            routeBarcode(code,'broadcast');
        });
        syncReceiptIntent=()=>{
            intentUpdates=intentUpdates.then(async()=>{
                if(!await barcodeListener)return;
                const action=receiptWedgeSettings.intentAction.trim(),extra=receiptWedgeSettings.intentExtra.trim();
                const automatic=receiptWedgeSettings.mode==='auto';
                const next=shouldListen() ? JSON.stringify([action,extra,automatic]) : '';
                if(next===intentConfig)return;
                if(intentConfig)await native.stopReceiptIntent();
                intentConfig='';
                if(next){
                    const generation=receiverGeneration;
                    await native.startReceiptIntent({action,extra,automatic});
                    if(generation===receiverGeneration)intentConfig=next;
                }
            }).catch(error=>{nativeStatus.textContent=error.message;});
            return intentUpdates;
        };
        listenNative('receiptScannerResumed',()=>{
            receiverGeneration++;
            intentConfig='';
            syncReceiptIntent();
        });
        document.addEventListener('visibilitychange',syncReceiptIntent);
    }
    let keyListener=null,keySession=0;
    const stopKeyTest=()=>{
        ++keySession;
        if(keyListener){keyListener.remove().catch(()=>{});keyListener=null;}
        if(native && typeof native.stopKeyTest==='function')native.stopKeyTest().catch(()=>{});
    };
    const startKeyTest=async()=>{
        if(!native || typeof native.startKeyTest!=='function')return;
        const session=++keySession;
        try{
            const listener=await native.addListener('keySample',event=>{
                if(session!==keySession || !testActive() || androidKeys.length>=48)return;
                const sample='keyCode '+event.keyCode+' · scanCode '+event.scanCode+' · Unicode '+event.unicode;
                androidKeys.push(sample+(event.text ? ' · '+JSON.stringify(event.text) : ''));
                showTestReport();
            });
            if(session!==keySession){await listener.remove();return;}
            keyListener=listener;
            await native.startKeyTest();
            if(session!==keySession && !testActive())await native.stopKeyTest();
        }catch(error){if(session===keySession)stopKeyTest();}
    };
    usbRefresh.disabled=!native;
    intentTest.disabled=!native;
    nativeStatus.textContent=native ? 'Оновіть список USB або запустіть тест Intent.' : 'USB та Intent доступні в Android-застосунку.';
    const inspectUsb=async()=>{
        try{
            const info=await native.snapshot();
            usbDevice.replaceChildren();
            for(const item of info.devices){
                const access=item.permission ? 'доступ є' : 'потрібен дозвіл';
                usbDevice.add(new Option(item.id+' · '+access,item.device));
            }
            usbProbe.disabled=!info.devices.length;
            nativeStatus.textContent=info.model+' · Android '+info.android+'\nUSB Host: '+(info.usbHost ? 'так' : 'ні')+
                '\n'+(info.devices.length ? info.devices.map(item=>item.id+' · класи: '+item.classes.join(', ')+' · доступ: '+(item.permission ? 'так' : 'ні')).join('\n') : 'Підключених USB-пристроїв не видно.')+
                '\nВнутрішній послідовний порт цією перевіркою не визначається.';
        }catch(error){nativeStatus.textContent='Не вдалося прочитати стан USB.';}
    };
    usbRefresh.addEventListener('click',inspectUsb);
    usbProbe.addEventListener('click',async()=>{
        usbProbe.disabled=true;
        nativeStatus.textContent='Перевіряємо USB. Проскануйте код протягом 5 секунд.';
        try{
            const result=await native.probeUsb({device:usbDevice.value});
            nativeStatus.textContent=({
                requested:'Підтвердьте дозвіл Android, а потім натисніть «Оновити список USB».',
                opened:'USB відкрився. Для читання штрихкодів потрібен протокол або драйвер цього сканера.',
                unavailable:'Android не зміг відкрити USB-пристрій.',
                occupied:'Інтерфейс CDC зайнятий або недоступний.',
                noSample:'Інтерфейс CDC відкрився. За 5 секунд даних не отримано.',
                sample:'Отримано USB-дані, байтів: '+result.byteCount+'\nЗразок: '+JSON.stringify(result.sample)
            })[result.state];
        }catch(error){nativeStatus.textContent=error.message;}
        finally{usbProbe.disabled=false;}
    });
    let intentListener=null,intentTimeout=null,intentSession=0;
    const stopIntent=()=>{
        ++intentSession;
        clearTimeout(intentTimeout);
        if(intentListener){intentListener.remove().catch(()=>{});intentListener=null;}
        if(native)native.stopIntentTest().catch(()=>{});
        intentTest.disabled=!native;
    };
    intentTest.addEventListener('click',async()=>{
        const action=document.getElementById('wedgeIntentAction').value.trim();
        const extra=document.getElementById('wedgeIntentExtra').value.trim();
        stopIntent();
        const session=intentSession;
        intentTest.disabled=true;
        diagnosticIntent='';
        try{
            const listener=await native.addListener('intentSample',sample=>{
                if(session!==intentSession || !settings.classList.contains('active'))return;
                diagnosticIntent=sample.code;
                nativeStatus.textContent=sample.code ? 'Отримано штрихкод через Intent · '+sample.action :
                    'Intent отримано, але в указаному ключі немає текстового штрихкоду.';
                if(sample.code)showTestReport();
            });
            if(session!==intentSession){await listener.remove();return;}
            intentListener=listener;
            await native.startIntentTest({action,extra,automatic:receiptWedgeSettings.mode==='auto'});
            if(session!==intentSession)return;
            nativeStatus.textContent='Очікуємо Intent. Проскануйте товар.';
            intentTimeout=setTimeout(()=>{
                stopIntent();
                if(!diagnosticIntent)nativeStatus.textContent='Тест завершено. Штрихкод через Intent не отримано.';
            },60000);
        }catch(error){if(session===intentSession){stopIntent();nativeStatus.textContent=error.message;}}
    });
    new MutationObserver(()=>{
        if(!settings.classList.contains('active')){
            stopIntent();
            if(testing)test.click();
        }
        syncReceiptIntent();
    }).observe(settings,{attributes:true,attributeFilter:['class']});
    document.getElementById('wedgeCopyReport').addEventListener('click',async()=>{
        const text=[report.textContent,nativeStatus.textContent].filter(Boolean).join('\n\n');
        if(!text)return;
        try{await copyGoodsBarcode(text,panel);showToast('Звіт скопійовано');}
        catch(error){showToast(error.message,true);}
    });
    // Некоторые Android-сканеры вставляют текст через IME без полезного keydown.
    for(const input of [testInput,receiptInput]){
        let textTimer=null,composing=false;
        const diagnostic=input===testInput;
        const active=()=>diagnostic ? testActive() : receiptWedgeSettings.mode!=='intent' && receiptWedgeAvailable();
        const finishText=end=>{
            clearTimeout(textTimer);textTimer=null;
            if(composing || !active() || !input.value)return false;
            const raw=input.value;
            const frame=receiptWedgeFrame(Array.from(raw),[],end,receiptWedgeSettings,true);
            input.value='';
            if(diagnostic){
                diagnosticText=raw;
                diagnosticEnd=end+(frame ? '' : ' · перевірте налаштування завершення');
                showTestReport();
            }else if(frame){
                receiptWedgeTextInput=true;
                receiptWedgeLearned=true;
                receiptWedgeCompact();
                routeBarcode(frame.code,'keyboard');
            }
            else document.getElementById('receiptWedgeNotice').textContent='Код не розпізнано. Перевірте налаштування ТЗД.';
            return !!frame;
        };
        const scheduleText=()=>{
            clearTimeout(textTimer);
            if(composing || !active())return;
            const suffix=receiptWedgeSettings.suffix;
            if(suffix && input.value.endsWith(suffix) && ['auto','suffix'].includes(receiptWedgeSettings.end))finishText('suffix');
            else if(['auto','idle'].includes(receiptWedgeSettings.end))textTimer=setTimeout(()=>finishText('idle'),receiptWedgeSettings.delay);
        };
        input.addEventListener('input',scheduleText);
        input.addEventListener('compositionstart',()=>{composing=true;clearTimeout(textTimer);});
        input.addEventListener('compositionend',()=>{composing=false;scheduleText();});
        input.addEventListener('keydown',event=>{
            if(event.isComposing || composing)return;
            const end=event.key==='Enter' || event.keyCode===13 ? 'Enter' : event.key==='Tab' || event.keyCode===9 ? 'Tab' : '';
            if(end && finishText(end))event.preventDefault();
        });
        input.addEventListener('blur',()=>{clearTimeout(textTimer);input.value='';composing=false;});
    }
    const isQuantityField=target=>target?.matches?.('#positionQuantity, [data-receipt-quantity]');
    const finish=end=>{
        const frame=receiptWedgeFrame(keys,intervals,end,receiptWedgeSettings,quantityText);
        const raw=keys.join(''),input=quantityTarget;
        const textScan=quantityText;
        const scannerLike=!!input && (textScan || receiptWedgeSettings.mode==='wedge' || receiptWedgeSettings.prefix ||
            receiptWedgeSettings.suffix || receiptWedgeSettings.end!=='auto' || /[^0-9.,]/.test(raw) ||
            (raw.length>=4 && intervals.every(gap=>gap<=Math.min(45,receiptWedgeSettings.delay))) ||
            (typeof receiptScanMatches==='function' && receiptScanMatches(receiptState.data,frame?.code ?? raw).length>0));
        const catalogShort=!!frame && catalogVisible() && receiptWedgeSettings.mode==='auto' &&
            !receiptWedgeSettings.prefix && !receiptWedgeSettings.suffix && frame.code.length<4;
        const scanning=!!frame && (!input || scannerLike) && !catalogShort;
        if(testActive() && raw){
            report.textContent='Код: '+(frame ? frame.code : 'перевірте параметри')+'\nСирі дані: '+JSON.stringify(keys.join(''))+
                '\nЗавершення: '+end+'\nІнтервали, мс: '+intervals.join(', ');
        }
        reset();
        if(scanning && !testActive() && (receiptWedgeAvailable() || catalogAvailable())){
            suffixAt=performance.now();
            receiptWedgeLearned=true;receiptWedgeCompact();
            if(textScan){receiptWedgeTextInput=true;focusReceiptPositionControl();}
            routeBarcode(frame.code,'keyboard');
        }else if(input && !scannerLike && input===document.activeElement && receiptWedgeAvailable()){
            if(input.id==='positionQuantity'){
                for(const character of raw)handleReceiptPositionKey(character);
            }else{
                input.setRangeText(raw,input.selectionStart,input.selectionEnd,'end');
                input.dispatchEvent(new Event('input',{bubbles:true}));
            }
        }
        return scanning || (!!input && end==='Enter');
    };
    panel.addEventListener('change',event=>{
        const key=Object.keys(fields).find(name=>fields[name]===event.target.id);
        if(!key)return;
        receiptWedgeSettings[key]=key==='delay' ? Math.max(30,Math.min(500,Number(event.target.value)||90)) : event.target.value;
        receiptWedgeRecentInputs=[];
        reset();render();save();syncReceiptIntent();
    });
    test.addEventListener('click',()=>{
        testing=!testing;reset();test.textContent=testing ? 'Завершити тест' : 'Почати тест сканера';
        document.getElementById('wedgeTestField').hidden=!testing;
        document.getElementById('wedgeBrowserInfo').textContent=navigator.userAgent;
        if(testing){
            diagnosticKeys=[];androidKeys=[];diagnosticText='';diagnosticEnd='';diagnosticIntervals=[];diagnosticIntent='';
            testInput.focus();
            startKeyTest();
            if(receiptWedgeSettings.mode==='auto' && !intentTest.disabled)intentTest.click();
        }else{
            stopKeyTest();
            if(receiptWedgeSettings.mode==='auto')stopIntent();
        }
        showTestReport();
    });
    document.getElementById('wedgeSignal').addEventListener('click',()=>receiptWedgeSignal(true));
    const manual=document.getElementById('receiptWedgeManual');
    manual.addEventListener('click',()=>{
        if(!receiptState.data || !receiptCanEdit() || receiptState.conflict)return;
        const row=receiptState.data.lines.find(item=>!receiptReviewed(item))||receiptState.data.lines[0];
        if(row){openReceiptPosition(row.line);document.getElementById('positionBarcode').focus();}
    });
    document.getElementById('wedgeReset').addEventListener('click',()=>{
        receiptWedgeSettings=Object.assign({},receiptWedgeDefaults);receiptWedgeLearned=false;receiptWedgeRecentInputs=[];reset();render();save();syncReceiptIntent();report.textContent='Налаштування скинуто.';
    });
    window.addEventListener('blur',reset);
    window.addEventListener('resize',receiptWedgeCompact);
    initReceiptWedgeViewport();
    document.addEventListener('focusin',reset);
    document.addEventListener('beforeinput',event=>{
        if(!isQuantityField(event.target) || event.isComposing || event.inputType!=='insertText' ||
            typeof event.data!=='string' || event.data.length<2 || receiptWedgeSettings.mode==='intent' || !receiptWedgeAvailable())return;
        event.preventDefault();reset();
        quantityTarget=event.target;quantityText=true;keys=Array.from(event.data.trim());previousAt=performance.now();
        const suffix=receiptWedgeSettings.suffix;
        if(suffix && event.data.trim().endsWith(suffix) && ['auto','suffix'].includes(receiptWedgeSettings.end))finish('suffix');
        else timer=setTimeout(()=>finish('idle'),receiptWedgeSettings.delay);
    },true);
    document.addEventListener('keydown',event=>{
        const target=event.target,key=event.key;
        if(testActive() && target===testInput && !event.repeat && diagnosticKeys.length<48){
            const previous=previousAt, now=performance.now();
            if(previous)diagnosticIntervals.push(Math.round(now-previous));
            previousAt=now;
            diagnosticKeys.push((key||'Unidentified')+' ['+(event.code||'–')+'/'+event.keyCode+']');
            showTestReport();
            return;
        }
        if(typeof key!=='string')return;
        const quantityField=isQuantityField(target);
        if(event.isComposing || (!quantityField && target.closest && target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])'))){reset();return;}
        if(!testActive() && !receiptWedgeAvailable() && !catalogAvailable()){reset();return;}
        if(!testActive() && receiptWedgeSettings.mode==='intent')return;
        if(event.repeat)return;
        if(key==='Enter' || key==='Tab'){
            if(!keys.length && performance.now()-suffixAt<55){event.preventDefault();return;}
            const hasBurst=keys.length>0;
            if(finish(key) || (hasBurst && receiptPositionActive() && ['quantity','manual'].includes(receiptPositionState.mode)))event.preventDefault();
            else if(testActive())report.textContent='Клавіша: '+key;
            return;
        }
        if(key==='Escape' || key==='BrowserBack' || key==='GoBack'){
            reset();if(testActive()){report.textContent='Клавіша: '+key;return;}
            if(key!=='Escape' && receiptsVisible()){event.preventDefault();document.getElementById('receiptBack').click();}
            return;
        }
        const mapped=key==='Unidentified' && event.ctrlKey && event.code==='BracketRight' ? '\x1d' :
            event.ctrlKey && key===']' ? '\x1d' : key;
        if(mapped.length!==1 || event.altKey || event.metaKey || (event.ctrlKey && mapped!=='\x1d')){
            if(quantityTarget)finish('idle');else reset();
            if(quantityField)return;
            if(testActive()){if(/^F[1-3]$/.test(key))event.preventDefault();report.textContent='Клавіша: '+key;return;}
            if(!receiptsVisible())return;
            const action=receiptWedgeSettings[key];
            const destination={search:'receiptLineSearch',manual:'receiptWedgeManual',continue:'receiptContinue'}[action];
            if(destination){
                const element=document.getElementById(destination);
                if(element && !element.hidden && !element.disabled){
                    event.preventDefault();
                    if(action==='continue' || action==='manual')element.click();
                    else element.focus();
                }
            }else if(receiptWedgeSettings.mode!=='normal' && ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(key)){
                const controls=Array.from(document.querySelectorAll('#receiptOverview button:not(:disabled), #receiptPosition button:not(:disabled), #receiptDocument header button:not(:disabled)')).filter(control=>control.offsetWidth>0);
                const index=controls.indexOf(document.activeElement),step=key==='ArrowUp'||key==='ArrowLeft' ? -1 : 1;
                const next=controls[index<0 ? 0 : index+step];
                if(next){event.preventDefault();next.focus();}
            }
            return;
        }
        const now=performance.now(),gap=now-previousAt;
        if(keys.length && gap>receiptWedgeSettings.delay)finish('idle');
        if(quantityField){event.preventDefault();quantityTarget=target;}
        if(keys.length)intervals.push(Math.round(gap));
        keys.push(mapped);previousAt=now;
        if(keys.length>4096){reset();return;}
        clearTimeout(timer);
        const suffix=receiptWedgeSettings.suffix;
        if(suffix && keys.join('').endsWith(suffix) && ['auto','suffix'].includes(receiptWedgeSettings.end)){
            if(finish('suffix')){suffixAt=now;event.preventDefault();}
        }else timer=setTimeout(()=>finish('idle'),receiptWedgeSettings.delay);
    },true);
}
