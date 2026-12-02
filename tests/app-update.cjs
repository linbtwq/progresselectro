const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

(async () => {
    let version = 101, release = 102, networkError = false, downloads = 0, confirmations = 0, checks = 0;
    const messages = [];
    const button = {hidden:true,disabled:false,addEventListener() {}};
    const link = {hidden:false};
    const ctx = vm.createContext({
        AbortController, setTimeout, clearTimeout,
        window:{Capacitor:{Plugins:{AppUpdate:{
            getVersion:async()=>({versionCode:version}), download:async()=>{downloads++;}
        }}}},
        document:{getElementById:id=>id === 'appUpdateBtn' ? button : link},
        async fetch() {
            checks++;
            if (networkError) throw new Error('offline');
            return {ok:true,json:async()=>({tag_name:'android-'+release,assets:[{name:'ProgresElectro.apk',state:'uploaded'}]})};
        },
        closeSettingsPanel(){},showToast:message=>messages.push(message),
        showConfirmDialog:async()=>{confirmations++; return true;}
    });
    vm.runInContext(fs.readFileSync('javascript/app/update.js','utf8'),ctx);
    ctx.initAppUpdate();
    assert.equal(link.hidden,true);
    assert.equal(button.hidden,false);
    await ctx.checkAppUpdate();
    assert.equal(downloads,1);
    assert.equal(confirmations,1);
    await ctx.checkAppUpdate();
    assert.equal(checks,1,'automatic prompt should appear once per app session');
    version = release;
    await ctx.checkAppUpdate(true);
    assert.match(messages.at(-1),/остання версія/);
    networkError = true;
    await ctx.checkAppUpdate(true);
    assert.match(messages.at(-1),/Не вдалося/);
    assert.equal(button.disabled,false);
    assert.equal(downloads,1);
    console.log('PASS: automatic update offer, repeat suppression, latest version, manual network error');
})().catch(error=>{console.error(error);process.exitCode=1;});
