const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=file=>fs.readFileSync('javascript/'+file,'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(extra={}) {
    const nodes=new Map(),events=new EventTarget(),timers=new Map(),messages=[];
    let nextTimer=0;
    const document={activeElement:null,visibilityState:'visible',
        addEventListener:(...args)=>events.addEventListener(...args),removeEventListener:(...args)=>events.removeEventListener(...args),
        dispatchEvent:event=>events.dispatchEvent(event),contains:element=>!!element,
        querySelector:()=>null,querySelectorAll:()=>[],
        getElementById:id=>{
            if(!nodes.has(id)) {
                const element=new EventTarget(),classes=new Set();
                Object.assign(element,{id,value:'',style:{},dataset:{},hidden:false,disabled:false,textContent:'',tagName:'BUTTON',
                    classList:{add:name=>classes.add(name),remove:name=>classes.delete(name),contains:name=>classes.has(name),toggle(name,on){on??=!classes.has(name);on?classes.add(name):classes.delete(name);return on;}},
                    focus(){document.activeElement=element;},click(){if(!element.disabled)element.dispatchEvent(new Event('click'));},
                    setAttribute(){},replaceChildren(){},querySelector:()=>null});
                nodes.set(id,element);
            }
            return nodes.get(id);
        }};
    document.body=document.getElementById('body');document.documentElement=document.getElementById('html');
    const values=new Map();
    const context=vm.createContext({console,AbortController,URL,Event,document,
        window:{matchMedia:()=>({matches:false})},navigator:{onLine:true},location:{href:'http://test/'},
        setTimeout:fn=>{timers.set(++nextTimer,fn);return nextTimer;},clearTimeout:id=>timers.delete(id),
        localStorage:{getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)},
        showToast:message=>messages.push(message),escapeHtml:String,...extra});
    const run=code=>vm.runInContext(code,context);
    return {context,run,read:file=>run(source(file)),document,nodes,values,timers,messages};
}
function key(document,value) {
    const event=new Event('keydown',{cancelable:true});Object.defineProperty(event,'key',{value});
    document.dispatchEvent(event);return event;
}
(async()=>{
    // Два вопроса не делят одну кнопку и не подтверждаются одним нажатием.
    const d=fixture({currentUser:{id:'one'}});d.read('ui/dialog.js');
    d.context.getTopModal=()=>d.document.getElementById('confirmDialogOverlay');
    const button=d.document.getElementById('confirmDialogOk');
    let secondAnswer;
    const first=d.context.showConfirmDialog({title:'Первый'});
    const second=d.context.showConfirmDialog({title:'Второй'}).then(value=>secondAnswer=value);
    assert.equal(d.document.getElementById('confirmDialogTitle').textContent,'Первый');
    button.click();assert.equal(await first,true);await tick();assert.equal(secondAnswer,undefined);
    assert.equal(d.document.getElementById('confirmDialogTitle').textContent,'Второй');
    d.document.querySelector=()=>({open:true});key(d.document,'Enter');await tick();assert.equal(secondAnswer,undefined,'native dialog must own Enter');
    d.document.querySelector=()=>null;key(d.document,'Escape');await second;assert.equal(secondAnswer,false);
    assert.equal(d.timers.size,0,'closed dialog cannot steal focus with an old timer');
    const old=d.context.showConfirmDialog({title:'Старый'}),queued=d.context.showConfirmDialog({title:'Следующий'});
    d.context.cancelConfirmDialogs();assert.equal(await old,false);assert.equal(await queued,false);await tick();
    assert.equal(d.document.getElementById('confirmDialogOverlay').classList.contains('active'),false);
    const active=d.context.showConfirmDialog({title:'Активный'}),stale=d.context.showConfirmDialog({title:'Другой пользователь'});
    d.context.currentUser={id:'two'};button.click();await active;assert.equal(await stale,false);await tick();

    // Вход не дублируется по Enter; поздний ответ не возвращает завершённую сессию.
    const a=fixture({APP_CONFIG:{apiBase:'http://test/api'}});a.read('auth.js');
    const overlay=a.document.getElementById('authOverlay'),loginButton=a.document.getElementById('loginButton');
    overlay.querySelector=()=>loginButton;a.context.showUserInfo=()=>{};
    let requests=0,starts=0,respond;
    a.context.startApp=()=>starts++;a.context.fetchWithTimeout=()=>{requests++;return new Promise(resolve=>respond=resolve);};
    const pin=a.document.getElementById('pinInput');pin.value='1234';
    const login=a.context.login();await a.context.login();assert.equal(requests,1);assert.equal(loginButton.disabled,true);
    a.context.logout();respond({ok:true,json:async()=>({Code:'new',Name:'User'})});await login;
    assert.equal(a.run('currentUser'),null);assert.equal(starts,0);assert.equal(overlay.style.display,'flex');
    pin.value='1234';const retry=a.context.login();respond({ok:true,json:async()=>({Code:'new',Name:'User'})});await retry;
    assert.equal(a.run('currentUser.id'),'new');assert.equal(starts,1);
    a.context.logout();for(const fn of a.timers.values())fn();assert.equal(overlay.style.display,'flex','old fade timer cannot hide sign-in after logout');

    // Запрет localStorage не ломает запуск, внешний вид или успешный вход.
    const blocked={getItem(){throw Error('denied');},setItem(){throw Error('denied');},removeItem(){throw Error('denied');}};
    const b=fixture({localStorage:blocked,APP_CONFIG:{apiBase:'http://test/api'}});b.read('auth.js');assert.equal(b.run('currentUser'),null);
    b.read('ui/theme.js');assert.doesNotThrow(()=>b.context.initTheme());assert.doesNotThrow(()=>b.context.initFontScale());
    b.document.getElementById('fontScaleBtn').click();assert.equal(b.document.documentElement.style.fontSize,'19px');
    b.document.getElementById('authOverlay').querySelector=()=>b.document.getElementById('loginButton');
    b.context.showUserInfo=()=>{};b.context.fetchWithTimeout=async()=>({ok:true,json:async()=>({Code:'ok'})});
    b.document.getElementById('pinInput').value='1234';await b.context.login();assert.equal(b.run('currentUser.id'),'ok');
    assert(b.messages.some(message=>message.includes('не дозволив зберегти')));assert.doesNotThrow(()=>b.context.logout());

    // Очистка кеша не удаляет настройки подключения и введённую работу.
    const c=fixture({readQueue:()=>[],closeSettingsPanel(){},showConfirmDialog:async()=>true});
    c.context.console={...console,warn(){}};
    const deleted=[];let reloads=0,fail=false;
    c.context.window.caches={};c.context.caches={keys:async()=>['progres-electro-vold','other-app'],delete:async name=>deleted.push(name)};
    c.context.clearLocalDb=async strict=>{assert.equal(strict,true);if(fail)throw Error('disk');};c.context.location.reload=()=>reloads++;
    for(const [key,value] of Object.entries({apiBaseOverride:'http://test/api',interfaceStyle:'classic',fontScale:'22px',catalogSearchField:'code','receiptDraft:one:doc':'counts','customerOrderDraft:one':'order'}))c.values.set(key,value);
    const before=[...c.values];c.read('app/clearCache.js');c.context.initClearCacheButton();
    c.document.getElementById('clearCacheBtn').click();await tick();await tick();
    assert.deepEqual([...c.values],before);assert.deepEqual(deleted,[],'clearing cached catalog data preserves the offline shell');
    for(const fn of c.timers.values())fn();assert.equal(reloads,1);c.timers.clear();
    c.document.getElementById('clearCacheBtn').disabled=false;fail=true;c.document.getElementById('clearCacheBtn').click();await tick();await tick();
    assert.equal(c.document.getElementById('clearCacheBtn').disabled,false);assert.equal(c.timers.size,0,'failed clear must not reload');assert(c.messages.at(-1).includes('Не вдалося'));

    // Горячие клавиши не запускают обновление под открытым окном.
    let refreshes=0;const f=fixture({_isFormField:()=>false,currentUser:{id:'one'},shipmentSending:false,shipmentReviewPending:false,manualRefresh:()=>refreshes++});
    f.read('ui/focus.js');f.context.getTopModal=()=>({});f.context.onKeyDown({key:'r',preventDefault(){}});assert.equal(refreshes,0);
    f.context.getTopModal=()=>null;f.document.querySelector=()=>({open:true});f.context.onKeyDown({key:'r',preventDefault(){}});assert.equal(refreshes,0);
    f.document.querySelector=()=>null;f.context.onKeyDown({key:'r',preventDefault(){}});assert.equal(refreshes,1);
    console.log('PASS: serialized confirmations, modal keyboard ownership, canceled session prompts, login deduplication and cancellation, denied storage, preserved preferences and drafts, failed cache clear and safe shortcuts');
})().catch(error=>{console.error(error);process.exitCode=1;});
