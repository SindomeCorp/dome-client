import { test } from "node:test";
import assert from "node:assert/strict";
import ace from "ace-builds/src-noconflict/ace.js";
import "../../src/client/features/editor/ace/mode-moo.js";

function createMode() {
  const { Mode } = ace.require("ace/mode/moo");
  return new Mode();
}

function tokenTypesFor(mode, line, state = "start") {
  return mode.$tokenizer.getLineTokens(line, state).tokens.map((token) => token.type);
}

function createDocument(lines) {
  return {
    lines: [...lines],
    replacements: [],
    getLine(row) {
      return this.lines[row];
    },
    indentRows(startRow, endRow, prefix) {
      for (let row = startRow; row <= endRow; row += 1) {
        this.lines[row] = prefix + this.lines[row];
      }
    },
    replace(range, text) {
      this.replacements.push({ range, text });
      const line = this.lines[range.start.row];
      this.lines[range.start.row] = line.slice(0, range.start.column) + text + line.slice(range.end.column);
    },
    findMatchingBracket() {
      return { row: 0, column: 0 };
    }
  };
}

test("MOO mode tokenizes common MOO syntax and doc comments", () => {
  const mode = createMode();

  assert.deepEqual(
    tokenTypesFor(mode, "if (player == this) return tostr(#123); endif"),
    [
      "keyword",
      "text",
      "paren.lparen",
      "variable.language",
      "text",
      "keyword.operator",
      "text",
      "variable.language",
      "paren.rparen",
      "text",
      "keyword",
      "text",
      "support.function",
      "paren.lparen",
      "constant.language.object",
      "paren.rparen",
      "punctuation.operator",
      "text",
      "keyword"
    ]
  );

  assert.deepEqual(
    tokenTypesFor(mode, "\"comment\";"),
    ["comment"]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "/** TODO @tag */"),
    ["comment.doc", "comment.doc.tag", "comment.doc"]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "return {MAP, WAIF, ANON, BOOL};"),
    [
      "keyword",
      "text",
      "paren.lparen",
      "constant.language",
      "punctuation.operator",
      "text",
      "constant.language",
      "punctuation.operator",
      "text",
      "constant.language",
      "punctuation.operator",
      "text",
      "constant.language",
      "paren.rparen",
      "punctuation.operator"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "return sql_query(curl(url_encode(\"x\")));"),
    [
      "keyword",
      "text",
      "support.function",
      "paren.lparen",
      "support.function",
      "paren.lparen",
      "support.function",
      "paren.lparen",
      "string",
      "paren.rparen",
      "punctuation.operator"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "return tonum(x);"),
    [
      "keyword",
      "text",
      "identifier",
      "paren.lparen",
      "identifier",
      "paren.rparen",
      "punctuation.operator"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "except err (ANY)"),
    [
      "keyword",
      "text",
      "identifier",
      "text",
      "paren.lparen",
      "constant.language",
      "paren.rparen"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "return {E_TYPE, E_ARGS, ANY, NONE, TRUE, FALSE, true, false};"),
    [
      "keyword",
      "text",
      "paren.lparen",
      "constant.language.error",
      "punctuation.operator",
      "text",
      "constant.language.error",
      "punctuation.operator",
      "text",
      "constant.language",
      "punctuation.operator",
      "text",
      "constant.language",
      "punctuation.operator",
      "text",
      "constant.language.boolean",
      "punctuation.operator",
      "text",
      "constant.language.boolean",
      "punctuation.operator",
      "text",
      "constant.language.boolean",
      "punctuation.operator",
      "text",
      "constant.language.boolean",
      "paren.rparen",
      "punctuation.operator"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "fork job (5)"),
    [
      "keyword",
      "text",
      "identifier",
      "text",
      "paren.lparen",
      "constant.numeric",
      "paren.rparen"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "endfork"),
    ["keyword"]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "$player:tell(#-1, $nothing.name);"),
    [
      "entity.other.object.receiver.moo",
      "punctuation.operator",
      "entity.name.function.moo",
      "paren.lparen",
      "constant.language.object",
      "punctuation.operator",
      "text",
      "entity.other.object.receiver.moo",
      "punctuation.operator",
      "variable.other.property.moo",
      "paren.rparen",
      "punctuation.operator"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "$code_utils"),
    ["constant.language.core"]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "$critical(\"some content\")"),
    [
      "entity.name.function.moo",
      "paren.lparen",
      "string",
      "paren.rparen"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "$code_utils:critical(\"some content\")"),
    [
      "entity.other.object.receiver.moo",
      "punctuation.operator",
      "entity.name.function.moo",
      "paren.lparen",
      "string",
      "paren.rparen"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "#0:critical()"),
    [
      "entity.other.object.receiver.moo",
      "punctuation.operator",
      "entity.name.function.moo",
      "paren.lparen",
      "paren.rparen"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "#15840:verbname()"),
    [
      "entity.other.object.receiver.moo",
      "punctuation.operator",
      "entity.name.function.moo",
      "paren.lparen",
      "paren.rparen"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "$code_utils.name"),
    [
      "entity.other.object.receiver.moo",
      "punctuation.operator",
      "variable.other.property.moo"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "#15840.some_prop"),
    [
      "entity.other.object.receiver.moo",
      "punctuation.operator",
      "variable.other.property.moo"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "player.name"),
    [
      "variable.language",
      "punctuation.operator",
      "variable.other.property.moo"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "this.production_check"),
    [
      "variable.language",
      "punctuation.operator",
      "variable.other.property.moo"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "dude.name"),
    [
      "entity.other.object.receiver.moo",
      "punctuation.operator",
      "variable.other.property.moo"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "dude:some_verb()"),
    [
      "entity.other.object.receiver.moo",
      "punctuation.operator",
      "entity.name.function.moo",
      "paren.lparen",
      "paren.rparen"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "$code_utils:critical"),
    [
      "entity.other.object.receiver.moo",
      "punctuation.operator",
      "identifier"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "$critical"),
    ["constant.language.core"]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "items = {@items, [\"key\" -> value][1..$]};"),
    [
      "identifier",
      "text",
      "keyword.operator",
      "text",
      "paren.lparen",
      "keyword.operator",
      "identifier",
      "punctuation.operator",
      "text",
      "paren.lparen",
      "string",
      "text",
      "keyword.operator",
      "text",
      "identifier",
      "paren.rparen",
      "paren.lparen",
      "constant.numeric",
      "keyword.operator",
      "paren.rparen",
      "punctuation.operator"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "flag = x &. (1 << 2);"),
    [
      "identifier",
      "text",
      "keyword.operator",
      "text",
      "identifier",
      "text",
      "keyword.operator",
      "text",
      "paren.lparen",
      "constant.numeric",
      "text",
      "keyword.operator",
      "text",
      "constant.numeric",
      "paren.rparen",
      "punctuation.operator"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "return const + let + var + function;"),
    [
      "keyword",
      "text",
      "identifier",
      "text",
      "keyword.operator",
      "text",
      "identifier",
      "text",
      "keyword.operator",
      "text",
      "identifier",
      "text",
      "keyword.operator",
      "text",
      "identifier",
      "punctuation.operator"
    ]
  );
  assert.deepEqual(
    tokenTypesFor(mode, "return new + delete + instanceof + void + throw + yield;"),
    [
      "keyword",
      "text",
      "identifier",
      "text",
      "keyword.operator",
      "text",
      "identifier",
      "text",
      "keyword.operator",
      "text",
      "identifier",
      "text",
      "keyword.operator",
      "text",
      "identifier",
      "text",
      "keyword.operator",
      "text",
      "identifier",
      "text",
      "keyword.operator",
      "text",
      "identifier",
      "punctuation.operator"
    ]
  );
});

