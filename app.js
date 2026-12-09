// Same server that serves this page (works on phone, PC, Render or localhost). Falls back to Render if the file is opened directly.
const SERVER_URL = (location.protocol === 'file:') ? 'https://digital-calendar-wvzc.onrender.com' : location.origin;

const STORAGE_KEYS = {
    theme: 'calendarTheme',
    cache: 'ledCalendarCache',
    queue: 'ledPendingQueue',
    recentColors: 'ledRecentColors',
    customScenes: 'ledCustomScenes'
};

// ==========================================
// TOASTS & THEME
// ==========================================
function showToast(message, type = 'info', options = null) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const textSpan = document.createElement('span');
    textSpan.textContent = message;
    toast.appendChild(textSpan);

    if (options && options.actionLabel && typeof options.onAction === 'function') {
        const actionBtn = document.createElement('button');
        actionBtn.type = 'button';
        actionBtn.className = 'toast-action-btn';
        actionBtn.textContent = options.actionLabel;
        actionBtn.onclick = () => {
            toast.remove();
            options.onAction();
        };
        toast.appendChild(actionBtn);
    }

    container.appendChild(toast);
    const duration = options?.actionLabel ? 4500 : 3000;
    setTimeout(() => {
        if (!toast.isConnected) return;
        toast.style.animation = 'toastOut 0.25s ease forwards';
        setTimeout(() => toast.remove(), 250);
    }, duration);
}

function toggleTheme() {
    const html = document.documentElement;
    const newTheme = html.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    html.setAttribute('data-theme', newTheme);
    localStorage.setItem(STORAGE_KEYS.theme, newTheme);
    const btn = document.getElementById('themeBtn');
    if (btn) btn.textContent = newTheme === 'dark' ? '☀️' : '🌙';
}

const savedTheme = localStorage.getItem(STORAGE_KEYS.theme) || 'light';
document.documentElement.setAttribute('data-theme', savedTheme);
const initialThemeBtn = document.getElementById('themeBtn');
if (initialThemeBtn) initialThemeBtn.textContent = savedTheme === 'dark' ? '☀️' : '🌙';

// ==========================================
// STATE MANAGEMENT
// ==========================================
let currentView = {
    year: new Date().getFullYear(),
    month: new Date().getMonth(),
    monthString: ''
};
let activeViewTab = 'board';
let localDatabase = {};
let isInitialLoading = true;

let selectedColorHex = '#f50057';
let selectedIdentifier = null;
let selectedType = null;

let isMultiSelectMode = false;
let isBrushPaintMode = false;
let isPointerPainting = false;
let selectedItems = new Set();
let bulkSelectedColorHex = '#f50057';
let isSaving = false;

let isHardwareMirrorOpen = false;
let isAmbientGlowOn = false;

const undoStack = [];
const MAX_UNDO = 15;

const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fullDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const fullMonths = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
];

// ==========================================
// COLOR & UTILITY HELPERS
// ==========================================
function getContrastColor(hexcolor) {
    if (!hexcolor || hexcolor === 'transparent') return 'var(--text-main)';
    const clean = hexcolor.replace('#', '');
    if (clean.length !== 6) return '#ffffff';
    const r = parseInt(clean.substring(0, 2), 16);
    const g = parseInt(clean.substring(2, 4), 16);
    const b = parseInt(clean.substring(4, 6), 16);
    const yiq = ((r * 299) + (g * 587) + (b * 114)) / 1000;
    return yiq >= 145 ? '#0f172a' : '#ffffff';
}

function normalizeHex(color) {
    if (!color) return '#f50057';
    if (color.startsWith('#')) {
        if (color.length === 4) {
            return ('#' + color[1] + color[1] + color[2] + color[2] + color[3] + color[3]).toLowerCase();
        }
        return color.toLowerCase();
    }
    const match = color.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
    if (!match) return '#f50057';
    const toHex = (x) => ('0' + parseInt(x, 10).toString(16)).slice(-2);
    return `#${toHex(match[1])}${toHex(match[2])}${toHex(match[3])}`.toLowerCase();
}

function interpolateHex(hexA, hexB, t) {
    const a = normalizeHex(hexA).slice(1);
    const b = normalizeHex(hexB).slice(1);
    const r1 = parseInt(a.slice(0, 2), 16), g1 = parseInt(a.slice(2, 4), 16), b1 = parseInt(a.slice(4, 6), 16);
    const r2 = parseInt(b.slice(0, 2), 16), g2 = parseInt(b.slice(2, 4), 16), b2 = parseInt(b.slice(4, 6), 16);
    const r = Math.round(r1 + (r2 - r1) * t);
    const g = Math.round(g1 + (g2 - g1) * t);
    const bl = Math.round(b1 + (b2 - b1) * t);
    const toHex = (n) => ('0' + Math.max(0, Math.min(255, n)).toString(16)).slice(-2);
    return `#${toHex(r)}${toHex(g)}${toHex(bl)}`;
}

function inferType(identifier) {
    if (identifier.startsWith('day-')) return 'day';
    if (identifier.length === 7) return 'month';
    return 'date';
}

function formatReadableLabel(identifier, type) {
    if (type === 'day') {
        const idx = parseInt(identifier.split('-')[1], 10);
        return fullDays[idx] || identifier;
    }
    if (type === 'month') {
        const [y, m] = identifier.split('-');
        return `${months[parseInt(m, 10) - 1] || m} ${y}`;
    }
    const [y, m, d] = identifier.split('-');
    return `${parseInt(d, 10)} ${months[parseInt(m, 10) - 1] || m} ${y}`;
}

function updateHexBadge(badgeId, hex) {
    const badge = document.getElementById(badgeId);
    if (!badge) return;
    const normalized = normalizeHex(hex);
    badge.textContent = normalized.toUpperCase();
    badge.style.backgroundColor = normalized;
    badge.style.color = getContrastColor(normalized);
}

function setWsStatus(state, label) {
    const el = document.getElementById('wsStatus');
    if (!el) return;
    el.classList.remove('connecting', 'disconnected');
    if (state === 'connecting') el.classList.add('connecting');
    else if (state === 'disconnected') el.classList.add('disconnected');
    el.textContent = label;
}

// ==========================================
// RECENT COLORS
// ==========================================
function getRecentColors() {
    try {
        const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.recentColors) || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function recordRecentColor(hex) {
    const normalized = normalizeHex(hex);
    const next = [normalized, ...getRecentColors().filter(c => c !== normalized)].slice(0, 6);
    localStorage.setItem(STORAGE_KEYS.recentColors, JSON.stringify(next));
    renderRecentColors();
}

function renderRecentColors() {
    const colors = getRecentColors();
    ['singleRecentColors', 'bulkRecentColors'].forEach(containerId => {
        const el = document.getElementById(containerId);
        if (!el) return;
        el.innerHTML = '';
        if (colors.length === 0) {
            el.hidden = true;
            return;
        }
        el.hidden = false;
        const label = document.createElement('span');
        label.className = 'recent-label';
        label.textContent = 'Recent:';
        el.appendChild(label);

        colors.forEach(hex => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'recent-swatch';
            btn.style.backgroundColor = hex;
            btn.title = hex.toUpperCase();
            btn.setAttribute('aria-label', `Use recent color ${hex}`);
            btn.onclick = () => {
                if (containerId === 'singleRecentColors') selectColor(hex, null);
                else selectBulkColor(hex, null);
            };
            el.appendChild(btn);
        });
    });
}

// ==========================================
// OFFLINE CACHE & PENDING SYNC QUEUE
// ==========================================
function loadCachedDatabase() {
    try {
        const raw = localStorage.getItem(STORAGE_KEYS.cache);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
            localDatabase = parsed;
        }
    } catch {
        // ignore invalid cache
    }
}

function saveCachedDatabase() {
    try {
        localStorage.setItem(STORAGE_KEYS.cache, JSON.stringify(localDatabase));
    } catch {
        // ignore storage quota errors
    }
}

