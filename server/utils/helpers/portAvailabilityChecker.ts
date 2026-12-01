import os from "node:os";
import net, { type ListenOptions } from "node:net";
// Get all loopback addresses that are available for use or binding.
function getLocalHosts() {
  const interfaces = os.networkInterfaces();
  const results = new Set([undefined, "0.0.0.0"]);

  for (const _interface of Object.values(interfaces)) {
    for (const config of _interface ?? []) {
      results.add(config.address);
    }
  }

  return Array.from(results);
}

function checkPort(options: ListenOptions) {
  return new Promise<boolean>((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);

    server.listen(options, () => {
      server.close(() => {
        resolve(true);
      });
    });
  });
}

async function isPortInUse(port: number, host?: string) {
  try {
    await checkPort({ port, host });
    return true;
  } catch {
    return false;
  }
}

export { isPortInUse, getLocalHosts };