test("MOO mode does not tokenize JavaScript regular expression literals", () => {
  const mode = createMode();

  assert.deepEqual(
    tokenTypesFor(mode, "return /foo[0-9]+/;"),
    [
      "keyword",
      "text",
      "keyword.operator",
      "identifier",
      "paren.lparen",
      "constant.numeric",
      "paren.rparen",
      "keyword.operator",
      "punctuation.operator"
    ]
  );
});

test("MOO mode does not tokenize single-quoted text as a string", () => {
  const mode = createMode();

  assert.deepEqual(
    tokenTypesFor(mode, "return 'ANON';"),
    [
      "keyword",
      "text",
      "constant.language",
      "text",
      "punctuation.operator"
    ]
  );
});

test("MOO mode toggles comments on selected document rows", () => {
  const mode = createMode();
  const uncommentDoc = createDocument(["  //one", "//two"]);
  const commentDoc = createDocument(["one", "  two"]);

  mode.toggleCommentLines("start", uncommentDoc, 0, 1);
  mode.toggleCommentLines("start", commentDoc, 0, 1);

  assert.deepEqual(uncommentDoc.lines, ["  one", "two"]);
  assert.deepEqual(commentDoc.lines, ["//one", "//  two"]);
});

test("MOO mode indents and outdents keyword-terminated blocks", () => {
  const mode = createMode();
  const endifDoc = createDocument(["if (x)", "  endif"]);
  const elseifDoc = createDocument(["if (x)", "  elseif (y)"]);
  const elseDoc = createDocument(["if (x)", "  else"]);
  const endforDoc = createDocument(["for i in [1..10]", "  endfor"]);
  const endwhileDoc = createDocument(["while (x)", "  endwhile"]);
  const endtryDoc = createDocument(["try", "  endtry"]);
  const exceptDoc = createDocument(["try", "  except err (ANY)"]);
  const finallyDoc = createDocument(["try", "  except err (ANY)", "    finally"]);
  const endforkDoc = createDocument(["fork job (5)", "  endfork"]);

  assert.equal(mode.getNextLineIndent("start", "if (x)", "  "), "  ");
  assert.equal(mode.getNextLineIndent("start", "try", "  "), "  ");
  assert.equal(mode.getNextLineIndent("start", "except err (ANY)", "  "), "  ");
  assert.equal(mode.getNextLineIndent("start", "finally", "  "), "  ");
  assert.equal(mode.getNextLineIndent("start", "fork job (5)", "  "), "  ");
  assert.equal(mode.getNextLineIndent("start", "items = {@items, x};", "  "), "");
  assert.equal(mode.getNextLineIndent("start", "  // comment", "  "), "  ");
  assert.equal(mode.getNextLineIndent("doc-start", " * details", "  "), " * ");
  assert.equal(mode.getNextLineIndent("doc-start", " */", "  "), "");
  assert.equal(mode.checkOutdent("start", "  ", "endif"), true);
  for (const keyword of ["endif", "endfor", "endwhile", "endtry", "endfork", "elseif", "else", "except", "finally"]) {
    assert.equal(mode.checkOutdent("start", "  ", keyword), true);
    assert.equal(mode.checkOutdent("start", `  ${keyword.slice(0, -1)}`, keyword.at(-1)), true);
  }
  assert.equal(mode.checkOutdent("start", "  ", "}"), false);

  mode.autoOutdent("start", endifDoc, 1);
  mode.autoOutdent("start", elseifDoc, 1);
  mode.autoOutdent("start", elseDoc, 1);
  mode.autoOutdent("start", endforDoc, 1);
  mode.autoOutdent("start", endwhileDoc, 1);
  mode.autoOutdent("start", endtryDoc, 1);
  mode.autoOutdent("start", exceptDoc, 1);
  mode.autoOutdent("start", finallyDoc, 2);
  mode.autoOutdent("start", endforkDoc, 1);

  assert.equal(endifDoc.lines[1], "endif");
  assert.equal(elseifDoc.lines[1], "elseif (y)");
  assert.equal(elseDoc.lines[1], "else");
  assert.equal(endforDoc.lines[1], "endfor");
  assert.equal(endwhileDoc.lines[1], "endwhile");
  assert.equal(endtryDoc.lines[1], "endtry");
  assert.equal(exceptDoc.lines[1], "except err (ANY)");
  assert.equal(finallyDoc.lines[2], "  finally");
  assert.equal(endforkDoc.lines[1], "endfork");
  assert.equal(mode.createWorker(), null);
});

