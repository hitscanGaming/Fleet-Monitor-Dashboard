/**
 * Vehicle Fleet Monitoring Dashboard - Frontend
 * Multi-vehicle state management + real-time UI
 */

const WS_URL = `ws://${window.location.hostname}:${window.location.port || 3000}`;

// ============================================
// State
// ============================================
let ws;
let isConnected = false;
let selectedVin = null;
let vehicleList = [];
let vehicleDataMap = {}; // VIN -> merged data
let freq = 0;
let udpActive = false;
let tcpActive = false;

// ============================================
// DOM References
// ============================================
const $ = (id) => document.getElementById(id);
const els = {};

function cacheDom() {
    els.connDot = $('connection-dot');
    els.connText = $('connection-text');
    els.dataFreq = $('data-freq');
    els.timestamp = $('timestamp');
    els.udpStatus = $('udp-status');
    els.tcpStatus = $('tcp-status');
    els.vehicleCount = $('vehicle-count');
    els.vehicleList = $('vehicle-list');
    els.noSelection = $('no-selection');
    els.vehicleDetail = $('vehicle-detail');
    els.detailVin = $('detail-vin');
    els.badgeVehicleStatus = $('badge-vehicle-status');
    els.badgeCharging = $('badge-charging');
    els.badgeRunMode = $('badge-run-mode');
    els.srcUdp = $('src-udp');
    els.src32960 = $('src-32960');
    els.speedVal = $('speed-val');
    els.targetSpeedVal = $('target-speed-val');
    els.speedBar = $('speed-bar');
    els.socVal = $('soc-val');
    els.socRingFill = $('soc-ring-fill');
    els.totalVoltageVal = $('total-voltage-val');
    els.totalCurrentVal = $('total-current-val');
    els.alarmLevel = $('alarm-level');
    els.alarmList = $('alarm-list');
    els.canvas = $('birds-eye-canvas');
    els.obsCount = $('obs-count');
    els.motorStatusVal = $('motor-status-val');
    els.motorRpmVal = $('motor-rpm-val');
    els.motorTorqueVal = $('motor-torque-val');
    els.motorTempVal = $('motor-temp-val');
    els.ctrlTempVal = $('ctrl-temp-val');
    els.motorInputVal = $('motor-input-val');
    els.accelVal = $('accel-val');
    els.steerVal = $('steer-val');
    els.headingVal = $('heading-val');
    els.gpsVal = $('gps-val');
    els.satStateVal = $('sat-state-val');
    els.mileageVal = $('mileage-val');
    els.smGlobal = $('sm-global');
    els.smDrive = $('sm-drive');
    els.smLocal = $('sm-local');
    els.roadTypeVal = $('road-type-val');
    els.trafficLightVal = $('traffic-light-val');

    els.maxCellV = $('max-cell-v');
    els.minCellV = $('min-cell-v');
    els.maxTemp = $('max-temp');
    els.minTemp = $('min-temp');
}

// ============================================
// Canvas Setup
// ============================================
let ctx, canvasW, canvasH;
const SCALE = 6;
const EGO_Y_OFFSET = 0.8;

function resizeCanvas() {
    if (!els.canvas) return;
    const container = els.canvas.parentElement;
    els.canvas.width = container.clientWidth;
    els.canvas.height = container.clientHeight - 46;
    canvasW = els.canvas.width;
    canvasH = els.canvas.height;
}

// ============================================
// Initialization
// ============================================
function init() {
    cacheDom();
    ctx = els.canvas.getContext('2d');

    window.addEventListener('resize', resizeCanvas);
    resizeCanvas();
    connectWebSocket();

    // Frequency counter
    setInterval(() => {
        els.dataFreq.textContent = `${freq} Hz`;
        freq = 0;
    }, 1000);

    // Render loop
    requestAnimationFrame(renderCanvas);
}

