const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const previous=require('./previous-quantity-hashes.json');
const clean=source=>source.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
const hash=source=>crypto.createHash('sha256').update(source.trim()).digest('hex');
function handler(source,name){
    const matches=[...source.matchAll(new RegExp('^Функция '+name+'\\([^\\n]*\\n[\\s\\S]*?^КонецФункции','gm'))];
    if(matches.length!==1)throw Error('Неоднозначная или отсутствующая функция: '+name);
    return matches[0];
}
function transform(source,name){
    if(name==='ПриемкаДанные'){
        let result=source.replace('    ЕстьДанныеПоставщика = Объект.Состав.Итог("КоличествоПоДаннымПоставщика") <> 0;\n','')
            .replace('?(ЕстьДанныеПоставщика, Позиция.КоличествоПоДаннымПоставщика, Позиция.Количество)','Позиция.КоличествоПоДаннымПоставщика')
            .replace('Строки, ЕстьПриход);','Строки, ЕстьПриход Или Объект.Принят);');
        if(!result.includes('Документ.Вставить("has_receipt",'))result=result.replace(/    Документ\.Вставить\("accepted",[^\n]+;/,'$&\n    Документ.Вставить("has_receipt", ЕстьПриход);');
        return result;
    }
    return handler(clean(fs.readFileSync(path.join(__dirname,'quantity-template.bsl'),'utf8')),name)[0];
}
function prepare(input){
    let source=clean(input);
    for(const [name,versions] of Object.entries(previous)){
        const old=handler(source,name),digest=hash(old[0]);
        const expected=versions.find(entry=>entry.before===digest || entry.after===digest);
        if(!expected)throw Error('В функции '+name+' есть неизвестные изменения. Исходный модуль сохранён; нужна сверка.');
        if(digest===expected.after)continue;
        const updated=transform(old[0],name);
        if(hash(updated)!==expected.after)throw Error('Не удалось точно перенести правку: '+name);
        source=source.slice(0,old.index)+updated+source.slice(old.index+old[0].length);
    }
    const data=handler(source,'ПриемкаДанные')[0],save=handler(source,'ПриемкаСохранить')[0];
    if(!data.includes('Позиция.КоличествоПоДаннымПоставщика, Позиция.Количество, Штрихкоды)') || /ЕстьДанныеПоставщика/.test(data) || /Позиция\.(?:КоличествоПоДаннымПоставщика|СуммаПоставщика)\s*=/.test(save))throw Error('Проверка разделения количеств не пройдена');
    return source.replace('// формат снимка не меняем чтобы старые revision продолжали работать', '// учитываем правило ожидаемого количества, чтобы старый кеш прошел повторную сверку');
}
if(require.main===module){
    const input=path.resolve(process.argv[2]||''),output=path.resolve(process.argv[3]||path.join(__dirname,'../../android-app/dist/receipt-quantities-ready'));
    const target=path.join(output,'HTTP-service.bsl');
    if(process.platform==='win32' ? input.toLowerCase()===target.toLowerCase() : input===target)throw Error('Выберите отдельную папку: исходный файл не перезаписывается.');
    const result=prepare(fs.readFileSync(input,'utf8'));
    fs.mkdirSync(output,{recursive:true});
    fs.writeFileSync(target,'\uFEFF'+result,'utf8');
    fs.copyFileSync(path.join(__dirname,'QUANTITIES.md'),path.join(output,'README.md'));
    console.log('Готово: '+target);
}
module.exports={prepare,transform,handler,hash,clean};
