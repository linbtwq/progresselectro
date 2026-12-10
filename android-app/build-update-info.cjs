const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function build(apk,versionCode,destination){
    const version=fs.readFileSync(path.join(__dirname,'../version.js'),'utf8').match(/APP_VERSION\s*=\s*'([^']+)'/)?.[1];
    const history=JSON.parse(fs.readFileSync(path.join(__dirname,'changes.json'),'utf8'));
    if(!Number.isSafeInteger(versionCode)||versionCode<1||versionCode>2147483647)throw Error('Invalid version code');
    const versions=new Set();
    if(!Array.isArray(history)||!history.length||history.length>200)throw Error('Invalid history');
    for(const entry of history){
        if(!/^\d+\.\d+\.\d+$/.test(entry.version)||versions.has(entry.version)||!Array.isArray(entry.changes)||!entry.changes.length||entry.changes.length>50||entry.changes.some(text=>typeof text!=='string'||!text.trim()||text.length>2000))throw Error('Invalid manual changes: '+entry.version);
        versions.add(entry.version);
    }
    const current=history.find(entry=>entry.version===version);
    if(!current)throw Error('Write changes.json for version '+version+' before publishing');
    const bytes=fs.readFileSync(apk),size=bytes.length,sha256=crypto.createHash('sha256').update(bytes).digest('hex');
    if(size<1||size>150*1024*1024)throw Error('Invalid APK size');
    const metadata={schema:1,versionName:version,versionCode,size,sha256,history};
    fs.mkdirSync(destination,{recursive:true});
    fs.writeFileSync(path.join(destination,'update-info.json'),JSON.stringify(metadata,null,2)+'\n');
    fs.writeFileSync(path.join(destination,'release-notes.md'),current.changes.map(text=>'- '+text).join('\n')+'\n');
    return metadata;
}
if(require.main===module)build(process.argv[2],Number(process.argv[3]),process.argv[4]);
module.exports={build};
