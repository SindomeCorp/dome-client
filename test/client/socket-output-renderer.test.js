import { test } from "node:test";
import assert from "node:assert/strict";
/* global document */
import setupDom from "../../test-support/setup-dom.js";
import { setupImageButtons } from "../../src/client/features/terminal/buttons.js";
import { setupChevronToggle } from "../../src/client/features/terminal/chevron-toggle.js";
import {
  createSocketOutputRenderer,
  wrapLinesToDivs
} from "../../src/client/features/terminal/socket-output-renderer.js";

function createClient() {
  return {
    alert: { active: false },
    buffer: document.querySelector("#buffer"),
    parseYouTubeID: () => null,
    preferences: {
      imagePreview: false,
      performanceBuffer: 0,
      sdwcNowrapBlocks: false
    },
    urlPatterns: {
      images: /$a^/,
      videos: /$a^/
    }
  };
}

function createLogger(t) {
  return {
    debug: t.mock.fn(),
    info: t.mock.fn(),
    warn: t.mock.fn()
  };
}

test("HTTPS short links preserve their scheme and opaque keys remain links", (t) => {
  setupDom(t, "<!doctype html><html><body><div id=\"buffer\"></div></body></html>");
  const client = createClient();
  client.preferences.imagePreview = true;
  client.urlPatterns = { images: /png|jpg|gif|jpeg$/, videos: /mp4|gifv$/ };
  const renderer = createSocketOutputRenderer({
    client,
    logger: createLogger(t)
  });
  renderer.appendOutputSegment("https://sindo.me/abc123");
  assert.equal(client.buffer.querySelector("a").getAttribute("href"), "https://sindo.me/abc123");
  assert.equal(client.buffer.querySelector("img"), null);
  renderer.appendOutputSegment("https://sindo.me/abc123.png");
  assert.equal(client.buffer.querySelector("img").getAttribute("src"), "https://sindo.me/abc123.png");
});

test("preview controls use pathname extensions in both automatic and collapsed modes", (t) => {
  setupDom(t, "<!doctype html><html><body><div id=\"buffer\"></div></body></html>");
  const client = createClient();
  const renderer = createSocketOutputRenderer({
    client, logger: createLogger(t)
  });
  for (const expanded of [false, true]) {
    client.preferences.imagePreview = expanded;
    client.buffer.innerHTML = "";
    renderer.appendOutputSegment("https://example.com/photo.JPEG?size=400 https://example.com/image.webp#preview https://example.com/art.SVG?size=400#art https://example.com/view?file=photo.png https://jpg.example.com/page ftp://example.com/file.png");
    const controls = [...client.buffer.querySelectorAll("i[data-image-url]")];
    assert.equal(controls.length, 3);
    assert.ok(controls.every((control) => control.classList.contains(expanded ? "icon-chevron-down" : "icon-chevron-up")));
    for (const control of controls) {
      const slot = control.nextElementSibling;
      assert.equal(slot?.id, "s" + control.dataset.imageId);
      assert.equal(slot?.contains(controls.at(-1)), false);
    }
    assert.equal(client.buffer.querySelectorAll("img").length, expanded ? 3 : 0);
    if (expanded) assert.equal(client.buffer.querySelector("img").getAttribute("src"), "https://example.com/photo.JPEG?size=400");
  }
});

