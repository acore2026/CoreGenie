import type { Request } from "express";
import { isIP, type BlockList } from "node:net";

export function requestOrigin(req: Request, trustedProxies?: BlockList) {
  const peer = req.socket.remoteAddress;
  const trusted =
    !!peer && trustedProxies?.check(peer, isIP(peer) === 6 ? "ipv6" : "ipv4");
  const forwarded = (name: string) => (trusted ? req.headers[name] : undefined);
  const host = forwarded("x-forwarded-host") ?? req.headers.host;
  const scheme =
    forwarded("x-forwarded-proto") ??
    ("encrypted" in req.socket && req.socket.encrypted === true
      ? "https"
      : "http");
  const port = forwarded("x-forwarded-port");
  if (scheme !== "http" && scheme !== "https") return null;
  if (typeof host !== "string") return null;
  const authority = /^(?:[a-z0-9._-]+|\[[a-f0-9:.]+\])(?::(\d+))?$/i.exec(host);
  if (!authority) return null;
  if (port !== undefined && (typeof port !== "string" || !/^\d+$/.test(port)))
    return null;
  if (port && authority[1] && Number(authority[1]) !== Number(port))
    return null;
  const publicPort = port ?? authority[1];
  if (publicPort !== undefined && (+publicPort < 1 || +publicPort > 65535))
    return null;
  try {
    return new URL(
      scheme + "://" + host + (port && !authority[1] ? ":" + port : "")
    ).origin;
  } catch {
    return null;
  }
}
