# Changelog

All notable changes to this project will be documented in this file.

## 2026-12-21

### Fixed
- Restore Save in IDE tabs opened by game commands without arguments, including MOO mail drafts opened by `@send`.

## 2026-12-18

### Changed
- Ask whether to replace the contents of an IDE tab when the game reopens it, and report declined replacements through the MOO editor message hook.

## 2026-12-17

### Fixed
- Include the leading `#` when double-clicking an object number in the command input.

## 2026-12-13

### Fixed
- The IDE waits for Sindome to confirm property saves and keeps rejected or unconfirmed edits unsaved.

## 2026-12-07

### Changed
- Document MCP setup, game-side package contracts, and ToastCore integration.
- Bump Dome Client to 5.0.0. Existing games using SDWC controls for IDE browsing, hover previews, context profiles, or text wrapping need to migrate them to the corresponding [MCP 2.1 packages](https://github.com/SindomeCorp/dome-client/blob/main/docs/SDWC-OOB.md#supported-packages).
- Refresh the README screenshots and show channel chat routed to a split output window.
- Reorganize the README with dedicated Context Menus, IDE, and deployment guidance.

### Fixed
- Keep IDE saves and reconnects tied to the game that opened the document.
- Refresh clean tabs when a verb changes while preserving unsaved drafts.
- Restrict IDE messages to the game window and report unavailable browser data.
- Restore automatic context menu selection when Anaconda identifies a Dome connection.

## 2026-12-04

### Added
- Open and edit MOO verbs and text in the IDE on games that support MUD Client Protocol 2.1 and Simple Edit 1.0.
- Prompt for a VMS note in the IDE and confirm that the game saved the verb when the Sindome VMS companion is available.
- View MCP versions, packages advertised by the game, and their negotiation status under Client Options → Protocols.
- Support optional MCP packages for game-selected context menus and unwrapped terminal output.
- Negotiate IDE verb and property browsing over MCP.

### Changed
- Enable Mobile Friendly Text Wrap only on games that negotiate it, and show whether the game can select a context menu profile automatically.

### Fixed
- Reopening a verb after reconnecting refreshes the IDE tab's save reference and preserves unsaved changes.
- Reopening a verb after reloading the game page delivers its new save reference to the IDE window that stayed open.
- Save an open Sindome verb draft after logging back in without reopening it when the game supports edit renewal.
- Center IDE verb save feedback beneath the editing label.

## 2026-12-01

### Fixed
- Show context-menu profile notices only when the server selects a different profile from the one the client would otherwise use.
- Show blocked multi-MUD connection messages in the game output even when the status service is disabled.
- Update npm dependencies to resolve reported security advisories in the server and test tooling.

## 2026-11-30

### Fixed
- Restrict multi-MUD connections to public game addresses, including when a hostname resolves to a private or local address.

## 2026-11-28

### Fixed
- Restore focus to the control that opened Find even after pressing the shortcut again.
- Keep Find navigation from jumping to results for the previous query while a new query is pending.
- Stop a pending Find query from jumping to a result after closing and reopening Find.
- Prevent a pending Find result from jumping to the old query while typing a new one.
- Clean up the temporary link and file URL when a browser log download fails to start.
- Highlight the correct Find match in output containing host tags.
- Copy the highlighted output accurately when ANSI styling splits a host tag.
- Clear displayed MOO syntax errors as soon as the editor text changes, so old errors cannot block a save.
- Keep the note viewer’s Save button within the viewport on touch-sized screens.
- Indent MOO blocks after trailing comments and preserve comment and string indentation when typing block keywords.
- Keep output context menus responsive when Find changes how a reference is highlighted.
- Leave missing note metadata blank and show save and validation feedback in the note viewer.
- Keep rejected pastes and newlines out of undo history when a local IDE editor reaches its line limit.
- Keep keyboard focus inside the VMS save dialog, restore it on close, and let Enter activate Cancel without saving.
- Open the correct IDE reference on modifier-click when a variable or property name includes `this`.
- Prevent delayed Find jumps from restoring an old highlight after closing Find, changing the query, or jumping again.
- Keep MOO block indentation correct when earlier multiline comments or strings contain block keywords.
- Hide IDE reference previews when the pointer leaves the editor and keep nearby references reachable.
- Keep editing shortcuts from acting on documents while the IDE shortcut guide is open, and restore focus when it closes.
- Ignore syntax diagnostics from an older IDE buffer as soon as the document changes.
- Resume IDE syntax checking after a temporary failure to load the MOO parser.
- Keep revised output filters working when a routing worker fails on older settings.
- Keep the active context-menu profile when an older server request finishes after an Options reload.
- Prevent canceled overlapping long presses from pausing output scrolling.
- Match word alerts against visible output when ANSI styling splits a word.
- Keep wider rows in a nowrap output block from jumping back when a narrower row reaches its horizontal scroll limit or arrives while the block is scrolled.
- Apply the selected theme when opening the IDE and load Ambience in both editor modes.
- Show why Open in Scratchpad is unavailable when the IDE disables it, including when the game-status service is off.
- Reject context menu imports with invalid selection actions and keep the previous configuration active.
- Reject context menu rules that declare a capture type as a non-string value.
- Reject malformed preference imports without applying settings from outside the preferences object.
- Keep an older preference file from overwriting a newer import or interrupting a reset.
- Report preference download failures and release temporary download links so exporting can be retried.
- Keep focus on the password field when a click dismisses the saved-character picker.
- Keep the character picker choices below its buttons so the first choice can be clicked in Firefox.
- Keep separate output lines readable in screen-reader announcements when several updates arrive together.
- Clear custom output filter test results when the draft changes or is canceled.
- Fill the IDE hover preview when a reply arrives for the symbolic reference after moving to its numeric object reference.
- Keep command hints on the current role and prevent an in-flight request from bringing hints back after they are disabled.
- Keep open command hints aligned with the input when the window resizes or scrolls.
- Disable command hints only when the URL sets `ac` to `no`.
- Close selected-output context menus when part of their selection is removed from scrollback.
- Preserve output context-menu underlines when closing Find or moving to another match.
- Keep errors from a discarded output selection from appearing after selecting different text.
- Save the full value entered in a numeric Options field, including scientific notation, so a scrollback limit such as `1e2` keeps 100 lines.
- Keep numeric URL fragments intact in the legacy output renderer without changing nearby object references.
- Stop grouping new legacy output when Mobile Friendly Text Wrap is turned off during a nowrap block.
- Keep errors from an earlier clipboard request from interrupting a newer output selection.

## 2026-11-27

### Fixed
- Fail the asset build if a selected browser script cannot be compiled, preserving the previous client assets.
- Keep the previous client assets when a build fails and prevent startup without a successful build.
- Cancel incomplete game connections and wait for the TLS handshake before reporting a secure connection.
- Prevent overlapping status checks from replacing fresh results with stale responses.
- Discard queued output from old connections even when context menus are disabled.
- Keep context menus available throughout large output bursts without overflowing the matching queue.
- Apply edits to shipped Player JSON unless explicitly overridden by local configuration.
- Restore the latest recognized server profile after a failed context-menu reload while preserving session resets and user overrides.
- Reject unusable profile regexes during bounded startup validation and disable context menus with a logged error when no usable files remain.
- Preserve output line boundaries around client control messages so login profile selection works regardless of network packet splits, including split CRLF newlines.
- Keep website session updates when a concurrent read-only request finishes later.
- Keep the health endpoint available when its configured restart timestamp is invalid.
- Shorten complete links independently and keep original links when the shortening service returns an error or no key.
- Use the legacy stylesheet for log exports if the compiled stylesheet is blank.
- Clean up HTTP and HTTPS startup listeners after a failed bind so the server can retry cleanly.
- Match equivalent IPv4-mapped IPv6 spellings in the IP blocklist.
- Preserve split UTF-8 output, editor content, and SDWC payloads across game packets.
- Resume ordinary output after an overlong Telnet subnegotiation ends.
- Ignore stale output after disconnect or reconnect and close the previous game connection promptly.
- Keep IDE display preferences usable when browser storage is blocked.
- Clear the alert when returning to focused output or a context menu without moving keyboard focus.
- Keep the selected character and password when Add Character is canceled.
- Keep context menus working when the matching worker sends a malformed or late reply.
- Keep newer context-menu imports and edits when an older JSON file finishes reading late.
- Keep the local editor from flagging ordinary variable names such as `constructor` as MOO block keywords.

### Added
- Add wildcard @rewind menus for `[+][channel]` and `[-][channel]` tags in Player, GM and Programmer profiles.
- Group GM and Programmer verb/property actions separately from all owning-object actions, with explicit target headers, keyboard navigation and configurable JSON composition.
- Add @list immediately below @edit in Programmer verb menus for numeric and symbolic references.

- Add named Stryker profiles for server and client code beyond the original mutation suite.

### Changed
- Refresh the client build, server, and editor dependencies while retaining the existing runtime and browser support requirements.
- Require Node.js 26 or newer to run the client server and development tools.
- Upgrade the local editor to Tailwind CSS 4. The editor now targets Chrome 111+, Firefox 128+, and Safari 16.4+.

## 2026-11-25

### Added
- Document MOO login notifications for selecting Player, GM or Programmer menus and resetting the session choice.
- Add an enabled-by-default ENV switch for context menus; automatically disable them with a logged error when no registered JSON profile file is usable.
- Add a context-menu JSON authoring guide with import instructions, a complete personal profile, safe templates, native actions and troubleshooting.
- Add an optional Basic setting to underline text with context-menu actions across output panes and pop-outs, without changing text selection or ANSI formatting.

### Changed
- Make Player menus selected-text Copy only, with no reference matching or underlines; keep staff reference and Scratchpad actions.
- Match Context Menus Basic/Advanced tabs to Presentation tabs, including their styling and placement directly below the main Options tabs.
- Simplify Context Menus Options with Basic/Advanced tabs, a bold active profile, and automatic Player-first fallback instead of a fallback dropdown; disable menus when no profiles are available.
- Put Copy to Clipboard first in every shipped reference menu, keeping the remaining commands in their existing order.
- Center profile-change notices in a translucent, nonblocking overlay above client controls.

### Fixed
- Keep prepared selected-text menus available immediately after switching profiles, without needing a second right-click or refresh.
- Keep object and symbolic references normally selectable so Firefox opens reference menus on the first right-click instead of automatically selecting the reference.

## 2026-11-24

### Added
- Add typed symbolic Programmer references and source-shaped traceback Copy Frame, plus Look before Copy in GM and Programmer object menus.
- Ship separate Player, GM and Programmer context-menu JSON files, with typed role actions and safe registered-file fallback.
- Add configurable reference and selection context menus across output panes and pop-outs, with keyboard access, editable JSON, session-selected profiles, and a global Options override.
- Copy selected output or open it unsaved in the existing IDE Scratchpad; saving to the game remains a separate explicit action.

### Changed
- Reuse compiled context-menu regex rules across output rows, refreshing them when JSON configuration reloads.

### Fixed
- Target right-clicked references across auto-selecting ANSI spans, and list keyboard reference choices in text order.

## 2026-11-20

### Fixed
- Center highlighted Find results in their output window and keep the start of Main's history clear of its toolbar.
- Keep output scrolling when Firefox makes a forward scroll adjustment as content grows, preventing input clicks from appearing to pause Main while Scroll Up to Pause is enabled.

## 2026-11-14

### Fixed
- Match both `|C|` and `|W|` prefixes with the SIC filter in the Sindome example presets.
- Preserve incoming output and redock safely when a companion navigates to another origin without notifying main.
- Keep URL-supplied secondary presentation settings consistent with controls, preference exports, and later visits.
- Scale saved-log line spacing with the selected font size so larger text remains readable.
- Hide the editor-window list when no individual editor windows remain, including IDE payloads, and preserve existing windows when replacement is cancelled.
- Allow output filters to route complete SDWC nowrap blocks using their first nonblank line, preserving formatted output in secondary and popped-out windows.

### Added
- Add Main Window and Secondary Window presentation tabs with independently saved output fonts, sizes, and themes; older imports copy Main settings into Secondary, and saved logs use Main presentation.
- Pop out secondary output into a browser companion with shared history, Find, copying, independent pause controls, and Redock in either window.
- Automatically redock closed companions and restore docked layouts on later visits; native mobile app WebViews retain docked splits.

## 2026-11-13

### Fixed
- Let small mouse-wheel movements, scrollbar arrow clicks, and slow touch swipes enter scrollback immediately instead of snapping back to the bottom.
- Keep secondary-window controls clear of the native scrollbar arrows.

## 2026-11-12

### Added
- Group output filters into Player, Admin, and Custom views with selected/total counts and selections that remain active across groups.
- Added resizable output splits with channel presets, optional custom regex filters and testing, and saved layouts included in preference imports and exports.
- Added full-history output Find, independent window pause controls, and copying ranges across scrollback.
- Added output-window and rendering documentation, browser checks, and long-session performance replays.

### Changed
- Ship a game-neutral Channels preset by default, provide the Sindome catalog as an optional example, and group environment settings under Window Splits.
- Sort output filters alphabetically within each group, including custom filters.
- Display output-filter checkboxes in three responsive columns on wider screens.
- Use normal mouse selection and Ctrl/Cmd+C for copying output.
- Render only nearby scrollback to keep large sessions responsive while retaining ordered history for unified log exports.
- Prepare large logs in cancellable chunks and release offscreen media previews.

### Fixed
- Match both primary `[+]` and secondary `[-]` channel prefixes in the default and example output filters.
- Treat typed autocomplete text literally so brackets and other punctuation cannot throw regex errors.

## 2026-10-30

### Fixed
- Prevented IDE editor line clipping that could make underscores appear as spaces.

## 2026-10-29

### Fixed
- Updated the MOO parser so valid nested `try`/`finally` blocks no longer report missing semicolons or block IDE saves.

## 2026-10-11

### Fixed
- Turning off Shorten Long Web Links now stops shortening on the active connection without a reload, including pending results that arrive while the setting is off.

## 2026-10-10

### Added
- SVG links now support automatic and manual image previews with the existing preview width limit.

### Fixed
- Generated short links now default to HTTPS; set `SHORTEN_USE_HTTPS=false` for HTTP-only shortener hosts.
- Image previews now recognize actual URL path extensions, including WebP and AVIF, regardless of case or query strings. Media names in hostnames or query parameters no longer create false preview controls; manual and automatic previews use the same detection.

## 2026-09-23

### Fixed
- Added search crawler restrictions for player pages in both connection modes and marked multi-game connection links as nofollow.

## 2026-07-06

### Fixed
- Fixed SDWC nowrap blocks so preformatted output preserves repeated and leading spaces.

## 2026-06-30

### Changed
- Updated vulnerable transitive dependencies to patched versions.

## 2026-06-26

### Added
- Added an Android App link to the splash page footer.

### Changed
- Bumped the application version to 4.4.1.
- Bumped the application version to 4.4.2.

### Fixed
- Fixed Telnet IAC negotiation bytes appearing in the web client output.

## 2026-06-25

### Changed
- Updated the MOO setup documentation and included verbs.

### Fixed
- Fixed the multi-MUD connect page so missing TLS render data no longer returns a 500 error.

## 2026-06-24

### Added
- Added explicit backend MUD TLS support with `MUD_TLS_ENABLED`, including forced TLS for single-MUD deployments and opt-in TLS per multi-MUD connection.

### Fixed
- Split multi-MUD connection stats by TCP and TLS so the splash list can reconnect to either transport for the same host and port.

### Changed
- Clarified `MUD_TLS_ENABLED` documentation for direct TLS links, fallback behavior, and split TCP/TLS multi-MUD stats.
- Bumped the application version to 4.4.0 for the MUD TLS release.

## 2026-06-10

### Added
- Added a production deployment guide covering required environment variables, Let's Encrypt TLS setup, process management, and production-only configuration differences.

## 2026-06-08

### Added
- Added optional MOO parser support for verb editors behind `EDITOR_IDE_PARSER=moo`, including Tree-sitter diagnostics in the classic editor and EditorIDE.
- Added `EDITOR_IDE_PARSER_BLOCK_SAVE` so deployments can block IDE `@program` saves while MOO parser errors are visible and move the editor to the first error.
- Added MOO block-balance diagnostics that report missing `endif`, `endfor`, `endwhile`, `endtry`, and `endfork` markers on the opening block line with a final-line summary for nested missing terminators.

### Changed
- Updated verb editor MOO parser assets to use the published `tree-sitter-moo` npm package.

### Fixed
- Fixed MOO parser loading by using a browser-valid Wasm parser artifact from the packaged `tree-sitter-moo` release.
- Fixed MOO Ace highlighting so single-quoted text such as `'ANON'` is no longer highlighted as a string.
- Fixed blocked MOO parser saves so the IDE editor visibly flashes the first error line.

## 2026-06-04

### Added
- Added documentation for the `/health/` endpoint response shape and configuration.
- Added a configurable IP block list for rejecting exact client IPs across HTTP and Socket.io requests.

### Changed
- Added `HEALTH_ENDPOINT_ENABLED` so deployments can disable the `/health/` endpoint.
- Added help text to all General client options so each option shows a question-mark tooltip explaining its behavior.

### Fixed
- Fixed client-options Yes/No buttons so clicking the active value no longer flips the visual state away from the value being saved.
- Fixed command hints so toggling them off and back on rebuilds a visible suggestions overlay and respects the Command Hints preference when user type metadata arrives.

## 2026-06-03

### Added
- Added IDE feature flags for Object Browser, Property Browser, hover overlays, reference navigation, and scratch actions so deployments can disable unsupported MOO integrations.

### Changed
- Made dark mode the default for the IDE editor while preserving saved theme preferences.
- Closed the IDE window automatically when closing the last editable tab leaves only Object Browser or Property Browser tabs behind.
- Highlighted user-defined MOO access receivers with the object-receiver color while keeping built-in variables such as `this` and `player` visually consistent.
- Added distinct MOO verb editor highlighting for access receivers, cored/direct object receivers, and property names.
- Distinguished builtin functions from in-MOO verb calls and corified object references in the MOO verb editor highlighting, including separate call-name coloring for MOO verb invocations.
- Updated the MOO verb editor mode with ToastStunt error constants, booleans, object and core references, MOO operators, and keyword-block indentation while removing JavaScript-derived highlighting.
- Updated MOO builtin highlighting in the verb editor to match ToastStunt's builtin function list.
- Highlighted additional MOO type constants in the verb editor, including `MAP`, `WAIF`, `ANON`, and `BOOL`.
- Updated the verb editors to insert two spaces for tabs so indentation matches MOO-shipped source.
- Routed client-options commands, panel controls, imports, and resets through one controller so preference writes validate, persist, and apply live effects consistently.
- Refactored the browser-client health UI into a focused controller for status messages, socket errors, panel controls, graph updates, and polling.
- Clarified MUD/MOO terminology in the README while preserving legacy route, config, and documentation names.

### Fixed
- Hid the IDE reference-jump shortcut from the shortcuts overlay when ctrl/cmd-click navigation is disabled.
- Corrected setup and MOO integration documentation for local env defaults, IDE feature flags, SDWC request payloads, and MOO-side setup examples.
- Kept the IDE VMS note field visible while a cleared note input still has focus so notes can be fully replaced without collapsing the editor control.
- Fixed IDE editor MOO access highlighting so property names and cored/direct receivers use the same distinct colors as standalone editor windows.
- Fixed MOO verb editor access highlighting so property names and cored/direct object receivers remain visually distinct after Ace themes load.
- Fixed MOO verb editor outdent detection for typed closing block keywords such as `endfor`.

## 2026-06-02

### Added
- Added Knip dead-code analysis commands for finding unused files, exports, and dependencies.
- Added regression coverage to keep browser-client modules from reintroducing the legacy `dome` singleton.

### Changed
- Reduced client-options maintenance debt by rendering option rows from schema metadata and documenting intentional Knip suppressions.
- Reduced client options and connect-page debt by moving option storage keys and render defaults into schema helpers and extracting connect-page workflow binders.
- Replaced the internal browser-client `dome` singleton and shared socket state with explicit client runtime composition.
- Routed editor and IDE window coordination through injected client state and `postMessage` instead of browser-facing `window.dome` access.
- Removed legacy browser-client setup wrapper assignments now that startup and tests use explicit setup exports.
- Reduced legacy browser-client setup hook usage in reconnect, preferences, and socket-output flows.
- Split server listen, close, and bound-address helpers out of the server startup path.
- Split Socket.IO manager binding out of the server startup path.
- Split HTTP and HTTPS server creation out of the server startup path.
- Split Express app creation out of the server startup path while preserving route and middleware behavior.
- Wired socket lifecycle setup through explicit client composition exports.
- Wired health-check setup through explicit client composition exports.
- Wired input-reader and autocomplete setup through explicit client composition exports.
- Wired autoscroll and output parser setup through explicit client composition exports.
- Wired window-handler and editor-support setup through explicit client composition exports.
- Wired button and chevron setup through explicit client composition exports instead of standalone side-effect startup imports.
- Split button workflows for reconnect, log download, clear-buffer confirmation, overlays, and image preview into focused helpers.
- Extracted health status classification, connection-error diagnosis, detail rendering, and graph-series shaping from the health UI setup.
- Extracted connect-page saved-user storage and connection intent helpers so local profile persistence and player-client URL building are tested outside DOM setup.
- Removed obsolete connect-page migration for legacy `dc-username` and `dc-password` local profile keys.
- Split client options import/export helpers and schema-driven dropdown metadata out of the options DOM setup.
- Replaced the Editor IDE technical debt plan with a roadmap focused on tab planning, save flow, shortcuts, overlays, and orchestration cleanup.
- Refactored the Editor IDE internals into focused planning, save-flow, shortcut, overlay, browser command, recent-tab, and label helpers while preserving existing behavior.
- Centralized client option display names in the shared option schema so option UI labels stay aligned with command and preference metadata.
- Extracted client option preference parsing, command parsing, and validation into pure helpers to reduce client options side-effect coupling.
- Split socket output rendering from protocol side effects so buffer rendering, SDWC nowrap handling, IDE messages, alerts, and scrollback pruning are easier to maintain.
- Introduced an explicit client composition initializer so browser setup can be wired with injectable setup hooks while preserving existing startup behavior.
- Decomposed server socket handling into focused address resolution, MUD connection, data flow, and session event helpers while preserving connection behavior.

### Fixed
- Suppressed intentional Knip export warnings for internal test seams and setup APIs while preserving file and dependency checks.
- Removed stale dead-code findings for unused replacement data and same-module-only helper exports.
- Fixed the dead-code dependency check by removing unused test helper packages and ignoring Stryker's built-in command runner false positive.
- Kept fallback autocomplete suggestions above the input buffer with a readable gap instead of overlapping typed commands.
- Fixed Enter-key command submission when the input buffer is initialized before the socket connection is assigned.
- Hardened the IDE editor against malformed window messages and unavailable socket, opener, root, or Ace editor APIs.

## 2026-06-01

### Added
- Added auth contract tests for malformed upstream payloads to lock expected login failure and user-sanitization behavior.
- Added status contract tests to verify malformed status-service payload schemas degrade to safe fallback state.
- Added integration config-matrix coverage for high-risk deployment modes (single vs multi-MUD and auth enabled vs disabled) with isolated per-case test processes to prevent module-cache cross-contamination.
- Added reusable HTML golden-snapshot integration coverage for key routes (`/`, `/player-client/`, and multi-MUD `/game-owner-questions/`) across high-value mode variants.
- Added a scoped mutation-testing profile (`npm run test:mutation`) for critical server modules with Stryker configuration and HTML reporting output.

### Changed
- Moved user-facing testing guidance out of `README.md` into a dedicated `docs/TESTING.md` guide.
- Added up-to-date test command coverage and coverage-threshold guidance in the new testing guide.
- Hardened status-service polling by validating required payload schema fields before accepting upstream status data.
- Hardened website-auth handling by validating upstream payload shape (`status`, `message`, and required `user` object for `status: "ok"`) before mutating session state.
- Updated lint configuration to exclude `.stryker-tmp/` mutation sandbox artifacts from repository-wide lint runs.
- Updated Stryker reporting to emit machine-readable JSON output while preserving live terminal progress.
- Added dedicated mutation scripts for warm-cache prep and hotspot-only runs to speed up mutation-testing iteration.

### Fixed
- Added a socket connect-timeout safeguard so stalled TCP connect attempts fail fast instead of hanging indefinitely.
- Restored the `npm run test:mutation` script and Stryker dev dependency so mutation testing works after clean installs.
- Fixed `npm run test:mutation:hot` to pass the dedicated Stryker config file using the CLI's positional config argument format.

## 2026-05-29

### Added
- Added a dedicated `npm run test:integration` command to run app-level integration tests separately from the default test suite.
- Added server integration coverage for core HTTP route availability, Socket.IO connection startup, website-login flow, and status-service endpoint behavior with mocked upstream dependencies.
- Added integration coverage for auth session continuity, auth upstream network failure behavior, static asset serving contracts, security header baseline checks, and global route-error handling.
- Added integration coverage for log export endpoint behavior (`/save/:filename`) including attachment headers and filename sanitization.
- Added integration coverage for multi-MUD successful socket connections updating persisted connection metrics on disk and validating reload behavior.
- Added DOM-driven integration coverage for client options export/import controls, including JSON round-trip and legacy theme normalization on import.
- Added integration coverage for multi-MUD failed-connect metrics behavior, multi-MUD host/port fallback behavior, and status-service non-JSON/invalid-JSON degradation paths.
- Added integration coverage for per-agent session isolation, socket input lifecycle status/disconnect flow, shortener-failure passthrough behavior, and HTTPS startup binding metadata.
- Added integration coverage for website-login redirect variants (`gogogo` auto character redirect, safe `return` override, and unsafe `return` fallback to `/`).
- Added integration coverage for status-service transition behavior from healthy to degraded and back to healthy.
- Added integration coverage for connect-page user flow actions (`Connect as Guest`, `Connect Manually`, and `Connect Now`) validating local client state persistence behavior.
- Added integration coverage for log export edge cases including empty buffers, large buffers, Unicode payloads, and encoded download filenames.
- Added integration coverage for client options destructive-flow guardrails, including reset cancellation behavior and partial-invalid import reporting.

### Changed
- Updated server startup internals so `start()` accepts optional runtime overrides (for example ephemeral test ports) and returns bound runtime address metadata for integration harnesses.
- Improved status polling testability and test-runner shutdown behavior by adding an explicit status refresh hook and unref'ing background status timers.
- Updated server shutdown to remove its `uncaughtException` listener, preventing listener accumulation across repeated integration server boots.
- Added a test-only multi-MUD metrics reset hook to isolate integration runs from module-level in-memory state.

## 2026-05-28

### Added
- Added a multi-MUD connect-page `Game Owner? Got Questions?` box between the connect form and connection stats, linking to a new game-owner guide page.
- Added a multi-MUD-only `/game-owner-questions/` page explaining the `#$# dome-client-user` marker flow, the `@dome-client-user <hostname-or-ip>` response behavior, and where to find more details in the Dome Client GitHub repository.

### Fixed
- Removed the outdated Chrome performance warning from the connect splash page now that the prior Chrome-specific issue is no longer affecting users.
- Removed legacy Chrome `weak browser` detection for scrollback defaults and now default to unlimited scrollback (`performanceBuffer=0`) across browsers.
- Multi-MUD mode log downloads now use a consistent `dome-client` filename prefix instead of the configured game name.

## 2026-05-27

### Added
- Added `MULTI_MUD` mode (default off) to enable legacy-style host/port-first splash flow with multi-game connect support.
- Added persistent multi-MUD connection analytics storage (`data/multi-mud-metrics.json`) so game usage counts survive restarts.
- Added ANSI TrueColor rendering support for foreground/background sequences (`38;2;r;g;b` and `48;2;r;g;b`) using inline RGB styles in the line buffer and saved logs.
- Added a `Scroll Up to Pause` client option that pauses auto-scroll when you scroll up and resumes when you return to the bottom.
- Added `Input Font` and `Input Font Size (pt)` client options so command entry text can be customized independently from output/editor fonts.
- Added `Input Font Color` and `Input Background Color` options with mobile-friendly color pickers and hex inputs for precise command-entry styling.
- Added `Output Font Size (pt)` as a separate client option so output text size can be adjusted independently, defaulting to the legacy output size.
- Added an `Import/Export` Client Options tab for downloading all preferences as JSON and importing them locally without server upload.
- Added a `Reset to Defaults` action in Client Options Import/Export with a confirmation warning before overwriting current settings.

### Changed
- Renamed the `SDWC No-Wrap Blocks` client option to `Mobile Friendly Text Wrap` for clearer user-facing wording.
- Renamed backend connection environment variables from `MOO_HOST`/`MOO_PORT` to `MUD_HOST`/`MUD_PORT` across app config, docs, examples, and tests.
- Renamed the game-name environment variable to `MUD_NAME` across env validation, config wiring, docs, and tests.
- Updated the main client command input to request plain text mobile keyboards without autocapitalize, autocomplete, or autocorrect.
- Organized Client Options into General, Presentation, and Local Editor tabs, renamed `Output Colors` to `Theme`, and removed admin-only wording from editor options.
- Tightened Client Options dropdown widths to a consistent medium size, widened option labels, and left-aligned Presentation color/size controls for cleaner mobile layout.
- Client options JSON import now applies recognized keys, skips unknown keys, and reports invalid JSON errors in the client output buffer.

### Fixed
- Fixed real-device mobile top control behavior by anchoring mini-controls to the client container on touch devices so output-area icons remain pinned while scrolling.
- Fixed very small-screen controls by converting mini-controls into an in-layout toolbar above the input buffer so actions remain accessible while output scrolls.
- Fixed shortcuts overlay positioning on mobile by centering the dialog within the viewport and constraining width/height to avoid left-edge clipping.
- Added a small-screen confirmation prompt before `Clear Buffer` clears output to reduce accidental buffer wipes on mobile.
- Improved small-screen mini-controls usability by switching to text-forward buttons (showing labels like Settings/Shortcuts/Clear Buffer/Log) with larger touch targets.
- Replaced browser-native small-screen clear-buffer confirmation with an in-app overlay dialog that includes explicit Cancel and Clear Buffer actions.
- Scoped small-screen text-heavy mini-controls to touch devices so narrow desktop windows keep compact icon controls and avoid clipping the Log button.
- Updated footer version/corporate/changelog link styling on the connect screen so those links render with clear link color and underlines.
- Simplified `MULTI_MUD` splash flow to host/port direct connect only (removed Next/back and character/password entry in that mode).
- Improved connect-page character picker sizing and dropdown width so the selector no longer appears undersized or cramped.
- Preserved existing xterm256 class-based color mapping behavior while adding TrueColor, so client color schemes continue overriding palette-based colors as before.
- Fixed ANSI rendering for SGR reset/toggle sequences (`22m`, `25m`, `7m`, `27m`) so bold/blink/inverse styles stop correctly and raw escape codes are no longer shown in output.
- Replaced regex ANSI rendering with a stateful stream parser so SGR resets, inverse fg/bg swapping, xterm256 themed colors, TrueColor, and split escape sequences render consistently with terminal behavior.
- Updated default-color inverse rendering to use explicit inverse foreground/background colors (instead of CSS filter inversion) for closer terminal visual parity.
- Fixed `Scroll Up to Pause` so enabling or disabling it from Client Options takes effect immediately without requiring a reload.
- Fixed the `Transparent Overlays` option so autocomplete overlays keep the selected transparency when toggled or rebuilt.
- Expanded `Transparent Overlays` so it now also affects shortcuts, history search, client options, and the MOO status detail overlay.
- Fixed duplicate Client Options initialization that could bind repeated Import/Export handlers, causing multi-download behavior.
- Fixed Import/Export theme compatibility by normalizing legacy editor theme values (`ambiance`/`tomorrow`) during import.
- Fixed Import/Export options panel stability by ignoring non-option rows in options refresh/binding logic.
- Enforced numeric validation and `8..24` range checks when writing `Output Font Size (pt)` and `Input Font Size (pt)` via client options/import/commands.
- Removed duplicate standalone Client Options script loading so the options UI uses the same runtime preference instance as the main client, restoring immediate live updates for input/output font family, size, and input colors.

### Changed
- Added Import/Export success/error toast messages in Client Options and a warning that import overwrites current settings, with guidance to export a backup first.
- Made Import File and Export File buttons the same width for a consistent layout.
- Renamed Import/Export action labels to `Export File` and `Import File`, moved feedback toast into the Import/Export panel, and changed Import/Reset confirmations to explicit destructive-action warnings.

## 2026-05-22

### Added
- Added a new client option, `SDWC No-Wrap Blocks` (default off), to enable horizontal-scroll rendering for explicit SDWC nowrap marker regions.

### Changed
- Added support for server OOB markers `#$# SDWC-START-NOWRAP` and `#$# SDWC-END-NOWRAP` so marked output streams into a dedicated no-wrap horizontal-scroll block while preserving per-line styling.
- Updated log/export styling parity so SDWC nowrap blocks retain their horizontal-scroll presentation in rendered output.
## 2026-05-21

### Added
- Added local glyphicon sprite assets (`public/img/glyphicons-halflings.png` and `public/img/glyphicons-halflings-white.png`) to remove runtime dependency on remote icon images.
- Added a `Ctrl+R` command-history search overlay with live filtering, keyboard navigation, and click-to-select support that inserts the chosen command back into the input buffer.
- Added a new client option to choose log export style between default inline CSS and legacy linked `https://sindome.org/css/dome.css` output.

### Changed
- Migrated legacy dome utility/button/icon styles into the LESS source and bundled them in `/css/client.css`, replacing runtime dependency on remote `https://sindome.org/css/dome.css`.
- Updated HTML log export to inline the client stylesheet directly in downloaded log files so session logs no longer depend on Sindome-hosted CSS.
- Updated keyboard shortcut help to document `Ctrl+R` command-history search.
- Updated command-history search results so the active selection uses the client blue highlight with high-contrast white text, auto-scrolls into view during keyboard navigation, and expands to show full wrapped command text.

### Fixed
- Prevented mobile connect-page horizontal overflow so the main auth panel, Website Login box, guest actions, and footer no longer bleed off the screen on small viewports.
- Restored responsive visibility utility classes (`hidden-xs`/`hidden-sm`/`hidden-md`/`hidden-lg`) so player-client top controls collapse back to glyph-only labels on small screens.
- Fixed real-device mobile styling mismatch by serving local `client.css` for all device types and removing runtime dependency on external `dome.css`.
- Fixed exported HTML log typography fallback so buffer text stays monospace when `Source Code Pro` is unavailable offline.
- Restored base legacy UI styling (`.btn`, `.hidden`, `.close`) in bundled client styles so connect-page buttons and the Chrome performance warning render correctly without remote `dome.css`.
- Aligned extracted legacy global/link/button/title styles with Sindome’s `dome.css` so connect-page buttons, heading color, and version/changelog link colors match expected appearance more closely.
- Restored explicit terminal font styling for `#inputBuffer` so command entry text matches the expected in-game monospace appearance.
- Restored the input buffer top separator border to prevent visual clipping/offset at the bottom edge and match legacy `dome.css` behavior.
- Corrected input buffer edge styling by removing the thicker top separator and restoring bottom spacing so the bottom line remains visible without increasing top border thickness.
- Added mobile-only up/down history buttons beside the input box that trigger the same command-history navigation behavior as keyboard arrow keys.
- Fixed mobile history button behavior in multiline input so caret navigation now matches arrow-key behavior before history recall triggers.
- Increased small-screen input box height beside mobile history buttons so the textarea fills the control column height without leaving dead space.
- Filtered exact duplicate entries from command-history search results so repeated identical commands appear once.
- Corrected history-search overlay/input sizing so the search field no longer expands beyond modal edges on smaller screens.

### Removed
- Removed unused `WEBSITE_BASE` environment variable from env validation, app config wiring, server template locals, and env example files.

## 2026-05-19

### Changed
- Bumped displayed client version to `4.0.1` so the footer and server startup version match `package.json`.
- Updated app version wiring to use `APP_VERSION` first, then `package.json` version, with a final fallback to `0.0.0`.
- Unified client stylesheet loading to always use `/css/client.css` across desktop, phone, and tablet requests.

### Fixed
- Reduced IDE toolbar button sizing and enabled responsive wrapping so top-row controls and editor content remain visible at the default non-maximized window size.
- Restored `npm run build` behavior by making the build script execute the asset pipeline when run directly.
- Re-centered IDE tab close buttons so the `×` icon stays visually centered within each tab.
- Added a global `window.DomeBridge` ingress API so mobile native bridge integrations can route inbound game data through the standard client parser and retain color/format rendering.
- Enabled mobile native bridge log downloads by sending generated HTML logs through `window.DomeNative.downloadLog` when available, with browser download fallback retained.
- Added native-bridge socket shimming in the client bootstrap so mobile wrappers with `window.DomeNative` can run transport through the native bridge instead of initializing browser Socket.IO.
- Buffered native bridge startup events until `window.DomeBridge` is ready, then flushed queued data so initial MOO splash output is not dropped on app load.
- Added an explicit native `bridgeReady` handshake so Android can hold and replay pre-init socket payloads that arrive before page scripts are ready.

### Changed
- Switched IDE top-bar theme, wrap, and tab-orientation controls to compact icon/glyph buttons with tooltips to improve fit at smaller window sizes.
- Changed the IDE shortcuts control to a compact glyph button and reduced tab button padding so more tabs fit comfortably in the tab strip.
- Made the IDE shortcuts modal responsive at smaller/zoomed window sizes by reducing typography scale and adding internal scroll handling.
- Reworked IDE toolbar responsiveness so controls/status/save/close stay on the first row at smaller sizes, with the editing context line moved to a centered second row.
- Removed small-screen toolbar horizontal scrolling, tightened mobile control sizing, and shortened `View Saved Scratch` to `View Scratch` for better fit.
- Shifted IDE toolbar responsive breakpoint to `md` so 640px stays in two-row mode, keeping the editing label visible below controls while further reducing mobile button sizing.

## 2026-05-18

### Added
- Added global autocomplete feature toggle (`AUTOCOMPLETE_ENABLED`) with default-off behavior and dedicated setup documentation (`docs/AUTOCOMPLETE.md`).

### Changed
- Renamed IDE window title branding to `Dome-Client Developer IDE [tab-count]`.
- Updated runtime defaults to be more generic by setting `WEBSITE_BASE` and `SHORTEN_DOMAIN` defaults to empty values.
- Updated `.env` example files to reflect new defaults and include autocomplete toggle guidance.
- Expanded and aligned setup documentation across README and `docs/` for autocomplete, URL shortener, and website auth behavior.

### Fixed
- Prevented website-login crashes when remote auth returns null entries in `user.chars` by filtering invalid characters before session storage and rendering.
- Reduced excess empty space in the logged-in "Play As ..." panel by removing fixed desktop minimum height so the box fits its content.

### Removed
- Removed the non-functional lock/unlock toggle from the logged-in "Play As ..." section.
- Removed outdated internal UI polish scratch doc (`docs/UI-POLISH.md`) to keep release docs focused on active features and operator setup.

## 2026-02-17

### Added
- Added a configurable 20-line IDE limit for `@local-save-note`.

## 2026-01-08

### Added
- Configurable line limits for `@local-save-node` and `@local-save-node-admin` in the IDE editor.

## 2026-01-07

### Added
- Prompt before closing the tab or window when the socket is still connected.

## 2025-12-21

### Added
- Prime the alert tone on first interaction so autoplay restrictions don't block chimes.

### Fixed
- Treat mention chimes as case-insensitive.

## 2025-10-12

### Added
- SSL ACME check route.

## 2025-09-30

### Changed
- Updated health overlay timestamps to display in the browser's local time zone instead of UTC.
- Added an optional UTC mode to the client date formatter to keep tests deterministic while defaulting UI to local time.

## 2025-09-21
- Made log downloading a fully local thing, so that it doesn't hit the server (better if the server goes down, and won't overload the server on large logs)