// ============================================
// WebSocket
// ============================================
function connectWebSocket() {
    ws = new WebSocket(WS_URL);

    ws.onopen = () => {
        isConnected = true;
        els.connDot.classList.add('connected');
        els.connText.textContent = 'Connected';
        els.connText.style.color = 'var(--accent-green)';
    };

    ws.onclose = () => {
        isConnected = false;
        els.connDot.classList.remove('connected');
        els.connText.textContent = 'Disconnected';
        els.connText.style.color = 'var(--text-muted)';
        setTimeout(connectWebSocket, 2000);
    };

    ws.onerror = () => ws.close();

    ws.onmessage = (event) => {
        try {
            const msg = JSON.parse(event.data);
            freq++;

            if (msg.type === 'vehicleList') {
                handleVehicleList(msg.vehicles);
            } else if (msg.type === 'vehicleData') {
                handleVehicleData(msg.vin, msg.data);
            }
        } catch (e) {
            console.error('Parse error:', e);
        }
    };
}

// ============================================
// Vehicle List
// ============================================
function handleVehicleList(vehicles) {
    vehicleList = vehicles;
    els.vehicleCount.textContent = vehicles.length;
    renderVehicleList();
    updateSourceIndicators();
}

function renderVehicleList() {
    if (vehicleList.length === 0) {
        els.vehicleList.innerHTML = '<div class="empty-state">Waiting for vehicles...</div>';
        return;
    }

    // If empty state exists, wipe it
    if (els.vehicleList.querySelector('.empty-state')) {
        els.vehicleList.innerHTML = '';
    }

    vehicleList.forEach(v => {
        let card = document.getElementById(`vcard-${v.vin}`);
        const isActive = selectedVin === v.vin;
        const isCharging = v.chargingStatus && v.chargingStatus !== 'Not Charging';
        const statusClass = isCharging ? 'charging' : (v.online ? 'online' : 'offline');
        const socClass = v.soc > 50 ? 'high' : v.soc > 20 ? 'mid' : 'low';

        if (!card) {
            // Create card if it doesn't exist
            card = document.createElement('div');
            card.id = `vcard-${v.vin}`;
            card.onclick = () => selectVehicle(v.vin);
            
            card.innerHTML = `
                <div class="v-status-dot"></div>
                <div class="v-info">
                    <div class="v-vin">${v.vin}</div>
                    <div class="v-stats">
                        <span class="v-speed"></span>
                        <span class="v-soc"></span>
                    </div>
                </div>
            `;
            els.vehicleList.appendChild(card);
        }

        // Update card state without replacing DOM nodes
        card.className = `vehicle-card ${isActive ? 'active' : ''}`;
        card.querySelector('.v-status-dot').className = `v-status-dot ${statusClass}`;
        card.querySelector('.v-speed').textContent = `${v.speed != null ? v.speed.toFixed(1) : '--'} km/h`;
        
        const socSpan = card.querySelector('.v-soc');
        if (v.soc != null) {
            socSpan.textContent = `${v.soc}%`;
            socSpan.className = `v-soc ${socClass}`;
            socSpan.style.display = 'inline';
        } else {
            socSpan.style.display = 'none';
        }
    });

    // Remove any cards that are no longer in the vehicle list (optional garbage collection)
    const currentVins = new Set(vehicleList.map(v => `vcard-${v.vin}`));
    Array.from(els.vehicleList.children).forEach(child => {
        if (!currentVins.has(child.id)) {
            child.remove();
        }
    });
}

function updateSourceIndicators() {
    // Check if any vehicle has recent UDP or 32960 data
    let anyUdp = false, anyTcp = false;
    const now = Date.now();
    vehicleList.forEach(v => {
        const vData = vehicleDataMap[v.vin];
        if (vData) {
            if (vData.lastUdpTime && now - vData.lastUdpTime < 5000) anyUdp = true;
            if (vData.last32960Time && now - vData.last32960Time < 10000) anyTcp = true;
        }
    });
    els.udpStatus.classList.toggle('active', anyUdp);
    els.tcpStatus.classList.toggle('active', anyTcp);
}

// ============================================
// Vehicle Selection
// ============================================
function selectVehicle(vin) {
    selectedVin = vin;
    els.noSelection.style.display = 'none';
    els.vehicleDetail.style.display = 'flex';
    renderVehicleList();
    resizeCanvas();

    // Update detail immediately if data exists
    const data = vehicleDataMap[vin];
    if (data) {
        updateDetailView(vin, data);
    }
}
// Make globally callable
window.selectVehicle = selectVehicle;

