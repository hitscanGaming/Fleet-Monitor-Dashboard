/**
 * Simulation Module
 * Generates mock data for 3 vehicles from both UDP (ADAS) and 32960 (EV status) sources
 */

const dgram = require('dgram');
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');

// 3 distinct simulated vehicles
const SIM_VEHICLES = [
    {
        vin: 'LSGJA52U9AH000001',
        name: 'Bus Route A-01',
        baseSpeed: 35,
        baseLat: 30.325255,
        baseLon: 104.385887,
        baseSoc: 82,
        heading: 331.96,
        routeAngle: 0,
    },
    {
        vin: 'LSGJA52U9AH000002',
        name: 'Bus Route B-05',
        baseSpeed: 28,
        baseLat: 30.330100,
        baseLon: 104.391200,
        baseSoc: 56,
        heading: 120.5,
        routeAngle: Math.PI / 3,
    },
    {
        vin: 'LSGJA52U9AH000003',
        name: 'Bus Route C-12',
        baseSpeed: 0,
        baseLat: 30.318700,
        baseLon: 104.378500,
        baseSoc: 95,
        heading: 45.0,
        routeAngle: Math.PI / 6,
    },
];

// Obstacle type definitions
const OBS_TYPES = [1, 2, 3, 4, 5]; // car, bus, truck, pedestrian, bicycle

class Simulator extends EventEmitter {
    constructor(options = {}) {
        super();
        this.udpPort = options.udpPort || 8089;
        this.udpHost = options.udpHost || '127.0.0.1';
        this.udpClient = dgram.createSocket('udp4');
        this.tick = 0;
        this.intervalId = null;
        this.sampleData = null;

        // Try to load sample data if available
        try {
            const samplePath = path.join(__dirname, 'DSSAD数据库单个json数据-2025-11.txt');
            this.sampleData = JSON.parse(fs.readFileSync(samplePath, 'utf8'));
        } catch (e) {
            console.log('[Simulator] No sample data file found, using generated data');
        }
    }

    start() {
        console.log('[Simulator] Starting simulation for 3 vehicles...');
        
        // Generate data at 10Hz
        this.intervalId = setInterval(() => {
            this.tick++;
            SIM_VEHICLES.forEach((vehicle, idx) => {
                this.generateAndSendUDP(vehicle, idx);
                // 32960 data at 1Hz (every 10th tick)
                if (this.tick % 10 === idx * 3) {
                    this.generate32960Data(vehicle, idx);
                }
            });
        }, 100);

        console.log('[Simulator] Simulation started - 3 vehicles at 10Hz UDP, 1Hz 32960');
    }

    stop() {
        if (this.intervalId) {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }
        this.udpClient.close();
    }

    generateAndSendUDP(vehicle, idx) {
        const t = this.tick * 0.1;
        const data = this.generateUDPData(vehicle, idx, t);
        const message = Buffer.from(JSON.stringify(data));
        
        this.udpClient.send(message, 0, message.length, this.udpPort, this.udpHost, (err) => {
            if (err) console.error('[Simulator] UDP send error:', err.message);
        });
    }

