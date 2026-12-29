(() => {
  // src/host-bridge.js
  function sanitizePaths(text) {
    if (!text) return "";
    return String(text).replace(/\/Users\/[^/\s"'`]+/g, "/Users/<user>").replace(/\/home\/[^/\s"'`]+/g, "/home/<user>").replace(/[A-Za-z]:\\Users\\[^\\\s"'`]+/g, "C:\\Users\\<user>");
  }
  function extractDomMessages(doc) {
    if (!doc) return [];
    const content = doc.querySelector("[data-conversation-content]") || doc.querySelector("#thread");
    if (!content) return [];
    const rows = [];
    const flowNodes = content.querySelectorAll('[data-chat-flow-kind="user"], [data-chat-flow-kind="steering"], [data-chat-flow-kind="assistant"]');
    if (flowNodes.length) {
      for (const node of flowNodes) {
        if (node.closest('[hidden], [aria-hidden="true"]') || node.dataset.chatGroupPart === "process") continue;
        const text = (node.textContent || "").trim();
        if (!text) continue;
        rows.push({ role: node.dataset.chatFlowKind === "assistant" ? "assistant" : "user", text });
      }
      return rows;
    }
    const article = content.matches("article") ? content : content.querySelector("article");
    if (!article) return rows;
    for (const el of article.children) {
      const text = (el.textContent || "").trim();
      if (!text) continue;
      if (el.matches(".user-message")) rows.push({ role: "user", text });
      else if (rows.at(-1)?.role === "assistant") rows.at(-1).text += "\n\n" + text;
      else rows.push({ role: "assistant", text });
    }
    return rows;
  }
  function messageText(blocks) {
    if (!Array.isArray(blocks)) return "";
    return blocks.map((b) => {
      const type = b?.kind ?? b?.type;
      if (type === "text" && typeof b.text === "string") return b.text;
      if (type === "image") return "[\u56FE\u7247]";
      return "";
    }).filter(Boolean).join("\n\n");
  }
  function extractLegacyMessages(legacy) {
    if (!Array.isArray(legacy?.nodes)) return null;
    const rows = [];
    for (const node of legacy.nodes) {
      if (node.kind === "user" || node.kind === "steering") {
        const text = messageText(node.content);
        if (text.trim()) rows.push({ role: "user", text });
      } else if (node.kind === "assistant") {
        const text = messageText(node.blocks);
        if (text.trim()) rows.push({ role: "assistant", text });
      }
    }
    const partial = legacy.partial;
    const settled = partial?.turn != null && partial.step != null && legacy.nodes.some((node) => node.kind === "assistant" && node.turn === partial.turn && node.step === partial.step);
    if (partial && !settled) {
      const text = messageText(partial.blocks);
      if (text.trim()) rows.push({ role: "assistant", text });
    }
    return rows;
  }
  function blockActivity(block) {
    const kind = block?.kind ?? block?.type;
    if (kind === "reasoning") return "thinking";
    if (kind === "tool-call") return "tool";
    if (kind === "text" || kind === "image") return "working";
    return "busy";
  }
  function selectActivity(chat) {
    if (chat?.legacy) {
      if (chat.legacy.runningCalls?.length) return "tool";
      return blockActivity(chat.legacy.partial?.blocks?.at(-1));
    }
    if (typeof chat?.nodes?.get !== "function") return "busy";
    const turn = chat.timeline?.turnOrder?.at(-1);
    const location = chat.timeline?.turns?.get(turn);
    if (location?.end || location?.status === "closed") return "busy";
    const keys = chat.locations?.getTurn?.(turn) ?? chat.order ?? [];
    let activity = "busy";
    for (const key of keys) {
      const node = chat.nodes.get(key);
      if (!node || node.visibility === "hidden") continue;
      if (node.kind === "tool-call") {
        const phase = node.data?.root?.phase;
        if (phase === "preparing" || phase === "start") return "tool";
      } else if (node.kind === "assistant-step" && node.data?.status === "running") {
        activity = blockActivity(node.data.blocks?.at(-1));
      }
    }
    return activity;
  }
  function extractChatMessages(chat) {
    const legacy = extractLegacyMessages(chat?.legacy);
    if (legacy) return legacy;
    if (!Array.isArray(chat?.order) || typeof chat.nodes?.get !== "function") return [];
    const rows = [];
    for (const key of new Set(chat.order)) {
      const node = chat.nodes.get(key);
      if (!node || node.visibility === "hidden") continue;
      const assistant = node.kind === "assistant-step";
      if (!assistant && node.kind !== "user" && node.kind !== "steering") continue;
      const text = messageText(assistant ? node.data?.blocks : node.data?.content);
      if (text.trim()) rows.push({ role: assistant ? "assistant" : "user", text });
    }
    return rows;
  }
  function createHostBridge(win, options = {}) {
    const doc = win?.document;
    const listeners = /* @__PURE__ */ new Set();
    const transitionListeners = /* @__PURE__ */ new Set();
    let latestChat;
    let inputController = null;
    let state = {
      status: "idle",
      sessionId: null,
      sessionTitle: "",
      ...options.initialState || {}
    };
    function getSnapshot() {
      return { ...state };
    }
    function update(next) {
      const { chat, ...patch } = next;
      const switched = "sessionId" in patch && patch.sessionId !== state.sessionId;
      const prev = switched ? null : state.status;
      if ("chat" in next) latestChat = chat;
      else if (switched) latestChat = null;
      state = { ...state, ...patch };
      if (patch.status && patch.status !== prev) {
        for (const fn of transitionListeners) {
          try {
            fn(prev, patch.status, getSnapshot());
          } catch {
          }
        }
      }
      const snap = getSnapshot();
      for (const fn of listeners) {
        try {
          fn(snap);
        } catch {
        }
      }
    }
    function findComposer() {
      if (!doc) return null;
      return doc.querySelector("[data-composer-input]") || doc.querySelector("textarea#draft") || doc.querySelector("textarea");
    }
    function fillHostDraft(text) {
      const value = String(text ?? "");
      if (!value) return false;
      if (inputController?.insertText && inputController?.captureInsertion) {
        try {
          const span = inputController.captureInsertion();
          if (span && inputController.insertText(value, span)) return true;
        } catch {
        }
      }
      const el = findComposer();
      if (!el) return false;
      if ("value" in el) {
        const next = el.value ? el.value + "\n" + value : value;
        const proto = Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement?.prototype || {}, "value");
        if (proto?.set) proto.set.call(el, next);
        else el.value = next;
        el.dispatchEvent(new win.Event("input", { bubbles: true }));
        el.focus?.();
        return true;
      }
      return false;
    }
    function getConversationMessages() {
      if (!state.sessionId) return [];
      return latestChat === void 0 ? extractDomMessages(doc) : extractChatMessages(latestChat);
    }
    function getLatestAssistantMessage() {
      const msgs = getConversationMessages();
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].role === "assistant") return msgs[i].text;
      }
      return "";
    }
    return {
      getSnapshot,
      update,
      clearChat(sessionId) {
        if (state.sessionId === sessionId) latestChat = null;
      },
      setInputController(c) {
        inputController = c;
      },
      subscribe(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      onTransition(fn) {
        transitionListeners.add(fn);
        return () => transitionListeners.delete(fn);
      },
      fillHostDraft,
      getConversationMessages,
      getLatestAssistantMessage
    };
  }

  // src/prefs.js
  var PREFIX = "dsh-toaster.";
  var cache = /* @__PURE__ */ new WeakMap();
  function createPrefs(win) {
    const memory = /* @__PURE__ */ new Map();
    const listeners = /* @__PURE__ */ new Set();
    function storage() {
      try {
        return win?.localStorage ?? null;
      } catch {
        return null;
      }
    }
    function get(key, fallback = void 0) {
      const full = PREFIX + key;
      const store = storage();
      if (store) {
        try {
          const raw = store.getItem(full);
          if (raw !== null) return JSON.parse(raw);
        } catch {
        }
      }
      return memory.has(full) ? memory.get(full) : fallback;
    }
    function set(key, value) {
      const full = PREFIX + key;
      memory.set(full, value);
      let persisted = false;
      const store = storage();
      if (store) {
        try {
          store.setItem(full, JSON.stringify(value));
          persisted = true;
        } catch {
        }
      }
      for (const fn of listeners) {
        try {
          fn(key, value);
        } catch {
        }
      }
      return persisted;
    }
    function remove(key) {
      const full = PREFIX + key;
      memory.delete(full);
      try {
        storage()?.removeItem(full);
      } catch {
      }
      return true;
    }
    return { get, set, remove, subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    } };
  }
  function getPrefs(win) {
    if (!win || typeof win !== "object") return createPrefs(null);
    if (!cache.has(win)) cache.set(win, createPrefs(win));
    return cache.get(win);
  }

  // src/sound.js
  function synth(win, notes, force = false) {
    if (!win) return false;
    if (!force && getPrefs(win).get("sound", false) !== true) return false;
    const AudioCtx = win.AudioContext || win.webkitAudioContext;
    if (!AudioCtx) return false;
    let ctx;
    try {
      ctx = new AudioCtx();
      if (ctx.state === "suspended") Promise.resolve(ctx.resume()).catch(() => {
      });
      const now = ctx.currentTime;
      let maxEnd = 0;
      for (const n of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = n.type || "sine";
        const t0 = now + (n.start || 0);
        osc.frequency.setValueAtTime(n.freq, t0);
        if (n.freqEnd) osc.frequency.exponentialRampToValueAtTime(n.freqEnd, t0 + n.dur);
        gain.gain.setValueAtTime(1e-4, t0);
        gain.gain.linearRampToValueAtTime(n.vol ?? 0.05, t0 + 4e-3);
        gain.gain.exponentialRampToValueAtTime(1e-4, t0 + n.dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + n.dur + 0.02);
        maxEnd = Math.max(maxEnd, (n.start || 0) + n.dur + 0.05);
      }
      win.setTimeout(() => {
        if (ctx && ctx.state !== "closed") Promise.resolve(ctx.close()).catch(() => {
        });
      }, Math.ceil(maxEnd * 1e3) + 60);
      return true;
    } catch {
      if (ctx && ctx.state !== "closed") Promise.resolve(ctx.close()).catch(() => {
      });
      return false;
    }
  }
  var toasterSound = {
    lever(win) {
      return synth(win, [
        { freq: 240, freqEnd: 95, dur: 0.055, type: "triangle", vol: 0.05 },
        { freq: 620, freqEnd: 380, dur: 0.025, type: "square", vol: 0.025, start: 0.03 }
      ]);
    },
    pop(win, force = false) {
      return synth(win, [
        { freq: 190, freqEnd: 520, dur: 0.06, type: "triangle", vol: 0.055, start: 0 },
        { freq: 1760, dur: 0.42, type: "sine", vol: 0.055, start: 0.045 },
        { freq: 2637, dur: 0.32, type: "sine", vol: 0.03, start: 0.045 }
      ], force);
    },
    waiting(win) {
      return synth(win, [
        { freq: 880, dur: 0.09, type: "triangle", vol: 0.04, start: 0 },
        { freq: 1174, dur: 0.14, type: "triangle", vol: 0.045, start: 0.11 }
      ]);
    },
    burnt(win) {
      return synth(win, [
        { freq: 185, freqEnd: 115, dur: 0.22, type: "sawtooth", vol: 0.045, start: 0 },
        { freq: 130, freqEnd: 82, dur: 0.28, type: "sawtooth", vol: 0.045, start: 0.2 }
      ]);
    },
    click(win) {
      return synth(win, [{ freq: 1400, freqEnd: 750, dur: 0.02, type: "square", vol: 0.025 }]);
    }
  };

  // src/tray.js
  var TRAY_KEY = "tray.v1";
  var MAX_SLICES = 30;
  var DIAL_MINUTES = { 1: 5, 2: 10, 3: 15, 4: 25, 5: 45 };
  function formatClock(sec) {
    const s = Math.max(0, Math.floor(sec));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }
  function formatTrayMarkdown(slices, { sanitize = true } = {}) {
    if (!Array.isArray(slices) || !slices.length) return "";
    const clean = (t) => sanitize ? sanitizePaths(t) : String(t || "");
    const badge = (kind) => kind === "burnt" ? "\u7126\u70AD\u5410\u53F8 (Error)" : kind === "buttered" ? "\u9EC4\u6CB9\u5410\u53F8 (Starred)" : "\u91D1\u9EC4\u5410\u53F8";
    return [
      "# DSH Toaster \u5410\u53F8\u88C5\u76D8\u5408\u96C6",
      "",
      ...slices.flatMap((s, i) => [
        `## ${i + 1}. [${badge(s.kind)}] ${clean(s.title || "\u672A\u547D\u540D\u4F1A\u8BDD")}`,
        `> ${new Date(s.createdAt).toLocaleString()}`,
        "",
        clean(s.text),
        ""
      ])
    ].join("\n").trim();
  }
  function createToastTray(win) {
    const prefs = getPrefs(win);
    const listeners = /* @__PURE__ */ new Set();
    function load() {
      const raw = prefs.get(TRAY_KEY);
      return Array.isArray(raw) ? raw.slice(0, MAX_SLICES) : [];
    }
    let slices = load();
    function save() {
      prefs.set(TRAY_KEY, slices);
      const snap = getSlices();
      for (const fn of listeners) {
        try {
          fn(snap);
        } catch {
        }
      }
    }
    function getSlices() {
      return slices.map((s) => ({ ...s }));
    }
    function addSlice({ title, text, kind = "golden" }) {
      const body = String(text || "").trim();
      if (!body) return null;
      const slice = {
        id: "sl_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5),
        title: String(title || "DSH \u5BF9\u8BDD").trim(),
        text: body.slice(0, 4e3),
        kind,
        // 'golden' | 'buttered' | 'burnt'
        createdAt: Date.now()
      };
      slices.unshift(slice);
      slices = slices.slice(0, MAX_SLICES);
      save();
      return slice;
    }
    function toggleButter(id) {
      const item = slices.find((s) => s.id === id);
      if (!item || item.kind === "burnt") return false;
      item.kind = item.kind === "buttered" ? "golden" : "buttered";
      save();
      return true;
    }
    function removeSlice(id) {
      const before = slices.length;
      slices = slices.filter((s) => s.id !== id);
      if (slices.length !== before) save();
      return slices.length !== before;
    }
    function clear() {
      slices = [];
      save();
    }
    return {
      getSlices,
      addSlice,
      toggleButter,
      removeSlice,
      clear,
      subscribe(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
      }
    };
  }
  function createRoastTimer(win, onDone) {
    const listeners = /* @__PURE__ */ new Set();
    let interval = null;
    let state = {
      dial: 4,
      // default 25m
      running: false,
      remaining: DIAL_MINUTES[4] * 60,
      total: DIAL_MINUTES[4] * 60
    };
    function emit() {
      const snap = { ...state };
      for (const fn of listeners) {
        try {
          fn(snap);
        } catch {
        }
      }
    }
    function stop() {
      if (interval) {
        win.clearInterval(interval);
        interval = null;
      }
    }
    function setDial(level) {
      const n = Math.max(1, Math.min(5, Math.round(Number(level) || 4)));
      state.dial = n;
      if (!state.running) {
        state.total = DIAL_MINUTES[n] * 60;
        state.remaining = state.total;
      }
      emit();
    }
    function start() {
      stop();
      state.total = DIAL_MINUTES[state.dial] * 60;
      state.remaining = state.total;
      state.running = true;
      interval = win.setInterval(() => {
        state.remaining = Math.max(0, state.remaining - 1);
        if (state.remaining <= 0) {
          stop();
          state.running = false;
          emit();
          onDone?.(state.dial);
          return;
        }
        emit();
      }, 1e3);
      emit();
    }
    function cancel() {
      stop();
      state.running = false;
      state.remaining = DIAL_MINUTES[state.dial] * 60;
      state.total = state.remaining;
      emit();
    }
    return {
      getSnapshot: () => ({ ...state }),
      setDial,
      start,
      cancel,
      subscribe(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      destroy() {
        stop();
        listeners.clear();
      }
    };
  }

  // src/toaster.js
  var SKINS = [
    { id: "chrome", label: "Chrome '58" },
    { id: "mint", label: "Mint Diner" },
    { id: "afterdark", label: "After Dark" }
  ];
  function flyingToasterSvg() {
    return `<svg viewBox="0 0 36 28" width="44" height="34" shape-rendering="crispEdges" aria-hidden="true">
    <g class="tst-wing-l"><path fill="#f8fafc" stroke="#18181b" stroke-width="1.2" d="M10 10L2 5v4l5 3-5 1v3l8-1z"/></g>
    <g class="tst-wing-r"><path fill="#f8fafc" stroke="#18181b" stroke-width="1.2" d="M26 10l8-5v4l-5 3 5 1v3l-8-1z"/></g>
    <rect x="13" y="4" width="10" height="6" rx="2" fill="#e6a23c" stroke="#18181b" stroke-width="1.2"/>
    <rect x="10" y="9" width="16" height="12" rx="3" fill="#d4d4d8" stroke="#18181b" stroke-width="1.4"/>
    <rect x="12" y="11" width="4" height="8" rx="1" fill="#ffffff" opacity="0.65"/>
    <rect x="9" y="20" width="18" height="3" rx="1" fill="#27272a"/>
  </svg>`;
  }
  function mountToaster(win, bridge, cssText) {
    const doc = win.document;
    const prefs = getPrefs(win);
    const host = doc.createElement("div");
    host.id = "dsh-toaster-host";
    host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147482900;";
    const shadow = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
    const styleEl = doc.createElement("style");
    styleEl.textContent = cssText || "";
    shadow.append(styleEl);
    const stage = doc.createElement("div");
    stage.className = "tst-stage";
    shadow.append(stage);
    doc.body.append(host);
    let skin = prefs.get("skin", "chrome");
    if (!SKINS.some((s) => s.id === skin)) skin = "chrome";
    let soundOn = prefs.get("sound", false) === true;
    let trayOpen = false;
    let flyingOn = false;
    let roastState = "idle";
    let bubbleTimer = null;
    const tray = createToastTray(win);
    const timer = createRoastTimer(win, (dial) => {
      setRoastState("popped");
      toasterSound.pop(win, false);
      showBubble(`\u53EE\uFF01${DIAL_MINUTES[dial]} \u5206\u949F\u4E13\u6CE8\u5410\u53F8\u51FA\u7089\uFF0C\u4F11\u606F\u4E00\u4E0B\uFF01`, "popped");
    });
    const skyEl = doc.createElement("div");
    skyEl.className = "tst-sky";
    skyEl.hidden = true;
    for (let i = 0; i < 6; i++) {
      const flyer = doc.createElement("div");
      flyer.className = "tst-flyer";
      flyer.style.setProperty("--i", String(i));
      flyer.innerHTML = flyingToasterSvg();
      skyEl.append(flyer);
    }
    stage.append(skyEl);
    const wrap = doc.createElement("div");
    wrap.className = "tst-wrap";
    const savedPos = prefs.get("pos");
    if (savedPos && Number.isFinite(savedPos.x) && Number.isFinite(savedPos.y)) {
      wrap.style.left = `${savedPos.x}px`;
      wrap.style.top = `${savedPos.y}px`;
    } else {
      wrap.style.right = "24px";
      wrap.style.bottom = "24px";
    }
    wrap.innerHTML = `
    <div class="tst-bubble" data-bubble hidden>
      <div class="tst-bubble-text" data-bubble-text></div>
      <div class="tst-bubble-acts">
        <button type="button" class="tst-btn-xs" data-bact="butter">\u{1F9C8} \u6D82\u9EC4\u6CB9\u6536\u85CF</button>
        <button type="button" class="tst-btn-xs" data-bact="close">\xD7</button>
      </div>
    </div>

    <section class="tst-tray-panel" data-tray hidden role="dialog" aria-label="DSH Toaster \u5410\u53F8\u6258\u76D8">
      <header class="tst-tray-head">
        <strong>\u{1F35E} DSH Toaster</strong>
        <div class="tst-tray-tools">
          <button type="button" class="tst-btn-xs" data-act="skin" title="\u5207\u6362\u673A\u8EAB\u6D82\u88C5">\u6D82\u88C5</button>
          <button type="button" class="tst-btn-xs" data-act="fly" title="After Dark \u98DE\u7FD4\u5410\u53F8\u673A\u5F69\u86CB">\u653E\u98DE</button>
          <button type="button" class="tst-btn-xs" data-act="sound" data-sound-btn title="\u63D0\u793A\u97F3\u5F00\u5173">\u{1F507}</button>
          <button type="button" class="tst-btn-xs" data-act="close-tray" aria-label="\u6536\u8D77\u6258\u76D8">\xD7</button>
        </div>
      </header>

      <div class="tst-dial-box">
        <div class="tst-dial-row">
          <span class="tst-dial-label">\u70D8\u70E4\u6863\u4F4D\uFF08\u4E13\u6CE8\u8BA1\u65F6\uFF09</span>
          <strong class="tst-dial-clock" data-clock>25:00</strong>
        </div>
        <div class="tst-dial-levels" data-levels>
          <button type="button" class="tst-dial-btn" data-dial="1">1\xB75m</button>
          <button type="button" class="tst-dial-btn" data-dial="2">2\xB710m</button>
          <button type="button" class="tst-dial-btn" data-dial="3">3\xB715m</button>
          <button type="button" class="tst-dial-btn" data-dial="4">4\xB725m</button>
          <button type="button" class="tst-dial-btn" data-dial="5">5\xB745m</button>
        </div>
        <div class="tst-dial-actions">
          <button type="button" class="tst-btn" data-act="toggle-roast" data-roast-btn>\u6309\u6746\u5F00\u70E4</button>
          <button type="button" class="tst-btn" data-act="ding">\u8BD5\u542C\u53EE!</button>
          <button type="button" class="tst-btn" data-act="butter-now">\u{1F9C8} \u6536\u85CF\u6700\u65B0\u56DE\u590D</button>
        </div>
      </div>

      <div class="tst-tray-bar">
        <span>\u5410\u53F8\u6258\u76D8 (<span data-count>0</span>)</span>
        <div class="tst-tray-bar-acts">
          <button type="button" class="tst-btn-xs" data-act="copy-md">\u88C5\u76D8\u590D\u5236 MD</button>
          <button type="button" class="tst-btn-xs" data-act="dl-md">\u4E0B\u8F7D .md</button>
        </div>
      </div>
      <div class="tst-slice-list" data-slices></div>
    </section>

    <div class="tst-machine" data-machine role="button" tabindex="0" aria-label="\u6253\u5F00 DSH \u5410\u53F8\u673A\u6258\u76D8">
      <div class="tst-smoke" aria-hidden="true"><span></span><span></span><span></span></div>
      <svg class="tst-art" viewBox="0 0 64 56" width="84" height="74" shape-rendering="crispEdges" aria-hidden="true">
        <!-- Left Wing (shown in After Dark skin or idle hover) -->
        <g class="tst-art-wing-l">
          <path fill="#18181b" d="M13 26h4v12h-5v-1H9v-2H6v-2H4v-3H2v-4h3v1h3v1h3v2h2z"/>
          <path fill="#f8fafc" d="M14 28h2v8h-4v-1H9v-2H7v-2H5v-2H4v-2h2v1h3v1h3v1h2z"/>
          <path fill="#cbd5e1" d="M10 34h6v2h-4v-1h-2zM7 31h5v1H7z"/>
        </g>
        <!-- Right Wing -->
        <g class="tst-art-wing-r">
          <path fill="#18181b" d="M51 26h-4v12h5v-1h3v-2h3v-2h2v-3h2v-4h-3v1h-3v1h-3v2h-2z"/>
          <path fill="#f8fafc" d="M50 28h-2v8h4v-1h3v-2h2v-2h2v-2h1v-2h-2v1h-3v1h-3v1h-2z"/>
          <path fill="#cbd5e1" d="M48 34h6v1h-2v1h-4zM52 31h5v1h-5z"/>
        </g>

        <!-- Sparkles (on popped) -->
        <g class="tst-art-sparkles">
          <path fill="#fbbf24" d="M18 4h2v2h-2zM17 5h4v1h-4zM45 6h2v2h-2zM44 7h4v1h-4zM32 1h1v3h-1zM31 2h3v1h-3z"/>
        </g>

        <!-- Toast Slices Group (moves up/down cleanly inside slot clip) -->
        <defs>
          <clipPath id="tst-slot-clip">
            <rect x="14" y="0" width="36" height="27"/>
          </clipPath>
        </defs>
        <g clip-path="url(#tst-slot-clip)">
          <!-- Back Toast Slice -->
          <g class="tst-art-slice is-back">
            <path class="tst-crust" d="M27 7h12v1h2v2h1v4h-1v11H26V14h-1v-4h1V8h1z"/>
            <path class="tst-crumb" d="M28 9h10v1h2v3h-1v11H28V13h-1v-3h1z"/>
          </g>
          <!-- Front Toast Slice -->
          <g class="tst-art-slice is-front">
            <path class="tst-crust" d="M21 10h13v1h2v2h1v4h-1v11H20V17h-1v-4h1v-2h1z"/>
            <path class="tst-crumb" d="M22 12h11v1h2v3h-1v11H22V16h-1v-3h1z"/>
            <path class="tst-butter-px" d="M26 16h4v1h1v3h-1v1h-4v-1h-1v-3h1z"/>
            <rect class="tst-butter-hi" x="26" y="17" width="2" height="1"/>
          </g>
        </g>

        <!-- Chrome Toaster Body (3/4 perspective) -->
        <g class="tst-art-body">
          <!-- Outer dark pixel outline -->
          <path fill="#18181b" d="M16 22h30v1h3v2h2v3h1v18h-2v2h-3v2h-3v-2H21v2h-3v-2h-3v-2h-2V28h1v-3h2v-2h0z"/>
          <!-- Top shoulder bevel -->
          <path class="tst-metal-hi" d="M17 24h28v1h3v2H15v-2h2z"/>
          <!-- Dark bread slot + glowing coil -->
          <rect x="19" y="24" width="24" height="3" fill="#141418"/>
          <rect class="tst-art-coil" x="21" y="25" width="20" height="1" fill="#3f2718"/>
          <!-- Main chrome front face -->
          <path class="tst-metal-mid" d="M15 27h27v16H15z"/>
          <!-- Glossy vertical specular highlight -->
          <rect class="tst-metal-hi" x="17" y="28" width="4" height="14"/>
          <rect fill="#ffffff" opacity="0.7" x="18" y="29" width="2" height="11"/>
          <!-- Right 3/4 shaded side face -->
          <path class="tst-metal-dark" d="M42 27h8v16h-8z"/>
          <!-- Vertical lever track on right side -->
          <rect x="45" y="30" width="2" height="11" fill="#18181b"/>
          <!-- Tiny red doneness knob -->
          <rect x="44" y="42" width="4" height="3" fill="#18181b"/>
          <rect class="tst-art-knob" x="45" y="42" width="2" height="2" fill="#dc2626"/>
          <!-- Black bakelite base + rubber feet -->
          <path fill="#27272a" d="M14 43h36v3H14z"/>
          <rect fill="#18181b" x="18" y="46" width="4" height="2"/>
          <rect fill="#18181b" x="43" y="46" width="4" height="2"/>
        </g>

        <!-- Clickable mechanical lever handle (moves down when toasting) -->
        <g class="tst-art-lever" data-lever>
          <rect x="44" y="31" width="9" height="4" fill="#18181b"/>
          <rect x="45" y="32" width="7" height="2" fill="#dc2626"/>
          <rect x="46" y="32" width="3" height="1" fill="#fca5a5"/>
        </g>
      </svg>
      <span class="tst-mini-pill" data-led>IDLE</span>
      <span class="tst-knob-hidden" data-knob hidden>4</span>
    </div>
  `;
    stage.append(wrap);
    const machineEl = wrap.querySelector("[data-machine]");
    const trayEl = wrap.querySelector("[data-tray]");
    const bubbleEl = wrap.querySelector("[data-bubble]");
    const bubbleTextEl = wrap.querySelector("[data-bubble-text]");
    const soundBtn = wrap.querySelector("[data-sound-btn]");
    const clockEl = wrap.querySelector("[data-clock]");
    const roastBtn = wrap.querySelector("[data-roast-btn]");
    const knobEl = wrap.querySelector("[data-knob]");
    const ledEl = wrap.querySelector("[data-led]");
    const countEl = wrap.querySelector("[data-count]");
    const slicesEl = wrap.querySelector("[data-slices]");
    const leverEl = wrap.querySelector("[data-lever]");
    function applySkin(next) {
      skin = next;
      prefs.set("skin", skin);
      stage.dataset.skin = skin;
    }
    function applySound(next) {
      soundOn = Boolean(next);
      prefs.set("sound", soundOn);
      soundBtn.textContent = soundOn ? "\u{1F50A}" : "\u{1F507}";
      soundBtn.title = soundOn ? "\u63D0\u793A\u97F3\uFF1A\u5F00" : "\u63D0\u793A\u97F3\uFF1A\u9759\u97F3";
    }
    function setRoastState(next) {
      roastState = next;
      wrap.dataset.roast = next;
      const labels = {
        idle: "IDLE",
        toasting: "ROAST",
        waiting: "HALF!",
        popped: "DING!",
        burnt: "BURNT"
      };
      ledEl.textContent = labels[next] || "IDLE";
    }
    function showBubble(text, kind = "popped") {
      bubbleTextEl.textContent = text;
      bubbleEl.dataset.kind = kind;
      bubbleEl.hidden = false;
      win.clearTimeout(bubbleTimer);
      bubbleTimer = win.setTimeout(() => {
        bubbleEl.hidden = true;
      }, 7e3);
    }
    function captureLatestToast(kind = "buttered") {
      const text = bridge.getLatestAssistantMessage();
      if (!text) {
        showBubble("\u5F53\u524D\u4F1A\u8BDD\u8FD8\u6CA1\u6709\u53EF\u88C5\u76D8\u7684\u52A9\u624B\u56DE\u590D\u3002", "info");
        return null;
      }
      const snap = bridge.getSnapshot();
      const item = tray.addSlice({ title: snap.sessionTitle || "DSH \u56DE\u590D", text, kind });
      showBubble(kind === "burnt" ? "\u5DF2\u5C06\u62A5\u9519\u8BB0\u5F55\u4E3A\u7126\u70AD\u5410\u53F8\u3002" : "\u5DF2\u6D82\u9EC4\u6CB9\u6536\u5165\u5410\u53F8\u6258\u76D8\uFF01", kind);
      return item;
    }
    function renderTimer() {
      const t = timer.getSnapshot();
      clockEl.textContent = formatClock(t.remaining);
      knobEl.textContent = String(t.dial);
      roastBtn.textContent = t.running ? "\u5F39\u8D77\u53D6\u6D88" : "\u6309\u6746\u5F00\u70E4";
      for (const btn of wrap.querySelectorAll("[data-dial]")) {
        btn.classList.toggle("is-active", Number(btn.dataset.dial) === t.dial);
      }
      if (t.running && roastState !== "toasting") {
        setRoastState("toasting");
      }
    }
    function renderTray() {
      const list = tray.getSlices();
      countEl.textContent = String(list.length);
      slicesEl.replaceChildren();
      if (!list.length) {
        const empty = doc.createElement("div");
        empty.className = "tst-empty";
        empty.textContent = "\u6258\u76D8\u8FD8\u662F\u7A7A\u7684\u3002DSH \u8DD1\u5B8C\u4EFB\u52A1\u5F39\u51FA\u91D1\u9EC4\u5410\u53F8\u65F6\uFF0C\u70B9\u300C\u6D82\u9EC4\u6CB9\u6536\u85CF\u300D\u5C31\u80FD\u7559\u5B58\u7CBE\u534E\u7247\u6BB5\u3002";
        slicesEl.append(empty);
        return;
      }
      for (const item of list) {
        const card = doc.createElement("div");
        card.className = `tst-slice-card is-${item.kind}`;
        const head = doc.createElement("div");
        head.className = "tst-slice-head";
        const tag = item.kind === "burnt" ? "\u{1F525} \u7126\u70AD" : item.kind === "buttered" ? "\u{1F9C8} \u9EC4\u6CB9" : "\u{1F35E} \u91D1\u9EC4";
        head.textContent = `${tag} \xB7 ${item.title}`;
        const body = doc.createElement("div");
        body.className = "tst-slice-body";
        body.textContent = item.text.slice(0, 180) + (item.text.length > 180 ? "\u2026" : "");
        const acts = doc.createElement("div");
        acts.className = "tst-slice-acts";
        acts.innerHTML = `
        ${item.kind !== "burnt" ? `<button type="button" class="tst-btn-xs" data-sact="butter" data-id="${item.id}">${item.kind === "buttered" ? "\u53BB\u9EC4\u6CB9" : "\u{1F9C8} \u6D82\u9EC4\u6CB9"}</button>` : ""}
        <button type="button" class="tst-btn-xs" data-sact="fill" data-id="${item.id}">\u586B\u5165\u4E3B\u6846</button>
        <button type="button" class="tst-btn-xs" data-sact="copy" data-id="${item.id}">\u590D\u5236</button>
        <button type="button" class="tst-btn-xs" data-sact="del" data-id="${item.id}">\xD7</button>
      `;
        card.append(head, body, acts);
        slicesEl.append(card);
      }
    }
    const unsubBridge = bridge.onTransition((prev, next, snap) => {
      const active = ["thinking", "working", "tool", "busy"];
      if (active.includes(next)) {
        if (!active.includes(prev)) toasterSound.lever(win);
        setRoastState("toasting");
      } else if (next === "waiting") {
        toasterSound.waiting(win);
        setRoastState("waiting");
        showBubble(`\u534A\u719F\uFF01${snap.sessionTitle || "\u5F53\u524D\u4F1A\u8BDD"} \u5728\u7B49\u5BA1\u6279\uFF0C\u5FEB\u53BB\u786E\u8BA4\uFF01`, "waiting");
      } else if (next === "error") {
        toasterSound.burnt(win);
        setRoastState("burnt");
        showBubble(`\u70E4\u7CCA\u4E86\uFF01${snap.sessionTitle || "\u5F53\u524D\u4F1A\u8BDD"} \u62A5\u9519\u5192\u9ED1\u70DF\uFF01`, "burnt");
        const last = bridge.getLatestAssistantMessage();
        if (last) tray.addSlice({ title: snap.sessionTitle || "\u62A5\u9519\u590D\u76D8", text: last, kind: "burnt" });
      } else if (next === "idle") {
        if (active.includes(prev)) {
          toasterSound.pop(win, false);
          setRoastState("popped");
          showBubble(`\u53EE\uFF01${snap.sessionTitle || "\u4EFB\u52A1"} \u91D1\u9EC4\u5410\u53F8\u51FA\u7089\uFF01`, "popped");
        } else if (!timer.getSnapshot().running) {
          setRoastState("idle");
        }
      }
    });
    leverEl.addEventListener("click", (e) => {
      e.stopPropagation();
      if (timer.getSnapshot().running) {
        toasterSound.pop(win, false);
        timer.cancel();
        setRoastState("idle");
      } else {
        toasterSound.lever(win);
        timer.start();
        setRoastState("toasting");
        showBubble(`\u5F00\u59CB\u70D8\u70E4 ${DIAL_MINUTES[timer.getSnapshot().dial]} \u5206\u949F\u4E13\u6CE8\u5410\u53F8\u2026`, "info");
      }
    });
    bubbleEl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-bact]");
      if (!btn) return;
      e.stopPropagation();
      toasterSound.click(win);
      if (btn.dataset.bact === "close") {
        bubbleEl.hidden = true;
      } else if (btn.dataset.bact === "butter") {
        captureLatestToast("buttered");
        bubbleEl.hidden = true;
        setTrayOpen(true);
      }
    });
    wrap.addEventListener("click", async (e) => {
      const dialBtn = e.target.closest("[data-dial]");
      if (dialBtn) {
        toasterSound.click(win);
        timer.setDial(Number(dialBtn.dataset.dial));
        return;
      }
      const sact = e.target.closest("[data-sact]");
      if (sact) {
        toasterSound.click(win);
        const id = sact.dataset.id;
        const act2 = sact.dataset.sact;
        const slice = tray.getSlices().find((s) => s.id === id);
        if (!slice) return;
        if (act2 === "butter") tray.toggleButter(id);
        else if (act2 === "del") tray.removeSlice(id);
        else if (act2 === "fill") {
          const ok = bridge.fillHostDraft(slice.text);
          showBubble(ok ? "\u5410\u53F8\u5185\u5BB9\u5DF2\u586B\u5165\u5916\u90E8 DSH \u8F93\u5165\u6846" : "\u672A\u627E\u5230\u5916\u90E8\u8F93\u5165\u6846", "info");
        } else if (act2 === "copy") {
          try {
            await win.navigator.clipboard.writeText(slice.text);
            showBubble("\u5410\u53F8\u5185\u5BB9\u5DF2\u590D\u5236", "info");
          } catch {
          }
        }
        return;
      }
      const actBtn = e.target.closest("[data-act]");
      if (!actBtn) return;
      const act = actBtn.dataset.act;
      toasterSound.click(win);
      if (act === "close-tray") setTrayOpen(false);
      else if (act === "sound") applySound(!soundOn);
      else if (act === "skin") {
        const idx = SKINS.findIndex((s) => s.id === skin);
        const next = SKINS[(idx + 1) % SKINS.length];
        applySkin(next.id);
        showBubble(`\u6D82\u88C5\u5DF2\u5207\u81F3 ${next.label}`, "info");
      } else if (act === "fly") {
        flyingOn = !flyingOn;
        skyEl.hidden = !flyingOn;
        actBtn.classList.toggle("is-active", flyingOn);
      } else if (act === "toggle-roast") {
        leverEl.click();
      } else if (act === "ding") {
        toasterSound.pop(win, true);
        setRoastState("popped");
      } else if (act === "butter-now") {
        captureLatestToast("buttered");
      } else if (act === "copy-md") {
        const md = formatTrayMarkdown(tray.getSlices(), { sanitize: true });
        if (!md) return showBubble("\u6258\u76D8\u8FD8\u662F\u7A7A\u7684", "info");
        try {
          await win.navigator.clipboard.writeText(md);
          showBubble("\u5410\u53F8\u88C5\u76D8 Markdown \u5DF2\u590D\u5236\uFF08\u5DF2\u8131\u654F\u8DEF\u5F84\uFF09", "info");
        } catch {
          showBubble("\u526A\u8D34\u677F\u4E0D\u53EF\u7528", "info");
        }
      } else if (act === "dl-md") {
        const md = formatTrayMarkdown(tray.getSlices(), { sanitize: true });
        if (!md) return showBubble("\u6258\u76D8\u8FD8\u662F\u7A7A\u7684", "info");
        const url = win.URL.createObjectURL(new win.Blob([md + "\n"], { type: "text/markdown;charset=utf-8" }));
        const a = doc.createElement("a");
        a.href = url;
        a.download = `dsh-toaster-${Date.now()}.md`;
        a.click();
        win.setTimeout(() => win.URL.revokeObjectURL(url), 1e3);
      }
    });
    let dragged = false;
    machineEl.addEventListener("pointerdown", (e) => {
      if (e.target.closest("[data-lever]")) return;
      dragged = false;
      const startX = e.clientX;
      const startY = e.clientY;
      const rect = wrap.getBoundingClientRect();
      const onMove = (ev) => {
        if (Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) < 5) return;
        dragged = true;
        wrap.style.right = "auto";
        wrap.style.bottom = "auto";
        const x = Math.max(8, Math.min(win.innerWidth - rect.width - 8, rect.left + ev.clientX - startX));
        const y = Math.max(8, Math.min(win.innerHeight - rect.height - 8, rect.top + ev.clientY - startY));
        wrap.style.left = `${x}px`;
        wrap.style.top = `${y}px`;
      };
      const onUp = () => {
        win.removeEventListener("pointermove", onMove);
        win.removeEventListener("pointerup", onUp);
        if (dragged) {
          const cur = wrap.getBoundingClientRect();
          prefs.set("pos", { x: Math.round(cur.left), y: Math.round(cur.top) });
        }
      };
      win.addEventListener("pointermove", onMove);
      win.addEventListener("pointerup", onUp);
    });
    function setTrayOpen(next) {
      trayOpen = Boolean(next);
      trayEl.hidden = !trayOpen;
    }
    machineEl.addEventListener("click", (e) => {
      if (dragged || e.target.closest("[data-lever]")) return;
      toasterSound.click(win);
      setTrayOpen(!trayOpen);
    });
    machineEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setTrayOpen(!trayOpen);
      }
    });
    applySkin(skin);
    applySound(soundOn);
    setRoastState("idle");
    const unsubTimer = timer.subscribe(renderTimer);
    const unsubTray = tray.subscribe(renderTray);
    renderTimer();
    renderTray();
    return {
      host,
      shadow,
      tray,
      timer,
      setTrayOpen,
      applySkin,
      setFlying(on) {
        flyingOn = Boolean(on);
        skyEl.hidden = !flyingOn;
      },
      getRoastState: () => roastState,
      destroy() {
        win.clearTimeout(bubbleTimer);
        unsubBridge();
        unsubTimer();
        unsubTray();
        timer.destroy();
        host.remove();
      }
    };
  }

  // src/client.js
  var FRAME = "conversation.hero.frame";
  var UTILITIES = "conversation.session.header.utilities";
  var INPUT_LEFT = "conversation.input.left";
  function selectFailedEnding(chat) {
    const timeline = chat?.timeline;
    const turn = timeline?.turnOrder?.at?.(-1);
    const reason = timeline?.turns?.get?.(turn)?.end?.data?.reason;
    return reason?.kind === "error" || reason?.kind === "interrupted";
  }
  function selectSessionState(session) {
    if (session?.promptError || session?.openState === "error") return "error";
    if (session?.running === true) return "busy";
    if (session?.openState === "open" && session?.running === false) return "idle";
    return "unknown";
  }
  window.__ModuleLoader__.load({
    id: "dsh-toaster",
    factory(require2) {
      const React = require2("react");
      return {
        name: "dsh-toaster",
        inject: ["slots"],
        apply(ctx) {
          const bridge = createHostBridge(window);
          const widget = mountToaster(window, bridge, '/* src/style.css */\n:host {\n  all: initial;\n  font-family:\n    -apple-system,\n    BlinkMacSystemFont,\n    "SF Mono",\n    "PingFang SC",\n    sans-serif;\n}\n.tst-stage {\n  --tst-body-1: #f4f4f6;\n  --tst-body-2: #c4c7ce;\n  --tst-body-3: #8c919c;\n  --tst-border: #232329;\n  --tst-panel-bg: #fcfaf4;\n  --tst-panel-fg: #1d1b18;\n  --tst-panel-muted: #6c655a;\n  --tst-accent: #d94e2a;\n  font-size: 12px;\n  line-height: 1.4;\n  color: var(--tst-panel-fg);\n}\n.tst-stage[data-skin=mint] {\n  --tst-body-1: #dff7eb;\n  --tst-body-2: #8fd4b6;\n  --tst-body-3: #4f9e7f;\n  --tst-accent: #e05a36;\n}\n.tst-stage[data-skin=afterdark] {\n  --tst-body-1: #454752;\n  --tst-body-2: #24262e;\n  --tst-body-3: #121318;\n  --tst-panel-bg: #16181f;\n  --tst-panel-fg: #f3f0e6;\n  --tst-panel-muted: #989ab0;\n  --tst-accent: #f59e0b;\n}\n*,\n*::before,\n*::after {\n  box-sizing: border-box;\n}\nbutton {\n  font: inherit;\n  color: inherit;\n  cursor: pointer;\n}\n.tst-sky {\n  position: fixed;\n  inset: 0;\n  pointer-events: none;\n  overflow: hidden;\n  z-index: 1;\n}\n.tst-sky[hidden] {\n  display: none;\n}\n.tst-flyer {\n  position: absolute;\n  top: calc(-60px + (var(--i) * 14vh));\n  right: -60px;\n  opacity: 0.9;\n  animation: tst-glide calc(9s + var(--i) * 1.4s) linear infinite;\n  animation-delay: calc(var(--i) * -1.8s);\n}\n.tst-flyer .tst-wing-l {\n  transform-origin: 10px 12px;\n  animation: tst-flap-l 0.45s ease-in-out infinite alternate;\n}\n.tst-flyer .tst-wing-r {\n  transform-origin: 26px 12px;\n  animation: tst-flap-r 0.45s ease-in-out infinite alternate;\n}\n@keyframes tst-glide {\n  0% {\n    transform: translate(0, 0);\n  }\n  100% {\n    transform: translate(-115vw, 55vh);\n  }\n}\n@keyframes tst-flap-l {\n  from {\n    transform: rotate(-18deg);\n  }\n  to {\n    transform: rotate(22deg);\n  }\n}\n@keyframes tst-flap-r {\n  from {\n    transform: rotate(18deg);\n  }\n  to {\n    transform: rotate(-22deg);\n  }\n}\n.tst-wrap {\n  position: fixed;\n  pointer-events: auto;\n  user-select: none;\n  z-index: 10;\n}\n.tst-machine {\n  position: relative;\n  width: 86px;\n  height: 78px;\n  cursor: grab;\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  justify-content: flex-end;\n  filter: drop-shadow(0 3px 4px rgba(0, 0, 0, 0.16));\n  transition: transform 140ms ease;\n}\n.tst-machine:hover {\n  transform: translateY(-2px);\n}\n.tst-machine:active {\n  cursor: grabbing;\n}\n.tst-art {\n  display: block;\n  overflow: visible;\n}\n.tst-metal-hi {\n  fill: var(--tst-body-1);\n}\n.tst-metal-mid {\n  fill: var(--tst-body-2);\n}\n.tst-metal-dark {\n  fill: var(--tst-body-3);\n}\n.tst-art-knob {\n  fill: var(--tst-accent);\n}\n.tst-art-lever {\n  cursor: pointer;\n  transition: transform 220ms cubic-bezier(0.3, 1.3, 0.5, 1);\n}\n.tst-wrap[data-roast=toasting] .tst-art-lever {\n  transform: translateY(7px);\n}\n.tst-wrap[data-roast=toasting] .tst-art-coil {\n  fill: #ff5500;\n  animation: tst-coil-pulse 0.8s ease-in-out infinite alternate;\n}\n@keyframes tst-coil-pulse {\n  from {\n    opacity: 0.55;\n  }\n  to {\n    opacity: 1;\n  }\n}\n.tst-art-slice {\n  transition: transform 280ms cubic-bezier(0.22, 1.45, 0.36, 1);\n}\n.tst-crust {\n  fill: #8a4f1e;\n  transition: fill 240ms ease;\n}\n.tst-crumb {\n  fill: #f1cc8f;\n  transition: fill 240ms ease;\n}\n.tst-butter-px {\n  fill: #fde047;\n  opacity: 0;\n  transition: opacity 200ms ease;\n}\n.tst-butter-hi {\n  fill: #fef9c3;\n  opacity: 0;\n  transition: opacity 200ms ease;\n}\n.tst-wrap[data-roast=idle] .tst-art-slice {\n  transform: translateY(5px);\n}\n.tst-wrap[data-roast=toasting] .tst-art-slice {\n  transform: translateY(15px);\n}\n.tst-wrap[data-roast=waiting] .tst-art-slice {\n  transform: translateY(2px);\n  animation: tst-jitter 0.45s steps(2, end) infinite;\n}\n.tst-wrap[data-roast=popped] .tst-art-slice {\n  transform: translateY(-3px);\n}\n.tst-wrap[data-roast=popped] .tst-crust {\n  fill: #6e3a10;\n}\n.tst-wrap[data-roast=popped] .tst-crumb {\n  fill: #e09a43;\n}\n.tst-wrap[data-roast=popped] .tst-butter-px,\n.tst-wrap[data-roast=popped] .tst-butter-hi {\n  opacity: 1;\n}\n.tst-wrap[data-roast=burnt] .tst-art-slice {\n  transform: translateY(-2px);\n}\n.tst-wrap[data-roast=burnt] .tst-crust {\n  fill: #09090b;\n}\n.tst-wrap[data-roast=burnt] .tst-crumb {\n  fill: #332e2b;\n}\n.tst-art-sparkles {\n  opacity: 0;\n  transition: opacity 200ms ease;\n}\n.tst-wrap[data-roast=popped] .tst-art-sparkles {\n  opacity: 1;\n  animation: tst-coil-pulse 0.7s steps(2, end) infinite alternate;\n}\n@keyframes tst-jitter {\n  0%, 100% {\n    transform: translateY(2px) rotate(-1.5deg);\n  }\n  50% {\n    transform: translateY(-1px) rotate(1.5deg);\n  }\n}\n.tst-art-wing-l,\n.tst-art-wing-r {\n  opacity: 0;\n  transition: opacity 200ms ease;\n}\n.tst-stage[data-skin=afterdark] .tst-art-wing-l,\n.tst-stage[data-skin=afterdark] .tst-art-wing-r,\n.tst-machine:hover .tst-art-wing-l,\n.tst-machine:hover .tst-art-wing-r {\n  opacity: 1;\n}\n.tst-art-wing-l {\n  transform-origin: 16px 32px;\n  animation: tst-flap-l 0.65s ease-in-out infinite alternate;\n}\n.tst-art-wing-r {\n  transform-origin: 48px 32px;\n  animation: tst-flap-r 0.65s ease-in-out infinite alternate;\n}\n.tst-mini-pill {\n  position: absolute;\n  bottom: -4px;\n  font-family:\n    "SF Mono",\n    Menlo,\n    monospace;\n  font-size: 9px;\n  font-weight: 800;\n  letter-spacing: 0.05em;\n  padding: 0 5px;\n  border-radius: 999px;\n  background: #18181b;\n  color: #f8fafc;\n  opacity: 0;\n  transition: opacity 150ms ease;\n  pointer-events: none;\n}\n.tst-machine:hover .tst-mini-pill,\n.tst-wrap[data-roast=toasting] .tst-mini-pill,\n.tst-wrap[data-roast=waiting] .tst-mini-pill,\n.tst-wrap[data-roast=popped] .tst-mini-pill,\n.tst-wrap[data-roast=burnt] .tst-mini-pill {\n  opacity: 1;\n}\n.tst-wrap[data-roast=toasting] .tst-mini-pill {\n  color: #fb923c;\n}\n.tst-wrap[data-roast=popped] .tst-mini-pill {\n  color: #4ade80;\n}\n.tst-wrap[data-roast=waiting] .tst-mini-pill {\n  color: #facc15;\n}\n.tst-wrap[data-roast=burnt] .tst-mini-pill {\n  color: #f87171;\n}\n.tst-smoke {\n  position: absolute;\n  top: -8px;\n  left: 50%;\n  transform: translateX(-50%);\n  display: none;\n  gap: 5px;\n  z-index: 5;\n  pointer-events: none;\n}\n.tst-wrap[data-roast=burnt] .tst-smoke {\n  display: flex;\n}\n.tst-smoke span {\n  width: 8px;\n  height: 8px;\n  background: rgba(50, 50, 56, 0.78);\n  animation: tst-smoke-rise 1.35s steps(6, end) infinite;\n}\n.tst-smoke span:nth-child(2) {\n  animation-delay: 0.4s;\n}\n.tst-smoke span:nth-child(3) {\n  animation-delay: 0.8s;\n}\n@keyframes tst-smoke-rise {\n  0% {\n    transform: translateY(6px) scale(0.7);\n    opacity: 0.85;\n  }\n  100% {\n    transform: translateY(-20px) scale(1.5);\n    opacity: 0;\n  }\n}\n.tst-bubble {\n  position: absolute;\n  right: 0;\n  bottom: calc(100% + 10px);\n  width: 230px;\n  background: var(--tst-panel-bg);\n  color: var(--tst-panel-fg);\n  border: 2px solid var(--tst-border);\n  border-radius: 10px;\n  box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.25);\n  padding: 8px 10px;\n  z-index: 20;\n}\n.tst-bubble[hidden] {\n  display: none;\n}\n.tst-bubble-text {\n  font-size: 11px;\n  line-height: 1.45;\n  margin-bottom: 6px;\n  font-weight: 600;\n}\n.tst-bubble-acts {\n  display: flex;\n  justify-content: flex-end;\n  gap: 5px;\n}\n.tst-tray-panel {\n  position: absolute;\n  right: 0;\n  bottom: calc(100% + 12px);\n  width: 320px;\n  max-height: 410px;\n  background: var(--tst-panel-bg);\n  color: var(--tst-panel-fg);\n  border: 2px solid var(--tst-border);\n  border-radius: 12px;\n  box-shadow: 5px 6px 0 rgba(0, 0, 0, 0.25);\n  padding: 10px;\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  z-index: 30;\n}\n.tst-tray-panel[hidden] {\n  display: none;\n}\n.tst-tray-head {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 6px;\n}\n.tst-tray-tools {\n  display: flex;\n  gap: 4px;\n}\n.tst-btn,\n.tst-btn-xs {\n  border: 1.5px solid var(--tst-border);\n  border-radius: 6px;\n  background: transparent;\n  padding: 3px 8px;\n  font-size: 11px;\n  font-weight: 700;\n}\n.tst-btn-xs {\n  padding: 1px 6px;\n  font-size: 10px;\n}\n.tst-btn:hover,\n.tst-btn-xs:hover,\n.tst-btn-xs.is-active {\n  background: var(--tst-border);\n  color: #fff;\n}\n.tst-dial-box {\n  border: 1.5px solid var(--tst-border);\n  border-radius: 8px;\n  padding: 8px;\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n.tst-dial-row {\n  display: flex;\n  justify-content: space-between;\n  align-items: center;\n}\n.tst-dial-label {\n  font-size: 11px;\n  color: var(--tst-panel-muted);\n}\n.tst-dial-clock {\n  font-family:\n    "SF Mono",\n    Menlo,\n    monospace;\n  font-size: 15px;\n}\n.tst-dial-levels {\n  display: grid;\n  grid-template-columns: repeat(5, 1fr);\n  gap: 4px;\n}\n.tst-dial-btn {\n  border: 1.5px solid var(--tst-border);\n  border-radius: 5px;\n  background: transparent;\n  padding: 3px 0;\n  font-size: 10px;\n  font-weight: 700;\n}\n.tst-dial-btn.is-active {\n  background: var(--tst-accent);\n  color: #fff;\n  border-color: var(--tst-border);\n}\n.tst-dial-actions {\n  display: flex;\n  gap: 5px;\n  flex-wrap: wrap;\n}\n.tst-tray-bar {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  font-size: 11px;\n  font-weight: 700;\n}\n.tst-tray-bar-acts {\n  display: flex;\n  gap: 4px;\n}\n.tst-slice-list {\n  flex: 1;\n  min-height: 90px;\n  max-height: 175px;\n  overflow-y: auto;\n  display: block;\n}\n.tst-empty {\n  padding: 14px 8px;\n  text-align: center;\n  font-size: 11px;\n  color: var(--tst-panel-muted);\n}\n.tst-slice-card {\n  border: 1.5px solid var(--tst-border);\n  border-radius: 8px;\n  padding: 7px;\n  margin-bottom: 6px;\n  border-left-width: 4px;\n}\n.tst-slice-card.is-buttered {\n  border-left-color: #eab308;\n}\n.tst-slice-card.is-golden {\n  border-left-color: #d97706;\n}\n.tst-slice-card.is-burnt {\n  border-left-color: #dc2626;\n}\n.tst-slice-head {\n  font-size: 11px;\n  font-weight: 700;\n  margin-bottom: 3px;\n}\n.tst-slice-body {\n  font-size: 11px;\n  color: var(--tst-panel-muted);\n  margin-bottom: 6px;\n  white-space: pre-wrap;\n  word-break: break-word;\n}\n.tst-slice-acts {\n  display: flex;\n  gap: 4px;\n  flex-wrap: wrap;\n}\n');
          const snapshot = (v) => v;
          const absent = () => void 0;
          function HeaderObserver({ sessionId, useSession, useSessions, useSessionStatus, useChat, useProjection }) {
            const state = useSession(selectSessionState) ?? "unknown";
            const catalog = useSessions(snapshot);
            const statuses = useSessionStatus(snapshot);
            const chat = useChat ? useChat(snapshot) ?? null : void 0;
            const endedInError = selectFailedEnding(chat);
            const canRetry = useProjection?.("conversationContinuation", (v) => v != null) ?? false;
            const waiting = Boolean(statuses?.get?.(sessionId)?.pendingInteraction);
            let status = state === "unknown" ? "idle" : state;
            if (waiting) status = "waiting";
            else if (state === "busy") status = selectActivity(chat);
            else if (endedInError || canRetry) status = "error";
            const row = catalog?.byId?.[sessionId];
            const title = row?.title || row?.displayTitle || "";
            React.useLayoutEffect(() => {
              bridge.update({ status, sessionId, sessionTitle: title, chat });
              return () => bridge.clearChat(sessionId);
            }, [status, sessionId, title, chat]);
            return null;
          }
          function UtilitySlot(props) {
            const hasChat = typeof props.useChat === "function";
            const hasCatalog = Boolean(props.useSessions);
            if (!props.sessionId) return null;
            return React.createElement(HeaderObserver, {
              ...props,
              key: `${hasChat}:${hasCatalog}:${props.sessionId}`,
              useChat: hasChat ? props.useChat : void 0,
              useSessions: hasCatalog ? props.useSessions : absent
            });
          }
          function InputObserver({ inputActions }) {
            React.useLayoutEffect(() => {
              if (!inputActions) return;
              bridge.setInputController({
                captureInsertion: inputActions.captureInsertion,
                insertText: inputActions.insertText
              });
              return () => bridge.setInputController(null);
            }, [inputActions]);
            return null;
          }
          function HeroObserver({ hero, children }) {
            React.useLayoutEffect(() => {
              if (hero) bridge.update({ status: "idle", sessionId: null, sessionTitle: "\u4E3B\u754C\u9762", chat: null });
            }, [hero]);
            return children ?? null;
          }
          ctx.slots.inject(UTILITIES, () => ctx.slots.register({ name: UTILITIES, id: "toaster-observer" }, UtilitySlot));
          ctx.slots.inject(INPUT_LEFT, () => ctx.slots.register({ name: INPUT_LEFT, id: "toaster-input" }, InputObserver));
          ctx.slots.inject(FRAME, () => ctx.slots.register({ name: FRAME, id: "toaster-hero" }, HeroObserver));
          ctx.effect(() => () => widget.destroy());
        }
      };
    }
  });
})();
