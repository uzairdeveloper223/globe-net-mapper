// ============================================
// GLOBE NET MAPPER - Main Application
// ============================================

// Global variables
let globe;
let currentArcs = [];
let currentPoints = [];
let hopDataMap = []; // Store hop data for tooltip lookup
let isTracing = false;

// DOM Elements
const domainInput = document.getElementById('domain-input');
const traceForm = document.getElementById('trace-form');
const traceBtn = document.getElementById('trace-btn');
const loadingOverlay = document.getElementById('loading-overlay');
const loadingText = document.getElementById('loading-text');
const progressBar = document.getElementById('progress-bar');
const statusText = document.getElementById('status-text');
const traceInfo = document.getElementById('trace-info');
const hopList = document.getElementById('hop-list');
const hopCountEl = document.getElementById('hop-count');
const totalDistanceEl = document.getElementById('total-distance');
const totalLatencyEl = document.getElementById('total-latency');
const togglePanelBtn = document.getElementById('toggle-panel');
const infoPanel = document.getElementById('info-panel');
const nodeTooltip = document.getElementById('node-tooltip');
const tooltipContent = document.getElementById('tooltip-content');
const tooltipClose = document.getElementById('tooltip-close');

// ============================================
// MATRIX BACKGROUND
// ============================================

function initMatrixBackground() {
    const canvas = document.getElementById('matrix-bg');
    const ctx = canvas.getContext('2d');

    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const chars = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン0123456789ABCDEF';
    const charArray = chars.split('');
    const fontSize = 14;
    const columns = canvas.width / fontSize;
    const drops = [];

    for (let i = 0; i < columns; i++) {
        drops[i] = Math.random() * -100;
    }

    function draw() {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.05)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.fillStyle = '#00ff00';
        ctx.font = fontSize + 'px monospace';

        for (let i = 0; i < drops.length; i++) {
            const char = charArray[Math.floor(Math.random() * charArray.length)];
            ctx.fillText(char, i * fontSize, drops[i] * fontSize);

            if (drops[i] * fontSize > canvas.height && Math.random() > 0.975) {
                drops[i] = 0;
            }
            drops[i]++;
        }
    }

    setInterval(draw, 50);

    window.addEventListener('resize', () => {
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
    });
}

// ============================================
// GLOBE INITIALIZATION
// ============================================

function initGlobe() {
    const container = document.getElementById('globe-container');

    globe = Globe()
        .globeImageUrl('//unpkg.com/three-globe/example/img/earth-night.jpg')
        .bumpImageUrl('//unpkg.com/three-globe/example/img/earth-topology.png')
        .backgroundImageUrl('//unpkg.com/three-globe/example/img/night-sky.png')
        .showAtmosphere(true)
        .atmosphereColor('#00ff00')
        .atmosphereAltitude(0.15)
        // Points configuration
        .pointsData([])
        .pointColor(() => '#00ff00')
        .pointAltitude(0.01)
        .pointRadius(0.5)
        .pointsMerge(false)
        // Arcs configuration
        .arcsData([])
        .arcColor(() => ['#00ff00', '#39ff14'])
        .arcAltitudeAutoScale(0.4)
        .arcStroke(0.5)
        .arcDashLength(0.5)
        .arcDashGap(0.1)
        .arcDashAnimateTime(2000)
        // Labels configuration
        .labelsData([])
        .labelText('label')
        .labelSize(1.5)
        .labelDotRadius(0.4)
        .labelColor(() => 'rgba(0, 255, 0, 0.8)')
        .labelResolution(2)
        // Point click handler
        .onPointClick((point, event) => {
            showNodeTooltip(point, event);
        })
        (container);

    // Set initial camera position
    globe.pointOfView({ lat: 20, lng: 0, altitude: 2.5 });

    // Enable auto-rotation
    globe.controls().autoRotate = true;
    globe.controls().autoRotateSpeed = 0.5;

    // Pause rotation on interaction
    container.addEventListener('mousedown', () => {
        globe.controls().autoRotate = false;
    });

    container.addEventListener('mouseup', () => {
        setTimeout(() => {
            globe.controls().autoRotate = true;
        }, 5000);
    });

    // Touch events for mobile
    container.addEventListener('touchstart', () => {
        globe.controls().autoRotate = false;
    });

    container.addEventListener('touchend', () => {
        setTimeout(() => {
            globe.controls().autoRotate = true;
        }, 5000);
    });
}

// ============================================
// TRACE FUNCTIONS
// ============================================

