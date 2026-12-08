// ============================================================
// javascript/auth.js
//
// назначение
// этот файл отвечает за авторизацию пользователя.
//
// ответственность
// - восстановить сохраненную сессию при запуске
// - показать форму входа если сессии нет
// - проверить пин-код на сервере 1с
// - сохранить пользователя в localStorage
// - корректно выйти из системы по кнопке
//
// как устроена сессия
// после успешного входа объект пользователя кладется в localStorage
// под ключом currentUser.
// при следующем запуске сессия поднимается оттуда.
//
// зависимости
// - config.js дает адрес сервиса через APP_CONFIG
// - app/init.js дает startApp
// - app/reset.js дает resetAppState
// - core/storage.js дает clearLocalDb
//
// порядок подключения
// index.html подключает auth.js после config.js
// но до ядра и функциональных модулей
// ============================================================

// текущий пользователь
// null пока сессии нет
// объект вида id, name, isAdmin когда вход выполнен
let currentUser = null;
let _loginSequence = 0;
let _loginAbort = null;
let _authFadeTimer = null;

// ============================================================
// блок 1. восстановление сессии при запуске
//
// этот код выполняется сразу при подключении файла.
// он пытается поднять сохраненного пользователя из localStorage.
// если данные битые или пустые ключ удаляется.
// ============================================================

(function checkInitialAuth() {
    try {
        const saved = localStorage.getItem('currentUser');
        if (!saved) return;

        const parsed = JSON.parse(saved);
        if (parsed && parsed.id) {
            currentUser = parsed;
        } else {
            // ключ есть а валидного пользователя внутри нет
            localStorage.removeItem('currentUser');
        }
    } catch (e) {
        // json битый, чистим ключ и продолжаем как гость
        try { localStorage.removeItem('currentUser'); } catch {}
        currentUser = null;
    }
})();

// ============================================================
// блок 2. настройка формы входа после загрузки страницы
//
// тут два сценария.
// если пользователь уже сохранен, форма входа скрывается
// и показывается бейдж пользователя.
// сам запуск приложения (startApp) делает init.js
// после того как все обработчики повешены.
// иначе форма показывается и ставится фокус в поле пин-кода.
// ============================================================

document.addEventListener('DOMContentLoaded', () => {
    const authOverlay = document.getElementById('authOverlay');
    const pinInput = document.getElementById('pinInput');

    if (currentUser) {
        if (authOverlay) authOverlay.style.display = 'none';
        showUserInfo();
        // startApp вызовет init.js после инициализации слушателей
    } else {
        // сессии нет, показываем форму
        if (authOverlay) authOverlay.style.display = 'flex';
        // на устройствах с мышью сразу ставим фокус в поле
        if (pinInput && window.matchMedia('(pointer: fine)').matches) pinInput.focus();
    }

    if (pinInput) {
        // пропускаем в поле только цифры
        // и убираем сообщение об ошибке как только пользователь начал печатать
        pinInput.addEventListener('input', () => {
            pinInput.value = pinInput.value.replace(/\D/g, '').slice(0, 12);
            const err = document.getElementById('authError');
            if (err) err.style.display = 'none';
        });

        // enter запускает вход
        pinInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                login();
            }
        });
    }
});

// ============================================================
// блок 3. вход по пин-коду
//
// порядок такой
// 1. читаем пин из поля, отсекаем пустой ввод
// 2. блокируем кнопку и показываем текст «проверка»
// 3. делаем POST на /login
// 4. проверяем что сервер вернул код пользователя
// 5. сохраняем пользователя и запускаем приложение
//
// при ошибке различаем два случая.
// неверный пин и отсутствие связи с 1с.
// ============================================================

