// Low Tier Widget — Basic UI, Vector Search, No Memory, 50 questions/day.
// Endpoint: https://lite-rag.onrender.com/chat/stream

(function () {
    const _isLocalStatic = window.location.protocol === "file:"
        || !window.location.origin
        || window.location.origin === "null"
        || ((window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost") && window.location.port !== "8000");
    const BASE_URL    = _isLocalStatic ? "http://127.0.0.1:8000" : window.location.origin;
    const API_URL     = BASE_URL + "/chat/stream";
    const CONFIG_URL  = BASE_URL + "/config";
    const SESSION_URL = BASE_URL + "/session";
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
        options = options || {};
        options.headers = options.headers || {};
        options.headers["X-Auth-Token"] = _authToken || "";
        let res;
        try {
            res = await fetch(url, options);
        } catch (e) {
            // Cold start retry if server is just binding
            await new Promise(r => setTimeout(r, 1000));
            if (!_authToken) await _fetchSessionToken();
            options.headers["X-Auth-Token"] = _authToken || "";
            res = await fetch(url, options);
        }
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

    // --- Values from /config (with robust client defaults) ---
    let CLIENT_NAME = "Bright Smile Dental";
    let QUICK_ACTIONS = [
        "Treatment Pricing",
        "Emergency Dentist",
        "Opening Hours"
    ];
    let WELCOME_MESSAGE = "Hi! How can I help you today?";
    let BOOKING_URL = "https://booking.brightsmile.co.uk";
    let PRIVACY_POLICY_URL = "https://ragbyranfie.vercel.app/privacy";
    const NOTICE_STORAGE_KEY = "ranfie_notice_seen_v2";
    let CLINIC_PHONE = "0161 234 5678";
    let CLINIC_EMAIL = "hello@brightsmile.co.uk";
    let CLINIC_ADDRESS = "42 King Street, Manchester M2 4LQ";
    let INSTANT_ANSWERS = {
        "location": {
            "keywords": ["where are you", "where is the clinic", "where is the practice", "clinic address", "address", "postcode", "find you"],
            "response": "Our clinic is located at 42 King Street, Manchester M2 4LQ."
        },
        "phone": {
            "keywords": ["phone number", "contact number", "call you", "phone", "telephone"],
            "response": "You can call us on 0161 234 5678."
        },
        "email": {
            "keywords": ["email", "mail you", "contact email"],
            "response": "You can email us at hello@brightsmile.co.uk."
        },
        "booking_link": {
            "keywords": ["booking link", "book online", "how to book", "booking url", "booking", "book appointment"],
            "response": "Here is the booking link: [Book online](https://booking.brightsmile.co.uk)"
        },
        "broad_pricing": {
            "keywords": ["treatment pricing", "price list", "all prices"],
            "response": "We offer a range of treatments. Here are some popular options:\n- Dental Check-up: £75\n- Invisalign: from £1800\n- Dental Implants: £3200\n- Teeth Whitening: £425\n\nWould you like the price for a specific treatment? I have the full fee guide."
        },
        "emergency_info": {
            "keywords": ["emergency dentist", "emergency"],
            "response": "This sounds like a dental emergency. If you have trouble swallowing, breathing, severe swelling, or a knocked-out tooth, call 999 or go to A&E immediately. Otherwise, call the clinic at 0161 234 5678."
        },
        "hours_weekend": {
            "keywords": ["saturday", "sunday", "weekend"],
            "response": "We are open on Saturdays from 9:00 am to 1:00 pm. We are closed on Sundays. For out-of-hours emergencies, please call NHS 111."
        },
        "hours_evening": {
            "keywords": ["evening", "night", "late"],
            "response": "We normally close at 5:30 pm, but we offer late evening appointments on Wednesdays until 7:00 pm."
        },
        "hours_weekday": {
            "keywords": ["opening hours", "opening times", "open hours", "what time are you open", "when are you open", "hours", "monday", "tuesday", "wednesday", "thursday", "friday"],
            "response": "Yes, we are open Monday to Friday from 8:30 am to 5:30 pm, with late evening hours on Wednesdays until 7:00 pm. Saturdays 9:00 am to 1:00 pm."
        }
    };

    // --- State ---
    let chatLog = [];
    let isOpen = false;
    let userScrolledUp = false; 

    // --- Icons ---
    const iconChat = `<svg viewBox="0 0 24 24" fill="currentColor" style="width:22px; height:22px;"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/></svg>`;
    const iconClose = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" style="width:18px; height:18px; display:block;"><path d="M18 6L6 18M6 6l12 12"/></svg>`;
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
            background: #ffffff; border-top: 1px solid ${BORDER_COLOR}; padding: 24px 20px 18px 20px; display: none;
            flex-direction: column; justify-content: center; flex: 1;
            overflow-y: auto; min-height: 0;
        }
        .lr-legal-title { font-size: 16px; font-weight: 600; margin-bottom: 10px; color: #111827; letter-spacing: -0.01em; }
        .lr-legal-badge {
            display: block; width: 100%; box-sizing: border-box;
            background: #f8fafc; color: #64748b; border: 1px solid #e2e8f0;
            padding: 6px 10px; border-radius: 8px;
            font-size: 11.5px; font-weight: 500;
            margin-bottom: 14px; text-align: left;
        }
        .lr-legal-text { font-size: 13.5px; color: #4b5563; margin-bottom: 20px; line-height: 1.55; }
        #lr-inline-agree-btn {
            background: ${PRIMARY_COLOR}; color: white; border: none; padding: 12px 16px;
            border-radius: 10px; font-weight: 600; font-size: 14px; cursor: pointer; width: 100%;
            transition: filter 0.15s ease;
        }
        #lr-inline-agree-btn:hover { filter: brightness(1.08); }
        .lr-legal-links {
            margin-top: 10px; text-align: center; font-size: 12px;
        }
        .lr-privacy-link {
            display: inline-block; padding: 6px 10px;
            color: #6b7280; text-decoration: underline; text-underline-offset: 2px;
            transition: color 0.15s ease;
        }
        .lr-privacy-link:hover { color: #374151; }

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
            text-align: center; font-size: 10.5px; color: #6b7280;
            padding: 9px 10px; background: #f9fafb;
            border-top: 1px solid ${BORDER_COLOR}; line-height: 1.4;
            letter-spacing: 0.01em;
        }
        #lr-branding strong { color: #374151; font-weight: 600; }

        @media (max-width: 480px) {
            #lr-chat-window {
                width: calc(100vw - 24px); right: 12px; bottom: 74px;
                height: calc(100dvh - 90px); max-height: none;
            }
            #lr-chat-btn { width: 48px; height: 48px; bottom: 14px; right: 14px; }
            .lr-msg { max-width: 88%; }
            #lr-input { font-size: 16px; }
            #lr-legal-container { padding: 14px; }
            .lr-legal-badge { margin-bottom: 10px; }
            .lr-legal-text { font-size: 12.5px; line-height: 1.45; margin-bottom: 12px; }
            #lr-inline-agree-btn { padding: 11px; }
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
            </div>

            <div id="lr-messages"></div>

            <div id="lr-legal-container">
                <div class="lr-legal-title">Before we start</div>
                <div class="lr-legal-badge">Powered by RanFie</div>
                <div class="lr-legal-text">
                    AI assistant, not medical advice. Please don't share personal or health details. Emergency? Call 999.
                </div>
                <button id="lr-inline-agree-btn">Start chat</button>
                <div class="lr-legal-links">
                    <a id="lr-privacy-link" class="lr-privacy-link" href="${PRIVACY_POLICY_URL}" target="_blank" rel="noopener noreferrer">Privacy Policy</a>
                </div>
            </div>

            <div id="lr-action-buttons" style="display:none;">
                <a id="lr-book-btn" href="#" target="_blank" class="lr-action-btn">Book Appointment</a>
            </div>

            <div id="lr-input-area">
                <input type="text" id="lr-input" placeholder="Type your message..." autocomplete="off" />
                <button id="lr-send" aria-label="Send">${iconSend}</button>
            </div>

            <div id="lr-branding">
                AI assistant · Confirm prices with clinic · Emergency? 999
            </div>
        </div>
    `;
    document.body.appendChild(container);

    // --- Element refs ---
    const btn = document.getElementById('lr-chat-btn');
    const win = document.getElementById('lr-chat-window');
    const input = document.getElementById('lr-input');
    const sendBtn = document.getElementById('lr-send');
    const messages = document.getElementById('lr-messages');
    const legalContainer = document.getElementById('lr-legal-container');
    const actionButtons = document.getElementById('lr-action-buttons');
    const inputArea = document.getElementById('lr-input-area');
    const bookBtn = document.getElementById('lr-book-btn');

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
        if (!QUICK_ACTIONS || !QUICK_ACTIONS.length) return;
        const existing = document.getElementById('lr-initial-chips');
        if (existing) existing.remove();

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
        renderMessage('bot', WELCOME_MESSAGE, t);
        renderQuickActions();
    }

    function removeInitialChips() {
        const existing = document.getElementById('lr-initial-chips');
        if (existing) existing.remove();
    }

    function findInstantAnswer(query) {
        if (!INSTANT_ANSWERS || Object.keys(INSTANT_ANSWERS).length === 0) return null;
        const lower = query.toLowerCase().trim();

        // Exact matches for standard quick action labels
        if (lower === "book appointment" || lower === "book online" || lower === "booking") {
            return INSTANT_ANSWERS["booking_link"] ? INSTANT_ANSWERS["booking_link"].response : `Here is the booking link: [Book online](${BOOKING_URL})`;
        }
        if (lower === "treatment pricing" || lower === "pricing" || lower === "prices") {
            return INSTANT_ANSWERS["broad_pricing"] ? INSTANT_ANSWERS["broad_pricing"].response : null;
        }
        if (lower === "emergency dentist" || lower === "emergency") {
            return INSTANT_ANSWERS["emergency_info"] ? INSTANT_ANSWERS["emergency_info"].response : null;
        }
        if (lower === "opening hours" || lower === "opening times" || lower === "hours") {
            return INSTANT_ANSWERS["hours_weekday"] ? INSTANT_ANSWERS["hours_weekday"].response : null;
        }

        // Keyword lookup across instant answers
        for (const key in INSTANT_ANSWERS) {
            const data = INSTANT_ANSWERS[key];
            if (!data || !data.keywords) continue;

            const matched = data.keywords.some(kw => {
                const k = kw.toLowerCase().trim();
                return lower === k || lower.includes(k) || k.includes(lower);
            });

            if (matched) {
                if (key === "hours_weekday" && (lower.includes("saturday") || lower.includes("sunday") || lower.includes("weekend"))) {
                    continue;
                }
                if (key === "hours_weekday" && (lower.includes("evening") || lower.includes("night") || lower.includes("late"))) {
                    continue;
                }
                return data.response;
            }
        }
        return null;
    }

    function handleQuickAction(action) {
        removeInitialChips();

        const instantResponse = findInstantAnswer(action);

        const tUser = getTime();
        renderMessage('user', action, tUser);
        chatLog.push({ role: 'user', content: action, time: tUser });

        const tBot = getTime();
        const botText = instantResponse || "I don't have that information. Please contact the clinic directly.";
        renderMessage('bot', botText, tBot);
        chatLog.push({ role: 'assistant', content: botText, time: tBot });
    }

    // --- History & overlay stack (mobile Back button support) ---
    const WIDGET_STATE_KEY = "__lrWidgetLayer";
    const WIDGET_ID_KEY = "__lrWidgetEntryId";
    const WIDGET_SESSION_ID = Math.random().toString(36).slice(2);
    let nextHistoryEntryId = 1;
    const layerStack = [];

    function isPlainObject(val) {
        return val !== null && typeof val === "object" && !Array.isArray(val);
    }

    function pushLayerHistory(type, closeFn) {
        const entryId = `${WIDGET_SESSION_ID}:${nextHistoryEntryId++}`;
        layerStack.push({ id: entryId, type, close: closeFn });

        const baseState = isPlainObject(window.history.state) ? window.history.state : {};
        const hasStaleEntry = typeof baseState[WIDGET_ID_KEY] === "string"
            && !baseState[WIDGET_ID_KEY].startsWith(WIDGET_SESSION_ID + ":")
            && layerStack.length === 1;

        const nextState = Object.assign({}, baseState, {
            [WIDGET_STATE_KEY]: type,
            [WIDGET_ID_KEY]: entryId
        });

        try {
            if (hasStaleEntry) {
                window.history.replaceState(nextState, "");
            } else {
                window.history.pushState(nextState, "");
            }
        } catch (e) {
            // Ignore if History API is restricted
        }
        return entryId;
    }

    function popLayersFromUI(count) {
        if (count <= 0) return;
        const currentId = isPlainObject(window.history.state) ? window.history.state[WIDGET_ID_KEY] : null;
        if (typeof currentId === "string" && currentId.startsWith(WIDGET_SESSION_ID + ":")) {
            try {
                window.history.go(-count);
            } catch (e) {
                // Ignore if History API is restricted
            }
        }
    }

    window.addEventListener("popstate", (e) => {
        if (layerStack.length === 0) return;

        const currentStateId = isPlainObject(e.state) ? e.state[WIDGET_ID_KEY] : null;
        const topLayer = layerStack[layerStack.length - 1];

        if (currentStateId !== topLayer.id) {
            layerStack.pop();
            topLayer.close({ fromPopState: true });
        }
    });

    // --- Chat open/close ---
    function openChat() {
        if (isOpen) return;
        isOpen = true;
        win.classList.add('lr-open');
        btn.innerHTML = iconClose;
        pushLayerHistory('chat', closeChat);
    }
    function closeChat(opts) {
        if (!isOpen) return;
        const fromPopState = Boolean(opts && opts.fromPopState);
        let poppedCount = 0;

        if (!fromPopState) {
            while (layerStack.length > 0) {
                const layer = layerStack.pop();
                poppedCount++;
                if (layer.type !== 'chat') {
                    layer.close({ fromPopState: true });
                } else {
                    break;
                }
            }
        }

        isOpen = false;
        win.classList.remove('lr-open');
        btn.innerHTML = iconChat;
        if (document.activeElement === input) input.blur();

        if (!fromPopState) {
            popLayersFromUI(poppedCount);
        }
    }

    btn.onclick = (e) => { e.stopPropagation(); isOpen ? closeChat() : openChat(); };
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

        removeInitialChips();
        userScrolledUp = false; 

        const tUser = getTime();
        renderMessage('user', text, tUser);
        chatLog.push({ role: 'user', content: text, time: tUser });

        input.value = ""; 

        // Auto-answer fast path: immediate response, NO LLM CALL
        const instantResponse = findInstantAnswer(text);
        if (instantResponse) {
            const tBot = getTime();
            renderMessage('bot', instantResponse, tBot);
            chatLog.push({ role: 'assistant', content: instantResponse, time: tBot });
            return;
        }

        if (!checkLimits()) {
            renderMessage('bot', LIMIT_MESSAGE, getTime());
            return;
        }

        incrementLimits();
        input.disabled = true;
        sendBtn.disabled = true;

        const botRow = document.createElement('div');
        botRow.className = 'lr-msg-row bot';
        botRow.innerHTML = botAvatarHtml + `<div class="lr-msg bot"><div class="lr-typing-indicator"><span></span><span></span><span></span></div></div>`;
        messages.appendChild(botRow);
        scrollToBottom();

        const botDiv = botRow.querySelector('.lr-msg');
        let accumulatedText = "";

        // If response takes longer than 1.5s before first token/status, show friendly indicator
        let readyTimer = setTimeout(() => {
            if (!accumulatedText) {
                botDiv.innerHTML = `<div class="lr-msg-text" style="color:#6b7280; font-style:italic; margin-bottom:6px;">Getting ready, one moment...</div><div class="lr-typing-indicator"><span></span><span></span><span></span></div>`;
                scrollToBottom();
            }
        }, 1500);

        try {
            const res = await _authedFetch(API_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message: text })
            });

            if (!res.ok) {
                if (res.status === 429) {
                    throw new Error("RATE_LIMIT");
                }
                if (res.status === 403) {
                    throw new Error("NOT_ALLOWED");
                }
                throw new Error("REQUEST_FAILED");
            }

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

                    if (event.type === "status") {
                        clearTimeout(readyTimer);
                        botDiv.innerHTML = `<div class="lr-msg-text" style="color:#6b7280; font-style:italic; margin-bottom:6px;">${formatText(event.data)}</div><div class="lr-typing-indicator"><span></span><span></span><span></span></div>`;
                        scrollToBottom();
                        continue;
                    }

                    if (event.type === "token") {
                        clearTimeout(readyTimer);
                        accumulatedText += event.data;
                    }
                }
            }

            const finalText = accumulatedText.trim() === ""
                ? "I don't have that information. Please contact the clinic directly."
                : accumulatedText;

            const tBot = getTime();
            
            // --- THE SCROLL FIX ---
            // Capture current scroll position BEFORE injecting the text
            // This stops the browser from auto-scrolling to the bottom when the height expands.
            const prevScrollPos = messages.scrollTop;

            // Pop the text in
            botDiv.innerHTML = `<div class="lr-msg-text">${formatText(finalText)}</div><div class="lr-timestamp">${tBot}</div>`;
            
            chatLog.push({ role: 'assistant', content: finalText, time: tBot });

            // Restore the scroll position so the user stays exactly where the 3 dots were
            messages.scrollTop = prevScrollPos;

        } catch (error) {
            let friendlyMsg = "Sorry, something went wrong. Please try again in a moment or contact the clinic directly.";
            if (error && error.message === "RATE_LIMIT") {
                friendlyMsg = "You're sending messages a bit too fast. Please wait a moment and try again.";
            } else if (error && error.message === "NOT_ALLOWED") {
                friendlyMsg = "This chat is not available on this website.";
            }
            botDiv.innerHTML = `<div class="lr-msg-text" style="color:#6b7280;">${friendlyMsg}</div>`;
        } finally {
            clearTimeout(readyTimer);
            input.disabled = false;
            sendBtn.disabled = false;
            checkLimits();
        }
    }

    // --- Load chat on start ---
    function loadChat() {
        messages.innerHTML = "";
        const hasSeenNotice = localStorage.getItem(NOTICE_STORAGE_KEY) === "true";

        if (!hasSeenNotice) {
            input.disabled = true;
            sendBtn.disabled = true;
            messages.style.display = "none";
            legalContainer.style.display = "flex";
            actionButtons.style.display = "none";
            inputArea.style.display = "none";
            return;
        }

        messages.style.display = "flex";
        legalContainer.style.display = "none";
        actionButtons.style.display = "flex";
        inputArea.style.display = "flex";
        input.disabled = false;
        sendBtn.disabled = false;

        chatLog = [];
        setTimeout(renderGreeting, 250);
        checkLimits();
    }

    // --- Start chat handler ---
    document.getElementById('lr-inline-agree-btn').onclick = () => {
        localStorage.setItem(NOTICE_STORAGE_KEY, "true");

        messages.style.display = "flex";
        legalContainer.style.display = "none";
        actionButtons.style.display = "flex";
        inputArea.style.display = "flex";
        input.disabled = false;
        sendBtn.disabled = false;

        messages.innerHTML = "";
        chatLog = [];
        setTimeout(renderGreeting, 250);
        checkLimits();
    };

    // --- Config fetch ---
    function fetchConfig() {
        fetch(CONFIG_URL)
            .then(res => {
                if (!res.ok) {
                if (res.status === 429) {
                    throw new Error("RATE_LIMIT");
                }
                if (res.status === 403) {
                    throw new Error("NOT_ALLOWED");
                }
                throw new Error("REQUEST_FAILED");
            }
                return res.json();
            })
            .then(data => {
                if (data.client_name) {
                    CLIENT_NAME = data.client_name;
                    const nameEl = document.getElementById('lr-client-name-display');
                    if (nameEl) nameEl.innerText = CLIENT_NAME;
                    const avatar = document.getElementById('lr-bot-avatar');
                    if (avatar) avatar.textContent = CLIENT_NAME.charAt(0).toUpperCase();
                }
                if (data.quick_actions && Array.isArray(data.quick_actions)) {
                    QUICK_ACTIONS = data.quick_actions;
                }
                if (data.welcome_message) WELCOME_MESSAGE = data.welcome_message;
                if (data.instant_answers) INSTANT_ANSWERS = data.instant_answers;
                if (data.booking_url) {
                    BOOKING_URL = data.booking_url;
                    if (bookBtn) {
                        bookBtn.href = BOOKING_URL;
                        bookBtn.style.display = 'block';
                    }
                } else if (bookBtn && !BOOKING_URL) {
                    bookBtn.style.display = 'none';
                }
                if (data.clinic_phone) CLINIC_PHONE = data.clinic_phone;
                if (data.privacy_policy_url) {
                    PRIVACY_POLICY_URL = data.privacy_policy_url;
                    document.querySelectorAll('.lr-privacy-link').forEach(link => {
                        link.href = PRIVACY_POLICY_URL;
                    });
                }

                // If greeting is already showing and user hasn't clicked chips yet, refresh or render them
                const existingChips = document.getElementById('lr-initial-chips');
                if (existingChips || (chatLog.length <= 2 && chatLog.some(m => m.role === 'assistant'))) {
                    renderQuickActions();
                }
            })
            .catch(err => console.log("Config load failed (using defaults):", err));
    }

    // --- Boot ---
    if (BOOKING_URL && bookBtn) {
        bookBtn.href = BOOKING_URL;
    }
    fetchConfig();
    _fetchSessionToken();
    loadChat();
})();