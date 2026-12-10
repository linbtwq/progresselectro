const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync('1c/Module.bsl','utf8');
const functions=new Map([...source.matchAll(/^(?:Функция|Процедура)\s+([^\s(]+)\([^]*?^Конец(?:Функции|Процедуры)/gm)].map(match=>[match[1],match[0]]));
const queries=name=>[...functions.get(name).matchAll(/"((?:""|[^"])*)"/g)].map(match=>match[1]).filter(text=>text.includes('Справочник.Номенклатура КАК Ном'));
let checked=0;
for(const name of ['ТоварыСодержимое','ТоварыПоиск','ТоварыПоискПоШтрихкоду','ТаблицаПорцииКаталога','ЦеныПоКодамТоваров','НайтиТоварыЗаказа']){
    const list=queries(name);assert(list.length>0,'missing SQL: '+name);
    for(const query of list){assert.match(query,/НЕ Ном\.Архив/,'archive filter is inside the SQL before the result limit: '+name);checked++;}
}
assert.equal(checked,8);
for(const name of ['ТоварыПоиск','ТоварыПоискПоШтрихкоду'])for(const query of queries(name))assert.match(query,/УПОРЯДОЧИТЬ ПО\s*(?:\|\s*)?Ном\.Наименование, Ном\.Код/);
for(const query of queries('НайтиТоварыЗаказа'))assert.match(query,/УПОРЯДОЧИТЬ ПО Наименование,/);
assert.match(functions.get('ТаблицаПорцииКаталога'),/Ном\.Код > &Курсор/);
assert.match(functions.get('ТаблицаПорцииКаталога'),/УПОРЯДОЧИТЬ ПО Код/,'keyset pagination must retain code order');
assert.match(functions.get('customerOrderGet'),/Не Товар\.Архив/);
assert.match(functions.get('ДобавитьСтрокиЗаказа'),/ИЛИ Товар\.Архив/,'a stale offline draft cannot order an archived item');
assert.match(functions.get('КонтекстКешаКаталога'),/active-products-v1/);
assert.match(functions.get('goodsget'),/active-products-v1:/,'cheap check token must invalidate previous page snapshots');
assert.doesNotMatch(functions.get('ПриемкаДанные'),/\.Архив/,'archiving cannot remove historical receipt rows');

const box={innerHTML:'',dataset:{},scrollTop:0,querySelector:()=>null,insertAdjacentHTML(_,html){this.innerHTML+=html;}};
const ctx=vm.createContext({APP_CONFIG:{pageSize:2},currentUser:null,catalogSavedAt:1,goodsData:[],document:{getElementById:()=>box},
    normalizeGoods:item=>({...item}),rememberRecentSearch(){},goodsCardHtml:item=>item.code+';',goodsListEndHtml:()=>'',fmt:String,money:String});
vm.runInContext(fs.readFileSync('javascript/features/search.js','utf8'),ctx);
const input=[{code:'30',name:'Ящик'},{code:'10',name:'Автомат'},{code:'20',name:'Кабель'},{code:'01',name:'автомат'},{code:'folder',name:'А',type:'folder'}];
for(const fromServer of [true,false]){
    ctx.refreshVisibleGoodsPrices=()=>{};ctx.renderGoodsResults(input,'а',fromServer,false,'name');
    assert.deepEqual(Array.from(vm.runInContext('_goodsResults',ctx),item=>item.code),['01','10','20','30']);
    assert.equal(vm.runInContext('_goodsShown',ctx),2,'sorting happens before the first visible page');
    ctx.showMoreGoods();assert.equal(vm.runInContext('_goodsShown',ctx),4);
}
assert.deepEqual(input.map(item=>item.code),['30','10','20','01','folder'],'render sorting cannot mutate the source catalog');
console.log('PASS: archive filters in eight SQL queries, exact-code and stale-order guards, name ordering, unchanged code cursors, fresh server cache namespace and alphabetical local/remote pagination');
