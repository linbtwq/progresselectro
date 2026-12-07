const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

(async () => {
    const node = () => ({handlers:{}, children:[], value:'', disabled:false,
        addEventListener(name, handler) { this.handlers[name] = handler; },
        append(...children) { this.children.push(...children); },
        replaceChildren() { this.children = []; }, focus() {}});
    const list=node(), input=node(), save=node(), cancel=node(), status=node(), form=node(), section=node(),add=node();form.hidden=true;
    form.querySelector = selector => ({input, 'button[type="submit"]':save, '[data-barcode-cancel]':cancel})[selector];
    section.querySelector = selector => ({'.goods-barcode-list':list, form, '[role="status"]':status,'[data-barcode-add]':add})[selector];
    const dialog={open:true, querySelector:()=>section};
    const user={id:'employee'};
    const product={code:'1025',barcodes:['123'],barcode:'123'};
    const requests=[];
    let rejectWrite=false, confirmed=true, persisted;const copied=[],changes=[];
    const ctx=vm.createContext({
        currentUser:user, goodsData:[product], _goodsResults:[], goodsIndexBuilt:true,
        apiBase:'http://store', APP_CONFIG:{sendTimeoutMs:100},
        document:{createElement:node}, window:{confirm:()=>confirmed},
        navigator:{clipboard:{async writeText(value){copied.push(value);}}},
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
    ctx.initGoodsBarcodes(dialog, product, user,{addContext:{receipt_id:'receipt',receipt_line:1,revision:'version'},onChange:(records,change)=>changes.push({records,change})});
    await new Promise(setImmediate);
    assert.equal(save.disabled,false);
    assert.equal(form.hidden,true);add.handlers.click();assert.equal(form.hidden,false,'add form opens only on request');
    input.value='00123456';
    await form.handlers.submit({preventDefault(){}});
    assert.equal(JSON.parse(requests.at(-1).options.body).barcode,'00123456');
    assert.equal(product.barcodes[0],'00123456');
    assert.equal(persisted.code,'1025');
    assert.equal(JSON.parse(requests.at(-1).options.body).receipt_id,'receipt');
    await list.children[0].children[2].handlers.click();assert.deepEqual(copied,['00123456']);assert.match(status.textContent,/скопійовано/);
    assert.equal(changes.at(-1).change.source,'save');
    list.children[0].children[1].handlers.click();
    confirmed=false; input.value='789';
    const count=requests.length;
    await form.handlers.submit({preventDefault(){}});
    assert.equal(requests.length,count);
    confirmed=true; rejectWrite=true;
    await form.handlers.submit({preventDefault(){}});
    assert.equal(JSON.parse(requests.at(-1).options.body).id,'unit');
    assert.equal(JSON.parse(requests.at(-1).options.body).previous,'00123456');
    assert.equal(JSON.parse(requests.at(-1).options.body).receipt_id,undefined,'editing must preserve the selected unit, not clone the receipt unit');
    assert.equal(product.barcodes[0],'00123456');
    assert.match(status.textContent,/іншому товару/);
    assert.equal(save.disabled,false);
    let resolveWrite;ctx.fetchWithTimeout=()=>new Promise(resolve=>resolveWrite=resolve);
    input.value='00999';const pending=form.handlers.submit({preventDefault(){}});dialog.open=false;
    resolveWrite({ok:true,json:async()=>({ok:true,barcodes:[{id:'unit',barcode:'00999'}]})});await pending;
    assert.equal(product.barcodes[0],'00999','confirmed writes must update cached codes even after closing the dialog');
    console.log('PASS: leading zeros, copy, receipt unit on add, existing unit on edit, confirmation cancellation, failed write preserves barcode, close during write, offline persistence');
})().catch(error => {console.error(error);process.exitCode=1;});
