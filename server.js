const express = require('express');
const cors = require('cors');
const { spawn } = require('child_process');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Parse traceroute output to extract IPs
function parseTraceroute(output) {
    const lines = output.split('\n');
    const hops = [];
    
    for (const line of lines) {
        // Match lines like: " 1  192.168.1.1 (192.168.1.1)  1.234 ms"
        // or: " 1  router.local (192.168.1.1)  1.234 ms"
        const hopMatch = line.match(/^\s*(\d+)\s+/);
        if (!hopMatch) continue;
        
        const hopNum = parseInt(hopMatch[1]);
        
        // Extract IP address (in parentheses or standalone)
        const ipMatch = line.match(/\((\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\)|(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})/);
        if (!ipMatch) {
            // Check for asterisks (timeout)
            if (line.includes('*')) {
                hops.push({ hop: hopNum, ip: null, rtt: 'timeout' });
            }
            continue;
        }
        
        const ip = ipMatch[1] || ipMatch[2];
        
        // Extract RTT (first timing value)
        const rttMatch = line.match(/(\d+\.?\d*)\s*ms/);
        const rtt = rttMatch ? `${rttMatch[1]} ms` : 'N/A';
        
        // Extract hostname if present
        const hostMatch = line.match(/^\s*\d+\s+(\S+)\s+\(/);
        const hostname = hostMatch ? hostMatch[1] : null;
        
        hops.push({ hop: hopNum, ip, rtt, hostname });
    }
    
    return hops;
}

// Get geolocation for multiple IPs using ip-api.com batch endpoint
async function geolocateIPs(ips) {
    const validIps = ips.filter(ip => ip && !ip.startsWith('192.168.') && !ip.startsWith('10.') && !ip.startsWith('172.'));
    
    if (validIps.length === 0) return {};
    
    try {
        // ip-api.com batch endpoint (free, no API key needed)
        const response = await fetch('http://ip-api.com/batch?fields=status,query,lat,lon,city,country,isp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(validIps)
        });
        
        const results = await response.json();
        const geoMap = {};
        
        for (const result of results) {
            if (result.status === 'success') {
                geoMap[result.query] = {
                    lat: result.lat,
                    lng: result.lon,
                    city: result.city,
                    country: result.country,
                    isp: result.isp
                };
            }
        }
        
        return geoMap;
    } catch (error) {
        console.error('Geolocation error:', error);
        return {};
    }
}

// Get user's approximate location
async function getUserLocation() {
    try {
        const response = await fetch('http://ip-api.com/json/?fields=status,lat,lon,city,country,query');
        const data = await response.json();
        if (data.status === 'success') {
            return {
                lat: data.lat,
                lng: data.lon,
                city: data.city,
                country: data.country,
                ip: data.query
            };
        }
    } catch (error) {
        console.error('User location error:', error);
    }
    return { lat: 0, lng: 0, city: 'Unknown', country: 'Unknown' };
}

