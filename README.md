# Dome Client

Dome Client lets you play MUDs in a browser and includes an IDE for editing MOO verbs and properties. The Node.js server uses Express and Socket.IO to bridge browser connections to games over TCP or TLS. Dome Client is the maintained successor to the legacy Dome Client.

<p align="center">
  <img src="docs/images/client-connection.png" alt="Dome Client connected to the example Harbor MOO" width="80%" />
</p>

[![Node.js](https://img.shields.io/badge/node-%3E%3D26-339933?logo=node.js&logoColor=white)](#requirements)
[![License](https://img.shields.io/badge/license-BSD--3--Clause-blue.svg)](LICENSE.txt)

[Try it live](#try-it-live) · [Install locally](#installation) · [Deploy to production](#deployment) · [Contributing](#contributing)

## Try It Live

Open the [Sindome Public Client](https://pubclient.sindome.org) and enter the host and port of a publicly reachable MUD. Choose **Use TLS** if the game offers a TLS endpoint.

## Features

- Terminal output with ANSI styling, Xterm 256 colors, and true color. Links are clickable, and supported images and videos can be previewed inline. [Media preview guide](docs/IMAGE-PREVIEWS.md)
- Split output with channel filters, independent pane settings, full-history Find, and HTML log export. Large scrollbacks render only the output near each pane's scroll position. [Output Windows guide](docs/OUTPUT-WINDOWS.md)
- Right-click actions for selected output, channel tags, and supported MOO references. [Context Menus guide](docs/CONTEXT-MENUS.md)
- A multi-tab MOO editor with syntax highlighting, optional diagnostics, scratchpads, and MCP editing. [IDE guide](docs/ide-editor.md)
- GMCP displays for HP, mana, and current-room information, with an Aardwolf preset and shareable per-game profiles. [GMCP setup](docs/SDWC-OOB.md#gmcp)
- Command history search with **Ctrl+R**, keyboard shortcuts, optional command hints, input controls for touch screens, configurable word alerts, and optional mobile WebView integration.
- Per-browser preferences for fonts, colors, autoscroll, and scrollback size, with JSON import, export, and reset.
- One-click reconnect and an optional game status panel. [Status Service guide](docs/STATUS-SERVICE.md)

## Output window configuration

Choose **Split** to open a secondary pane. In **Options → Output Windows**, enable **Channels** to route new channel messages to that pane while room descriptions and other output stay in the main pane. The default filter matches lines beginning with `[+]` or `[-]`.

![Dome Client with room output on the left and Harbor channel chat on the right](docs/images/split-output.png)

Resize the split by dragging its divider. Each pane has its own appearance and pause control. Use **Pop Out** to open the secondary pane in a separate browser window and **Redock** to bring it back. [Split and pop-out controls](docs/OUTPUT-WINDOWS.md#open-and-configure-a-split)

Operators can control split availability with `OUTPUT_WINDOWS_ENABLED` and custom filters with `OUTPUT_WINDOWS_CUSTOM_REGEX_ENABLED`. Both default to `true`. Set `OUTPUT_WINDOWS_PRESETS_PATH` to load a different filter catalog, such as the [Sindome presets](data/sindome-output-window-presets.json). [Operator configuration](docs/OUTPUT-WINDOWS.md#preferences-and-operator-configuration) · [Output performance](docs/OUTPUT-PERFORMANCE.md)

## Context Menus

Right-click selected text, a channel tag, or a supported MOO reference to see the actions available in your active profile. The **Player** profile offers Copy for selected text and `@rewind` for channel tags. **GM** and **Programmer** also offer reference actions and can open selected text in the IDE Scratchpad. The game enforces command permissions.

In **Options → Context Menus**, use **Basic** to choose a profile manually or underline text with menu actions. The manual choice applies across connections in that browser. A game can select a profile automatically through MCP. Dome uses **Player**, or the first available profile, as its fallback. **Advanced** lets you import, edit, reload, and export the JSON configuration. [Context Menus guide](docs/CONTEXT-MENUS.md) · [JSON examples and authoring guide](docs/CONTEXT-MENU-JSON.md)

For self-hosted installs, `CONTEXT_MENUS_ENABLED` defaults to `true`. Set it to `false` to use browser menus. Dome also falls back to browser menus when no registered profile is usable. [Hosting and profile configuration](docs/CONTEXT-MENUS.md#configuration)

## IDE Features

The IDE uses [Ace](https://ace.c9.io/) with tabs, custom MOO highlighting, and optional Vim keybindings. It supports scratchpads, Ctrl/Cmd-click navigation, and optional MOO parser diagnostics. For legacy local editing, **Options → Local Editor** also offers separate editor windows. [IDE guide](docs/ide-editor.md)

Games that offer **MCP 2.1 and Simple Edit 1.0** can open verbs and text in the IDE. Drafts stay open across reconnects. The optional Sindome VMS companion adds save notes and confirmation that the game saved the verb. Games can also offer independent MCP packages for Object and Property Browsers, hover previews, automatic context-menu profiles, and Mobile Friendly Text Wrap.

Open **Options → Protocols → MCP** to see what the current game advertises and which package versions Dome negotiated. Stock ToastCore provides MCP 2.1 and Simple Edit. [MOO setup](docs/MOO-SETUP.md#mcp-21-setup) · [MCP package contracts](docs/SDWC-OOB.md#supported-packages)

## Screenshots

### Client Options

![Client Options showing the MCP packages negotiated with the game](docs/images/client-options.png)

### IDE Editor

![The built-in IDE editing a MOO verb opened through MCP Simple Edit](docs/images/ide-editor.png)

### Xterm256 Color Support

![The Xterm 256-color palette rendered in the terminal](docs/images/xterm256-color-support.png)

### Command History Search

![Command History Search showing recent commands that match look](docs/images/command-history-search.png)

## Requirements

- A modern browser to play.
- Node.js 26 or newer, npm, and Git to run the server from a checkout. The development version is pinned in [`.nvmrc`](.nvmrc).

## Installation

Clone the repository, install the locked dependencies, and copy the local configuration.

```bash
git clone https://github.com/SindomeCorp/dome-client.git
cd dome-client
npm ci
cp .env-example-local .env
```

### Single-MUD Quick Start

The local configuration connects to one game. Update `MUD_NAME`, `MUD_HOST`, and `MUD_PORT` in `.env` for your game. Set `MUD_TLS_ENABLED=true` if the configured game endpoint uses TLS.

```bash
npm start
```

Open [http://localhost:8080](http://localhost:8080). Startup builds the browser assets, then starts the server.

### Multi-MUD Quick Start

Set `MULTI_MUD=true` in `.env`, run `npm start`, and open [http://localhost:8080](http://localhost:8080). Players choose the game host and port on the connection page. Set `MUD_TLS_ENABLED=true` to offer a per-game **Use TLS** checkbox. TCP is the default.

## Connection Modes

- **Single-MUD** uses the configured game host and port for every connection. When TLS is enabled, Dome verifies the game server's certificate. Use this mode for a private game hosted on your network.
- **Multi-MUD** lets players choose a publicly reachable game. Private, local, and special-use addresses are blocked, including hostnames that resolve to them. If the chosen host or port is missing or invalid, Dome uses `MUD_HOST` and `MUD_PORT` as the fallback and applies the same public-address checks. Successful connections are counted in `data/multi-mud-metrics.json`, with TCP and TLS tracked separately.

With multi-MUD and game TLS enabled, a direct connection link can include the host, port, and transport:

```text
/player-client/?gh=secure.example.org&gp=6697&transport_mode=tls
```

## Deployment

Use [`.env-example-production`](.env-example-production) for hosted deployments. Configure the public Socket.IO URLs, session secret, HTTPS, and a process manager. The [Production Deployment guide](docs/PRODUCTION.md) covers direct HTTPS, reverse proxies, the included [Supervisor configuration](supervisor.conf), and release validation.

Set `IP_BLOCKLIST_PATH` to a plain-text file with one exact IP address per line to block clients on HTTP and Socket.IO. The file is read at startup. Set `NODE_SOCKET_PROXIED=true` only behind a trusted reverse proxy. Dome uses the leftmost `X-Forwarded-For` address for block-list checks in that setup.

The server publishes `/robots.txt` rules asking crawlers to skip player connection pages. Access to a game is governed by the client and game connection rules.

## Setup Guides

- [MOO integration and ToastCore setup](docs/MOO-SETUP.md)
- [Command hints and autocomplete](docs/AUTOCOMPLETE.md)
- [Website authentication](docs/WEBSITE-AUTH.md)
- [Status service](docs/STATUS-SERVICE.md) and [health endpoint](docs/HEALTH_ENDPOINT.md)
- [URL shortening](docs/URL-SHORTENER.md)

## Contributing

Start with the [architecture guide](docs/ARCHITECTURE.md) for the server, browser code, workers, and generated assets. See [View conventions](views/README.md) for EJS templates and [Ace integration notes](docs/ace-notes.md) for editor modules.

Run the following checks from the repository root before committing. Coverage must remain at or above 80%.

```bash
npm run lint
npm test
npm run coverage
```

Use `npm run build` to rebuild browser assets without starting the server and `npm run deadcode` to check for unused code. The [Testing Guide](docs/TESTING.md) covers focused tests, real-browser checks, and the development environment.
