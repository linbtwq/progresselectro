const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

(async () => {
    const node = () => ({handlers:{}, children:[], value:'', disabled:false,
        addEventListener(name, handler) { this.handlers[name] = handler; },
        append(...children) { this.children.push(...children); },
        replaceChildren() { this.children = []; }, focus() {}});
    const list=node(), input=node(), save=node(), cancel=node(), status=node(), form=node(), section=node();
    form.querySelector = selector => ({input, 'button[type="submit"]':save, '[data-barcode-cancel]':cancel})[selector];
    section.querySelector = selector => ({'.goods-barcode-list':list, form, '[role="status"]':status})[selector];
    const dialog={open:true, querySelector:()=>section};
    const user={id:'employee'};
    const product={code:'1025',barcodes:['123'],barcode:'123'};
    const requests=[];
    let rejectWrite=false, confirmed=true, persisted;
    const ctx=vm.createContext({
        currentUser:user, goodsData:[product], _goodsResults:[], goodsIndexBuilt:true,
        apiBase:'http://store', APP_CONFIG:{sendTimeoutMs:100},
        document:{createElement:node}, window:{confirm:()=>confirmed},
        localDB:{async saveGoodsBarcodes(userId, code, codes) { persisted={userId,code,codes}; }},
        async fetchWithTimeout(url, options) {
            requests.push({url,options});
            if (options.method !== 'POST') return {ok:true,json:async()=>({barcodes:[{id:'unit',barcode:'123'}]})};
            const data=JSON.parse(options.body);
            return {ok:!rejectWrite,json:async()=>rejectWrite ? {error:'Цей штрихкод уже належить іншому товару.'}
                : {ok:true,barcodes:[{id:'unit',barcode:data.barcode}]}};
        }
    });
    vm.runInContext(fs.readFileSync('javascript/features/barcodes.js','utf8'),ctx);
    ctx.initGoodsBarcodes(dialog, product, user);
    await new Promise(setImmediate);
    assert.equal(save.disabled,false);
    input.value='00123456';
    await form.handlers.submit({preventDefault(){}});
    assert.equal(JSON.parse(requests.at(-1).options.body).barcode,'00123456');
    assert.equal(product.barcodes[0],'00123456');
    assert.equal(persisted.code,'1025');
    list.children[0].children[1].handlers.click();
    confirmed=false; input.value='789';
    const count=requests.length;
    await form.handlers.submit({preventDefault(){}});
    assert.equal(requests.length,count);
    confirmed=true; rejectWrite=true;
    await form.handlers.submit({preventDefault(){}});
    assert.equal(JSON.parse(requests.at(-1).options.body).id,'unit');
    assert.equal(JSON.parse(requests.at(-1).options.body).previous,'00123456');
    assert.equal(product.barcodes[0],'00123456');
    assert.match(status.textContent,/іншому товару/);
    assert.equal(save.disabled,false);
    console.log('PASS: leading zeros, add and edit payloads, confirmation cancellation, failed write preserves barcode, offline persistence');
})().catch(error => {console.error(error);process.exitCode=1;});
