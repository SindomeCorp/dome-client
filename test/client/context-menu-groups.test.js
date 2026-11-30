import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildContextGroups } from "../../src/shared/context-menu-groups.js";
import { validateContextMenus, compileContextRules, matchContextRules, interpolateCommand, interpolateCommandDraft, parseCommandTemplate } from "../../src/shared/context-menus.js";

async function config(id = "programmer") {
  return JSON.parse(await readFile(new URL("../../data/profiles/" + id + ".json", import.meta.url), "utf8"));
}

test("compound contexts bind each full numeric/symbolic target and reuse all owning-object actions", async () => {
  for (const id of ["programmer", "gm"]) {
    const snapshot = validateContextMenus(await config(id));
    const rules = compileContextRules([...snapshot.rules.values()]);
    for (const object of id === "gm" ? ["#123"] : ["#123", "$object"]) for (const [suffix, label] of [[":inspect", "Verb"], [".name", "Property"]]) {
      const reference = object + suffix;
      const match = matchContextRules("#999 " + reference, rules).find((match) => match.text === reference);
      const groups = buildContextGroups(snapshot, id, match);
      assert.deepEqual(groups.map((group) => group.heading), [label + " " + reference, "Object " + object]);
      assert.deepEqual(groups.map((group) => group.text), [reference, object]);
      assert.strictEqual(groups[1].actions, snapshot.rules.get(id + "-object").actions);
      assert.equal(groups[1].match.values.object, object);
      for (const group of groups) {
        const show = group.actions.find((action) => action.label === "@show");
        if (show) assert.equal(interpolateCommand(show, snapshot.rules.get(group.match.rule), group.match.values), "@show " + group.text);
      }
      assert.equal(groups[0].actions[0].action, "clipboard.copy");
      assert.equal(groups[1].actions[0].action, "clipboard.copy");
    }
    const plain = matchContextRules("#123", rules)[0];
    assert.equal(buildContextGroups(snapshot, id, plain).length, 1);
  }
});

test("command drafts use the same typed references and an optional inline caret marker", async () => {
  const value = await config();
  const snapshot = validateContextMenus(value);
  const rule = snapshot.rules.get("programmer-verb");
  const rename = rule.actions.find(({ id }) => id === "rename");
  for (const object of ["#123", "$object"]) {
    const command = "@rename " + object + ":inspect to \"\"";
    assert.deepEqual(interpolateCommandDraft(rename, rule, { object, verb: "inspect" }), { command, caret: command.length - 1 });
    const copy = rule.actions.find(({ id }) => id === "copy-verb");
    const copyCommand = "@copy " + object + ":inspect to ";
    assert.deepEqual(interpolateCommandDraft(copy, rule, { object, verb: "inspect" }), { command: copyCommand, caret: copyCommand.length });
  }
  const plainDraft = { type: "command-draft", segments: parseCommandTemplate("look ${object}", rule.captures, { allowCursor: true }) };
  assert.deepEqual(interpolateCommandDraft(plainDraft, rule, { object: "#123", verb: "inspect" }), { command: "look #123", caret: 9 });
  assert.throws(() => interpolateCommandDraft(rename, rule, { object: "#123\n@quit", verb: "inspect" }), /invalid typed capture/);
  assert.throws(() => parseCommandTemplate("say \"${cursor}${cursor}\"", {}, { allowCursor: true }), /at most one cursor marker/);
  assert.throws(() => parseCommandTemplate("say \"${cursor}\"", {}), /declared/);
  value.profiles[0].selectionActions.push({ id: "draft", type: "command-draft", label: "Draft", template: "say test" });
  assert.throws(() => validateContextMenus(value), /commands require token captures, never a selection/);
});

