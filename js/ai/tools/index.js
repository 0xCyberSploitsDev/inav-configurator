import { readMsp } from './read_msp.js';
import { writeMsp, confirmWriteMsp } from './write_msp.js';
import { navigateToTab } from './navigate_to_tab.js';
import { getFcInfo } from './get_fc_info.js';

/**
 * ALL_TOOLS: every tool the AI assistant can call.
 * One tool per file — import it here and add it to the array.
 */
export const ALL_TOOLS = [
    readMsp,
    writeMsp,
    navigateToTab,
    getFcInfo,
];

const TOOL_BY_NAME = new Map(ALL_TOOLS.map((t) => [t.name, t]));

/**
 * Confirmation handlers, keyed by tool name. A tool whose execute() returns
 * { _requiresConfirmation: true } must register its apply handler here.
 */
const CONFIRM_BY_NAME = {
    write_msp: confirmWriteMsp,
};

export function toolDefinitions() {
    return ALL_TOOLS.map(({ name, description, parameters }) => ({ name, description, parameters }));
}

export async function executeTool(name, input) {
    const tool = TOOL_BY_NAME.get(name);
    if (!tool) {
        return { error: `Unknown tool "${name}". Available: ${ALL_TOOLS.map((t) => t.name).join(', ')}` };
    }
    const safeInput = input && typeof input === 'object' ? input : {};
    try {
        const result = await tool.execute(safeInput);
        if (result === undefined) {
            return { error: `Tool "${name}" returned no result.` };
        }
        return result;
    } catch (e) {
        console.error(`[AI] Tool "${name}" threw`, e);
        return {
            error: `Tool "${name}" threw: ${e?.message ?? String(e)}`,
            ...(e?.stack ? { _stack: e.stack.split('\n').slice(0, 3).join('\n') } : {}),
        };
    }
}

export async function confirmTool(name, input) {
    const fn = CONFIRM_BY_NAME[name];
    if (!fn) {
        return { error: `No confirmation handler for tool "${name}"` };
    }
    const safeInput = input && typeof input === 'object' ? input : {};
    try {
        const result = await fn(safeInput);
        if (result === undefined) {
            return { error: `Tool "${name}" confirmation returned no result.` };
        }
        return result;
    } catch (e) {
        console.error(`[AI] Confirm tool "${name}" threw`, e);
        return {
            error: `Tool "${name}" execution failed: ${e?.message ?? String(e)}`,
            ...(e?.stack ? { _stack: e.stack.split('\n').slice(0, 3).join('\n') } : {}),
        };
    }
}