function getPendingQueue() {
    try {
        const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.queue) || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function savePendingQueue(queue) {
    localStorage.setItem(STORAGE_KEYS.queue, JSON.stringify(queue));
    updatePendingSyncPill();
}

function enqueuePendingPayloads(payloads) {
    const map = new Map();
    getPendingQueue().forEach(item => map.set(item.dateString, item));
    payloads.forEach(item => map.set(item.dateString, item));
    savePendingQueue(Array.from(map.values()));
}

function updatePendingSyncPill() {
    const btn = document.getElementById('pendingSyncBtn');
    if (!btn) return;
    const count = getPendingQueue().length;
    btn.hidden = count === 0;
    btn.textContent = `${count} pending sync`;
}

async function flushPendingQueue() {
    const queue = getPendingQueue();
    if (queue.length === 0) return;

    const remaining = [];
    let synced = 0;

    for (const payload of queue) {
        try {
            const res = await fetch(`${SERVER_URL}/api/update-led`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            synced++;
        } catch {
            remaining.push(payload);
        }
    }

    savePendingQueue(remaining);
    if (synced > 0) {
        showToast(`Synced ${synced} offline change${synced === 1 ? '' : 's'}!`, 'success');
        await fetchDataAndRender();
    } else {
        showToast('Still offline — edits remain queued', 'error');
    }
}

// ==========================================
// UNDO STACK
// ==========================================
function pushUndoSnapshot(description, identifiers) {
    const entries = identifiers.map(id => {
        const existing = localDatabase[id];
        if (existing && existing.isOn) {
            return {
                dateString: id,
                type: existing.type || inferType(id),
                color: existing.color || '#f50057',
                isOn: true,
                eventNote: existing.eventNote || ''
            };
        }
        return {
            dateString: id,
            type: inferType(id),
            color: '#000000',
            isOn: false,
            eventNote: ''
        };
    });

    undoStack.push({ description, entries });
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    updateUndoButton();
}

function updateUndoButton() {
    const btn = document.getElementById('undoBtn');
    if (!btn) return;
    btn.disabled = undoStack.length === 0;
    btn.title = undoStack.length > 0
        ? `Undo: ${undoStack[undoStack.length - 1].description}`
        : 'Nothing to undo';
}

async function undoLastAction() {
    if (undoStack.length === 0 || isSaving) return;
    const snapshot = undoStack.pop();
    updateUndoButton();

    snapshot.entries.forEach(entry => {
        if (entry.isOn) localDatabase[entry.dateString] = entry;
        else delete localDatabase[entry.dateString];
    });
    saveCachedDatabase();
    renderCalendar();

    const { successCount, failCount } = await runBatchedUpdates(snapshot.entries);
    if (failCount === 0) {
        showToast(`Undid "${snapshot.description}" (${successCount} items)`, 'info');
    } else {
        enqueuePendingPayloads(snapshot.entries);
        showToast('Undo saved locally and queued for sync', 'info');
    }
    await fetchDataAndRender();
}

// ==========================================
// MONTH / YEAR SELECTORS & VIEW SWITCHER
// ==========================================
function initDateSelectors() {
    const monthSelect = document.getElementById('monthSelect');
    const yearSelect = document.getElementById('yearSelect');
    if (!monthSelect || !yearSelect) return;

    monthSelect.innerHTML = '';
    fullMonths.forEach((name, idx) => {
        const opt = document.createElement('option');
        opt.value = idx;
        opt.textContent = name;
        monthSelect.appendChild(opt);
    });

    yearSelect.innerHTML = '';
    for (let y = 2020; y <= 2099; y++) {
        const opt = document.createElement('option');
        opt.value = y;
        opt.textContent = y;
        yearSelect.appendChild(opt);
    }

    monthSelect.addEventListener('change', () => {
        currentView.month = parseInt(monthSelect.value, 10);
        handleViewChanged();
    });

    yearSelect.addEventListener('change', () => {
        currentView.year = parseInt(yearSelect.value, 10);
        handleViewChanged();
    });
}

function syncDateSelectors() {
    const monthSelect = document.getElementById('monthSelect');
    const yearSelect = document.getElementById('yearSelect');
    if (monthSelect) monthSelect.value = String(currentView.month);
    if (yearSelect) yearSelect.value = String(currentView.year);

    const now = new Date();
    const isCurrentMonth = currentView.year === now.getFullYear() && currentView.month === now.getMonth();
    const todayBtn = document.getElementById('todayBtn');
    if (todayBtn) {
        todayBtn.classList.toggle('is-current', isCurrentMonth);
        todayBtn.disabled = isCurrentMonth;
    }

    const todayPill = document.getElementById('todayDatePill');
    if (todayPill) {
        todayPill.textContent = `${days[now.getDay()]}, ${now.getDate()} ${months[now.getMonth()]} ${now.getFullYear()}`;
    }
}

function handleViewChanged() {
    hideEventTooltip();
    closeSinglePanel(true);
    clearSelection();
    renderCalendar();
}

function goToToday() {
    const now = new Date();
    currentView.year = now.getFullYear();
    currentView.month = now.getMonth();
    handleViewChanged();
}

function changeMonth(offset) {
    currentView.month += offset;
    if (currentView.month > 11) {
        currentView.month = 0;
        currentView.year++;
    } else if (currentView.month < 0) {
        currentView.month = 11;
        currentView.year--;
    }
    if (currentView.year < 2020) currentView.year = 2020;
    if (currentView.year > 2099) currentView.year = 2099;
    handleViewChanged();
}

function switchView(viewName, tabBtn) {
    activeViewTab = viewName;
    document.querySelectorAll('.view-tab').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    if (tabBtn) tabBtn.classList.add('active');

    document.getElementById('boardViewPane').hidden = viewName !== 'board';
    document.getElementById('agendaViewPane').hidden = viewName !== 'agenda';
    document.getElementById('yearViewPane').hidden = viewName !== 'year';

    hideEventTooltip();
    if (viewName === 'agenda') renderAgendaView();
    else if (viewName === 'year') renderYearWall();
}

// ==========================================
// DATA FETCHING
// ==========================================
async function fetchDataAndRender() {
    const datesCont = document.getElementById('datesContainer');
    if (isInitialLoading && datesCont && Object.keys(localDatabase).length === 0) {
        datesCont.classList.add('is-loading');
    }

    try {
        const response = await fetch(`${SERVER_URL}/api/get-state`);
        const data = await response.json();
        if (!response.ok || !Array.isArray(data)) {
            throw new Error(data.error || `HTTP ${response.status}`);
        }

        const freshDb = {};
        data.forEach(led => {
            if (led && led.dateString) {
                freshDb[led.dateString] = led;
            }
        });

        // Keep any queued offline changes applied locally until synced
        getPendingQueue().forEach(queued => {
            if (queued.isOn) freshDb[queued.dateString] = queued;
            else delete freshDb[queued.dateString];
        });

        localDatabase = freshDb;
        saveCachedDatabase();
    } catch (error) {
        console.error('Fetch Error:', error);
        if (Object.keys(localDatabase).length === 0) {
            showToast(`Could not load data: ${error.message}`, 'error');
        }
    } finally {
        isInitialLoading = false;
        if (datesCont) datesCont.classList.remove('is-loading');
        renderCalendar();
    }
}

// ==========================================
// RENDER ENGINE
// ==========================================
function renderCalendar() {
    const daysGridContainer = document.getElementById('daysGridContainer');
    const datesCont = document.getElementById('datesContainer');
    const monthsCont = document.getElementById('monthsContainer');
    const headerTitle = document.getElementById('currentMonthDisplay');
    const now = new Date();

    hideEventTooltip();
    syncDateSelectors();

    let activeDaysCount = 0;
    let activeDatesCount = 0;
    let activeMonthsCount = 0;
    const summaryItems = [];

    // 1. Render Days (Sun - Sat)
    daysGridContainer.innerHTML = '';
    days.forEach((day, index) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'day-btn';
        btn.textContent = day;
        const dayString = `day-${index}`;
        btn.id = `led-${dayString}`;
        btn.dataset.identifier = dayString;
        btn.dataset.ledType = 'day';
        btn.setAttribute('aria-label', `${fullDays[index]} LED`);

        btn.onclick = () => {
            if (isBrushPaintMode || isMultiSelectMode) toggleItemSelection(dayString, 'day', btn);
            else openSingleEditPanel(dayString, 'day', fullDays[index]);
        };

        if (selectedItems.has(dayString)) btn.classList.add('selected-for-bulk');

        daysGridContainer.appendChild(btn);
        const saved = localDatabase[dayString];
        if (saved && saved.isOn) {
            activeDaysCount++;
            updateUIState(dayString, saved.color, saved.isOn, saved.eventNote, fullDays[index]);
            summaryItems.push({
                id: dayString,
                type: 'day',
                label: fullDays[index],
                shortLabel: day,
                color: saved.color,
                note: saved.eventNote || ''
            });
        }
    });

    // 2. Render Dates Header
    const daysHeader = document.getElementById('daysHeader');
    daysHeader.innerHTML = '';
    days.forEach((day, idx) => {
        const el = document.createElement('div');
        el.className = (idx === 0 || idx === 6) ? 'day-label is-weekend' : 'day-label';
        el.textContent = day.substring(0, 2);
        daysHeader.appendChild(el);
    });

    // 3. Render Dates Grid
    datesCont.innerHTML = '';
    const monthPad = String(currentView.month + 1).padStart(2, '0');
    currentView.monthString = `${currentView.year}-${monthPad}`;
    if (headerTitle) {
        headerTitle.textContent = `${fullMonths[currentView.month]} ${currentView.year}`;
    }

    const firstDayOfMonth = new Date(currentView.year, currentView.month, 1).getDay();
    for (let i = 0; i < firstDayOfMonth; i++) {
        const empty = document.createElement('div');
        empty.className = 'date-btn empty-slot';
        empty.setAttribute('aria-hidden', 'true');
        datesCont.appendChild(empty);
    }

    const daysInMonth = new Date(currentView.year, currentView.month + 1, 0).getDate();
    for (let i = 1; i <= daysInMonth; i++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'date-btn';
        btn.textContent = i;
        const dateString = `${currentView.year}-${monthPad}-${String(i).padStart(2, '0')}`;
        btn.id = `led-${dateString}`;
        btn.dataset.identifier = dateString;
        btn.dataset.ledType = 'date';
        btn.setAttribute('aria-label', `${i} ${fullMonths[currentView.month]} ${currentView.year}`);

        btn.onclick = () => {
            if (isBrushPaintMode || isMultiSelectMode) toggleItemSelection(dateString, 'date', btn);
            else openSingleEditPanel(dateString, 'date', `${i} ${months[currentView.month]} ${currentView.year}`);
        };

        const dayOfWeek = new Date(currentView.year, currentView.month, i).getDay();
        if (dayOfWeek === 0 || dayOfWeek === 6) btn.classList.add('is-weekend');
        if (i === now.getDate() && currentView.month === now.getMonth() && currentView.year === now.getFullYear()) {
            btn.classList.add('is-today');
        }
        if (selectedItems.has(dateString)) btn.classList.add('selected-for-bulk');

        datesCont.appendChild(btn);
        const saved = localDatabase[dateString];
        if (saved && saved.isOn) {
            activeDatesCount++;
            const dateLabel = `${i} ${months[currentView.month]} ${currentView.year}`;
            updateUIState(dateString, saved.color, saved.isOn, saved.eventNote, dateLabel);
            summaryItems.push({
                id: dateString,
                type: 'date',
                label: dateLabel,
                shortLabel: `${i} ${months[currentView.month]}`,
                color: saved.color,
                note: saved.eventNote || ''
            });
        }
    }

    // 4. Render Months Grid
    monthsCont.innerHTML = '';
    months.forEach((month, index) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'month-btn';
        btn.textContent = month;
        const monthString = `${currentView.year}-${String(index + 1).padStart(2, '0')}`;
        btn.id = `led-${monthString}`;
        btn.dataset.identifier = monthString;
        btn.dataset.ledType = 'month';
        btn.setAttribute('aria-label', `${fullMonths[index]} ${currentView.year} LED`);

        btn.onclick = () => {
            if (isBrushPaintMode || isMultiSelectMode) toggleItemSelection(monthString, 'month', btn);
            else openSingleEditPanel(monthString, 'month', `${month} ${currentView.year}`);
        };

        if (index === now.getMonth() && currentView.year === now.getFullYear()) {
            btn.classList.add('is-current-month');
        }
        if (selectedItems.has(monthString)) btn.classList.add('selected-for-bulk');

        monthsCont.appendChild(btn);
        const saved = localDatabase[monthString];
        if (saved && saved.isOn) {
            activeMonthsCount++;
            const monthLabel = `${month} ${currentView.year}`;
            updateUIState(monthString, saved.color, saved.isOn, saved.eventNote, monthLabel);
            summaryItems.push({
                id: monthString,
                type: 'month',
                label: monthLabel,
                shortLabel: monthLabel,
                color: saved.color,
                note: saved.eventNote || ''
            });
        }
    });

    updateSectionBadge('daysCountBadge', activeDaysCount, 'active');
    updateSectionBadge('datesCountBadge', activeDatesCount, 'active');
    updateSectionBadge('monthsCountBadge', activeMonthsCount, 'active');
    renderSummaryList(summaryItems);

    if (activeViewTab === 'agenda') renderAgendaView();
    else if (activeViewTab === 'year') renderYearWall();

    if (isHardwareMirrorOpen) refreshHardwareMirror();
}

