const state = {
    request: null,
    _listeners: [],
};

let nonce = 0;

export function requestHighlight(payload) {
    if (!payload || !payload.tab) return;
    nonce += 1;
    state.request = {
        tab: payload.tab,
        subTab: payload.subTab ?? null,
        fieldKey: payload.fieldKey ?? null,
        nonce,
    };
    for (const fn of state._listeners) fn(state.request);
}

export function clearHighlight() {
    state.request = null;
    for (const fn of state._listeners) fn(null);
}

export function onHighlight(callback) {
    state._listeners.push(callback);
    return () => {
        state._listeners = state._listeners.filter(f => f !== callback);
    };
}

export function getHighlightState() {
    return state.request;
}