// ============================================
// Vehicle Data Handler
// ============================================
function handleVehicleData(vin, data) {
    vehicleDataMap[vin] = data;

    // Auto-select first vehicle if none selected
    if (!selectedVin && vehicleList.length > 0) {
        selectVehicle(vin);
    }

    if (vin === selectedVin) {
        updateDetailView(vin, data);
    }
}

// ============================================
// Detail View Update
// ============================================
function updateDetailView(vin, data) {
    const udp = data.udpData;
    const ev = data.data32960;

    // VIN & Status
    els.detailVin.textContent = vin;
    updateTimestamp(udp, ev);
    updateSourceTags(data);

    // 32960 EV data
    if (ev && ev.vehicleData) {
        updateStatusBadges(ev.vehicleData);
        updateSOC(ev.vehicleData);
        updateMotor(ev.motorData);
        updateExtremes(ev.extremeData);
        updateAlarms(ev.alarmData);
        if (ev.vehicleData.mileage != null) {
            els.mileageVal.textContent = `${ev.vehicleData.mileage.toFixed(1)} km`;
        }
    } else {
        // No 32960 data — reset all EV fields to placeholders
        reset32960Info();
    }

    // UDP/ADAS data
    if (udp) {
        updateUDPInfo(udp);
    } else {
        // No UDP data — reset all ADAS fields to placeholders
        resetUDPInfo();
    }

    // Speed: prefer UDP actual speed, fallback to 32960, fallback to 0
    const speed = udp?.Global_Planning_Info?.Actual_Speed ?? ev?.vehicleData?.speed ?? 0;
    updateSpeed(speed, udp?.Global_Planning_Info?.Expected_Speed ?? speed);
}

function reset32960Info() {
    els.badgeVehicleStatus.textContent = 'No Data';
    els.badgeVehicleStatus.className = 'status-badge off';
    els.badgeCharging.textContent = 'No Data';
    els.badgeCharging.className = 'status-badge not-charging';
    els.badgeRunMode.textContent = '--';
    els.badgeRunMode.className = 'status-badge';
    els.socVal.textContent = '--';
    els.socRingFill.style.strokeDashoffset = '326.73';
    els.socRingFill.style.stroke = 'rgba(255,255,255,0.1)';
    els.totalVoltageVal.textContent = '-- V';
    els.totalCurrentVal.textContent = '-- A';
    els.mileageVal.textContent = '-- km';
    updateMotor(null);
    updateExtremes(null);
    updateAlarms(null);
}

function resetUDPInfo() {
    els.accelVal.textContent = '-- m/s²';
    els.steerVal.textContent = '--°';
    els.headingVal.textContent = '--°';
    els.gpsVal.textContent = '--, --';
    els.satStateVal.textContent = '--';
    els.satStateVal.style.color = '';
    els.smGlobal.textContent = 'Global: --';
    els.smDrive.textContent = 'Drive: --';
    els.smLocal.textContent = 'Local: --';
    els.roadTypeVal.textContent = '--';
    els.trafficLightVal.textContent = '--';
    els.trafficLightVal.style.color = '';
    els.obsCount.textContent = '0 Obstacles';
}

function updateTimestamp(udp, ev) {
    if (udp) {
        els.timestamp.textContent = udp.DateTime || '--';
    } else if (ev) {
        els.timestamp.textContent = ev.timestamp || '--';
    }
}

function updateSourceTags(data) {
    const now = Date.now();
    const udpActive = data.lastUdpTime && (now - data.lastUdpTime < 5000);
    const tcpActive = data.last32960Time && (now - data.last32960Time < 10000);
    els.srcUdp.classList.toggle('active', udpActive);
    els.src32960.classList.toggle('active', tcpActive);
}

function updateStatusBadges(vd) {
    // Vehicle status
    els.badgeVehicleStatus.textContent = vd.vehicleStatus || '--';
    els.badgeVehicleStatus.className = 'status-badge ' +
        (vd.vehicleStatus === 'ON' ? 'on' : 'off');

    // Charging
    els.badgeCharging.textContent = vd.chargingStatus || '--';
    els.badgeCharging.className = 'status-badge ' +
        (vd.chargingStatusCode === 0x01 || vd.chargingStatusCode === 0x02 ? 'charging' : 'not-charging');

    // Run mode
    els.badgeRunMode.textContent = vd.runMode || '--';
    els.badgeRunMode.className = 'status-badge ' +
        (vd.runMode === 'EV' ? 'ev' : '');
}

