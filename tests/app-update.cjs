const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

(async () => {
    let version = 101, release = 102, networkError = false, downloads = 0, confirmations = 0, checks = 0;
    const messages = [];
    let modalOpen=false, scanning=false, startWorkOnReply=false, changeUserOnReply=false;
    const button = {hidden:true,disabled:false,addEventListener() {}};
    const link = {hidden:false};
    const ctx = vm.createContext({
        AbortController, setTimeout, clearTimeout,
        window:{Capacitor:{Plugins:{AppUpdate:{
            getVersion:async()=>({versionCode:version}), download:async()=>{downloads++;}
        }}}},
        document:{getElementById:id=>id === 'appUpdateBtn' ? button : link,querySelector:()=>modalOpen?{}:null},
        currentUser:{id:'one'},receiptPositionActive:()=>scanning,
        async fetch() {
            checks++;
            if (networkError) throw new Error('offline');
            return {ok:true,json:async()=>{
                if(startWorkOnReply)modalOpen=true;
                if(changeUserOnReply)ctx.currentUser={id:'two'};
                return {tag_name:'android-'+release,assets:[{name:'ProgresElectro.apk',state:'uploaded'}]};
            }};
        },
        closeSettingsPanel(){},showToast:message=>messages.push(message),
        showConfirmDialog:async()=>{confirmations++; return true;}
    });
    vm.runInContext(fs.readFileSync('javascript/app/update.js','utf8'),ctx);
    ctx.initAppUpdate();
    assert.equal(link.hidden,true);
    assert.equal(button.hidden,false);
    modalOpen=true;await ctx.checkAppUpdate();assert.equal(checks,0,'automatic check waits for modal closure');
    modalOpen=false;scanning=true;await ctx.checkAppUpdate();assert.equal(checks,0,'receiving must not be interrupted');
    scanning=false;startWorkOnReply=true;await ctx.checkAppUpdate();assert.equal(confirmations,0,'work started while the check was in flight');
    modalOpen=false;startWorkOnReply=false;
    await ctx.checkAppUpdate();
    assert.equal(downloads,1);
    assert.equal(confirmations,1);
    await ctx.checkAppUpdate();
    assert.equal(checks,2,'automatic prompt should appear once per app session');
    version = release;
    await ctx.checkAppUpdate(true);
    assert.match(messages.at(-1),/остання версія/);
    networkError = true;
    await ctx.checkAppUpdate(true);
    assert.match(messages.at(-1),/Не вдалося/);
    assert.equal(button.disabled,false);
    assert.equal(downloads,1);
    networkError=false;version=101;changeUserOnReply=true;ctx.initAppUpdate();await ctx.checkAppUpdate();
    assert.equal(confirmations,1,'reply for an ended session cannot open an update prompt');assert.equal(downloads,1);
    changeUserOnReply=false;networkError=true;ctx.initAppUpdate();const before=checks;
    await ctx.checkAppUpdate();await ctx.checkAppUpdate();assert.equal(checks,before+1,'network failures back off instead of polling on every status tick');
    await ctx.checkAppUpdate(true);assert.equal(checks,before+2,'manual check remains available during backoff');
    console.log('PASS: idle update offer, scanner and modal deferral, work starting during request, session cancellation, repeat suppression, latest version, manual network error');
})().catch(error=>{console.error(error);process.exitCode=1;});
