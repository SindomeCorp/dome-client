// Sindome sends these replies as regular terminal lines. Errors have no
// target, so only one property upload can be outstanding on a connection.
export function createPropertySaveTracker() {
  let pending;

  function finish(message, confirmed = false) {
    if (!pending) return;
    const { report, timer } = pending;
    pending = null;
    clearTimeout(timer);
    report(message, confirmed);
  }

  function observe(text) {
    if (!pending) return;
    for (const raw of text.split("\n")) {
      // eslint-disable-next-line no-control-regex -- Sindome can wrap replies in ANSI colors.
      const line = raw.replace(/\u001b\[[0-9;]*m/g, "").trim();
      if (line.startsWith("[Type lines of input;")) pending.reading = true;
      if (/^(Invalid property definition\.|You can't use this command to set that property)/.test(line)) {
        return finish(line);
      }
      // Ignore stale replies until the game starts reading this upload.
      if (!pending.reading) continue;
      if (/^(Property unchanged\.|Property edit aborted\.|Error: |>> Command Aborted <<)/.test(line)) {
        return finish(line);
      }
      const { object, property, command } = pending;
      const direct = line === "Property " + object + "." + property + " set.";
      const note = line.startsWith("Set " + property + " property of ") &&
        (line.endsWith("(" + object + ").") || line.endsWith("(" + object + ") via :set_" + property + "."));
      if (command === "@@set" ? direct : note) return finish("", true);
    }
  }

  return {
    observe,
    cancel: () => finish("Save unconfirmed. Check game output before retrying."),
    start(command, target, report) {
      if (pending) return false;
      const [object, property] = target.split(".");
      const timer = setTimeout(() => finish("Save unconfirmed. Check game output before retrying."), 20000);
      pending = { command, object, property, report, timer, reading: false };
      report("Waiting for the game to save the property…", false);
      return true;
    }
  };
}