    generateUDPData(vehicle, idx, t) {
        const speedVariation = vehicle.baseSpeed > 0 
            ? vehicle.baseSpeed + Math.sin(t * 0.3 + idx) * 15 
            : Math.max(0, Math.sin(t * 0.05) * 5);
        
        const steerAngle = Math.sin(t * 0.15 + idx * 2) * 12;
        const xOffset = Math.sin(t * 0.02 + idx) * 200;
        const yOffset = Math.cos(t * 0.02 + idx) * 200;

        // Generate 2-6 random obstacles
        const numObstacles = 2 + Math.floor(Math.random() * 5);
        const obstacles = [];
        for (let i = 0; i < numObstacles; i++) {
            const obsType = OBS_TYPES[Math.floor(Math.random() * OBS_TYPES.length)];
            const dist = 10 + Math.random() * 90;
            const lateral = (Math.random() - 0.5) * 20;
            obstacles.push({
                X_Dist: dist,
                Y_Dist: lateral,
                X_RelV: -Math.random() * 15,
                Y_RelV: (Math.random() - 0.5) * 5,
                Theta: (Math.random() - 0.5) * Math.PI * 0.5,
                Obstacle_ID: 800 + idx * 100 + i,
                Obstacle_Type: obsType,
                X_Pos: vehicle.baseLon * 1000 + dist + xOffset,
                Y_Pos: vehicle.baseLat * 1000 + lateral + yOffset,
                X_Speed: Math.random() * 10,
                Y_Speed: (Math.random() - 0.5) * 5,
                Obstacle_W: obsType === 4 ? 0.6 : obsType === 5 ? 1.0 : 1.8 + Math.random(),
                Obstacle_L: obsType === 4 ? 0.6 : obsType === 5 ? 1.8 : 3 + Math.random() * 5,
                Obstacle_Heading: Math.random() * Math.PI * 2,
                Obstacle_Source: 8,
                Obstacle_Spot: [],
            });
        }

        const stateMachines = ['JunctionThrough', 'LaneKeeping', 'Overtaking', 'ParkingApproach', 'StationRemain'];
        const driveMachines = ['StationRemain', 'NormalDrive', 'FollowLead', 'EmergencyStop'];
        const localMachines = ['LANE_KEEPING', 'LANE_CHANGE_LEFT', 'LANE_CHANGE_RIGHT', 'FOLLOW'];
        const roadTypes = ['Straight', 'Turn Right', 'Turn Left'];

        const now = new Date();
        const dateStr = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')} ${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}.${String(now.getMilliseconds()).padStart(3,'0')}`;

        return {
            Requester: 'Upper_PC',
            Type: 'Obstacle_Data',
            vin: vehicle.vin,
            DateTime: dateStr,
            Obstacle: {
                Obstacle_Info: obstacles,
                Obstacle_Num: numObstacles,
            },
            Global_Reference_Path: {
                Path_function: {
                    constant_0: 4962 + idx * 100,
                    Linear_1: 2.99,
                    Quadratic_2: -0.024,
                    Cubic_3: 0.00004,
                },
                Global_Path_Spot: [],
                MainLaneMapPoint: [],
                PassingLaneMapPoint: [],
            },
            Lane_Function: {
                Lane_Right: { Constant_0: 0, Linear_1: 0, Quadratic_2: 0, Cubic_3: 0 },
                Lane_Left: { Constant_0: 0, Linear_1: 0, Quadratic_2: 0, Cubic_3: 0 },
            },
            Local_Planning_Info: {
                Controller_Time: dateStr,
                Run_Time_Mem: `[${(t * 100).toFixed(0)}, 5054]`,
                A0: 4938 + idx * 50,
                A1: 3.42,
                A2: -0.026,
                A3: 0.00004,
                traj_point_num: '100',
                Road_Type: roadTypes[Math.floor(t * 0.1 + idx) % roadTypes.length],
                Satellite_State: '4',
                Heading_Angle: vehicle.heading + Math.sin(t * 0.1) * 5,
                Pitch_Angle: Math.sin(t * 0.05) * 2,
                Longitude: vehicle.baseLon + Math.sin(t * 0.01 + idx) * 0.001,
                Latitude: vehicle.baseLat + Math.cos(t * 0.01 + idx) * 0.001,
                EGO_STATUS: '[1, 0, 1, 4, 1, 1, 0, 0, 1]',
                EGO_POSX: 235 + xOffset,
                EGO_POSY: 4851 + yOffset,
                EGO_WIDTH: 2.3,
                EGO_LENGTH: 6.495,
                EGO_HEADING: 2.06 + Math.sin(t * 0.05) * 0.1,
                Angle_Actual: steerAngle,
                Distance_Err: Math.sin(t * 0.2) * 2,
                A_Rq: (Math.random() - 0.5) * 2,
                A_Actual: (Math.random() - 0.5) * 1.5,
                Angle_Rq: steerAngle + (Math.random() - 0.5) * 2,
                Flu_A0: Math.sin(t * 0.1) * 0.5,
                LaneL_A0: '[0.000, 0.000]',
                LaneL_A1: '[0.000, 0.000]',
                LaneL_A2: '[0.000, 0.000]',
                LaneL_A3: '[0.000, 0.000]',
            },
            Global_Planning_Info: {
                Expected_Speed: speedVariation + 2,
                Actual_Speed: speedVariation,
                Brake_Pedal: speedVariation < 5 ? 30 : 0,
                VCU_Error_Code: '0',
                Planning_Parking_Distance: 50 + Math.random() * 100,
                Stop_Line_Distance: 100 + Math.random() * 900,
                State_Machine: stateMachines[Math.floor(t * 0.05 + idx) % stateMachines.length],
                Map_Pos_Id: `[${119 + idx}, 8]`,
                Map_Route_Id: `[${1 + idx}, 1]`,
                OutofSite_Distance: 76 + Math.random() * 50,
                Stop_Line_State_Machine: 'StopLine_Norm',
                obs_id: obstacles.length > 0 ? `${obstacles[0].Obstacle_ID}_0` : 'none',
                obs_l: '[-5.148, 1.828]',
                obs_size: '[6.685, 2.000]',
                obs_static: 'false',
                obs_rel_pos: '[14.457, -1.804]',
                obs_rel_v: '[-10.342, -6.391]',
                obs_type: 'CAR',
                obs_lon_dis: '12.426',
                obs_v_kmh: '10.973',
                obs_heading: '0.162',
                obs_decision: '[not_set, not_set]',
                Traffic_Signal_Remaining_Time: Math.max(0, 30 - (t % 60)),
                Drive_State_Machine: driveMachines[Math.floor(t * 0.03 + idx) % driveMachines.length],
                Following_Mode: 'GPSFollow',
                Parking_Type: 'BACKUP',
                Minimum_State_Machine: 'PrepareStation',
                Traffic_Signal: t % 60 < 30 ? 'Green' : 'Red',
                Local_Programming_State_Machine: localMachines[Math.floor(t * 0.04 + idx) % localMachines.length],
            },
        };
    }

