const fs=require('node:fs'),path=require('node:path');
const legacy=require('../receipts/prepare-quantities.cjs');
const previous=require('./previous-hashes.json');
const names=['goodsget','goodspost','ЗаписатьШтрихкодТовара','СчетПоставщикаПолеСвязи','СчетПоставщикаОбъект','СчетПоставщикаПриход','СчетПоставщикаКлючСтроки','СчетПоставщикаСтрокиПоКлючу','СчетПоставщикаДанные','СчетПоставщикаСоздатьПриход','СчетаПоставщикаСписок'];
const stageHandlers=['СчетПоставщикаЭтапы','СчетПоставщикаОстатки','СчетПоставщикаЭтапДанные','СчетПоставщикаЗаписатьЭтап'];
names.push(...stageHandlers);
function prepare(input){
    const canonical=legacy.clean(fs.readFileSync(path.join(__dirname,'../Module.bsl'),'utf8'));
    let source=legacy.clean(input);
    const supplierInstalled=/^Функция СчетПоставщикаСоздатьПриход\(/m.test(source);
    if(!supplierInstalled)source=legacy.prepare(source);
    for(const name of names){
        const target=legacy.handler(canonical,name)[0];
        const exists=new RegExp('^Функция '+name+'\\(','m').test(source);
        if(exists){
            const old=legacy.handler(source,name),hash=legacy.hash(old[0]);
            const knownHashes=[previous[name]].flat();
            if(hash!==legacy.hash(target) && !knownHashes.includes(hash))throw Error('В обработчике '+name+' есть неизвестные изменения. Нужна сверка; файл не создан.');
            source=source.slice(0,old.index)+target+source.slice(old.index+old[0].length);
        } else {
            if(['goodsget','goodspost','ЗаписатьШтрихкодТовара'].includes(name) || (supplierInstalled && !['СчетПоставщикаКлючСтроки','СчетПоставщикаСтрокиПоКлючу',...stageHandlers].includes(name)))throw Error('Отсутствует обработчик: '+name);
            source=source.trimEnd()+'\n\n'+target+'\n';
        }
    }
    return source;
}
if(require.main===module){
    const input=path.resolve(process.argv[2]||''),output=path.resolve(process.argv[3]||path.join(__dirname,'../../android-app/dist/supplier-invoices-ready')),target=path.join(output,'HTTP-service.bsl');
    if(input.toLowerCase()===target.toLowerCase())throw Error('Укажите отдельную папку результата. Исходный модуль не перезаписывается.');
    const result=prepare(fs.readFileSync(input,'utf8'));
    fs.mkdirSync(output,{recursive:true});fs.writeFileSync(target,'\uFEFF'+result);
    fs.copyFileSync(path.join(__dirname,'README.md'),path.join(output,'README.md'));
    console.log('Готово: '+target);
}
module.exports={prepare,names};