function updateSpeed(speed, targetSpeed) {
    const s = Math.max(0, speed).toFixed(0);
    if (els.speedVal.textContent !== s) {
        els.speedVal.textContent = s;
        flashElement(els.speedVal);
    }
    els.targetSpeedVal.textContent = Math.max(0, targetSpeed).toFixed(0);

    const pct = Math.min(100, (speed / 120) * 100);
    els.speedBar.style.width = `${pct}%`;
}

function updateSOC(vd) {
    const soc = vd.soc;
    if (soc != null) {
        els.socVal.textContent = soc;
        // Update ring: circumference = 2 * PI * 52 ≈ 326.73
        const circumference = 326.73;
        const offset = circumference - (circumference * soc / 100);
        els.socRingFill.style.strokeDashoffset = offset;

        // Color based on SOC level
        if (soc > 50) {
            els.socRingFill.style.stroke = 'var(--soc-high)';
        } else if (soc > 20) {
            els.socRingFill.style.stroke = 'var(--soc-mid)';
        } else {
            els.socRingFill.style.stroke = 'var(--soc-low)';
        }
    }

    // Voltage / Current
    els.totalVoltageVal.textContent = vd.totalVoltage != null ? `${vd.totalVoltage.toFixed(1)} V` : '-- V';
    els.totalCurrentVal.textContent = vd.totalCurrent != null ? `${vd.totalCurrent.toFixed(1)} A` : '-- A';
}

function updateMotor(md) {
    if (!md || !md.motors || md.motors.length === 0) {
        els.motorStatusVal.textContent = '--';
        els.motorRpmVal.textContent = '--';
        els.motorTorqueVal.textContent = '-- Nm';
        els.motorTempVal.textContent = '-- °C';
        els.ctrlTempVal.textContent = '-- °C';
        els.motorInputVal.textContent = '-- V / -- A';
        return;
    }

    const m = md.motors[0];
    els.motorStatusVal.textContent = m.status || '--';
    els.motorRpmVal.textContent = m.rpm != null ? `${m.rpm}` : '--';
    els.motorTorqueVal.textContent = m.torque != null ? `${m.torque.toFixed(1)} Nm` : '-- Nm';
    els.motorTempVal.textContent = m.motorTemp != null ? `${m.motorTemp} °C` : '-- °C';
    els.ctrlTempVal.textContent = m.controllerTemp != null ? `${m.controllerTemp} °C` : '-- °C';
    els.motorInputVal.textContent =
        `${m.inputVoltage != null ? m.inputVoltage.toFixed(0) : '--'} V / ${m.inputCurrent != null ? m.inputCurrent.toFixed(1) : '--'} A`;

    // Color motor temp if hot
    if (m.motorTemp != null && m.motorTemp > 80) {
        els.motorTempVal.style.color = 'var(--accent-red)';
    } else if (m.motorTemp != null && m.motorTemp > 60) {
        els.motorTempVal.style.color = 'var(--accent-yellow)';
    } else {
        els.motorTempVal.style.color = '';
    }
}

function updateExtremes(ed) {
    if (!ed) {
        els.maxCellV.textContent = '-- V';
        els.minCellV.textContent = '-- V';
        els.maxTemp.textContent = '-- °C';
        els.minTemp.textContent = '-- °C';
        return;
    }
    els.maxCellV.textContent = `${ed.maxBatteryVoltage.toFixed(3)} V`;
    els.minCellV.textContent = `${ed.minBatteryVoltage.toFixed(3)} V`;
    els.maxTemp.textContent = `${ed.maxTemp} °C`;
    els.minTemp.textContent = `${ed.minTemp} °C`;
}

function updateAlarms(ad) {
    if (!ad || ad.maxAlarmLevel === 0) {
        els.alarmLevel.className = 'alarm-level';
        els.alarmLevel.innerHTML = '<span class="alarm-icon">🛡️</span><span class="alarm-text">No Alarms</span>';
        els.alarmList.innerHTML = '<div class="alarm-ok">All systems normal</div>';
        return;
    }

    const levelClass = ad.maxAlarmLevel >= 3 ? 'danger' : 'warning';
    els.alarmLevel.className = `alarm-level ${levelClass}`;
    els.alarmLevel.innerHTML = `<span class="alarm-icon">${ad.maxAlarmLevel >= 3 ? '🚨' : '⚠️'}</span><span class="alarm-text">Level ${ad.maxAlarmLevel} Alarm</span>`;

    let html = '';
    ad.alarms.forEach(a => {
        html += `<div class="alarm-item ${ad.maxAlarmLevel >= 3 ? 'critical' : ''}">${a}</div>`;
    });
    els.alarmList.innerHTML = html || '<div class="alarm-ok">No active alarms</div>';
}