test("context composition uses typed captures without matching the related regex again", async () => {
  const value = await config();
  value.rules.find((rule) => rule.id === "programmer-object").pattern = "(?<object>#[0-9]+)never-matches";
  const snapshot = validateContextMenus(value);
  const match = matchContextRules("#123:inspect", compileContextRules([...snapshot.rules.values()]))[0];
  assert.equal(buildContextGroups(snapshot, "programmer", match)[1].text, "#123");
  assert.deepEqual(buildContextGroups(snapshot, "missing", match), []);
  assert.deepEqual(buildContextGroups(snapshot, "programmer", { ...match, values: { ...match.values, object: "#123\n@quit" } }), []);
  const frames = JSON.parse(await readFile(new URL("../../test-support/fixtures/context-menu-frames.json", import.meta.url), "utf8"));
  const frame = matchContextRules(frames.frames[0], compileContextRules([...snapshot.rules.values()]))[0];
  assert.equal(frame.rule, "programmer-frame");
  assert.deepEqual(buildContextGroups(snapshot, "programmer", frame).map((group) => group.actions.map((action) => action.label)), [["Copy Frame"]]);
});

test("composition rejects invalid references, mappings, nesting, profile leaks and oversized menus on reload", async (t) => {
  const cases = {
    unknown: (value, verb) => { verb.relatedContexts[0].rule = "unknown"; },
    duplicate: (_value, verb) => { verb.relatedContexts.push(structuredClone(verb.relatedContexts[0])); },
    self: (_value, verb) => { verb.relatedContexts[0].rule = verb.id; },
    missing: (_value, verb) => { verb.relatedContexts[0].captures = {}; },
    incompatible: (_value, verb) => { verb.relatedContexts[0].captures.object = "verb"; },
    narrowing: (_value, _verb, object) => { object.captures.object = "object-id"; },
    unknownCapture: (_value, verb) => { verb.relatedContexts[0].captures.object = "missing"; },
    wrongType: (_value, verb) => { verb.relatedContexts[0].captures.object = ["object"]; },
    malformedSource: (_value, verb) => { verb.relatedContexts[0].captures.object = { toString: 0, valueOf: 0 }; },
    wrongWidening: (_value, verb, object) => {
      verb.captures.object = "object-id";
      object.captures.object = "verb-name";
    },
    extra: (_value, verb) => { verb.relatedContexts[0].captures.extra = "object"; },
    code: (_value, verb) => { verb.relatedContexts[0].execute = "alert(1)"; },
    missingHeading: (_value, _verb, object) => { delete object.heading; },
    missingTarget: (_value, _verb, object) => { delete object.target; },
    badHeading: (_value, verb) => { verb.heading = "${unknown}"; },
    badTarget: (_value, _verb, object) => { object.target = "${object}\n@quit"; },
    nested: (_value, _verb, object) => { object.relatedContexts = [{ rule: "programmer-property", captures: { object: "object" } }]; },
    profile: (value) => { value.profiles[0].rules = ["programmer-verb"]; },
    limit: (_value, verb, object) => { object.actions = Array.from({ length: 24 }, (_, index) => ({ ...object.actions[0], id: "copy-" + index })); },
    groupLimit: (_value, verb) => { verb.relatedContexts = Array(5).fill(verb.relatedContexts[0]); },
    notArray: (_value, verb) => { verb.relatedContexts = {}; }
  };
  const relatedRuleError = /^Error: programmer-verb\.relatedContexts\[\d+\]\.rule: expected a unique known related rule$/;
  const captureError = /^Error: programmer-verb\.relatedContexts\[0\]\.captures\.object: expected a declared capture with a compatible type$/;
  const templateError = /^Error: programmer-verb\.relatedContexts\[0\]\.rule: related rule requires heading and target templates$/;
  const relatedLimit = /^Error: rules\[0\]\.relatedContexts: expected at most four related contexts$/;
  const errors = {
    unknown: relatedRuleError,
    duplicate: relatedRuleError,
    self: relatedRuleError,
    missing: captureError,
    incompatible: captureError,
    narrowing: captureError,
    unknownCapture: captureError,
    wrongType: captureError,
    malformedSource: captureError,
    wrongWidening: captureError,
    extra: /programmer-verb\.relatedContexts\[0\]\.captures\.extra: unknown field/,
    code: /programmer-verb\.relatedContexts\[0\]\.execute: unknown field/,
    missingHeading: templateError,
    missingTarget: templateError,
    badHeading: /rules\[0\]\.heading: template:/,
    badTarget: /rules\[2\]\.target: template:/,
    nested: /programmer-verb\.relatedContexts\[0\]\.rule: nested or recursive related contexts are not supported/,
    profile: /profiles\[0\]\.rules: related contexts must use a rule in the same profile/,
    limit: /programmer-verb\.relatedContexts\[0\]: combined menu exceeds 24 actions/,
    groupLimit: relatedLimit,
    notArray: relatedLimit
  };
  for (const [name, mutate] of Object.entries(cases)) await t.test(name, async () => {
    const value = await config();
    mutate(value, value.rules[0], value.rules.find((rule) => rule.id === "programmer-object"));
    assert.throws(() => validateContextMenus(value), errors[name]);
  });
});

