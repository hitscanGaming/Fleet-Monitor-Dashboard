/**
 * GB/T 32960.3-2016 TCP Protocol Handler
 * 电动汽车远程服务与管理系统技术规范 - 通信协议及数据格式
 */

const net = require('net');
const EventEmitter = require('events');

// Command IDs
const CMD = {
    VEHICLE_LOGIN:    0x01,
    REALTIME_DATA:    0x02,
    REISSUE_DATA:     0x03,
    VEHICLE_LOGOUT:   0x04,
    PLATFORM_LOGIN:   0x05,
    PLATFORM_LOGOUT:  0x06,
    HEARTBEAT:        0x07,
};

// Response flags
const RESP = {
    SUCCESS: 0x01,
    ERROR:   0x02,
    VIN_DUP: 0x03,
    COMMAND: 0xFE, // command (not response)
};

// Info type tags for real-time data
const INFO_TYPE = {
    VEHICLE_DATA:    0x01,
    MOTOR_DATA:      0x02,
    FUEL_CELL_DATA:  0x03,
    ENGINE_DATA:     0x04,
    LOCATION_DATA:   0x05,
    EXTREME_DATA:    0x06,
    ALARM_DATA:      0x07,
};

class TCP32960Server extends EventEmitter {
    constructor(options = {}) {
        super();
        this.host = options.host || '0.0.0.0';
        this.port = options.port || 8090;
        this.username = options.username || 'crrccrrccrrc';
        this.password = options.password || '01234567890123456789';
        this.server = null;
        this.clients = new Set();
    }

    start() {
        this.server = net.createServer((socket) => {
            this.handleConnection(socket);
        });

        this.server.on('error', (err) => {
            console.error('[32960] Server error:', err.message);
            this.emit('error', err);
        });

        this.server.listen(this.port, this.host, () => {
            console.log(`[32960] Server listening on ${this.host}:${this.port}`);
            this.emit('listening');
        });
    }

    stop() {
        if (this.server) {
            this.server.close();
            this.server = null;
        }
        for (const client of this.clients) {
            client.socket.destroy();
        }
        this.clients.clear();
    }

    handleConnection(socket) {
        console.log(`[32960] Client connected from ${socket.remoteAddress}:${socket.remotePort}`);
        
        const client = {
            socket,
            buffer: Buffer.alloc(0),
            loggedIn: false,
            vin: null
        };
        this.clients.add(client);

        socket.on('data', (data) => {
            client.buffer = Buffer.concat([client.buffer, data]);
            this.processBuffer(client);
        });

        socket.on('close', () => {
            console.log(`[32960] Client disconnected (${client.vin || 'unknown'})`);
            this.clients.delete(client);
            if (client.vin) {
                this.emit('vehicleLogout', { vin: client.vin });
            }
        });

        socket.on('error', (err) => {
            console.error(`[32960] Client error (${client.vin || 'unknown'}): ${err.message}`);
        });
    }

    // ---- Frame Building & Responses ----

    buildResponseFrame(cmd, responseFlag, vin, dataBody) {
        const vinBuf = Buffer.alloc(17, 0x20); // space-padded
        Buffer.from(vin || '00000000000000000', 'ascii').copy(vinBuf);

        const encryption = 0x01; // no encryption
        const dataLen = dataBody ? dataBody.length : 0;

        const frame = Buffer.alloc(24 + dataLen + 1); // +1 for BCC
        frame[0] = 0x23; // #
        frame[1] = 0x23; // #
        frame[2] = cmd;
        frame[3] = responseFlag;
        vinBuf.copy(frame, 4);
        frame[21] = encryption;
        frame.writeUInt16BE(dataLen, 22);

        if (dataBody && dataLen > 0) {
            dataBody.copy(frame, 24);
        }

        let bcc = 0;
        for (let i = 2; i < 24 + dataLen; i++) {
            bcc ^= frame[i];
        }
        frame[24 + dataLen] = bcc;

        return frame;
    }

    sendResponse(client, cmd, responseFlag, dataBody = null) {
        if (!client.socket.destroyed) {
            const frame = this.buildResponseFrame(cmd, responseFlag, client.vin, dataBody);
            client.socket.write(frame);
        }
    }

    // ---- Frame Parsing ----

