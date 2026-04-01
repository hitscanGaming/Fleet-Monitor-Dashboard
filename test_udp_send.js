const dgram = require('dgram');
const fs = require('fs');

const client = dgram.createSocket('udp4');
const PORT = 8089;
const HOST = process.argv[2] || '127.0.0.1';

// Read the sample data
const sampleData = JSON.parse(fs.readFileSync('DSSAD数据库单个json数据-2025-11.txt', 'utf8'));

console.log('Starting UDP test sender...');

let count = 0;

setInterval(() => {
    // Clone and modify data slightly to simulate movement
    const data = JSON.parse(JSON.stringify(sampleData));
    
    // Simulate changing speed
    data.Global_Planning_Info.Actual_Speed = 20 + Math.sin(count * 0.1) * 30; // 0 to 50
    data.Local_Planning_Info.Speed = data.Global_Planning_Info.Actual_Speed;
    
    // Simulate changing steering
    data.Local_Planning_Info.Angle_Actual = Math.sin(count * 0.05) * 15;
    
    // Simulate ego movement long/lat
    data.Local_Planning_Info.Latitude += Math.sin(count * 0.1) * 0.0001;
    data.Local_Planning_Info.Longitude += Math.cos(count * 0.1) * 0.0001;
    
    // Update timestamp
    data.DateTime = new Date().toISOString();
    
    const message = Buffer.from(JSON.stringify(data));
    
    client.send(message, 0, message.length, PORT, HOST, (err) => {
        if (err) console.error(err);
        process.stdout.write(`\rSent frame ${count}`);
    });
    
    count++;
}, 100); // 10Hz