test("grouped context menus accept 24 total actions and identify the related rule that exceeds the limit", async () => {
  const value = await config();
  const verb = value.rules.find((rule) => rule.id === "programmer-verb");
  const object = value.rules.find((rule) => rule.id === "programmer-object");
  const extraActions = 24 - verb.actions.length - object.actions.length;
  const related = {
    ...structuredClone(object),
    id: "more-object-actions",
    heading: "More actions for ${object}",
    actions: Array.from({ length: extraActions }, (_, index) => ({ ...object.actions[0], id: "copy-" + index }))
  };
  value.rules.push(related);
  value.profiles[0].rules.push(related.id);
  verb.relatedContexts.push({ rule: related.id, captures: { object: "object" } });
  const snapshot = validateContextMenus(value);
  const match = matchContextRules("#123:inspect", compileContextRules([snapshot.rules.get(verb.id)]))[0];
  const groups = buildContextGroups(snapshot, "programmer", match);
  assert.deepEqual(groups.map((group) => group.actions.length), [verb.actions.length, object.actions.length, extraActions]);
  assert.equal(groups.flatMap((group) => group.actions).length, 24);

  related.actions.push({ ...object.actions[0], id: "one-too-many" });
  assert.throws(() => validateContextMenus(value), /^Error: programmer-verb\.relatedContexts\[1\]: combined menu exceeds 24 actions$/);
});

test("a numeric capture can widen to a related object-reference capture without evaluating expressions", async () => {
  const value = await config("gm");
  value.rules.find((rule) => rule.id === "gm-object").captures.object = "object-reference";
  const snapshot = validateContextMenus(value);
  const match = matchContextRules("#123:inspect", compileContextRules([...snapshot.rules.values()]))[0];
  const group = buildContextGroups(snapshot, "gm", match)[1];
  assert.equal(group.text, "#123");
  assert.equal(interpolateCommand(group.actions.find((action) => action.label === "Look"), snapshot.rules.get(group.match.rule), group.match.values), "look #123");
});