test("expanded legacy video and YouTube previews use their respective media and dimensions", (t) => {
  setupDom(t, "<div id=\"buffer\"></div>");
  const client = createClient();
  client.preferences.imagePreview = true;
  const movie = "https://fixture.invalid/movie.mp4";
  const videoPage = "http://www.youtube.com/watch?v=fixtureclip";
  const parseYouTube = t.mock.method(client, "parseYouTubeID", (url) => url === videoPage ? "fixtureclip" : null);
  let random = 1;
  t.mock.method(Math, "random", () => random++ / 10);
  const renderer = createSocketOutputRenderer({ client, logger: createLogger(t), nowMs: () => 50 });
  for (const [bufferWidth, previewWidth] of [[320, 300], [900, 560]]) {
    Object.defineProperty(client.buffer, "clientWidth", { configurable: true, value: bufferWidth });
    client.buffer.replaceChildren();
    renderer.appendOutputSegment(movie + " " + videoPage);
    const video = client.buffer.querySelector("video");
    assert.ok(video);
    assert.equal(video.querySelector("source")?.getAttribute("src"), movie);
    assert.equal(video.querySelector("source")?.type, "video/mp4");
    assert.equal(video.loop, true);
    assert.equal(video.hasAttribute("muted"), true);
    assert.equal(video.autoplay, true);
    const frame = client.buffer.querySelector("iframe");
    assert.ok(frame);
    assert.equal(frame.getAttribute("src"), "https://www.youtube.com/embed/fixtureclip");
    assert.equal(frame.width, String(previewWidth));
    assert.equal(frame.height, String(Math.floor(previewWidth * 0.5652)));
    assert.equal(frame.hasAttribute("allowfullscreen"), true);
    const controls = [...client.buffer.querySelectorAll("[data-image-id]")];
    assert.equal(controls.length, 2);
    assert.notEqual(controls[0].dataset.imageId, controls[1].dataset.imageId);
    assert.deepEqual(controls.map((control) => control.dataset.imageUrl), [movie, videoPage]);
    assert.ok(controls.every((control) => control.classList.contains("icon-chevron-down")));
  }
  parseYouTube.mock.resetCalls();
  renderer.appendOutputSegment("ftp://fixture.invalid/redirect?target=https://www.youtube.com/watch?v=fixtureclip");
  assert.equal(parseYouTube.mock.callCount(), 0);
});

test("legacy socket output preserves URL fragments beside styled object references", (t) => {
  setupDom(t, "<div id=\"buffer\"></div>");
  const client = createClient();
  client.preferences.imagePreview = true;
  const renderer = createSocketOutputRenderer({ client, logger: createLogger(t) });
  const page = "https://fixture.invalid/wiki#123";
  const image = "https://fixture.invalid/picture.png?size=2&fit=cover#456";
  renderer.appendOutputSegment("before #42 \u001b[31m" + page + "\u001b[0m then \u001b[1m" + image + "\u001b[0m after $thing");
  const links = [...client.buffer.querySelectorAll("a")];
  assert.deepEqual(links.map((link) => link.getAttribute("href")), [page, image, image]);
  assert.deepEqual(links.slice(0, 2).map((link) => link.textContent), [page, image]);
  assert.equal(client.buffer.querySelector("[data-image-url]")?.dataset.imageUrl, image);
  assert.equal(client.buffer.querySelector("img")?.getAttribute("src"), image);
  assert.deepEqual([...client.buffer.querySelectorAll(".all-copy")].map((ref) => ref.textContent), ["#42", "$thing"]);
});

test("legacy previews keep their own slots when timestamp and random digits overlap", (t) => {
  const { window } = setupDom(t, "<div id=\"buffer\"></div>");
  const client = createClient();
  const times = [1, 11, 21];
  const samples = [0.0012335, 0.0002335, 0.0012335];
  t.mock.method(window.performance, "now", () => times.shift());
  t.mock.method(Math, "random", () => samples.shift());
  setupImageButtons({ client });
  setupChevronToggle({ client });
  const renderer = createSocketOutputRenderer({ client, logger: createLogger(t) });
  const urls = ["first", "second", "third"].map((name) => "https://fixture.invalid/" + name + ".png");
  renderer.appendOutputSegment(urls.join("\n"));
  const controls = [...client.buffer.querySelectorAll("[data-image-id]")];
  assert.equal(controls.length, 3);
  assert.equal(new Set(controls.map((control) => control.dataset.imageId)).size, 3);
  controls[1].click();
  assert.equal(controls[0].nextElementSibling.querySelector("img"), null);
  assert.equal(controls[1].nextElementSibling.querySelector("img")?.getAttribute("src"), urls[1]);
  assert.equal(controls[2].nextElementSibling.querySelector("img"), null);
  controls[2].click();
  assert.equal(controls[2].nextElementSibling.querySelector("img")?.getAttribute("src"), urls[2]);
  controls[1].click();
  assert.equal(controls[1].nextElementSibling.querySelector("img"), null);
  assert.equal(controls[2].nextElementSibling.querySelector("img")?.getAttribute("src"), urls[2]);
});