## 2025-09-18
- Fixed double scrollbar issue in FireFox
- Added health check
  
## 2025-09-04
- Updated health check to have a higher ceiling for available ram
- Fixed bug with command suggestions being off causing console errors

## 2025-09-02
- Fixed a bug where you'd get reconnected while on the @quit disconnect screen
- Added a view saved scratch button to the admin editor

## 2025-08-31

### Added
- Configurable shorten request timeout.
- Changelog link on the client connect page.
- Ability to send empty input commands.
- Button and Ctrl+Shift+L shortcut to toggle word wrap across all IDE tabs.

### Changed
- Simplified connect flow by removing the options button and streamlining the URL.
- Updated ACE print margin to 120 characters.
- Silenced healthcheck logs.
- Added bottom padding to the buffer.
- Improved health overlay behavior to close on mouse exit, delay hiding, and prevent flicker.
- Documented sudo requirement for SSL key access.

### Fixed
- Preferences store initialization issue.
- Buffer parser now merges split tokens and UUID lines and treats color-only lines as blank.
- IDE windows now reuse existing window.
- Tab orientation controls remain visible on narrow screens.
- Word wrap toggle now keeps all IDE tabs in sync and refreshes inactive tabs immediately.
- Fixed double scrollbar
- Fixed text wrapping / new line issue due to TCP sockets

