import CONFIGURATOR from './data_storage';

const STORAGE_KEY = 'ai-chat.settings.v1';
const PANEL_MIN_WIDTH = 320;
const PANEL_MAX_WIDTH_RATIO = 0.8;

const DEFAULT_SETTINGS = {
    provider: 'anthropic',
    anthropicApiKey: '',
    anthropicModel: 'claude-sonnet-4-6',
    openaiApiKey: '',
    openaiModel: 'gpt-5',
    openaiCompatibleApiKey: '',
    openaiCompatibleModel: 'qwen2.5-coder:7b',
    openaiCompatibleBaseUrl: 'http://localhost:11434',
    systemPromptOverride: '',
    panelWidth: 480,
};

function loadSettings() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return { ...DEFAULT_SETTINGS };
        const parsed = JSON.parse(raw);
        return { ...DEFAULT_SETTINGS, ...parsed };
    } catch {
        return { ...DEFAULT_SETTINGS };
    }
}

function persistSettings(settings) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (e) {
        console.warn('[AI] Failed to persist settings', e);
    }
}

const AiStore = {
    settings: loadSettings(),
    messages: [],
    isOpen: false,
    isStreaming: false,
    lastError: null,
    lastErrorKind: null,
    lastErrorRetryable: false,
    settingsDialogOpen: false,
    pendingConfirmation: null,
    _listeners: {},

    on(event, fn) {
        (this._listeners[event] ||= []).push(fn);
        return () => {
            this._listeners[event] = this._listeners[event].filter(f => f !== fn);
        };
    },

    _emit(event, data) {
        for (const fn of (this._listeners[event] || [])) fn(data);
    },

    get isConfigured() {
        const s = this.settings;
        if (s.provider === 'anthropic') return Boolean(s.anthropicApiKey);
        if (s.provider === 'openai') return Boolean(s.openaiApiKey);
        if (s.provider === 'openai-compatible') return Boolean(s.openaiCompatibleBaseUrl);
        return false;
    },

    get activeModel() {
        const s = this.settings;
        if (s.provider === 'anthropic') return s.anthropicModel;
        if (s.provider === 'openai') return s.openaiModel;
        if (s.provider === 'openai-compatible') return s.openaiCompatibleModel;
        return '';
    },

    get activeApiKey() {
        const s = this.settings;
        if (s.provider === 'anthropic') return s.anthropicApiKey;
        if (s.provider === 'openai') return s.openaiApiKey;
        if (s.provider === 'openai-compatible') return s.openaiCompatibleApiKey;
        return '';
    },

    saveSettings(next) {
        this.settings = { ...this.settings, ...next };
        persistSettings(this.settings);
        this._emit('settingsChanged', this.settings);
    },

    setPanelWidth(width) {
        const viewportMax = typeof window !== 'undefined'
            ? Math.floor(window.innerWidth * PANEL_MAX_WIDTH_RATIO) : 1200;
        const clamped = Math.max(PANEL_MIN_WIDTH, Math.min(viewportMax, Math.round(width)));
        if (clamped === this.settings.panelWidth) return;
        this.settings = { ...this.settings, panelWidth: clamped };
        persistSettings(this.settings);
    },

    appendMessage(message) {
        this.messages.push(message);
        this._emit('messagesChanged', this.messages);
    },

    replaceLastMessage(message) {
        if (this.messages.length === 0) {
            this.messages.push(message);
        } else {
            this.messages[this.messages.length - 1] = message;
        }
        this._emit('messagesChanged', this.messages);
    },

    clearMessages() {
        this.messages = [];
        this.clearError();
        this._emit('messagesChanged', this.messages);
    },

    clearError() {
        this.lastError = null;
        this.lastErrorKind = null;
        this.lastErrorRetryable = false;
        this._emit('errorChanged', null);
    },

    retryLastMessage() {
        const lastUserMessage = [...this.messages].reverse().find(m =>
            m.role === 'user' && m.content.some(c => c.type === 'text')
        );
        if (!lastUserMessage) return null;
        const text = lastUserMessage.content
            .filter(c => c.type === 'text')
            .map(c => c.text)
            .join('\n');
        const idx = this.messages.indexOf(lastUserMessage);
        this.messages = this.messages.slice(0, idx);
        this.clearError();
        this._emit('messagesChanged', this.messages);
        return text;
    },

    togglePanel() {
        this.isOpen = !this.isOpen;
        this._emit('panelToggled', this.isOpen);
    },

    openSettings() {
        this.settingsDialogOpen = true;
        this._emit('settingsDialogChanged', true);
    },

    closeSettings() {
        this.settingsDialogOpen = false;
        this._emit('settingsDialogChanged', false);
    },

    setPendingConfirmation(pc) {
        this.pendingConfirmation = pc;
        this._emit('pendingConfirmationChanged', pc);
    },

    clearPendingConfirmation() {
        this.pendingConfirmation = null;
        this._emit('pendingConfirmationChanged', null);
    },
};

export default AiStore;