async function login() {
    const pinInput = document.getElementById('pinInput');
    const errorMsg = document.getElementById('authError');
    const authOverlay = document.getElementById('authOverlay');
    const loginBtn = authOverlay ? authOverlay.querySelector('.action-btn') : null;

    // если хоть одного элемента нет выходим
    if (!pinInput || !errorMsg || !authOverlay || !loginBtn || loginBtn.disabled) return;

    const pin = pinInput.value.trim();
    if (!pin) {
        errorMsg.textContent = 'Введіть ПІН-код';
        errorMsg.style.display = 'block';
        pinInput.focus();
        return;
    }

    // блокируем повторные нажатия на время запроса
    loginBtn.disabled = true;
    loginBtn.textContent = 'Перевірка...';
    errorMsg.style.display = 'none';
    const sequence = ++_loginSequence;
    const controller = new AbortController();
    _loginAbort = controller;

    try {
        // адрес сервиса берем из настроек и убираем завершающий слеш
        const apiBaseUrl = String(APP_CONFIG.apiBase).replace(/\/+$/, '');
        const response = await fetchWithTimeout(`${apiBaseUrl}/login`, {
            method: 'POST',
            signal: controller.signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin })
        });

        // сеть ответила но статус плохой
        if (!response.ok) throw Object.assign(new Error('server'), {status: response.status});

        const data = await response.json();
        if (sequence !== _loginSequence) return;

        // пустой код или код 0 значит пин неверный
        if (!data || !data.Code || String(data.Code) === '0') {
            throw new Error('pin');
        }

        // сохраняем пользователя
        currentUser = {
            id: String(data.Code),
            name: data.Name || 'Користувач',
            isAdmin: data.IsAdmin === true
        };
        let remembered = true;
        try { localStorage.setItem('currentUser', JSON.stringify(currentUser)); }
        catch { remembered = false; }

        // плавно прячем форму входа
        authOverlay.classList.add('fade-out');
        _authFadeTimer = setTimeout(() => {
            if (sequence !== _loginSequence) return;
            authOverlay.style.display = 'none';
            authOverlay.classList.remove('fade-out');
        }, 250);

        // чистим поле и запускаем приложение
        pinInput.value = '';
        showUserInfo();
        if (typeof startApp === 'function') startApp();
        if (!remembered && typeof showToast === 'function') showToast('Вхід виконано, але браузер не дозволив зберегти сесію. Після перезапуску знадобиться ПІН.', true);
    } catch (err) {
        if (sequence !== _loginSequence) return;
        const message = await loginErrorMessage(err);
        if (sequence !== _loginSequence) return;
        errorMsg.textContent = message;
        errorMsg.style.display = 'block';

        // короткая вибрация на мобильных
        if (navigator.vibrate) navigator.vibrate([50, 50, 50]);
        // анимация тряски поля
        pinInput.classList.remove('shake');
        void pinInput.offsetWidth;
        pinInput.classList.add('shake');
        pinInput.value = '';
    } finally {
        // снимаем блокировку кнопки в любом случае
        if (sequence === _loginSequence) {
            _loginAbort = null;
            loginBtn.disabled = false;
            loginBtn.textContent = 'Увійти';
            if (!currentUser) pinInput.focus();
        }
    }
}

async function loginErrorMessage(error) {
    if (error.message === 'pin') return 'Невірний ПІН-код';
    if (error.status) return '1С повернула помилку (HTTP ' + error.status + ').';
    if (!navigator.onLine) return 'Немає мережі. Підключіться до Wi-Fi магазину.';
    const endpoint = new URL(APP_CONFIG.apiBase, location.href);
    if (window.Capacitor?.isNativePlatform() || !isLocal1CAddress(endpoint)) return 'Не вдалося підключитися до 1С.';

    for (const name of ['local-network', 'local-network-access']) {
        try {
            const permission = await navigator.permissions.query({name});
            if (permission.state === 'denied') return 'Дозвольте доступ до локальної мережі в налаштуваннях цього сайту й повторіть вхід.';
            break;
        } catch {}
    }
    return 'Немає зв’язку з 1С. Перевірте Wi-Fi магазину та дозвольте доступ до локальної мережі, якщо браузер запитає.';
}