## 2025-08-30

### Added
- Scratch pad tab support in the IDE.

### Changed
- Refactored command utilities and labels, including @@set_note targets, upload command labels, and unique tab keys.
- Expanded IDE shortcuts overlay and table layout; increased column spacing and cell expansion.
- Log full editor and command context when opening the IDE.

### Fixed
- Handle `none` values and missing Ace workers.
- Notify users when switching to an existing IDE tab.

## 2025-08-29

### Added
- Basic editor for non-program commands with Ace text mode.
- IDE shortcuts overlay with slash toggle, bracket navigation, and tab-switching shortcuts.
- Configurable editor and output fonts, including Comic Mono.
- Close button and keyboard shortcuts for closing IDE tabs; vertical tab scrolling.
- Reuse existing IDE window and update IDE title with tab count.

### Changed
- Applied Ace theme colors and output font styling across editors.
- Bumped webclient version to 4.0.
- Reworked overlay placement and tab resizing; applied theme to basic editor.

### Fixed
- Prevent browser window from closing via Ctrl/Cmd+W and refine unsaved-change warning.
- Display save controls only when upload targets exist.
- Apply dark theme to document root and remove nested buttons in the IDE editor.

## 2025-08-28

### Changed
- Simplified reconnect button logic.
- Image preview toggle persists across sessions.

