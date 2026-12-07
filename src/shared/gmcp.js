export const GMCP_MESSAGE_NAME = /^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)*$/i;

const aardwolfHosts = new Set(["aardmud.org", "aardwolf.org"]);
const aardwolfPorts = new Set([23, 4000, 4010, 4444, 7777]);

export function getGmcpPreset({ host, port }) {
  if (aardwolfHosts.has(host.toLowerCase().replace(/\.$/, "")) && aardwolfPorts.has(Number(port))) {
    return "aardwolf";
  }
}