test("wrapLinesToDivs preserves blank output lines without trailing blank", () => {
  assert.equal(
    wrapLinesToDivs("one\n\n<span style=\"color:red\"></span>\n   \ntwo\n"),
    "<div>one</div><div><br></div><div><br></div><div><br></div><div>two</div>"
  );
});

test("socket output renderer linkifies hosts and wraps selectable references", (t) => {
  setupDom(t, "<!doctype html><html><body><div id=\"buffer\"></div></body></html>");
  const client = createClient();
  const renderer = createSocketOutputRenderer({
    client,
    logger: createLogger(t)
  });

  renderer.appendOutputSegment("[host=192.168.0.1] #42 $thing\n");

  assert.equal(
    client.buffer.innerHTML,
    "<div><a href=\"https://whatismyipaddress.com/ip/192.168.0.1\" target=\"_new\" rel=\"noopener noreferrer\">192.168.0.1</a> <span class=\"all-copy\">#42</span> <span class=\"all-copy\">$thing</span></div>"
  );
});

test("socket output renderer handles alert matching and scrollback pruning", (t) => {
  setupDom(t, "<!doctype html><html><body><div id=\"buffer\"><div>old</div></div></body></html>");
  const client = createClient();
  client.alert = {
    active: true,
    pattern: /target/,
    tone: { play: t.mock.fn() }
  };
  client.preferences.performanceBuffer = 1;
  client.windowAlert = t.mock.fn();

  const renderer = createSocketOutputRenderer({
    client,
    logger: createLogger(t)
  });

  renderer.appendOutputSegment("TARGET\n");
  renderer.pruneBuffer();

  assert.equal(client.alert.tone.play.mock.callCount(), 1);
  assert.equal(client.windowAlert.mock.callCount(), 1);
  assert.equal(client.buffer.innerHTML, "<div>TARGET</div>");
});

test("socket output renderer routes nowrap output into marker block", (t) => {
  setupDom(t, "<!doctype html><html><body><div id=\"buffer\"></div></body></html>");
  const client = createClient();
  client.preferences.sdwcNowrapBlocks = true;
  const logger = createLogger(t);
  const renderer = createSocketOutputRenderer({
    client,
    logger
  });

  renderer.startSdwcNowrapBlock();
  renderer.appendOutputSegment("inside\n");
  renderer.endSdwcNowrapBlock();
  renderer.appendOutputSegment("outside\n");

  assert.equal(
    client.buffer.innerHTML,
    "<div class=\"sdwc-nowrap-block\"><div>inside</div></div><div>outside</div>"
  );
  assert.equal(logger.info.mock.callCount(), 2);
});

test("legacy nowrap stops grouping output when the preference is disabled", (t) => {
  setupDom(t, "<div id=\"buffer\"></div>");
  const client = createClient();
  const logger = createLogger(t);
  const renderer = createSocketOutputRenderer({ client, logger });
  renderer.startSdwcNowrapBlock();
  renderer.appendOutputSegment("ordinary\n");
  renderer.endSdwcNowrapBlock();
  assert.equal(client.buffer.querySelector(".sdwc-nowrap-block"), null);
  assert.deepEqual(logger.info.mock.calls.map(({ arguments: args }) => args[0]), [
    "Received SDWC-START-NOWRAP (ignored: sdwcNowrapBlocks disabled)",
    "Received SDWC-END-NOWRAP (ignored: sdwcNowrapBlocks disabled)"
  ]);

  client.preferences.sdwcNowrapBlocks = true;
  renderer.startSdwcNowrapBlock();
  renderer.appendOutputSegment("first block\n");
  client.preferences.sdwcNowrapBlocks = false;
  renderer.appendOutputSegment("after disable, before end\n");
  renderer.endSdwcNowrapBlock();
  assert.equal(client.buffer.querySelector(".sdwc-nowrap-block").textContent, "first block");

  client.preferences.sdwcNowrapBlocks = true;
  renderer.startSdwcNowrapBlock();
  renderer.appendOutputSegment("second block\n");
  client.preferences.sdwcNowrapBlocks = false;
  renderer.endSdwcNowrapBlock();
  client.preferences.sdwcNowrapBlocks = true;
  renderer.appendOutputSegment("after end and re-enable\n");
  assert.deepEqual([...client.buffer.children].map((node) => node.textContent), [
    "ordinary", "first block", "after disable, before end", "second block", "after end and re-enable"
  ]);
  assert.deepEqual(logger.warn.mock.calls, []);
});

