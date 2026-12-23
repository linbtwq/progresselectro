const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const rows=[
    {line:1,name:'Розетка',expected:5,quantity:5,barcodes:[]},
    {line:2,name:'Кабель',expected:20,quantity:20,barcodes:[]},
    {line:3,name:'Автомат',expected:10,quantity:10,barcodes:[]}
];
const invoice={document:{id:'receipt'},revision:'1',lines:rows};
const user={id:'employee'},storage=new Map(),nodes=new Map();
const element=id=>{
    if(!nodes.has(id))nodes.set(id,{value:'',innerHTML:''});
    return nodes.get(id);
};
const context=vm.createContext({
    currentUser:user,invoice,document:{getElementById:element},fmt:String,escapeHtml:String,
    localStorage:{setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
    readJsonSafe:(key,fallback)=>storage.has(key) ? JSON.parse(storage.get(key)) : fallback
});
vm.runInContext(fs.readFileSync('javascript/features/receipts.js','utf8'),context);
context.updateReceiptSummary=()=>{};
context.restoreReceiptDraft(invoice,user);
const render=()=>{
    context.renderReceiptLines();
    return [...element('receiptLines').innerHTML.matchAll(/data-receipt-line="(\d+)"/g)].map(match=>Number(match[1]));
};
assert.deepEqual(render(),[1,2,3]);
assert.match(element('receiptLines').innerHTML,/data-receipt-quantity="1"[^>]*value="1"/);
assert.equal(context.receiptReviewed(rows[0]),false,'displaying one must not mark an untouched row as checked');
assert.equal(context.receiptReceived(rows[0]),0,'an unconfirmed suggestion must not enter receipt totals');
context.recordReceiptQuantity(3,'0');
context.recordReceiptQuantity(2,'8');
assert.deepEqual(render(),[2,3,1]);
context.restoreReceiptDraft(invoice,user);
assert.deepEqual(render(),[2,3,1],'recently updated order survives reopening the draft');
assert.match(element('receiptLines').innerHTML,/data-receipt-quantity="3"[^>]*value="0"/);
vm.runInContext('receiptState.lineSort="quantity"',context);
assert.deepEqual(render(),[2,3,1]);
vm.runInContext('receiptState.lineSort="alphabet"',context);
assert.deepEqual(render(),[3,2,1]);
context.recordReceiptQuantity(1,'1');
vm.runInContext('receiptState.lineSort="recent"',context);
assert.deepEqual(render(),[1,2,3]);
console.log('PASS: one as suggestion, explicit zero, persisted recent order, invoice quantity and Ukrainian alphabetical sorting');
