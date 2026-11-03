// GitHub repos sidebar panel - Psychoscript window half for OpenCode Desktop.
// Repository data comes from the server plugin RPC (github-repos.repos).

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const PANEL_ID = "repos";
const COMMAND_ID = "open";
const COMMAND_REF = "github-repos-panel.open";
const RPC_ID = "github-repos";
const RPC_METHOD = "repos";
const REFRESH_SECONDS = 60;
const FOCUS_REFRESH_MS = 15000;

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;
const YEAR = 365 * DAY;

// Parses GitHub's UTC ISO timestamps without relying on the host's Date implementation.
function isoToMs(iso) {
  if (typeof iso !== "string") return 0;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z?$/.exec(iso.trim());
  if (!m) return 0;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mp = month + (month > 2 ? -3 : 9);
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  const days = era * 146097 + doe - 719468;
  return ((days * 24 + hour) * 60 + minute) * 60000 + second * 1000;
}

function relative(iso, now) {
  const then = isoToMs(iso);
  if (!then) return "";
  let diff = now - then;
  if (diff < 0) diff = 0;
  if (diff < MINUTE) return "just now";
  if (diff < HOUR) return Math.floor(diff / MINUTE) + "m ago";
  if (diff < DAY) return Math.floor(diff / HOUR) + "h ago";
  if (diff < MONTH) return Math.floor(diff / DAY) + "d ago";
  if (diff < YEAR) return Math.floor(diff / MONTH) + "mo ago";
  return Math.floor(diff / YEAR) + "y ago";
}

function errorText(error) {
  if (!error) return "Unknown error";
  if (typeof error === "string") return error;
  if (typeof error.message === "string" && error.message) return error.message;
  return String(error);
}

function isPrivate(repo) {
  return String(repo && repo.visibility ? repo.visibility : "").toUpperCase() === "PRIVATE";
}

function itemsFromResponse(res) {
  if (!res || !res.ok) return null;
  const body = res.json;
  if (body == null) return null;
  const payload = body.output !== undefined ? body.output : body;
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.items)) return payload.items;
  return null;
}

function rpcErrorText(res) {
  if (!res) return "No response from the OpenCode server";
  const body = res.json;
  if (body && typeof body === "object") {
    if (typeof body.message === "string" && body.message) return body.message;
    if (typeof body.error === "string" && body.error) return body.error;
  }
  if (typeof res.status === "number" && res.status === 0) {
    return res.error || "Could not reach the OpenCode server";
  }
  if (res.error) return res.error;
  return "Request failed (HTTP " + res.status + ")";
}

function repoHelp(repo) {
  const lines = [];
  if (repo.description) lines.push(repo.description);
  const topics = Array.isArray(repo.topics) ? repo.topics : [];
  if (topics.length) lines.push("Topics: " + topics.join(", "));
  if (repo.archived) lines.push("Archived on GitHub");
  if (repo.owner) lines.push("Open " + repo.owner + "/" + repo.name + " on GitHub");
  return lines.join("\n");
}