test("context menu validation accepts exact registry limits and rejects the next entry", () => {
  const rules = Array.from({ length: 128 }, (_, index) => ({
    id: "rule-" + index, priority: index ? -10000 : 10000,
    pattern: index ? "x" : "y".repeat(2048), captures: {}, actions: []
  }));
  const profiles = Array.from({ length: 64 }, (_, index) => ({
    id: "profile-" + index, label: "Profile " + index, rules: rules.map(({ id }) => id)
  }));
  const value = { version: 1, rules, profiles };
  const valid = validateContextMenus(value);
  assert.equal(valid.rules.size, 128);
  assert.equal(valid.profiles.size, 64);
  assert.equal(valid.rules.get("rule-0").priority, 10000);
  assert.equal(valid.rules.get("rule-127").priority, -10000);
  assert.equal(valid.profiles.get("profile-63").rules.length, 128);
  assert.throws(() => validateContextMenus({ ...value, rules: [...rules, { ...rules[0], id: "extra" }] }), /^Error: rules:/);
  assert.throws(() => validateContextMenus({ ...value, profiles: [...profiles, { ...profiles[0], id: "extra" }] }), /^Error: profiles:/);

  const updateFirstRule = (patch) => validateContextMenus({ ...value, rules: [{ ...rules[0], ...patch }, ...rules.slice(1)] });
  assert.throws(() => updateFirstRule({ pattern: "y".repeat(2049) }), /rules\[0\]\.pattern/);
  for (const priority of [10001, -10001, 1.25]) assert.throws(() => updateFirstRule({ priority }), /rules\[0\]\.priority/);
  for (const flags of ["g", "m", "ii"]) assert.throws(() => updateFirstRule({ flags }), /rules\[0\]\.flags/);
});

test("context menu validation checks rule identity, flags and field-specific errors", () => {
  const rule = { id: "first", priority: 0, pattern: "word", captures: {}, actions: [] };
  const profile = { id: "fixture", label: "Fixture", rules: ["first"] };
  const document = { version: 1, rules: [rule], profiles: [profile] };
  const validateRule = (patch) => validateContextMenus({ ...document, rules: [{ ...rule, ...patch }] });
  for (const flags of [undefined, "", "i", "u", "iu", "ui"]) {
    assert.doesNotThrow(() => {
      const validated = validateRule({ flags });
      assert.equal(validated.rules.get("first").flags, flags);
    });
  }

  assert.throws(() => validateContextMenus([]), { message: "config: expected an object" });
  assert.throws(() => validateContextMenus({ ...document, version: 2 }), { message: "version: unsupported version" });
  assert.throws(() => validateContextMenus({ ...document, rules: {} }), { message: "rules: expected at most 128 rules" });
  assert.throws(() => validateContextMenus({ ...document, rules: [rule, rule] }), { message: "rules[1]: invalid or duplicate ID" });
  for (const [patch, message] of [
    [{ id: "bad id" }, "rules[0]: invalid or duplicate ID"],
    [{ id: 1 }, "rules[0]: invalid or duplicate ID"],
    [{ id: ["first"] }, "rules[0]: invalid or duplicate ID"],
    [{ priority: "0" }, "rules[0].priority: expected bounded integer"],
    [{ pattern: "" }, "rules[0].pattern: expected regex source (1–2048 characters)"],
    [{ pattern: ["word"] }, "rules[0].pattern: expected regex source (1–2048 characters)"],
    [{ flags: ["i"] }, "rules[0].flags: only i and u flags are supported"],
    [{ captures: null }, "rules[0].captures: expected an object"],
    [{ actions: null }, "rules[0].actions: expected an array of at most 24 actions"],
    [{ relatedContexts: {} }, "rules[0].relatedContexts: expected at most four related contexts"]
  ]) assert.throws(() => validateRule(patch), { message });
  for (const flags of [undefined, "", "u"]) assert.throws(() => validateRule({ pattern: "\\a", flags }), (error) => {
    assert.match(error.message, /^rules\[0\]\.pattern:/);
    assert.ok(error.cause instanceof SyntaxError);
    return true;
  });
  assert.equal(validateRule({ pattern: "\\a", flags: "i" }).rules.size, 1);
});

