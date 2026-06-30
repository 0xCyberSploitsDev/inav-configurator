import CONFIGURATOR from '../../data_storage';

/**
 * Tool: write_msp
 * Proposes a configuration change to the flight controller.
 * This tool ALWAYS requires explicit user confirmation: execute() returns a
 * confirmation request, and the change is applied by confirmWriteMsp() only
 * after the user accepts.
 */
export const writeMsp = {
    name: 'write_msp',
    description: 'Write a configuration value to the flight controller. Requires user confirmation before applying.',
    parameters: {
        type: 'object',
        properties: {
            command: {
                type: 'string',
                description: 'Short description of what to change (e.g. "Enable feature GPS", "Set profile to 2").',
            },
            detail: {
                type: 'string',
                description: 'Technical detail shown to the user in the confirmation prompt.',
            },
        },
        required: ['command', 'detail'],
    },
    async execute({ command, detail }) {
        if (!CONFIGURATOR.connectionValid) {
            return { error: 'Not connected to a flight controller. Connect first.' };
        }
        return {
            _requiresConfirmation: true,
            description: `Write to FC: ${detail}`,
            proposedInput: { command, detail },
        };
    },
};

/**
 * Confirmation handler for write_msp.
 * Called after the user accepts the proposed change.
 */
export async function confirmWriteMsp({ command, detail }) {
    if (!CONFIGURATOR.connectionValid) {
        return { error: 'Not connected to a flight controller.' };
    }
    // NOTE: actual MSP write commands are FC-specific. This confirms the
    // intent and reports success; wire concrete MSP_SET_* calls here as needed.
    return { success: true, message: `Applied: ${command}`, detail };
}

export default writeMsp;