function updateSectionBadge(id, count, suffix) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = `${count} ${suffix}`;
    el.classList.toggle('has-active', count > 0);
}

function getRelativeDateBadge(dateString) {
    const parts = dateString.split('-').map(Number);
    if (parts.length !== 3) return '';
    const target = new Date(parts[0], parts[1] - 1, parts[2]);
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = Math.round((target - todayStart) / 86400000);
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Tomorrow';
    if (diffDays === -1) return 'Yesterday';
    if (diffDays > 1 && diffDays <= 45) return `In ${diffDays}d`;
    if (diffDays < -1 && diffDays >= -45) return `${Math.abs(diffDays)}d ago`;
    return '';
}

function renderSummaryList(items) {
    const list = document.getElementById('summaryList');
    const badge = document.getElementById('summaryCountBadge');
    if (!list) return;

    if (badge) {
        badge.textContent = `${items.length} ${items.length === 1 ? 'item' : 'items'}`;
        badge.classList.toggle('has-active', items.length > 0);
    }

    list.innerHTML = '';
    if (items.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'summary-empty';
        empty.textContent = 'No active LEDs in this view yet. Click any day, date, or month to configure it.';
        list.appendChild(empty);
        return;
    }

    items.forEach(item => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'summary-chip';

        const dot = document.createElement('span');
        dot.className = 'summary-dot';
        dot.style.backgroundColor = item.color || '#f50057';

        const label = document.createElement('span');
        label.className = 'summary-label';
        label.textContent = item.shortLabel;

        chip.append(dot, label);

        if (item.type === 'date') {
            const rel = getRelativeDateBadge(item.id);
            if (rel) {
                const relEl = document.createElement('span');
                relEl.className = rel === 'Today' ? 'summary-rel is-today' : 'summary-rel';
                relEl.textContent = rel;
                chip.appendChild(relEl);
            }
        }

        if (item.note && item.note.trim() !== '') {
            const note = document.createElement('span');
            note.className = 'summary-note';
            note.textContent = `— ${item.note.trim()}`;
            chip.appendChild(note);
        }

        chip.onclick = () => {
            const targetBtn = document.getElementById(`led-${item.id}`);
            if ((isMultiSelectMode || isBrushPaintMode) && targetBtn) {
                toggleItemSelection(item.id, item.type, targetBtn);
            } else {
                openSingleEditPanel(item.id, item.type, item.label);
            }
        };

        list.appendChild(chip);
    });
}

function updateUIState(identifier, color, isOn, eventText, displayLabel = '') {
    const btn = document.getElementById(`led-${identifier}`);
    if (!btn) return;

    if (isOn && color) {
        btn.style.setProperty('--led-color', color);
        btn.style.setProperty('background-color', color, 'important');
        const textColor = getContrastColor(color);
        btn.style.setProperty('color', textColor, 'important');
        btn.classList.add('active');

        if (eventText && eventText.trim() !== '') {
            btn.classList.add('has-event');
            btn.dataset.eventNote = eventText.trim();
            btn.dataset.eventColor = color;
            btn.dataset.eventLabel = displayLabel || btn.getAttribute('aria-label')?.replace(/\s+LED$/, '') || identifier;
            btn.removeAttribute('title');
        } else {
            btn.classList.remove('has-event');
            delete btn.dataset.eventNote;
            delete btn.dataset.eventColor;
            delete btn.dataset.eventLabel;
            btn.removeAttribute('title');
        }
    } else {
        btn.style.removeProperty('--led-color');
        btn.style.backgroundColor = '';
        btn.style.color = '';
        btn.classList.remove('active', 'has-event');
        delete btn.dataset.eventNote;
        delete btn.dataset.eventColor;
        delete btn.dataset.eventLabel;
        btn.removeAttribute('title');
    }
}

// ==========================================
// AGENDA TIMELINE & YEAR WALL VIEWS
// ==========================================
function renderAgendaView() {
    const list = document.getElementById('agendaList');
    const badge = document.getElementById('agendaCountBadge');
    if (!list) return;

    const monthPrefix = `${currentView.year}-${String(currentView.month + 1).padStart(2, '0')}-`;
    const yearPrefix = `${currentView.year}-`;

    const entries = Object.values(localDatabase).filter(led => {
        if (!led || !led.isOn) return false;
        if (led.type === 'date') return led.dateString.startsWith(monthPrefix);
        if (led.type === 'month') return led.dateString.startsWith(yearPrefix);
        return led.type === 'day';
    });

    // Sort: current month dates chronologically, then months, then weekdays
    const typeOrder = { date: 0, month: 1, day: 2 };
    entries.sort((a, b) => {
        if (typeOrder[a.type] !== typeOrder[b.type]) return typeOrder[a.type] - typeOrder[b.type];
        return a.dateString.localeCompare(b.dateString);
    });

    if (badge) {
        badge.textContent = `${entries.length} ${entries.length === 1 ? 'event' : 'events'}`;
        badge.classList.toggle('has-active', entries.length > 0);
    }

    list.innerHTML = '';
    if (entries.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'summary-empty';
        empty.textContent = `No active LEDs or remarks for ${fullMonths[currentView.month]} ${currentView.year}.`;
        list.appendChild(empty);
        return;
    }

    entries.forEach(led => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'agenda-item';

        const left = document.createElement('div');
        left.className = 'agenda-left';

        const swatch = document.createElement('div');
        swatch.className = 'agenda-swatch';
        swatch.style.backgroundColor = led.color || '#f50057';
        swatch.style.color = getContrastColor(led.color || '#f50057');
        if (led.type === 'date') swatch.textContent = String(parseInt(led.dateString.slice(8, 10), 10));
        else if (led.type === 'month') swatch.textContent = months[parseInt(led.dateString.slice(5, 7), 10) - 1] || 'MO';
        else swatch.textContent = days[parseInt(led.dateString.split('-')[1], 10)]?.slice(0, 2).toUpperCase() || 'DY';

        const info = document.createElement('div');
        const title = document.createElement('div');
        title.className = 'agenda-title';
        title.textContent = formatReadableLabel(led.dateString, led.type);

        const note = document.createElement('div');
        note.className = 'agenda-note';
        note.textContent = (led.eventNote && led.eventNote.trim() !== '') ? led.eventNote : 'No remark added';
        info.append(title, note);

        left.append(swatch, info);

        const meta = document.createElement('div');
        meta.className = 'agenda-meta';
        if (led.type === 'date') {
            const rel = getRelativeDateBadge(led.dateString);
            if (rel) {
                const relEl = document.createElement('span');
                relEl.className = rel === 'Today' ? 'summary-rel is-today' : 'summary-rel';
                relEl.textContent = rel;
                meta.appendChild(relEl);
            }
        }
        const typePill = document.createElement('span');
        typePill.className = `type-badge type-${led.type}`;
        typePill.textContent = led.type;
        meta.appendChild(typePill);

        row.append(left, meta);
        row.onclick = () => openSingleEditPanel(led.dateString, led.type, formatReadableLabel(led.dateString, led.type));
        list.appendChild(row);
    });
}