test("MOO mode indents a block opener followed by a comment", () => {
  const mode = createMode();

  assert.equal(mode.getNextLineIndent("start", "  if (x) // guard", "  "), "    ");
  assert.equal(mode.getNextLineIndent("start", "  while (x) /* guard */", "  "), "    ");
  assert.equal(mode.getNextLineIndent("start", "  // if (x)", "  "), "  ");
  assert.equal(mode.getNextLineIndent("start", "  /* while (x) */", "  "), "  ");
});

test("MOO mode leaves block keywords inside comments and strings alone", () => {
  const mode = createMode();

  for (const state of ["comment", "doc-start", "qqstring"]) {
    assert.equal(mode.checkOutdent(state, "    endi", "f"), false);
  }
  assert.equal(mode.checkOutdent("start", "  value = endif", ";"), false);
  const doc = createDocument(["  if (x)", "    value = endif;"]);
  mode.autoOutdent("start", doc, 1);
  assert.deepEqual(doc.replacements, []);
});

test("MOO mode aligns an outer branch past a completed nested block", () => {
  const mode = createMode();
  const doc = createDocument([
    "  if (outer)",
    "    if (inner)",
    "    endif",
    "",
    "    // endif",
    "        else"
  ]);

  mode.autoOutdent("start", doc, 5);
  assert.equal(doc.lines[5], "  else");
  assert.equal(doc.lines[2], "    endif");
});

