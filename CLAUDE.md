# luna-console: Project Instructions

This repo is the source tree of the control centre for the **Luna Minecraft cluster**: one
Velocity proxy plus seven Paper backends (`lobby`, `survival`, `event`, `event2`, `infdun`,
`iceboat`, `manhunt`) running in GNU screen sessions `luna.<name>`, plus external servers
(`create`, `sandbox`) routed through the proxy. The cluster's managed data lives in the **cluster
root** (written `<root>` throughout: a directory holding `.data/cluster.json`, discovered by the
daemon). The **luna daemon** is the long-lived process that owns the cluster; the `luna` CLI and
the web console are its clients. One machine runs the primary; follower daemons elsewhere manage
the instances assigned to them and mirror state plus plugins from the primary.

**`luna` is the one name** the project, the binary, the daemon, the system user, the config
directory and every release asset share. The historical `mrds`/`MRDS_` prefix survives only in the
production cluster root's directory name, which is a location, not an identity.

Stack (locked): Bun + TypeScript · single compiled binary (`bun build --compile` → `dist/luna`,
installed as `<root>/.bin/luna`) · picocolors + @clack/prompts for the terminal · SvelteKit
(Svelte 5 runes) + adapter-node running **under Bun** for the web console (no Elysia, no separate
backend) · **SCSS** (`sass-embedded` through `vitePreprocess`) for every stylesheet ·
**`@belikhun/luna-ui-kit`** (`~/luna-ui-kit`, shared with harbor) for components, tokens, fonts
and the shell · xterm.js for
the terminal drawer · **Monaco** for config editing, reached only through the dynamic import in
`CodeEditor.svelte` and carrying just the languages a server config uses (`$lib/monaco.ts` touches
`self` at module load, so a static import breaks SSR for the whole page) · SSE for all client
streaming (never WebSockets to a browser; daemons talk to each other over WebSocket + HTTP file
streaming) · HTTP over a unix socket between clients and the local daemon · the addon providers
(Modrinth, CurseForge, Hangar, Smithed, behind `core/services/providers.ts`) + PaperMC Fill v3 as
the only external APIs for the cluster; Mèo Béo adds Anthropic's (the Models API, the Claude Code
release bucket) and npm's registry, each only on an operator's request, and its browser reaches any
public web page an agent run opens, through an egress proxy that refuses private addresses
(`core/browser.ts`, `core/egress.ts`, `core/netguard.ts`).

## Layout

```
<repo>/                 # this repo — the only source tree
  src/core/             # domain logic — no console I/O; executes inside the daemon
  src/daemon/           # daemon runtime: config, RPC ops, jobs, sampler, scheduler,
                        #   hub (primary) + follower link, unix-socket/TCP server
  src/client/           # daemon client: socket discovery, RPC/jobs, and core/ —
                        #   bridge modules mirroring src/core name-for-name
  src/shared/           # bits both sides need (socket paths, progress mirroring)
  src/cli/              # terminal presentation (a daemon client)
  src/lang/<code>/      # language files: cli, core, daemon, web
  web/                  # SvelteKit console ($core alias → src/client/core)
    bunfig.toml         #   @belikhun scope → GitHub Packages, token from GITHUB_PACKAGES_TOKEN
    src/app.scss        #   the kit's tokens + base, then luna's own tokens
    src/lib/kit.ts      #   the kit's settings (storage prefix, title, brand icons), loaded first
    src/lib/styles/     #   _shared.scss: forwards the kit's mixins, auto-injected everywhere
    static/{AlbulaPro,FontAwesome}/  # the kit's fonts, copied by its Vite plugin (gitignored)
    src/lib/server/     #   server-only helpers (luna.ts bridge, http.ts)
  deploy/               # container topologies: compose files for primary + follower
  .github/workflows/    # ci (typecheck · svelte-check · build) and release (tags)
  Dockerfile            # binary + console + JRE + screen — the published image

<root>/                 # cluster root — managed data, not source
  .data/                # every state file; `STATE_FILES` in core/config.ts
    cluster.json        # instance registry — source of truth
    plugins.lock.json   # plugin metadata/versions — source of truth
    packs.lock.json     # resource/data pack state
    environment.json    # env variables: global + per-machine + per-instance
    configfiles.json    # managed config-file templates (instance → path → body)
    schedules.json      # start/stop/restart schedules
    accounts.json       # console accounts + identities + the audit trail
    sessions.json       # open console sessions — primary-local, never mirrored
  plugins/              # jar pool (+ versions/ for per-instance variants)
  logs/<instance>/      # archived, compacted logs (YYYY-MM.log.gz)
  logs/console/         # the console journal (YYYY-MM.ndjson), per machine
  <instance>/           # live server directories (managed, not source)
```

## Coding guidelines (MANDATORY)

### Formatting
- **Indentation: tabs, never spaces.** Exception: YAML files (spec forbids tabs) use 2 spaces.
- **Line endings: CRLF, never LF.** Enforced by `.editorconfig` and `.gitattributes` in this
  directory; configure any formatter (Prettier, Biome, `svelte-check` fixers, editors) to
  `lineEnding: crlf` + `indentStyle: tab` — never let a tool "fix" these to LF/spaces.
  The one exception, pinned in `.gitattributes`: `.github/workflows/*.yml`, the `Dockerfile`
  and `deploy/**` stay **LF**, because a GitHub Actions `run:` block becomes a shell script
  and CRLF there fails as `command not found: bun\r`.
- **CSS lengths: rem/em only, never px, and stay on the scale.** Quarter-rem steps for 1rem
  and up (1, 1.25, 1.5, 1.75, 2, 2.25, …); below 1rem, eighth-steps are also allowed (0.125,
  0.25, 0.375, 0.5, 0.625, 0.75, 0.875), plus 0.1rem for hairline borders. Never invent
  off-scale values like 0.9rem, 0.6rem, 1.6rem, 2.2rem. The one exception is a value the
  browser hands us in device pixels (`getBoundingClientRect`, `offsetWidth`, xterm metrics):
  keep those in px in TypeScript and convert on the way into a style.

### Styles are SCSS
- **Every stylesheet and every `<style>` block is SCSS** — `web/src/app.scss` plus
  `<style lang="scss">` in every component. There is no plain `.css` in `web/src/` (the
  FontAwesome/Albula CSS comes from the UI kit, copied into the gitignored
  `web/static/{AlbulaPro,FontAwesome}` by its Vite plugin).
- **One rule per line, nested, breathing.** Declarations are never packed onto the
  selector's line; states and children nest with `&` (`&:hover`, `&.active`, `&::after`)
  instead of repeating the parent selector; a blank line separates rules.
  **Preserve the cascade when nesting** — two rules of equal specificity still resolve by
  source order, so don't reorder `:disabled` past a variant class while "tidying".
- **Comments are `//`**, so they never reach the output. Keep the ones that explain a
  metric, a hack or a deliberate design decision; drop the ones that restate the property.
- **Design tokens stay CSS custom properties**: they are read at runtime (theming, `--split-*`
  chrome offsets, per-instance colours) and must not be flattened into build-time Sass
  variables. The shared set is the kit's `styles/tokens.scss`; `app.scss` `@use`s it and its
  `base.scss`, then adds only luna's own (`--luna-*`, `--src-*`, `--sw-*`, `--chan-*`). A kit
  token is overridden on `:root` there, never edited in `node_modules`.
- **Shared partial**: `web/src/lib/styles/_shared.scss` forwards the kit's `styles/shared.scss`
  (the `$bp-narrow/$bp-medium/$bp-wide` breakpoints and the `below`, `ellipsis`, `focus-ring`,
  `fill`, `glass` and `bare-button` mixins); a luna-only mixin goes below the forward.
  `css.preprocessorOptions.scss.additionalData` in `vite.config.ts` injects it into every SCSS
  block, so **never add an `@use` line in a component**. The partial must stay output-free
  (variables/mixins/functions only), or every component would ship a copy of its CSS.
- **Every scrolling area is the kit's `ScrollableContainer`** (the kit's GUIDELINES, G1a): no
  `overflow`, `overflow-x` or `overflow-y` set to `auto` or `scroll`. The box that clips is
  `overflow: hidden` and holds a container that fills it; position goes through
  `bind:controller` (`controller.content` is the real scroller). Dropdowns, popovers and menus
  pass `scrollout={false}`; a strip scrolled sideways is `horizontal`. The only exceptions are
  boxes that cannot hold a component (rendered markdown, a textarea, xterm's host, Monaco), each
  with a `// native scroll: <reason>` comment on the line above;
  `tests/unit/consolescroll.test.ts` fails on any other.
- Media queries go through `@include below($bp-medium) { … }` rather than hand-written
  `@media (max-width: …)`.

### Code shape
- **Never a one-line `if`.** Every `if`/`else`/`for`/`while` body gets braces and its own
  lines — no `if (x) return;`, no brace-less single statement, no `else if (…) doThing();`.
  Guard clauses are welcome, but they are still three lines.
- **Let the code breathe.** Separate logical blocks with a blank line: after a guard-clause
  group, between "gather inputs" / "compute" / "return", around loops and `try` blocks,
  and between the members of a class or object literal that are more than one line each.
  A function whose body is a solid wall of statements is wrong even when it is short.
- **Never crowd code.** One statement per line, no comma-chained declarations, no packing
  several concerns into a single expression just to save a line. Prefer a named intermediate
  over a nested call soup; vertical space is free, re-reading is not.
- **Multi-line ternaries.** Any ternary that does not comfortably fit one short line is
  written with `?` and `:` each starting their own indented line. Nested ternaries follow the
  same shape, one level of indent per branch — never fold them back onto one line.

```ts
// Wrong — one-line if, crowded, folded ternary
if (!inst) return null;
const a = inst.paused ? "paused" : inst.running ? "running" : "stopped";

// Right
if (!inst) {
	return null;
}

const state = inst.paused
	? "paused"
	: inst.running
		? "running"
		: "stopped";

return state;
```

### Naming
- **Local variables** (function-scoped, parameters, private/module-internal): `camelCase`.
- **Public constants** (exported primitive/frozen values): `ALL_UPPERCASE_WITH_UNDERSCORE`.
- **Public/exported variables, objects, classes**: `PascalCase`.

```ts
// Local → camelCase
function applyUpdate(instanceName: string) {
	const jarCount = 0;
	let currentState = "stopped";
}

// Public constants → ALL_UPPERCASE_WITH_UNDERSCORE
export const PORT_PRESETS = { "simple-voice-chat:paper": [/* … */] };
export const STOP_TIMEOUT_MS = 60_000;

// Public / exported objects, classes, interfaces → PascalCase
export const Sym = { ok: "●", bad: "●" };
export class Spinner {}
export interface InstanceConfig {}
```

- Functions: `camelCase` (default convention; not covered by the rule above).
- These rules apply to all TypeScript/JavaScript/Svelte code in this repo. When generating or
  editing code, match them exactly — do not fall back to ecosystem defaults (camelCase
  exports, LF, spaces).

### Output & logging
- **`core/` never prints.** No `console.*` anywhere under `src/core/` — domain
  functions return result objects and let the caller render them. The single existing
  exception is the fatal "cluster.json not found" bail in `config.ts`.
- **All terminal output goes through `cli/ui.ts`**: `info/ok/warn/fail`, `table/printTable`,
  `Spinner`, `Sym`, and `pc` (picocolors) — never hand-rolled `console.log` with raw ANSI in
  command files.
- Web server code (`web/src/routes/api/**`, `web/src/lib/server/`) returns JSON/SSE; use
  `console.error` only for genuinely unexpected server-side failures.
- The browser client uses plain `console` for debugging only — no logging framework.

### Every front-facing string is a language key
- **The text a human reads lives in `src/lang/<code>/{cli,core,daemon,web}.json`**, never inline.
  `src/shared/i18n.ts` resolves it: `t("cli.ports.check.noIssues")`, `{name}` placeholders filled
  from the params object, English as the fallback, and the key itself returned when it is unknown
  (so a gap shows on screen instead of throwing). `en` and `vi` both ship, and a new string means
  a new entry in **both** — key sets are kept identical, placeholders included.
- **The CLI and the daemon read `LUNA_LANG`** once, at import. The console has no env: components
  import `t` from `$lib/i18n.svelte` (never `$shared/i18n` — the wrapper carries the rune that
  repaints on a switch), the locale is the UI kit's (`configureKit` in `$lib/kit.ts`, persisted
  under `luna:lang`, which `$lib/i18n.svelte` follows through `onLanguage`), and the
  picker sits in the status bar. A Svelte `columns`/`filters`/menu array that holds `t()` calls
  must be `$derived([…])`, or its labels keep the locale they were first built with.