function updateUDPInfo(udp) {
    const lpi = udp.Local_Planning_Info || {};
    const gpi = udp.Global_Planning_Info || {};
    const obstacles = udp.Obstacle?.Obstacle_Info || [];

    // Dynamics
    els.accelVal.textContent = `${formatFloat(lpi.A_Actual)} m/s²`;
    els.steerVal.textContent = `${formatFloat(lpi.Angle_Actual)}°`;
    els.headingVal.textContent = `${formatFloat(lpi.Heading_Angle)}°`;

    // GPS
    els.gpsVal.textContent = `${formatFloat(lpi.Latitude, '0.0000')}, ${formatFloat(lpi.Longitude, '0.0000')}`;
    els.satStateVal.textContent = getSatStatus(lpi.Satellite_State);
    els.satStateVal.style.color = (lpi.Satellite_State === '4' || lpi.Satellite_State === 4)
        ? 'var(--accent-green)' : 'var(--accent-yellow)';

    // Planning
    els.smGlobal.textContent = `Global: ${gpi.State_Machine || '--'}`;
    els.smDrive.textContent = `Drive: ${gpi.Drive_State_Machine || '--'}`;
    els.smLocal.textContent = `Local: ${gpi.Local_Programming_State_Machine || '--'}`;
    els.roadTypeVal.textContent = lpi.Road_Type || '--';

    // Traffic signal with color
    const signal = gpi.Traffic_Signal || '--';
    els.trafficLightVal.textContent = signal;
    if (signal === 'Green') {
        els.trafficLightVal.style.color = 'var(--accent-green)';
    } else if (signal === 'Red') {
        els.trafficLightVal.style.color = 'var(--accent-red)';
    } else {
        els.trafficLightVal.style.color = '';
    }

    // Obstacle count on canvas badge
    els.obsCount.textContent = `${obstacles.length} Obstacles`;
}

// ============================================
// Helpers
// ============================================
function flashElement(el) {
    el.classList.remove('value-flash');
    void el.offsetWidth;
    el.classList.add('value-flash');
}

function formatFloat(val, def = '0.0') {
    if (val === undefined || val === null) return def;
    return Number(val).toFixed(2);
}

function getSatStatus(code) {
    const map = {
        0: 'No Fix', 1: 'Single', 2: 'DGPS',
        3: 'Dead Reckoning', 4: 'RTK Fixed', 5: 'RTK Float'
    };
    return map[code] || `Code ${code}`;
}

function getObsTypeName(type) {
    const map = {
        1: 'Car', 2: 'Bus', 3: 'Truck', 4: 'Pedestrian', 5: 'Bicycle', 15: 'Static'
    };
    return map[type] || 'Unknown';
}

// ============================================
// Canvas Drawing
// ============================================
function metersToPixels(x, y) {
    const px = canvasW / 2 - (y * SCALE);
    const py = canvasH * EGO_Y_OFFSET - (x * SCALE);
    return { x: px, y: py };
}

function renderCanvas() {
    if (!ctx || !canvasW) {
        requestAnimationFrame(renderCanvas);
        return;
    }

    ctx.clearRect(0, 0, canvasW, canvasH);
    drawGrid();

    const data = selectedVin ? vehicleDataMap[selectedVin] : null;
    const udp = data?.udpData;

    if (!udp) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
        ctx.font = '14px Inter';
        ctx.textAlign = 'center';
        ctx.fillText('Awaiting ADAS data...', canvasW / 2, canvasH / 2);
        requestAnimationFrame(renderCanvas);
        return;
    }

    const eW = udp.Local_Planning_Info?.EGO_WIDTH || 2.0;
    const eL = udp.Local_Planning_Info?.EGO_LENGTH || 5.0;

    // Reference paths
    if (udp.Global_Reference_Path) {
        drawLocalPath(udp, udp.Global_Reference_Path.MainLaneMapPoint, '#4B9EF5');
        drawLocalPath(udp, udp.Global_Reference_Path.PassingLaneMapPoint, '#A78BFA');
    }

    // Obstacles
    const obstacles = udp.Obstacle?.Obstacle_Info || [];
    obstacles.forEach(obs => drawObstacle(obs));

    // Ego
    drawEgo(eL, eW);

    requestAnimationFrame(renderCanvas);
}

