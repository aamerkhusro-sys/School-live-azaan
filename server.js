const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = process.env.PORT || 3000;
const STREAM_TOKEN = process.env.STREAM_TOKEN || 'azaan2026';

let espSocket = null;
const listeners = new Set();

const INDEX_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no">
<title>Live Azaan Receiver</title>
<style>
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: #2C1E14; color: #FAF3E8; margin: 0; padding: 16px;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    min-height: 100vh; text-align: center;
  }
  .badge {
    display: inline-block; padding: 6px 14px; border-radius: 20px;
    font-size: 0.85rem; font-weight: bold; margin-bottom: 18px;
    background: #1A120B; color: #D4A359; border: 1px solid #4A3525;
  }
  .badge.live { background: #143D26; color: #7CE38B; border-color: #1B6B43; }
  button {
    width: 100%; max-width: 300px; padding: 16px; font-size: 1.05rem; font-weight: bold;
    border: none; border-radius: 12px; cursor: pointer;
    background: #1B6B43; color: #FAF3E8; box-shadow: 0 4px 12px rgba(0,0,0,0.35);
  }
  button.stop { background: #9E2A2B; }
  .meter-wrap {
    width: 100%; max-width: 300px; height: 10px; background: #1A120B;
    border-radius: 6px; margin: 22px 0 14px; overflow: hidden;
  }
  .meter { height: 100%; width: 0%; background: #7CE38B; transition: width 0.08s; }
  .vol-row {
    width: 100%; max-width: 300px; display: flex; align-items: center;
    gap: 10px; font-size: 0.9rem; color: #B8A692;
  }
  input[type=range] { flex: 1; accent-color: #D4A359; }
</style>
</head>
<body>
  <div id="status" class="badge">Cloud Receiver Ready</div>
  <button id="toggleBtn" onclick="toggleAudio()">Listen to Live Azaan</button>
  <div class="meter-wrap"><div id="meter" class="meter"></div></div>
  <div class="vol-row">
    <span>Boost</span>
    <input type="range" id="vol" min="0.8" max="2.5" step="0.1" value="1.0" oninput="setGain(this.value)">
    <span id="volTxt">100%</span>
  </div>

<script>
let playing = false;
let audioCtx = null;
let gainNode = null;
let ws = null;
let nextTime = 0;

function setGain(val) {
  document.getElementById('volTxt').innerText = Math.round(val * 100) + '%';
  if (gainNode) gainNode.gain.value = parseFloat(val);
}

function toggleAudio() {
  if (playing) stopAudio();
  else startAudio();
}

function stopAudio() {
  playing = false;
  if (ws) { ws.close(); ws = null; }
  if (audioCtx) { audioCtx.close(); audioCtx = null; }
  const btn = document.getElementById('toggleBtn');
  btn.innerText = 'Listen to Live Azaan';
  btn.classList.remove('stop');
  const st = document.getElementById('status');
  st.innerText = 'Cloud Receiver Ready';
  st.classList.remove('live');
  document.getElementById('meter').style.width = '0%';
}

function startAudio() {
  playing = true;
  const btn = document.getElementById('toggleBtn');
  const st = document.getElementById('status');
  btn.innerText = 'Stop Listening';
  btn.classList.add('stop');
  st.innerText = 'Connecting to Cloud...';

  const AudioContext = window.AudioContext || window.webkitAudioContext;
  audioCtx = new AudioContext();
  gainNode = audioCtx.createGain();
  gainNode.gain.value = parseFloat(document.getElementById('vol').value);
  gainNode.connect(audioCtx.destination);
  nextTime = audioCtx.currentTime + 0.08;

  connectSocket();
}

function connectSocket() {
  if (!playing) return;
  const st = document.getElementById('status');
  const proto = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
  ws = new WebSocket(proto + window.location.host + '/listen');
  ws.binaryType = 'arraybuffer';

  ws.onmessage = (event) => {
    if (!playing || !audioCtx) return;

    if (typeof event.data === 'string') {
      try {
        const info = JSON.parse(event.data);
        if (info.espOnline) {
          st.innerText = 'Live Azaan Connected';
          st.classList.add('live');
        } else {
          st.innerText = 'Waiting for School Transmitter...';
          st.classList.remove('live');
          document.getElementById('meter').style.width = '0%';
        }
      } catch (e) {}
      return;
    }

    const bytes = new Uint8Array(event.data);
    const len = bytes.length;
    if (len === 0) return;

    const buf = audioCtx.createBuffer(1, len, 8000);
    const channel = buf.getChannelData(0);
    let peak = 0;

    for (let i = 0; i < len; i++) {
      const s = (bytes[i] - 128) / 128.0;
      channel[i] = s;
      if (Math.abs(s) > peak) peak = Math.abs(s);
    }

    document.getElementById('meter').style.width = Math.min(100, Math.round(peak * 180)) + '%';

    const now = audioCtx.currentTime;
    if (nextTime < now || nextTime > now + 0.40) {
      nextTime = now + 0.08;
    }

    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.connect(gainNode);
    src.start(nextTime);
    nextTime += buf.duration;
  };

  ws.onclose = () => {
    if (!playing) return;
    st.innerText = 'Reconnecting...';
    st.classList.remove('live');
    setTimeout(connectSocket, 1000);
  };
}
</script>
</body>
</html>`;

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('OK');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=UTF-8' });
  res.end(INDEX_HTML);
});

const wss = new WebSocketServer({ server });

function isEspOnline() {
  return espSocket !== null && espSocket.readyState === WebSocket.OPEN;
}

function broadcastStatus() {
  const payload = JSON.stringify({ espOnline: isEspOnline() });
  for (const client of listeners) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

wss.on('connection', (ws, req) => {
  const parsed = new URL(req.url, 'http://localhost');

  if (parsed.pathname === '/esp') {
    if (parsed.searchParams.get('token') !== STREAM_TOKEN) {
      ws.close(1008, 'Unauthorized');
      return;
    }
    if (espSocket && espSocket.readyState === WebSocket.OPEN) {
      espSocket.close();
    }
    espSocket = ws;
    ws.isAlive = true;
    console.log('ESP32 broadcaster connected');
    broadcastStatus();

    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (data, isBinary) => {
      if (!isBinary) return;
      for (const client of listeners) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(data, { binary: true });
        }
      }
    });
    ws.on('close', () => {
      if (espSocket === ws) {
        espSocket = null;
        console.log('ESP32 broadcaster disconnected');
        broadcastStatus();
      }
    });
    return;
  }

  if (parsed.pathname === '/listen') {
    listeners.add(ws);
    ws.isAlive = true;
    ws.send(JSON.stringify({ espOnline: isEspOnline() }));

    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('close', () => listeners.delete(ws));
    ws.on('error', () => listeners.delete(ws));
    return;
  }

  ws.close(1008, 'Unknown path');
});

// Keep WebSocket connections alive through cloud load balancers
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 25000);

server.listen(PORT, () => {
  console.log(`Live Azaan Cloud Relay listening on port ${PORT}`);
});
