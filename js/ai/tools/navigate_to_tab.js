/**
 * Tool: navigate_to_tab
 * Navigates the configurator to a specific tab and optionally requests a
 * highlight of a field. Returns a navigation descriptor that the chat layer
 * acts on (it triggers the tab click and the highlight bus).
 */
export const VALID_TABS = [
    'setup', 'configuration', 'ports', 'pid_tuning', 'receiver', 'gps',
    'sensors', 'osd', 'cli', 'calibration', 'mixer', 'outputs', 'failsafe',
    'auxiliary', 'logging', 'programming', 'advanced_tuning', 'led_strip',
    'magnetometer', 'adjustments',
];

export const navigateToTab = {
    name: 'navigate_to_tab',
    description: `Navigate to a specific tab in the configurator. Available tabs: ${VALID_TABS.join(', ')}.`,
    parameters: {
        type: 'object',
        properties: {
            tab: {
                type: 'string',
                description: 'The tab name to navigate to.',
                enum: VALID_TABS,
            },
            subTab: {
                type: 'string',
                description: 'Optional sub-tab within the target tab.',
            },
            fieldKey: {
                type: 'string',
                description: 'Optional field (data-ai-field attribute) to highlight after navigation.',
            },
        },
        required: ['tab'],
    },
    async execute({ tab, subTab, fieldKey }) {
        if (!VALID_TABS.includes(tab)) {
            return { error: `Unknown tab "${tab}". Available: ${VALID_TABS.join(', ')}` };
        }
        return {
            _navigate: true,
            tab,
            subTab: subTab || null,
            fieldKey: fieldKey || null,
        };
    },
};

export default navigateToTab;
