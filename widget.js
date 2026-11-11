// Low Tier Widget — Basic UI, Vector Search, No Memory, 50 questions/day.
// Endpoint: https://lite-rag.onrender.com/chat/stream

(function () {
    const API_URL     = window.location.origin + "/chat/stream";
    const CONFIG_URL  = window.location.origin + "/config";
    const SESSION_URL = window.location.origin + "/session";
    let _authToken = null;

    async function _fetchSessionToken() {
        try {
            const res = await fetch(SESSION_URL, { method: "POST" });
            if (!res.ok) throw new Error("Session request failed");
            const data = await res.json();
            _authToken = data.token;
        } catch (e) {
            console.error("Failed to obtain session token", e);
            _authToken = null;
        }
    }

    async function _authedFetch(url, options) {
        if (!_authToken) await _fetchSessionToken();
        options.headers = options.headers || {};
        options.headers["X-Auth-Token"] = _authToken || "";
        let res = await fetch(url, options);
        if (res.status === 401) {
            await _fetchSessionToken();
            options.headers["X-Auth-Token"] = _authToken || "";
            res = await fetch(url, options);
        }
        return res;
    }

    // --- Basic theme ---
    const PRIMARY_COLOR = "#1e40af";
    const BORDER_COLOR = "#e5e7eb";
    const BOT_BG = "#f9fafb";

    // --- Friendly daily limit ---
    const MAX_DAILY_LIMIT = 50;
    const LIMIT_MESSAGE = "My shift has ended for today! Please call the clinic directly for further help.";

    // --- Values from /config ---
    let CLIENT_NAME = "Dental Clinic";
    let QUICK_ACTIONS = [];
    let WELCOME_MESSAGE = "Hi! How can I help you today?";
    let INSTANT_ANSWERS = {};
    let BOOKING_URL = "";
    let CLINIC_PHONE = "";

    // --- State ---
    let chatLog = [];
    let isOpen = false;
    let userScrolledUp = false; 

    // --- Icons ---
    const iconChat = `<svg viewBox="0 0 24 24" fill="currentColor" style="width:22px; height:22px;"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/></svg>`;
    const iconClose = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" style="width:18px; height:18px; display:block;"><path d="M18 6L6 18M6 6l12 12"/></svg>`;
    const iconRefresh = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="width:16px; height:16px; display:block;"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"></path><path d="M21 3v5h-5"></path></svg>`;
    const iconSend = `<svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="width:18px; height:18px;"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="5 12 12 5 19 12"></polyline></svg>`;
    const botAvatarHtml = `<div class="lr-bot-avatar" id="lr-bot-avatar" style="background:${PRIMARY_COLOR}; color:white;">R</div>`;

    // --- Styles ---
    const style = document.createElement('style');
    style.innerHTML = `
        #lr-widget-container * {
            box-sizing: border-box;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            -webkit-font-smoothing: antialiased;
            -webkit-tap-highlight-color: transparent;
        }

        #lr-chat-btn {
            position: fixed; bottom: 20px; right: 20px; width: 52px; height: 52px;
            background: ${PRIMARY_COLOR}; border-radius: 50%; border: none; cursor: pointer;
            box-shadow: 0 4px 14px rgba(0,0,0,0.2);
            display: flex; align-items: center; justify-content: center;
            color: white; z-index: 999999;
        }
        #lr-chat-btn:active { transform: scale(0.94); }

        #lr-chat-window {
            position: fixed; bottom: 82px; right: 20px; width: 360px; height: 560px;
            max-height: calc(100vh - 110px);
            background: #ffffff;
            border: 1px solid ${BORDER_COLOR};
            border-radius: 12px;
            box-shadow: 0 10px 30px rgba(0,0,0,0.15);
            display: none; flex-direction: column; overflow: hidden; z-index: 999999;
        }
        #lr-chat-window.lr-open { display: flex; }

        #lr-header {
            background: ${PRIMARY_COLOR}; color: white;
            padding: 14px 16px; font-weight: 600; font-size: 15px;
            display: flex; justify-content: space-between; align-items: center;
        }
        .lr-header-actions { display: flex; gap: 10px; align-items: center; }
        #lr-reset, #lr-close {
            background: none; border: none; cursor: pointer; padding: 0;
            display: flex; align-items: center; justify-content: center;
            color: white; opacity: 0.9;
        }
        #lr-reset:hover, #lr-close:hover { opacity: 1; }

        #lr-messages {
            flex: 1; min-height: 0; 
            padding: 16px; overflow-y: auto;
            display: flex; flex-direction: column; gap: 10px;
            background: #ffffff;
        }
        #lr-messages::-webkit-scrollbar { width: 4px; }
        #lr-messages::-webkit-scrollbar-thumb { background: ${BORDER_COLOR}; border-radius: 10px; }

        .lr-msg-row { display: flex; align-items: flex-end; gap: 8px; width: 100%; }
        .lr-msg-row.user { justify-content: flex-end; }
        .lr-msg-row.bot { justify-content: flex-start; }

        .lr-bot-avatar {
            width: 24px; height: 24px; border-radius: 50%;
            display: flex; align-items: center; justify-content: center;
            color: white; font-size: 12px; font-weight: 700; flex-shrink: 0;
        }

        .lr-system-msg-row { display: flex; justify-content: center; width: 100%; }
        .lr-system-msg {
            background: #f3f4f6; color: #6b7280;
            font-size: 11px; padding: 6px 12px; border-radius: 8px;
            text-align: center; max-width: 90%; line-height: 1.4;
        }

        .lr-msg {
            max-width: 82%; padding: 9px 12px; border-radius: 12px;
            font-size: 14px; line-height: 1.5; word-wrap: break-word;
            width: fit-content; position: relative;
        }
        .lr-msg.user { background: ${PRIMARY_COLOR}; color: white; border-bottom-right-radius: 3px; }
        .lr-msg.bot  { background: ${BOT_BG}; color: #1f2937; border: 1px solid ${BORDER_COLOR}; border-bottom-left-radius: 3px; }

        .lr-msg-text { word-wrap: break-word; }
        .lr-msg-text a { color: ${PRIMARY_COLOR}; text-decoration: underline; word-break: break-word; }
        .lr-msg.bot ul { margin: 6px 0; padding-left: 18px; }
        .lr-msg.bot li { margin: 0 0 4px 0; line-height: 1.4; }
        .lr-timestamp { font-size: 10px; color: #9ca3af; margin-top: 4px; }
        .lr-msg.user .lr-timestamp { color: rgba(255,255,255,0.7); text-align: right; }

        /* Basic 3-Dot Indicator with subtle pulse */
        .lr-typing-indicator {
            display: flex; align-items: center; gap: 4px; height: 18px; padding: 0 4px;
        }
        .lr-typing-indicator span {
            width: 6px; height: 6px; background-color: #9ca3af; border-radius: 50%;
            display: inline-block;
            animation: lr-basic-pulse 1.2s infinite ease-in-out;
        }
        .lr-typing-indicator span:nth-child(1) { animation-delay: 0s; }
        .lr-typing-indicator span:nth-child(2) { animation-delay: 0.2s; }
        .lr-typing-indicator span:nth-child(3) { animation-delay: 0.4s; }

        @keyframes lr-basic-pulse {
            0%, 100% { opacity: 0.3; }
            50% { opacity: 1; }
        }

        .lr-quick-actions {
            display: flex; flex-direction: column; align-items: flex-start;
            gap: 6px; margin-top: 4px; padding-left: 32px; width: 100%;
        }
        .lr-action-chip {
            background: #ffffff; border: 1px solid ${PRIMARY_COLOR};
            color: ${PRIMARY_COLOR}; padding: 7px 14px; border-radius: 16px;
            font-size: 13px; font-weight: 500; cursor: pointer;
            width: fit-content;
        }
        .lr-action-chip:hover { background: ${PRIMARY_COLOR}; color: white; }

        #lr-legal-container {
            background: white; border-top: 1px solid ${BORDER_COLOR}; padding: 16px; display: none;
        }
        .lr-legal-title { font-size: 15px; font-weight: 600; margin-bottom: 8px; color: #111827; }
        .lr-legal-text { font-size: 13px; color: #4b5563; margin-bottom: 14px; line-height: 1.5; }
        #lr-inline-agree-btn {
            background: ${PRIMARY_COLOR}; color: white; border: none; padding: 12px;
            border-radius: 8px; font-weight: 600; font-size: 14px; cursor: pointer; width: 100%;
        }

        #lr-action-buttons {
            display: flex; gap: 8px; padding: 10px 12px 4px 12px;
            background: white; border-top: 1px solid ${BORDER_COLOR};
        }
        .lr-action-btn {
            flex: 1; text-align: center; padding: 9px; border-radius: 8px;
            font-size: 13px; font-weight: 600; text-decoration: none;
            cursor: pointer; border: none;
            background: ${PRIMARY_COLOR}; color: white;
        }
        .lr-action-btn:hover { filter: brightness(0.95); }

        #lr-input-area {
            padding: 8px 12px 10px 12px; background: white;
            display: flex; align-items: center; gap: 8px;
        }
        #lr-input {
            flex: 1; padding: 0 14px; border: 1px solid #d1d5db;
            border-radius: 18px; outline: none; font-size: 14px;
            background: #ffffff; font-family: inherit;
            height: 38px;
            box-sizing: border-box;
        }
        #lr-input:focus { border-color: ${PRIMARY_COLOR}; box-shadow: 0 0 0 3px rgba(30,64,175,0.12); }

        #lr-send {
            background: ${PRIMARY_COLOR}; color: white; border: none; border-radius: 50%;
            width: 38px; height: 38px; cursor: pointer;
            display: flex; align-items: center; justify-content: center;
            flex-shrink: 0;
        }
        #lr-send:disabled { opacity: 0.45; cursor: not-allowed; }

        #lr-branding {
            text-align: center; font-size: 10px; color: #6b7280;
            padding: 8px 6px; background: #f9fafb;
            border-top: 1px solid ${BORDER_COLOR}; line-height: 1.4;
        }
        #lr-branding strong { color: #374151; font-weight: 600; }

        #lr-confirm-modal {
            position: absolute; top: 0; left: 0; width: 100%; height: 100%;
            background: rgba(0,0,0,0.35);
            display: none; align-items: center; justify-content: center;
            z-index: 50;
        }
        .lr-modal-content {
            background: white; padding: 20px; border-radius: 10px;
            width: 85%; max-width: 300px; text-align: center;
        }
        .lr-modal-title { font-size: 15px; font-weight: 600; margin-bottom: 6px; color: #111827; }
        .lr-modal-text { font-size: 13px; color: #4b5563; margin-bottom: 16px; line-height: 1.5; }
        .lr-modal-actions { display: flex; gap: 8px; }
        .lr-modal-btn {
            flex: 1; padding: 9px; border-radius: 8px; font-size: 13px;
            font-weight: 600; cursor: pointer; border: none;
        }
        .lr-btn-cancel { background: #f3f4f6; color: #374151; }
        .lr-btn-confirm { background: #dc2626; color: white; }

        @media (max-width: 480px) {
            #lr-chat-window {
                width: calc(100vw - 24px); right: 12px; bottom: 74px;
                height: calc(100dvh - 90px); max-height: none;
            }
            #lr-chat-btn { width: 48px; height: 48px; bottom: 14px; right: 14px; }
            .lr-msg { max-width: 88%; }
            #lr-input { font-size: 16px; }
        }
    `;
    document.head.appendChild(style);

    // --- Markup ---
    const container = document.createElement('div');
    container.id = "lr-widget-container";
    container.innerHTML = `
        <button id="lr-chat-btn" aria-label="Open Chat">${iconChat}</button>
        <div id="lr-chat-window">
            <div id="lr-header">
                <span id="lr-client-name-display">${CLIENT_NAME}</span>
                <div class="lr-header-actions">
                    <button id="lr-reset" title="Start again">${iconRefresh}</button>
                    <button id="lr-close" aria-label="Close">${iconClose}</button>
                </div>
            </div>

            <div id="lr-messages"></div>

            <div id="lr-confirm-modal">
                <div class="lr-modal-content">
                    <div class="lr-modal-title">Start over?</div>
                    <div class="lr-modal-text">This will clear your current chat.</div>
                    <div class="lr-modal-actions">
                        <button id="lr-confirm-cancel" class="lr-modal-btn lr-btn-cancel">Cancel</button>
                        <button id="lr-confirm-yes" class="lr-modal-btn lr-btn-confirm">Yes, start over</button>
                    </div>
                </div>
            </div>

            <div id="lr-legal-container">
                <div class="lr-legal-title">Before we start</div>
                <div class="lr-legal-text">
                    This is an AI assistant, not medical advice. Answers may be incomplete, so please confirm important information with the clinic directly. <strong>In an emergency, call 999.</strong>
                </div>
                <button id="lr-inline-agree-btn">I Agree</button>
            </div>

            <div id="lr-action-buttons" style="display:none;">
                <a id="lr-book-btn" href="#" target="_blank" class="lr-action-btn">Book Appointment</a>
            </div>

            <div id="lr-input-area">
                <input type="text" id="lr-input" placeholder="Type your message..." autocomplete="off" />
                <button id="lr-send" aria-label="Send">${iconSend}</button>
            </div>

            <div id="lr-branding">
                AI assistant. Emergency? 999. Powered by <strong>RanFie</strong>.
            </div>
        </div>
    `;
    document.body.appendChild(container);

    // --- Element refs ---
    const btn = document.getElementById('lr-chat-btn');
    const win = document.getElementById('lr-chat-window');
    const closeBtn = document.getElementById('lr-close');
    const resetBtn = document.getElementById('lr-reset');
    const input = document.getElementById('lr-input');
    const sendBtn = document.getElementById('lr-send');
    const messages = document.getElementById('lr-messages');
    const legalContainer = document.getElementById('lr-legal-container');
    const actionButtons = document.getElementById('lr-action-buttons');
    const inputArea = document.getElementById('lr-input-area');
    const bookBtn = document.getElementById('lr-book-btn');
    const confirmModal = document.getElementById('lr-confirm-modal');
    const confirmCancel = document.getElementById('lr-confirm-cancel');
    const confirmYes = document.getElementById('lr-confirm-yes');

    // --- Helpers ---
    function getTime() {
        const d = new Date();
        return d.getHours().toString().padStart(2, '0') + ":" + d.getMinutes().toString().padStart(2, '0');
    }

    function scrollToBottom() {
        if (userScrolledUp) return;
        requestAnimationFrame(() => {
            messages.scrollTop = messages.scrollHeight;
        });
    }

    messages.addEventListener('scroll', () => {
        const isAtBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 50;
        userScrolledUp = !isAtBottom;
    });

    function formatText(text) {
        if (!text) return "";
        let cleanText = text.replace(/<[^>]*>?/gm, (m) => (m.includes('<li>') ? '- ' : ''));
        let html = cleanText.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
        html = html.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
        html = html.replace(/^\s*[-*]\s+(.*)$/gm, "<li>$1</li>");
        html = html.replace(/\n/g, "<br>");
        html = html.replace(/<\/li><br><li>/g, "</li><li>");
        html = html.replace(/(?:<li>.*?<\/li>)+/gs, (m) => `<ul>${m}</ul>`);
        html = html.replace(/<br><\/ul>/g, "</ul>").replace(/<ul><br>/g, "<ul>");
        return html;
    }

    function isFastPath(text) {
        const q = text.toLowerCase().trim();
        if (["hello", "hi ", "hey", "good morning", "good afternoon"].some(w => q.includes(w))) return true;
        if (["thank", "thanks"].some(w => q.includes(w))) return true;
        
        const emergency_keywords = ["bleed", "bleeding", "severe pain", "swelling", "can't swallow", "trouble swallowing", "can't breathe", "knocked out", "broken tooth", "fell out", "trauma", "abscess"];
        if (emergency_keywords.some(w => q.includes(w)) && !["last year", "past", "previously", "used to"].some(w => q.includes(w))) return true;

        const rank_words = ["best", "top", "most famous", "recommended"];
        const staff_words = ["dentist", "doctor", "dr", "surgeon", "hygienist", "staff", "team", "orthodontist", "periodontist", "endodontist"];
        if (rank_words.some(r => q.includes(r)) && staff_words.some(s => q.includes(s))) return true;

        if (INSTANT_ANSWERS) {
            for (const key in INSTANT_ANSWERS) {
                if (INSTANT_ANSWERS[key].keywords.some(kw => q.includes(kw))) {
                    if (key === "hours_weekday" && ["saturday", "sunday", "weekend"].some(w => q.includes(w))) continue;
                    if (key === "hours_weekday" && ["evening", "night", "late"].some(w => q.includes(w))) continue;
                    return true;
                }
            }
        }
        return false;
    }

    function saveChat() {
        try { sessionStorage.setItem("ranfie_chat_log", JSON.stringify(chatLog)); } catch (e) {}
    }

    function getLimitData() {
        const today = new Date().toISOString().split('T')[0];
        let data = {};
        try { data = JSON.parse(localStorage.getItem("ranfie_limit_data") || "{}"); } catch (e) {}
        if (data.date !== today) data = { date: today, count: 0 };
        return data;
    }

    function checkLimits() {
        const data = getLimitData();
        if (data.count >= MAX_DAILY_LIMIT) {
            input.disabled = true;
            sendBtn.disabled = true;
            input.placeholder = "Limit reached — please call the clinic.";
            return false;
        }
        return true;
    }

    function incrementLimits() {
        const data = getLimitData();
        data.count = (data.count || 0) + 1;
        try { localStorage.setItem("ranfie_limit_data", JSON.stringify(data)); } catch (e) {}
        return checkLimits();
    }

    function renderMessage(role, text, time) {
        if (role === 'system') {
            const row = document.createElement('div');
            row.className = 'lr-system-msg-row';
            row.innerHTML = `<div class="lr-system-msg">${text}</div>`;
            messages.appendChild(row);
            scrollToBottom();
            return row;
        }
        const row = document.createElement('div');
        row.className = `lr-msg-row ${role === 'user' ? 'user' : 'bot'}`;
        const avatar = role === 'user' ? '' : botAvatarHtml;
        row.innerHTML = avatar + `<div class="lr-msg ${role}"><div class="lr-msg-text">${formatText(text)}</div><div class="lr-timestamp">${time}</div></div>`;
        messages.appendChild(row);
        scrollToBottom();
        return row;
    }

    function renderQuickActions() {
        if (!QUICK_ACTIONS.length) return;
        const chipsRow = document.createElement('div');
        chipsRow.className = 'lr-quick-actions';
        chipsRow.id = 'lr-initial-chips';
        QUICK_ACTIONS.forEach((action) => {
            const chip = document.createElement('button');
            chip.className = 'lr-action-chip';
            chip.textContent = action;
            chip.onclick = () => handleQuickAction(action);
            chipsRow.appendChild(chip);
        });
        messages.appendChild(chipsRow);
        scrollToBottom();
    }

    function renderGreeting() {
        const t = getTime();
        chatLog.push({ role: 'assistant', content: WELCOME_MESSAGE, time: t });
        saveChat();
        renderMessage('bot', WELCOME_MESSAGE, t);
        renderQuickActions();
    }

    function removeInitialChips() {
        const existing = document.getElementById('lr-initial-chips');
        if (existing) existing.remove();
    }

    function handleQuickAction(action) {
        if (!checkLimits()) {
            removeInitialChips();
            renderMessage('bot', LIMIT_MESSAGE, getTime());
            return;
        }
        removeInitialChips();
        incrementLimits();

        const lower = action.toLowerCase();
        let instantResponse = null;

        if (INSTANT_ANSWERS && Object.keys(INSTANT_ANSWERS).length > 0) {
            for (const key in INSTANT_ANSWERS) {
                const data = INSTANT_ANSWERS[key];
                if (data.keywords.some(kw => lower.includes(kw))) {
                    instantResponse = data.response;
                    break;
                }
            }
        }

        const tUser = getTime();
        renderMessage('user', action, tUser);
        chatLog.push({ role: 'user', content: action, time: tUser });
        saveChat();

        const tBot = getTime();
        const botText = instantResponse || "I don't have that information. Please contact the clinic directly.";
        renderMessage('bot', botText, tBot);
        chatLog.push({ role: 'assistant', content: botText, time: tBot });
        saveChat();
    }

    // --- Chat open/close ---
    function openChat() {
        isOpen = true;
        win.classList.add('lr-open');
        btn.innerHTML = iconClose;
    }
    function closeChat() {
        isOpen = false;
        win.classList.remove('lr-open');
        btn.innerHTML = iconChat;
        if (document.activeElement === input) input.blur();
    }

    btn.onclick = (e) => { e.stopPropagation(); isOpen ? closeChat() : openChat(); };
    closeBtn.onclick = closeChat;
    document.addEventListener('click', (e) => {
        if (isOpen && !win.contains(e.target) && !btn.contains(e.target)) closeChat();
    });
    win.addEventListener('click', (e) => e.stopPropagation());

    // --- Input ---
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { 
            e.preventDefault(); 
            sendMessage(); 
        }
    });
    sendBtn.onclick = sendMessage;

    // --- Streaming send ---
    async function sendMessage() {
        const text = input.value.trim();
        if (!text) return;

        if (!checkLimits()) {
            renderMessage('bot', LIMIT_MESSAGE, getTime());
            return;
        }

        incrementLimits();
        removeInitialChips();
        userScrolledUp = false; 

        const isFast = isFastPath(text); 
        const startTime = Date.now();

        const tUser = getTime();
        renderMessage('user', text, tUser);
        chatLog.push({ role: 'user', content: text, time: tUser });
        saveChat();

        input.value = ""; 
        input.disabled = true;
        sendBtn.disabled = true;

        const botRow = document.createElement('div');
        botRow.className = 'lr-msg-row bot';
        botRow.innerHTML = botAvatarHtml + `<div class="lr-msg bot"><div class="lr-typing-indicator"><span></span><span></span><span></span></div></div>`;
        messages.appendChild(botRow);
        scrollToBottom();

        const botDiv = botRow.querySelector('.lr-msg');
        let accumulatedText = "";

        try {
            const res = await _authedFetch(API_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message: text })
            });

            if (!res.ok) throw new Error("HTTP " + res.status);

            const reader = res.body.getReader();
            const decoder = new TextDecoder("utf-8");
            let buffer = "";

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });
                const parts = buffer.split("\n\n");
                buffer = parts.pop();

                for (const part of parts) {
                    if (!part.startsWith("data: ")) continue;
                    const dataString = part.slice(6).trim();
                    if (!dataString) continue;

                    let event;
                    try { event = JSON.parse(dataString); } catch (err) { continue; }

                    if (event.type === "sources") continue; 

                    if (event.type === "token") {
                        accumulatedText += event.data;
                    }
                }
            }

            const finalText = accumulatedText.trim() === ""
                ? "I don't have that information. Please contact the clinic directly."
                : accumulatedText;

            // Delay for standard AI answers
            if (!isFast) {
                const elapsed = Date.now() - startTime;
                if (elapsed < 3000) {
                    await new Promise(resolve => setTimeout(resolve, 3000 - elapsed));
                }
            }

            const tBot = getTime();
            
            // --- THE SCROLL FIX ---
            // Capture current scroll position BEFORE injecting the text
            // This stops the browser from auto-scrolling to the bottom when the height expands.
            const prevScrollPos = messages.scrollTop;

            // Pop the text in
            botDiv.innerHTML = `<div class="lr-msg-text">${formatText(finalText)}</div><div class="lr-timestamp">${tBot}</div>`;
            
            chatLog.push({ role: 'assistant', content: finalText, time: tBot });
            saveChat();

            // Restore the scroll position so the user stays exactly where the 3 dots were
            messages.scrollTop = prevScrollPos;

        } catch (error) {
            console.error("Chat stream error:", error);
            botDiv.innerHTML = '<div class="lr-msg-text" style="color:#dc2626;">Sorry, I am having trouble connecting right now.</div>';
        } finally {
            input.disabled = false;
            sendBtn.disabled = false;
            checkLimits();
        }
    }

    // --- Load chat on start ---
    function loadChat() {
        messages.innerHTML = "";
        const isAgreed = localStorage.getItem("ranfie_agreed") === "true";
        const saved = sessionStorage.getItem("ranfie_chat_log");

        if (!isAgreed) {
            input.disabled = true;
            sendBtn.disabled = true;
            legalContainer.style.display = "block";
            actionButtons.style.display = "none";
            inputArea.style.display = "none";
            return;
        }

        legalContainer.style.display = "none";
        actionButtons.style.display = "flex";
        inputArea.style.display = "flex";
        input.disabled = false;
        sendBtn.disabled = false;

        if (saved) {
            try {
                chatLog = JSON.parse(saved) || [];
            } catch (e) { chatLog = []; }
            chatLog.forEach((msg) => {
                if (msg.role === 'system') return;
                renderMessage(msg.role, msg.content, msg.time);
            });
            checkLimits();
        } else {
            chatLog = [];
            const t = getTime();
            const dateStr = new Date().toLocaleDateString('en-GB');
            const systemMsg = `You agreed to the Terms of Service on ${dateStr}.`;
            chatLog.push({ role: 'system', content: systemMsg, time: t });
            renderMessage('system', systemMsg, t);
            setTimeout(renderGreeting, 250);
            checkLimits();
        }
    }

    // --- Agree handler ---
    document.getElementById('lr-inline-agree-btn').onclick = () => {
        localStorage.setItem("ranfie_agreed", "true");

        legalContainer.style.display = "none";
        actionButtons.style.display = "flex";
        inputArea.style.display = "flex";
        input.disabled = false;
        sendBtn.disabled = false;

        const t = getTime();
        const dateStr = new Date().toLocaleDateString('en-GB');
        const systemMsg = `You agreed to the Terms of Service on ${dateStr}.`;

        messages.innerHTML = "";
        chatLog = [{ role: 'system', content: systemMsg, time: t }];
        renderMessage('system', systemMsg, t);
        setTimeout(renderGreeting, 250);
        checkLimits();
    };

    // --- Reset handler ---
    resetBtn.onclick = () => { confirmModal.style.display = 'flex'; };
    confirmCancel.onclick = () => { confirmModal.style.display = 'none'; };
    confirmModal.addEventListener('click', (e) => { if (e.target === confirmModal) confirmModal.style.display = 'none'; });
    confirmYes.onclick = () => {
        confirmModal.style.display = 'none';
        sessionStorage.removeItem("ranfie_chat_log");
        chatLog = [];
        loadChat();
    };

    // --- Config fetch ---
    fetch(CONFIG_URL)
        .then(res => res.json())
        .then(data => {
            if (data.client_name) {
                CLIENT_NAME = data.client_name;
                document.getElementById('lr-client-name-display').innerText = CLIENT_NAME;
            }
            if (data.quick_actions) QUICK_ACTIONS = data.quick_actions;
            if (data.welcome_message) WELCOME_MESSAGE = data.welcome_message;
            if (data.instant_answers) INSTANT_ANSWERS = data.instant_answers;
            if (data.booking_url) BOOKING_URL = data.booking_url;
            if (data.clinic_phone) CLINIC_PHONE = data.clinic_phone;

            const avatar = document.getElementById('lr-bot-avatar');
            if (avatar && CLIENT_NAME) {
                avatar.textContent = CLIENT_NAME.charAt(0).toUpperCase();
            }

            if (BOOKING_URL) {
                bookBtn.href = BOOKING_URL;
            } else {
                bookBtn.style.display = 'none';
            }
        })
        .catch(err => console.log("Config load failed", err));

    // --- Boot ---
    _fetchSessionToken();
    loadChat();
})();