- **Schema-like data stores keys, not text.** `SERVER_SETTINGS`/`SETTING_GROUPS` labels and hints,
  `CATALOG_KINDS`, `REFRESH_INTERVALS`, the search providers' `group` — all hold i18n keys, and the
  renderer calls `t(spec.label)`. That is what keeps one schema entry serving the CLI table, the
  launch wizard and the configuration tab in every locale.
- **Not everything is a message.** Protocol text stays literal: the `[luna]` markers `run.sh`
  echoes (`lifecycle.ts` matches them with regexes), config keys, file names, screen session names,
  provider ids. Placeholder glyphs (`pc.dim("—")`, `<span class="dim">–</span>`) are typography, not
  prose.

### Language of the words themselves
- **One standard for every string and every comment** — a button label, a flash message and an
  inline `//` note are all held to it.
- **No em or en dashes in prose.** Use a semicolon, a colon, a comma, parentheses, or two
  sentences. In terminal output the separator convention is ` · `; the `—`/`–` glyph is reserved
  for "no value" cells.
- Say what a thing is, plainly: no "seamlessly", no "powerful", no three-item lists padded to
  sound complete, no sentence that only restates the heading above it.

### Comments
- **Never comment obvious logic** — if reading the code already says what it does, a comment
  is noise. No "increment the counter", no restating the line below.