    processBuffer(client) {
        while (client.buffer.length >= 25) { 
            const startIdx = this.findStartBytes(client.buffer);
            if (startIdx < 0) {
                client.buffer = Buffer.alloc(0);
                return;
            }
            if (startIdx > 0) {
                client.buffer = client.buffer.slice(startIdx);
            }

            if (client.buffer.length < 24) return;

            const dataLen = client.buffer.readUInt16BE(22);
            const frameLen = 24 + dataLen + 1;

            if (client.buffer.length < frameLen) return;

            const frame = client.buffer.slice(0, frameLen);
            client.buffer = client.buffer.slice(frameLen);

            // Verify BCC
            let bcc = 0;
            for (let i = 2; i < frameLen - 1; i++) {
                bcc ^= frame[i];
            }
            if (bcc !== frame[frameLen - 1]) {
                console.warn('[32960] BCC checksum mismatch, skipping frame');
                continue;
            }

            this.handleFrame(client, frame, dataLen);
        }
    }

    findStartBytes(buffer) {
        for (let i = 0; i < buffer.length - 1; i++) {
            if (buffer[i] === 0x23 && buffer[i + 1] === 0x23) {
                return i;
            }
        }
        return -1;
    }

    handleFrame(client, frame, dataLen) {
        const cmd = frame[2];
        const respFlag = frame[3];
        const vin = frame.slice(4, 21).toString('ascii').trim();
        const dataBody = dataLen > 0 ? frame.slice(24, 24 + dataLen) : null;

        if (vin && vin.length > 0 && !client.vin) {
            client.vin = vin;
        }

        switch (cmd) {
            case CMD.PLATFORM_LOGIN:
                console.log(`[32960] Platform Login request received`);
                if (dataBody && dataBody.length >= 40) {
                    const reqUser = dataBody.slice(8, 20).toString('ascii').replace(/\0/g, '');
                    const reqPass = dataBody.slice(20, 40).toString('ascii').replace(/\0/g, '');
                    
                    if (reqUser === this.username && reqPass === this.password) {
                        console.log(`[32960] Platform Login successful for ${reqUser}`);
                        client.loggedIn = true;
                        // Build login response body: timestamp (6) + seq (2)
                        const respBody = dataBody.slice(0, 8); 
                        this.sendResponse(client, CMD.PLATFORM_LOGIN, RESP.SUCCESS, respBody);
                        this.emit('platformLogin', { client });
                    } else {
                        console.warn(`[32960] Platform Login failed! User: ${reqUser}`);
                        this.sendResponse(client, CMD.PLATFORM_LOGIN, RESP.ERROR, dataBody.slice(0, 8));
                        client.socket.destroy();
                    }
                }
                break;

            case CMD.VEHICLE_LOGIN:
                console.log(`[32960] Vehicle login request: ${vin}`);
                client.vin = vin;
                client.loggedIn = true;
                const loginData = this.parseVehicleLogin(dataBody);
                this.sendResponse(client, CMD.VEHICLE_LOGIN, RESP.SUCCESS, dataBody ? dataBody.slice(0, 8) : null);
                this.emit('vehicleLogin', { vin, data: loginData });
                break;

            case CMD.VEHICLE_LOGOUT:
                console.log(`[32960] Vehicle logout: ${vin}`);
                this.sendResponse(client, CMD.VEHICLE_LOGOUT, RESP.SUCCESS, dataBody ? dataBody.slice(0, 8) : null);
                this.emit('vehicleLogout', { vin });
                break;

            case CMD.REALTIME_DATA:
            case CMD.REISSUE_DATA:
                if (dataBody) {
                    const parsed = this.parseRealtimeData(dataBody, vin);
                    this.emit('realtimeData', { vin, data: parsed });
                    // Provide ACK for realtime data if it's a command (0xFE)
                    if (respFlag === RESP.COMMAND) {
                        this.sendResponse(client, cmd, RESP.SUCCESS);
                    }
                }
                break;

            case CMD.HEARTBEAT:
                this.sendResponse(client, CMD.HEARTBEAT, RESP.SUCCESS);
                break;

            default:
                console.log(`[32960] Unknown command: 0x${cmd.toString(16)}, VIN: ${vin}`);
        }
    }

    parseVehicleLogin(data) {
        if (!data || data.length < 8) return {};
        return {
            timestamp: this.parseTimestamp(data, 0),
            loginSeq: data.readUInt16BE(6),
        };
    }