function drawGrid() {
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;

    const cx = canvasW / 2;
    const ey = canvasH * EGO_Y_OFFSET;

    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, canvasH);
    ctx.moveTo(0, ey);
    ctx.lineTo(canvasW, ey);
    ctx.stroke();

    for (let r = 10; r <= 80; r += 10) {
        ctx.beginPath();
        ctx.arc(cx, ey, r * SCALE, 0, Math.PI * 2);
        ctx.stroke();

        if (r % 20 === 0) {
            ctx.fillStyle = 'rgba(255,255,255,0.15)';
            ctx.font = '9px Inter';
            ctx.fillText(`${r}m`, cx + 3, ey - (r * SCALE) + 11);
        }
    }
}

function drawLocalPath(udp, points, color) {
    if (!points || points.length === 0) return;

    const lpi = udp.Local_Planning_Info;
    if (!lpi) return;

    const egoE = lpi.EGO_POSX;
    const egoN = lpi.EGO_POSY;
    const egoH = lpi.EGO_HEADING;

    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.shadowBlur = 8;
    ctx.shadowColor = color;

    for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const dx = p.X_Pos - egoE;
        const dy = p.Y_Pos - egoN;
        const fluX = dx * Math.cos(egoH) + dy * Math.sin(egoH);
        const fluY = dy * Math.cos(egoH) - dx * Math.sin(egoH);
        const px = metersToPixels(fluX, fluY);

        if (i === 0) ctx.moveTo(px.x, px.y);
        else ctx.lineTo(px.x, px.y);
    }

    ctx.stroke();
    ctx.shadowBlur = 0;
}

function drawObstacle(obs) {
    const x = obs.X_Dist;
    const y = obs.Y_Dist;
    const w = obs.Obstacle_W || 2;
    const l = obs.Obstacle_L || 4;
    const theta = obs.Theta || 0;

    const p = metersToPixels(x, y);

    const colorMap = {
        1: '#4B9EF5', // Car
        2: '#A78BFA', // Bus
        3: '#F87171', // Truck
        4: '#FBBF24', // Pedestrian
        5: '#2DD4BF', // Bicycle
    };
    const color = colorMap[obs.Obstacle_Type] || '#8B95A8';

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-theta);

    ctx.fillStyle = color;
    ctx.globalAlpha = 0.5;
    ctx.fillRect(-(w * SCALE) / 2, -(l * SCALE) / 2, w * SCALE, l * SCALE);

    ctx.globalAlpha = 1.0;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-(w * SCALE) / 2, -(l * SCALE) / 2, w * SCALE, l * SCALE);

    // Direction
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -(l * SCALE) / 2 - 4);
    ctx.stroke();

    ctx.restore();

    // Label
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = '9px Inter';
    ctx.fillText(`${obs.Obstacle_ID}`, p.x + 8, p.y - 2);
}

function drawEgo(len, wid) {
    const px = canvasW / 2;
    const py = canvasH * EGO_Y_OFFSET;
    const pw = wid * SCALE;
    const pl = len * SCALE;

    ctx.save();
    ctx.translate(px, py);

    ctx.shadowBlur = 16;
    ctx.shadowColor = 'rgba(52, 211, 153, 0.6)';

    ctx.fillStyle = 'rgba(52, 211, 153, 0.7)';
    ctx.fillRect(-pw / 2, -pl / 2, pw, pl);

    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-pw / 2, -pl / 2, pw, pl);

    // Headlight
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath();
    ctx.moveTo(-pw / 2 + 2, -pl / 2);
    ctx.lineTo(pw / 2 - 2, -pl / 2);
    ctx.lineTo(0, -pl / 2 - 4);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
}

// ============================================
// Start
// ============================================
document.addEventListener('DOMContentLoaded', init);