test("profile membership and action diagnostics identify the invalid entry", () => {
  const rule = { id: "first", priority: 0, pattern: "word", captures: {}, actions: [] };
  const profile = { id: "fixture", label: "Fixture", rules: ["first"] };
  const document = { version: 1, rules: [rule], profiles: [profile] };
  const withProfile = (patch) => validateContextMenus({ ...document, profiles: [{ ...profile, ...patch }] });
  const withActions = (actions) => validateContextMenus({ ...document, rules: [{ ...rule, actions }] });

  assert.throws(() => validateContextMenus({ ...document, profiles: {} }), { message: "profiles: expected at most 64 profiles" });
  assert.throws(() => validateContextMenus({ ...document, profiles: [profile, profile] }), { message: "profiles[1]: invalid or duplicate ID" });
  for (const [patch, message] of [
    [{ id: ["fixture"] }, "profiles[0]: invalid or duplicate ID"],
    [{ id: "bad id" }, "profiles[0]: invalid or duplicate ID"],
    [{ label: "" }, "profiles[0].label: expected readable text (1–120 characters)"],
    [{ rules: "first" }, "profiles[0].rules: unknown or duplicate rule"],
    [{ rules: ["unknown"] }, "profiles[0].rules: unknown or duplicate rule"],
    [{ rules: ["first", "first"] }, "profiles[0].rules: unknown or duplicate rule"]
  ]) assert.throws(() => withProfile(patch), { message });

  const copy = { id: "copy", label: "Copy", type: "client-action", action: "clipboard.copy", input: "target" };
  const many = Array.from({ length: 24 }, (_, i) => ({ ...copy, id: "copy-" + i }));
  assert.equal(withActions(many).rules.get("first").actions.length, 24);
  assert.throws(() => withActions([...many, copy]), { message: "rules[0].actions: expected an array of at most 24 actions" });
  assert.throws(() => withActions([copy, copy]), { message: "rules[0].actions[1]: invalid or duplicate action ID" });
  const command = { id: "inspect", label: "Inspect", type: "game-command", template: "look" };
  for (const [action, suffix] of [
    [{ ...copy, id: "x x" }, ": invalid or duplicate action ID"],
    [{ ...copy, label: "" }, ".label: expected readable text (1–120 characters)"],
    [{ ...copy, type: "unknown" }, ": expected a typed client action or game command"],
    [{ ...copy, template: "look" }, ": expected a typed client action or game command"],
    [{ ...copy, action: "unknown" }, ".action: unknown client action ID"],
    [{ ...copy, input: "selection" }, ".input: input does not match context"],
    [{ ...copy, action: "ide.open-scratch" }, ": Scratchpad requires selected text"],
    [{ ...command, action: "clipboard.copy" }, ": commands require token captures, never a selection"],
    [{ ...command, input: "target" }, ": commands require token captures, never a selection"]
  ]) assert.throws(() => withActions([action]), { message: "rules[0].actions[0]" + suffix });
  assert.throws(() => withProfile({ selectionActions: [command] }),
    { message: "profiles[0].selectionActions[0]: commands require token captures, never a selection" });
  assert.throws(() => withActions([{ ...command, template: "look ${unknown}" }]), (error) => {
    assert.match(error.message, /^rules\[0\]\.actions\[0\]\.template: expected/);
    assert.match(error.cause?.message, /^template: expected/);
    return true;
  });
});

test("a profile can list exactly four distinct related contexts", () => {
  const base = { priority: 0, pattern: "word", captures: {}, actions: [] };
  const related = Array.from({ length: 4 }, (_, i) => ({
    ...base, id: "related-" + i, heading: "Related", target: "word"
  }));
  const root = { ...base, id: "root", relatedContexts: related.map(({ id }) => ({ rule: id, captures: {} })) };
  const profile = { id: "fixture", label: "Fixture", rules: ["root", ...related.map(({ id }) => id)] };
  assert.doesNotThrow(() => {
    const result = validateContextMenus({ version: 1, rules: [root, ...related], profiles: [profile] });
    assert.deepEqual(result.profiles.get("fixture").rules, profile.rules);
    assert.equal(result.rules.get("root").relatedContexts.length, 4);
  });
  assert.throws(() => validateContextMenus({
    version: 1, rules: [{ ...root, heading: "${unknown}" }, ...related], profiles: [profile]
  }), (error) => {
    assert.match(error.message, /^rules\[0\]\.heading: template:/);
    assert.match(error.cause?.message, /^template: expected/);
    return true;
  });
});