async function performTrace(domain) {
    if (isTracing) return;
    isTracing = true;

    // Show loading
    showLoading('INITIATING TRACE...');
    updateProgress(10);
    setStatus('TRACING');

    // Clear previous data
    clearTraceData();

    try {
        updateLoadingText('RUNNING TRACEROUTE...');
        updateProgress(30);

        const response = await fetch('/api/trace', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ domain })
        });

        updateProgress(60);

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.error || 'Trace failed');
        }

        const data = await response.json();
        updateLoadingText('PROCESSING DATA...');
        updateProgress(80);

        // Display trace info
        displayTraceInfo(data);

        // Animate hops onto globe
        await animateHops(data);

        updateProgress(100);
        setStatus('TRACE COMPLETE');

        // Focus globe on destination
        if (data.destination) {
            globe.pointOfView({
                lat: data.destination.lat,
                lng: data.destination.lng,
                altitude: 2
            }, 1500);
        }

    } catch (error) {
        console.error('Trace error:', error);
        setStatus('ERROR');
        traceInfo.innerHTML = `<p style="color: #ff0040;">Error: ${error.message}</p>`;
    } finally {
        hideLoading();
        isTracing = false;
    }
}

function displayTraceInfo(data) {
    let html = `
        <p><span style="color: #006600;">Target:</span> ${data.domain}</p>
        <p><span style="color: #006600;">Source:</span> ${data.source.city}, ${data.source.country}</p>
    `;

    if (data.destination) {
        html += `<p><span style="color: #006600;">Destination:</span> ${data.destination.city || 'Unknown'}, ${data.destination.country || 'Unknown'}</p>`;
    }

    html += `<p><span style="color: #006600;">Timestamp:</span> ${new Date(data.timestamp).toLocaleString()}</p>`;

    traceInfo.innerHTML = html;
}

async function animateHops(data) {
    const hops = data.hops.filter(h => h.lat && h.lng);
    const source = data.source;

    if (hops.length === 0) {
        hopList.innerHTML = '<p style="color: #ff0040;">No geolocation data available for hops</p>';
        return;
    }

    let prevLat = source.lat;
    let prevLng = source.lng;
    let totalDistance = 0;
    let totalLatency = 0;

    for (let i = 0; i < hops.length; i++) {
        const hop = hops[i];

        // Calculate distance
        const distance = calculateDistance(prevLat, prevLng, hop.lat, hop.lng);
        totalDistance += distance;

        // Parse latency
        if (hop.rtt && hop.rtt !== 'timeout') {
            const rttNum = parseFloat(hop.rtt);
            if (!isNaN(rttNum)) totalLatency += rttNum;
        }

        // Add arc
        const arc = {
            startLat: prevLat,
            startLng: prevLng,
            endLat: hop.lat,
            endLng: hop.lng,
            color: ['#00ff00', '#39ff14']
        };
        currentArcs.push(arc);
        globe.arcsData([...currentArcs]);

        // Add point with all hop data for tooltip
        const point = {
            lat: hop.lat,
            lng: hop.lng,
            size: 0.5,
            color: '#00ff00',
            // Store hop data for tooltip
            hopNum: hop.hop || (i + 1),
            ip: hop.ip,
            city: hop.city,
            country: hop.country,
            rtt: hop.rtt,
            isp: hop.isp,
            isLocal: hop.isLocal
        };
        currentPoints.push(point);
        hopDataMap.push(point);
        globe.pointsData([...currentPoints]);

        // Add hop to list
        addHopToList(hop, i + 1);

        // Update stats
        hopCountEl.textContent = i + 1;
        totalDistanceEl.textContent = formatDistance(totalDistance);
        totalLatencyEl.textContent = totalLatency.toFixed(1) + ' ms';

        // Update previous position
        prevLat = hop.lat;
        prevLng = hop.lng;

        // Small delay for animation effect
        await sleep(150);
    }
}

function addHopToList(hop, num) {
    const item = document.createElement('div');
    item.className = `hop-item ${hop.rtt === 'timeout' ? 'timeout' : ''}`;
    item.style.animationDelay = `${num * 0.05}s`;

    const location = hop.city && hop.country
        ? `${hop.city}, ${hop.country}`
        : (hop.isLocal ? 'Local Network' : 'Unknown');

    item.innerHTML = `
        <div class="hop-number">${hop.hop || num}</div>
        <div class="hop-details">
            <div class="hop-ip">${hop.ip || '*'}</div>
            <div class="hop-location">${location}</div>
        </div>
        <div class="hop-rtt">${hop.rtt || 'N/A'}</div>
    `;

    hopList.appendChild(item);

    // Scroll to bottom
    const panelContent = document.getElementById('panel-content');
    panelContent.scrollTop = panelContent.scrollHeight;
}

function clearTraceData() {
    currentArcs = [];
    currentPoints = [];
    hopDataMap = [];
    globe.arcsData([]);
    globe.pointsData([]);
    hopList.innerHTML = '';
    hopCountEl.textContent = '0';
    totalDistanceEl.textContent = '0 km';
    totalLatencyEl.textContent = '0 ms';
    hideNodeTooltip();
}

// ============================================
// UTILITY FUNCTIONS
// ============================================

