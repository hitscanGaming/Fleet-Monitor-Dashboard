const dgram = require('dgram');
const WebSocket = require('ws');
const express = require('express');
const path = require('path');
const http = require('http');
const { TCP32960Client } = require('./tcp32960');
const { Simulator } = require('./simulator');

// Configuration
const UDP_PORT = process.env.UDP_PORT || 8089;
const WS_PORT = process.env.WS_PORT || 3000;
const HOST = '0.0.0.0';
const SIMULATE = process.env.SIMULATE === 'true' || process.env.SIMULATE === '1';

// 32960 TCP config
const TCP_HOST = process.env.TCP_HOST || '121.40.151.77';
const TCP_PORT = process.env.TCP_PORT || 8090;
const TCP_USERNAME = process.env.TCP_USERNAME || 'crrccrrccrrc';
const TCP_PASSWORD = process.env.TCP_PASSWORD || '01234567890123456789';

// ==========================================
// Vehicle Data Store (keyed by VIN)
// ==========================================
class VehicleDataStore {
    constructor() {
        this.vehicles = new Map(); // VIN -> { udpData, data32960, lastUdpTime, last32960Time, online }
    }

    getOrCreate(vin) {
        if (!this.vehicles.has(vin)) {
            this.vehicles.set(vin, {
                vin,
                udpData: null,
                data32960: null,
                lastUdpTime: 0,
                last32960Time: 0,
                online: true,
            });
        }
        return this.vehicles.get(vin);
    }

    updateUDP(vin, data) {
        const v = this.getOrCreate(vin);
        v.udpData = data;
        v.lastUdpTime = Date.now();
        v.online = true;
        return v;
    }

    update32960(vin, data) {
        const v = this.getOrCreate(vin);
        v.data32960 = data;
        v.last32960Time = Date.now();
        v.online = true;
        return v;
    }

    setOffline(vin) {
        if (this.vehicles.has(vin)) {
            this.vehicles.get(vin).online = false;
        }
    }

    getVehicleList() {
        const list = [];
        for (const [vin, v] of this.vehicles) {
            list.push({
                vin,
                online: v.online,
                lastUdpTime: v.lastUdpTime,
                last32960Time: v.last32960Time,
                speed: v.udpData?.Global_Planning_Info?.Actual_Speed
                    ?? v.data32960?.vehicleData?.speed
                    ?? null,
                soc: v.data32960?.vehicleData?.soc ?? null,
                chargingStatus: v.data32960?.vehicleData?.chargingStatus ?? null,
                vehicleStatus: v.data32960?.vehicleData?.vehicleStatus ?? null,
            });
        }
        return list;
    }

    getMergedData(vin) {
        const v = this.vehicles.get(vin);
        if (!v) return null;
        return {
            vin,
            online: v.online,
            udpData: v.udpData,
            data32960: v.data32960,
            lastUdpTime: v.lastUdpTime,
            last32960Time: v.last32960Time,
        };
    }
}

const store = new VehicleDataStore();

// ==========================================
// Express + HTTP Server
// ==========================================
const app = express();
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);

// ==========================================
// WebSocket Server
// ==========================================
const wss = new WebSocket.Server({ server });

// Track which VIN each client is subscribed to
const clientSubscriptions = new Map(); // ws -> Set<vin> or '*'

wss.on('connection', (ws) => {
    console.log('[WS] New client connected');
    clientSubscriptions.set(ws, '*'); // Subscribe to all by default

    // Send current vehicle list immediately
    ws.send(JSON.stringify({
        type: 'vehicleList',
        vehicles: store.getVehicleList(),
    }));

    // Send all current vehicle data
    for (const [vin] of store.vehicles) {
        const merged = store.getMergedData(vin);
        if (merged) {
            ws.send(JSON.stringify({
                type: 'vehicleData',
                vin,
                data: merged,
            }));
        }
    }

    ws.on('message', (msg) => {
        try {
            const parsed = JSON.parse(msg.toString());
            if (parsed.type === 'subscribe') {
                clientSubscriptions.set(ws, parsed.vin || '*');
            }
        } catch (e) {
            // Ignore invalid messages
        }
    });

    ws.on('close', () => {
        console.log('[WS] Client disconnected');
        clientSubscriptions.delete(ws);
    });
});