// Traceroute API endpoint
app.post('/api/trace', async (req, res) => {
    const { domain } = req.body;
    
    if (!domain) {
        return res.status(400).json({ error: 'Domain is required' });
    }
    
    // Sanitize domain input
    const sanitizedDomain = domain.replace(/[^a-zA-Z0-9.-]/g, '');
    
    try {
        // Get user's location first
        const userLocation = await getUserLocation();
        
        // Try traceroute first, fall back to tracepath if it fails
        let tracerouteOutput = '';
        let useTracepath = false;
        
        await new Promise((resolve, reject) => {
            // Try traceroute with UDP (doesn't require root on most systems)
            const traceroute = spawn('traceroute', ['-n', '-m', '20', '-w', '2', sanitizedDomain]);
            
            let output = '';
            let errorOutput = '';
            
            traceroute.stdout.on('data', (data) => {
                output += data.toString();
            });
            
            traceroute.stderr.on('data', (data) => {
                errorOutput += data.toString();
            });
            
            traceroute.on('close', (code) => {
                if (code !== 0 && output.length < 50) {
                    useTracepath = true;
                }
                tracerouteOutput = output;
                resolve();
            });
            
            traceroute.on('error', () => {
                useTracepath = true;
                resolve();
            });
            
            // Timeout after 60 seconds
            setTimeout(() => {
                traceroute.kill();
                if (output.length > 0) {
                    tracerouteOutput = output;
                }
                resolve();
            }, 60000);
        });
        
        // Fallback to tracepath if traceroute failed
        if (useTracepath || tracerouteOutput.length < 50) {
            await new Promise((resolve) => {
                const tracepath = spawn('tracepath', ['-n', sanitizedDomain]);
                
                let output = '';
                
                tracepath.stdout.on('data', (data) => {
                    output += data.toString();
                });
                
                tracepath.on('close', () => {
                    if (output.length > tracerouteOutput.length) {
                        tracerouteOutput = output;
                    }
                    resolve();
                });
                
                tracepath.on('error', () => {
                    resolve();
                });
                
                setTimeout(() => {
                    tracepath.kill();
                    resolve();
                }, 60000);
            });
        }
        
        if (!tracerouteOutput || tracerouteOutput.length < 20) {
            return res.status(500).json({ error: 'Traceroute failed. Make sure traceroute or tracepath is installed.' });
        }
        
        // Parse the output
        const hops = parseTraceroute(tracerouteOutput);
        
        if (hops.length === 0) {
            return res.status(500).json({ error: 'Could not parse traceroute output', raw: tracerouteOutput });
        }
        
        // Get unique IPs for geolocation
        const uniqueIps = [...new Set(hops.filter(h => h.ip).map(h => h.ip))];
        const geoData = await geolocateIPs(uniqueIps);
        
        // Merge geolocation data with hops
        const enrichedHops = hops.map(hop => {
            if (hop.ip && geoData[hop.ip]) {
                return { ...hop, ...geoData[hop.ip] };
            }
            // For private IPs, use user's location
            if (hop.ip && (hop.ip.startsWith('192.168.') || hop.ip.startsWith('10.') || hop.ip.startsWith('172.'))) {
                return { 
                    ...hop, 
                    lat: userLocation.lat, 
                    lng: userLocation.lng,
                    city: 'Local Network',
                    country: userLocation.country,
                    isLocal: true
                };
            }
            return hop;
        });
        
        // Get destination info (last hop with valid IP)
        const lastValidHop = [...enrichedHops].reverse().find(h => h.lat && h.lng);
        
        res.json({
            domain: sanitizedDomain,
            source: userLocation,
            destination: lastValidHop || null,
            hops: enrichedHops,
            timestamp: new Date().toISOString()
        });
        
    } catch (error) {
        console.error('Trace error:', error);
        res.status(500).json({ error: 'An error occurred during trace', details: error.message });
    }
});

// Health check endpoint
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.listen(PORT, () => {
    console.log(`
    ╔═══════════════════════════════════════════════════════════╗
    ║                                                           ║
    ║   ██████╗ ██╗      ██████╗ ██████╗ ███████╗               ║
    ║  ██╔════╝ ██║     ██╔═══██╗██╔══██╗██╔════╝               ║
    ║  ██║  ███╗██║     ██║   ██║██████╔╝█████╗                 ║
    ║  ██║   ██║██║     ██║   ██║██╔══██╗██╔══╝                 ║
    ║  ╚██████╔╝███████╗╚██████╔╝██████╔╝███████╗               ║
    ║   ╚═════╝ ╚══════╝ ╚═════╝ ╚═════╝ ╚══════╝               ║
    ║                   NET MAPPER                              ║
    ║                                                           ║
    ║   Server running on http://localhost:${PORT}                 ║
    ║                                                           ║
    ╚═══════════════════════════════════════════════════════════╝
    `);
});
