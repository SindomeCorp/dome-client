<p align="center"><strong>Dome Client</strong> is a modern WebSocket-powered MUD client with a built-in IDE. Designed for MOOs, but it works for any MUD.</p>
<p align="center">
  <img src="docs/images/client-connection.png" alt="Dome Client connected to the example Harbor MOO" width="80%" />
</p>
<br />

[![Node.js](https://img.shields.io/badge/node-%3E%3D26-339933?logo=node.js&logoColor=white)](#requirements)
[![License](https://img.shields.io/badge/license-BSD--3--Clause-blue.svg)](LICENSE.txt)

Dome Client is the maintained successor to the [Legacy Dome Client](https://github.com/javaChilly/dome-client.js), with ongoing fixes, modernized dependencies, a developer IDE for editing MOO verbs & properties, and expanded documentation.

It is a browser-based MUD client built with Node.js, Express, and Socket.io. It bridges browser WebSocket connections to traditional telnet-based MUD servers, so players can connect without installing anything.

## Try It Live

Output reference and selection menus are configurable in **Options → Context Menus**. Use Basic for a global profile override and optional underlining, or Advanced to import/edit/reload JSON. Fallback automatically uses Player or the first available profile. Player offers selected-text Copy and channel-tag `@rewind`; GM and Programmer also offer reference actions and the existing saveable IDE Scratchpad. See [Context Menus](docs/CONTEXT-MENUS.md) for the feature overview and [Creating context-menu JSON](docs/CONTEXT-MENU-JSON.md) for a complete example and authoring guide.

Sindome provides a hosted version of the client that can connect to any MUD. You are free to use this version to check out the features, or to connect to a game you like to play.

[Sindome Public Client](https://pubclient.sindome.org)

## Single-MUD Quick Start
```bash
git clone git@github.com:SindomeCorp/dome-client.git
cd dome-client
npm i
cp .env-example-local .env
npm start
```
Open in Browser: http://localhost:8080

This mode uses your configured `MUD_HOST`/`MUD_PORT` as the fixed game to connect to.
Set `MUD_TLS_ENABLED=true` only when that configured MUD endpoint supports TLS; the backend connection will use Node's normal certificate verification.

## Multi-MUD Quick Start
```bash
git clone git@github.com:SindomeCorp/dome-client.git
cd dome-client
npm i
cp .env-example-local .env
```

Set the following in `.env`:

```env
MULTI_MUD=true
MUD_HOST=default-game-if-user-does-not-enter-one.com
MUD_PORT=default-port
# Optional: expose the per-connection TLS checkbox and honor transport_mode=tls links.
MUD_TLS_ENABLED=false
```

Then start:

```bash
npm start
```

Open in Browser: http://localhost:8080

In this mode, the splash page is host/port-first and users can connect to different games; successful connections are tracked in persisted multi-MUD metrics.
Set `MUD_TLS_ENABLED=true` to expose an optional **Use TLS** connection choice for users. Plain TCP remains the default for each new host/port.

**Quick links:** [Installation](#installation) · [Setup Guides](#setup-guides) · [Contributing](#contributing)

## Requirements

- Node.js 26+
- npm
- The local editor needs a modern browser. Its styling targets Chrome 111+, Firefox 128+, and Safari 16.4+.

## Terminology

`MUD` is the generic product and runtime term in Dome Client. `MOO` is retained for MOO-specific protocol behavior, editor language support, status-route compatibility such as `/moo/status/`, and legacy internal config object names. Environment variables, routes, data files, storage keys, and public docs links keep their existing names for compatibility.

## Features

- Browser-based MUD play over WebSocket with no installation.
- Optional explicit TLS for backend MUD connections via `MUD_TLS_ENABLED`.
- Two connection modes:
  - Single-MUD mode (`MULTI_MUD=false`): fixed game from `MUD_HOST`/`MUD_PORT`.
  - Multi-MUD mode (`MULTI_MUD=true`): user enters host/port to enter connect flow with persisted per-game metrics.
- Terminal-accurate ANSI rendering with a stateful parser (including reset/inverse handling), full Xterm256 support, and TrueColor (`38;2`/`48;2`) foreground/background rendering in both live output and exported logs.
- Configurable output context menus, ready for MOOs out of the box with Player, GM and Programmer profiles. JSON regex rules and command templates can adapt them to any game; see [Creating context-menu JSON](docs/CONTEXT-MENU-JSON.md). Enable or disable with `CONTEXT_MENUS_ENABLED` (default `true`).
- HTTPS support.
- Automatic URL linkification in output buffer.
- [Inline media previews](docs/IMAGE-PREVIEWS.md) for image/video/YouTube links with expand/collapse toggles. Image detection checks HTTP(S) URL path extensions, including WebP and AVIF, while preserving query strings and fragments.
- Host/IP enrichment for `[host=...]` tokens, with clickable IP/hostname lookup links.
- Copy-friendly wrapping for `#obj` and `$ref`-style tokens in buffer output.
- Regex-based client alerts with optional sound/window attention on match.
- Connection safety UX: disconnect overlay with one-click reconnect, unload warning while connected, and graceful `@quit` on page exit.
- Live health panel with hover/click detail view and rolling CPU/RAM/user charts (when status service is configured).
- Input ergonomics: command history recall, long-input-friendly arrow behavior, and keyboard shortcuts (`Pause/Break`, `Home`, `Insert`, `Ctrl+R`).
- Command history search overlay (`Ctrl+R`) with live filtering, de-duplicated exact matches, keyboard navigation, and one-key insert back into the input buffer.
- Mobile-focused UX: plain-text keyboard hints for command entry (no autocorrect/caps), dedicated up/down history buttons, responsive input sizing, touch-friendly action toolbar, centered overlay dialogs, and guarded clear-buffer confirmation.
- Rich client options: command hints, local echo, image preview, overlay transparency, buffer size, alert sound, font/theme choices, editor mode selection, separate input/output font sizing, configurable input text/background colors, and `Scroll Up to Pause` autoscroll behavior.
- Client options Import/Export workflow: download all preferences as JSON, import recognized keys locally, validate ranges, normalize legacy values, and reset to defaults with explicit confirmation.
- Session log export as HTML for preserving and sharing scrollback, with a client option to switch between default self-contained inline CSS and a lighter legacy linked stylesheet mode.
- [Split output windows and efficient scrollback](docs/OUTPUT-WINDOWS.md): a resizable secondary window, grouped channel presets and optional custom regex, full-history Find, mouse selection across scrollback, and unified logs. Only nearby output is rendered, including in single-window sessions.
- Mobile Friendly Text Wrap for maps, tables, and other preformatted output on games that negotiate the Dome nowrap package.
- Built-in keyboard shortcuts for both client and IDE workflows.
- Optional [URL-shortener integration](docs/URL-SHORTENER.md). `SHORTEN_DOMAIN` sets the public hostname; `SHORTEN_USE_HTTPS` defaults to `true`, or can be set to `false` for HTTP links. Backend shortener API requests remain HTTP.
- Optional status-service integration.
- Native bridge integration support (`window.DomeBridge` / `window.DomeNative`) for mobile wrappers, including queued startup event handling and native log-download routing when available.
- Fully bundled client styling (local LESS/CSS and glyph assets), removing runtime dependency on external `dome.css` for consistent mobile/desktop rendering.
- Optional multi-game landing mode (`MULTI_MUD`) with host/port-first connect flow and persisted per-game connection metrics.

## Output window configuration

Choose **Split** to open a secondary pane. In **Options → Output Windows**, enable **Channels** to send new channel messages to the secondary pane while room descriptions and other game output stay in the main pane.

![Dome Client with room output on the left and Harbor channel chat on the right](docs/images/split-output.png)

Secondary output can also move into a browser pop-out using **Pop Out**, then
return using **Redock** in either window. See the [Output Windows guide](docs/OUTPUT-WINDOWS.md#pop-out-output)
for controls, shared history, popup permissions, and native-app limitations.

`CONTEXT_MENUS_ENABLED` defaults to `true`. Set it to `false` to disable reference/selection menus, underlining and their Options tab while preserving browser menus. At startup, if no registered JSON profile file can be loaded and validated with actions, the feature disables itself and logs an error. Fix the profile files and restart the client server to enable it again. Failed JSON reloads in an already-running session preserve the last valid rules. Browser-saved profiles cannot bypass an administrator disable.

`OUTPUT_WINDOWS_ENABLED` and `OUTPUT_WINDOWS_CUSTOM_REGEX_ENABLED` default to
`true`. `OUTPUT_WINDOWS_PRESETS_PATH` defaults to
`data/output-window-presets.json`; operators can supply a different preset file
and restart the server. The default file contains a single Player filter named
**Channels**, matching lines beginning with `[+]` (primary channel) or `[-]`
(secondary channels). Examine
[data/sindome-output-window-presets.json](data/sindome-output-window-presets.json)
for an example of how a real game configures filters; set
`OUTPUT_WINDOWS_PRESETS_PATH=data/sindome-output-window-presets.json` to use it.
Disabling splits retains efficient scrollback rendering,
Find, and copying. See [Output Windows](docs/OUTPUT-WINDOWS.md) for setup, JSON
examples, saved preferences, logging, and limitations, and
[Output Performance](docs/OUTPUT-PERFORMANCE.md) for replay results and commands.

## Connection Modes

### Single-MUD Mode (`MULTI_MUD=false`)

- Intended for game-specific deployments where the client should always connect to one configured game.
- Splash and metadata are game-name centric (`MUD_NAME` is shown in heading/copy).
- Backend socket connections use `MUD_HOST` and `MUD_PORT` directly.
- `MUD_TLS_ENABLED=true` makes every backend MUD connection use TLS; URL query parameters do not override this mode.

### Multi-MUD Mode (`MULTI_MUD=true`)

- Intended for hub/public client deployments where users choose host/port at connect time.
- Splash switches to generic **Play Now** with a host/port connect form.
- Client passes selected host/port to the backend per connection.
- Multi-MUD connections only dial public IP addresses. Private, local and special-use addresses are blocked, including when a hostname resolves to one. This also applies to the configured fallback. Use single-MUD mode for an operator-configured private game and enforce your infrastructure's egress policy separately.
- `MUD_HOST`/`MUD_PORT` still serve as fallback defaults for empty/invalid user input.
- Missing or invalid selected ports, including values below `23`, fall back to `MUD_HOST`/`MUD_PORT`.
- When `MUD_TLS_ENABLED=true`, the splash form shows a per-host **Use TLS** checkbox and direct URLs may include `transport_mode=tls`.
- Direct `transport_mode=tls` URLs are honored only when both `MULTI_MUD=true` and `MUD_TLS_ENABLED=true`; otherwise they connect with plain TCP.
- Successful connections are counted and persisted across restarts in `data/multi-mud-metrics.json`.
- The connection stats list tracks TCP and TLS separately for the same host and port, and TLS rows link back with `transport_mode=tls`.

Example direct multi-MUD TLS URL:

```text
/player-client/?gh=secure.example.org&gp=6697&transport_mode=tls
```

### Search engine crawling

In both connection modes, `/robots.txt` asks all compliant crawlers to avoid `/player-client`, including URLs with a trailing slash or host, port, and TLS query parameters. Game links in the multi-MUD connection stats also use `rel="nofollow"`. The homepage and game-owner guide remain crawlable, and players retain one-click connections.

After deployment, verify that `/robots.txt` returns HTTP 200 with plain-text crawl rules through both public HTTP and HTTPS entrypoints (following any redirects). Check that a reverse proxy or CDN does not override or serve an outdated file, then inspect representative player URLs in Google Search Console. Robots rules apply per host and protocol, and crawlers may cache them before picking up changes.

Existing URLs may remain in Search Console as blocked by robots.txt; these rules do not guarantee removal from search results. They also do not prevent connections from bots that ignore the rules: loading the player page still starts a connection. See [Google's robots.txt documentation](https://developers.google.com/crawling/docs/robots-txt/robots-txt-spec).

## IDE Features

- Built-in IDE editor for verb and property editing, including multi-tab editing workflows.
- Object Browser and Property Browser panes for games that negotiate the Dome browser package.
- Ctrl/Cmd-click code navigation in the IDE (`@edit` target jumps), with optional parent-chain lookup support.
- IDE hover previews for verb and property references through the same MCP browser package.
- Optional VMS note workflow for program saves (can append a commit-style note line after `@program` saves).
- Optional MOO parser diagnostics for verb editors, with a deployment flag to block `@program` saves while parser errors are visible.
- Scratch pad workflow (`@scratch` / `@edit me.scratch`) for temporary editing and recall.
- Optional individual editor-window mode (non-IDE) with unsaved-change protection.

Optional IDE integrations can be disabled per deployment when the connected MOO does not support their command flows. See [docs/ide-editor.md](docs/ide-editor.md) for the related environment flags.

## Screenshots

### Client Options

![Client Options showing the MCP packages negotiated with the game](docs/images/client-options.png)

### IDE Editor

![The built-in IDE editing a MOO verb opened through MCP Simple Edit](docs/images/ide-editor.png)

### Xterm256 Color Support

![The Xterm 256-color palette rendered in the terminal](docs/images/xterm256-color-support.png)

### Command History Search

![Command History Search showing recent commands that match look](docs/images/command-history-search.png)

## Installation

1. Install system dependencies (Ubuntu example):
   ```bash
   sudo apt update
   sudo apt install -y nodejs npm git supervisor
   ```
2. Clone the repository and install npm packages:
   ```bash
   git clone https://github.com/SindomeCorp/dome-client.git
   cd dome-client
   npm install
   ```
3. Copy `.env-example-local` (for local/dev) or `.env-example-production` (for production) to `.env` and adjust for your environment.
   - For MOO-side integration, see [docs/MOO-SETUP.md](docs/MOO-SETUP.md)
4. Start the development server:
   ```bash
   npm start
   ```
5. Connect in your browser to the NODE_SOCKET_URL defined in your .env. For example: http://localhost:8080

### Supervisor Deployment

The repository ships with [`supervisor.conf`](supervisor.conf) for managing the process via Supervisor on Ubuntu. Link it into Supervisor's configuration directory and reload:

```bash
sudo ln -s "$(pwd)/supervisor.conf" /etc/supervisor/conf.d/dome-client.conf
sudo supervisorctl reread
sudo supervisorctl update
```

After linking, manage the service with `sudo supervisorctl start dome-client`, `sudo supervisorctl restart dome-client`, etc. Adjust the repository path and Node binary in `supervisor.conf` for your installation. The binary must run Node.js 26 or newer.

## Running without Supervisor

Start the application:

```bash
node src/server.js
```

To run it in the background:

```bash
sudo nohup node src/server.js &
```

On production systems, SSL certificates are typically readable only by root. Start the server with `sudo` so Node can access the key files.

## Project Structure

The browser entrypoints and features live in `src/client/`, shared schemas in
`src/shared/`, and the Express and Socket.IO runtime in `src/server.js` and
`src/server/`. See the [architecture guide](docs/ARCHITECTURE.md) for ownership,
initialization, worker boundaries, generated assets, and where to make changes.
[View conventions](views/README.md) cover the EJS templates.

## IP Block List

Set `IP_BLOCKLIST_PATH` to a plain-text file to reject exact client IPs before serving web pages, static assets, or Socket.io connections. Leave it empty to disable blocking. The file is loaded when the web client starts, accepts one IP per line, and ignores blank lines or `#` comments. Invalid entries are logged and skipped.

When `NODE_SOCKET_PROXIED=true`, block-list checks use the left-most `X-Forwarded-For` address for both HTTP and Socket.io requests. Enable that only behind a trusted reverse proxy.

## Editor

The in-browser editor uses [Ace](https://ace.c9.io/) v1.45.2 with a custom MOO mode and optional Vim keybindings. Custom modules live under `src/client/features/editor/ace` and are bundled during the build. Run `npm start` or `npm run build` after editing these modules to regenerate client assets. See [docs/ace-notes.md](docs/ace-notes.md) for details.

Games that offer MUD Client Protocol 2.1 and Simple Edit 1.0 can open verbs and
text in the IDE. Check **Client Options → Protocols → MCP** for the current
game's advertised packages and their negotiation status. See the
[IDE guide](docs/ide-editor.md#mud-client-protocol-mcp-simple-edit) for the
player workflow and [MOO Setup](docs/MOO-SETUP.md#mcp-21-setup) for ToastCore
hooks and custom integrations.

## Advanced Setup Guides

### MOO Verbs for Local Editing

Stock ToastCore includes MCP 2.1 and Simple Edit. The [MOO setup guide](docs/MOO-SETUP.md) covers that integration, optional Dome packages, and legacy editor commands.

### Advanced Setup
- [Creating and using context-menu JSON files](docs/CONTEXT-MENU-JSON.md)
- [Production Deployment](docs/PRODUCTION.md)
- [Autocomplete](docs/AUTOCOMPLETE.md)
- [URL Shortener](docs/URL-SHORTENER.md)
- [Website Auth](docs/WEBSITE-AUTH.md)
- [Status Service](docs/STATUS-SERVICE.md)
- [Health Endpoint](docs/HEALTH_ENDPOINT.md)

## Dealing with port 80 and file permissions

```bash
sudo setcap 'cap_net_bind_service=+ep' $(which node)
```

## Linting

```bash
npm run lint
```

## Static Analysis

```bash
npm run deadcode
npm run deadcode:deps
npm run deadcode:exports
npm run deadcode:files
```

Dead-code analysis uses Knip and is configured to scan source, tests, templates, and tooling while ignoring generated assets under `public/`.

## Testing

See the dedicated testing guide: [docs/TESTING.md](docs/TESTING.md).

## Contributing

Run `npm run lint` and `npm test` before committing. Coverage must remain at or above 80%.

## Development baseline

Use Node.js 26 for development and test tools. The pinned version is in
[`.nvmrc`](.nvmrc). The [testing guide](docs/TESTING.md) documents the same Node
version in the browser, coverage, and mutation test runner.
