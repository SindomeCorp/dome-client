import dns from "node:dns";
import net from "node:net";

// Deny special-use IPv4 networks and IPv6 allocations that should not be
// dialed by a public game relay, including tunnel and documentation ranges.
const excluded = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10],
  ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3]
]) excluded.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]
]) excluded.addSubnet(address, prefix, "ipv6");

const globalUnicast = new net.BlockList();
globalUnicast.addSubnet("2000::", 3, "ipv6");

export function isPublicMudAddress(address) {
  if (typeof address !== "string" || address.includes("%")) return false;
  const family = net.isIP(address);
  if (family === 4) return !excluded.check(address, "ipv4");
  // This also rejects mapped IPv4, NAT64, unique-local, multicast and link-local.
  return family === 6 && globalUnicast.check(address, "ipv6") && !excluded.check(address, "ipv6");
}

export function blockedMudDestination() {
  return Object.assign(new Error("Multi-MUD connections require a public IP address."), {
    code: "MUD_DESTINATION_BLOCKED"
  });
}

export function createPublicMudLookup(resolve = dns.lookup) {
  return (host, options, callback) => {
    resolve(host, { ...options, all: true }, (error, records) => {
      if (error) return callback(error);
      const allowed = records.filter(({ address, family }) => net.isIP(address) === family && isPublicMudAddress(address));
      if (!allowed.length) return callback(blockedMudDestination());
      // Node dials only these numeric addresses, including any fallback between
      // address families. TLS still sees the original hostname.
      if (options.all) return callback(null, allowed);
      callback(null, allowed[0].address, allowed[0].family);
    });
  };
}