function broadcastVehicleData(vin) {
    const merged = store.getMergedData(vin);
    if (!merged) return;

    const vehicleDataMsg = JSON.stringify({
        type: 'vehicleData',
        vin,
        data: merged,
    });

    const vehicleListMsg = JSON.stringify({
        type: 'vehicleList',
        vehicles: store.getVehicleList(),
    });

    wss.clients.forEach((client) => {
        if (client.readyState !== WebSocket.OPEN) return;
        const sub = clientSubscriptions.get(client);

        // Always send vehicle list updates
        client.send(vehicleListMsg);

        // Send vehicle data if subscribed to this VIN or all
        if (sub === '*' || sub === vin) {
            client.send(vehicleDataMsg);
        }
    });
}

// ==========================================
// UDP Server (ADAS/Perception data)
// ==========================================
const udpServer = dgram.createSocket('udp4');

udpServer.on('error', (err) => {
    console.error(`[UDP] Server error:\n${err.stack}`);
    udpServer.close();
});

udpServer.on('message', (msg, rinfo) => {
    try {
        const jsonData = JSON.parse(msg.toString());
        const vin = jsonData.vin || 'UNKNOWN';
        store.updateUDP(vin, jsonData);
        broadcastVehicleData(vin);
    } catch (error) {
        console.error('[UDP] Error parsing message:', error.message);
    }
});

udpServer.on('listening', () => {
    const address = udpServer.address();
    console.log(`[UDP] Server listening on ${address.address}:${address.port}`);
});

udpServer.bind(UDP_PORT, HOST);

// ==========================================
// 32960 TCP Client
// ==========================================
let tcpClient = null;

if (!SIMULATE) {
    console.log('[32960] Connecting to real server...');
    tcpClient = new TCP32960Client({
        host: TCP_HOST,
        port: TCP_PORT,
        username: TCP_USERNAME,
        password: TCP_PASSWORD,
    });

    tcpClient.on('realtimeData', ({ vin, data }) => {
        console.log(`[32960] Realtime data from VIN: ${vin}`);
        store.update32960(vin, data);
        broadcastVehicleData(vin);
    });

    tcpClient.on('vehicleLogin', ({ vin }) => {
        console.log(`[32960] Vehicle online: ${vin}`);
        store.getOrCreate(vin).online = true;
        broadcastVehicleData(vin);
    });

    tcpClient.on('vehicleLogout', ({ vin }) => {
        console.log(`[32960] Vehicle offline: ${vin}`);
        store.setOffline(vin);
        broadcastVehicleData(vin);
    });

    tcpClient.on('loggedIn', () => {
        console.log('[32960] Platform authenticated, waiting for vehicle data...');
    });

    tcpClient.on('error', (err) => {
        console.error('[32960] Error:', err.message);
    });

    tcpClient.connect();
} else {
    console.log('[Simulator] Running in SIMULATION mode');
}

// ==========================================
// Simulator (for local testing)
// ==========================================
if (SIMULATE) {
    const simulator = new Simulator({ udpPort: UDP_PORT, udpHost: '127.0.0.1' });

    simulator.on('32960Data', (data) => {
        store.update32960(data.vin, data);
        broadcastVehicleData(data.vin);
    });

    simulator.start();

    process.on('SIGINT', () => {
        simulator.stop();
        process.exit(0);
    });
}

// ==========================================
// Start HTTP/WebSocket server
// ==========================================
server.listen(WS_PORT, () => {
    console.log(`[Server] Dashboard running on http://localhost:${WS_PORT}`);
    console.log(`[Server] Mode: ${SIMULATE ? 'SIMULATION' : 'PRODUCTION'}`);
});
