const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const hash='a'.repeat(64);
function fixture(){
    const nodes=new Map(),timers=new Map(),messages=[];let timer=0;
    const node=id=>{
        if(!nodes.has(id)){
            const events={},classes=new Set();
            nodes.set(id,{id,hidden:false,disabled:false,textContent:'',children:[],
                classList:{contains:key=>classes.has(key),add:key=>classes.add(key),remove:key=>classes.delete(key)},
                addEventListener:(event,fn)=>events[event]=fn,click:()=>events.click?.(),focus(){},setAttribute(){},
                append(child){this.children.push(child);},replaceChildren(){this.children=[];}});
        }return nodes.get(id);
    };
    const info={schema:1,versionCode:102,versionName:'0.7.46',size:5000000,sha256:hash,history:[
        {version:'0.7.46',changes:['Скачування в застосунку']},{version:'0.7.44',changes:['Товари списком']},{version:'0.7.45',changes:['Пошук за назвою']}]};
    const model={code:101,name:'0.7.43',state:{status:'idle'},modal:false,scanning:false,networkError:false,duringReply:null,permission:false,checks:0,downloads:0,installs:0};
    let element=0;
    const document={visibilityState:'visible',getElementById:node,createElement:tag=>node(tag+(++element)),activeElement:null,contains:()=>true,addEventListener(){},querySelector:()=>model.modal?{}:null};
    const updater={
        getVersion:async()=>({versionCode:model.code,versionName:model.name}),getState:async()=>structuredClone(model.state),getReleaseInfo:async()=>structuredClone(info),
        download:async options=>{assert.equal(options.sha256,hash);assert.equal(options.size,info.size);model.downloads++;model.state={status:'downloading',versionCode:102,versionName:'0.7.46',total:info.size,downloaded:123,progress:1,releaseInfo:info};return model.state;},
        install:async options=>{assert.equal(options.versionCode,102);assert.equal(options.sha256,hash);model.installs++;return model.permission?{permissionRequired:true}:{opened:true};},cancel:async()=>model.state={status:'idle'},addListener(){}
    };
    const context=vm.createContext({console,AbortController,document,currentUser:{id:'one'},window:{Capacitor:{Plugins:{AppUpdate:updater}}},
        receiptPositionActive:()=>model.scanning,closeSettingsPanel(){},showToast:text=>messages.push(text),
        setTimeout:fn=>{timers.set(++timer,fn);return timer;},clearTimeout:id=>timers.delete(id),
        fetch:async()=>{model.checks++;if(model.networkError)throw new Error('offline');if(model.withdrawn)return {ok:false,status:404};model.duringReply?.();return {ok:true,json:async()=>({tag_name:'android-'+info.versionCode,assets:[{name:'ProgresElectro.apk',state:'uploaded',size:info.size,digest:'sha256:'+info.sha256}]})};}});
    vm.runInContext(fs.readFileSync('javascript/app/update.js','utf8'),context);context.initAppUpdate();
    const run=code=>vm.runInContext(code,context);
    return {context,run,model,node,messages,info};
}
(async()=>{
    const f=fixture(),{context:c,model:m,node}=f;
    assert.deepEqual(Array.from(c.appUpdateChanges(f.info.history,'0.7.43','0.7.46'),entry=>entry.version),['0.7.44','0.7.45','0.7.46']);
    assert.deepEqual(Array.from(c.appUpdateChanges(f.info.history,'0.7.45','0.7.46'),entry=>entry.version),['0.7.46']);
    assert(c.compareAppVersions('0.7.9','0.7.10')<0);
    assert.throws(()=>c.validateAppUpdateInfo({...f.info,size:0},102));
    assert.throws(()=>c.validateAppUpdateInfo(f.info,102,{size:f.info.size,digest:'sha256:'+'b'.repeat(64)}));
    m.modal=true;await c.checkAppUpdate();assert.equal(m.checks,0);
    m.modal=false;m.scanning=true;await c.checkAppUpdate();assert.equal(m.checks,0);
    m.scanning=false;c.document.activeElement={matches:()=>true};
    await c.checkAppUpdate();assert.equal(m.checks,0,'typing does not trigger an automatic update offer');
    c.document.activeElement=null;
    m.scanning=false;m.duringReply=()=>m.modal=true;await c.checkAppUpdate();assert.equal(node('appUpdateOverlay').classList.contains('active'),false);
    m.modal=false;m.duringReply=null;await c.checkAppUpdate();
    assert(node('appUpdateOverlay').classList.contains('active'));assert.equal(m.downloads,0,'offer never starts a download without a click');
    const notes=JSON.stringify(node('appUpdateNotes').children);assert(notes.includes('0.7.44') && notes.includes('0.7.45') && notes.includes('0.7.46'));
    const checks=m.checks;await c.checkAppUpdate();assert.equal(m.checks,checks,'automatic offer only once');
    await c.runAppUpdateAction();assert.equal(m.downloads,1);assert.equal(node('appUpdateProgress').hidden,false);assert.equal(node('appUpdateAction').disabled,true);
    c.closeAppUpdatePanel();assert.equal(m.state.status,'downloading','closing does not cancel the system download');
    await c.checkAppUpdate(true);assert.equal(m.downloads,1);assert(node('appUpdateOverlay').classList.contains('active'));
    m.state={...m.state,status:'ready',progress:100};await c.refreshAppUpdateState();assert.equal(node('appUpdateAction').textContent,'Встановити');
    m.permission=true;await c.runAppUpdateAction();assert.equal(m.installs,1);assert.match(node('appUpdateStatus').textContent,/Дозвольте/);
    m.permission=false;await c.runAppUpdateAction();assert.equal(m.installs,2);assert.equal(m.downloads,1);
    await c.refreshAppUpdateState();assert.equal(node('appUpdateAction').textContent,'Встановити','installer cancellation keeps the downloaded APK available');

    const restored=fixture();restored.model.state={status:'ready',versionCode:102,versionName:'0.7.46',releaseInfo:restored.info};restored.model.networkError=true;
    await restored.context.checkAppUpdate(true);assert.equal(restored.model.checks,1,'a saved APK still requires the current release check');
    await restored.context.runAppUpdateAction();assert.equal(restored.model.downloads,0);assert.equal(restored.model.installs,0);
    restored.model.networkError=false;await restored.context.checkAppUpdate(true);
    await restored.context.runAppUpdateAction();assert.equal(restored.model.installs,1,'current verified APK can be installed without downloading it again');
    restored.model.state={...restored.model.state,status:'error',error:'Файл пошкоджено'};await restored.context.refreshAppUpdateState();
    await restored.context.checkAppUpdate(true);assert.equal(restored.node('appUpdateError').hidden,false);assert.equal(restored.node('appUpdateAction').textContent,'Спробувати ще раз');
    await restored.context.runAppUpdateAction();assert.equal(restored.model.downloads,1);

    const withdrawn=fixture();withdrawn.model.state={status:'ready',versionCode:102,releaseInfo:structuredClone(withdrawn.info)};
    await withdrawn.context.checkAppUpdate(true);withdrawn.model.withdrawn=true;
    await withdrawn.context.runAppUpdateAction();assert.equal(withdrawn.model.installs,0,'a release withdrawn after opening the panel cannot be installed');
    assert.match(withdrawn.node('appUpdateError').textContent,/більше недоступне/);
    const replaced=fixture();replaced.model.state={status:'ready',versionCode:102,releaseInfo:structuredClone(replaced.info)};
    await replaced.context.checkAppUpdate(true);replaced.info.versionCode=103;replaced.info.versionName='0.7.47';
    await replaced.context.runAppUpdateAction();assert.equal(replaced.model.installs,0);assert.equal(replaced.model.downloads,0);
    assert.equal(replaced.node('appUpdateTitle').textContent,'Оновлення 0.7.47');

    const latest=fixture();latest.model.code=102;latest.model.name='0.7.46';await latest.context.checkAppUpdate(true);assert.match(latest.messages.at(-1),/остання версія/);
    const failed=fixture();failed.model.networkError=true;await failed.context.checkAppUpdate();await failed.context.checkAppUpdate();assert.equal(failed.model.checks,1);
    await failed.context.checkAppUpdate(true);assert.equal(failed.model.checks,2);assert.equal(failed.node('appUpdateBtn').disabled,false);
    const stale=fixture();stale.model.duringReply=()=>stale.context.currentUser={id:'two'};await stale.context.checkAppUpdate();assert.equal(stale.node('appUpdateOverlay').classList.contains('active'),false);
    console.log('PASS: release validation, explicit download and install, cached file checks, withdrawn and replaced releases, permission guidance and retry');
})().catch(error=>{console.error(error);process.exitCode=1;});