- **Do comment**: ambiguity, hacks/workarounds, hidden behavior (screen quirks, Modrinth API
  edge cases, surgical config rewriting), and non-obvious constraints (e.g. "downgrade guard —
  plugin versioning").

### Types & documentation
- **Full type hints everywhere** — explicit parameter and return types on all functions; no
  implicit `any`, no relying on inference for public surfaces. `strict` +
  `noUncheckedIndexedAccess` are on; keep them satisfied rather than casting them away.
- **Every public (exported) function has a JSDoc block** explaining what it does, its
  parameters when non-obvious, and its return value.
- Shared shapes live in `core/types.ts`; Svelte components export their types from sibling
  `.ts` modules (`table.ts`, `menu.ts`, `grid.ts`) — type exports from a component's
  `<script>` block do not resolve.

## Non-negotiable design invariants

### Layering
- `core/` is pure domain logic: it never imports from `cli/`, `web/`, `daemon/` or `client/`, never
  prints, and executes **only inside the daemon process**.
- **Clients never touch the cluster directly.** The CLI and the web routes import the bridge
  (`src/client/core/*`, the web's `$core` alias), which runs pure helpers locally and RPCs anything
  touching disk, processes or network to the daemon over the unix socket. Never import `src/core`
  from `cli/` or `web/`: that bypasses the daemon and, on a follower topology, the owner routing.
- **A new feature is a core function first**, then an op entry in `daemon/rpc.ts` (with cfg/lock
  echo + instance-routing metadata), a mirrored export in `src/client/core/<module>.ts`, and only
  then a thin CLI command in `cli/commands/` and a thin API route in `web/src/routes/api/`. Logic is
  never duplicated between the CLI and the console. Reporter-taking core functions run as daemon
  jobs: use `jobCall`, and the caller's ProgressReporter keeps working through the snapshot mirror.
- Ops acting on one instance declare their `instance` argument index in the registry, which is what
  routes them to a follower daemon when the instance lives elsewhere.
- `cli/framework.ts` is the single source of truth for command parsing: the typed registry drives
  argument parsing, help text, `__complete` shell completion and the REPL. A new command is a
  registry entry, never a bespoke `process.argv` branch.

### State
- `cluster.json` and `plugins.lock.json` are the **source of truth**; live instance directories are
  derived. Never hand-edit an instance's files in a code path that should update the registry;
  change state, then re-deploy or sync from it.
- Config files owned by other software (`velocity.toml`, `server.properties`, plugin YAML) are
  edited **surgically and line-preservingly** (`core/confedit.ts`, `proxy.ts` section replacement):
  never regenerated wholesale, never reformatted. Properties values are Java-escaped on disk
  (`level-type=minecraft\:flat`); `confedit` unescapes on read and escapes on write, so nothing
  above that layer sees a backslash.
- The **editable server settings are a schema**, `SERVER_SETTINGS` in `core/settings.ts`: key, type,
  range, choices and default in one place, rendered by the CLI table, the launch wizard and the
  configuration tab alike. A new setting is a schema entry, never a new form field. Values are
  validated against the schema before anything is written, and the keys wiring velocity forwarding
  (`online-mode`, `server-ip`, `enforce-secure-profile`, `prevent-proxy-connections`) are marked
  `managed`: shown, never writable, because editing one silently breaks logins for that backend.
- Custom JVM flags (`javaArgs`) are appended after the profile's flags and land **unquoted** in the
  generated `run.sh`, so they are validated as flags: no shell metacharacters, no restating
  `-Xmx`/`-Xms`, which come from the instance's memory field.
- **A port pool is named, cluster-wide, and its id is the mapping.** `cfg.portPools` is a catalog
  (`PortPool[]`); a machine needing different numbers carries a `PortPoolOverride` inside the pool,
  never a definition of its own, because a pool must exist on every machine or a provision could not
  land there. Consumers ask by id: provisioning takes `game`, a plugin's `PortBindingSpec.pool`
  names its own. `poolConsumers()` derives that list, and it is what forbids renaming a built-in id
  or narrowing a pool past a consumer's protocol. Nothing is "assigned" to an instance or a plugin;
  a pool nobody asks for is inert, and the UI says so.
- **Ports are per machine, and the registry is the ledger.** A port is only taken on the host that
  binds it, so allocation, duplicate detection and usage are machine-scoped: the proxy's 25565 here
  says nothing about a follower's own 25565. Provisioning goes through `acquirePort` (pool + machine
  + a reservation held until the registry catches up, because the jar download outlasts the pick)
  and an explicit port through `checkPort`; deleting an instance *is* the release, because an
  allocation exists only because an instance records it. Never add a second list of who holds what,
  and never compute an instance's address by hand: everything routable comes from
  `instanceAddress()`, which is also what writes `velocity.toml`.
- Plugin versions resolve **per instance**: newest compatible jar is the pool primary, older
  compatible builds are variants in `plugins/versions/<name>@<ver>.jar`, explicit pins win. Updates
  are channel-gated (release/beta/alpha) with a date-based downgrade guard; never let an update move
  an instance backwards or onto a snapshot.
- **A web map is a provider entry, and the rendered files are the map.** `core/maps.ts` is the
  registry (BlueMap, Dynmap): which addon slug ships it, where its config lives per platform, which
  key names its webroot, and which request paths only the running server can answer. Everything above
  it - the proxy route, the card art, the console's HUD - is provider-agnostic, so a third map is a
  registry entry plus a `PORT_PRESETS` entry and nothing else. Two questions are kept apart on
  purpose: `mapAccessFor` says an instance *has* a map (pure, lockfile only, so the public snapshot
  carries it), `mapEndpointFor` says where it answers *live*, and a null origin is a supported setup
  rather than a fault - Dynmap's own arrangement for an external webserver is to write its files down
  and bind nothing. Reading a file tries live first and the rendered webroot second, because the
  plugin's webserver dies with the server and the tiles do not; a `preferFile` path inverts that for
  the one file whose generated version names endpoints that stop existing (Dynmap's
  `standalone/config.js`). A stored player list is emptied on the way out, since a stopped server
  drawing the last people it saw is a lie a visitor cannot see through.
- `luna-*` jars are in-house plugins (`source: "luna"` in the lockfile): excluded from Modrinth
  checks, and their deployment mechanism is still to be provided.
- **A modpack is a provisioning source, not an addon.** `core/modpack.ts` reads the loader, the
  Minecraft version and the loader build out of a Modrinth `.mrpack`'s index, hands them to
  `createInstance`, then lays the pack's files and `overrides/` over the result. Those files are
  the pack's: listed in the instance's `.luna-modpack.json`, never pooled, replaced by
  `modpack update`, which removes only what the previous version wrote, so a jar an operator
  dropped in survives. Only Modrinth, because only its format is a specification; CurseForge has
  no server-side format to read. Every file comes from a host the format allows, is checked
  against the index's hashes, and lands at a path confined to the instance. The pack's launch
  files (`server.properties`, `eula.txt`, start scripts) are skipped and its
  `default-server-properties` mod removed, because luna owns how a server starts. Luna's own
  additions (the forwarding mod, group jars, packs, ports, velocity) still arrive through
  `completeProvision` in the client bridge, the sequence a plain create runs, shared by the CLI,
  the route and the MCP tool; it is composed client-side because each step is routed to the
  owning daemon by its own op. An uploaded `.mrpack` rides the world-zip staging (token in, the
  installing daemon resolves it, a follower pulls its own copy, the stage is discarded once used);
  a `--file` path on the CLI is the primary's disk and installs there only.
- **Environment values layer one-directionally**: builtin < global < machine < instance
  (`core/environment.ts`). A machine's key is read off the *instance's* `daemon` field
  (`machineKeyOf`, primary = `""`), never off the daemon running the call, so the primary resolves a
  follower's values correctly; `resolveDetailed` reports which scope won and what it shadowed.
  Machine keys are presented as **names** wherever a human sees them (`shared/machines.ts`
  converts), since nobody can type `""`. Every instance's resolved set is written to `.luna-env`
  (mode 0600, regenerated per start) and sourced by `run.sh`, so a variable reaches the JVM with no
  templating and **a restart is the whole apply step**. The layering is pure math over a store
  identical on every machine, so `layerScopes` is separate and the **client bridge composes**
  `resolveDetailed` from the routed `builtinVars` op plus local layering. Do not collapse that back
  into one op; it is what keeps the resolution view working against a follower on an older build.
- **A secret's value never leaves the daemon on a read; revealing it is an action.** Listings mask
  it, `revealAndRecord` returns it and appends to the store's capped `history` trail, which records
  the scope and the time but **never a value**. New env mutations go through
  `setVariable`/`unsetVariable` so they land in that trail automatically. The CLI's `--reveal` reads
  the store directly and is not recorded: a shell that can reach the daemon socket already has it,
  and that is the trust boundary.
- **Environment is shown at three levels, and every table carries a `Source` column.**
  `/environment` is one row per *value* (not per name), so a name with overrides is several rows; a
  machine's Environment tab and an instance's Environment tab each show the **effective set at that
  level**, the wider values inherited plus that level's own departures, with `Source` naming which
  layer won. A table of overrides alone cannot answer "what does this machine or instance actually
  see", which is the question those screens exist for. An inherited row is still actionable
  (override it), but its remove verb is disabled, because the value lives at a wider scope and
  deleting it from a narrower screen would surprise everything else reading it. Only the instance
  level can show builtins, since they are computed per instance. The variable's own screen
  (`/environment/<name>`) is where the layering, `variableUsage` (which files and plugin templates
  reference it, what each instance resolves) and the change trail live.
- **A managed config file is derived from its template, never the reverse.** `configfiles.json`
  holds the template; `startInstance` renders it into the instance before spawning. Creating a
  placeholder must leave the file on disk byte-identical: `createPlaceholder` refuses a name already
  holding a different value at that scope, and refuses when a narrower scope would make the render
  rewrite the file unless the caller forces it, and nothing is written until every check passes. A
  file the server rewrote itself is **drift**: the template still wins, but the drifted text is kept
  as `<file>.luna-drift` and reported, so a regenerated config is never lost, and `readoptFile`
  pulls it back in keeping the placeholders whose values still match. Client paths always go through
  `resolveInstancePath` (no escaping the instance dir), browsing never recurses, and editing is
  capped at 512 KB and refuses binaries.
- **An instance's files are managed from the console, and the bytes never ride the RPC.** The
  file manager (`/instances/<name>/files`) lists, searches (`findInstanceFiles`, bounded),
  renames, moves, copies, deletes, downloads and uploads through `core/instancefiles.ts`, every
  op routed to the owning daemon. An **upload is chunked**: the console stages it on the primary
  (`PUT /files/stage/<token>?offset=&total=`, appended in order, the last chunk completing the
  stage, `/status` saying how far it got so a dropped connection resumes a chunk and not a file),
  then `instancefiles.placeUpload` runs on the owner, which pulls the staged copy over the link
  when it is a follower, and the route discards the primary's copy. A **download is a stream**:
  `GET /files/instance/<inst>/<path>?format=raw|zip|tar[&name=…]` serves one file's own bytes with
  ranges (`rangedFile`), passed through the primary for a follower's instance exactly as the
  cross-instance tar is. A folder or a selection the console downloads is a **job**:
  `stageInstanceArchive` measures it, zips it into the owner's staging with progress read off
  zip's own dots, a follower uploads the finished zip to the primary's staging, and the page's
  `jobFlash` card triggers `GET …/files/download?stage=<token>`, which serves it once with a
  length and discards it. Nothing is held in the console process. The screen is `DataTable` with multi-select, `rowActions`, row
  drag-and-drop (`onRowDrop`, folders as targets) and a marquee box over the background; the
  upload queue (`$lib/uploads.svelte.ts`, `UploadQueue.svelte`) is page state, so a reload drops
  what was not yet staged.
- **State files are primary-owned.** A follower writing `cluster.json`, `plugins.lock.json`,
  `environment.json` or `configfiles.json` forwards the save up the cluster link (`notifySave` → the
  follower's hook → the hub persists → the root watcher syncs it back). A new cluster-root state file
  means adding it to `SaveFile`, calling `notifySave` from its saver, and listing it in
  `SYNC_FILES`; otherwise a follower's write is silently clobbered by the next sync frame.
- **State lives in `<root>/.data/`, and only `core/config.ts` knows that.** Every state file resolves
  through `statePath()`, so a new one is a `STATE_FILES` entry and nothing else; never `join(root(),
  "x.json")`. A cluster root *is* a directory holding `.data/cluster.json`, which is what root
  discovery looks for; `ensureDataDir()` runs at daemon boot because the hub's sync watcher opens that
  directory and `watch` throws on a missing one. **The cluster link carries logical names, not
  paths**: `syncFilePath()` resolves each name on the machine that has it, so where a file lives is
  never on the wire.

### Domains
- **A hostname is one label under the base domain, and it routes by forced host.** `core/domains.ts`
  manages names like `create.mc.belikhun.dev` (base domain configurable, `mc.belikhun.dev` by
  default; nothing outside it, nothing nested, is ever touched): an A record at the network's public
  address, optionally linked to one instance, which adds it to that instance's velocity
  `forcedHosts`, registers the instance and reloads velocity. Modded servers are why: their clients
  cannot pass through the vanilla lobby. Buying domains is deliberately not here.
- **There may be several bases** (`settings.baseDomains`, the default first; `baseDomain` mirrors
  it so an older luna still reads the store), in any zone of the Namecheap account
  (`mc.belikhun.dev`, `mc.nhimew.dev`). A full name finds its base by suffix, a bare label takes the
  default or the base named (`--base`, the create dialog's picker, `base` on the MCP tools). A label
  is managed under one base only, because IAM names a hostname by its label
  (`luna:domain/<label>`); a base holding hostnames cannot be removed. A store written before the
  list gets `baseDomains: [baseDomain]` and each hostname's `base` on read.
- **Every zone write holds that zone's lock** (`services/zonelock.ts`,
  `/run/lock/namecheap-<zone>.lock`), the file harbor's daemon and its certbot hook take for the
  same zone, so writes to two zones never wait on each other.
- **Namecheap's DNS API replaces a whole zone per write**, so every change is read-modify-write
  through `editZone`: the zone is backed up to `.data/dns-backups/<zone>/`, only the names asked about
  change, the mail setting is sent back, and the zone is read back afterwards; anything else that
  moved restores the backup and fails. **SRV records are outside the API entirely** (measured
  2026-10-07): `getHosts` never returns them, a write leaves the existing ones in place, and an SRV
  sent in `setHosts` is answered with success and silently not stored, so they are made in
  Namecheap's dashboard only. A type the API does return but cannot send back (CAA) blocks writes
  unless an operator sets `dropUnsupported` (CLI, console, never MCP); dropped records stay in the
  backup and are reported.
- `domains.json` holds the API key, so like `mcp.json` it is primary-local and never mirrored, and
  the key is write-only (reads give a hint). Namecheap refuses any caller IP not whitelisted on the
  account. `LUNA_NAMECHEAP_API` points a test cluster at a stand-in server.
- Surfaces: `luna domains …`/`luna domain …`, `/network/domains`, and the `domains`/`domains-write`
  MCP groups (writes closed to instance-limited tokens). Mèo Béo's persona gives a modded server its
  own hostname after creating it.

### Network firewall
- **The proxy enforces; luna drives it.** LunaCore's `VelocityFirewall` answers every login and
  server-list ping first (ban, then protected ranges, then allow rules, then deny rules, then the
  detectors that ban on their own), so nothing it refuses reaches a backend. Backends are not
  reachable from outside, which is why there is no kernel layer. `core/firewall.ts` reads and changes
  it over LunaCore's HTTP API, and sends the proxy the DB-IP prefixes of every country a rule names
  (after each rule change and daily on the primary), since the proxy holds no GeoIP database.
- **Address bans belong to the firewall; moderation keeps people.** One list, one screen:
  `/network/firewall`'s Bans tab. Moderation shows only a count linking there, and its "Promote to
  network" opens the same `FirewallBanModal`. Banning or lifting an address is `player:Moderate`
  everywhere (the firewall screen, the players screens, the `ip_ban` MCP tool); `firewall:Configure`
  is rules, detectors and the protected list. Only bans a person placed are written to the moderation
  log; a detector's bans live in the firewall's ban history and activity, or a scanner wave would
  bury every human entry. `/api/moderation/network-ip-bans` is an alias kept for one release.

### Console accounts
- **The console is gated; the CLI is not.** Every web route goes through
  `web/src/hooks.server.ts`, which resolves the session cookie once and hangs the account on
  `event.locals`: a page without one redirects to `/login`, an API route answers 401 JSON. The CLI
  never signs in, because a shell that can open the daemon socket can already do everything the
  daemon can, so the socket's file permissions *are* the check. It acts as the reserved identity
  `root` (`ROOT_ACTOR`), which is why no account may be created under that name; `LUNA_ACTOR`
  overrides it, and the console's terminal drawer sets it so commands typed there are attributed to
  the operator rather than to `root`. The prompt is `<actor>@luna` in both the REPL and the drawer.
- **An account is an identity; its credentials are separate objects.** `ConsoleIdentity` covers a
  console password, an access key for scripts and a linked Minecraft profile, each retired on its
  own: a leaked access key must be killable without locking its owner out. A password is
  argon2id-hashed; an access key's secret and a session's token are 256-bit random, so SHA-256 is
  all their lookups need, compared with a constant-time digest match. Nothing in `src/client/core/
  accounts.ts` can return a hash — there is deliberately **no bridge for the raw store**, so a route
  cannot leak one by forgetting to mask it, and the whole verify → open-session → record cycle runs
  inside the daemon.
- **Two stores, and only one of them is cluster state.** `accounts.json` is primary-owned and
  mirrored like every other state file (`SaveFile` + `notifySave` + `SYNC_FILES`). `sessions.json` is
  the primary's own runtime state and is **not** mirrored: the console only runs beside the primary,
  so a follower could not validate a token it was given, and copying live credentials to machines
  that cannot use them buys nothing. A session's `lastSeenAt` is only persisted once it is
  `SESSION_TOUCH_MS` stale, or every page load would rewrite the file and wake the sync watcher.
- **An account's picture is a choice in `accounts.json`, its image beside the store.** `avatar` is
  an upload, a Minecraft identity or initials; absent means automatic (the first linked Minecraft
  profile's face, else initials), and `summarize` resolves it so no client repeats that rule. An
  upload is cropped and shrunk in the browser (the daemon decodes no images), sniffed by content,
  capped at 1 MB and written to `.data/avatars/<account id>.<ext>`, which is **not** mirrored: the
  console only runs beside the primary, and a follower holding the choice without the file is
  harmless. `AccountAvatar.svelte` draws all three cases.
- **Every refusal reads the same and every refusal is recorded.** A disabled account, a wrong
  password and a username that does not exist all answer with one message, because telling them
  apart is how an account list gets enumerated; a miss also burns an argon2 verification, since
  returning in microseconds is the same leak by another route. Failures count toward a lockout
  (`MAX_SIGNIN_FAILURES` → `LOCKOUT_MS`). The audit trail records the scope and the actor and
  **never a value**, exactly as the environment trail does.
- **Authorization is IAM's model, and the catalogs are the law** (`docs/IAM.md`). A policy is a YAML
  document in IAM's grammar (`shared/iam/grammar.ts`: Statement, Effect, Action/NotAction,
  Resource/NotResource, Condition with the String/Numeric/Bool/Null operators, `IfExists`, the
  `ForAnyValue`/`ForAllValues` prefixes, `${luna:username}` and `${luna:PrincipalTag/k}` variables),
  attached to accounts and groups (`core/iam.ts`, `iam.json`, mirrored). Evaluation is IAM's: explicit
  Deny, then any Allow, else denied; `root` (the CLI from a shell) is never evaluated. Every action is a
  catalog entry (`shared/iam/actions.ts`, `service:Verb`, with its access class and resource type), every
  resource is `luna:<type>/<name>`, and **every API route is a rule in
  `web/src/lib/server/authz/routes.ts`**, read by `hooks.server.ts` before any handler; an API route with
  no rule is refused, so a new endpoint is a rule first. Pages map to actions in `$lib/authz/pages.ts`,
  which the side nav reads too, so a screen the account cannot open is not offered; a refused page lands
  on `/denied`. A list route lets `*:List` open the screen and then `filterAllowed`s its rows by the
  per-resource verb, because that is where an owner-only grant is decided. Records that only *mention*
  instances (a machine's instance list, an addon's targets, pins and usage, a pack's servers, what a
  group, profile or runtime is used by) are scrubbed to the instances the account may describe
  (`$lib/server/fleetscope.ts`: the machine routes, `INSTANCE_REF_ROUTES` in the request hook, every
  MCP tool result for an account), and a write of such a list puts the hidden names back
  (`keepHiddenRefs`, in the route and in the target checks alike). A new route answering with such a
  list joins `INSTANCE_REF_ROUTES`, or its field joins the scrubber's lists. The browser evaluates the same
  grammar over the principal context the layout loads (`$lib/authz.svelte`) for chrome and verbs, and
  asks `/api/iam/can` about a resource it has no facts for; it never decides anything.
- **Built-ins are code, defaults are lazy, and the last administrator is protected.**
  `AdministratorAccess`, `PowerUserAccess`, `ReadOnlyAccess` (every `read` action), `OwnerAccess`
  (everything on what `luna:ResourceCreator` says the account created, plus the listings) and
  `SelfServiceAccess` (its own account, chats, and a read of the policies that reach it and the groups
  it is in, through `luna:PolicyPrincipals`/`luna:GroupMembers`) live in `shared/iam/builtin.ts`; the
  store holds only names. Renaming, enabling, unlocking and the forced password change are
  `account:Administer`, never self-service. An account with no
  entry in `iam.json` has `OwnerAccess` + `SelfServiceAccess`, which is what "a user may do anything to
  what they created" means with nothing to attach. The first read of an unseeded store on a console that
  has accounts makes all of them administrators, so the release that introduces authorization locks
  nobody out; detaching, disabling or deleting the last enabled administrator is refused.
- **Resource metadata is one store, written by the dispatcher.** `resources.json` (mirrored) records
  `createdBy`/`createdAt`/`updatedBy`/`updatedAt` and `tags` per resource id; an op that creates or
  deletes a resource declares it in its registry entry (`resource: { type, name, on }`) and `runOp`
  records the actor the request carried, so no core create function knows about it. The actor rides
  every RPC as `x-luna-actor` (`client/actor.ts`: an `AsyncLocalStorage` scope the web hook opens per
  request, `LUNA_ACTOR` or `root` elsewhere). Tags are AWS-shaped (50 per resource, 128/256 chars,
  `luna:` keys reserved) and are what `luna:ResourceTag/k` and `luna:PrincipalTag/k` read. A boot sweep
  backfills records for what the stores already hold, never touching an existing record.
- **Chat is the most private data, and it is opt-in.** Its actions (`chat:Read` on `luna:chat/<server>`,
  `chat:ReadPlayer` on `luna:player/<name>`) are the catalog's `sensitive` access class, which
  `ReadOnlyAccess` never includes; `PowerUserAccess` and `OwnerAccess` exclude `chat:*` outright (owning
  a server is not a licence to read what its players wrote), `ChatReadAccess` grants it and
  `DenyChatAccess` takes it away whatever else allows it. Every door to chat asks for it: the chat
  routes, a player's history (and its lines are kept to servers the account may read, via
  `readableChat`), a server's logs, console and log files (`and: alsoChat` / `chatIfLogFile` /
  `chatIfArchive` in the route catalog, since the same lines are in them; folder listings and config
  files stay open), the agent's chat, log and log-file tools, and Mèo Béo's chat and log triggers,
  checked when armed and on every round. The LunaCore players stream the console forwards drops `chat`
  events for everybody: the screens only use it to notice roster changes. Reads are journalled through
  `$lib/server/chataudit.ts`, throttled per account and scope. A new route or tool that returns chat
  lines must take the same checks.