    generate32960Data(vehicle, idx) {
        const t = this.tick * 0.1;
        
        // Vehicle 3 (idx=2) is parked/charging
        const isCharging = idx === 2;
        const speed = isCharging ? 0 : (vehicle.baseSpeed + Math.sin(t * 0.3 + idx) * 15);
        
        // SOC drains while driving, charges when parked
        const socDrain = isCharging 
            ? Math.min(100, vehicle.baseSoc + (t * 0.05))
            : Math.max(10, vehicle.baseSoc - (t * 0.02));

        const motorRpm = isCharging ? 0 : (2000 + speed * 50 + Math.sin(t) * 200);
        const motorTorque = isCharging ? 0 : (50 + speed * 2 + Math.sin(t * 0.5) * 20);
        const motorTemp = 35 + (speed * 0.3) + Math.sin(t * 0.1) * 5;
        const controllerTemp = 30 + (speed * 0.2) + Math.sin(t * 0.15) * 3;
        
        const totalVoltage = 540 + Math.sin(t * 0.2) * 20;
        const totalCurrent = isCharging ? -(30 + Math.random() * 10) : (speed * 2 + Math.random() * 10);

        const data = {
            vin: vehicle.vin,
            source: '32960',
            timestamp: new Date().toISOString(),
            vehicleData: {
                vehicleStatus: isCharging ? 'OFF' : 'ON',
                chargingStatus: isCharging ? 'Park Charging' : 'Not Charging',
                chargingStatusCode: isCharging ? 0x01 : 0x03,
                runMode: 'EV',
                speed: Math.max(0, speed),
                mileage: 15000 + idx * 5000 + t * 0.5,
                totalVoltage: totalVoltage,
                totalCurrent: totalCurrent,
                soc: Math.round(Math.min(100, Math.max(0, socDrain))),
                dcDcStatus: 'ON',
                gear: isCharging ? 0 : (speed > 0 ? 4 : 1),
                insulationResistance: 5000 + Math.random() * 1000,
                accelPedal: isCharging ? 0 : Math.max(0, speed * 2),
                brakePedal: speed < 5 && !isCharging ? 30 : 0,
            },
            motorData: {
                motorCount: 1,
                motors: [{
                    seq: 1,
                    status: isCharging ? 'OFF' : 'Consuming',
                    controllerTemp: Math.round(controllerTemp),
                    rpm: Math.round(motorRpm),
                    torque: Math.round(motorTorque * 10) / 10,
                    motorTemp: Math.round(motorTemp),
                    inputVoltage: totalVoltage,
                    inputCurrent: totalCurrent,
                }],
            },
            locationData: {
                isValid: true,
                isNorth: true,
                isEast: true,
                longitude: vehicle.baseLon + Math.sin(t * 0.01 + idx) * 0.001,
                latitude: vehicle.baseLat + Math.cos(t * 0.01 + idx) * 0.001,
            },
            extremeData: {
                maxVoltageBatterySubsys: 1,
                maxVoltageBatteryId: 12 + idx,
                maxBatteryVoltage: 4.15 + Math.random() * 0.05,
                minVoltageBatterySubsys: 1,
                minVoltageBatteryId: 45 + idx,
                minBatteryVoltage: 3.85 + Math.random() * 0.05,
                maxTempSubsys: 1,
                maxTempProbeId: 3,
                maxTemp: Math.round(motorTemp + 5),
                minTempSubsys: 1,
                minTempProbeId: 8,
                minTemp: Math.round(motorTemp - 10),
            },
            alarmData: {
                maxAlarmLevel: 0,
                alarms: [],
                faultCounts: { recharge: 0, motor: 0, engine: 0, other: 0 },
            },
        };

        // Occasionally add alarm for vehicle 2
        if (idx === 1 && Math.random() < 0.05) {
            data.alarmData.maxAlarmLevel = 1;
            data.alarmData.alarms = ['Battery High Temp'];
        }

        this.emit('32960Data', data);
    }
}

module.exports = { Simulator, SIM_VEHICLES };
