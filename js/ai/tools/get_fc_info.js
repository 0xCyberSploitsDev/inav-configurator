import MSP from '../../msp';
import MSPCodes from '../../msp/MSPCodes';
import CONFIGURATOR from '../../data_storage';

/**
 * Tool: get_fc_info
 * Returns identifying information about the connected flight controller
 * (firmware variant, version, API version, basic status). Read-only.
 */
export const getFcInfo = {
    name: 'get_fc_info',
    description: 'Returns information about the connected flight controller (firmware variant, version, API version, status).',
    parameters: {
        type: 'object',
        properties: {},
    },
    async execute() {
        if (!CONFIGURATOR.connectionValid) {
            return { error: 'Not connected to a flight controller.' };
        }
        try {
            const fcVariant = await MSP.promise(MSPCodes.MSP_FC_VARIANT, 1);
            const fcVersion = await MSP.promise(MSPCodes.MSP_FC_VERSION, 1);
            const apiVersion = await MSP.promise(MSPCodes.MSP_API_VERSION, 1);
            const status = await MSP.promise(MSPCodes.MSP_STATUS, 1);
            return {
                success: true,
                data: {
                    identifier: String.fromCharCode(...[fcVariant.identifier >> 24, fcVariant.identifier >> 16, fcVariant.identifier >> 8, fcVariant.identifier].map(b => b & 0xFF)),
                    version: `${fcVersion.versionMajor}.${fcVersion.versionMinor}.${fcVersion.versionPatchLevel}`,
                    apiVersion: `${apiVersion.versionMajor}.${apiVersion.versionMinor}`,
                    flightControllerIdentifier: fcVariant.flightControllerIdentifier,
                    cycleTime: status.cycleTime,
                    activeSensors: status.activeSensors,
                    profile: status.profile,
                },
            };
        } catch (e) {
            return { error: `Failed to get FC info: ${e?.message ?? String(e)}` };
        }
    },
};

export default getFcInfo;