function renderYearWall() {
    const grid = document.getElementById('yearWallGrid');
    const titleEl = document.getElementById('yearWallTitle');
    const badge = document.getElementById('yearWallCountBadge');
    if (!grid) return;

    if (titleEl) titleEl.textContent = `${currentView.year} Year Pixel Wall`;
    grid.innerHTML = '';

    let totalLitDates = 0;

    months.forEach((mName, mIdx) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'mini-month-card';
        if (mIdx === currentView.month) card.classList.add('is-current-view');

        const mPad = String(mIdx + 1).padStart(2, '0');
        const monthLed = localDatabase[`${currentView.year}-${mPad}`];
        let litInMonth = 0;

        const daysContainer = document.createElement('div');
        daysContainer.className = 'mini-month-days';

        const firstDow = new Date(currentView.year, mIdx, 1).getDay();
        for (let s = 0; s < firstDow; s++) {
            const blank = document.createElement('span');
            blank.className = 'mini-day-cell empty';
            daysContainer.appendChild(blank);
        }

        const totalDays = new Date(currentView.year, mIdx + 1, 0).getDate();
        for (let d = 1; d <= totalDays; d++) {
            const cell = document.createElement('span');
            cell.className = 'mini-day-cell';
            const ds = `${currentView.year}-${mPad}-${String(d).padStart(2, '0')}`;
            const saved = localDatabase[ds];
            if (saved && saved.isOn) {
                litInMonth++;
                totalLitDates++;
                cell.classList.add('lit');
                cell.style.backgroundColor = saved.color || '#f50057';
                cell.style.setProperty('--mini-color', saved.color || '#f50057');
                if (saved.eventNote) cell.title = `${d} ${mName}: ${saved.eventNote}`;
            }
            daysContainer.appendChild(cell);
        }

        const head = document.createElement('div');
        head.className = 'mini-month-head';
        const nameSpan = document.createElement('span');
        nameSpan.className = 'mini-month-name';
        nameSpan.textContent = mName;
        if (monthLed && monthLed.isOn) {
            nameSpan.style.color = monthLed.color;
        }

        const countSpan = document.createElement('span');
        countSpan.className = 'mini-month-count';
        countSpan.textContent = litInMonth > 0 ? `${litInMonth} lit` : '—';

        head.append(nameSpan, countSpan);
        card.append(head, daysContainer);

        card.onclick = () => {
            currentView.month = mIdx;
            switchView('board');
            handleViewChanged();
        };

        grid.appendChild(card);
    });

    if (badge) {
        badge.textContent = `${totalLitDates} lit dates`;
        badge.classList.toggle('has-active', totalLitDates > 0);
    }
}

// ==========================================
// LIVE VIRTUAL HARDWARE BOARD MIRROR (/api/esp-state)
// ==========================================
function toggleHardwareMirror() {
    isHardwareMirrorOpen = !isHardwareMirrorOpen;
    const panel = document.getElementById('hardwareMirror');
    const btn = document.getElementById('mirrorToggleBtn');
    if (panel) panel.hidden = !isHardwareMirrorOpen;
    if (btn) btn.classList.toggle('active', isHardwareMirrorOpen);
    if (isHardwareMirrorOpen) refreshHardwareMirror();
}

function toggleAmbientGlow() {
    isAmbientGlowOn = !isAmbientGlowOn;
    const frame = document.getElementById('hardwareMirror');
    const btn = document.getElementById('ambientGlowBtn');
    if (frame) frame.classList.toggle('ambient-on', isAmbientGlowOn);
    if (btn) btn.classList.toggle('active', isAmbientGlowOn);
}

