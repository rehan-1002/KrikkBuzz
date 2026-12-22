import WebSocket from 'ws';

const WS_BASE = process.env.WS_URL || 'ws://localhost:4000/ws?matchId=demo&since=0';
const CLIENT_COUNT = Number(process.env.CLIENTS || 50);
const WAIT_BALLS = Number(process.env.WAIT_BALLS || 2);

console.log(`[loadtest] Connecting ${CLIENT_COUNT} concurrent WS clients to ${WS_BASE}`);

const clients = [];
const receivedBySeq = new Map();
let openCount = 0;

for (let i = 0; i < CLIENT_COUNT; i++) {
  const ws = new WebSocket(WS_BASE);
  ws.seen = new Set();

  ws.on('open', () => {
    openCount += 1;
  });

  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    if (msg.type !== 'ball') return;
    if (ws.seen.has(msg.seq)) {
      console.error(`[FAIL] Client ${i} received duplicate seq ${msg.seq}`);
      process.exitCode = 1;
      return;
    }
    ws.seen.add(msg.seq);

    const now = performance.now();
    let track = receivedBySeq.get(msg.seq);
    if (!track) {
      track = { first: now, last: now, count: 0 };
      receivedBySeq.set(msg.seq, track);
    }
    track.last = now;
    track.count += 1;
  });

  clients.push(ws);
}

// Wait for at least WAIT_BALLS new broadcast balls delivered to ALL clients
const deadline = Date.now() + 25_000;
const timer = setInterval(() => {
  const fullDeliveries = [...receivedBySeq.entries()].filter(([, t]) => t.count === CLIENT_COUNT);
  if (fullDeliveries.length >= WAIT_BALLS || Date.now() > deadline) {
    clearInterval(timer);
    console.log(`[loadtest] Open sockets: ${openCount}/${CLIENT_COUNT}`);
    console.log(`[loadtest] Sequences delivered to ALL ${CLIENT_COUNT} clients: ${fullDeliveries.length}`);

    let maxSpread = 0;
    for (const [seq, t] of fullDeliveries.slice(-5)) {
      const spread = Math.round((t.last - t.first) * 100) / 100;
      maxSpread = Math.max(maxSpread, spread);
      console.log(`  seq #${seq}: ${t.count}/${CLIENT_COUNT} clients in ${spread} ms`);
    }

    for (const ws of clients) ws.close();
    if (openCount === CLIENT_COUNT && fullDeliveries.length >= 1 && maxSpread < 1000) {
      console.log(`[PASS] 50-client fan-out under 1s (max spread: ${maxSpread} ms)`);
    } else {
      console.error(`[FAIL] Check openCount=${openCount}, fullDeliveries=${fullDeliveries.length}, maxSpread=${maxSpread}ms`);
      process.exitCode = 1;
    }
  }
}, 500);