    parseTimestamp(buf, offset) {
        const year = 2000 + buf[offset];
        const month = buf[offset + 1];
        const day = buf[offset + 2];
        const hour = buf[offset + 3];
        const min = buf[offset + 4];
        const sec = buf[offset + 5];
        return `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')} ${String(hour).padStart(2,'0')}:${String(min).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
    }

    // ---- Real-time Data Parsing ----

    parseRealtimeData(data, vin) {
        const result = {
            vin,
            source: '32960',
            timestamp: this.parseTimestamp(data, 0),
        };

        let offset = 6; // After timestamp

        while (offset < data.length) {
            const infoType = data[offset];
            offset++;

            switch (infoType) {
                case INFO_TYPE.VEHICLE_DATA:
                    offset = this.parseVehicleData(data, offset, result);
                    break;
                case INFO_TYPE.MOTOR_DATA:
                    offset = this.parseMotorData(data, offset, result);
                    break;
                case INFO_TYPE.LOCATION_DATA:
                    offset = this.parseLocationData(data, offset, result);
                    break;
                case INFO_TYPE.EXTREME_DATA:
                    offset = this.parseExtremeData(data, offset, result);
                    break;
                case INFO_TYPE.ALARM_DATA:
                    offset = this.parseAlarmData(data, offset, result);
                    break;
                case INFO_TYPE.FUEL_CELL_DATA:
                case INFO_TYPE.ENGINE_DATA:
                    // Skip these for now - variable length
                    offset = data.length; // bail out
                    break;
                default:
                    offset = data.length; // Unknown type, stop
                    break;
            }

            if (offset <= 0 || offset > data.length) break;
        }

        return result;
    }

    parseVehicleData(data, offset, result) {
        if (offset + 20 > data.length) return data.length;

        const vehicleStatus = data[offset]; // 0x01 on, 0x02 off, 0x03 other
        const chargingStatus = data[offset + 1]; // 0x01 park charge, 0x02 drive charge, 0x03 not charging, 0x04 complete
        const runMode = data[offset + 2]; // 0x01 EV, 0x02 hybrid, 0x03 fuel
        const speed = data.readUInt16BE(offset + 3); // 0.1 km/h
        const mileage = data.readUInt32BE(offset + 5); // 0.1 km
        const totalVoltage = data.readUInt16BE(offset + 9); // 0.1 V
        const totalCurrent = data.readUInt16BE(offset + 11); // 0.1 A, offset -1000A
        const soc = data[offset + 13]; // 0-100 %
        const dcDcStatus = data[offset + 14]; // 0x01 on, 0x02 off
        const gearByte = data[offset + 15]; // gear + flags
        const insulationResistance = data.readUInt16BE(offset + 16); // kΩ

        // Acceleration pedal and brake pedal (2 bytes remaining)
        const accelPedal = data[offset + 18]; // 0-100%
        const brakePedal = data[offset + 19]; // 0-100% or status

        result.vehicleData = {
            vehicleStatus: vehicleStatus === 0x01 ? 'ON' : vehicleStatus === 0x02 ? 'OFF' : 'OTHER',
            chargingStatus: this.getChargingStatusText(chargingStatus),
            chargingStatusCode: chargingStatus,
            runMode: runMode === 0x01 ? 'EV' : runMode === 0x02 ? 'HYBRID' : runMode === 0x03 ? 'FUEL' : 'UNKNOWN',
            speed: speed === 0xFFFF ? null : (speed * 0.1),
            mileage: mileage === 0xFFFFFFFF ? null : (mileage * 0.1),
            totalVoltage: totalVoltage === 0xFFFF ? null : (totalVoltage * 0.1),
            totalCurrent: totalCurrent === 0xFFFF ? null : ((totalCurrent * 0.1) - 1000),
            soc: soc === 0xFF ? null : soc,
            dcDcStatus: dcDcStatus === 0x01 ? 'ON' : 'OFF',
            gear: gearByte & 0x0F,
            insulationResistance: insulationResistance,
            accelPedal: accelPedal === 0xFF ? null : accelPedal,
            brakePedal: brakePedal
        };

        return offset + 20;
    }

    getChargingStatusText(code) {
        switch (code) {
            case 0x01: return 'Park Charging';
            case 0x02: return 'Drive Charging';
            case 0x03: return 'Not Charging';
            case 0x04: return 'Charge Complete';
            case 0xFE: return 'Error';
            default: return 'Unknown';
        }
    }

    parseMotorData(data, offset, result) {
        if (offset >= data.length) return data.length;
        const motorCount = data[offset];
        offset++;

        const motors = [];
        for (let i = 0; i < motorCount; i++) {
            if (offset + 12 > data.length) break;

            const motorSeq = data[offset];
            const motorStatus = data[offset + 1]; // 0x01 power consumption, 0x02 generation, 0x03 off, 0x04 ready
            const controllerTemp = data[offset + 2]; // offset -40°C
            const rpm = data.readUInt16BE(offset + 3); // offset -20000
            const torque = data.readUInt16BE(offset + 5); // 0.1 Nm, offset -2000Nm
            const motorTemp = data[offset + 7]; // offset -40°C
            const inputVoltage = data.readUInt16BE(offset + 8); // 0.1 V
            const inputCurrent = data.readUInt16BE(offset + 10); // 0.1 A, offset -1000A

            motors.push({
                seq: motorSeq,
                status: motorStatus === 0x01 ? 'Consuming' : motorStatus === 0x02 ? 'Generating' : motorStatus === 0x03 ? 'OFF' : 'Ready',
                controllerTemp: controllerTemp === 0xFF ? null : (controllerTemp - 40),
                rpm: rpm === 0xFFFF ? null : (rpm - 20000),
                torque: torque === 0xFFFF ? null : ((torque * 0.1) - 2000),
                motorTemp: motorTemp === 0xFF ? null : (motorTemp - 40),
                inputVoltage: inputVoltage === 0xFFFF ? null : (inputVoltage * 0.1),
                inputCurrent: inputCurrent === 0xFFFF ? null : ((inputCurrent * 0.1) - 1000),
            });

            offset += 12;
        }

        result.motorData = { motorCount, motors };
        return offset;
    }

    parseLocationData(data, offset, result) {
        if (offset + 9 > data.length) return data.length;

        const locStatus = data[offset]; // bit flags
        const longitude = data.readUInt32BE(offset + 1); // 10^-6 degrees
        const latitude = data.readUInt32BE(offset + 5); // 10^-6 degrees

        result.locationData = {
            isValid: !(locStatus & 0x01), // bit0: 0=valid GPS
            isNorth: !(locStatus & 0x02), // bit1: 0=north
            isEast: !(locStatus & 0x04),  // bit2: 0=east
            longitude: longitude === 0xFFFFFFFF ? null : (longitude * 0.000001),
            latitude: latitude === 0xFFFFFFFF ? null : (latitude * 0.000001),
        };

        return offset + 9;
    }

    parseExtremeData(data, offset, result) {
        if (offset + 14 > data.length) return data.length;

        result.extremeData = {
            maxVoltageBatterySubsys: data[offset],
            maxVoltageBatteryId: data[offset + 1],
            maxBatteryVoltage: data.readUInt16BE(offset + 2) * 0.001, // mV -> V
            minVoltageBatterySubsys: data[offset + 4],
            minVoltageBatteryId: data[offset + 5],
            minBatteryVoltage: data.readUInt16BE(offset + 6) * 0.001,
            maxTempSubsys: data[offset + 8],
            maxTempProbeId: data[offset + 9],
            maxTemp: data[offset + 10] - 40, // offset -40
            minTempSubsys: data[offset + 11],
            minTempProbeId: data[offset + 12],
            minTemp: data[offset + 13] - 40,
        };

        return offset + 14;
    }

    parseAlarmData(data, offset, result) {
        if (offset + 4 > data.length) return data.length;

        const maxAlarmLevel = data[offset]; // 0-3, 0=no alarm
        const generalAlarmFlags = data.readUInt32BE(offset + 1);

        // Parse alarm flag bits
        const alarms = [];
        const alarmNames = [
            'Temp Differential', 'Battery High Temp', 'EV Storage Overvoltage',
            'EV Storage Undervoltage', 'SOC Low', 'Cell Overvoltage',
            'Cell Undervoltage', 'SOC Too High', 'SOC Jump', 'EV Storage Mismatch',
            'Cell Consistency', 'Insulation', 'DC-DC Temp', 'Brake System',
            'DC-DC Status', 'Motor Controller Temp', 'High Voltage Interlock',
            'Motor Temp'
        ];
        for (let i = 0; i < 18; i++) {
            if (generalAlarmFlags & (1 << i)) {
                alarms.push(alarmNames[i] || `Alarm_${i}`);
            }
        }

        offset += 5;

        // Rechargeable storage fault count (variable length - skip for safety)
        let rechargeFaultCount = 0;
        if (offset < data.length) {
            rechargeFaultCount = data[offset];
            offset += 1 + rechargeFaultCount * 4;
        }
        // Motor fault count
        let motorFaultCount = 0;
        if (offset < data.length) {
            motorFaultCount = data[offset];
            offset += 1 + motorFaultCount * 4;
        }
        // Engine fault count
        let engineFaultCount = 0;
        if (offset < data.length) {
            engineFaultCount = data[offset];
            offset += 1 + engineFaultCount * 4;
        }
        // Other fault count
        let otherFaultCount = 0;
        if (offset < data.length) {
            otherFaultCount = data[offset];
            offset += 1 + otherFaultCount * 4;
        }

        result.alarmData = {
            maxAlarmLevel,
            alarms,
            faultCounts: {
                recharge: rechargeFaultCount,
                motor: motorFaultCount,
                engine: engineFaultCount,
                other: otherFaultCount,
            }
        };

        return offset;
    }
}

module.exports = { TCP32960Server, CMD, INFO_TYPE };