test("socket output renderer preserves spaces inside nowrap output", (t) => {
  setupDom(t, "<!doctype html><html><body><div id=\"buffer\"></div></body></html>");
  const client = createClient();
  client.preferences.sdwcNowrapBlocks = true;
  const renderer = createSocketOutputRenderer({
    client,
    logger: createLogger(t)
  });

  renderer.startSdwcNowrapBlock();
  renderer.appendOutputSegment("  left    right\n");
  renderer.endSdwcNowrapBlock();

  const block = client.buffer.querySelector(".sdwc-nowrap-block");
  assert.equal(block?.textContent, "  left    right");
});

test("socket output renderer renders image, video, and YouTube previews", (t) => {
  setupDom(t, "<!doctype html><html><body><div id=\"buffer\"></div></body></html>");
  let now = 1;
  const client = createClient();
  Object.defineProperty(client.buffer, "clientWidth", { value: 640, configurable: true });
  client.parseYouTubeID = (url) => url.includes("youtu.be") ? "abc123" : null;
  client.preferences.imagePreview = true;
  client.urlPatterns = {
    images: /\.(png|jpg)$/i,
    videos: /\.(gifv|mp4)$/i
  };
  const renderer = createSocketOutputRenderer({
    client,
    logger: createLogger(t),
    nowMs: () => now++
  });

  renderer.appendOutputSegment("http://example.com/a.png http://example.com/clip.gifv https://youtu.be/watch\n");

  assert.match(client.buffer.innerHTML, /<img class="shown-image"/);
  assert.match(client.buffer.innerHTML, /<video class="shown-image"/);
  assert.match(client.buffer.innerHTML, /clip\.mp4/);
  assert.match(client.buffer.innerHTML, /https:\/\/www\.youtube\.com\/embed\/abc123/);
  assert.match(client.buffer.innerHTML, /icon-chevron-down/);
});

test("socket output renderer handles alert strings, hostnames, nowrap warnings, and stale blocks", (t) => {
  setupDom(t, "<!doctype html><html><body><div id=\"buffer\"></div></body></html>");
  const client = createClient();
  client.alert = {
    active: true,
    pattern: "danger",
    tone: { play: t.mock.fn() }
  };
  client.windowAlert = t.mock.fn();
  client.preferences.sdwcNowrapBlocks = true;
  const logger = createLogger(t);
  const renderer = createSocketOutputRenderer({
    client,
    logger
  });

  assert.equal(renderer.appendOutputSegment(""), 0);
  renderer.appendOutputSegment("[host=moo.example.org] danger\n");
  renderer.startSdwcNowrapBlock();
  renderer.startSdwcNowrapBlock();
  client.buffer.lastChild.remove();
  renderer.appendOutputSegment("after stale block\n");
  renderer.endSdwcNowrapBlock();
  renderer.endSdwcNowrapBlock();

  assert.match(client.buffer.innerHTML, /hostname-ip\?DOMAINNAME=moo\.example\.org/);
  assert.match(client.buffer.innerHTML, /after stale block/);
  assert.equal(client.alert.tone.play.mock.callCount(), 1);
  assert.equal(client.windowAlert.mock.callCount(), 1);
  assert.equal(logger.warn.mock.callCount(), 3);
});