test("MOO outdent ignores multiline literals with cold, partial and warm token caches", () => {
  const mode = createMode();
  const { EditSession } = ace.require("ace/edit_session");
  for (const block of [
    ["  if (outer)", "    /*", "      endif", "    */", "        else"],
    ["  if (outer)", "    /**", "      endif", "    */", "        else"],
    ["  try", "    \"example\\", "      except\\", "    \";", "        finally"]
  ]) {
    const lines = ["x = 1;", ...block];
    const row = lines.length - 1;
    for (const indexedRows of [0, 3, row]) {
      const session = new EditSession(lines.join("\n"), mode);
      try {
        for (let index = 0; index < indexedRows; index++) {
          session.getState(index);
          session.getState(index);
        }
        assert.equal(session.bgTokenizer.currentLine, indexedRows);
        mode.autoOutdent("start", session, row);
        assert.equal(session.getLine(row), "  " + lines[row].trim());
      } finally {
        session.destroy();
      }
    }
  }
});

test("MOO highlighting recognizes built-ins across numeric, text, object, and server APIs", () => {
  const mode = createMode();
  const nameGroups = [
    ["is_member", "disassemble"], ["seconds_left", "ticks_left"], ["task_stack", "function_info"],
    ["length", "setadd"], ["reverse", "slice"], ["strcmp", "remove_ansi"], ["mapvalues", "maphaskey"],
    ["time", "sqrt"], ["ceil", "floor"], ["relative_heading", "typeof"], ["ancestors", "descendants"],
    ["isa", "occupants"], ["owned_objects", "properties"], ["is_clear_property", "server_version"],
    ["memory_usage", "db_disk_size"], ["connected_players", "idle_seconds"], ["connection_name", "notify"],
    ["connection_info", "listeners"], ["task_id", "queued_tasks"], ["task_local", "verbs"],
    ["verb_info", "verb_args"], ["respond_to", "parse_json"], ["encode_base64", "decode_base64"],
    ["file_name", "file_readlines"], ["file_tell", "file_eof"], ["file_list", "file_size"],
    ["file_mode", "file_stat"], ["string_hash", "binary_hash"], ["pcre_match", "pcre_cache_stats"],
    ["waif_stats", "spellcheck"], ["url_decode", "sql_info"]
  ];
  for (const name of nameGroups.flat()) {
    const tokens = mode.getTokenizer().getLineTokens(name + "(value)", "start").tokens;
    assert.deepEqual(tokens[0], { type: "support.function", value: name }, name);
  }
  for (const [word, type] of [["E_NONE", "constant.language.error"], ["E_INTRPT", "constant.language.error"],
    ["E_QUOTA", "constant.language.error"], ["dobjstr", "variable.language"], ["ANY", "constant.language"]]) {
    assert.deepEqual(tokenTypesFor(mode, word), [type], word);
  }
  assert.deepEqual(tokenTypesFor(mode, "sort_by"), ["identifier"]);
});

