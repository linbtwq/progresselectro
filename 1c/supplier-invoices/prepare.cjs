const fs=require('node:fs'),path=require('node:path');
const legacy=require('../receipts/prepare-quantities.cjs');
const previous=require('./previous-hashes.json');
const names=['goodsget','goodspost','ЗаписатьШтрихкодТовара','СчетПоставщикаПолеСвязи','СчетПоставщикаОбъект','СчетПоставщикаПриход','СчетПоставщикаДанные','СчетПоставщикаСоздатьПриход','СчетаПоставщикаСписок'];
function prepare(input){
    const canonical=legacy.clean(fs.readFileSync(path.join(__dirname,'../Module.bsl'),'utf8'));
    let source=legacy.clean(input);
    if(/^Функция СчетПоставщикаСоздатьПриход\(/m.test(source)){
        for(const name of names)if(legacy.hash(legacy.handler(source,name)[0])!==legacy.hash(legacy.handler(canonical,name)[0]))throw Error('В обработчике '+name+' есть другие изменения. Нужна сверка; файл не создан.');
        return source;
    }
    source=legacy.prepare(source);
    for(const name of names){
        const target=legacy.handler(canonical,name)[0];
        if(previous[name]){
            const old=legacy.handler(source,name),hash=legacy.hash(old[0]);
            if(hash!==previous[name] && hash!==legacy.hash(target))throw Error('В обработчике '+name+' есть неизвестные изменения. Нужна сверка; файл не создан.');
            source=source.slice(0,old.index)+target+source.slice(old.index+old[0].length);
        } else {
            if(new RegExp('^Функция '+name+'\\(','m').test(source))throw Error('Имя обработчика уже занято: '+name);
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