module.exports = plugin.defineWindow((ctx) => {
  const Layout = ctx.GetService("Layout");
  const Sessions = ctx.GetService("Sessions");
  const Server = ctx.GetService("Server");
  const System = ctx.GetService("System");
  const Theme = ctx.GetService("Theme");

  const changed = ctx.CreateSignal();
  const filterEditor = ctx.CreateEditor("");

  const state = {
    phase: "loading", // loading | ready | error
    items: [],
    error: "",
    loading: false,
    query: filterEditor.Text() || "",
    now: System.Now(),
    loadedAt: 0,
  };

  let disposed = false;
  let refreshTimer = null;
  let requestSeq = 0;
  let lastRefreshStart = 0;

  function refresh() {
    changed.Fire();
  }

  filterEditor.Changed.Connect((text) => {
    const next = typeof text === "string" ? text : filterEditor.Text() || "";
    if (state.query === next) return;
    state.query = next;
    refresh();
  });

  // Keep the context menu and list redraws honest when the theme switches.
  if (Theme && Theme.Changed && typeof Theme.Changed.Connect === "function") {
    Theme.Changed.Connect(() => {
      refresh();
    });
  }

  async function loadRepos() {
    if (disposed) return;
    const seq = ++requestSeq;
    lastRefreshStart = System.Now();
    state.loading = true;
    if (state.items.length === 0) state.phase = "loading";
    refresh();

    let nextItems = null;
    let failure = "";

    try {
      const res = await Server.RpcAsync(RPC_ID, RPC_METHOD, {});
      if (disposed || seq !== requestSeq) return;
      if (res && res.ok) {
        nextItems = itemsFromResponse(res);
        if (nextItems === null) failure = "Unexpected response from the GitHub repositories service";
      } else {
        failure = rpcErrorText(res);
      }
    } catch (error) {
      if (disposed || seq !== requestSeq) return;
      failure = errorText(error);
    }

    if (disposed || seq !== requestSeq) return;
    state.loading = false;
    state.now = System.Now();
    state.loadedAt = state.now;
    if (nextItems !== null) {
      state.items = nextItems;
      state.error = "";
      state.phase = "ready";
    } else {
      state.error = failure || "Could not load repositories";
      if (state.items.length === 0) state.phase = "error";
    }
    refresh();
  }

  function maybeRefreshOnFocus() {
    if (disposed || state.loading) return;
    const now = System.Now();
    if (state.phase !== "ready" || now - lastRefreshStart > FOCUS_REFRESH_MS) {
      loadRepos();
    }
  }

  function scheduleRefresh() {
    if (disposed) return;
    refreshTimer = task.delay(REFRESH_SECONDS, () => {
      refreshTimer = null;
      if (disposed) return;
      state.now = System.Now();
      loadRepos();
      scheduleRefresh();
    });
  }

  function clearFilter() {
    filterEditor.SetText("");
    if (state.query !== "") {
      state.query = "";
      refresh();
    }
    filterEditor.Focus();
  }

  function openPanel(sessionId, toggle) {
    const options = sessionId ? { sessionId: sessionId } : undefined;
    try {
      if (toggle) Layout.TogglePanel(PANEL_ID, options);
      else Layout.OpenPanel(PANEL_ID, options);
    } catch (error) {
      // The panel may not be routable yet (for example before a session is showing).
    }
  }

  function togglePanel() {
    const session = Sessions.Routed();
    openPanel(session ? session.id : "", true);
  }

  // Show the panel once when the window has a routed session, without reopening it
  // after the user closes it.
  let autoOpened = false;
  let autoOpenAttempts = 0;
  function autoOpen() {
    if (disposed || autoOpened) return;
    const session = Sessions.Routed();
    if (!session) return;
    openPanel(session.id, false);
    let where = "closed";
    try {
      where = Layout.PanelState(PANEL_ID, session.id);
    } catch (error) {
      where = "closed";
    }
    if (where === "visible" || autoOpenAttempts >= 6) {
      autoOpened = true;
      return;
    }
    autoOpenAttempts += 1;
    task.delay(0.25, autoOpen);
  }

  function renderRepoCard(repo, now, view) {
    const topics = Array.isArray(repo.topics) ? repo.topics : [];
    const privateRepo = isPrivate(repo);
    const stars = Number(repo.stars) || 0;
    const forks = Number(repo.forks) || 0;
    const archived = repo.archived === true;

    const meta = [];
    if (repo.language) meta.push(repo.language);
    meta.push(relative(repo.pushedAt, now) || "no commits");
    if (forks > 0) meta.push(forks + (forks === 1 ? " fork" : " forks"));
    if (privateRepo) meta.push("private");

    const titleParts = [
      ui.box(
        {
          key: "visibility-dot",
          w: 6,
          h: 6,
          radius: 3,
          fill: privateRepo ? "status-warning" : "status-success",
          shrink: false,
        },
      ),
      ui.text(repo.name || "(unnamed)", {
        key: "name",
        size: 13,
        weight: "semibold",
        color: "text-strong",
        grow: 1,
        shrink: true,
        minW: 0,
        truncate: true,
        noWrap: true,
      }),
    ];
    if (archived) titleParts.push(ui.badge({ key: "archived", text: "archived", shrink: false }));
    if (stars > 0) {
      titleParts.push(
        ui.row({ key: "stars", align: "center", gap: 3, shrink: false }, [
          ui.text("\u2605", { size: 11, color: "text-weaker" }),
          ui.text(String(stars), { size: 11, color: "text-weak", tabular: true }),
        ]),
      );
    }

    const cardChildren = [
      ui.row({ key: "title-row", w: "full", align: "center", gap: 6 }, titleParts),
    ];
    if (repo.description) {
      cardChildren.push(
        ui.text(repo.description, {
          key: "description",
          size: 12,
          color: "text-weak",
          w: "full",
          truncate: true,
          noWrap: true,
        }),
      );
    }
    cardChildren.push(
      ui.text(meta.join(" \u00b7 "), {
        key: "meta",
        size: 11,
        color: "text-weaker",
        w: "full",
        truncate: true,
        noWrap: true,
      }),
    );

    const label =
      String(repo.owner || "") + "/" + String(repo.name || "") + (privateRepo ? " (private)" : " (public)") +
      (archived ? " archived" : "");
    const help = repoHelp(repo);

    return ui.col(
      {
        key: "repo-card",
        w: "full",
        gap: 3,
        px: 10,
        py: 8,
        radius: 8,
        fill: "surface-1",
        hover: "surface-hover",
        press: "surface-press",
        border: "border-weak",
        borderWidth: 1,
        hoverTransition: "instant",
        role: "button",
        label: label,
        help: help || undefined,
        onPress: () => {
          if (typeof repo.url === "string" && repo.url) System.OpenExternal(repo.url);
        },
      },
      cardChildren,
    );
  }

  function centeredState(key, children) {
    return ui.col(
      {
        key: key,
        w: "full",
        grow: 1,
        minH: 0,
        align: "center",
        justify: "center",
        gap: 8,
        pad: 24,
      },
      children,
    );
  }

  function buildPanel(view, version, look) {
    const items = state.items;
    const total = items.length;
    const query = (state.query || "").trim();
    const needle = query.toLowerCase();

    let filtered = items;
    if (needle) {
      filtered = items.filter((repo) => {
        const topics = Array.isArray(repo.topics) ? repo.topics.join(" ") : "";
        const hay = [repo.name, repo.owner, repo.description, repo.language, topics].join(" ").toLowerCase();
        return hay.indexOf(needle) !== -1;
      });
    }

    let privateCount = 0;
    for (let i = 0; i < items.length; i++) {
      if (isPrivate(items[i])) privateCount += 1;
    }

    let summary = "Loading repositories...";
    if (state.phase === "error" && total === 0) summary = "Could not load repositories";
    else if (total > 0) {
      summary =
        total + (total === 1 ? " repo" : " repos") + " \u00b7 " + privateCount + " private \u00b7 by last push";
    } else if (state.phase === "ready") summary = "No repositories yet";

    const header = ui.col(
      {
        key: "panel-header",
        w: "full",
        px: 12,
        pt: 10,
        pb: 8,
        gap: 8,
        shrink: false,
      },
      [
        ui.row({ key: "title-row", w: "full", align: "center", gap: 8 }, [
          ui.icon("repos", { key: "title-icon", size: 16, color: "text-strong", shrink: false }),
          ui.text("GitHub repos", {
            key: "title",
            size: 13,
            weight: "semibold",
            color: "text-strong",
            grow: 1,
            shrink: true,
            minW: 0,
            truncate: true,
            noWrap: true,
          }),
          ui.button({
            key: "refresh",
            text: "Refresh",
            icon: "refresh",
            size: "small",
            variant: "ghost",
            loading: state.loading,
            onPress: () => {
              loadRepos();
            },
          }),
        ]),
        ui.row({ key: "summary-row", w: "full", align: "center", gap: 8 }, [
          ui.text(summary, {
            key: "summary",
            size: 11,
            color: "text-weaker",
            grow: 1,
            shrink: true,
            minW: 0,
            truncate: true,
            noWrap: true,
          }),
          ui.keybind({ key: "shortcut", command: COMMAND_REF, shrink: false }),
        ]),
        ui.field({
          key: "filter",
          editor: filterEditor,
          variant: "filter",
          placeholder: "Filter repos...",
          w: "full",
          shrink: false,
        }),
      ],
    );

    const rootChildren = [header, ui.divider({ key: "header-divider", w: "full" })];

    if (total > 0 && state.error) {
      rootChildren.push(
        ui.box({ key: "stale-error-wrap", w: "full", px: 12, pt: 8, shrink: false }, [
          ui.box(
            {
              key: "stale-error",
              w: "full",
              pad: 8,
              radius: 6,
              fill: "status-danger-bg",
            },
            [
              ui.text("Could not refresh: " + state.error, {
                key: "stale-error-text",
                size: 11,
                color: "status-danger",
                wrap: true,
              }),
            ],
          ),
        ]),
      );
    }

    if (state.phase === "loading" && total === 0) {
      rootChildren.push(
        centeredState("loading-state", [
          ui.loader({ key: "loading-spinner", size: 20 }),
          ui.text("Loading repositories...", { key: "loading-text", size: 12, color: "text-weak" }),
        ]),
      );
    } else if (state.phase === "error" && total === 0) {
      rootChildren.push(
        centeredState("error-state", [
          ui.icon("status", { key: "error-icon", size: 22, color: "status-danger" }),
          ui.text("Could not load repositories", {
            key: "error-title",
            size: 13,
            weight: "semibold",
            color: "text-strong",
            textAlign: "center",
          }),
          ui.text(state.error || "Unknown error", {
            key: "error-detail",
            size: 12,
            color: "status-danger",
            wrap: true,
            textAlign: "center",
            maxW: 280,
          }),
          ui.button({
            key: "retry",
            text: "Try again",
            icon: "refresh",
            size: "small",
            variant: "outline",
            onPress: () => {
              loadRepos();
            },
          }),
        ]),
      );
    } else if (total === 0) {
      rootChildren.push(
        centeredState("empty-state", [
          ui.icon("repos", { key: "empty-icon", size: 24, color: "icon-weaker" }),
          ui.text("No repositories yet", {
            key: "empty-title",
            size: 13,
            weight: "semibold",
            color: "text-strong",
            textAlign: "center",
          }),
          ui.text("Check that gh is signed in to GitHub, then refresh.", {
            key: "empty-text",
            size: 12,
            color: "text-weak",
            wrap: true,
            textAlign: "center",
            maxW: 260,
          }),
          ui.button({
            key: "empty-refresh",
            text: "Refresh",
            icon: "refresh",
            size: "small",
            variant: "outline",
            onPress: () => {
              loadRepos();
            },
          }),
        ]),
      );
    } else if (filtered.length === 0) {
      const shown = query.length > 60 ? query.slice(0, 57) + "..." : query;
      rootChildren.push(
        centeredState("no-matches-state", [
          ui.icon("magnifying-glass", { key: "no-matches-icon", size: 20, color: "icon-weaker" }),
          ui.text("No repos match", {
            key: "no-matches-title",
            size: 13,
            weight: "semibold",
            color: "text-strong",
            textAlign: "center",
          }),
          ui.text("\"" + shown + "\" is not in any repository name, description, language or topic.", {
            key: "no-matches-text",
            size: 12,
            color: "text-weak",
            wrap: true,
            textAlign: "center",
            maxW: 260,
          }),
          ui.button({
            key: "clear-filter",
            text: "Clear filter",
            size: "small",
            variant: "outline",
            onPress: () => {
              clearFilter();
            },
          }),
        ]),
      );
    } else {
      rootChildren.push(
        ui.col(
          {
            key: "list-slot",
            w: "full",
            grow: 1,
            minH: 0,
            shrink: true,
            px: 8,
            pt: 4,
            pb: 8,
          },
          [
            ui.virtualList({
              key: "repo-list",
              w: "full",
              grow: 1,
              minH: 0,
              shrink: true,
              count: filtered.length,
              estimatedRowHeight: 84,
              gap: 4,
              version: version + ":" + filtered.length + ":" + String(look),
              rowKey: (index) => {
                const repo = filtered[index];
                if (!repo) return "row-" + index;
                return String(repo.owner || "") + "/" + String(repo.name || "") + ":" + String(repo.url || "");
              },
              renderRow: (index) => {
                const repo = filtered[index];
                return renderRepoCard(repo, state.now, view);
              },
            }),
          ],
        ),
      );
    }

    return ui.col(
      {
        key: "github-repos-panel-root",
        w: "full",
        h: "full",
        minH: 0,
        gap: 0,
        fill: "bg-base",
        color: "text-base",
      },
      rootChildren,
    );
  }

  ctx.AddPanel({
    id: PANEL_ID,
    title: "GitHub",
    description: "Your GitHub repositories by last push",
    icon: "repos",
    order: 20,
    first: true,
    fallback: true,
    launcher: false,
    mobile: { title: "GitHub", order: 50, kind: "menu", icon: "repos" },
    render: (view, props) => {
      const look = (view.dark ? "dark" : "light") + ":" + changed.Version() + ":" + filterEditor.Version();
      return view.Memo("github-repos-panel", look, () => buildPanel(view, look, view.dark));
    },
    onFocus: () => {
      maybeRefreshOnFocus();
    },
  });

  ctx.AddCommand({
    id: COMMAND_ID,
    title: "GitHub repos: toggle panel",
    description: "Show or hide the GitHub repositories sidebar panel",
    group: "GitHub",
    keywords: "github repos repositories sidebar panel",
    bind: "mod+alt+shift+n",
    requiresSession: true,
    run: () => {
      togglePanel();
    },
  });

  ctx.AddMenuItem({
    menu: "session.panel",
    id: "open",
    title: "GitHub repos",
    description: "Your repositories by last push",
    icon: "repos",
    keybind: COMMAND_REF,
    order: 20,
    when: (sessionId) => Sessions.Get(sessionId) != null,
    opened: (sessionId) => {
      try {
        return Layout.PanelState(PANEL_ID, sessionId) !== "closed";
      } catch (error) {
        return false;
      }
    },
    run: (sessionId) => {
      const id = sessionId || (Sessions.Routed() ? Sessions.Routed().id : "");
      openPanel(id, false);
    },
  });

  ctx.Disposing.Connect(() => {
    disposed = true;
    if (refreshTimer != null) {
      try {
        task.cancel(refreshTimer);
      } catch (error) {
        // Already fired.
      }
      refreshTimer = null;
    }
  });

  Sessions.RoutedChanged.Connect(() => {
    autoOpen();
  });

  loadRepos();
  scheduleRefresh();
  task.delay(0.05, autoOpen);
  task.delay(0.6, autoOpen);
});
