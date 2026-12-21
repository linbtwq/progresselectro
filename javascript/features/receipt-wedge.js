// ТЗД передает клавиши. Адаптеры могут передавать готовый код через enqueueReceiptWedge.
const receiptWedgeDefaults={mode:'auto',end:'auto',delay:90,prefix:'',suffix:'',F1:'search',F2:'manual',F3:'continue'};
let receiptWedgeSettings=Object.assign({},receiptWedgeDefaults);
let receiptWedgeLearned=false,receiptWedgeAudio=null,receiptWedgeQueue=[],receiptWedgeWorking=false;

function receiptWedgeFrame(keys, intervals, end, settings) {
    const raw=keys.join('');
    const prefix=settings.prefix, suffix=settings.suffix;
    if(prefix && raw.indexOf(prefix)!==0)return null;
    if(suffix && raw.slice(-suffix.length)!==suffix)return null;
    const code=raw.slice(prefix.length,suffix ? -suffix.length : undefined);
    if(!code || (!prefix && !suffix && code.length<4))return null;
    if(!prefix && intervals.some(ms=>ms>Math.min(45,settings.delay)))return null;
    if(settings.end!=='auto' && settings.end!==end)return null;
    return {code,raw,end,intervals:intervals.slice()};
}

function receiptWedgeCompact() {
    const handheld=/\b(zebra|honeywell|datalogic|urovo|newland|chainway|sunmi)\b/i.test(navigator.userAgent);
    document.documentElement.classList.toggle('receipt-wedge-mode',receiptWedgeSettings.mode==='wedge' ||
        (receiptWedgeSettings.mode==='auto' && (receiptWedgeLearned || (handheld && innerWidth<=600))));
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
        !document.getElementById('receiptsPage').hidden &&
        (!receiptPositionActive() || ['idle','scanning'].includes(receiptPositionState.mode)) &&
        !document.querySelector('.modal-overlay.active, dialog[open]');
}

function receiptWedgeCandidates(code) {
    const result=[code];
    const gs1=/^(?:\]C1|\]d2|\]Q3|\x1d)?(?:\(01\)|01)(\d{14})/.exec(code);
    if(gs1){
        result.push(gs1[1]);
        if(gs1[1].startsWith('0'))result.push(gs1[1].slice(1));
        if(gs1[1].startsWith('00'))result.push(gs1[1].slice(2));
    }
    return result;
}

async function enqueueReceiptWedge(code) {
    if(!receiptWedgeAvailable() || typeof code!=='string' || !code)return;
    const notice=document.getElementById('receiptWedgeNotice');
    const report=(message,error=false)=>{
        notice.textContent=message;
        notice.classList.toggle('receipt-error',error);
    };
    if(receiptWedgeQueue.length>=80){report('Черга сканування заповнена. Повторіть останній скан.',true);receiptWedgeSignal(false);return;}
    receiptWedgeQueue.push({code,data:receiptState.data,user:currentUser});
    if(receiptWedgeWorking)return;
    receiptWedgeWorking=true;
    try {
        while(receiptWedgeQueue.length){
            const task=receiptWedgeQueue.shift();
            if(!receiptWedgeAvailable() || task.data!==receiptState.data || task.user!==currentUser)continue;
            if(!receiptScanActive())receiptScanFlow={user:task.user,data:task.data,history:[],sequence:0};
            try {
                let rows=[],matchedCode=task.code;
                for(const candidate of receiptWedgeCandidates(task.code)){
                    await handleReceiptScan(candidate,matched=>{rows=matched;matchedCode=candidate;});
                    if(rows.length)break;
                }
                if(!receiptWedgeAvailable() || task.data!==receiptState.data || task.user!==currentUser)continue;
                if(rows.length!==1)throw new Error(rows.length ? 'Штрихкод відповідає кільком позиціям. Виберіть рядок вручну.' : 'Штрихкод '+task.code+' не знайдено в рахунку або збереженому каталозі.');
                const row=rows[0];
                const factors=(row.scan_codes||[]).filter(item=>item.barcode===matchedCode &&
                    (emptyReceiptVariant(item.variant_id)||item.variant_id===row.variant_id)).map(item=>item.factor);
                if(factors.some(factor=>!Number.isFinite(factor)||factor<=0||factor!==factors[0]) || (factors.length && !(row.unit_factor>0)))
                    throw new Error('Перевірте одиницю товару і введіть кількість вручну.');
                const increment=factors.length ? factors[0]/row.unit_factor : 1;
                const quantity=receiptCountAfterScan(row,receiptState.values,increment);
                if(receiptStage() && quantity>row.expected)throw new Error('Перевищено залишок: '+row.name+'.');
                applyReceiptScanValue(row,quantity,true);
                const previous=document.querySelector('.receiving-row.wedge-last');
                if(previous)previous.classList.remove('wedge-last');
                const line=document.querySelector('[data-receipt-line="'+row.line+'"]');
                if(line)line.classList.add('wedge-last');
                if(receiptPositionActive())refreshReceiptPositionCounts();
                report(row.name+' · отримано '+fmt(quantity)+' · залишок '+fmt(Math.max(0,row.expected-quantity)));
                receiptWedgeSignal(true);
            }catch(error){report(error.message,true);receiptWedgeSignal(false);}
        }
    }finally{receiptWedgeWorking=false;}
}