// ============================================================
// блок 4. выход из системы
//
// задача аккуратно обнулить все что связано с прошлой сессией.
// порядок такой
// 1. чистим кеш поиска номенклатуры
// 2. закрываем сканер если открыт
// 3. закрываем все открытые модалки
// 4. удаляем пользователя из localStorage
// 5. чистим локальную базу кроме очереди
// 6. показываем форму входа
// 7. сбрасываем состояние приложения через resetAppState
// ============================================================

function logout() {
    ++_loginSequence;
    _loginAbort?.abort();
    _loginAbort = null;
    clearTimeout(_authFadeTimer);
    if (typeof cancelConfirmDialogs === 'function') cancelConfirmDialogs();
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    // сбрасываем данные товаров
    if (typeof goodsData !== 'undefined') {
        goodsData = [];
        goodsByCode.clear();
        goodsByBarcode.clear();
        goodsIndexBuilt = false;
    }

    if (typeof closeBarcodeScanner === 'function') {
        try { closeBarcodeScanner(); } catch (e) {}
    }

    // принудительно закрываем все активные модалки
    document.querySelectorAll('.modal-overlay.active')
        .forEach(m => m.classList.remove('active'));

    // стираем пользователя
    try { localStorage.removeItem('currentUser'); } catch {}
    currentUser = null;

    // чистим локальную базу кеша
    // очередь и список отклоненных записей сохраняются
    // их нельзя терять при выходе из системы
    if (typeof window.clearLocalDb === 'function') {
        try { window.clearLocalDb().catch(() => {}); } catch (e) {}
    }

    // показываем форму входа
    const authOverlay = document.getElementById('authOverlay');
    if (authOverlay) {
        authOverlay.style.display = 'flex';
        authOverlay.classList.remove('fade-out');
        const button = authOverlay.querySelector('.action-btn');
        if (button) { button.disabled = false; button.textContent = 'Увійти'; }
    }

    const pinInput = document.getElementById('pinInput');
    if (pinInput) {
        pinInput.value = '';
        if (window.matchMedia('(pointer: fine)').matches) pinInput.focus();
    }

    // чистим визуальные следы прошлого пользователя
    const userBadge = document.getElementById('userBadge');
    if (userBadge) userBadge.replaceChildren();

    const resultsContainer = document.getElementById('resultsContainer');
    if (resultsContainer) resultsContainer.innerHTML = '';

    // в html поле поиска называется goodsSearch (а не searchInput как было в старом проекте)
    const searchInput = document.getElementById('goodsSearch');
    if (searchInput) searchInput.value = '';

    // сбрасываем состояние приложения
    if (typeof resetAppState === 'function') resetAppState();
}

// ============================================================
// блок 5. показ имени пользователя и кнопки выхода
//
// создает три элемента в блоке userBadge
// иконка, имя и кнопка выхода
//
// метод replaceChildren полностью заменяет содержимое блока
// это дешевле чем удалять старое вручную
// ============================================================

function showUserInfo() {
    const userBadge = document.getElementById('userBadge');
    if (!userBadge || !currentUser) return;

    // svg иконка профиля
    const icon = document.createElement('div');
    icon.className = 'user-avatar';
    icon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;

    // имя пользователя
    const name = document.createElement('span');
    name.className = 'user-name';
    name.textContent = currentUser.name;

    // кнопка выхода
    const btn = document.createElement('button');
    btn.className = 'logout-btn';
    btn.type = 'button';
    // выход остается доступным, но оформлен компактной контурной иконкой
    btn.setAttribute('aria-label', 'Вийти');
    btn.title = 'Вийти';
    btn.innerHTML = '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4H4v16h5m6-4 4-4-4-4m-7 4h11"/></svg>';
    btn.textContent='Вийти';
    btn.addEventListener('click', logout);

    userBadge.replaceChildren(icon, name, btn);
}
