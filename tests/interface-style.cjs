const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const classList=()=>{const values=new Set();return {contains:key=>values.has(key),add:key=>values.add(key),remove:key=>values.delete(key),toggle(key,value){if(value===undefined)value=!values.has(key);if(value)values.add(key);else values.delete(key);return value;}};};const root=classList(),body=classList();
const saved=new Map([['cachedGoods:employee','catalog'],['shipmentDraft:employee','order'],['receiptDraft:employee:one','counts']]);
const listeners={},control={value:'',addEventListener:(name,handler)=>listeners[name]=handler},meta={content:''};let blocked=false,replaced='',notices=0;
const ctx=vm.createContext({console,URL,document:{documentElement:{classList:root},body:{classList:body},getElementById:()=>control,querySelector:()=>meta,addEventListener(){}},
    window:{location:{href:'https://example.test/?other=1&ui=classic#section'},history:{state:{keep:true},replaceState:(state,_,url)=>{assert.equal(state.keep,true);replaced=url;}},addEventListener:(name,handler)=>listeners[name]=handler},
    localStorage:{setItem:(key,value)=>{if(blocked)throw Error('blocked');saved.set(key,value);}},showToast:()=>notices++});
for(const file of ['theme','interfaceStyle'])vm.runInContext(fs.readFileSync('javascript/ui/'+file+'.js','utf8'),ctx);
root.add('photo-ui');ctx.initInterfaceStyle();assert.equal(control.value,'photo');assert.equal(meta.content,'#f5f5f5');assert.equal(saved.has('interfaceStyle'),false,'boot must not rewrite a saved preference');
control.value='classic';listeners.change();assert.equal(root.contains('photo-ui'),false);assert.equal(saved.get('interfaceStyle'),'classic');assert.equal(meta.content,'#f4f5f7');assert.equal(replaced,'https://example.test/?other=1#section');
control.value='photo';listeners.change();assert(root.contains('photo-ui'));assert.equal(saved.get('interfaceStyle'),'photo');
body.add('dark-theme');ctx.applyInterfaceStyle('photo');assert.equal(meta.content,'#17191c');ctx.applyInterfaceStyle('classic');assert.equal(meta.content,'#15171b');
listeners.storage({key:'interfaceStyle',newValue:'photo'});assert(root.contains('photo-ui'));assert.equal(control.value,'photo');assert.equal(saved.get('interfaceStyle'),'classic','cross-tab sync must not echo a storage write');
listeners.storage({key:'other',newValue:'classic'});assert(root.contains('photo-ui'));
blocked=true;ctx.applyInterfaceStyle('photo');assert(root.contains('photo-ui'));assert.equal(notices,1,'blocked preference storage still permits switching in this tab');
assert.equal(saved.get('cachedGoods:employee'),'catalog');assert.equal(saved.get('shipmentDraft:employee'),'order');assert.equal(saved.get('receiptDraft:employee:one'),'counts');
const html=fs.readFileSync('index.html','utf8'),boot=html.slice(html.indexOf("var interfaceStyle = 'photo'"),html.indexOf("document.documentElement.classList.toggle('photo-ui', interfaceStyle === 'photo');")+"document.documentElement.classList.toggle('photo-ui', interfaceStyle === 'photo');".length);
for(const [search,preference,expected] of [['','',true],['','classic',false],['?ui=classic','photo',false],['?ui=photo','classic',true],['?ui=invalid','classic',false]]){
    const classes=classList();vm.runInNewContext(boot,{URLSearchParams,window:{location:{search}},localStorage:{getItem:()=>preference},document:{documentElement:{classList:classes}}});assert.equal(classes.contains('photo-ui'),expected);
}
const classes=classList();vm.runInNewContext(boot,{URLSearchParams,window:{location:{search:'?ui=classic'}},localStorage:{getItem:()=>{throw Error('blocked');}},document:{documentElement:{classList:classes}}});assert.equal(classes.contains('photo-ui'),false,'emergency rollback works even without browser storage');
assert.match(fs.readFileSync('.github/workflows/android.yml','utf8'),/if: github\.event_name == 'workflow_dispatch' \|\| !contains\(github\.event\.head_commit\.message, '\[web-only\]'\)/);
console.log('PASS: default and saved styles, emergency URL rollback, no business data changes, live toggle, dark meta colors, cross-tab sync, denied storage and web-only Android build guard');
