// Decamp — messaging. Every message is AES-GCM encrypted with a key derived from
// the room secret in the invite link, so the public relays only see noise.
const enc = new TextEncoder(), dec = new TextDecoder();
const sha = async (t) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(t)));
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
export const randomId = (bytes = 16) => hex(crypto.getRandomValues(new Uint8Array(bytes)));

export async function connect(secret, { host, tok, onMessage, onStatus }) {
  const base = "decamp1/" + hex(await sha("topic:" + secret)).slice(0, 32);
  const key = await crypto.subtle.importKey("raw", await sha("key:" + secret), "AES-GCM", false, ["encrypt", "decrypt"]);
  const inbox = host ? `${base}/up` : `${base}/to/${tok}`;
  const seen = new Set();          // the same message arrives once per relay

  const clients = window.DECAMP_CONFIG.RELAYS.map((url) => {
    const c = window.mqtt.connect(url, { clean: true, keepalive: 30, reconnectPeriod: 2500, connectTimeout: 10000, queueQoSZero: false });
    const status = () => onStatus(clients.filter((x) => x.connected).length);
    c.on("connect", () => { c.subscribe(inbox); status(); });
    c.on("close", status);
    c.on("error", () => {});       // the client retries by itself
    c.on("message", async (_topic, data) => {
      try {
        const raw = new Uint8Array(data);
        const msg = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12) }, key, raw.slice(12))));
        if (seen.has(msg.mid)) return;
        seen.add(msg.mid);
        if (seen.size > 600) seen.delete(seen.values().next().value);
        onMessage(msg);
      } catch { /* not one of ours */ }
    });
    return c;
  });

  async function send(topic, body) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify({ ...body, mid: randomId(8) }))));
    const out = new Uint8Array(12 + data.length);
    out.set(iv); out.set(data, 12);
    for (const c of clients) if (c.connected) c.publish(topic, out);
  }
  return {
    toHost: (body) => send(`${base}/up`, body),
    toPlayer: (t, body) => send(`${base}/to/${t}`, body),
    close: () => clients.forEach((c) => c.end(true)),
  };
}