test("MOO highlighting keeps complete numeric tokens, whitespace and escape boundaries", () => {
  const tokenizer = createMode().getTokenizer();
  const tokensFor = (text) => tokenizer.getLineTokens(text, "start").tokens;
  for (const number of ["0x2a", "0XFE1", "42", "-12", "+17.006", "3.14159", "1e12", "1e+12", "1.5E-23"]) {
    assert.deepEqual(tokensFor(number), [{ type: "constant.numeric", value: number }], number);
  }
  const expression = "202 + 0x1a - value";
  assert.deepEqual(tokensFor(expression).filter(({ type }) => type === "constant.numeric").map(({ value }) => value), ["202", "0x1a"]);
  assert.deepEqual(tokensFor("1..4").map(({ value }) => value), ["1", "..", "4"]);
  assert.deepEqual(tokensFor("$project.title").filter(({ value }) => value === "$project"),
    [{ type: "entity.other.object.receiver.moo", value: "$project" }]);
  assert.deepEqual(tokensFor("project.title").filter(({ value }) => value === "project"),
    [{ type: "entity.other.object.receiver.moo", value: "project" }]);
  assert.deepEqual(tokensFor("  \t "), [{ type: "text", value: "  \t " }]);
  const line = String.raw`value = "\x2a \u0041 \123 \360 \371 \77 \q";`;
  assert.deepEqual(tokensFor(line).filter(({ type }) => type === "constant.language.escape").map(({ value }) => value),
    ["\\x2a", "\\u0041", "\\123", "\\360", "\\371", "\\77", "\\q"]);
  assert.deepEqual(tokensFor("value = \"quoted\";").slice(-2), [
    { type: "string", value: "\"quoted\"" }, { type: "punctuation.operator", value: ";" }
  ]);
  const continued = tokenizer.getLineTokens("value = \"" + "\\", "start");
  assert.equal(continued.state, "qqstring");
  assert.equal(continued.tokens.at(-1).type, "string");
  const closed = tokenizer.getLineTokens("continued\"; #2", continued.state);
  assert.equal(closed.state, "start");
  assert.deepEqual(closed.tokens[0], { type: "string", value: "continued\"" });
  assert.deepEqual(closed.tokens.at(-1), { type: "constant.language.object", value: "#2" });
});

test("MOO highlighting switches between comment and code without treating inline literals as comments", () => {
  const tokenizer = createMode().getTokenizer();
  const at = (text, state = "start") => tokenizer.getLineTokens(text, state);
  for (const line of ["\"whole-line comment\";", "#! local header", "#!", "//", "// several words"]) {
    assert.deepEqual(at(line), { state: "start", tokens: [{ type: "comment", value: line }] }, line);
  }
  for (const line of ["value = \"quoted\";", "\"quoted\"; return 2;", "value #! example"]) {
    assert.ok(at(line).tokens.every(({ type }) => type !== "comment"), line);
  }
  assert.deepEqual(at("value // two words").tokens.at(-1), { type: "comment", value: "// two words" });
  const open = at("value /* contains :markers");
  assert.equal(open.state, "comment");
  assert.deepEqual(open.tokens.at(-1), { type: "comment", value: "/* contains :markers" });
  assert.deepEqual(at("if ignored", open.state), {
    state: "comment", tokens: [{ type: "comment", value: "if ignored" }]
  });
  assert.deepEqual(at("done */ player", open.state), {
    state: "start",
    tokens: [{ type: "comment", value: "done */" }, { type: "text", value: " " }, { type: "variable.language", value: "player" }]
  });
  assert.deepEqual(at("/** TODO @tag_more */ return 1;").tokens.slice(0, 3), [
    { type: "comment.doc", value: "/** TODO " }, { type: "comment.doc.tag", value: "@tag_more" },
    { type: "comment.doc", value: " */" }
  ]);
});