function calculateDistance(lat1, lng1, lat2, lng2) {
    const R = 6371; // Earth's radius in km
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

function toRad(deg) {
    return deg * Math.PI / 180;
}

function formatDistance(km) {
    if (km < 1) return Math.round(km * 1000) + ' m';
    if (km < 1000) return Math.round(km) + ' km';
    return (km / 1000).toFixed(1) + 'k km';
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function showLoading(text) {
    loadingText.textContent = text;
    progressBar.style.width = '0%';
    loadingOverlay.classList.add('active');
}

function hideLoading() {
    loadingOverlay.classList.remove('active');
}

function updateLoadingText(text) {
    loadingText.textContent = text;
}

function updateProgress(percent) {
    progressBar.style.width = percent + '%';
}

function setStatus(text) {
    statusText.textContent = text;

    // Change pulse color based on status
    const pulse = document.querySelector('.pulse');
    if (text === 'TRACING') {
        pulse.style.background = '#ffff00';
        pulse.style.boxShadow = '0 0 10px rgba(255, 255, 0, 0.5)';
    } else if (text === 'ERROR') {
        pulse.style.background = '#ff0040';
        pulse.style.boxShadow = '0 0 10px rgba(255, 0, 64, 0.5)';
    } else {
        pulse.style.background = '#00ff00';
        pulse.style.boxShadow = '0 0 10px rgba(0, 255, 0, 0.5)';
    }
}

// ============================================
// NODE TOOLTIP FUNCTIONS
// ============================================

function showNodeTooltip(point, event) {
    // Build tooltip content
    const location = point.city && point.country
        ? `${point.city}, ${point.country}`
        : (point.isLocal ? 'Local Network' : 'Unknown');

    let html = `
        <div class="tooltip-row">
            <span class="tooltip-label">Hop #</span>
            <span class="tooltip-value">${point.hopNum}</span>
        </div>
        <div class="tooltip-row">
            <span class="tooltip-label">IP Address</span>
            <span class="tooltip-value ip">${point.ip || 'N/A'}</span>
        </div>
        <div class="tooltip-row">
            <span class="tooltip-label">Location</span>
            <span class="tooltip-value location">${location}</span>
        </div>
        <div class="tooltip-row">
            <span class="tooltip-label">Latency</span>
            <span class="tooltip-value rtt">${point.rtt || 'N/A'}</span>
        </div>
    `;

    if (point.isp) {
        html += `
            <div class="tooltip-row">
                <span class="tooltip-label">ISP</span>
                <span class="tooltip-value isp">${point.isp}</span>
            </div>
        `;
    }

    html += `
        <div class="tooltip-row">
            <span class="tooltip-label">Coordinates</span>
            <span class="tooltip-value">${point.lat.toFixed(4)}, ${point.lng.toFixed(4)}</span>
        </div>
    `;

    tooltipContent.innerHTML = html;

    // Position tooltip near the click
    const tooltipWidth = 300;
    const tooltipHeight = 250;
    let left = event.clientX - tooltipWidth / 2;
    let top = event.clientY - tooltipHeight - 20;

    // Keep within viewport bounds
    if (left < 10) left = 10;
    if (left + tooltipWidth > window.innerWidth - 10) {
        left = window.innerWidth - tooltipWidth - 10;
    }
    if (top < 10) {
        top = event.clientY + 20; // Show below if no room above
    }

    nodeTooltip.style.left = left + 'px';
    nodeTooltip.style.top = top + 'px';
    nodeTooltip.classList.add('active');

    // Pause rotation when viewing tooltip
    globe.controls().autoRotate = false;
}

function hideNodeTooltip() {
    nodeTooltip.classList.remove('active');
}

// ============================================
// EVENT LISTENERS
// ============================================

// Form submission
traceForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const domain = domainInput.value.trim();
    if (domain) {
        performTrace(domain);
    }
});

// Quick target buttons
document.querySelectorAll('.quick-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const domain = btn.dataset.domain;
        domainInput.value = domain;
        performTrace(domain);
    });
});

// Panel toggle
togglePanelBtn.addEventListener('click', () => {
    infoPanel.classList.toggle('minimized');
    togglePanelBtn.textContent = infoPanel.classList.contains('minimized') ? '□' : '_';
});

// Input validation - allow only valid domain characters
domainInput.addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/[^a-zA-Z0-9.-]/g, '');
});

// Tooltip close button
tooltipClose.addEventListener('click', () => {
    hideNodeTooltip();
});

// Close tooltip when clicking outside
document.addEventListener('click', (e) => {
    if (!nodeTooltip.contains(e.target) && nodeTooltip.classList.contains('active')) {
        // Small delay to prevent immediate close on point click
        setTimeout(() => {
            if (!e.target.closest('#globe-container canvas')) {
                hideNodeTooltip();
            }
        }, 100);
    }
});

// Close tooltip on escape key
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        hideNodeTooltip();
    }
});

// ============================================
// INITIALIZATION
// ============================================

document.addEventListener('DOMContentLoaded', () => {
    initMatrixBackground();
    initGlobe();

    // Add initial animation
    setTimeout(() => {
        setStatus('SYSTEM READY');
    }, 1000);
});

// Handle window resize
window.addEventListener('resize', () => {
    if (globe) {
        globe.width(window.innerWidth);
        globe.height(window.innerHeight);
    }
});
