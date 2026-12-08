// меняется только оформление; каталог, корзина и приёмка остаются на месте
function applyInterfaceStyle(value, persist=true) {
    const style=value==='classic' ? 'classic' : 'photo';
    document.documentElement.classList.toggle('photo-ui',style==='photo');
    const select=document.getElementById('interfaceStyle');
    if(select)select.value=style;
    if(persist){
        try{localStorage.setItem('interfaceStyle',style);}catch{if(typeof showToast==='function')showToast('Вигляд змінено. Браузер не дозволив зберегти вибір.',true);}
    }
    if(typeof updateThemeColor==='function')updateThemeColor(document.body.classList.contains('dark-theme'));
}
function initInterfaceStyle() {
    applyInterfaceStyle(document.documentElement.classList.contains('photo-ui') ? 'photo' : 'classic',false);
    const select=document.getElementById('interfaceStyle');if(!select)return;
    select.addEventListener('change',()=>{
        applyInterfaceStyle(select.value);
        // после переключения ссылка аварийного отката больше не переопределяет выбор
        try{const url=new URL(window.location.href);if(url.searchParams.has('ui')){url.searchParams.delete('ui');window.history.replaceState(window.history.state,'',url.href);}}catch{}
    });
    window.addEventListener('storage',event=>{
        if(event.key==='interfaceStyle')applyInterfaceStyle(event.newValue,false);
    });
}
document.addEventListener('DOMContentLoaded',initInterfaceStyle);