- **The CLI from a shell is unrestricted; the terminal drawer is an action.** The socket's permissions
  remain the CLI's check, so `luna` run from a shell acts as `root`. The drawer runs that same CLI for a
  signed-in account, which is why `/api/shell/*` needs `shell:Execute` and the drawer is hidden without
  it; `PowerUserAccess` deliberately leaves it out.
- **A new kind of console log goes in the journal, not a second log.** `core/journal.ts` is the
  append-only NDJSON record of what luna itself did (daemon lines, console routes, CLI, sign-ins),
  monthly files under `logs/console/`, **per machine** — a follower's journal stays on the follower.
  It is a third thing on purpose: `core/logs.ts` reads an *instance's* log, and `daemon/events.ts` is
  the in-memory cluster event feed that dies with the daemon.

### MCP access
- **A token is not an account.** `core/mcp.ts` mints MCP tokens for programs (the Discord bot, an
  editor) that reach the console's `/api/mcp` endpoint. A token's `McpScope` (groups, then explicit
  allows, then denies that win, plus an optional instance allowlist) **is** its authorization, and it
  is checked on every `tools/call`, never only at `tools/list`, so narrowing a scope or disabling a
  token takes effect on the client's next call. This is not the RBAC phase for console accounts.
- **The catalog is data.** `shared/mcptools.ts` lists every tool with its group, model-facing
  description (protocol text, English), JSON schema and MCP annotations; a new tool is a catalog entry
  plus its adapter in `web/src/lib/server/mcp/handlers.ts`, which calls the `$core` bridge like any
  route so follower routing still applies. Set-version, cleanup, account credentials (passwords,
  access keys, sessions), secret reveal and upgrades are deliberately never dedicated tools. IAM
  policies, groups, attachments and resource tags do have their own opt-in groups (`iam`,
  `iam-write`, `web/src/lib/server/mcp/iamtools.ts`), closed to instance-limited tokens; a token
  acting for no console account may not grant `iam:*`, `account:*` or `shell:*` through them.
- **An agent may only delete what nobody depends on.** `instance_delete` exists, but
  `agentDeletionRefusal` (`shared/instanceguard.ts`) refuses everything except a **test** instance
  (`InstanceConfig.test`, set at creation or by an operator, never over MCP) or a **new** one:
  `createdAt` within 7 days *and* fewer than 3 distinct days in the server's own dated logs, which
  stopping it does not reset. No `createdAt` (older instances, adopted ones) means long-standing.
  The proxy and external servers are never deletable. `luna_shell` refuses `instance delete` and
  `instance config … test`, and `shell_bash` refuses the obvious `luna instance delete`, so neither
  walks around the check. Operators delete anything from the console or the CLI as before.
- **The `players` group acts on one player at a time.** `player_transfer` moves an online player (what
  `/server` does) and `player_message` sends one a private line, both through LunaCore's admin API. A
  call claiming to act for a Minecraft player (`onBehalfOf.minecraftPlayer`/`minecraftName`, which the
  chat bot sends) may only move that player: the claim is the client's, so it only ever narrows.