### Removed
- Unused "Close All Windows" button.

## 2025-08-27

### Added
- Integrated Ace editor into note editor and upgraded to v1.43.2.
- Introduced native command suggestions and expanded preference management with persistent font, theme, and color options.
- Replaced help menu with an options button and removed channel windows and god mode options.

### Changed
- Migrated dependencies to modern alternatives and bundled UI dependencies locally.
- Hardened path handling, WHO content-length calculation, and log filename sanitization.

### Fixed
- Fixed console.log errors when client loads in browser.
- Resolved echo/hide echo button sync issues.

## 2025-08-26

### Changed
- Replaced remaining jQuery and underscore usage with native DOM APIs.
- Removed obsolete script and stylesheet references from headers.
- Redesigned help menu and overlay toggles using custom JavaScript.
- Migrated animations to CSS/Web Animations and server calls to `fetch`.

### Fixed
- Fixed disconnect overlay class usage and other UI glitches.

## 2025-08-25

### Added
- In-app shortcuts overlay button.
- Browser logger to replace direct console calls.
- DNS error handler for socket utilities and `writeAsync` promise wrapper.

### Changed
- Updated command history behavior.
- Moved keybinding from End to Pause/Break.
- Modernized dependencies, build pipeline, and client module structure.
- Converted login and URL-shortening logic to async/await with `fetch`.
- Consolidated log-file naming and reduced extraneous status logs.

### Fixed
- Guest login no longer persists after manual reconnect.
- Corrected pause key mapping and up-arrow navigation glitches.
- Copying buffer window no longer adds extra line breaks.
- Localized preference variables to avoid global leaks.

### Removed
- Unused JavaScript dependencies and obsolete session keys, special options, and deprecated configuration flags.
- Legacy script tags (Backbone, CryptoJS, JSON2) and simplified environment setup.