test("template parsing and expansion enforce separate single-line limits", () => {
  const rule = { captures: { object: "object-id" } };
  const literal = "x".repeat(2048);
  assert.doesNotThrow(() => assert.deepEqual(parseCommandTemplate(literal, rule.captures), [{ literal }]));
  const inputError = { message: "template: expected one nonempty command without control characters" };
  for (const template of [null, ["look"], "", "  ", literal + "x", "look\u2029again"]) {
    assert.throws(() => parseCommandTemplate(template, rule.captures), inputError);
  }
  const adjacent = parseCommandTemplate("${object}${object}", rule.captures);
  assert.deepEqual(adjacent, [{ capture: "object" }, { capture: "object" }]);
  assert.throws(() => parseCommandTemplate("$bad ${object}", rule.captures),
    { message: "template: expected $$ or a declared ${capture}" });
  assert.throws(() => interpolateCommand({ segments: adjacent }, rule, undefined),
    { message: "captures: missing or invalid typed capture" });

  const segments = parseCommandTemplate("x".repeat(2039) + "${object}", rule.captures);
  const command = { type: "game-command", segments };
  assert.doesNotThrow(() => assert.equal(interpolateCommand(command, rule, { object: "#12345678" }).length, 2048));
  const outputError = { message: "command: invalid single-line command" };
  assert.throws(() => interpolateCommand(command, rule, { object: "#123456789" }), outputError);
  for (const expanded of ["", "   ", "look\nagain"]) {
    assert.throws(() => interpolateCommand({ segments: [{ literal: expanded }] }, { captures: {} }, {}), outputError);
  }
});

test("channel capture substitution distinguishes displayed text from command arguments", () => {
  const rule = { captures: { channel: "channel-name" } };
  const values = { channel: "Team-Chat" };
  const segments = parseCommandTemplate("Channel ${channel}", rule.captures);
  assert.equal(interpolateCommand({ segments }, rule, values), "Channel Team-Chat");
  assert.throws(() => interpolateCommand({ type: "game-command", segments }, rule, values),
    { message: "template: channel-name requires @rewind followed by one whole-argument capture" });
  const rewind = { type: "game-command", segments: parseCommandTemplate("@rewind ${channel}", rule.captures) };
  assert.equal(interpolateCommand(rewind, rule, values), "@rewind Team-Chat");
  assert.throws(() => interpolateCommand(rewind, rule, { channel: "   " }),
    { message: "captures: missing or invalid typed capture" });
});

test("profile and action labels must be readable text and preserve the exact length limit", () => {
  const copy = { id: "copy", label: "Copy", type: "client-action", action: "clipboard.copy", input: "target" };
  const rule = { id: "marker", priority: 0, pattern: "x", captures: {}, actions: [copy] };
  const profile = { id: "fixture", label: "Fixture", rules: ["marker"] };
  const document = { version: 1, rules: [rule], profiles: [profile] };
  const validateLabels = (label) => validateContextMenus({
    ...document,
    rules: [{ ...rule, actions: [{ ...copy, label }] }],
    profiles: [{ ...profile, label }]
  });
  const longest = "é".repeat(120);
  const valid = validateLabels(longest);
  assert.equal(valid.profiles.get("fixture").label, longest);
  assert.equal(valid.rules.get("marker").actions[0].label, longest);

  const diagnostic = "expected readable text (1–120 characters)";
  for (const label of ["", "   ", "x".repeat(121), 42, null, ["Copy"], "line\nbreak", "soft\u2028break"]) {
    assert.throws(() => validateLabels(label), { message: "rules[0].actions[0].label: " + diagnostic });
    assert.throws(() => validateContextMenus({ ...document, profiles: [{ ...profile, label }] }),
      { message: "profiles[0].label: " + diagnostic });
  }
});