async function refreshHardwareMirror() {
    if (!isHardwareMirrorOpen) return;
    const badge = document.getElementById('hwFeedBadge');
    const title = document.getElementById('hwTitle');
    if (title) title.textContent = `${months[currentView.month]} ${currentView.year} Frame`;

    let dayColors = Array(7).fill('');
    let dateColors = Array(31).fill('');
    let monthColors = Array(12).fill('');

    try {
        const res = await fetch(`${SERVER_URL}/api/esp-state?y=${currentView.year}&m=${currentView.month}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        const lines = text.trimEnd().split('\n');
        if (lines.length >= 3) {
            dayColors = lines[0].split(',').slice(0, 7);
            dateColors = lines[1].split(',').slice(0, 31);
            monthColors = lines[2].split(',').slice(0, 12);
        }
        if (badge) badge.textContent = 'ESP32 Live Feed';
    } catch {
        // Offline fallback using localDatabase
        Object.values(localDatabase).forEach(led => {
            if (!led || !led.isOn || !led.color) return;
            const c = normalizeHex(led.color).slice(1);
            if (led.type === 'day') {
                const idx = parseInt(led.dateString.split('-')[1], 10);
                if (idx >= 0 && idx < 7) dayColors[idx] = c;
            } else if (led.type === 'date' && led.dateString.startsWith(`${currentView.year}-${String(currentView.month + 1).padStart(2, '0')}-`)) {
                const idx = parseInt(led.dateString.slice(8, 10), 10) - 1;
                if (idx >= 0 && idx < 31) dateColors[idx] = c;
            } else if (led.type === 'month' && led.dateString.startsWith(`${currentView.year}-`)) {
                const idx = parseInt(led.dateString.slice(5, 7), 10) - 1;
                if (idx >= 0 && idx < 12) monthColors[idx] = c;
            }
        });
        if (badge) badge.textContent = 'Local Preview';
    }

    renderHardwareRow('hwDaysRow', dayColors, (i) => days[i], (i) => `day-${i}`, 'day');
    renderHardwareRow('hwDatesRow', dateColors, (i) => i + 1, (i) => `${currentView.year}-${String(currentView.month + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`, 'date');
    renderHardwareRow('hwMonthsRow', monthColors, (i) => months[i], (i) => `${currentView.year}-${String(i + 1).padStart(2, '0')}`, 'month');

    const firstLit = [...dateColors, ...dayColors, ...monthColors].find(Boolean);
    const frame = document.getElementById('hardwareMirror');
    if (frame && firstLit) {
        frame.style.setProperty('--ambient-color', `#${firstLit}`);
    }
}

function renderHardwareRow(containerId, hexList, labelFn, idFn, type) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.innerHTML = '';

    hexList.forEach((rawHex, idx) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'hw-led';
        dot.textContent = labelFn(idx);
        const ds = idFn(idx);

        if (rawHex && /^[0-9a-fA-F]{6}$/.test(rawHex)) {
            const hex = `#${rawHex}`;
            dot.classList.add('lit');
            dot.style.backgroundColor = hex;
            dot.style.color = getContrastColor(hex);
            dot.style.setProperty('--hw-color', hex);
        }

        dot.onclick = () => openSingleEditPanel(ds, type, formatReadableLabel(ds, type));
        container.appendChild(dot);
    });
}

// ==========================================
// HOVER TOOLTIP
// ==========================================
function showEventTooltip(targetEl) {
    const tooltip = document.getElementById('eventTooltip');
    const dot = document.getElementById('eventTooltipDot');
    const labelEl = document.getElementById('eventTooltipLabel');
    const textEl = document.getElementById('eventTooltipText');
    if (!tooltip || !targetEl) return;

    const note = targetEl.dataset.eventNote;
    if (!note) {
        hideEventTooltip();
        return;
    }

    if (dot) dot.style.backgroundColor = targetEl.dataset.eventColor || '#f50057';
    if (labelEl) labelEl.textContent = targetEl.dataset.eventLabel || '';
    if (textEl) textEl.textContent = note;

    tooltip.classList.add('visible');
    tooltip.setAttribute('aria-hidden', 'false');

    const btnRect = targetEl.getBoundingClientRect();
    const tipRect = tooltip.getBoundingClientRect();
    const margin = 12;

    let left = btnRect.left + (btnRect.width / 2) - (tipRect.width / 2);
    left = Math.max(margin, Math.min(left, window.innerWidth - tipRect.width - margin));

    let top = btnRect.top - tipRect.height - 12;
    if (top < 8) {
        top = btnRect.bottom + 12;
    }

    tooltip.style.left = `${Math.round(left)}px`;
    tooltip.style.top = `${Math.round(top)}px`;
}

function hideEventTooltip() {
    const tooltip = document.getElementById('eventTooltip');
    if (!tooltip) return;
    tooltip.classList.remove('visible');
    tooltip.setAttribute('aria-hidden', 'true');
}

// ==========================================
// SAVE & CLEAR LOGIC (SINGLE)
// ==========================================
function setSingleActionDisabled(disabled) {
    const saveBtn = document.getElementById('saveBtn');
    const offBtn = document.getElementById('turnOffBtn');
    if (saveBtn) saveBtn.disabled = disabled;
    if (offBtn) offBtn.disabled = disabled;
}

async function saveLedData() {
    if (!selectedIdentifier || isSaving) return;
    isSaving = true;
    setSingleActionDisabled(true);

    const identifier = selectedIdentifier;
    const type = selectedType;
    const eventText = document.getElementById('eventInput').value.trim();
    const labelText = document.getElementById('selectedLabel').textContent;
    pushUndoSnapshot(`Edit ${labelText}`, [identifier]);

    const payload = {
        dateString: identifier,
        type: type,
        color: selectedColorHex,
        isOn: true,
        eventNote: eventText
    };

    recordRecentColor(selectedColorHex);
    localDatabase[identifier] = payload;
    saveCachedDatabase();
    updateUIState(identifier, selectedColorHex, true, eventText, labelText);
    updateBannerDisplay(selectedColorHex, labelText, eventText);
    closeSinglePanel(false);

    try {
        const response = await fetch(`${SERVER_URL}/api/update-led`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        showToast('Saved to Database!', 'success', { actionLabel: 'Undo', onAction: undoLastAction });
        await fetchDataAndRender();
    } catch (error) {
        console.error('Save Error:', error);
        enqueuePendingPayloads([payload]);
        showToast('Saved offline — will sync automatically', 'info');
        renderCalendar();
    } finally {
        isSaving = false;
        setSingleActionDisabled(false);
    }
}

async function turnOffLed() {
    if (!selectedIdentifier || isSaving) return;
    isSaving = true;
    setSingleActionDisabled(true);

    const identifier = selectedIdentifier;
    const type = selectedType;
    const labelText = document.getElementById('selectedLabel').textContent;
    pushUndoSnapshot(`Turn off ${labelText}`, [identifier]);

    const payload = {
        dateString: identifier,
        type: type,
        color: '#000000',
        isOn: false,
        eventNote: ''
    };

    delete localDatabase[identifier];
    saveCachedDatabase();
    updateUIState(identifier, null, false, '');
    document.getElementById('eventInput').value = '';
    closeSinglePanel(true);

    try {
        const response = await fetch(`${SERVER_URL}/api/update-led`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        showToast('LED turned off', 'info', { actionLabel: 'Undo', onAction: undoLastAction });
        await fetchDataAndRender();
    } catch (error) {
        console.error('Clear Error:', error);
        enqueuePendingPayloads([payload]);
        showToast('Turned off offline — queued for sync', 'info');
        renderCalendar();
    } finally {
        isSaving = false;
        setSingleActionDisabled(false);
    }
}

// ==========================================
// SINGLE EDIT PANEL INTERACTIONS
// ==========================================
function updateBannerDisplay(color, label, note) {
    const banner = document.getElementById('eventBanner');
    const dot = document.getElementById('bannerDot');
    const title = document.getElementById('bannerTitle');
    const text = document.getElementById('bannerText');
    if (!banner) return;

    if (dot) dot.style.backgroundColor = color || '#f50057';
    if (title) title.textContent = `Remarks for ${label}`;
    if (text) text.textContent = note && note.trim() !== '' ? note : 'No remarks added yet.';
    banner.classList.add('show');
}

function hideEventBanner() {
    const banner = document.getElementById('eventBanner');
    if (banner) banner.classList.remove('show');
}

function openSingleEditPanel(identifier, type, label) {
    hideEventTooltip();
    if (isMultiSelectMode || isBrushPaintMode) exitSelectionOrPaint();

    selectedIdentifier = identifier;
    selectedType = type;
    document.getElementById('selectedLabel').textContent = label;

    const currentColor = normalizeHex(localDatabase[identifier]?.color || '#f50057');
    const matchingSwatch = document.querySelector(`#singleEditPanel .swatch[data-color="${currentColor}"]`);
    if (matchingSwatch) {
        selectColor(currentColor, matchingSwatch);
    } else {
        selectColor(currentColor, null);
        document.getElementById('customColorWrapper')?.classList.add('selected');
    }

    const currentEvent = localDatabase[identifier]?.eventNote || '';
    const input = document.getElementById('eventInput');
    input.value = currentEvent;

    updateBannerDisplay(currentColor, label, currentEvent);
    document.getElementById('singleEditPanel').classList.add('open');

    setTimeout(() => input.focus({ preventScroll: true }), 120);
}

function closeSinglePanel(alsoHideBanner = false) {
    document.getElementById('singleEditPanel').classList.remove('open');
    if (alsoHideBanner) hideEventBanner();
}

function clearEventInput() {
    const input = document.getElementById('eventInput');
    if (input) {
        input.value = '';
        input.focus();
    }
}

function selectColor(hex, element) {
    const normalized = normalizeHex(hex);
    document.querySelectorAll('#singleEditPanel .swatch, #singleEditPanel .custom-color-wrapper')
        .forEach(el => el.classList.remove('selected'));
    if (element) element.classList.add('selected');
    else {
        const match = document.querySelector(`#singleEditPanel .swatch[data-color="${normalized}"]`);
        if (match) match.classList.add('selected');
        else document.getElementById('customColorWrapper')?.classList.add('selected');
    }
    selectedColorHex = normalized;
    document.getElementById('colorPicker').value = normalized;
    updateHexBadge('singleHexBadge', normalized);
}

function handleCustomColor(hex) {
    const normalized = normalizeHex(hex);
    document.querySelectorAll('#singleEditPanel .swatch').forEach(el => el.classList.remove('selected'));
    document.getElementById('customColorWrapper')?.classList.add('selected');
    selectedColorHex = normalized;
    updateHexBadge('singleHexBadge', normalized);
}

// ==========================================
// MULTI-SELECT & BRUSH PAINT MODE
// ==========================================
function toggleMultiSelect(forceState = null) {
    const nextState = forceState !== null ? forceState : !isMultiSelectMode;
    if (nextState) {
        isBrushPaintMode = false;
        isMultiSelectMode = true;
        openBulkDrawer('select');
    } else {
        exitSelectionOrPaint();
    }
}

function toggleBrushPaintMode() {
    if (isBrushPaintMode) {
        exitSelectionOrPaint();
    } else {
        isMultiSelectMode = true;
        isBrushPaintMode = true;
        openBulkDrawer('paint');
    }
}

function openBulkDrawer(mode) {
    const multiBtn = document.getElementById('multiSelectBtn');
    const paintBtn = document.getElementById('brushPaintBtn');
    const singlePanel = document.getElementById('singleEditPanel');
    const bulkPanel = document.getElementById('bulkEditPanel');
    const titleEl = document.getElementById('bulkPanelTitle');

    singlePanel.classList.remove('open');
    hideEventBanner();
    bulkPanel.classList.add('open');
    updateHexBadge('bulkHexBadge', bulkSelectedColorHex);

    if (mode === 'paint') {
        document.body.classList.add('is-brush-painting');
        if (multiBtn) { multiBtn.classList.remove('active'); multiBtn.textContent = 'Select Multiple'; }
        if (paintBtn) paintBtn.classList.add('is-paint-active');
        if (titleEl) titleEl.innerHTML = 'Brush Paint: <span id="bulkCount">' + selectedItems.size + '</span> Painted (Drag or Tap)';
        showToast('Brush Paint active: tap or drag across circles, then click Apply!', 'info');
    } else {
        document.body.classList.remove('is-brush-painting');
        if (multiBtn) { multiBtn.classList.add('active'); multiBtn.textContent = 'Exit Multi-Select'; }
        if (paintBtn) paintBtn.classList.remove('is-paint-active');
        if (titleEl) titleEl.innerHTML = '<span id="bulkCount">' + selectedItems.size + '</span> Items Selected';
    }
}

function exitSelectionOrPaint() {
    isMultiSelectMode = false;
    isBrushPaintMode = false;
    isPointerPainting = false;
    document.body.classList.remove('is-brush-painting');
    const multiBtn = document.getElementById('multiSelectBtn');
    const paintBtn = document.getElementById('brushPaintBtn');
    const bulkPanel = document.getElementById('bulkEditPanel');
    if (multiBtn) {
        multiBtn.classList.remove('active');
        multiBtn.textContent = 'Select Multiple';
    }
    if (paintBtn) paintBtn.classList.remove('is-paint-active');
    if (bulkPanel) bulkPanel.classList.remove('open');
    clearSelection();
}

function toggleItemSelection(identifier, type, element, forceAdd = false) {
    if (!isMultiSelectMode && !isBrushPaintMode) return;
    if (forceAdd) {
        if (!selectedItems.has(identifier)) {
            selectedItems.add(identifier);
            element.classList.add('selected-for-bulk');
        }
    } else if (selectedItems.has(identifier)) {
        selectedItems.delete(identifier);
        element.classList.remove('selected-for-bulk');
    } else {
        selectedItems.add(identifier);
        element.classList.add('selected-for-bulk');
    }
    updateBulkCount();
}

function clearSelection() {
    selectedItems.clear();
    document.querySelectorAll('.selected-for-bulk').forEach(el => el.classList.remove('selected-for-bulk'));
    updateBulkCount();
}

function selectWeekdaysInMonth() {
    selectDatesByPredicate((dayOfWeek) => dayOfWeek >= 1 && dayOfWeek <= 5);
}

function selectWeekendsInMonth() {
    selectDatesByPredicate((dayOfWeek) => dayOfWeek === 0 || dayOfWeek === 6);
}

function selectDatesByPredicate(predicate) {
    const daysInMonth = new Date(currentView.year, currentView.month + 1, 0).getDate();
    const monthPad = String(currentView.month + 1).padStart(2, '0');
    for (let i = 1; i <= daysInMonth; i++) {
        const dow = new Date(currentView.year, currentView.month, i).getDay();
        if (!predicate(dow)) continue;
        const id = `${currentView.year}-${monthPad}-${String(i).padStart(2, '0')}`;
        selectedItems.add(id);
        document.getElementById(`led-${id}`)?.classList.add('selected-for-bulk');
    }
    updateBulkCount();
}

function selectAllDatesInMonth() {
    selectDatesByPredicate(() => true);
}

function selectAllVisible() {
    days.forEach((_, i) => {
        const id = `day-${i}`;
        selectedItems.add(id);
        document.getElementById(`led-${id}`)?.classList.add('selected-for-bulk');
    });

    selectAllDatesInMonth();

    months.forEach((_, i) => {
        const id = `${currentView.year}-${String(i + 1).padStart(2, '0')}`;
        selectedItems.add(id);
        document.getElementById(`led-${id}`)?.classList.add('selected-for-bulk');
    });

    updateBulkCount();
}

function updateBulkCount() {
    const el = document.getElementById('bulkCount');
    if (el) el.textContent = selectedItems.size;
}

function selectBulkColor(hex, element) {
    const normalized = normalizeHex(hex);
    document.querySelectorAll('#bulkEditPanel .swatch, #bulkEditPanel .custom-color-wrapper')
        .forEach(el => el.classList.remove('selected'));
    if (element) element.classList.add('selected');
    else {
        const match = document.querySelector(`#bulkEditPanel .swatch[data-color="${normalized}"]`);
        if (match) match.classList.add('selected');
        else document.querySelector('#bulkEditPanel .custom-color-wrapper')?.classList.add('selected');
    }
    bulkSelectedColorHex = normalized;
    document.getElementById('bulkColorPicker').value = normalized;
    updateHexBadge('bulkHexBadge', normalized);
}

function handleBulkCustomColor(hex) {
    const normalized = normalizeHex(hex);
    document.querySelectorAll('#bulkEditPanel .swatch').forEach(el => el.classList.remove('selected'));
    document.querySelector('#bulkEditPanel .custom-color-wrapper')?.classList.add('selected');
    bulkSelectedColorHex = normalized;
    updateHexBadge('bulkHexBadge', normalized);
}

function setBulkActionDisabled(disabled) {
    const applyBtn = document.getElementById('bulkApplyBtn');
    const offBtn = document.getElementById('bulkTurnOffBtn');
    if (applyBtn) applyBtn.disabled = disabled;
    if (offBtn) offBtn.disabled = disabled;
}

async function runBatchedUpdates(payloads) {
    const BATCH_SIZE = 8;
    let successCount = 0;
    let failCount = 0;
    const failedPayloads = [];

    for (let i = 0; i < payloads.length; i += BATCH_SIZE) {
        const chunk = payloads.slice(i, i + BATCH_SIZE);
        const results = await Promise.allSettled(
            chunk.map(async (payload) => {
                const res = await fetch(`${SERVER_URL}/api/update-led`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return payload;
            })
        );

        results.forEach((result, idx) => {
            if (result.status === 'fulfilled') successCount++;
            else {
                failCount++;
                failedPayloads.push(chunk[idx]);
            }
        });
    }

    return { successCount, failCount, failedPayloads };
}

async function applyBulkColor() {
    if (selectedItems.size === 0) {
        showToast('Please select at least one item', 'error');
        return;
    }

    setBulkActionDisabled(true);
    const bulkInput = document.getElementById('bulkEventInput');
    const sharedNote = bulkInput ? bulkInput.value.trim() : '';
    const itemsToUpdate = Array.from(selectedItems);

    pushUndoSnapshot(`Bulk color (${itemsToUpdate.length} items)`, itemsToUpdate);
    recordRecentColor(bulkSelectedColorHex);

    const payloads = itemsToUpdate.map(identifier => {
        const type = inferType(identifier);
        const payload = {
            dateString: identifier,
            type,
            color: bulkSelectedColorHex,
            isOn: true,
            eventNote: sharedNote !== '' ? sharedNote : (localDatabase[identifier]?.eventNote || '')
        };
        localDatabase[identifier] = payload;
        updateUIState(identifier, bulkSelectedColorHex, true, payload.eventNote);
        return payload;
    });
    saveCachedDatabase();

    try {
        const { successCount, failCount, failedPayloads } = await runBatchedUpdates(payloads);
        if (failCount === 0) {
            showToast(`Applied to ${successCount} items!`, 'success', { actionLabel: 'Undo', onAction: undoLastAction });
            if (bulkInput) bulkInput.value = '';
        } else {
            enqueuePendingPayloads(failedPayloads);
            showToast(`Updated ${successCount} online, ${failCount} queued offline`, 'info');
        }
        clearSelection();
        await fetchDataAndRender();
    } finally {
        setBulkActionDisabled(false);
    }
}

async function applyBulkTurnOff() {
    if (selectedItems.size === 0) {
        showToast('Please select at least one item', 'error');
        return;
    }

    setBulkActionDisabled(true);
    const itemsToUpdate = Array.from(selectedItems);
    pushUndoSnapshot(`Bulk turn off (${itemsToUpdate.length} items)`, itemsToUpdate);

    const payloads = itemsToUpdate.map(identifier => {
        const type = inferType(identifier);
        delete localDatabase[identifier];
        updateUIState(identifier, null, false, '');
        return {
            dateString: identifier,
            type,
            color: '#000000',
            isOn: false,
            eventNote: ''
        };
    });
    saveCachedDatabase();

    try {
        const { successCount, failCount, failedPayloads } = await runBatchedUpdates(payloads);
        if (failCount === 0) {
            showToast(`Turned off ${successCount} LEDs`, 'info', { actionLabel: 'Undo', onAction: undoLastAction });
        } else {
            enqueuePendingPayloads(failedPayloads);
            showToast(`Turned off ${successCount}, ${failCount} queued offline`, 'info');
        }
        clearSelection();
        await fetchDataAndRender();
    } finally {
        setBulkActionDisabled(false);
    }
}

// ==========================================
// STUDIO MODAL: SCENES, GRADIENT, RECURRING, BACKUP / .ICS
// ==========================================
const BUILTIN_SCENES = [
    {
        id: 'focus-week',
        name: 'Focus Week',
        desc: 'Cool blue weekdays with calm cyan current month.',
        swatches: ['#3b82f6', '#06b6d4', '#10b981'],
        build: (y, m) => {
            const payloads = [];
            for (let d = 1; d <= 5; d++) payloads.push({ dateString: `day-${d}`, type: 'day', color: '#3b82f6', isOn: true, eventNote: 'Focus Day' });
            payloads.push({ dateString: `${y}-${String(m + 1).padStart(2, '0')}`, type: 'month', color: '#06b6d4', isOn: true, eventNote: 'Focus Month' });
            return payloads;
        }
    },
    {
        id: 'pastel-weekends',
        name: 'Weekend Glow',
        desc: 'Warm amber & magenta highlights on Saturdays & Sundays.',
        swatches: ['#f59e0b', '#f50057', '#8b5cf6'],
        build: (y, m) => {
            const payloads = [];
            const daysInMonth = new Date(y, m + 1, 0).getDate();
            const mp = String(m + 1).padStart(2, '0');
            for (let i = 1; i <= daysInMonth; i++) {
                const dow = new Date(y, m, i).getDay();
                if (dow === 0) payloads.push({ dateString: `${y}-${mp}-${String(i).padStart(2, '0')}`, type: 'date', color: '#f50057', isOn: true, eventNote: 'Sunday' });
                else if (dow === 6) payloads.push({ dateString: `${y}-${mp}-${String(i).padStart(2, '0')}`, type: 'date', color: '#f59e0b', isOn: true, eventNote: 'Saturday' });
            }
            return payloads;
        }
    },
    {
        id: 'festive-lights',
        name: 'Festive Spectrum',
        desc: 'Alternating emerald, ruby & gold across the current month.',
        swatches: ['#10b981', '#f50057', '#f59e0b'],
        build: (y, m) => {
            const palette = ['#10b981', '#f50057', '#f59e0b'];
            const daysInMonth = new Date(y, m + 1, 0).getDate();
            const mp = String(m + 1).padStart(2, '0');
            const payloads = [];
            for (let i = 1; i <= daysInMonth; i++) {
                payloads.push({ dateString: `${y}-${mp}-${String(i).padStart(2, '0')}`, type: 'date', color: palette[(i - 1) % palette.length], isOn: true, eventNote: '' });
            }
            return payloads;
        }
    },
    {
        id: 'clear-month',
        name: 'Clear Current Month',
        desc: 'Turns off all date LEDs in the currently viewed month.',
        swatches: ['#334155', '#64748b'],
        build: (y, m) => {
            const daysInMonth = new Date(y, m + 1, 0).getDate();
            const mp = String(m + 1).padStart(2, '0');
            const payloads = [];
            for (let i = 1; i <= daysInMonth; i++) {
                const ds = `${y}-${mp}-${String(i).padStart(2, '0')}`;
                if (localDatabase[ds]) {
                    payloads.push({ dateString: ds, type: 'date', color: '#000000', isOn: false, eventNote: '' });
                }
            }
            return payloads;
        }
    }
];

function getCustomScenes() {
    try {
        const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.customScenes) || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function openStudioModal(initialTab = 'scenes') {
    hideEventTooltip();
    initStudioDefaults();
    renderScenesGrid();
    switchStudioTab(initialTab);
    document.getElementById('studioModal').classList.add('open');
}

function closeStudioModal() {
    document.getElementById('studioModal').classList.remove('open');
}

function switchStudioTab(tabName, btnEl) {
    document.querySelectorAll('.studio-tab').forEach(b => {
        b.classList.toggle('active', b.dataset.studio === tabName);
    });
    if (btnEl) btnEl.classList.add('active');

    document.getElementById('studioPaneScenes').hidden = tabName !== 'scenes';
    document.getElementById('studioPaneGradient').hidden = tabName !== 'gradient';
    document.getElementById('studioPaneRecurring').hidden = tabName !== 'recurring';
    document.getElementById('studioPaneBackup').hidden = tabName !== 'backup';
}

function initStudioDefaults() {
    const startInput = document.getElementById('gradStartDate');
    const endInput = document.getElementById('gradEndDate');
    if (startInput && !startInput.value) {
        const now = new Date();
        const plus7 = new Date(now.getTime() + 6 * 86400000);
        startInput.value = now.toISOString().slice(0, 10);
        if (endInput) endInput.value = plus7.toISOString().slice(0, 10);
    }
    updateGradientPreview();
}

function updateGradientPreview() {
    const strip = document.getElementById('gradPreviewStrip');
    const c1 = document.getElementById('gradStartColor')?.value || '#3b82f6';
    const c2 = document.getElementById('gradEndColor')?.value || '#f50057';
    if (strip) strip.style.background = `linear-gradient(90deg, ${c1}, ${c2})`;
}

function renderScenesGrid() {
    const grid = document.getElementById('sceneGrid');
    if (!grid) return;
    grid.innerHTML = '';

    BUILTIN_SCENES.forEach(scene => {
        const card = document.createElement('div');
        card.className = 'scene-card';

        const sw = document.createElement('div');
        sw.className = 'scene-swatches';
        scene.swatches.forEach(c => {
            const d = document.createElement('span');
            d.className = 'scene-dot';
            d.style.backgroundColor = c;
            sw.appendChild(d);
        });

        const name = document.createElement('div');
        name.className = 'scene-name';
        name.textContent = scene.name;

        const desc = document.createElement('div');
        desc.className = 'scene-desc';
        desc.textContent = scene.desc;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-bulk-select';
        btn.style.padding = '8px 12px';
        btn.style.fontSize = '12.5px';
        btn.textContent = 'Apply Scene';
        btn.onclick = () => applyPayloadsWithUndo(scene.name, scene.build(currentView.year, currentView.month));

        card.append(sw, name, desc, btn);
        grid.appendChild(card);
    });

    getCustomScenes().forEach((scene, idx) => {
        const card = document.createElement('div');
        card.className = 'scene-card';

        const sw = document.createElement('div');
        sw.className = 'scene-swatches';
        (scene.swatches || ['#f50057']).slice(0, 5).forEach(c => {
            const d = document.createElement('span');
            d.className = 'scene-dot';
            d.style.backgroundColor = c;
            sw.appendChild(d);
        });

        const name = document.createElement('div');
        name.className = 'scene-name';
        name.textContent = scene.name;

        const desc = document.createElement('div');
        desc.className = 'scene-desc';
        desc.textContent = `Custom scene (${scene.items.length} LEDs)`;

        const row = document.createElement('div');
        row.style.display = 'flex';
        row.style.gap = '6px';

        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'btn btn-bulk-select';
        applyBtn.style.flex = '1';
        applyBtn.style.padding = '8px 10px';
        applyBtn.style.fontSize = '12.5px';
        applyBtn.textContent = 'Apply';
        applyBtn.onclick = () => {
            const mp = String(currentView.month + 1).padStart(2, '0');
            const payloads = scene.items.map(it => {
                if (it.dayNum) {
                    const ds = `${currentView.year}-${mp}-${String(it.dayNum).padStart(2, '0')}`;
                    return { dateString: ds, type: 'date', color: it.color, isOn: true, eventNote: it.eventNote || '' };
                }
                return { dateString: it.dateString, type: it.type, color: it.color, isOn: true, eventNote: it.eventNote || '' };
            });
            applyPayloadsWithUndo(scene.name, payloads);
        };

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-off';
        delBtn.style.padding = '8px 10px';
        delBtn.style.fontSize = '12.5px';
        delBtn.textContent = '×';
        delBtn.title = 'Delete saved scene';
        delBtn.onclick = () => {
            const list = getCustomScenes();
            list.splice(idx, 1);
            localStorage.setItem(STORAGE_KEYS.customScenes, JSON.stringify(list));
            renderScenesGrid();
        };

        row.append(applyBtn, delBtn);
        card.append(sw, name, desc, row);
        grid.appendChild(card);
    });
}

function saveCurrentMonthAsScene() {
    const input = document.getElementById('customSceneName');
    const name = input?.value.trim();
    if (!name) {
        showToast('Enter a scene name first', 'error');
        return;
    }

    const mp = String(currentView.month + 1).padStart(2, '0');
    const prefix = `${currentView.year}-${mp}-`;
    const items = [];
    const colorSet = new Set();

    Object.values(localDatabase).forEach(led => {
        if (!led || !led.isOn) return;
        if (led.type === 'date' && led.dateString.startsWith(prefix)) {
            const dayNum = parseInt(led.dateString.slice(8, 10), 10);
            items.push({ dayNum, color: led.color, eventNote: led.eventNote || '' });
            colorSet.add(led.color);
        } else if (led.type === 'day') {
            items.push({ dateString: led.dateString, type: 'day', color: led.color, eventNote: led.eventNote || '' });
            colorSet.add(led.color);
        }
    });

    if (items.length === 0) {
        showToast('Light up some days/dates in this month first', 'error');
        return;
    }

    const custom = getCustomScenes();
    custom.push({ name, swatches: Array.from(colorSet).slice(0, 5), items });
    localStorage.setItem(STORAGE_KEYS.customScenes, JSON.stringify(custom));
    if (input) input.value = '';
    renderScenesGrid();
    showToast(`Saved scene "${name}"!`, 'success');
}

async function applyPayloadsWithUndo(label, payloads) {
    if (!payloads || payloads.length === 0) {
        showToast('No changes to apply', 'info');
        return;
    }

    pushUndoSnapshot(label, payloads.map(p => p.dateString));

    payloads.forEach(p => {
        if (p.isOn) localDatabase[p.dateString] = p;
        else delete localDatabase[p.dateString];
    });
    saveCachedDatabase();
    renderCalendar();
    closeStudioModal();

    const { successCount, failCount, failedPayloads } = await runBatchedUpdates(payloads);
    if (failCount === 0) {
        showToast(`Applied "${label}" (${successCount} LEDs)`, 'success', { actionLabel: 'Undo', onAction: undoLastAction });
    } else {
        enqueuePendingPayloads(failedPayloads);
        showToast(`Applied ${successCount} online, ${failCount} queued offline`, 'info');
    }
    await fetchDataAndRender();
}

async function applyCountdownGradient() {
    const startVal = document.getElementById('gradStartDate').value;
    const endVal = document.getElementById('gradEndDate').value;
    const c1 = document.getElementById('gradStartColor').value;
    const c2 = document.getElementById('gradEndColor').value;
    const note = document.getElementById('gradNote').value.trim();

    if (!startVal || !endVal) {
        showToast('Select both start and target dates', 'error');
        return;
    }

    const startDate = new Date(`${startVal}T00:00:00`);
    const endDate = new Date(`${endVal}T00:00:00`);
    if (endDate < startDate) {
        showToast('Target date must be on or after start date', 'error');
        return;
    }

    const diffDays = Math.round((endDate - startDate) / 86400000);
    if (diffDays > 62) {
        showToast('Please keep gradient ranges within 62 days', 'error');
        return;
    }

    const payloads = [];
    for (let i = 0; i <= diffDays; i++) {
        const d = new Date(startDate.getTime() + i * 86400000);
        const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const t = diffDays === 0 ? 1 : i / diffDays;
        const color = interpolateHex(c1, c2, t);
        const isLast = i === diffDays;
        payloads.push({
            dateString: ds,
            type: 'date',
            color,
            isOn: true,
            eventNote: (isLast && note) ? note : (localDatabase[ds]?.eventNote || '')
        });
    }

    currentView.year = endDate.getFullYear();
    currentView.month = endDate.getMonth();
    await applyPayloadsWithUndo('Countdown Gradient', payloads);
}

async function applyRecurringRule() {
    const rule = document.getElementById('recurRule').value;
    const color = document.getElementById('recurColor').value;
    const note = document.getElementById('recurNote').value.trim();
    const y = currentView.year;
    const payloads = [];

    if (rule.startsWith('day-')) {
        const targetDow = parseInt(rule.split('-')[1], 10);
        for (let m = 0; m < 12; m++) {
            const dim = new Date(y, m + 1, 0).getDate();
            const mp = String(m + 1).padStart(2, '0');
            for (let d = 1; d <= dim; d++) {
                if (new Date(y, m, d).getDay() === targetDow) {
                    const ds = `${y}-${mp}-${String(d).padStart(2, '0')}`;
                    payloads.push({
                        dateString: ds,
                        type: 'date',
                        color,
                        isOn: true,
                        eventNote: note || (localDatabase[ds]?.eventNote || '')
                    });
                }
            }
        }
    } else {
        const targetDay = rule === 'first-of-month' ? 1 : 15;
        for (let m = 0; m < 12; m++) {
            const mp = String(m + 1).padStart(2, '0');
            const ds = `${y}-${mp}-${String(targetDay).padStart(2, '0')}`;
            payloads.push({
                dateString: ds,
                type: 'date',
                color,
                isOn: true,
                eventNote: note || (localDatabase[ds]?.eventNote || '')
            });
        }
    }

    await applyPayloadsWithUndo(`Recurring (${rule})`, payloads);
}

function exportDatabaseJson() {
    const records = Object.values(localDatabase).filter(r => r && r.isOn);
    const blob = new Blob([JSON.stringify(records, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `led-calendar-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${records.length} LED records`, 'success');
}

function handleJsonImport(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
        try {
            const parsed = JSON.parse(String(reader.result));
            if (!Array.isArray(parsed)) throw new Error('Expected a JSON array');
            const payloads = parsed
                .filter(r => r && typeof r.dateString === 'string' && ['day', 'date', 'month'].includes(r.type))
                .map(r => ({
                    dateString: r.dateString,
                    type: r.type,
                    color: normalizeHex(r.color || '#f50057'),
                    isOn: r.isOn !== false,
                    eventNote: String(r.eventNote || '').slice(0, 140)
                }));
            if (payloads.length === 0) throw new Error('No valid LED records found');
            await applyPayloadsWithUndo('JSON Restore', payloads);
        } catch (err) {
            showToast(`Invalid JSON backup: ${err.message}`, 'error');
        } finally {
            event.target.value = '';
        }
    };
    reader.readAsText(file);
}

function handleIcsImport(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const color = normalizeHex(document.getElementById('icsColor')?.value || '#10b981');

    const reader = new FileReader();
    reader.onload = async () => {
        try {
            const raw = String(reader.result).replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
            const blocks = raw.split('BEGIN:VEVENT').slice(1);
            const map = new Map();

            blocks.forEach(block => {
                const endIdx = block.indexOf('END:VEVENT');
                const body = endIdx >= 0 ? block.slice(0, endIdx) : block;
                const dtMatch = body.match(/DTSTART[^:]*:(\d{4})(\d{2})(\d{2})/);
                const sumMatch = body.match(/SUMMARY[^:]*:([^\r\n]+)/);
                if (!dtMatch) return;
                const ds = `${dtMatch[1]}-${dtMatch[2]}-${dtMatch[3]}`;
                const summary = sumMatch
                    ? sumMatch[1].replace(/\\n/g, ' ').replace(/\\,/g, ',').replace(/\\;/g, ';').trim()
                    : 'Calendar Event';
                const prev = map.get(ds);
                const combinedNote = prev ? `${prev.eventNote}; ${summary}` : summary;
                map.set(ds, {
                    dateString: ds,
                    type: 'date',
                    color,
                    isOn: true,
                    eventNote: combinedNote.slice(0, 140)
                });
            });

            const payloads = Array.from(map.values());
            if (payloads.length === 0) throw new Error('No VEVENT dates found in .ics file');
            await applyPayloadsWithUndo(`.ICS Import (${payloads.length} events)`, payloads);
        } catch (err) {
            showToast(`Could not parse .ics: ${err.message}`, 'error');
        } finally {
            event.target.value = '';
        }
    };
    reader.readAsText(file);
}

// ==========================================
// INITIALIZE, BRUSH PAINT DRAG & SHORTCUTS
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    loadCachedDatabase();
    initDateSelectors();
    renderRecentColors();
    updatePendingSyncPill();
    updateUndoButton();
    updateHexBadge('singleHexBadge', selectedColorHex);
    updateHexBadge('bulkHexBadge', bulkSelectedColorHex);
    renderCalendar();
    fetchDataAndRender();

    const eventInput = document.getElementById('eventInput');
    if (eventInput) {
        eventInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                saveLedData();
            }
        });
    }

    const calendarCard = document.querySelector('.calendar-card');
    if (calendarCard) {
        calendarCard.addEventListener('mouseover', (e) => {
            const target = e.target.closest('.date-btn.has-event, .day-btn.has-event, .month-btn.has-event');
            if (target) showEventTooltip(target);
        });
        calendarCard.addEventListener('mouseout', (e) => {
            const target = e.target.closest('.date-btn.has-event, .day-btn.has-event, .month-btn.has-event');
            if (!target) return;
            const related = e.relatedTarget;
            if (!related || !target.contains(related)) hideEventTooltip();
        });
        calendarCard.addEventListener('focusin', (e) => {
            const target = e.target.closest('.date-btn.has-event, .day-btn.has-event, .month-btn.has-event');
            if (target) showEventTooltip(target);
        });
        calendarCard.addEventListener('focusout', (e) => {
            const target = e.target.closest('.date-btn.has-event, .day-btn.has-event, .month-btn.has-event');
            if (target) hideEventTooltip();
        });

        // Brush Paint drag-across support (mouse & touch)
        calendarCard.addEventListener('pointerdown', (e) => {
            if (!isBrushPaintMode) return;
            const btn = e.target.closest('.date-btn[data-identifier], .day-btn[data-identifier], .month-btn[data-identifier]');
            if (!btn) return;
            isPointerPainting = true;
            toggleItemSelection(btn.dataset.identifier, btn.dataset.ledType, btn, true);
        });

        calendarCard.addEventListener('pointermove', (e) => {
            if (!isBrushPaintMode || !isPointerPainting) return;
            const hit = document.elementFromPoint(e.clientX, e.clientY);
            const btn = hit?.closest('.date-btn[data-identifier], .day-btn[data-identifier], .month-btn[data-identifier]');
            if (btn) toggleItemSelection(btn.dataset.identifier, btn.dataset.ledType, btn, true);
        });
    }

    window.addEventListener('pointerup', () => { isPointerPainting = false; });
    window.addEventListener('scroll', hideEventTooltip, { passive: true });
    window.addEventListener('online', flushPendingQueue);

    document.getElementById('studioModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'studioModal') closeStudioModal();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if (document.getElementById('studioModal')?.classList.contains('open')) {
                closeStudioModal();
            } else if (document.getElementById('singleEditPanel')?.classList.contains('open')) {
                closeSinglePanel(true);
            } else if (isMultiSelectMode || isBrushPaintMode) {
                exitSelectionOrPaint();
            } else {
                hideEventBanner();
            }
            return;
        }

        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (e.key === 'ArrowLeft') changeMonth(-1);
        else if (e.key === 'ArrowRight') changeMonth(1);
    });

    // Live sync: changes saved from another tab/device/admin panel update this view
    if (typeof io !== 'undefined') {
        const socket = io(SERVER_URL);
        socket.on('connect', () => {
            setWsStatus('connected', 'Live Sync');
            flushPendingQueue().then(fetchDataAndRender);
        });
        socket.on('disconnect', () => {
            setWsStatus('disconnected', 'Offline');
        });
        socket.on('connect_error', () => {
            setWsStatus('disconnected', 'Offline');
        });
        socket.io.on('reconnect_attempt', () => {
            setWsStatus('connecting', 'Reconnecting...');
        });
        socket.on('led_updated', (led) => {
            if (!led || !led.dateString) return;
            if (led.isOn) localDatabase[led.dateString] = led;
            else delete localDatabase[led.dateString];
            saveCachedDatabase();
            renderCalendar();
        });
        socket.on('leds_deleted', (dateStrings) => {
            if (!Array.isArray(dateStrings)) return;
            dateStrings.forEach(d => delete localDatabase[d]);
            saveCachedDatabase();
            renderCalendar();
        });
    } else {
        setWsStatus('disconnected', 'Offline');
    }

    // Re-check the database whenever the user returns to this tab
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) fetchDataAndRender();
    });
});
