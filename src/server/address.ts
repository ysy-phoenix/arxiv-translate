import { parseArgs } from "node:util";

const defaultPort = 4317;
const maxPort = 65535;

export function serverAddress(args: string[] = [], envPort = process.env.PORT) {
  const { values, positionals } = parseArgs({
    args: args[0] === "--" ? args.slice(1) : args,
    options: { port: { type: "string", short: "p", multiple: true } },
    allowPositionals: true,
  });
  const ports = [...(values.port ?? []), ...positionals];
  if (ports.length > 1) throw Error("只需指定一个端口");
  const input = ports[0] ?? envPort ?? String(defaultPort);
  const port = Number(input);
  if (!/^\d+$/.test(input) || port < 1 || port > maxPort)
    throw Error(`端口必须是 1 到 ${maxPort} 之间的整数`);

  const { hostname, host, origin } = new URL(`http://127.0.0.1:${port}`);
  return { hostname, port, host, origin };
}