test("configuration objects and identifiers reject partial matches and report the offending field", () => {
  const rule = { id: "ref", priority: 1, pattern: "x", captures: {}, actions: [] };
  const profile = { id: "valid_profile-2", label: "Fixture", rules: ["ref"] };
  const document = { version: 1, rules: [rule], profiles: [profile] };
  for (const value of [null, [], 0, true, "text"]) {
    assert.throws(() => validateContextMenus(value), { message: "config: expected an object" });
  }
  for (const id of ["!ref", "ref!", "a".repeat(65)]) {
    assert.throws(() => validateContextMenus({ ...document, rules: [{ ...rule, id }] }),
      { message: "rules[0]: invalid or duplicate ID" });
  }
  assert.throws(() => validateContextMenus({ ...document, extra: true }), { message: "config.extra: unknown field" });
  assert.equal(validateContextMenus(document).profiles.get(profile.id).id, profile.id);
});

test("capture values match the whole typed reference and compiled rules default to Unicode", () => {
  for (const [type, value, invalid] of [["object-id", "#123", "prefix#123"], ["verb-name", "read_2", "!read_2"]]) {
    const rule = { captures: { value: type } };
    const action = { type: "game-command", segments: parseCommandTemplate("@show ${value}", rule.captures) };
    assert.equal(interpolateCommand(action, rule, { value }), "@show " + value);
    assert.throws(() => interpolateCommand(action, rule, { value: invalid }),
      { message: "captures: missing or invalid typed capture" });
  }
  const rule = { id: "unicode", pattern: ".", captures: {}, priority: 0 };
  const sample = "🧪";
  const expected = [{ rule: "unicode", start: 0, end: 2, values: {}, text: sample }];
  assert.deepEqual(matchContextRules(sample, [rule]), expected);
  assert.deepEqual(matchContextRules(sample, compileContextRules([rule])), expected);
});

test("matching sorts by priority, match length, and supplied rule order", () => {
  const rules = compileContextRules([
    { id: "shorter", pattern: "#23", priority: 10, captures: {} },
    { id: "earlier-tie", pattern: "tie#42", priority: 10, captures: {} },
    { id: "longer", pattern: "beta#23tail", priority: 10, captures: {} },
    { id: "later-tie", pattern: "tie#42", priority: 10, captures: {} },
    { id: "low", pattern: "alpha#17", priority: -10, captures: {} },
    { id: "high", pattern: "#17", priority: 20, captures: {} }
  ]);
  const rank = (ordered) => matchContextRules("alpha#17 beta#23tail tie#42", ordered).map(({ rule }) => rule);
  assert.deepEqual(rank(rules), ["high", "longer", "earlier-tie", "later-tie", "shorter", "low"]);
  assert.deepEqual(rank(rules.toReversed()), ["high", "longer", "later-tie", "earlier-tie", "shorter", "low"]);
});

test("context rule matching bounds line and match counts, including reused compiled rules", () => {
  const [rule] = compileContextRules([{ id: "marker", priority: 0, pattern: "x", captures: {} }]);
  const line = "x".repeat(512).padEnd(32768, ".");
  const matches = matchContextRules(line, [rule]);
  assert.equal(matches.length, 512);
  assert.deepEqual(matches.at(-1), { rule: "marker", start: 511, end: 512, values: {}, text: "x" });
  assert.throws(() => matchContextRules(line + ".", [rule]), /line exceeds 32768/);
  assert.throws(() => matchContextRules("x".repeat(513), [rule]), /too many matches/);
  assert.equal(rule.regex.lastIndex, 0, "a rejected line leaves the compiled rule ready for reuse");
  assert.deepEqual(matchContextRules(".x", [rule]), [{ rule: "marker", start: 1, end: 2, values: {}, text: "x" }]);
});