function initReceiptWedge() {
    const panel=document.getElementById('wedgeSettings');
    if(!panel || panel.dataset.ready)return;
    panel.dataset.ready='true';
    const fields={mode:'wedgeMode',end:'wedgeEnd',delay:'wedgeDelay',prefix:'wedgePrefix',suffix:'wedgeSuffix'};
    const report=document.getElementById('wedgeReport');
    const test=document.getElementById('wedgeTest');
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
    let keys=[],intervals=[],previousAt=0,timer=null,testing=false,suffixAt=-Infinity;
    const reset=()=>{clearTimeout(timer);timer=null;keys=[];intervals=[];previousAt=0;};
    const save=()=>{
        try{localStorage.setItem('receiptWedgeSettings',JSON.stringify(receiptWedgeSettings));}
        catch(error){report.textContent='Не вдалося зберегти налаштування на пристрої.';}
    };
    const testActive=()=>testing && panel.open && settings.classList.contains('active');
    const finish=end=>{
        const frame=receiptWedgeFrame(keys,intervals,end,receiptWedgeSettings);
        if(testActive() && keys.length){
            report.textContent='Код: '+(frame ? frame.code : 'перевірте параметри')+'\nСирі дані: '+JSON.stringify(keys.join(''))+
                '\nЗавершення: '+end+'\nІнтервали, мс: '+intervals.join(', ');
        }else if(frame && receiptWedgeAvailable()){
            receiptWedgeLearned=true;receiptWedgeCompact();enqueueReceiptWedge(frame.code);
        }
        reset();
        return !!frame;
    };
    panel.addEventListener('change',event=>{
        const key=Object.keys(fields).find(name=>fields[name]===event.target.id);
        if(!key)return;
        receiptWedgeSettings[key]=key==='delay' ? Math.max(30,Math.min(500,Number(event.target.value)||90)) : event.target.value;
        reset();render();save();
    });
    test.addEventListener('click',()=>{
        testing=!testing;reset();test.textContent=testing ? 'Завершити тест' : 'Почати тест сканера';
        report.textContent=testing ? 'Проскануйте код або натисніть фізичну клавішу.\n'+navigator.userAgent+
            '\nЕкран: '+innerWidth+'×'+innerHeight+' · звук: '+(window.AudioContext||window.webkitAudioContext ? 'так' : 'ні')+
            ' · вібрація: '+(navigator.vibrate ? 'так' : 'ні') : '';
    });
    document.getElementById('wedgeSignal').addEventListener('click',()=>receiptWedgeSignal(true));
    const manual=document.getElementById('receiptWedgeManual');
    manual.addEventListener('click',()=>{
        if(!receiptState.data || !receiptCanEdit() || receiptState.conflict)return;
        const row=receiptState.data.lines.find(item=>!receiptReviewed(item))||receiptState.data.lines[0];
        if(row){openReceiptPosition(row.line);document.getElementById('positionBarcode').focus();}
    });
    document.getElementById('wedgeReset').addEventListener('click',()=>{
        receiptWedgeSettings=Object.assign({},receiptWedgeDefaults);receiptWedgeLearned=false;reset();render();save();report.textContent='Налаштування скинуто.';
    });
    window.addEventListener('blur',reset);
    window.addEventListener('resize',receiptWedgeCompact);
    document.addEventListener('focusin',reset);
    document.addEventListener('keydown',event=>{
        const target=event.target,key=event.key;
        if(typeof key!=='string')return;
        if(event.isComposing || (target.closest && target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])'))){reset();return;}
        if(!testActive() && !receiptWedgeAvailable()){reset();return;}
        if(event.repeat)return;
        if(key==='Enter' || key==='Tab'){
            if(!keys.length && performance.now()-suffixAt<55){event.preventDefault();return;}
            if(finish(key))event.preventDefault();
            else if(testActive())report.textContent='Клавіша: '+key;
            return;
        }
        if(key==='Escape' || key==='BrowserBack' || key==='GoBack'){
            reset();if(testActive()){report.textContent='Клавіша: '+key;return;}
            if(key!=='Escape'){event.preventDefault();document.getElementById('receiptBack').click();}
            return;
        }
        const mapped=key==='Unidentified' && event.ctrlKey && event.code==='BracketRight' ? '\x1d' :
            event.ctrlKey && key===']' ? '\x1d' : key;
        if(mapped.length!==1 || event.altKey || event.metaKey || (event.ctrlKey && mapped!=='\x1d')){
            reset();
            if(testActive()){if(/^F[1-3]$/.test(key))event.preventDefault();report.textContent='Клавіша: '+key;return;}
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
        if(keys.length && gap>receiptWedgeSettings.delay)reset();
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
