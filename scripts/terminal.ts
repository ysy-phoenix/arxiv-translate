// Smoke test against a running local server. Pass a paper ID and optionally one input.
import { serverAddress } from "../src/server/address";

const inputDelayMs = 300;
const sampleDurationMs = 1400;
const [id, input] = Bun.argv.slice(2);
const { host, origin } = serverAddress();
const headers = { origin };
const crossSite = await fetch(origin + "/api/papers", {
  headers: { origin: "https://example.org" },
});
if (crossSite.status !== 403) throw Error("跨站请求未被拒绝");
const Client = WebSocket as typeof WebSocket &
  (new (url: string, options: Bun.WebSocketOptions) => WebSocket);
const ws = new Client(`ws://${host}/ws/${id}`, { headers });
ws.binaryType = "arraybuffer";
let bytes = 0;
ws.onmessage = (event) => {
  if (typeof event.data === "string") {
    console.log(event.data);
    ws.send(JSON.stringify({ cols: 100, rows: 35 }));
    if (input)
      setTimeout(() => ws.send(new TextEncoder().encode(input)), inputDelayMs);
    setTimeout(() => ws.close(), sampleDurationMs);
  } else bytes += event.data.byteLength;
};
ws.onclose = () => {
  console.log("Received PTY bytes", bytes);
  if (!bytes) process.exitCode = 1;
};
