import test from "node:test";
import assert from "node:assert/strict";
import { createPublicMudLookup, isPublicMudAddress } from "../../src/services/public-mud-address.js";

test("only public unicast game addresses pass the destination policy", () => {
  for (const address of ["1.1.1.1", "8.8.8.8", "172.32.0.1", "2606:4700::1111"]) {
    assert.equal(isPublicMudAddress(address), true, address);
  }
  for (const address of [
    "", "localhost", "0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1",
    "169.254.169.254", "172.31.255.255", "192.168.0.1", "192.0.2.1",
    "198.19.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "::ffff:7f00:1",
    "64:ff9b::a00:1", "fd00:ec2::254", "fe80::1%eth0", "ff02::1",
    "2001:db8::1", "2002::1", "3fff::1"
  ]) {
    assert.equal(isPublicMudAddress(address), false, address);
  }
});

test("the socket lookup only supplies checked DNS answers for either callback format", async (t) => {
  const ipv4 = { address: "1.1.1.1", family: 4 };
  const ipv6 = { address: "2606:4700::1111", family: 6 };
  const resolve = t.mock.fn((host, options, callback) => {
    assert.equal(host, "mixed.example");
    assert.equal(options.all, true);
    callback(null, [{ address: "10.0.0.1", family: 4 }, ipv4, { address: "::1", family: 6 }, ipv6]);
  });
  const lookup = createPublicMudLookup(resolve);
  const run = (options) => new Promise((done, reject) => lookup("mixed.example", options, (error, ...answer) => {
    if (error) reject(error);
    else done(answer);
  }));
  assert.deepEqual(await run({ all: true }), [[ipv4, ipv6]]);
  assert.deepEqual(await run({ all: false }), ["1.1.1.1", 4]);
  assert.equal(resolve.mock.callCount(), 2);
});

test("a lookup with no public answers fails closed and preserves resolver failures", () => {
  const lookup = createPublicMudLookup((_host, _options, callback) => {
    callback(null, [{ address: "fd00::1", family: 6 }, { address: "192.168.1.2", family: 4 }]);
  });
  lookup("private.example", { all: true }, (error, result) => {
    assert.equal(error.code, "MUD_DESTINATION_BLOCKED");
    assert.equal(result, undefined);
  });
  const failure = new Error("resolver failure");
  const failingLookup = createPublicMudLookup((_host, _options, callback) => callback(failure));
  failingLookup("unknown.example", {}, (error) => assert.equal(error, failure));
});