- **Files and shells are opt-in groups no token gets by default.** `files`/`files-write` go through
  `core/instancefiles.ts` and `configfiles.ts`, so every path passes `resolveInstancePath` (which
  resolves symlinks and refuses dangling ones) and the instance directory itself is never a
  destructive target. `shell` (`luna_shell`) runs the compiled CLI as `mcp:<token>`, refuses the
  `lunaShellRefusal` denylist (accounts, MCP, setup, daemon upgrade/token, `--reveal`) and is closed
  to instance-limited tokens. `host-shell` (`shell_bash`) is arbitrary bash, so it also needs the
  **machine** to opt in: `mcpHostShell` in that daemon's config (`LUNA_MCP_HOST_SHELL`), handed to
  core at boot and checked by `core/hostshell.ts` on the machine the op is routed to. Commands run
  with a scrubbed environment (the daemon's carries the cluster token), are journalled before they
  start, killed with their process group at the timeout and capped in output.
- **`file_transfer` copies between instances, across machines too.** `copyAcrossInstances` runs on
  the daemon owning the destination: a source on the same machine is copied from disk, one owned by
  another daemon is pulled from `/files/instance/<instance>/<path>` as a tar stream (the owner packs
  it; the primary passes a follower's through, so followers never dial each other; a follower that
  advertises no listen port, which is every production follower, is asked over the link to upload the
  tar into the primary's staging instead, the one direction a follower can always reach), through a fetcher
  the daemon installs into core. Everything lands in a `.luna-incoming-*` folder inside the
  destination instance first and is renamed into place, so a transfer that dies halfway writes
  nothing; `existing` is `fail`, `replace` or `merge` (rsync without `--delete`). Symlinks travel as
  links, the instance root is never a source, and the source instance must be in the token's scope.
- **Addons are their own pair of groups.** `addons` reads the pool, searches providers, lists
  versions and checks updates; `addons-write` installs (from a provider, a public URL, or a file
  attached in Mèo Béo's panel), configures, updates, pins, deploys and removes, through
  `web/src/lib/server/mcp/addons.ts`, which makes the plugin routes' bridge calls in the same order.
  The pool is cluster-wide, so `addons-write` is closed to instance-limited tokens. A jar that
  arrives as bytes or a URL goes through `core/jarinstall.ts`: the daemon fetches the URL itself,
  so every redirect hop is resolved and refused on a loopback, private or link-local address, the
  body is capped, and the jar's own descriptors name it and pick its family. Panel attachments are
  staged in the console host's temp directory (`agent/uploads.ts`, raw `application/octet-stream`
  posts, an hour's life) because an MCP request body is far smaller than a jar.
  `modpack_install`/`modpack_update` take a Modrinth slug, a panel attachment or a URL; a file is
  moved into the daemon's world-zip staging first (an attachment streamed there, a URL fetched by
  the daemon with every hop checked), so the install takes a token a follower can pull.
- **The network and packs groups follow the same rule.** `network` reads the `/servers` menu,
  velocity's registrations and the port map; `network-write` edits and applies the menu, registers
  servers, syncs velocity.toml (reloading velocity whenever asked, since a server created moments
  ago is already in sync and velocity would never learn it), re-ensures ports and moves one
  instance's port (`web/src/lib/server/mcp/network.ts`). `packs` / `packs-write` cover resource and
  data packs, including zips attached in the panel (`packs.ts`). Every write in both groups is
  cluster-wide and closed to instance-limited tokens, except `instance_set_port`, which names its
  instance. `respack_push` exists because a resend compares packs by name and the proxy keeps the
  hash it loaded: it reloads, waits for the re-hash, then `lunapack forceload`s each online player
  on the pack's servers.
- **A console command can be any length.** `screen.stuff` types up to 700 bytes; past that it
  writes the line to a private temp file, `readbuf -e utf8` loads it into screen's paste buffer and
  `paste` types it, because GNU screen silently drops a `-X stuff` argument over ~768 bytes while
  the send still reports success.
- **The endpoint is stateless Streamable HTTP**, hand-rolled in `web/src/lib/server/mcp/protocol.ts`
  (no SDK): POST answers JSON, GET/DELETE answer 405, no session id. It sits in `PUBLIC_PREFIXES` and
  demands its own bearer; a browser `Origin` that is not the host is refused (DNS rebinding).
- **Three stores, all primary-local and never mirrored**, like `sessions.json`: `mcp.json` (tokens as
  digests + the management audit), `knowledge.json` (context, memories, skills; scoped console-wide or
  to one token) and `logs/mcp/<YYYY-MM>.ndjson`, one line per call with the client's
  `_meta["dev.belikhun.luna/onBehalfOf"]` claim. Per-call traffic never rewrites a JSON store; a
  token's `lastUsedAt` and counters persist on an `MCP_TOUCH_MS` throttle.
- Console-wide knowledge is readable by every token and writable only from the console or CLI; a
  token's `memory_save` always lands in its own scope, and so do `skill_save`/`skill_delete`, which
  refuse a console-wide skill's name rather than shadow it. Pinned context and memories become the
  `initialize` instructions.
- **Instance files are read in ranges and changed in place**, as Claude Code's Read and Edit do.
  `readInstanceLines` streams the file on the owning daemon, so `file_read` takes any size (lines
  numbered, long ones cut, a negative offset for a log's tail) and reads a managed file's template
  by default; `editInstanceFile` (`file_edit`) applies exact-string replacements, which must match
  once unless `replaceAll`, and line inserts, all or nothing, keeping the file's line endings and
  writing through `writeInstanceFile`, so a managed file is edited as its template. `file_write`
  remains for creating or wholly rewriting a file.

### Mèo Béo, the console's chat agent
- **It is a Claude Agent SDK run the console's server drives** (`web/src/lib/server/agent/runner.ts`),
  configured on `/console/agent`. A run belongs to the server, not to the request: closing a chat
  leaves it going, and the stream route replays its events so a reload picks up mid-answer.
- **A run's prompt is a queue, so the operator can talk mid-answer**, as in Claude Code. A message
  sent while a run goes joins it (the route answers `joined`, the stream echoes it as a `user` event)
  with `priority: 'next'`, so the session hands it to the model with the next tool result, inside
  the answer it is giving rather than after it. The session files it as an attachment under a uuid
  of its own, so its entry is marked `midTurn` and is never a rewind's cut point. The send button's
  other choice (Alt+Enter) **holds** a message instead (`hold`): it waits ghosted under the live answer,
  its sender can take it back (`DELETE …/queue/<uuid>`), it goes in as the next turn of the same run
  when the answer ends (handing the run over if someone else sent it), and a stop gives it back to
  its sender's message box (`unqueue` with `restore`), as Claude Code does. Mode, model and
  effort change on the live run
  (`PATCH …/run`: `setModel`, `applyFlagSettings`, and the mode `canUseTool` reads per call, which is
  why no tool is pre-allowed). The run ends when a turn's result reports `queued_turn_count` 0 with
  nothing left in the queue; a message arriving as it closes waits for it and starts the next run.
- **A chat is a `ChatSession`, and several can be open at once.** `$lib/agent.svelte.ts` splits the
  shared shell (`Agent`: panel open/width, status, the conversation list, the browser's last picks)
  from one session per open chat, all rendered by `AgentChat.svelte`: the right-docked panel
  (`AgentPanel.svelte`), each pane of `/agent` (up to three side by side, kept in `?c=`), and a
  popped-out window at `/agent/window`, which the root layout renders bare. A pop-out has no console
  to capture or navigate, so its session relays screenshots and navigation over a `BroadcastChannel`
  to the visible console window (`startConsoleBridge`).
- **Its only hands on the cluster are luna's MCP tools.** `tools` keeps no built-in Claude Code
  tool but the scratch file tools below and the question tool, and the luna tools are reached over the console's own `/api/mcp` (on loopback) with a per-run bearer
  that lives only in the server's memory (`agent/bearer.ts`). That bearer resolves to an ordinary
  MCP token (`meo-beo`, created on first use by `ensureAgentToken`), so disabling the token stops it,
  and every call lands in the MCP call log with an `onBehalfOf` the console established rather than
  one a client claimed. Never give the agent a tool any other way.
- **Tool schemas load on demand.** The whole catalog's schemas cost tens of thousands of tokens in
  every chat, so `tools/list` marks each tool with `_meta["anthropic/alwaysLoad"]`: the few in
  `MCP_UPFRONT_TOOLS` (`shared/mcptools.ts`) are in the prompt from the start, the rest are names the
  model loads with Claude Code's `ToolSearch`, which never asks and never shows in the chat. The
  server entry keeps `alwaysLoad: true` only because that makes the first turn wait for it.
  `ENABLE_TOOL_SEARCH` is set because Claude Code turns the lookup off for a base URL that is not
  Anthropic's, and the rate limit relay's is loopback. Helpers need `ToolSearch` in their own tool
  list. A conversation started without the lookup keeps every schema until it compacts.
- **A run is bounded by the token *and* by the account that owns the conversation.** The run bearer
  carries the owner, and `/api/mcp` re-reads that account's policies on every request: each tool maps
  to the IAM actions and resources it touches in `web/src/lib/server/mcp/iam.ts` (`TOOL_IAM`; a tool
  missing from it is refused for an account, so a new tool is a rule there too), and a call runs only
  when the account's policies allow every check. Data follows the same account: the token's instance
  allowlist is intersected per request with the instances the account may describe, which every
  handler's existing instance check honours, and the listings of other types go through `iamVisible`.
  `tools/list` offers only the tools the account could ever be allowed (`toolPossible`), and a tool
  call runs inside the account's actor scope, so what the agent creates is recorded as the account's
  and `OwnerAccess` covers it afterwards. Other MCP clients (a bot, an editor) are unchanged: their
  token's scope is still their whole authorization.
- **It has a scratch folder per conversation, and Claude Code's file tools work only there.**
  `agentScratch` (core) creates `.data/agent/scratch/<conversation>/`, removed with the
  conversation; the run adds it as an `additionalDirectories` root and keeps Read, Write, Edit,
  Glob and Grep, and `agent/scratch.ts`'s `PreToolUse` hook, which sees every call whether or not
  the CLI would ask, refuses any path whose real location is outside it (symlinks resolved, `..`
  globs refused, a missing Glob/Grep path pointed at it). The one other readable place is the
  session's own `tool-results`, where the CLI saves an oversized tool result for the model to read
  back. The working directory stays the subprocess's HOME on purpose: sessions are filed by it, and
  moving it would strand every conversation's resume. Attachments up to 32 MB are copied into
  `attachments/` there too, so the agent can read a pasted log, a screenshot or a PDF.
- **The turn limit is per message, counted by the runner.** The SDK's `maxTurns` counts across
  the whole query, so a run the operator kept talking to, or triggers kept feeding, ran out of turns
  however short each message was. The runner counts model responses since the session last took a
  message from the queue (`InputQueue.onRead`) and interrupts the turn past the setting; the run
  goes on to anything queued behind it.
- **A mode decides when a person is asked; the token decides what is possible.** The modes are
  `shared/agent.ts`, chosen per message in the composer (Shift+Tab cycles them). **Auto**, the
  default: the agent works on its own, and tools the catalog marks `destructiveHint` (stop,
  restart, console commands, removals, shells) are approved or rejected by a reviewer
  (`agent/reviewer.ts`): a one-turn Claude Code query (no tools, `maxTurns: 1`, no saved session)
  started like the agent's own (same executable, scrubbed environment, HOME), so a setup-token works, with
  `reviewModel` from the settings (`claude-haiku-5-5` by default), a fixed policy, the call's catalog
  entry, its arguments with secrets masked and the people's newest messages as the only statement of
  intent (arguments travel as JSON with every `<` escaped, so a file or tool result cannot pose as a
  person). Nobody is waited on; a rejection goes back to the model with its reason, and an error, 20 s
  without an answer (the deadline kills the subprocess) or no verdict is a rejection too. Every verdict is an `agent` journal line and a
  line on the call's card; so a new tool's annotation decides whether Auto reviews it. "Allow in this chat" (`allowedTools`, per account) stops a tool asking in that
  conversation in every mode but Plan, and a denial can carry a reason the model is told. **Manual** asks for every call. **Plan** runs only `readOnlyHint` tools
  and the agent's own memory, refuses the rest and has the model answer with a plan. **Bypass** runs everything in scope
  without asking; it confirms in the browser, journals a warning per message, and the
  `bypassAllowed` setting turns it off for the whole console. No mode widens the token's scope.
- **Its other tools are the operator's: a question, a look at their screen and a hand on it.**
  None reaches the cluster, which is why they are not luna MCP tools. `console_screenshot` and
  `console_navigate` live on an in-process SDK server built per run, over one request/answer
  channel (`Run.askPanel`): `console_navigate` takes a console path (`isConsolePath`: same
  origin, never `/api`, checked on both ends), the panel `goto`s it and posts where it landed to
  `/navigated`. For the screenshot, the runner emits a `screenshot` event, the panel that owns
  the run renders `.app` in the browser with `modern-screenshot` (`$lib/screenshot.ts`, the panel
  filtered out and cropped off), posts the JPEG to `/api/agent/conversations/<id>/screenshot`, and
  the image goes back to the model as the tool's result; it is dropped from the replay buffer once
  settled, and both run unasked everywhere but Manual. Outside Auto, the SDK's built-in `AskUserQuestion`
  (`AGENT_ASK_TOOL`) is the only built-in left in `tools`; it reaches nothing on the cluster.
  `canUseTool` turns the call into a waiting question in the panel (`AgentQuestion.svelte`), the
  owner's picks come back through the approve route as `answers` keyed by question text and ride
  into the tool as `updatedInput`, and a dismissal or the ten-minute timeout is a deny telling the
  model to carry on. Auto withholds it on purpose: that mode is the one where nobody is watching.
- **It can hand work to the background and wait for things** (`agent/background.ts`).
  `task_start` runs one luna tool through `/api/mcp` with a bearer of its own, so scope and the call
  log apply, and only when `runsUnasked` (`agent/approval.ts`, shared with `canUseTool`) says the
  current mode would run that call unasked: nobody approves a background call. `trigger_create` arms
  a wait (timer, instance state, player chat, join/leave, a log line, a cluster event) that fires
  **as it happens**: the watcher follows LunaCore's `/players/stream` (joins, leaves, and every
  recorded chat line, pushed after it is stored), the daemon's `/events/stream` and the consoles
  of instances a trigger reads (`?tail=0`, no backlog), through `agent/feeds.ts`, and a push only
  *wakes* a round, which reads the sources through the same cursors the poll uses, so nothing is
  reported twice or lost while a stream is down. A console line wakes only for a log_match's text
  or a lifecycle line; a timer, a repeat gap ending and an expiry each get an exact timeout. The
  poll remains as a fallback (3 s while a needed stream is down, 15 s otherwise), never two rounds
  at once (measured 2026-10-11: a log line and a cluster event reported in about 70 ms, a 10 s
  timer at 10.007 s). It fires once unless asked for more,
  leaves `minGapSeconds` between repeated reports (5 s unless the agent asks for more; it was a
  fixed 30 s, which made a chat game answer half a minute late), and expires (an hour by default)
  with a report either way. Reports are queued per conversation and never awaited by the watcher,
  so a conversation whose run is winding down holds up nobody else's. A result, a fire or an expiry is
  delivered as a `<luna-event>` message: it joins the run that is going like a mid-answer message,
  or starts a new run when the conversation is idle, filed as an `event` transcript entry rather
  than the operator's words. An idle chat holds `/watch` open so it attaches to such a run as it
  starts. Everything is in the console process's memory; a restart drops it, and the tools say so.
- **Its context is measured, and compacting is the session's own `/compact`.** After every turn the
  runner asks the live query (`getContextUsage`, the `/context` numbers) and falls back to the last
  response's prompt size over the model's window; the figure rides the stream as `context` and is
  saved on the conversation, so the composer's meter shows it on an idle chat too. Right after a
  compaction the cheap measurement reads the summarising request, which still held the old history,
  so that one turn is counted in full. A manual compaction (the meter's popover, or `/compact
  [focus]` typed in the composer) is `startRun` with `compact`: it joins a run that is going like a
  mid-answer message, or starts one that only compacts, and says nothing in the transcript until the
  session's `compact_boundary` files a `compact` entry, credited to who asked; one the session runs
  on its own near the limit names nobody. That limit is the `autoCompactTokens` setting (400k by default,
  0 for the model's own window), handed to the session as its `autoCompactWindow` flag setting, and the
  meter measures against it. The SDK's `total_cost_usd` is the **session's** running
  total, carried across resumes, so a conversation's spend is set from it (plus what earlier
  sessions cost), never summed per run.
- **A conversation can be shared, but a run has one authority.** `shares` on the conversation make an
  account a `viewer` (reads, follows live) or a `collaborator` (also writes, renames, rewinds);
  `agent:Share` gates it and only the owner shares, deletes or branches. A run acts as its `actor`,
  the account whose message started it: its bearer, its approvals (nobody else can decide its calls)
  and its screen requests (`for` on screenshot/navigate events) are that account's. A message from
  another participant mid-answer joins it too, and **hands the run over** (`handOver`): the bearer is
  retargeted, the calls still waiting are re-announced as the sender's to decide, and from there on
  the run acts with the sender's permissions, so nobody's words act on anybody else's. In a shared
  conversation every message carries a `<sender>` tag for the model. Only a background report for
  another account still waits in the runner's queue for the run to end. A tool entry records its
  `actor`, and `agent/sharing.ts` shows its output only to that
  account (a result reflects whose permissions produced it: the same `cluster_status` answers
  differently per account) and its input to others only when their own policies allow the call.
  Every message is echoed on the stream with a uuid and the sender's `nonce`, so every window shows
  it once; `agent/presence.ts` tells each participant who has the conversation open.
- **What the model was shown, the chat shows.** An image in a tool result (a screenshot, a picture
  the agent read) is saved under the conversation's scratch folder as `.images/<call>-<n>.<ext>`,
  named on the tool entry (`images`) and served by `…/images/<name>`, which applies the call's
  output visibility; a screenshot is its actor's screen, so it is theirs alone. The chat shows them
  as an image message of thumbnails under the call, opening `ImageViewer` full screen, and a call
  that returned one never folds into a "used N tools" line. A picture an operator attaches gets the
  same treatment: its copy lands in `.images/<upload id>.<ext>` (named on the message's attachment
  as `image`), and since a message is everyone's to read, so is that picture.
- **Files reach the operator through the chat, never through a server's folder.** `console_share_file`
  (on the run's in-process console server, `AGENT_SHARE_TOOL`) takes a file from the scratch folder,
  copies it under `.files/<id>/<name>` so the download stays what was shared, and serves it from
  `…/files/<id>` to anyone who can open the conversation, as the agent's replies are; or it names a
  file on an instance, after checking the run's account could read it and the token reaches it, and
  the chat links it through `/api/instances/<name>/files/download`, which checks each reader again.
  The call's result names the file id, which is how the runner files it on the tool entry (`files`),
  and the chat draws a download card under the call, or an image bubble for a picture (served
  `?inline=1`, so the viewer shows it in place). Each message also shows its time, and an
  operator's message the model and effort it was answered with (`model`/`effort` on the entry).
- **Branching and rewinding cut the SDK session; they never rewrite one.** Every transcript entry
  filed from an SDK message carries that message's `uuid` and `session` (a branched session
  renumbers its messages, so a uuid means nothing without its session). `forkAgentConversation`
  (a new conversation) and `rewindAgentConversation` ("edit and resend", "retry") set `pendingFork`,
  and the next run resumes it with `forkSession` + `resumeSessionAt`. A branched session inherits
  its source's running cost, so `pendingFork.costBase` / `costBaseUsd` (from `sessionCosts`, each
  session's last total) keep a conversation's spend counted once. What the agent did on the
  cluster is never undone; only the conversation goes back.
- **Helpers are SDK subagents, in the foreground.** `agent/subagents.ts` builds the `agents` option
  from two built-ins (`investigator`, `researcher`) and the console's `settings.subagents`, each cut
  to the luna tools the agent's token reaches. Their calls go through `canUseTool` like the
  agent's, and nest under the `Agent` card in the chat by `parent_tool_use_id`. The subprocess runs
  with `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` so a report lands in the turn that asked for it (the
  console's own `task_start` is for work that outlives a turn), and `CLAUDE_CODE_ENABLE_TASKS=false`
  so the checklist is `TodoWrite`, which the chat docks above the composer.
- **Its memory is the knowledge store.** Memories it saves are knowledge items in its token's scope,
  managed on `/console/knowledge` like any other; pinned context reaches it as the MCP
  `instructions`. Nothing is remembered in the subprocess's own state. A run reads the store through
  its account (`knowledgeVisible` in `mcp/iam.ts`, applied to every knowledge tool, the prompts, the
  resources and the instructions): what the agent saved for another console account is never shown,
  and the operators' notes need `knowledge:Describe`. Writing from the knowledge screen and pinning
  need `knowledge:Publish` as well, since they reach every token's instructions.
- **The credential is write-only.** A Claude subscription token from `claude setup-token`
  (`sk-ant-oat…`) or an API key (`sk-ant-api…`) is pasted on the settings screen or piped to
  `luna agent connect`; reads return only a hint, and `agentLaunch` is the one path it leaves the
  daemon, as subprocess environment. The console never imitates Anthropic's sign-in flow and never
  reads anybody's `~/.claude`: the subprocess runs with its own `HOME`/`CLAUDE_CONFIG_DIR` under
  `.data/agent/claude`, and a scrubbed environment (`ANTHROPIC_BASE_URL` and proxy variables pass).
- **Plan usage is read off the API's own answers.** A setup-token cannot call Claude Code's
  `/usage`, and the SDK's `rate_limit_event` names one window at a time, so every subprocess calls
  the API through a loopback relay (`agent/ratelimits.ts`, a secret path on `127.0.0.1`) that
  forwards to `ANTHROPIC_BASE_URL` or the API untouched and keeps the
  `anthropic-ratelimit-unified-*` headers: `5h`, `7d`, and Fable's weekly `7d_oi`, which comes only
  on Fable answers and is otherwise read from `usage-scopes`. The figures live in memory, so a
  console restart shows nothing until the next turn or connection test.
- **State is primary-local and never mirrored**, like `sessions.json`: `agent.json` (credential,
  settings, conversation index) and one transcript per conversation under `.data/agent/`.
  Conversations are per account; nobody lists anybody else's.
- **The executable comes from the host.** The SDK's native binary is a quarter of a gigabyte and the
  console bundle ships no `node_modules`, so `agent/executable.ts` looks for one: the settings path,
  `LUNA_CLAUDE_BIN`, `<root>/.bin/claude`, `claude` on PATH, `~/.local/bin/claude`, then the SDK's
  own package (a source checkout).
- **luna keeps `<root>/.bin/claude`, and only an operator replaces it.** `core/claudecode.ts` reads
  the installed build, Anthropic's release bucket (`stable`, `latest`, `<version>/manifest.json`)
  and npm's newest SDK, and installs a build as a job: streamed to `claude.new`, size and SHA-256
  checked against the manifest, run once to confirm its version, then renamed in, the previous one
  hard-linked to `claude.old`. The subprocess runs with its updater off, so nothing else moves it.
  The SDK is part of the console bundle (its version and the build its `manifest.json` pairs with
  are baked in by `vite.config.ts`), so the SDK moves with a luna release and the binary should be
  moved to the build it pairs with: the console offers that build by default; the CLI, which has no
  SDK, takes the version as an argument. The model list is refreshed by hand too (`agent.refreshModels`,
  the Models API, else the subprocess's own list).

### Daemon health
- **Every daemon samples its own machine** (`daemon/health.ts`, 5 s, one hour kept): CPU, memory,
  cluster-root disk, load, host uptime, IP addresses and each owned instance's resident memory. A
  follower's samples reach the primary on the heartbeat **pong**, never by a separate poll: the
  primary's `ping` carries a sequence number and its clock, so the same round trip measures link
  latency, and three unanswered pings close the link. New health facts belong in `HealthSample`, so
  the CLI, the fleet stream and the detail view all get them at once.
- **Reachability is judged from the primary**, by TCP-probing a follower's advertised host on each
  running instance's port; a healthy WebSocket link says nothing about whether velocity can reach
  the backends. Follower-owned instances are therefore created with `server-ip=0.0.0.0`, and only
  the primary's own backends bind loopback.
- **What an instance measured and what happened to it is kept, for auditing** (`core/metrics.ts`).
  The sampler's hour in memory is the live view; every sample is also folded into minute rollups
  (`logs/.monitoring/metrics/minute/<UTC day>/<instance>.ndjson`, read 48 hours back) and hour
  rollups built from them (kept `METRICS_KEEP_DAYS`, 400), on the machine whose daemon measured it,
  never mirrored. A rollup is `[avg, max, n]`, so buckets merge exactly; a peak metric (`msptMax`,
  `gcMs`) reads its max. Every `pushEvent` is appended to `events/<instance>.ndjson` there too, so
  the primary holds every machine's events (followers forward theirs up). Deleting an instance
  leaves its record to age out. `metrics.read` routes to the owner, `metrics.events` stays on the
  primary; `/api/instances/<name>/metrics?range=` serves `1h` from memory and the longer windows
  (`shared/metricsrange.ts`) from the record. The machine's own figures are the `_host` group.
- **An event says who caused it and why** (`EventExtra` in `daemon/events.ts`): `actor`, a
  `reasonKey` under `web.events.reason`, free-text `reason` and `facts` (players online, how long the
  run lasted). The console's `pushEvent` stamps the request's account; `runOp` notes every
  start/stop/restart op's actor (`noteRequest`, CLI, MCP and schedules alike), and a state change
  logged within five minutes is attributed to that request, otherwise read as a crash or a stop
  nobody asked for. Followers forward the fields up. `EventsTable` pairs older events the same way
  in the browser (`enrichEvents`), so history written before the fields existed reads the same.
- Daemon events go into the shared cluster log under the pseudo-instance `daemon:<name>`
  (`daemonEventKey`), never a second log.
- **Build version ≠ protocol version.** The build version (generated `src/version.ts`: package
  version + git SHA + build time) is what an upgrade changes; the protocol version is what refuses a
  mismatched link. Report both wherever a daemon is described. The primary serves the binary it is
  itself running (`process.execPath`) at `/files/binary`, and a follower self-upgrades by verified
  download → atomic rename over its own path → exit, so systemd restarts it; never mid-job, never
  for the primary. `/info` and `/files/binary*` are gated on the token only, never on the protocol
  check, because a follower rejected for protocol skew is exactly the one needing a new binary.
  Self-upgrade refuses outright from a source run: `process.execPath` is the bun interpreter there,
  and overwriting it would take the toolchain with it (`isCompiledBinary()`).
- **A protocol mismatch quarantines a link; it never closes one.** The hub keeps the socket, marks
  the follower (`FollowerLink.quarantine`), and still pings and reach-probes it, so the fleet view
  reports a live machine that has been refused rather than an absent one; the row carries `state`
  (`online`/`quarantined`/`offline`) and `online` means *usable*, which is why provisioning and
  removal ask `state`, not `online`. Only `QUARANTINE_OPS` are still forwarded — `daemon.selfUpgrade`
  and `daemon.checkUpgrade`, the two frames both builds still agree on and the two that end the
  quarantine — and state sync is withheld, because the build that would receive it reads those files
  differently. Closing the socket instead is the trap: it strands the follower from the one machine
  able to fix it, and leaves "offline" as the only thing anybody can be told.
- **Nothing automatic is ever forced.** `selfUpgrade(force)` takes the preferred channel's build even
  when that is the build already running, which is a reinstall; as an unattended action that is a
  loop (install, exit, restart, find it again — the 8 Aug incident, once every eleven seconds for a
  week). The `autoUpgrade` policy, the follower's mismatch recovery and the hub's rescue push are all
  unforced, so a machine with nothing newer to install stays put and stays visibly quarantined, which
  is a state an operator can act on. Forcing stays reserved for somebody typing the command. Both
  ends also rate-limit (a cooldown on the follower, one push per follower per cooldown on the hub),
  and `selfUpgrade` joins an in-flight upgrade rather than starting a second swap of the same file.
- **One binary, and it lives in the cluster root.** `luna setup` installs exactly
  `<root>/.bin/luna`, owned by the service account, and puts that directory on PATH
  (`/etc/profile.d/luna.sh` for login shells, a marked block in the invoking user's
  `.bashrc`/`.zshrc` for interactive ones). Nothing is installed under `/usr`, and a copy left there
  by an older install is removed. The reason is upgrades: a swap stages `luna.new` beside the target
  and renames it, so it needs the **directory** writable, which `/usr/local/bin` is not. Never point
  `ExecStart` anywhere else, and never reintroduce a second copy: two drift the moment one
  self-upgrades. Consequence: `sudo` uses its own `secure_path`, so privileged runs need the
  absolute path (`sudo <root>/.bin/luna setup`). The container image is the exception, keeping the
  binary at `/usr/local/bin/luna` and running as root, because images are replaced, not upgraded.

### Operations
- Destructive or cluster-wide actions (stop, delete, set-version, cleanup) must be idempotent,
  report exactly what they touched, and confirm before acting unless the user passed an explicit
  `--yes`-style flag. `set-version` gates on plugin MC-version compatibility and rolls back on
  failure.
- Stopping is graceful: `.luna-norestart` sentinel → console `stop`/`end` → escalation. The
  generated per-instance `run.sh` has a crash-loop guard; keep it that way.

### Long-running tasks report live progress
Anything that can outlast a keypress or an HTTP request (downloading a server jar, deploying
plugins, building luna modules, a cluster-wide sweep) **reports its progress as it goes**, to both
the CLI and the console. A spinner that says nothing for forty seconds is not acceptable.

The mechanism is `core/progress.ts`'s **`ProgressReporter` tree**, ported from the vloom framework's
`Vloom\ProgressReporter` and keeping its semantics:
- The root node is the whole operation; `child(name, weight)` creates a node per step. Weight each
  child by how long it really takes (the jar download is worth ~6× writing the config files), or
  call `expect(n)` when the children appear as the work runs.
- A node reports its own `[0, 1]` progress with `report/info/okay/warn/error/complete`, or wraps a
  step in `task({ start, done, failed }, fn)`. A parent's roll-up is its own progress worth
  `progressWeight` (default 0.1) plus the weighted average of its children; a node that only
  delegates calls `weighOwn(0)`. Roll-ups are monotonic: progress never rewinds.
- Every report bubbles to the root, so **one listener at the root sees the whole tree**.
  `snapshot()` returns the tree as plain data for a client or a log.

Wiring rules:
- **Core functions take an optional `reporter`** and substitute a detached one when the caller does
  not pass it (`const progress = opts.reporter ?? new ProgressReporter(name)`), so the reporting
  calls need no branches and `core/` still never prints.
- **The CLI** renders with `ProgressView` from `cli/ui.ts`: one line per node, redrawn in place,
  with a per-report fallback line when stdout is not a TTY. Never hand-roll ANSI in a command.
- **The console** does not block a request on the work: the route calls `startJob()`
  (`web/src/lib/server/jobs.ts`), answers with the job, and the page follows
  `/api/jobs/<id>?stream=1` with `followJob()` and renders `ProgressTree.svelte`. Progress frames
  are throttled server-side, since a chunked download reports hundreds of times.
- A failure is part of the report: the failing node's message is what tells the user *where* it
  broke, so report it before letting the error propagate.

### Web console
- **The existing console is the design reference**: match the dark token set and the metrics already
  in `web/src/app.scss` and the component library rather than introducing a new visual language.
  Where a value looks off-scale it is usually deliberate; check the comment before fixing it.
  Implementation patterns come from the author's vloom dashboard; consult a local clone of it
  when one is available.
- **Everything goes through the component library**: the shared one is `@belikhun/luna-ui-kit`
  (`~/luna-ui-kit`; its `GUIDELINES.md` is the UI rulebook for every console on it, quote its rule
  ids in reviews), and `web/src/lib/components/` holds only what is luna's own. No hand-rolled
  buttons, tables, grids or panels inside pages. When a kit component lacks something, extend it
  **in the kit** (a release, then bump `web/package.json`), never patch `node_modules` or copy the
  component back into `web/src/lib`; a fix to a shared component lands in harbor too. Every
  `<button>` has a `type`, and no element carries a native `title` (the kit's `tooltip` action).
  The root layout is the kit's `ConsoleShell`: crumbs come from `buildCrumbs`, the active menu
  entry from `activeItem`.
- **Tables on a main screen go through `ResourceTable`**, the wrapper bundling search, optional
  filter groups, pagination, the preferences dialog and a per-row context menu, with `tableId`
  mandatory so preferences persist. Row verbs are declared once as `rowActions(row)` and feed both
  the row's context menu and the screen's **Actions** dropdown, which lives in the `PageHeader`,
  never in the table's toolbar. The table bar is search + filters on the left, range/paging/
  preferences on the right. A page never wires `DataTable`, `SearchInput`, `PagingBar` and
  `ContextMenu` together by hand, and never re-implements search or paging.
- **A table never has an action column.** No trailing column of buttons, no icon-button column,
  whatever the table: row verbs live in the **row's context menu** (`rowActions(row)`, right-click
  or the ⋯ affordance), and the bulk form of the same verb lives in the screen's Actions dropdown. A
  button per row multiplies the same control by the row count, competes with the row's own data for
  width, shifts every other column when its label changes, and puts a destructive click one
  mis-scroll away. `DataTable` takes `rowActions`/`rowLabel` too, so a table on a *detail* screen
  gets the same menu without `ResourceTable`. A control that edits a value **in place** (a per-row
  toggle, an inline field) is not an action column and belongs in that value's own column.
- **A checkbox column promises multi-select, so default to `selectable="multi"`.** A square tickbox
  per row tells the user they may tick several; a screen that then honours one is broken, not
  minimal. Reach for `selectable="single"` only when the verbs genuinely take one target (picking a
  version, editing one variable), and `DataTable` then draws a **radio** so the affordance tells the
  truth. A multi-select screen's Actions dropdown must stay alive as the selection grows: declare
  the verbs once as `xActions(rows)` over the *selection*, have `rowActions(row)` forward the whole
  selection when the right-clicked row is inside it, disable a single-target verb **with its reason**
  ("pick a single pack") rather than killing the menu, and let a bulk verb target only the rows it
  applies to; enabling five packs of which two are already on is a three-pack job, reported as one
  outcome after a single reload (`web/src/routes/packs/+page.svelte`).
- **Dimming is not disabling.** `rowDim` de-emphasises a row (disabled, withheld, not deployed) and
  nothing more: it keeps its checkbox, its hover and its verbs, because the verb that un-dims it
  (enable, deploy, serve here) is usually the one the user opened the screen for, and locking that
  row out of the selection is what pushes an author back toward a per-row button. `rowLocked` is the
  separate, rare opt-out for rows **no** verb can apply to (an external server luna does not own);
  it dims *and* withholds the checkbox.
- **Every screen has a real action bar** in its `PageHeader`, modelled on the instances screen, in
  this order: `RefreshControl`, Actions dropdown for the selection, screen-wide operations, then the
  creating action last as `primary`. Actions apply to the table selection, an unavailable action is
  **disabled with the reason** rather than hidden, destructive ones confirm, and a bulk action
  reports per-target outcomes.
- **A player's avatar is rendered here.**
  `/api/public/avatar/<kind>/<size>/<subject>.png` is the ungated endpoint other software points at
  (luna-messenger's Discord webhooks, and anything else that only has a URL); `/api/avatar/...` is
  the console's own, behind the session. Both answer the six renders `face`, `front`, `frontfull`,
  `head`, `bust`, `full`, plus `skin` and `processedskin`, in the grammar and the framing of the
  hosted service the messenger used to call, so switching a webhook over is a change of host.
  Everything below the route lives in `web/src/lib/server/imaging/`: a PNG codec (`png.ts`, because
  Bun decodes no images and a native decoder would have to build for two architectures inside the
  published image), the vanilla skin processing (`skin.ts`: a 64×32 skin unfolded, base layers forced
  opaque, an overlay that is opaque everywhere erased, arm width read from the four columns a slim
  skin leaves empty, and read **before** the opaque pass that would overwrite them), the model as
  boxes carrying the skin's own UV net (`model.ts`), and a software rasteriser with a z-buffer,
  back-to-front drawing and supersampled edges (`render.ts`). **Nothing is shaded**: a skin is
  painted with its lighting already in it, and the reference service's output measures as texture
  colours passed straight through; what makes a render read as three-dimensional is the perspective,
  the silhouette, the slight A-pose of the arms and the ground shadow. The framing constants are
  measured against that reference rather than invented, which is why they are not round numbers.
  A subject is a username, a UUID, a Mojang texture id or a default-skin name; **the default skins
  are referenced by texture id**, which is the hash of the file, and fetched from Mojang's texture
  server on first use, so none of their artwork is stored in this repository, and a player with no
  recorded skin (or a UUID nobody has seen) renders the default that UUID would get in game instead
  of a broken image. Renders are cached in memory and under `<root>/.cache/avatars/`, keyed by the
  skin's texture URL so that changing a skin invalidates by itself, with that key as the ETag; a
  burst of joins draws each avatar once. Options are the same service's: `?no=shadow,helmet,overlay`
  (`cape` and `ears` are accepted and already true, since neither is drawn), `?y=`/`?p=`/`?r=` in
  degrees relative to the render's own angle, `?slim`/`?wide`, `?autocrop`. Two deviations are
  deliberate: only PNG is encoded, so `.webp` and `.jxl` answer 415 rather than serving PNG bytes
  under a name that promises otherwise, and capes and Ears features are not drawn at all.
- **Global search indexes every object.** The index is a provider registry, so a new kind of object
  means a new provider, never a branch inside `GlobalSearch.svelte`
  (`web/src/lib/search/providers.ts`). Objects with no detail route link to `?q=<term>`, which
  `ResourceTable`'s `initialSearch` picks up. Keyboard contract: `Alt+S` focuses, `↑`/`↓` move the
  highlighted hit (scrolled into view), `Enter` opens it, `Escape` closes and restores focus.
  Ranking comes from the kit's `search/match`, which the tables share; never write a second matcher.
- Font is **Albula Pro**; icons are **Font Awesome v7** through the `<icon data-icon="name">`
  integration (both shipped by the UI kit, loaded from `app.html`; a missing icon name is added to
  the kit's `FontAwesome.css`). Never use unicode-glyph icons or an
  external icon package.
- **Icon styles**: four weights of the same glyph, `thin` (100), `light` (300), `regular` (400, the
  default) and `solid` (900), selected with the `style` prop on `Icon.svelte`, which maps to
  `icon.style-*` classes, i.e. plain `font-weight`. Use them to encode state rather than swapping
  icons: outline (`light`/`regular`) for idle, `solid` for active (e.g. the table's sort caret).
  Navigation and toolbar affordances use `solid`. Check a name exists first; the integration's own
  naming applies (`arrowUp/arrowDown/arrowLeft/arrowRight` are the *chevrons*, `up/down/left/right`
  are long arrows, `caretDown` is the filled dropdown caret).
- **Underlines carry meaning**: anything that navigates (links, breadcrumbs, resource names in
  tables) gets a solid underline; text that merely *reveals* more about itself (a status value, a
  timestamp with a popover) gets the `.info-trigger` dashed underline in body colour, never link
  blue. Chrome links (brand, side nav, tabs, buttons rendered as `<a>`) opt out in their own
  component.
- **A screen whose content *is* a viewport** (an editor, a scroller, a log) sizes itself against
  `100vh` minus the measured chrome and minus `var(--split-bottom)`, the terminal drawer's own
  height, so opening the drawer shortens the screen instead of covering it, with a `min-height`
  floor. `Panel` takes `fill` for this: the panel becomes a flex column taking the height its parent
  gives it (`height: 100%` in a grid cell, `flex: 1` beside siblings in a flex column) and its body
  flexes, so one child can own the remaining space. Never hand-roll a panel to get this, and measure
  the chrome offset in the browser rather than guessing: the page header's own `.split` is a
  different element from a page's, and reading the wrong one is how a layout ends up 66px too tall.
- **The sign-in screen is the one page without chrome.** `/login` renders bare (the root layout
  branches on it), because the side nav, the global search, the terminal drawer and the host vitals
  all need a session to have anything to say. Its layout follows the AWS console's sign-in page -
  centred mark, narrow credentials card, banner panel beside it; the banner is the plate from
  `docs/console.svg` through `LunaBanner.svelte`, and a washed copy of it is the page background. A
  console with no accounts offers the first-run form instead of a sign-in, and core refuses that path
  the moment one account exists.
- **A live console is framed on the way out and batched on the way in.** The daemon's console
  stream (`consoleFrames` in `daemon/server.ts`, local tail and follower tunnel alike) writes up to
  10 lines per SSE message, or whatever arrived within 25 ms of a frame's first line, as a JSON
  array; a reader accepts a bare string too, from a daemon on an older build. In the browser the
  lines go through `$lib/linebatch`, which hands the view one batch per animation frame, and the
  console page colourises a line once on arrival and keys its rows. A server printing thousands of
  lines a second used to be one event, one scrollback copy, one re-render and one scroll per line,
  which froze the tab (measured 2026-10-11: a 3,000 line/s flood stopped the page answering
  DevTools at all; framed and batched it holds 60 fps). Never update a streamed view per message.
- Streaming (instance console, terminal drawer, events) is **SSE only**. The terminal drawer runs
  the real compiled CLI and gets its Tab-completion and ghost text from the CLI's own `__complete`
  engine; completion logic is never reimplemented in the browser.
- Vite must run under Bun (`bunx --bun vite …`), because API routes use `Bun.spawn`/`Bun.file`. Use
  `--strictPort` so a stale server on 8330 cannot silently shadow a new one.

## Commands

```
sudo luna setup                   # install this machine: user, root, config, unit, start
luna setup --dry-run              # every change it would make, making none
luna daemon run                   # the daemon itself — everything else needs it running
luna daemon status|list|remove    # local handshake · cluster fleet · drop a registration
luna daemon show <name>           # one daemon: health, checks, per-instance memory
luna daemon upgrade [name]        # apply an upgrade: the primary's binary, else the release
luna daemon upgrade --check       # what each channel offers, applying nothing
luna daemon token                 # generate the shared cluster token
luna daemon service install       # just the unit file, for an already-configured host
luna env [--instance x|--machine y]   # variables; with --instance, what it resolves and why
luna env set NAME value [--machine m|--instance i] [--secret]
luna env inject <instance>            # rewrite its .luna-env (applies on next start)
luna env apply <instance>             # re-run plugin config templates + render managed files
luna configs [--instance x]           # managed config files: placeholders + drift state
luna configs ls|show <instance> …     # browse one level · print template or rendered file
luna configs manage|unmanage <instance> <file>
luna configs placeholder <instance> <file> NAME value [--all] [--machine m] [--secret]
luna configs render|readopt <instance> [file]
luna maps [instance]                  # web maps: provider, address, whether it survives a stop
luna accounts                     # console accounts: who may sign in to the web console
luna account show <name>          # one account: fields, identities, lockout state
luna account add <name> [--password x] [--no-password] [--must-change] [--disabled]
luna account password <name> [--reset]    # set it; --reset asks the owner for a new one
luna account enable|disable|unlock|remove <name>
luna account key <name> [label]           # mint an access key (secret shown once)
luna account link|unlink <name> …         # a Minecraft profile, or an identity id
luna account avatar <name> --file x|--minecraft|--initials|--auto   # the picture the console shows
luna account language <name> <en|vi|default>   # the console language it signs in to (a browser's pick wins)
luna sessions [--account x]               # open console sessions
luna sessions revoke <id>|--account x     # close one, or all of an account's
luna audit [--account x] [--limit n]      # the account audit trail, newest first
luna logs [--source s] [--level l] [--search x]   # this machine's console journal
luna mcp tokens                   # MCP tokens: scope, usage, expiry
luna mcp token add <name> [--groups a,b] [--allow x] [--deny y] [--instances i] [--expires-days n]
luna mcp token show|update|enable|disable|rotate|remove <name>
luna mcp calls [--token x] [--tool y] [--failed]  # the MCP call log
luna mcp audit [--token x]        # what was done to tokens and knowledge
luna mcp tools                    # the tool catalog by group
luna mcp knowledge [--kind k] [--scope console|<token>]
luna mcp knowledge show|add|edit|remove …
luna agent                        # Mèo Béo: credential, model, token, state
luna agent connect|disconnect     # paste the Claude token or API key (prompt or stdin) · forget it
luna agent set [--model m] [--effort e] [--max-turns n] [--auto-compact tokens] [--executable p] [--enable|--disable]
luna agent claude                 # the Claude Code build Mèo Béo runs, and what Anthropic offers
luna agent claude install <stable|latest|x.y.z> [--yes]   # verified download, swapped into .bin/claude
luna modpack search <query> [--loader l]        # Modrinth modpacks luna can host
luna modpack versions <slug>                      # a pack's versions, newest first
luna modpack install <name> <slug> [--version v] [--memory m] [--daemon d] [--file x.mrpack] [--test]
luna modpack update <instance> [--version v] [--force]   # move a pack instance to another version
luna version                      # build identity of the binary and of the daemon
bun run src/cli/index.ts <cmd…>   # run the CLI from source (this dir)
bun run build                     # compile the single binary → dist/luna
bun run typecheck                 # tsc --noEmit (web/ is excluded)
cd web && bun install             # needs GITHUB_PACKAGES_TOKEN=$(gh auth token): the UI kit is on
                                  #   GitHub Packages; LUNA_UI_KIT_DEV=~/luna-ui-kit serves an unreleased kit
cd web && bun run build           # production console bundle
cd web && bun run check           # svelte-check
luna web [--dev] [--host 0.0.0.0] # serve the console (default 127.0.0.1:8330; primary only)
cd web && bun run dev             # same thing directly: Vite + HMR on 8330
docker build --secret id=github_packages,env=GITHUB_PACKAGES_TOKEN -t luna .
                                  # the published image (binary + console + JRE + screen)
```

Daemon config: JSON file (`$LUNA_DAEMON_CONFIG` → `/etc/luna/daemon.json` →
`~/.config/luna/daemon.json`) with env overrides (`LUNA_MODE`, `LUNA_ROOT`, `LUNA_DAEMON_NAME`,
`LUNA_SOCKET`, `LUNA_LISTEN`, `LUNA_TOKEN`, `LUNA_PRIMARY_ADDRESS`, `LUNA_HOST`,
`LUNA_AUTO_UPGRADE` (or `autoUpgrade` in the file: `off` · `followers`, the default · `all`), plus
`LUNA_MCP_HOST_SHELL` (or `mcpHostShell` in the file, default off) to let MCP tokens with the
`host-shell` group run bash on that machine, `LUNA_WEB_DIR` for a console outside the source tree, `LUNA_CURSEFORGE_KEY` (or `curseforgeApiKey`
in the file) to unlock the CurseForge provider, and
`LUNA_RELEASE_REPO`/`LUNA_GITHUB_API`/`LUNA_GITHUB_TOKEN` for the upgrade fallback). A daemon's name
defaults to the machine's hostname (short form, lowercased); it keys `cluster.json` and decides
instance ownership, so it must be unique across the cluster. No config plus a discoverable cluster
root = primary with defaults. For dev, start one with
`LUNA_ROOT=<root> bun run src/cli/index.ts daemon run` before using the CLI or console; a
second daemon on the same host isolates itself with `LUNA_SOCKET` (that is how the follower
simulation runs on loopback).

Iterate on the console with `--dev`: Vite hot-reloads Svelte and CSS edits and restarts API routes
in place, so there is no rebuild/restart cycle. Only run `cd web && bun run build` when producing
the deployable bundle.

When bound to `0.0.0.0`, the console is reachable from the LAN at the primary machine's address on
port 8330.

`LUNA_LANG=vi` switches the CLI and the daemon to Vietnamese (`en` is the default and the fallback
for any key a locale has not translated). The console picks its own locale in the status bar and
remembers it per browser, so the two are independent.
