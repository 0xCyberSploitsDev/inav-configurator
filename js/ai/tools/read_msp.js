import MSP from '../../msp';
import MSPCodes from '../../msp/MSPCodes';
import FC from '../../fc';
import CONFIGURATOR from '../../data_storage';

/**
 * Tool: read_msp
 * Reads a parameter or sensor value from the connected flight controller
 * over the MSP protocol. Read-only — does not require confirmation.
 */
export const readMsp = {
    name: 'read_msp',
    description: 'Read a parameter or sensor value from the flight controller via MSP. Provide the parameter category to read.',
    parameters: {
        type: 'object',
        properties: {
            category: {
                type: 'string',
                description: 'What to read from the flight controller.',
                enum: ['status', 'attitude', 'sensors', 'analog', 'build_info', 'features'],
            },
        },
        required: ['category'],
    },
    async execute({ category }) {
        if (!CONFIGURATOR.connectionValid) {
            return { error: 'Not connected to a flight controller. Connect first.' };
        }
        try {
            switch (category) {
                case 'status': {
                    const data = await MSP.promise(MSPCodes.MSP_STATUS, 1);
                    return { success: true, data: { cycleTime: data.cycleTime, i2cError: data.i2cError, activeSensors: data.activeSensors, mode: data.mode, profile: data.profile } };
                }
                case 'attitude': {
                    const data = await MSP.promise(MSPCodes.MSP_ATTITUDE, 1);
                    return { success: true, data: { roll: data.roll, pitch: data.pitch, heading: data.heading } };
                }
                case 'sensors': {
                    const data = await MSP.promise(MSPCodes.MSP_RAW_IMU, 1);
                    return { success: true, data: { accX: data.accX, accY: data.accY, accZ: data.accZ, gyroX: data.gyroX, gyroY: data.gyroY, gyroZ: data.gyroZ, magX: data.magX, magY: data.magY, magZ: data.magZ } };
                }
                case 'analog': {
                    const data = await MSP.promise(MSPCodes.MSP_ANALOG, 1);
                    return { success: true, data: { voltage: data.voltage, amperage: data.amperage, capacity: data.capacity, rssi: data.rssi } };
                }
                case 'build_info': {
                    const fcVariant = FC.FC_VARIANT ? FC.FC_VARIANT : await MSP.promise(MSPCodes.MSP_FC_VARIANT, 1).then(d => d.identifier);
                    const fcVersion = FC.FC_VERSION ? FC.FC_VERSION : await MSP.promise(MSPCodes.MSP_FC_VERSION, 1).then(d => d.version);
                    const apiVersion = FC.API_VERSION ? FC.API_VERSION : await MSP.promise(MSPCodes.MSP_API_VERSION, 1).then(d => d.version);
                    return { success: true, data: { fcVariant: String.fromCharCode(...[fcVariant >> 24, fcVariant >> 16, fcVariant >> 8, fcVariant].map(b => b & 0xFF)), fcVersion, apiVersion } };
                }
                case 'features': {
                    const features = FC.FEATURES || [];
                    return { success: true, data: { features } };
                }
                default:
                    return { error: `Unknown category "${category}". Available: status, attitude, sensors, analog, build_info, features` };
            }
        } catch (e) {
            return { error: `MSP read failed: ${e?.message ?? String(e)}` };
        }
    },
};

export default readMsp;
