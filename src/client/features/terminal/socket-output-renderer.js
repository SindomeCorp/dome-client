import * as replacements from "./replacements.js";
import { createAnsiRenderer, renderAnsiRunHtml } from "./ansi-renderer.js";
import { getPreviewMedia } from "./media-url.js";

function defaultNowMs() {
  return (typeof window !== "undefined" && window.performance && window.performance.now)
    ? window.performance.now()
    : Date.now();
}

function createUniqueId(nowMs) {
  return "i" + Math.floor(nowMs()) + "x" + Math.floor((Math.random() * 1_000_000) + 1);
}

export function wrapLinesToDivs(text) {
  const parts = text.split("\n");
  let html = parts.map((line) => {
    if (line === "") return "<div><br></div>";
    const stripped = line.replace(/<\/?span[^>]*>/g, "").trim();
    return stripped ? `<div>${line}</div>` : "<div><br></div>";
  }).join("");

  return html.replace(/<div><br><\/div>$/, "");
}

export function createSocketOutputRenderer({
  client,
  logger,
  ansiRenderer = createAnsiRenderer(),
  nowMs = defaultNowMs
}) {
  let sdwcNowrapActive = false;
  let activeSdwcNowrapBlock = null;

  const highlightReferences = (text) => text
    .replace(/(\#\d+\b)/g, "<span class=\"all-copy\">$1</span>")
    .replace(/(\$\w*)/g, "<span class=\"all-copy\">$1</span>");

  const linkifyUrlsWithPreview = (segment) => {
    let result = "";
    let offset = 0;
    // Highlight only text outside the links so fragments stay intact in their attributes and labels.
    for (const match of segment.matchAll(replacements.urlRegex)) {
      const [url] = match;
      result += highlightReferences(segment.slice(offset, match.index));
      const media = getPreviewMedia(url);
      const isVideo = media?.type === "video";
      const ytId = /^https?:\/\//i.test(url) ? client.parseYouTubeID(url) : false;

      let out = `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`;

      if (media || ytId) {
        const id = createUniqueId(nowMs);
        const chevron = client.preferences.imagePreview ? "down" : "up";
        out += `<i id="b${id}" class="icon-white icon-chevron-${chevron}" aria-hidden="true" style="cursor:pointer" data-image-id="${id}" data-image-url="${url}"></i>`;
        out += `<span id="s${id}">`;
        if (client.preferences.imagePreview) {
          out += `<br><a href="${url}" target="_blank" rel="noopener noreferrer">`;
          if (isVideo) {
            out += `<video class="shown-image" loop muted autoplay id="${id}" style="max-width:75%"><source type="video/mp4" src="${media.src}"></video>`;
          } else if (ytId) {
            const width = Math.min(client.buffer.clientWidth - 20, 560);
            const height = Math.floor(width * 0.5652);
            out += `<iframe id="${id}" class="shown-image" width="${width}" height="${height}" src="https://www.youtube.com/embed/${ytId}" frameborder="0" allowfullscreen></iframe>`;
          } else {
            out += `<img class="shown-image" id="${id}" src="${url}" style="max-width:75%">`;
          }
          out += "</a><br>";
        }
        out += "</span>";
      }
      result += out;
      offset = match.index + url.length;
    }
    return result + highlightReferences(segment.slice(offset));
  };

  const linkifyHosts = (segment) => {
    const resetRegex = (rx) => { if (rx) rx.lastIndex = 0; };
    return segment.replace(/\[host=([^\]]+)\]/gi, (_full, host) => {
      resetRegex(replacements.ipRegex);
      if (replacements.ipRegex && replacements.ipRegex.test(host)) {
        return `<a href="https://whatismyipaddress.com/ip/${host}" target="_new" rel="noopener noreferrer">${host}</a>`;
      }
      resetRegex(replacements.hostnameRegex);
      if (replacements.hostnameRegex && replacements.hostnameRegex.test(host)) {
        return `<a href="https://whatismyipaddress.com/hostname-ip?DOMAINNAME=${host}" target="_new" rel="noopener noreferrer">${host}</a>`;
      }
      return host;
    });
  };

  const renderOutputRuns = (runs) => {
    const html = runs.map(renderAnsiRunHtml).join("");
    return linkifyHosts(linkifyUrlsWithPreview(html));
  };

  const triggerAlertIfMatched = (outputSegment) => {
    if (!client.alert || !client.alert.active || client.alert.pattern == null) return;

    const pattern = client.alert.pattern;
    let matched;
    if (pattern instanceof RegExp) {
      const flags = pattern.flags.includes("i") ? pattern.flags : pattern.flags + "i";
      matched = new RegExp(pattern.source, flags).test(outputSegment);
    } else {
      matched = outputSegment.toLowerCase().includes(String(pattern).toLowerCase());
    }
    if (matched) {
      client.alert.tone.play();
      client.windowAlert();
    }
  };

  const createSdwcNowrapBlock = () => {
    if (!client.buffer || typeof document === "undefined") {
      return null;
    }
    const block = document.createElement("div");
    block.className = "sdwc-nowrap-block";
    client.buffer.append(block);
    return block;
  };

  const resetSdwcNowrapState = () => {
    client.outputWindows?.endBlock();
    sdwcNowrapActive = false;
    activeSdwcNowrapBlock = null;
  };

  const startSdwcNowrapBlock = () => {
    if (client.outputWindows) {
      client.outputWindows.startBlock();
      return;
    }
    const nowrapEnabled = client.preferences?.sdwcNowrapBlocks === true;
    logger.info(nowrapEnabled
      ? "Received SDWC-START-NOWRAP"
      : "Received SDWC-START-NOWRAP (ignored: sdwcNowrapBlocks disabled)");
    if (!nowrapEnabled) return;
    if (sdwcNowrapActive) {
      logger.warn("Received duplicate SDWC-START-NOWRAP while nowrap mode is active");
      return;
    }

    activeSdwcNowrapBlock = createSdwcNowrapBlock();
    sdwcNowrapActive = Boolean(activeSdwcNowrapBlock);
  };

  const endSdwcNowrapBlock = () => {
    if (client.outputWindows) {
      client.outputWindows.endBlock();
      return;
    }
    const nowrapEnabled = client.preferences?.sdwcNowrapBlocks === true;
    logger.info(nowrapEnabled || sdwcNowrapActive
      ? "Received SDWC-END-NOWRAP"
      : "Received SDWC-END-NOWRAP (ignored: sdwcNowrapBlocks disabled)");
    if (sdwcNowrapActive) {
      resetSdwcNowrapState();
      return;
    }
    if (!nowrapEnabled) return;

    logger.warn("Received SDWC-END-NOWRAP without an active nowrap block");
  };

  const getOutputTarget = () => {
    if (sdwcNowrapActive && activeSdwcNowrapBlock) {
      if (client.preferences?.sdwcNowrapBlocks === true && client.buffer.contains(activeSdwcNowrapBlock)) {
        return activeSdwcNowrapBlock;
      }
      resetSdwcNowrapState();
    }
    return client.buffer;
  };

  const appendOutputSegment = (rawSegment) => {
    if (!client.outputWindows && !rawSegment) return client.buffer.childNodes.length;

    const runs = ansiRenderer.renderRuns(rawSegment);
    triggerAlertIfMatched(runs.map((run) => run.text).join(""));
    if (client.outputWindows) {
      client.outputWindows.appendRuns(runs);
      return client.outputWindows.history.length;
    }

    getOutputTarget().insertAdjacentHTML("beforeend", wrapLinesToDivs(renderOutputRuns(runs)));

    return client.buffer.childNodes.length;
  };

  const pruneBuffer = () => {
    if (client.outputWindows) {
      client.outputWindows.prune();
      return client.outputWindows.history.length;
    }
    let kidCount = client.buffer.childNodes.length;
    if (client.preferences.performanceBuffer > 0) {
      while (kidCount > client.preferences.performanceBuffer) {
        const firstChild = client.buffer.firstChild;
        if (!firstChild) break;
        firstChild.remove();
        kidCount = client.buffer.childNodes.length;
      }
    }
    return kidCount;
  };

  return {
    appendOutputSegment,
    endSdwcNowrapBlock,
    pruneBuffer,
    renderOutputSegment: (rawSegment) => renderOutputRuns(ansiRenderer.renderRuns(rawSegment)),
    resetAnsiRendererState: () => ansiRenderer.resetState(),
    resetSdwcNowrapState,
    startSdwcNowrapBlock
  };
}