test("MOO indentation distinguishes inline comment markers, doc columns, and unmatched closers", () => {
  const mode = createMode();
  const mixed = createDocument(["unchanged", "  x = 1; // tail", "  // selected", "unchanged"]);
  mode.toggleCommentLines("start", mixed, 1, 2);
  assert.deepEqual(mixed.lines, ["unchanged", "//  x = 1; // tail", "//  // selected", "unchanged"]);
  mode.toggleCommentLines("start", mixed, 1, 2);
  assert.deepEqual(mixed.lines, ["unchanged", "  x = 1; // tail", "  // selected", "unchanged"]);
  const lastUncommented = createDocument(["// first", "second"]);
  mode.toggleCommentLines("start", lastUncommented, 0, 1);
  assert.deepEqual(lastUncommented.lines, ["//// first", "//second"]);
  assert.equal(mode.getNextLineIndent("doc-start", "   * continuation", "\t"), "   * ");
  assert.equal(mode.getNextLineIndent("doc-start", "  /** header", "\t"), "   * ");
  assert.equal(mode.getNextLineIndent("doc-start", "  text with * later", "\t"), "  ");
  assert.equal(mode.getNextLineIndent("comment", "  ordinary comment", "\t"), "  ");
  const doc = createDocument(["  value = 1;", "    endfork"]);
  mode.autoOutdent("start", doc, 1);
  assert.equal(doc.lines[1], "endfork");
});

test("MOO outdent ignores block words embedded in assignment strings", () => {
  const mode = createMode();
  for (const [opener, closer] of [
    ["if (x)", "endif"], ["if (x)", "elseif"], ["if (x)", "else"],
    ["for value in (items)", "endfor"], ["while (x)", "endwhile"], ["try", "endtry"],
    ["try", "except"], ["try", "finally"], ["fork (1)", "endfork"]
  ]) {
    const doc = createDocument(["  " + opener, "    ignored = " + JSON.stringify(opener + " endfor") + ";", "      " + closer]);
    mode.autoOutdent("start", doc, 2);
    assert.equal(doc.lines[2], "  " + closer, closer);
  }
});

test("MOO highlighting keeps adjacent comments and string continuations uniform", () => {
  const tokenizer = createMode().getTokenizer();
  for (const [line, type] of [
    ["/* first *//* second */", "comment"],
    ["/** first *//** second */", "comment.doc"],
    ["/** word*word */", "comment.doc"]
  ]) {
    assert.deepEqual(tokenizer.getLineTokens(line, "start"), { state: "start", tokens: [{ type, value: line }] }, line);
  }
  let result = tokenizer.getLineTokens("value = \"continued" + "\\", "start");
  assert.equal(result.state, "qqstring");
  assert.deepEqual(result.tokens.filter(({ type }) => type === "string"),
    [{ type: "string", value: "\"continued" + "\\" }]);
  result = tokenizer.getLineTokens("last line\"; return #9;", result.state);
  assert.equal(result.state, "start");
  assert.deepEqual(result.tokens.filter(({ type }) => type === "string"), [{ type: "string", value: "last line\"" }]);
  assert.deepEqual(result.tokens.filter(({ type }) => type === "keyword"), [{ type: "keyword", value: "return" }]);
});

test("MOO indentation includes openers with trailing comments and excludes a nested branch at another depth", () => {
  const mode = createMode();
  assert.equal(mode.getNextLineIndent("comment", "  * plain block", "  "), "  ");
  assert.equal(mode.getNextLineIndent("doc-start", "  * documented block", "  "), "  * ");

  const trailing = createDocument(["  if (x) // keep this comment", "      endif"]);
  mode.autoOutdent("start", trailing, 1);
  assert.equal(trailing.lines[1], "  endif");

  const nested = createDocument(["  if (outer)", "    if (inner)", "    else", "    endif", "        endif"]);
  mode.autoOutdent("start", nested, 4);
  assert.equal(nested.lines[4], "  endif");
  assert.equal(nested.lines[2], "    else");
});
