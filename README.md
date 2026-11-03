# opencode-github-repos-panel

A GitHub repositories sidebar panel for **OpenCode Desktop**. It puts your repos
in a dedicated sidebar tab instead of a chat tool result, with the details that
actually tell you where you left off: last push, primary language, stars,
forks, private/public state and archived state.

```
GitHub repos                    Refresh
67 repos · 44 private · by last push
[ Filter repos...                    ]  Ctrl+Alt+Shift+N

● tomekdot.github.io            ★ 1
  tomekdot's plugins and projects
  TypeScript · 2m ago
```

Repos are sorted by last push (newest first), so the top of the list is where
the recent work is. Clicking a card opens the repository on GitHub. The filter
box matches on name, owner, description, language and topics; tooltips show
the full description and topics.

## Features

- Sidebar panel (`GitHub`) opened automatically on startup, with a session
  panel menu entry (**GitHub repos**) and a global shortcut:
  `mod+alt+shift+n` (Ctrl+Alt+Shift+N on Windows/Linux, Cmd+Alt+Shift+N on macOS).
- Automatic refresh every 60 seconds, immediately on opening the panel when
  the data is stale, plus a manual **Refresh** button. Stale data stays visible
  with an error banner if a refresh fails.
- Relative "last push" timestamps, so a repo pushed today is obvious at a glance.
- Private/public dots, stars, forks, archived badges, languages.
- Filter input with a no-match state and one-click clear; loading, empty and
  error states with a retry button.
- Works offline against the GitHub CLI cache: one `gh repo list` call per
  refresh, no per-repo API requests.

## Requirements

- OpenCode **Desktop 2.6+** with Psychoscript plugin support (manifest contract
  `1.15`). The legacy `gui-experimental.cjs` Electron bundle format from older
  builds is no longer supported by OpenCode.
- [GitHub CLI](https://cli.github.com/) installed and authenticated:

  ```sh
  gh auth status
  ```

  The panel runs `gh repo list --limit 200`, so it only sees repos the logged-in
  account can access.

## Install

Clone it next to your OpenCode config and install the dev dependencies:

```sh
git clone https://github.com/tomekdot/opencode-github-repos-panel.git \
  ~/.config/opencode/github-repos-panel
cd ~/.config/opencode/github-repos-panel && npm install
```

Register the plugin in `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "plugins": ["./github-repos-panel"]
}
```

Start OpenCode Desktop. The panel opens automatically once a session is routed;
if it is closed, open the session panel menu and pick **GitHub repos**, or press
`mod+alt+shift+n` (Ctrl+Alt+Shift+N on Windows/Linux).

There is no build step: the GUI is plain Psychoscript loaded straight from
`gui/plugin.toml` + `gui/init.js`.

## How it works

The plugin has two halves, wired together over OpenCode's RPC layer:

| Part | File | Role |
| --- | --- | --- |
| Server | `server.js` | Runs `gh repo list --json …`, normalizes the output, registers the `repos` RPC method. |
| Contract | `rpc.js` | Shared `Rpc.define({ id: "github-repos", methods: { repos } })` schema, used by both sides. |
| GUI manifest | `gui/plugin.toml` | Psychoscript manifest: id, version, contract, entry, capabilities. |
| GUI | `gui/init.js` | Panel, list rendering, filter, refresh loop, command, menu item. |
| Icon | `gui/icons/repos.svg` | Custom GitHub icon for the panel, menu entry and command. |

The renderer has no Node access, so it never shells out: it asks the server part
for data with `Server.RpcAsync("github-repos", "repos", {})` from the
`@opencode/plugin` / `@opencode/ui` APIs.

Fields returned per repo: `name`, `owner`, `visibility`, `url`, `description`,
`language`, `stars`, `forks`, `archived`, `pushedAt`, `updatedAt`, `topics`.

## Development

```sh
npm install
npm run check      # RPC smoke test against the running OpenCode service
```

`npm run check` reads the service URL and password from
`~/.local/state/opencode/service.json`; override with `OPENCODE_URL` and
`OPENCODE_PASSWORD`.

The GUI changes take effect when the OpenCode Desktop service reloads the
plugin manifest (restart the background service or the app).

Layout:

```
server.js             server plugin: gh query + RPC registration
rpc.js                RPC contract shared by server and GUI
gui/plugin.toml       Psychoscript manifest
gui/init.js           panel, menu item, command, refresh loop, rendering
gui/icons/repos.svg   custom panel icon
scripts/check-rpc.mjs live RPC smoke test
```

## License

MIT
