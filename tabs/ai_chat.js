import $ from 'jquery';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import GUI from '../js/gui';
import i18n from '../js/localization';
import AiStore from '../js/aiStore';
import { streamAnthropic } from '../js/ai/providers/anthropic';
import { streamOpenAi } from '../js/ai/providers/openai';
import { streamOpenAiCompatible } from '../js/ai/providers/openai-compatible';
import { toolDefinitions, executeTool, confirmTool } from '../js/ai/tools';
import { DEFAULT_SYSTEM_PROMPT } from '../js/ai/systemPrompt';
import { requestHighlight } from '../js/ai/navigationBus';
import { humanizeHttpError, humanizeNetworkError } from '../js/ai/errors';

const MAX_TOOL_ROUNDS = 6;
const SUGGESTIONS = [
    'What can you do?',
    'Read the current FC status',
    'Show me the sensor readings',
    'Navigate to PID tuning',
];

let abortController = null;
let navigateHandler = null;

function makeId() {
    return `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function pickStreamer(provider) {
    if (provider === 'anthropic') return streamAnthropic;
    if (provider === 'openai') return streamOpenAi;
    if (provider === 'openai-compatible') return streamOpenAiCompatible;
    throw new Error(`Unknown provider: ${provider}`);
}

function messagesToAnthropic(messages) {
    return messages.map(m => ({ role: m.role, content: m.content }));
}

function messagesToOpenAi(messages) {
    const out = [];
    for (const m of messages) {
        if (m.role === 'user') {
            const textParts = m.content.filter(c => c.type === 'text').map(c => c.text);
            const toolResults = m.content.filter(c => c.type === 'tool_result');
            if (textParts.length > 0) {
                out.push({ role: 'user', content: textParts.join('\n') });
            }
            for (const r of toolResults) {
                out.push({ role: 'tool', tool_call_id: r.tool_use_id, content: typeof r.content === 'string' ? r.content : JSON.stringify(r.content) });
            }
        } else if (m.role === 'assistant') {
            const textParts = m.content.filter(c => c.type === 'text').map(c => c.text);
            const toolUses = m.content.filter(c => c.type === 'tool_use');
            const msg = { role: 'assistant', content: textParts.join('\n') || null };
            if (toolUses.length > 0) {
                msg.tool_calls = toolUses.map(t => ({ id: t.id, type: 'function', function: { name: t.name, arguments: JSON.stringify(t.input ?? {}) } }));
            }
            out.push(msg);
        }
    }
    return out;
}

function buildProviderArgs({ provider, apiKey, model, system, internalMessages, tools, signal, baseUrl }) {
    const args = { apiKey, model, system, tools, signal };
    if (provider === 'anthropic') {
        args.messages = messagesToAnthropic(internalMessages);
    } else {
        args.messages = messagesToOpenAi(internalMessages);
        if (provider === 'openai-compatible' && baseUrl) {
            args.baseUrl = baseUrl;
        }
    }
    return args;
}

async function streamOneTurn(ai, { provider, apiKey, model, system, internalMessages, tools, signal, baseUrl }) {
    const streamer = pickStreamer(provider);
    const stream = streamer(buildProviderArgs({ provider, apiKey, model, system, internalMessages, tools, signal, baseUrl }));

    const assistantMessage = { id: makeId(), role: 'assistant', content: [], timestamp: Date.now(), streaming: true };
    ai.appendMessage(assistantMessage);

    const liveIndex = ai.messages.length - 1;
    let textBlockIndex = -1;
    const toolUses = [];

    const ensureTextBlock = () => {
        if (textBlockIndex === -1) {
            ai.messages[liveIndex].content.push({ type: 'text', text: '' });
            textBlockIndex = ai.messages[liveIndex].content.length - 1;
        }
        return textBlockIndex;
    };

    try {
        for await (const event of stream) {
            switch (event.type) {
                case 'text_delta': {
                    const idx = ensureTextBlock();
                    ai.messages[liveIndex].content[idx].text += event.text;
                    break;
                }
                case 'tool_use_complete': {
                    textBlockIndex = -1;
                    ai.messages[liveIndex].content.push({ type: 'tool_use', id: event.id, name: event.name, input: event.input });
                    toolUses.push({ id: event.id, name: event.name, input: event.input });
                    break;
                }
                case 'message_stop':
                    break;
            }
        }
    } finally {
        ai.messages[liveIndex].streaming = false;
    }

    return { toolUses };
}

function maybeHandleNavigation(result) {
    if (!result || typeof result !== 'object' || !result._navigate || !result.tab) return;
    try {
        if (navigateHandler) navigateHandler(result);
        requestHighlight({ tab: result.tab, subTab: result.subTab, fieldKey: result.fieldKey });
    } catch (e) {
        console.warn('[AI] navigation side effect failed', e);
    }
}

function setSettingsVisibility(provider) {
    $('#ai-settings-anthropic, #ai-settings-openai, #ai-settings-openai-compatible').addClass('ai-hidden');
    if (provider === 'anthropic') $('#ai-settings-anthropic').removeClass('ai-hidden');
    else if (provider === 'openai') $('#ai-settings-openai').removeClass('ai-hidden');
    else if (provider === 'openai-compatible') $('#ai-settings-openai-compatible').removeClass('ai-hidden');
}

function populateSettingsForm() {
    const s = AiStore.settings;
    $('#ai-settings-provider').val(s.provider);
    $('#ai-settings-anthropic-key').val(s.anthropicApiKey);
    $('#ai-settings-anthropic-model').val(s.anthropicModel);
    $('#ai-settings-openai-key').val(s.openaiApiKey);
    $('#ai-settings-openai-model').val(s.openaiModel);
    $('#ai-settings-compat-url').val(s.openaiCompatibleBaseUrl);
    $('#ai-settings-compat-key').val(s.openaiCompatibleApiKey);
    $('#ai-settings-compat-model').val(s.openaiCompatibleModel);
    $('#ai-settings-system-prompt').val(s.systemPromptOverride);
    setSettingsVisibility(s.provider);
}

function saveSettingsFromForm() {
    AiStore.saveSettings({
        provider: $('#ai-settings-provider').val(),
        anthropicApiKey: $('#ai-settings-anthropic-key').val(),
        anthropicModel: $('#ai-settings-anthropic-model').val(),
        openaiApiKey: $('#ai-settings-openai-key').val(),
        openaiModel: $('#ai-settings-openai-model').val(),
        openaiCompatibleBaseUrl: $('#ai-settings-compat-url').val(),
        openaiCompatibleApiKey: $('#ai-settings-compat-key').val(),
        openaiCompatibleModel: $('#ai-settings-compat-model').val(),
        systemPromptOverride: $('#ai-settings-system-prompt').val(),
    });
    updatePanelUI();
}

function renderMessages() {
    const container = $('#ai-panel-messages');
    container.empty();

    const messages = AiStore.messages;
    const toolResultIndex = {};
    for (const m of messages) {
        if (m.role === 'user') {
            for (const c of m.content) {
                if (c.type === 'tool_result') toolResultIndex[c.tool_use_id] = c;
            }
        }
    }

    const displayMessages = messages.filter(m => {
        if (m.role === 'user' && m.content.every(c => c.type === 'tool_result')) return false;
        return true;
    });

    for (const msg of displayMessages) {
        const isUser = msg.role === 'user';
        const textContent = msg.content
            .filter(c => c && c.type === 'text' && typeof c.text === 'string')
            .map(c => c.text)
            .join('\n')
            .trim();

        const bubble = $(`<div class="ai-bubble ${isUser ? 'ai-bubble--user' : 'ai-bubble--assistant'}"></div>`);

        if (isUser && textContent) {
            bubble.append(`<div class="ai-bubble__text">${escapeHtml(textContent)}</div>`);
        } else if (textContent) {
            const html = renderMarkdown(textContent);
            bubble.append(`<div class="ai-bubble__md">${html}</div>`);
        }

        if (!isUser && msg.streaming) {
            bubble.append('<span class="ai-bubble__cursor" aria-hidden="true"></span>');
        }

        if (!isUser) {
            const toolCalls = msg.content.filter(c => c && c.type === 'tool_use' && typeof c.name === 'string');
            for (const use of toolCalls) {
                const result = toolResultIndex[use.id];
                let requiresConfirmation = false;
                let confirmationDescription = '';
                if (result?.content && typeof result.content === 'string') {
                    try {
                        const parsed = JSON.parse(result.content);
                        if (parsed._awaitingConfirmation) {
                            requiresConfirmation = true;
                            confirmationDescription = parsed.description || '';
                        }
                    } catch {}
                }
                const pending = !result;
                const isError = Boolean(result?.is_error);

                const iconChar = pending ? '⏳' : requiresConfirmation ? '⚠' : isError ? '✗' : '⚙';
                const statusText = pending ? '…' : requiresConfirmation ? 'pending' : isError ? 'error' : 'done';

                const toolCard = $(`
                    <div class="ai-tool ${isError ? 'ai-tool--error' : ''} ${requiresConfirmation ? 'ai-tool--pending' : ''}">
                        <button class="ai-tool__header" type="button">
                            <span class="ai-tool__icon">${iconChar}</span>
                            <span class="ai-tool__name">${escapeHtml(use.name)}</span>
                            <span class="ai-tool__status ${requiresConfirmation ? 'ai-tool__status--pending' : isError ? 'ai-tool__status--error' : ''}">${statusText}</span>
                            <span class="ai-tool__chevron ml-auto">▼</span>
                        </button>
                        <div class="ai-tool__body" style="display:none">
                            ${use.input ? `<div class="ai-tool__section"><div class="ai-tool__label">input</div><pre class="ai-tool__pre">${escapeHtml(JSON.stringify(use.input, null, 2))}</pre></div>` : ''}
                            ${requiresConfirmation && confirmationDescription ? `<div class="ai-tool__section"><div class="ai-tool__label">proposed change</div><div class="ai-tool__desc">${escapeHtml(confirmationDescription)}</div></div>` : ''}
                            ${!pending && !requiresConfirmation && result ? `<div class="ai-tool__section"><div class="ai-tool__label">result</div><pre class="ai-tool__pre">${escapeHtml(typeof result.content === 'string' ? result.content : JSON.stringify(result.content, null, 2))}</pre></div>` : ''}
                        </div>
                        ${requiresConfirmation ? `
                        <div class="ai-tool__actions">
                            <button class="ai-tool__btn ai-tool__btn--confirm" data-tool-use-id="${escapeHtml(use.id)}">✓ Accept</button>
                            <button class="ai-tool__btn ai-tool__btn--reject" data-tool-use-id="${escapeHtml(use.id)}">✗ Reject</button>
                        </div>` : ''}
                    </div>
                `);

                toolCard.find('.ai-tool__header').on('click', function() {
                    const body = $(this).next('.ai-tool__body');
                    body.toggle();
                    $(this).find('.ai-tool__chevron').text(body.is(':visible') ? '▲' : '▼');
                });

                toolCard.find('.ai-tool__btn--confirm').on('click', function() {
                    onConfirmTool($(this).data('tool-use-id'));
                });
                toolCard.find('.ai-tool__btn--reject').on('click', function() {
                    onRejectTool($(this).data('tool-use-id'));
                });

                bubble.append(toolCard);
            }
        }

        container.append(bubble);
    }

    scrollToBottom();
}

function renderMarkdown(text) {
    try {
        const html = marked.parse(text, { breaks: true, gfm: true });
        return DOMPurify.sanitize(html, { ADD_ATTR: ['target', 'rel'] });
    } catch (e) {
        console.warn('[AI] Markdown render failed', e);
    }
    return escapeHtml(text).replace(/\n/g, '<br>');
}

function escapeHtml(str) {
    const div = document.createElement('div');
    div.appendChild(document.createTextNode(str));
    return div.innerHTML;
}

function scrollToBottom() {
    const body = document.getElementById('ai-panel-body');
    if (body) {
        requestAnimationFrame(() => { body.scrollTop = body.scrollHeight; });
    }
}

function updatePanelUI() {
    const ai = AiStore;
    const isConfigured = ai.isConfigured;

    $('#ai-empty-not-configured').toggleClass('ai-hidden', isConfigured);
    $('#ai-empty-welcome').toggleClass('ai-hidden', isConfigured && ai.messages.length > 0);
    $('#ai-panel-messages').toggleClass('ai-hidden', ai.messages.length === 0);
    $('#ai-model-label').text(isConfigured ? ai.activeModel : '');

    updateErrorUI();
    updateSendButton();
}

function updateErrorUI() {
    const ai = AiStore;
    const hasError = !!ai.lastError;
    $('#ai-panel-error').toggleClass('ai-hidden', !hasError);
    $('#ai-error-text').text(ai.lastError || '');

    const needsSettings = ai.lastErrorKind === 'auth' || ai.lastErrorKind === 'model_not_found' || ai.lastErrorKind === 'forbidden';
    $('#ai-btn-error-settings').toggleClass('ai-hidden', !needsSettings);

    const canRetry = !ai.isStreaming && ai.messages.some(m => m.role === 'user');
    $('#ai-btn-error-retry').toggleClass('ai-hidden', !canRetry);
}

function updateSendButton() {
    const ai = AiStore;
    const input = $('#ai-chat-input').val().trim();
    const canSend = !ai.isStreaming && !!input && ai.isConfigured;
    $('#ai-btn-send').toggleClass('ai-hidden', ai.isStreaming);
    $('#ai-btn-cancel').toggleClass('ai-hidden', !ai.isStreaming);
    $('#ai-btn-send').prop('disabled', !canSend);
    $('#ai-chat-input').prop('disabled', ai.isStreaming);
    $('#ai-panel-thinking').toggleClass('ai-hidden', !ai.isStreaming);
}

function setPanelWidth(width) {
    AiStore.setPanelWidth(width);
    document.getElementById('ai-panel').style.width = AiStore.settings.panelWidth + 'px';
}

async function sendUserMessage(text) {
    const trimmed = text.trim();
    if (!trimmed) return;
    const ai = AiStore;
    if (!ai.isConfigured) {
        ai.lastError = 'Set an API key in AI settings first.';
        ai.lastErrorKind = 'config';
        ai.lastErrorRetryable = false;
        updateErrorUI();
        ai.openSettings();
        renderSettingsDialog();
        return;
    }
    if (ai.isStreaming) return;

    ai.clearError();
    ai.isStreaming = true;
    updatePanelUI();
    abortController = new AbortController();

    ai.appendMessage({ id: makeId(), role: 'user', content: [{ type: 'text', text: trimmed }], timestamp: Date.now() });
    renderMessages();

    const tools = toolDefinitions();
    const system = ai.settings.systemPromptOverride?.trim() || DEFAULT_SYSTEM_PROMPT;

    try {
        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
            const internalMessages = ai.messages.map(m => ({ role: m.role, content: m.content }));
            const turn = await streamOneTurn(ai, {
                provider: ai.settings.provider,
                apiKey: ai.activeApiKey,
                model: ai.activeModel,
                system,
                internalMessages,
                tools,
                signal: abortController.signal,
                baseUrl: ai.settings.openaiCompatibleBaseUrl,
            });
            renderMessages();

            if (turn.toolUses.length === 0) break;

            for (const use of turn.toolUses) {
                const result = await executeTool(use.name, use.input);
                const isError = Boolean(result && typeof result === 'object' && 'error' in result);
                maybeHandleNavigation(result);

                if (result && typeof result === 'object' && result._requiresConfirmation) {
                    ai.setPendingConfirmation({
                        toolName: use.name,
                        toolUseId: use.id,
                        input: use.input,
                        description: result.description || `Execute ${use.name}`,
                    });
                    ai.appendMessage({
                        id: makeId(),
                        role: 'user',
                        content: [{ type: 'tool_result', tool_use_id: use.id, content: JSON.stringify({ _awaitingConfirmation: true, description: result.description }), is_error: isError }],
                        timestamp: Date.now(),
                    });
                } else {
                    ai.appendMessage({
                        id: makeId(),
                        role: 'user',
                        content: [{ type: 'tool_result', tool_use_id: use.id, content: typeof result === 'string' ? result : JSON.stringify(result), ...(isError ? { is_error: true } : {}) }],
                        timestamp: Date.now(),
                    });
                }
                renderMessages();
            }

            if (ai.pendingConfirmation) break;
        }
    } catch (e) {
        if (e?.name === 'AbortError' || e?.kind === 'abort') {
            ai.lastError = 'Request cancelled.';
            ai.lastErrorKind = 'abort';
            ai.lastErrorRetryable = false;
        } else {
            console.error('[AI] Chat error', e);
            ai.lastError = e?.message ?? String(e);
            ai.lastErrorKind = e?.kind ?? null;
            ai.lastErrorRetryable = Boolean(e?.retryable);
        }
        renderMessages();
        updateErrorUI();
    } finally {
        ai.isStreaming = false;
        abortController = null;
        updatePanelUI();
    }
}

async function confirmPendingTool() {
    const pc = AiStore.pendingConfirmation;
    if (!pc) return;

    AiStore.clearPendingConfirmation();
    AiStore.isStreaming = true;
    updatePanelUI();

    try {
        const result = await confirmTool(pc.toolName, pc.input);
        const isError = Boolean(result && typeof result === 'object' && 'error' in result);

        const toolResult = { type: 'tool_result', tool_use_id: pc.toolUseId, content: typeof result === 'string' ? result : JSON.stringify(result), ...(isError ? { is_error: true } : {}) };

        const lastUserMsg = [...AiStore.messages].filter(m => m.role === 'user').slice(-1)[0];
        if (lastUserMsg) {
            const idx = lastUserMsg.content.findIndex(c => c.type === 'tool_result' && c.tool_use_id === pc.toolUseId);
            if (idx !== -1) {
                lastUserMsg.content[idx] = toolResult;
            } else {
                lastUserMsg.content.push(toolResult);
            }
        }

        const tools = toolDefinitions();
        const system = AiStore.settings.systemPromptOverride?.trim() || DEFAULT_SYSTEM_PROMPT;

        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
            const internalMessages = AiStore.messages.map(m => ({ role: m.role, content: m.content }));
            const turn = await streamOneTurn(AiStore, {
                provider: AiStore.settings.provider,
                apiKey: AiStore.activeApiKey,
                model: AiStore.activeModel,
                system,
                internalMessages,
                tools,
                signal: abortController?.signal,
                baseUrl: AiStore.settings.openaiCompatibleBaseUrl,
            });
            renderMessages();

            if (turn.toolUses.length === 0) break;

            for (const use of turn.toolUses) {
                const r = await executeTool(use.name, use.input);
                maybeHandleNavigation(r);
                const finalResult = r && typeof r === 'object' && r._requiresConfirmation ? await confirmTool(use.name, use.input) : r;
                const fe = Boolean(finalResult && typeof finalResult === 'object' && 'error' in finalResult);
                AiStore.appendMessage({
                    id: makeId(),
                    role: 'user',
                    content: [{ type: 'tool_result', tool_use_id: use.id, content: typeof finalResult === 'string' ? finalResult : JSON.stringify(finalResult), ...(fe ? { is_error: true } : {}) }],
                    timestamp: Date.now(),
                });
                renderMessages();
            }
        }
    } catch (e) {
        console.error('[AI] Confirm tool error', e);
        AiStore.lastError = e?.message ?? String(e);
        updateErrorUI();
    } finally {
        AiStore.isStreaming = false;
        updatePanelUI();
    }
}

async function rejectPendingTool() {
    const pc = AiStore.pendingConfirmation;
    if (!pc) return;

    AiStore.clearPendingConfirmation();

    const toolResult = { type: 'tool_result', tool_use_id: pc.toolUseId, content: JSON.stringify({ cancelled: true, message: 'User rejected the change' }) };

    const lastUserMsg = [...AiStore.messages].filter(m => m.role === 'user').slice(-1)[0];
    if (lastUserMsg) {
        const idx = lastUserMsg.content.findIndex(c => c.type === 'tool_result' && c.tool_use_id === pc.toolUseId);
        if (idx !== -1) {
            lastUserMsg.content[idx] = toolResult;
        } else {
            lastUserMsg.content.push(toolResult);
        }
    }
    renderMessages();

    AiStore.isStreaming = true;
    updatePanelUI();

    try {
        const tools = toolDefinitions();
        const system = AiStore.settings.systemPromptOverride?.trim() || DEFAULT_SYSTEM_PROMPT;

        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
            const internalMessages = AiStore.messages.map(m => ({ role: m.role, content: m.content }));
            const turn = await streamOneTurn(AiStore, {
                provider: AiStore.settings.provider,
                apiKey: AiStore.activeApiKey,
                model: AiStore.activeModel,
                system,
                internalMessages,
                tools,
                signal: abortController?.signal,
                baseUrl: AiStore.settings.openaiCompatibleBaseUrl,
            });
            renderMessages();
            if (turn.toolUses.length === 0) break;

            for (const use of turn.toolUses) {
                const r = await executeTool(use.name, use.input);
                maybeHandleNavigation(r);
                const finalResult = r && typeof r === 'object' && r._requiresConfirmation ? await confirmTool(use.name, use.input) : r;
                const fe = Boolean(finalResult && typeof finalResult === 'object' && 'error' in finalResult);
                AiStore.appendMessage({
                    id: makeId(),
                    role: 'user',
                    content: [{ type: 'tool_result', tool_use_id: use.id, content: typeof finalResult === 'string' ? finalResult : JSON.stringify(finalResult), ...(fe ? { is_error: true } : {}) }],
                    timestamp: Date.now(),
                });
                renderMessages();
            }
        }
    } catch (e) {
        console.error('[AI] Post-reject stream error', e);
    } finally {
        AiStore.isStreaming = false;
        updatePanelUI();
    }
}

function onConfirmTool(toolUseId) {
    confirmPendingTool();
}

function onRejectTool(toolUseId) {
    rejectPendingTool();
}

function renderSettingsDialog() {
    const isOpen = AiStore.settingsDialogOpen;
    $('#ai-settings-overlay').toggleClass('ai-hidden', !isOpen);
    if (isOpen) {
        populateSettingsForm();
    }
}

function initSettingsDialog() {
    $('#ai-settings-provider').on('change', function() {
        setSettingsVisibility($(this).val());
    });

    $('.ai-chip').on('click', function() {
        const model = $(this).data('model');
        const provider = $('#ai-settings-provider').val();
        if (provider === 'anthropic') $('#ai-settings-anthropic-model').val(model);
        else if (provider === 'openai') $('#ai-settings-openai-model').val(model);
        else if (provider === 'openai-compatible') $('#ai-settings-compat-model').val(model);
    });

    $('#ai-settings-save').on('click', function() {
        saveSettingsFromForm();
        AiStore.closeSettings();
        renderSettingsDialog();
    });

    $('#ai-settings-cancel, #ai-settings-overlay').on('click', function(e) {
        if (e.target === this || e.target === $('#ai-settings-cancel')[0]) {
            AiStore.closeSettings();
            renderSettingsDialog();
        }
    });
}

function initPanelResize() {
    let isResizing = false;

    $('#ai-panel-resizer').on('mousedown touchstart', function(e) {
        e.preventDefault();
        isResizing = true;
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'ew-resize';

        const onMove = (e) => {
            if (!isResizing) return;
            const x = e.touches?.[0]?.clientX ?? e.clientX;
            if (typeof x !== 'number') return;
            setPanelWidth(window.innerWidth - x);
        };

        const onUp = () => {
            isResizing = false;
            document.body.style.userSelect = '';
            document.body.style.cursor = '';
            $(document).off('mousemove.aiResize touchmove.aiResize');
            $(document).off('mouseup.aiResize touchend.aiResize');
        };

        $(document).on('mousemove.aiResize touchmove.aiResize', onMove);
        $(document).on('mouseup.aiResize touchend.aiResize', onUp);
    });

    $('#ai-panel-resizer').on('keydown', function(e) {
        const step = e.shiftKey ? 40 : 10;
        if (e.key === 'ArrowLeft') { e.preventDefault(); setPanelWidth(AiStore.settings.panelWidth + step); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); setPanelWidth(AiStore.settings.panelWidth - step); }
    });
}

const aiChatTab = {};

aiChatTab.initialize = function (callback) {
    if (GUI.active_tab !== this) {
        GUI.active_tab = this;
    }

    const tab = this;

    function process_html() {
        i18n.localize();

        AiStore.isOpen = true;
        updatePanelUI();
        renderMessages();
        renderSettingsDialog();

        const panel = document.getElementById('ai-panel');
        panel.style.width = AiStore.settings.panelWidth + 'px';

        $('#ai-btn-send').on('click', function() {
            const input = $('#ai-chat-input');
            const text = input.val();
            if (text.trim()) {
                input.val('');
                sendUserMessage(text);
            }
        });

        $('#ai-chat-input').on('keydown', function(e) {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                $('#ai-btn-send').trigger('click');
            }
        });

        $('#ai-btn-cancel').on('click', function() {
            if (abortController) abortController.abort();
        });

        $('#ai-btn-clear').on('click', function() {
            AiStore.clearMessages();
            renderMessages();
            updatePanelUI();
        });

        $('#ai-btn-settings, #ai-btn-open-settings').on('click', function() {
            AiStore.openSettings();
            renderSettingsDialog();
        });

        $('#ai-btn-close').on('click', function() {
            AiStore.isOpen = false;
        });

        $('#ai-btn-error-dismiss').on('click', function() {
            AiStore.clearError();
            updateErrorUI();
        });

        $('#ai-btn-error-settings').on('click', function() {
            AiStore.openSettings();
            renderSettingsDialog();
        });

        $('#ai-btn-error-retry').on('click', function() {
            const text = AiStore.retryLastMessage();
            if (text) sendUserMessage(text);
        });

        $('.ai-suggestion').on('click', function() {
            const prompt = $(this).data('prompt');
            if (prompt) sendUserMessage(prompt);
        });

        $('.ai-suggestion[data-prompt="' + SUGGESTIONS[0] + '"]').length;

        initSettingsDialog();
        initPanelResize();

        navigateHandler = function(result) {
            const tabSelector = '.tab_' + result.tab;
            const tabLink = $(tabSelector).find('a');
            if (tabLink.length) {
                tabLink.trigger('click');
            }
        };

        GUI.content_ready(callback);
    }

    import('./ai_chat.html?raw').then(({ default: html }) => {
        GUI.load(html, process_html);
    });
};

aiChatTab.cleanup = function (callback) {
    if (abortController) abortController.abort();
    AiStore.isOpen = false;
    AiStore.clearPendingConfirmation();
    navigateHandler = null;
    if (callback) callback();
};

export default aiChatTab;
