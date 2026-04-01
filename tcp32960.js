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

class TCP32960Client extends EventEmitter {
    constructor(options = {}) {
        super();
        this.host = options.host || '121.40.151.77';
        this.port = options.port || 8090;
        this.username = options.username || 'crrc';
        this.password = options.password || '123';
        this.socket = null;
        this.connected = false;
        this.loggedIn = false;
        this.buffer = Buffer.alloc(0);
        this.reconnectTimer = null;
        this.heartbeatTimer = null;
        this.sequenceNum = 1;
    }

    connect() {
        if (this.socket) {
            this.socket.destroy();
        }

        console.log(`[32960] Connecting to ${this.host}:${this.port}...`);
        this.socket = new net.Socket();

        this.socket.connect(this.port, this.host, () => {
            console.log('[32960] TCP connected');
            this.connected = true;
            this.emit('connected');
            this.platformLogin();
        });

        this.socket.on('data', (data) => {
            this.buffer = Buffer.concat([this.buffer, data]);
            this.processBuffer();
        });

        this.socket.on('close', () => {
            console.log('[32960] TCP connection closed');
            this.connected = false;
            this.loggedIn = false;
            this.stopHeartbeat();
            this.emit('disconnected');
            this.scheduleReconnect();
        });

        this.socket.on('error', (err) => {
            console.error('[32960] TCP error:', err.message);
            this.emit('error', err);
        });
    }

    disconnect() {
        this.stopHeartbeat();
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        if (this.socket) {
            this.socket.destroy();
            this.socket = null;
        }
        this.connected = false;
        this.loggedIn = false;
    }

    scheduleReconnect() {
        if (this.reconnectTimer) return;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.connect();
        }, 5000);
    }

    // ---- Frame Building ----

    buildFrame(cmd, responseFlag, vin, dataBody) {
        // VIN must be 17 bytes, padded with spaces
        const vinBuf = Buffer.alloc(17, 0x20); // space-padded
        Buffer.from(vin || '', 'ascii').copy(vinBuf);

        const encryption = 0x01; // no encryption
        const dataLen = dataBody ? dataBody.length : 0;

        // Header: ## (2) + cmd (1) + resp (1) + VIN (17) + encrypt (1) + datalen (2) = 24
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

        // BCC checksum: XOR bytes from cmd to end of data
        let bcc = 0;
        for (let i = 2; i < 24 + dataLen; i++) {
            bcc ^= frame[i];
        }
        frame[24 + dataLen] = bcc;

        return frame;
    }

    platformLogin() {
        console.log('[32960] Sending platform login...');
        const now = new Date();
        // Data body: timestamp (6 bytes) + seq (2) + username (12 bytes) + password (20 bytes)
        const body = Buffer.alloc(40);
        body[0] = now.getFullYear() - 2000;
        body[1] = now.getMonth() + 1;
        body[2] = now.getDate();
        body[3] = now.getHours();
        body[4] = now.getMinutes();
        body[5] = now.getSeconds();
        body.writeUInt16BE(this.sequenceNum++, 6);

        // Username: 12 bytes
        const userBuf = Buffer.alloc(12, 0x00);
        Buffer.from(this.username, 'ascii').copy(userBuf);
        userBuf.copy(body, 8);

        // Password: 20 bytes
        const passBuf = Buffer.alloc(20, 0x00);
        Buffer.from(this.password, 'ascii').copy(passBuf);
        passBuf.copy(body, 20);

        const frame = this.buildFrame(CMD.PLATFORM_LOGIN, RESP.COMMAND, '', body);
        this.socket.write(frame);
    }

    sendHeartbeat() {
        if (!this.connected) return;
        const frame = this.buildFrame(CMD.HEARTBEAT, RESP.COMMAND, '', Buffer.alloc(0));
        this.socket.write(frame);
    }

    startHeartbeat() {
        this.stopHeartbeat();
        this.heartbeatTimer = setInterval(() => {
            this.sendHeartbeat();
        }, 30000); // Every 30 seconds
    }

    stopHeartbeat() {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
    }

    // ---- Frame Parsing ----

    processBuffer() {
        while (this.buffer.length >= 25) { // Minimum frame: 24 header + 1 BCC
            // Find start bytes ##
            const startIdx = this.findStartBytes();
            if (startIdx < 0) {
                this.buffer = Buffer.alloc(0);
                return;
            }
            if (startIdx > 0) {
                this.buffer = this.buffer.slice(startIdx);
            }

            if (this.buffer.length < 24) return; // Need more data

            const dataLen = this.buffer.readUInt16BE(22);
            const frameLen = 24 + dataLen + 1; // header + data + BCC

            if (this.buffer.length < frameLen) return; // Need more data

            const frame = this.buffer.slice(0, frameLen);
            this.buffer = this.buffer.slice(frameLen);

            // Verify BCC
            let bcc = 0;
            for (let i = 2; i < frameLen - 1; i++) {
                bcc ^= frame[i];
            }
            if (bcc !== frame[frameLen - 1]) {
                console.warn('[32960] BCC checksum mismatch, skipping frame');
                continue;
            }

            this.handleFrame(frame, dataLen);
        }
    }

    findStartBytes() {
        for (let i = 0; i < this.buffer.length - 1; i++) {
            if (this.buffer[i] === 0x23 && this.buffer[i + 1] === 0x23) {
                return i;
            }
        }
        return -1;
    }

    handleFrame(frame, dataLen) {
        const cmd = frame[2];
        const respFlag = frame[3];
        const vin = frame.slice(4, 21).toString('ascii').trim();
        const dataBody = dataLen > 0 ? frame.slice(24, 24 + dataLen) : null;

        switch (cmd) {
            case CMD.PLATFORM_LOGIN:
                if (respFlag === RESP.SUCCESS) {
                    console.log('[32960] Platform login successful!');
                    this.loggedIn = true;
                    this.startHeartbeat();
                    this.emit('loggedIn');
                } else {
                    console.error('[32960] Platform login failed, response:', respFlag);
                    this.emit('loginFailed', respFlag);
                }
                break;

            case CMD.VEHICLE_LOGIN:
                console.log(`[32960] Vehicle login: ${vin}`);
                this.emit('vehicleLogin', { vin, data: this.parseVehicleLogin(dataBody) });
                break;

            case CMD.VEHICLE_LOGOUT:
                console.log(`[32960] Vehicle logout: ${vin}`);
                this.emit('vehicleLogout', { vin });
                break;

            case CMD.REALTIME_DATA:
            case CMD.REISSUE_DATA:
                if (dataBody) {
                    const parsed = this.parseRealtimeData(dataBody, vin);
                    this.emit('realtimeData', { vin, data: parsed });
                }
                break;

            case CMD.HEARTBEAT:
                // Heartbeat response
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

module.exports = { TCP32960Client, CMD, INFO_TYPE };
