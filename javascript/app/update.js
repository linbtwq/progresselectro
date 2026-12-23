let appUpdateCheck = null;
let appUpdateNative = null;
let appUpdateRelease = null;
let appUpdateInstalled = null;
let appUpdateState = {status:'idle'};
let appUpdateRead = null;
let appUpdateTimer = null;
let appUpdateFocus = null;
let appUpdateBusy = false;
let appUpdateInstallNotice = '';

function checkAppUpdate(manual = false) { return appUpdateCheck?.(manual); }
function appUpdateWorkspaceBusy() {
    return document.visibilityState === 'hidden' || !!document.querySelector?.('.modal-overlay.active, dialog[open]') ||
        !!document.activeElement?.matches('input, textarea, [contenteditable="true"]') ||
        (typeof shipmentSending !== 'undefined' && shipmentSending) ||
        (typeof shipmentReviewPending !== 'undefined' && shipmentReviewPending) ||
        (typeof receiptState !== 'undefined' && (receiptState.saving || receiptState.review)) ||
        (typeof receiptPositionActive === 'function' && receiptPositionActive());
}
function compareAppVersions(left, right) {
    const a=String(left).split('.').map(Number),b=String(right).split('.').map(Number);
    for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]-b[i];
    return 0;
}
function appUpdateChanges(history, installed, latest) {
    if(!Array.isArray(history))return [];
    const valid=history.filter(entry=>/^\d+\.\d+\.\d+$/.test(entry?.version) && Array.isArray(entry.changes));
    const result=valid.filter(entry=>(!installed || compareAppVersions(entry.version,installed)>0) && compareAppVersions(entry.version,latest)<=0);
    // повторная сборка с тем же названием версии тоже может иметь больший versionCode
    return (result.length ? result : valid.filter(entry=>entry.version===latest)).sort((a,b)=>compareAppVersions(a.version,b.version));
}
function validateAppUpdateInfo(info, versionCode, asset) {
    if(info?.schema!==1 || info.versionCode!==versionCode || !/^\d+\.\d+\.\d+$/.test(info.versionName) ||
        !Number.isSafeInteger(info.size) || info.size<1 || info.size>150*1024*1024 || !/^[a-f0-9]{64}$/.test(info.sha256) ||
        !Array.isArray(info.history) || info.history.length>200)throw new Error('Некоректний опис оновлення');
    if(asset && (asset.size!==info.size || (asset.digest && asset.digest!=='sha256:'+info.sha256)))throw new Error('Дані файлу оновлення не збігаються');
    const versions=new Set();
    for(const entry of info.history){
        if(!/^\d+\.\d+\.\d+$/.test(entry?.version) || versions.has(entry.version) || !Array.isArray(entry.changes) || entry.changes.length>50 ||
            entry.changes.some(text=>typeof text!=='string'||!text.trim()||text.length>2000))throw new Error('Некоректний список змін');
        versions.add(entry.version);
    }
    return info;
}
function appUpdateSize(bytes) { return (Math.max(0,Number(bytes)||0)/1048576).toLocaleString('uk-UA',{maximumFractionDigits:1})+' МБ'; }
function initAppUpdateUi() {
    if(document.getElementById('appUpdateOverlay'))return;
    const overlay=document.createElement('div');overlay.id='appUpdateOverlay';overlay.className='modal-overlay app-update-overlay';
    overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-labelledby','appUpdateTitle');
    overlay.innerHTML='<div class="modal-box"><div class="modal-header"><h3 id="appUpdateTitle">Оновлення застосунку</h3><button type="button" class="modal-close" id="appUpdateClose" aria-label="Закрити">×</button></div><div class="modal-body"><p id="appUpdateVersions" class="update-versions"></p><p id="appUpdateStatus" role="status"></p><progress id="appUpdateProgress" max="100" value="0" hidden aria-label="Завантаження оновлення"></progress><div id="appUpdateNotes" class="update-notes"></div><p id="appUpdateError" class="update-error" role="alert" hidden></p><button type="button" id="appUpdateStop" class="update-stop" hidden>Скасувати завантаження</button></div><div class="modal-footer"><button type="button" class="action-btn btn-secondary" id="appUpdateLater">Пізніше</button><button type="button" class="action-btn" id="appUpdateAction">Оновити</button></div></div>';
    document.body.append(overlay);
    for(const id of ['appUpdateClose','appUpdateLater'])document.getElementById(id).addEventListener('click',closeAppUpdatePanel);
    overlay.addEventListener('click',event=>{if(event.target===overlay)closeAppUpdatePanel();});
    document.getElementById('appUpdateAction').addEventListener('click',runAppUpdateAction);
    document.getElementById('appUpdateStop').addEventListener('click',async()=>{
        if(appUpdateBusy)return;appUpdateBusy=true;renderAppUpdate();
        try{appUpdateState=await appUpdateNative.cancel();}catch(error){appUpdateError(error);}
        finally{appUpdateBusy=false;renderAppUpdate();}
    });
}
function appUpdateError(error) {
    const node=document.getElementById('appUpdateError');if(!node)return;
    node.textContent=error?.message || 'Не вдалося оновити застосунок. Спробуйте ще раз';node.hidden=false;
}
function renderAppUpdateNotes() {
    const node=document.getElementById('appUpdateNotes');if(!node)return;node.replaceChildren();
    const latest=appUpdateRelease?.versionName;
    if(!latest)return;
    const changes=appUpdateChanges(appUpdateRelease.history,appUpdateInstalled?.versionName,latest);
    if(!changes.length){node.textContent='Опис змін ще не додано.';return;}
    const heading=document.createElement('p');heading.className='update-notes-heading';heading.textContent='Після оновлення:';node.append(heading);
    for(const entry of changes){
        const label=document.createElement('h4');label.textContent=entry.version;node.append(label);
        const list=document.createElement('ul');
        for(const text of entry.changes){const item=document.createElement('li');item.textContent=text;list.append(item);}
        node.append(list);
    }
    const oldest=[...(appUpdateRelease.history||[])].sort((a,b)=>compareAppVersions(a.version,b.version))[0]?.version;
    if(appUpdateInstalled?.versionName && oldest && compareAppVersions(appUpdateInstalled.versionName,oldest)<0){
        const notice=document.createElement('p');notice.className='history-note';notice.textContent='Опис змін до версії '+oldest+' ще не додано.';node.append(notice);
    }
    const note=document.createElement('p');note.className='history-note';note.textContent='Скачати потрібно тільки останню версію. Усі ці зміни вже в ній.';node.append(note);
}
function renderAppUpdate() {
    const action=document.getElementById('appUpdateAction');if(!action)return;
    const state=appUpdateState,current=appUpdateStateMatchesRelease();
    const ready=current && state.status==='ready',downloading=current && state.status==='downloading';
    const version=appUpdateRelease?.versionName || '';
    document.getElementById('appUpdateTitle').textContent=ready?'Оновлення готове':version?'Оновлення '+version:'Оновлення застосунку';
    document.getElementById('appUpdateVersions').textContent=[appUpdateInstalled?.versionName?'У вас '+appUpdateInstalled.versionName:'',version?'Нова версія '+version:''].filter(Boolean).join(' · ');
    const status=document.getElementById('appUpdateStatus');
    status.textContent=downloading ? state.paused?'Завантаження продовжиться, коли з’явиться зв’язок':Math.round(state.progress||0)+'% · '+appUpdateSize(state.downloaded)+' з '+appUpdateSize(state.total)
        :ready?appUpdateInstallNotice || 'Файл скачано й перевірено. Натисніть «Встановити», коли буде зручно.':appUpdateRelease?'Розмір: '+appUpdateSize(appUpdateRelease.size):'Перевіряємо оновлення…';
    const progress=document.getElementById('appUpdateProgress');progress.hidden=!downloading;progress.value=state.progress||0;
    const error=document.getElementById('appUpdateError');
    if(current && state.status==='error' && error.hidden){error.textContent=state.error || 'Не вдалося скачати оновлення';error.hidden=false;}
    document.getElementById('appUpdateStop').hidden=!downloading;document.getElementById('appUpdateStop').disabled=appUpdateBusy;
    action.disabled=appUpdateBusy || downloading || (!ready && !appUpdateRelease);
    action.textContent=ready?'Встановити':downloading?'Завантажуємо…':current && state.status==='error'?'Спробувати ще раз':'Оновити';
    const button=document.getElementById('appUpdateBtn');if(button)button.textContent=ready?'Встановити оновлення':downloading?'Оновлення завантажується…':'Перевірити оновлення';
}
function showAppUpdatePanel() {
    initAppUpdateUi();closeSettingsPanel();
    const overlay=document.getElementById('appUpdateOverlay');
    appUpdateInstallNotice='';document.getElementById('appUpdateError').hidden=true;
    appUpdateFocus=document.activeElement;renderAppUpdateNotes();renderAppUpdate();overlay.classList.add('active');
    document.getElementById('appUpdateLater').focus({preventScroll:true});
}
function closeAppUpdatePanel() {
    document.getElementById('appUpdateOverlay')?.classList.remove('active');
    if(appUpdateFocus && document.contains(appUpdateFocus))appUpdateFocus.focus({preventScroll:true});
    appUpdateFocus=null;
}
function refreshAppUpdateState() {
    if(appUpdateRead)return appUpdateRead;
    appUpdateRead=(async()=>{
        try {
            appUpdateState=await appUpdateNative.getState();
            renderAppUpdate();
        } finally {
            appUpdateRead=null;clearTimeout(appUpdateTimer);
            if(appUpdateState.status==='downloading')appUpdateTimer=setTimeout(()=>refreshAppUpdateState().catch(appUpdateError),1000);
        }
        return appUpdateState;
    })();
    return appUpdateRead;
}
function sameAppUpdateRelease(first,second) {
    return !!first && !!second && first.versionCode===second.versionCode && first.sha256===second.sha256;
}
function appUpdateStateMatchesRelease() {
    return sameAppUpdateRelease({versionCode:appUpdateState.versionCode,sha256:appUpdateState.sha256 ?? appUpdateState.releaseInfo?.sha256},appUpdateRelease);
}
async function latestAppUpdate() {
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),12000);
    try {
        const response=await fetch('https://api.github.com/repos/linbtwq/progresselectro/releases/latest',{cache:'no-store',signal:controller.signal});
        if(response.status===404)return null;
        if(!response.ok)throw new Error('Не вдалося перевірити оновлення');
        const release=await response.json(),versionCode=Number(/^android-(\d+)$/.exec(release.tag_name)?.[1]);
        const asset=release.assets?.find(item=>item.name==='ProgresElectro.apk' && item.state==='uploaded');
        if(!asset || !Number.isSafeInteger(versionCode))throw new Error('Не вдалося прочитати дані оновлення');
        if(versionCode<=appUpdateInstalled.versionCode)return null;
        if(appUpdateRelease?.versionCode===versionCode && asset.digest){
            if(asset.digest==='sha256:'+appUpdateRelease.sha256)return validateAppUpdateInfo(appUpdateRelease,versionCode,asset);
        }
        return validateAppUpdateInfo(await appUpdateNative.getReleaseInfo({versionCode}),versionCode,asset);
    }finally{clearTimeout(timeout);}
}
async function runAppUpdateAction() {
    if(appUpdateBusy || !appUpdateRelease)return;
    appUpdateBusy=true;document.getElementById('appUpdateError').hidden=true;renderAppUpdate();
    try {
        const offered=appUpdateRelease;
        appUpdateRelease=await latestAppUpdate();
        if(!appUpdateRelease){renderAppUpdateNotes();appUpdateError(new Error('Це оновлення більше недоступне.'));return;}
        if(!sameAppUpdateRelease(offered,appUpdateRelease)){
            renderAppUpdateNotes();appUpdateError(new Error('З’явилася інша версія. Перегляньте зміни й підтвердьте оновлення.'));return;
        }
        await refreshAppUpdateState();
        const current=appUpdateStateMatchesRelease();
        const {versionCode,versionName,sha256,size}=appUpdateRelease;
        if(current && appUpdateState.status==='ready'){
            const result=await appUpdateNative.install({versionCode,sha256});
            appUpdateInstallNotice=result?.permissionRequired?'Дозвольте встановлення, поверніться й натисніть «Встановити».':'Підтвердіть встановлення у вікні Android.';
        } else if(!current || appUpdateState.status!=='downloading'){
            if(!current && appUpdateState.status==='downloading')await appUpdateNative.cancel();
            appUpdateState=await appUpdateNative.download({versionCode,versionName,sha256,size});
            await refreshAppUpdateState();
        }
    } catch(error){appUpdateError(error);}
    finally{appUpdateBusy=false;renderAppUpdate();}
}
function initAppUpdate() {
    const updater=window.Capacitor?.Plugins?.AppUpdate,button=document.getElementById('appUpdateBtn');
    if(!updater || !button || typeof updater.getState!=='function')return;
    appUpdateNative=updater;initAppUpdateUi();
    const link=document.getElementById('downloadApkLink');if(link)link.hidden=true;button.hidden=false;
    let checkedAutomatically=false,retryAfter=0,checking=false;
    appUpdateCheck=async manual=>{
        if(appUpdateBusy || checking || (!manual && (checkedAutomatically || Date.now()<retryAfter || appUpdateWorkspaceBusy())))return;
        checking=true;button.disabled=true;const user=typeof currentUser==='undefined'?null:currentUser;
        try {
            appUpdateInstalled=await updater.getVersion();
            await refreshAppUpdateState();
            if(user && user!==currentUser)return;
            const latest=await latestAppUpdate();
            if(user && user!==currentUser)return;
            appUpdateRelease=latest;renderAppUpdate();
            if(!latest){checkedAutomatically=true;if(manual)showToast('У вас остання версія або оновлень поки немає');return;}
            if(!manual && appUpdateWorkspaceBusy())return;
            checkedAutomatically=true;showAppUpdatePanel();
        } catch(error){retryAfter=Date.now()+5*60*1000;if(manual)showToast(error.message || 'Не вдалося перевірити оновлення',true);}
        finally{checking=false;button.disabled=false;}
    };
    button.addEventListener('click',()=>checkAppUpdate(true));
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refreshAppUpdateState().catch(appUpdateError);});
    updater.addListener?.('installError',appUpdateError);
}