test("legacy rendering resets host matching and keeps unlimited scrollback", (t) => {
  setupDom(t, "<div id=\"buffer\"></div>");
  const client = createClient();
  const renderer = createSocketOutputRenderer({ client, logger: createLogger(t) });
  const hosts = "[host=192.0.2.1] [host=192.0.2.1] [HOST=example.invalid] [host=example.invalid] [host=local]";
  renderer.appendOutputSegment(hosts + "\n");
  renderer.appendOutputSegment("second row\n");
  assert.equal(renderer.appendOutputSegment(""), 2);
  assert.equal(renderer.pruneBuffer(), 2);
  assert.equal(client.buffer.firstElementChild.textContent, "192.0.2.1 192.0.2.1 example.invalid example.invalid local");
  assert.deepEqual([...client.buffer.querySelectorAll("a")].map((link) => link.getAttribute("href")), [
    "https://whatismyipaddress.com/ip/192.0.2.1",
    "https://whatismyipaddress.com/ip/192.0.2.1",
    "https://whatismyipaddress.com/hostname-ip?DOMAINNAME=example.invalid",
    "https://whatismyipaddress.com/hostname-ip?DOMAINNAME=example.invalid"
  ]);
  assert.equal(client.buffer.lastElementChild.textContent, "second row");
  renderer.renderOutputSegment("\u001b[31mcolored");
  renderer.resetAnsiRendererState();
  assert.equal(renderer.renderOutputSegment("plain"), "plain");
});

test("socket output delegates block and history operations to the virtual renderer", (t) => {
  setupDom(t, "<div id=\"buffer\"><div>legacy sentinel</div></div>");
  const client = createClient();
  const logger = createLogger(t);
  const output = client.outputWindows = {
    startBlock: t.mock.fn(), endBlock: t.mock.fn(), appendRuns: t.mock.fn(), prune: t.mock.fn(),
    history: { length: 25 }
  };
  const renderer = createSocketOutputRenderer({ client, logger });
  renderer.startSdwcNowrapBlock();
  assert.equal(renderer.appendOutputSegment("\u001b[31mplain run"), 25);
  renderer.endSdwcNowrapBlock();
  assert.equal(renderer.appendOutputSegment(""), 25);
  assert.equal(renderer.pruneBuffer(), 25);
  assert.equal(output.startBlock.mock.callCount(), 1);
  assert.equal(output.endBlock.mock.callCount(), 1);
  assert.equal(output.appendRuns.mock.callCount(), 2);
  const [runs] = output.appendRuns.mock.calls[0].arguments;
  assert.deepEqual(runs.map((run) => run.text), ["plain run"]);
  assert.ok(runs[0].classes.includes("xterm256-Red"));
  assert.equal(output.prune.mock.callCount(), 1);
  assert.equal(client.buffer.textContent, "legacy sentinel");
  assert.equal(logger.info.mock.callCount(), 0);
});

test("disabled or incomplete alerts leave output visible without requesting attention", (t) => {
  setupDom(t, "<div id=\"buffer\"></div>");
  const client = createClient();
  const play = t.mock.fn();
  client.windowAlert = t.mock.fn();
  const renderer = createSocketOutputRenderer({ client, logger: createLogger(t) });
  for (const alert of [undefined, { active: false, pattern: "danger" }, { active: true, pattern: null }]) {
    client.alert = alert && { ...alert, tone: { play } };
    renderer.appendOutputSegment("danger null\n");
  }
  client.alert = { active: true, pattern: /^$/, tone: { play } };
  assert.equal(renderer.appendOutputSegment(""), 3);
  assert.deepEqual([...client.buffer.children].map((row) => row.textContent), ["danger null", "danger null", "danger null"]);
  assert.equal(play.mock.callCount(), 0);
  assert.equal(client.windowAlert.mock.callCount(), 0);
});

test("word alerts match visible text split by ANSI and ignore generated styling", (t) => {
  setupDom(t, "<!doctype html><html><body><div id=\"buffer\"></div></body></html>");
  const client = createClient();
  const play = t.mock.fn();
  client.alert = { active: true, pattern: /target &/gi, tone: { play } };
  client.windowAlert = t.mock.fn();
  const renderer = createSocketOutputRenderer({ client, logger: createLogger(t) });

  renderer.appendOutputSegment("TA\u001b[4mRGET\u001b[24m & other\n");
  renderer.appendOutputSegment("TA\u001b[4mRGET\u001b[24m & again\n");
  assert.equal(client.buffer.firstElementChild.textContent, "TARGET & other");
  assert.equal(play.mock.callCount(), 2);
  assert.equal(client.windowAlert.mock.callCount(), 2);

  client.alert.pattern = "ansi-underline";
  renderer.appendOutputSegment("\u001b[4mordinary text\u001b[24m\n");
  assert.equal(play.mock.callCount(), 2);
  assert.equal(client.windowAlert.mock.callCount(), 2);
});
