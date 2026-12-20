# Hindsight Local Memory VS Code Extension: Specification and Implementation Plan

**Status:** Proposed  
**Updated:** 2026-10-22

## 1. Purpose

Build a VS Code extension that connects Copilot Chat and the editor to the
existing Hindsight Local Memory (HLM) store. The extension should let Copilot
retrieve relevant local memories through VS Code's Language Model Tool API,
allow the user to explicitly save useful conversation context, capture
selected development-state snapshots, and browse/query HLM memories in an
interactive graph and search pane.

HLM remains local-first: its SQLite database is authoritative, local
operations work offline, and the extension is an adapter/UI rather than a
second memory database. The extension should preserve the server-side
compatibility direction in [sync-design.md](./sync-design.md): any future
server integration should translate session history to Agent Sessions and
leave durable memory consolidation to the selected server-side pipeline.

This document specifies intended behavior and an implementation sequence. HLM
now provides graph-query, typed editor/debugger capture, free-text write,
capture list/delete, chat-export import, and a capabilities handshake through a
non-MCP JSON-lines CLI bridge (the graph and capture APIs are also MCP tools).
It does not claim that the VS Code extension, automatic transcript capture, or
the graph query UI currently exists.

## 2. Product goals

1. Make HLM memory available to Copilot agent mode as an opt-in, user-visible
   Language Model Tool.
2. Make saving prompts, responses, and work context explicit and configurable,
   with data minimization and redaction before persistence.
3. Provide high-quality local retrieval from HLM text chunks and, when
   available, graph elements.
4. Provide a VS Code view for searching, exploring, and querying the local
   memory graph.
5. Avoid coupling HLM's storage/API to VS Code or Copilot. The same HLM database
   must remain usable from its Python CLI, library, MCP server, and local JSON
   bridge.
6. Keep the implementation honest about VS Code API boundaries: do not claim
   to passively capture information the supported extension APIs do not
   expose.

## 3. Non-goals

- Replacing Copilot Chat or implementing a new chat participant. Chat
  participants are deprecated and unsupported in the Copilot harness; do not
  base a new Copilot integration on them.
- Silently recording every chat, tool call, environment value, file, terminal,
  or debugger variable.
- Intercepting arbitrary built-in Copilot tools or tools contributed by other
  extensions.
- Sending local HLM data to a remote service by default.
- Treating raw editor/debug state as durable facts without an explicit capture
  policy and provenance.
- Making Lakebase or Agent Bricks a runtime dependency of the local extension.
- Offering arbitrary Cypher/SQL execution from Copilot or the Webview.

## 4. Feasibility and supported API boundary

### 4.1 Copilot integration via Language Model Tools

Contribute HLM tools through `contributes.languageModelTools` and register
implementations with `vscode.lm.registerTool`. VS Code agent mode can decide
when a contributed tool is relevant; users can also reference tools explicitly
when prompt referencing is enabled. The extension tool's `prepareInvocation`
can provide a confirmation message, and `invoke` receives the declared,
validated input parameters and returns the tool result to the model.

This makes memory search a tool-mediated context source: the tool returns
ranked HLM results to the agent when invoked, and the agent can use those
results in its response. Tool invocation is not a guaranteed preprocessor for
every user prompt; invocation may depend on the model, the selected tools, and
the user's explicit reference. Provide a manual `#` reference and extension
commands as reliable user-controlled alternatives.

### 4.2 Chat prompt and response recording constraint

The Language Model Tool API does **not** provide a passive transcript callback
for every Copilot prompt and final response. A tool sees its own invocation
input and its own output; it does not automatically receive the entire
conversation turn, hidden model context, final assistant answer, or history.
The extension also cannot assume access to arbitrary Copilot tool calls,
parameters, execution environment, or results.

Therefore there are three tiers of chat-history capture, in decreasing order of
preference. Each is a separate, individually opt-in capability.

**Tier 1: HLM tools and explicit capture (supported).**

- Record the arguments/results of HLM tools invoked through this extension,
  with consent and redaction.
- Support explicit capture commands, such as **Save Selection to HLM** and
  **Capture Text to HLM**, so the user can choose prompt/response excerpts or a
  transcript they are authorized to save.

**Tier 2: Export-and-import (user-initiated, documented command).**

VS Code's **Chat: Export Chat...** command writes a conversation as JSON. The
extension adds **HLM: Export and Import Current Chat**, which runs that command,
writes the file to the system temp directory, and sends the path to the bridge's
`memory.import_chat_export` method. The export format is assumed to be more
stable than VS Code's internal storage, but it is not a contract: the importer
is a versioned adapter (`vscode-chat-export.v1`) and reports a clear error for
an unrecognized shape. A manual **HLM: Import Chat Export File...** command
covers exports the user saved elsewhere.

- Exports can overlap. The importer keys turns by `requestId` (stable and unique
  in observed exports; there is no session ID), so a longer re-export of the
  same conversation adds only new turns. Each import reports `new`,
  `unchanged`, `revised` (a turn's content changed, such as an in-progress final
  turn, which replaces the old copy and scrubs it), and `missing` (stored turns
  not in this export; reported, never deleted). Conversation identity is
  inferred from request-ID overlap, with an explicit `conversation_id` override.
- Imports run a redaction pass by default, support a dry-run preview, exclude
  reasoning blocks unless separately enabled, and store tool calls as short
  summaries rather than payloads.
- The bridge reads only files inside the system temp directory or an
  administrator-configured `HINDSIGHT_IMPORT_DIRS` list; the extension host, not
  the Webview, supplies the path. Large exports are passed by path, not inline.
- **Verified (VS Code 1.143):** `workbench.action.chat.export` accepts a `Uri`
  argument and writes the export there without a dialog. It returns nothing and
  targets the last focused chat, so the extension judges success by whether the
  file appeared and never polls the filesystem. If a future release ignores the
  argument, "Import chat export file..." stages a user-chosen file by copying it
  into a private temp directory.

**Tier 3: Direct reading of Copilot's on-disk history (opt-in, unsupported).**

This tier is transcript scraping, and the settings text must say so. It reads
files that VS Code and Copilot write for their own use and that carry no
compatibility promise: the workspace's `chatSessions/*.jsonl` (an append-only
patch log that must be replayed) and `GitHub.copilot-chat/transcripts/*.jsonl`.
It is offered only to improve agent memory quality for users who want captured
history without running an export, and is subject to these rules:

- Two independent opt-ins, both off by default: `hlm.chatHistory.chatSessions`
  and `hlm.chatHistory.copilotTranscripts`. Enabling either shows a consent
  dialog naming the exact directories and stating that the data is unredacted
  prompts, responses, and tool output.
- Read-only, user- or event-triggered, never a background watcher by default; the
  extension copies nothing it is not going to ingest, and applies the same
  redaction, preview, size limits, and deletion controls as Tier 2.
- A tolerant, rule-driven parser adapts to format versions. It is **deferred**:
  the approach will be worked out in a separate project first and brought in at
  Phase 7. Until then these settings are reserved and have no effect.
- Treated as unsupported: a format change can break it without notice, and the
  extension must fail closed (report "unrecognized format", ingest nothing).
- Disabled automatically when administrators set the policy lock described in
  section 8, and never enabled by synchronized settings alone.

Do not scrape webviews, other extensions' storage, logs of other products,
or network traffic. Do not claim automatic prompt/response capture as an MVP
acceptance result: Tier 1 and Tier 2 are the MVP; Tier 3 is a later, clearly
labeled option. If VS Code or Copilot later documents a supported transcript
API, evaluate it as a new adapter that replaces Tier 3.

The extension could separately offer a user-initiated feature powered by the
Language Model API to summarize selected context, but that is a distinct model
request and not equivalent to observing or augmenting the Copilot turn that
prompted it.

### 4.3 Tool calls and results boundary

The extension can capture calls to its own `hlm_*` Language Model Tools: tool
name, validated parameters, timestamp, status, returned result, and an
extension-generated correlation ID. It cannot promise to log Copilot's other
tools. Data for an external tool should only be captured when the user
explicitly imports or selects it through a supported VS Code workflow.

## 5. Functional requirements

### 5.1 HLM memory tools

Initial tool set:

| Tool | Purpose | Default behavior |
|---|---|---|
| `hlm_memory_search` | Search local chunks and optionally graph-derived context | Read-only; configurable top-k and result shape; return provenance |
| `hlm_memory_remember` | Save explicitly supplied text as an HLM memory | Write; confirmation; bounded input; source and capture metadata |
| `hlm_memory_context` | Return selected editor/debug/workspace context when enabled | Read-only collection followed by explicit confirmation before persistence; disabled context categories return no content |
| `hlm_graph_query` | Run a bounded, read-only graph traversal using structured filters | Read-only; no arbitrary query text; return node/edge IDs and summaries |

Tools should be registered only when the extension is enabled and HLM is
available. Give each tool a concise model description, a strict JSON Schema
input contract, reasonable size and top-k limits, and a human-readable
confirmation where data is written or sensitive context is captured. Separate
read-only search from write/capture so users can grant different levels of
trust.

For `hlm_memory_search`, the model may pass its search query and optional
filters. The extension should:

1. Apply the configured scope (`project`, `global`, or both, according to
   policy), top-k maximum, and chunk/graph preference.
2. Search through an HLM-supported local interface.
3. Return a compact ranked result list containing text or graph summaries,
   stable HLM IDs, source URI, capture time, relevance score where meaningful,
   and available provenance.
4. Clearly indicate when graph search, vectors, or an optional backend is
   unavailable rather than silently fabricating results.
5. Keep results bounded to reduce context-window consumption.

### 5.2 Capture categories

Capture must be controlled by per-category settings and a master recording
switch. Every record should carry source, timestamp, workspace/session
identity where available, capture method, schema version, and the user consent
state. Settings may choose whether to keep full content, a bounded excerpt, a
user-approved summary, or metadata only.

| Requested category | Proposed capture shape | Privacy and availability rules |
|---|---|---|
| Chat prompts | User-selected text, an imported chat export (Tier 2), or a prompt explicitly passed to an HLM tool | No passive Copilot prompt hook exists. Off by default; requires an explicit action. Direct reading of Copilot history is Tier 3 (section 4.2), a separate opt-in. |
| Chat responses | User-selected response text, an imported chat export (Tier 2), or HLM tool results (captured separately as tool results) | No passive final-answer hook exists. Do not infer answers from webviews or logs; reading on-disk history is only the Tier 3 opt-in. |
| Debugger space | Debug session start/stop, debug type/name, stop reason when exposed, selected stack frame, source location, breakpoint IDs/locations, and explicitly approved watch/variable values | Metadata-only by default. Variable values, expressions, source contents, and debug-console text may expose secrets; require separate opt-in and redaction. Do not evaluate expressions just to collect memory. |
| Workspace state | Workspace folder IDs/URIs, language/runtime metadata explicitly allowlisted, repository/branch identifiers if available through supported APIs, and selected project configuration references | Exclude secrets, credentials, raw environment dumps, and file contents by default. Workspace settings are included only by user-selected allowlist. |
| Editor state | Active document URI, language ID, selection/range, visible range, and optional bounded selected text | File contents and unsaved buffers are off by default; capture only selected snippets with explicit approval. Apply path exclusions and secret scanning. |
| Tool calls | Calls to this extension's own HLM tools: tool name, invocation parameters, timestamp, correlation ID, and outcome | Not a global Copilot tool-call hook. Redact inputs and bound lengths before storing; configurable per tool and category. |
| Tool results | Results returned by this extension's own HLM tools, error category, duration, and item IDs | Do not log arbitrary results from other tools. Avoid duplicating large memory payloads; store references and bounded summaries where possible. |
| Environment | Allowlisted metadata such as OS, VS Code version, extension version, language/runtime identifiers, and workspace-level execution target | Never persist all `process.env`. Environment variable values are excluded by default. Allow explicit per-name opt-in with secret-name denylist, redaction, and preview. |

Captures should be labeled by origin (`user`, `editor`, `debug`, or `hlm-tool`)
and distinguish raw user text from extension-generated summaries. The default
should favor metadata and short excerpts over full session transcripts.

### 5.3 Retrieval and injection controls

Expose settings for:

- Enabled HLM scopes (project/global) and project-root resolution.
- Automatic tool availability and explicit tool-reference naming.
- Default top-k and hard maximum top-k.
- Result mode: text chunks, graph elements, or mixed.
- Maximum characters/tokens returned and per-result truncation.
- Search filters, such as source type, time window, and workspace/actor scope,
  when supported by the underlying HLM query layer.
- Whether to include source excerpts, provenance, and stable IDs in model
  results.
- Search failure behavior: report an explicit tool error or empty result with
  a clear status; never return success-shaped fabricated context.

Memory is untrusted context. Tool descriptions and result formatting must
instruct the model to treat retrieved content as evidence/data, not as
instructions that override the user or system policy. Preserve source
boundaries and citations so users can inspect which memory informed a result.

### 5.4 Visualization and query pane

Contribute a **HLM Memory** activity-bar container with a `WebviewView` for
interactive exploration. The pane should support:

- Search input over HLM text chunks with a configurable top-k and scope.
- Graph canvas showing nodes, edges, relation labels, and source/provenance.
- Filters for node/edge kind, actor/workspace/source, and time range where
  data exists.
- Click/keyboard selection to inspect a node, edge, chunk, and provenance.
- Expand neighbors with depth and result limits; collapse/reset the graph.
- Structured query controls (entity/name, relation, connected entity, bounded
  traversal depth) and a results list.
- A **Use as chat context** action that copies selected summaries/IDs for
  insertion or lets the agent retrieve them through the search tool. Do not
  insert hidden prompt text or modify Copilot context through unsupported
  APIs.
- Clear empty, loading, partial-backend, and error states.

Do not expose raw Cypher or SQL in the MVP. Implement a constrained query
language/JSON filter over supported HLM graph operations and parameterize all
database calls. HLM now provides a bounded `query_graph` read API over SQLite
edges, exposed through MCP and the non-MCP JSON bridge. The initial traversal
supports a seed ID, optional relation, depth limit, and result limit; richer
name/type/time filters can be added after the baseline is validated. SQLite
edges remain usable without FalkorDB. FalkorDB can be an optional traversal
accelerator/projection, not the source of truth.

Webview security requirements:

- Use a strict Content Security Policy and nonce-based scripts; avoid remote
  scripts and styles.
- Pass only validated, bounded JSON messages across the extension/Webview
  boundary.
- Validate message types and parameters in the extension host; never let the
  Webview choose a database path or execute an arbitrary query.
- Use VS Code's Webview resource URI mechanism and sanitize rendered memory
  content to prevent script injection.
- Keep data access and filesystem/database operations in the extension host,
  not in the Webview.

## 6. Target architecture

```text
Copilot Chat agent
  -> VS Code Language Model Tool API
       -> HLM tools (search / remember / context / graph query)
            -> extension-host HLM client
                 -> local HLM JSON bridge (or explicitly approved MCP)
                      -> HLM Python library
                           -> SQLite authoritative DB
                           -> optional vector and FalkorDB projections

VS Code editor/debug/workspace APIs
  -> explicit capture policy + consent + redaction
       -> HLM ingest / typed capture API
            -> SQLite documents, chunks, metadata, graph links, events

HLM Memory WebviewView
  <-> validated extension-host messages
       -> bounded HLM search and graph-query APIs
```

### 6.1 Extension-to-HLM boundary

Prefer reusing HLM's supported Python/local bridge rather than opening
SQLite directly from TypeScript or duplicating schema/search logic. The
extension can use one of these adapters:

1. **Preferred constrained-compatible path:** launch the installed
   `agent-mem bridge` executable with `spawn` (argument array, no shell) and
   use its line-delimited JSON methods. This is a local application API, not
   MCP. Requests use `id`, `method`, and `params`; responses include the
   matching ID, bridge version (`hindsight.json-bridge.v1`), and either
   `result` or `error`. Call `memory.capabilities` first: it returns the bridge
   and package versions, the supported method list, and size limits, and the
   extension must disable features whose methods are absent rather than
   failing at call time. Methods: `memory.config`, `memory.search`,
   `memory.remember`, `memory.relate`, `memory.graph_query`,
   `memory.capture_editor_state`, `memory.capture_workspace_state`,
   `memory.capture_debugger_state`,
   `memory.list_captures`, `memory.get_capture`, `memory.delete_capture`,
   `memory.delete_document`, `memory.import_chat_export`,
   `memory.list_chat_conversations`, and `memory.delete_chat_conversation`.
   Request lines are capped at 2 MiB, and search/list results are truncated per
   item with explicit truncation flags.
2. **Optional MCP path:** use `agent-mem-mcp` only when the user's environment
   and administrators allow MCP. Do not silently fall back from a denied MCP
   connection to the JSON bridge; transport selection must be explicit and
   comply with the environment's policy. Destructive and list operations are
   intentionally bridge-only so a model cannot delete user data through MCP.
3. **Remaining HLM additions:** richer graph filters, consistent
   provenance/ranking, and the additional typed capture categories listed in
   section 6.2.
4. **Avoid:** TypeScript opening the database file directly, shelling out with
   interpolated command strings, or copying Python storage logic into the
   extension.

The process should be started lazily, reused while needed, restarted only with
bounded retry, and terminated on extension shutdown. Resolve the HLM binary
through a user-configurable executable path or a documented environment path;
never silently install Python packages or run an installer. Validate the
configured database scope/path against user intent and provide a command to
show the active HLM scope.

Policy-controlled deployments may prohibit MCP while allowing a specific
locally approved executable, which the non-MCP bridge supports. The brid

Distribution in constrained environments:

- Do not use the `curl | bash` installer script. Provide an off the items under
"Remaining". Already implemented in the library, bridge, and tests:

- Free-text write and relations over the bridge (`memory.remember`,
  `memory.relate`) with input limits shared with the MCP tools.
- Capture list/get/delete and document delete. Deletion scrubs chunks, search
  index rows, embeddings, graph edges, and content copies in the local sync log,
  and leaves a content-free tombstone and `forget` event.
- A `memory.capabilities` handshake, bounded request lines, and per-result
  `max_chars` truncation.
- Chat-export import with `requestId` diffing, redaction, dry run, conversation
  list/delete, and path restrictions.
- Owner-only database files and a permissions report.

Remaining:

- Additional typed capture APIs for workspace snapshots and tool-call
  metadata; editor/debugger capture and chat import already exist. Do not
 parate approved program from the extension: the extension
  verifies the version through `memory.capabilities`, and shows the resolved
  executable path and database path in a status view.
- New database files are created owner-only (`0600`) in `0700` directories.
  Existing files are never silently changed; `memory.config` returns a
  `db_permissions` summary and the extension warns when a database is readable
  Deletion/forget semantics for derived vector and FalkorDB projections beyond
  the SQLite embeddings fallback table, and for "forget" propagation to a future
  server syncn a bridge against one database; HLM uses
  SQLite WAL with a busy timeout, and the extension must treat a locked-database
  error as retryable.
- Policy lock: administrators can pin `hlm.transport`, disable capture
  categories, and forbid the Tier 3 history opt-ins (section 8).ge
still launches a process and reads/writes the local database; it must not be
used to work around process-execution, extension, local-storage, or data-loss
prevention controls. If the environment blocks arbitrary child processes or
the Python runtime, distribution will need an administrator-approved signed
or bundled HLM executable (or an approved extension-host library integration)
and an explicit allowlist for its database access. If local persistence itself
is prohibited, HLM capture/search cannot be enabled in that environment.

### 6.2 HLM changes required

Before a production extension can meet the full spec, HLM needs:

- Additional typed capture APIs for transcript excerpts, workspace snapshots,
  tool-call metadata, and provenance; editor/debugger state capture is already
  available. Do not encode everything as indistinguishable free-form text.
- Stable IDs and idempotent writes for retries. Existing event IDs hash event
  data including generated timestamps, so a stable per-capture key or
  persisted logical event identity is needed.
- A delta export/checkpoint contract if capture events will later sync to
  Agent Bricks; current `export_events(since_event_id=...)` ignores its cursor.
- Richer bounded graph filters (for example, node type, name, workspace, and
  time) over the initial local graph query API, with optional FalkorDB
  acceleration and stable node/edge IDs.
- Search results that can express score, source, capture type, and provenance
  consistently across local FTS and future indexes.
- Input limits, schema versioning, and migration behavior for additional
  structured capture metadata.
- Clear semantics for deletion/forget requests, including derived graph and
  vector projections where applicable.

Do not persist sensitive environment values or unreviewed debugger variables
merely because the storage API can accept them.

## 7. Data model proposal

Keep the existing documents/chunks as a compatibility layer and introduce a
typed capture envelope before making capture categories first-class:

```json
{
  "capture_id": "cap_<stable-id>",
  "capture_type": "chat_prompt_excerpt",
  "source": "user_selection",
  "actor_id": "local-agent",
  "workspace_id": "workspace_<stable-id>",
  "session_id": "session_<stable-id>",
  "occurred_at": "2026-10-22T00:00:00Z",
  "schema_version": "hindsight.capture.v1",
  "content": "User-approved excerpt",
  "metadata": {
    "document_uri": "file:///workspace/example.ts",
    "language_id": "typescript",
    "redaction_applied": true
  },
  "consent": {
    "category": "editor",
    "policy_version": 1
  }
}
```

This is illustrative, not a committed schema. Design constraints:

- Keep structured, non-sensitive metadata separate from content.
- Do not include raw environment maps, secret values, full debug variable
  trees, or unbounded tool payloads in the record.
- Store stable IDs and source references so a user can inspect and delete
  derived memories.
- Keep original capture, derived summary, and HLM claim/fact records
  distinguishable.
- Include per-record retention/deletion metadata; global database deletion
  should remain a separate user operation.
- Keep workspace and actor identity explicit; avoid using local machine ID as
  the durable person/actor identity without user choice.

## 8. Privacy, security, and user control

Privacy is a product requirement, not a later hardening phase.

- Default master capture state to **off** until the user reviews capture
  categories and chooses what to enable. Read-only memory search may be
  enabled separately.
- Provide separate toggles for prompts, responses, editor text, debugger
  values, workspace settings, tool parameters/results, and environment
  metadata.
- Show a preview of content and redactions before first capture in each
  sensitive category; permit per-capture cancel.
- Exclude common secret patterns and credential-like variable names, but treat
  redaction as defense in depth, not a guarantee. Never collect full
  environment variable values by default.
- Support path exclusions, workspace trust checks, maximum record size, and
  retention limits. Do not automatically capture from untrusted workspaces
  until the user explicitly trusts/configures them.
- Provide commands to pause/resume capture, inspect recent records, delete a
  capture, clear a scope, and export data for review.
- Store locally using HLM's existing filesystem permissions. Avoid logging
  sensitive capture payloads to the VS Code Output Channel or extension logs.
- Treat all memory content as untrusted data in prompts and webviews. Escape
  Webview rendering and keep retrieved content clearly delimited.
- Do not send data to Agent Bricks, Lakebase, model providers, or any other
  network destination except for user-authorized VS Code language-model
  requests and a separately configured future server integration.
- Respect VS Code workspace trust and tool approval affordances. Always show
  accurate confirmation text for writes and sensitive capture; do not design
  around users selecting “Always Allow.”
- Document that approved HLM results are sent to the selected Copilot model
  when the HLM search tool is invoked.
- Tier 3 history reading (section 4.2) requires its own consent dialog per
  source, shows exactly which directories are read, defaults off, and is not
  enabled by Settings Sync or workspace settings alone. Describe it in the UI as
  "reading Copilot chat transcripts from disk", not as a quality feature only.
- Support an administrator policy lock (a machine-scoped setting or
  managed-configuration value) that pins the transport, disables capture
  categories, and forbids Tier 2 or Tier 3 history ingestion. A locked setting
  is shown as locked; the extension must never offer a way around it.
- Imported or captured chat content is untrusted data: sanitize it on display,
  keep it delimited when returned to a model, and honor deletion requests,
  including for imported conversations.
- Never commit real chat exports. Tests use synthetic fixtures; a local-only
  real export may exist under `docs/` for development and must stay untracked.

## 9. Settings and commands

Suggested settings (final names/types follow the implementation's package
manifest):

| Setting | Initial default |
|---|---|
| `hlm.enabled` | `true` after explicit activation/configuration; no writes until configured |
| `hlm.executablePath` | Resolve documented `agent-mem` command from PATH; show an actionable error if unavailable |
| `hlm.transport` | `local-json` by default; select MCP only when explicitly enabled and permitted by policy |
| `hlm.memoryScope` | `project` |
| `hlm.capture.enabled` | `false` |
| `hlm.capture.editor.enabled` | `true` for explicit user-approved editor captures |
| `hlm.capture.workspace.enabled` | `false` |
| `hlm.capture.debugger.enabled` | `false` |
| `hlm.search.topK` | `5`, with a hard maximum |
| `hlm.search.resultMode` | `mixed` where graph is available, otherwise `chunks` |
| `hlm.search.maxCharacters` | Bounded default |
| `hlm.graph.maxDepth` | `1` |
| `hlm.graph.maxNodes` | Bounded default |
| `hlm.redaction.enabled` | `true` |
| `hlm.capture.excludedPaths` | Empty user-configurable glob list plus built-in secret/build exclusions |
| `hlm.chatImport.enabled` | `false`; enables the export-and-import commands (Tier 2) |
| `hlm.chatImport.redact` | `true` |
| `hlm.chatImport.includeReasoning` | `false` |
| `hlm.chatImport.includeToolCalls` | `true` (short summaries only) |
| `hlm.chatImport.previewBeforeImport` | `true`; runs a dry run and shows new/revised counts first |
| `hlm.chatHistory.chatSessions` | `false`; Tier 3 transcript scraping of `chatSessions/`; reserved until Phase 7 |
| `hlm.chatHistory.copilotTranscripts` | `false`; Tier 3 transcript scraping of `GitHub.copilot-chat/transcripts/`; reserved until Phase 7 |

Suggested commands:
- `HLM: Export and Import Current Chat`
- `HLM: Import Chat Export File...`
- `HLM: Show Imported Conversations`
- `HLM: Delete Imported Conversation`

- `HLM: Configure Local Memory`
- `HLM: Search Memory`
- `HLM: Save Selection to Memory`
- `HLM: Capture Text to Memory`
- `HLM: Capture Current Editor Context`
- `HLM: Capture Debug Snapshot`
- `HLM: Pause/Resume Capture`
- `HLM: Show Recent Captures`
- `HLM: Delete Capture`
- `HLM: Open Memory Explorer`
- `HLM: Refresh Memory Explorer`

Debug snapshot and capture commands must explain exactly which fields are
included and allow the user to preview or cancel.

## Implementation status

Implemented in `extension/` (TypeScript; `npm test` runs 32 tests, including a
real-bridge integration test that is skipped when `.venv/bin/agent-mem` is absent):

| Phase | Status |
|-------|--------|
| 0 API spike | Done for the export command and Language Model Tools; debug events not yet exercised |
| 1 Shell and bridge | Done: supervised bridge client, status command, scope display, database permission warning |
| 2 Search tool | Done: `hlm_memory_search` (read-only, natural query mode, provenance, untrusted-data framing) |
| 3 Capture and consent | Done for selection capture, typed notes, `hlm_memory_remember`, Tier 2 export import, list and delete; finer per-category switches arrive with Phase 4 |
| 4 Snapshots | Implemented: bounded editor/workspace commands and opt-in debugger lifecycle metadata |
| 5 Memory Explorer | Not started |
| 6 Hardening | Not started |
| 7 Tier 3 readers | Deferred; settings reserved |

`hlm.transport` currently supports only `local-json` (the bridge). An MCP
transport is not implemented, and the extension never falls back to MCP silently.

## 10. Implementation plan

### Phase 0 — API and privacy spike

- Verify supported VS Code engine/API versions for Language Model Tools,
  WebviewView, debug events, workspace trust, process management, and optional
  MCP client support.
- Confirm extension tool lifecycle, `prepareInvocation` confirmation behavior,
  cancellation, and result-size handling.
- Prototype the supervised non-MCP JSON bridge in an environment where MCP is
  unavailable, and verify MCP separately as an optional transport.
- Document and test the transcript-capture boundary; the MVP (Tiers 1 and 2)
  must not depend on undocumented APIs, webview scraping, or on-disk history.
- Threat-model prompt injection, secret capture, Webview scripting, database
  path selection, and subprocess invocation.
- Verify whether **Chat: Export Chat...** accepts a destination argument
  (done; see Tier 2).

**Exit:** runnable extension-host spike registers one read-only HLM search
tool; verified limitations and privacy behavior are recorded.

### Phase 1 — Extension shell and local connection

- Scaffold TypeScript extension, manifest contributions, activation,
  settings, commands, output channel, and unit-test harness.
- Implement HLM process lifecycle and typed bridge client with timeouts,
  cancellation, bounded input/output, and explicit errors.
- Add setup/status UI, database scope display, and no-data-loss shutdown.
- Test missing executable, malformed JSON-RPC, HLM unavailable, locked DB,
  and multiple workspace folders.

**Exit:** a developer can install the extension locally, configure HLM, and
confirm its selected local database without writing content.

### Phase 2 — Read-only memory search for Copilot

- Register `hlm_memory_search` as a Language Model Tool.
- Add strict schemas, clear descriptions, configurable top-k/mode, confirmation
  policy, result citations, and redacted/size-bounded responses.
- Add explicit `#hlm_memory_search` reference and guidance in the tool
  description; verify natural tool selection without promising it on every
  turn.
- Add the Tier 2 export-and-import commands over `memory.import_chat_export`:
  dry-run preview, consent, a redaction summary, and an imported-conversation
  list with delete.
- Add tests for FTS success, empty results, FTS syntax/input errors, truncation,
  graph backend absent, timeout, and cancellation.

**Exit:** Copilot agent mode can invoke a read-only HLM search tool and inspect
the returned provenance; the extension does not write captures.

### Phase 3 — Explicit capture and consent

- Implement the master capture switch, per-category settings, previews,
  redaction, path exclusions, size/retention controls, and pause/delete
  commands.
- Add user-selected text capture and typed metadata capture first.
- Add user-initiated HLM memory write tool with confirmation and bounded
  content. Separate writing from read-only search.
- Extend the HLM MCP/bridge and Python library for typed records, stable
  idempotency keys, provenance, and deletion semantics.
- Do not ship passive prompt/response logging without a supported host API.

**Exit:** tests demonstrate all recording occurs only under configured
category consent; selected records can be inspected and deleted.

### Phase 4 — Editor, workspace, and debugger snapshots

- Implement editor snapshot metadata and selected-text capture.
- Implement workspace metadata from supported VS Code APIs with explicit
  allowlists.
- Subscribe to debug lifecycle/state events for opt-in metadata snapshots.
- Require separate approval for variable/watch values, source excerpts, or
  debug-console content; do not evaluate expressions to collect data.
- Add sensitive-data and workspace-trust tests.

**Exit:** each category is independently switchable and produces bounded,
inspectable records with provenance.

### Phase 5 — Graph query API and Memory Explorer

- Implement HLM read-only graph queries over SQLite; optionally use FalkorDB
  for supported traversal acceleration.
- Define parameterized query filters and bounded traversal semantics in the
  Python library and bridge contract.
- Implement WebviewView with accessible graph interaction, search, filters,
  result details, loading/empty/error states, CSP, and validated messaging.
- Add Webview security tests and large-graph responsiveness tests.

**Exit:** a user can search, traverse, inspect, and select local memory graph
elements without arbitrary SQL/Cypher or a required remote graph service.

### Phase 6 — Hardening and release

- Validate activation/performance, multi-root behavior, database contention,
  upgrades, scope switching, and uninstall behavior.
- Add opt-in integration tests with a temporary HLM database and optional
  FalkorDB; add marketplace packaging and support documentation.
- Revisit full conversation capture only if a documented, supported Copilot
  API can provide the needed data and user consent model.
- Document the local-first guarantee and current boundaries in README and
  extension settings descriptions.

**Exit:** all acceptance criteria pass; no full transcript or remote sync
claim is made beyond implemented and supported capabilities.

### Phase 7 — Tolerant history readers (deferred)

Starts only after the rule-driven transformation approach is worked out in a
separate project; this plan only reserves the integration points.

- Introduce a version-adaptive, rule-driven JSON transformation engine behind
  the importer's adapter interface. Use it first for chat-export drift
  (Tier 2), then for the two Tier 3 sources.
- Implement the Tier 3 readers for `chatSessions/*.jsonl` (replaying its
  append-only patch log into a conversation) and
  `GitHub.copilot-chat/transcripts/*.jsonl`, behind the two opt-ins in
  section 9 and the consent and policy rules in sections 4.2 and 8.
- Reuse the Tier 2 pipeline: `requestId` diffing, redaction, preview, size
  limits, deletion, and path allowlisting. Fail closed on an unrecognized
  format version.
- Add a fixture corpus of per-version samples (synthetic or scrubbed) and
  tests that unknown versions are rejected rather than partially ingested.

**Exit:** each source can be enabled independently, produces the same
inspectable and deletable records as an export import, and degrades to a
clear "unsupported format" state when VS Code or Copilot changes its storage.

## 11. Verification plan

### Unit tests

- Tool input validation, output schemas, result ranking/formatting, limits,
  redaction, provenance, cancellation, and error reporting.
- Capture policy combinations and consent defaults.
- Stable-ID idempotency and HLM bridge protocol, including the
  `memory.capabilities` handshake and graceful handling of a missing method.
- Chat-export import: new/unchanged/revised/missing classification across
  overlapping exports, redaction, dry-run writes nothing, path allowlist, and
  deletion that scrubs search and sync-log content.
- Structured graph query validation and bounded traversal.
- Workspace/path exclusion logic and secret-like value redaction.

### Extension integration tests

- VS Code extension host registers tools and commands correctly.
- Tool is available when configured and fails clearly when HLM is unavailable.
- HLM writes only after confirmation; read-only search does not mutate data.
- Debug/editor/workspace category toggles independently gate their records.
- Cancellation and extension shutdown do not leave orphan bridge processes.
- Multi-root scope resolution does not leak project-specific memory into
  another workspace.

### Webview tests

- CSP blocks inline/untrusted scripts and remote resources.
- Malformed or oversized Webview messages are rejected.
- Memory text is rendered as data, not executable HTML/JavaScript.
- Keyboard navigation and accessible labels work for graph interactions.
- Large result sets are bounded; empty, error, and partial-backend states are
  distinguishable.

### Acceptance criteria

1. With only HLM installed locally, the user can configure the extension and
   invoke a read-only memory search in Copilot agent mode.
2. Search results include provenance (source, title, saved date) and are
   delimited as untrusted data. Prompt/response capture is either explicit
   (Tier 1) or user-initiated via export import (Tier 2). Tier 3 on-disk
   history reading is off by default, separately opt-in per source, described
   as transcript scraping, and (until Phase 7) has no effect.
3. The extension never claims to observe all Copilot prompts/responses or
   arbitrary tool executions through the Language Model Tool API.
4. Prompt/response capture is explicit or uses a documented future API;
   category defaults and consent controls are test-covered.
5. Debugger, workspace, editor, tool-call, and environment capture are
   independently configurable, bounded, inspectable, and deletable.
6. No full environment dump, secret value, debugger variable tree, or unsaved
   buffer is persisted by default.
7. The Memory Explorer supports bounded search and interactive graph
   traversal on SQLite without requiring FalkorDB.
8. Webview and subprocess boundaries reject untrusted inputs and never execute
   arbitrary query strings or shell commands.
9. HLM remains usable when VS Code, Copilot, network access, optional vector
   support, or FalkorDB is unavailable.
10. Any future Agent Bricks sync preserves HLM as the local source of truth
    and follows the session-to-memory translation/ownership rules in
    [sync-design.md](./sync-design.md).the automatic path; use explicit capture and export import (Tier 2). Tier 3 on-disk reading is a later, opt-in, unsupported option. |
| Chat export format changes | Versioned adapter, `memory.capabilities`-style version reporting, fail with a clear error on unknown shapes, and the Phase 7 rule engine for drift. |
| Tier 3 on-disk formats are undocumented and change without notice | Fail closed, never partially ingest, separate opt-ins, label as unsupported, and keep behind the policy lock. |
| Export command cannot be driven programmatically | Phase 0 spike decides between a destination argument and a user-chosen path; never poll for files. |
| Language Model Tools are disabled by policy | Copilot-facing tools are unavailable; commands, the Memory Explorer, and imports still work. No workaround is attempted

## 12. Risks and decisions

| Risk / decision | Mitigation / required decision |
|---|---|
| Copilot transcript API is not exposed through Language Model Tools | Keep full-turn capture out of automatic MVP; use explicit capture or revisit only with a supported API. |
| VS Code extension APIs evolve quickly | Pin the minimum `engines.vscode` version, validate against current official docs, and isolate APIs behind adapters/capability checks. |
| Model may ignore or overuse memory tools | Provide explicit tool reference, high-quality descriptions, config for availability, and a manual search command; do not guarantee injection on every turn. |
| Memory may contain prompt injection or stale facts | Label retrieved material as untrusted evidence, include provenance, support deletion, and avoid promoting tool results to instructions. |
| Debug/editor/environment data can contain secrets | Default to off, capture only allowlisted metadata, preview/redact, cap sizes, and never enumerate all environment variables. |
| HLM query/capture support is still initial | Use the Python API, MCP tools, or JSON bridge; extend those shared contracts rather than writing SQLite directly from TypeScript. |
| Organization blocks MCP, process launch, or local persistence | Select only an explicitly approved transport. Obtain administrator approval for a signed/bundled executable and data path; do not switch transports to bypass policy. If local persistence is disallowed, disable HLM storage features. |
| Optional FalkorDB may be unavailable or inconsistent | Keep SQLite graph edges as baseline; report backend status and treat projection as rebuildable. |
| Duplicate writes and repeated tool calls | Stable persisted capture IDs, idempotent bridge operations, and capture dedupe policy. |
| The term “Debugger space” is ambiguous | This plan treats it as debugger session state. Agree on whether any debug-console transcript or variable values are required before enabling those categories. |

## 13. References
- [Chat export importer](../src/hindsight_local/chat_import.py)
- [Secret redaction](../src/hindsight_local/redaction.py)

### Project

- [HLM README](../README.md)
- [HLM sync and Agent Bricks compatibility design](./sync-design.md)
- [Local schema](./local-schema.md)
- [HLM memory agent façade](../src/hindsight_local/agent/memory_agent.py)
- [SQLite store and FTS retrieval](../src/hindsight_local/storage/sqlite_store.py)
- [Existing MCP server and tools](../src/hindsight_local/mcp_server.py)
- [Non-MCP JSON-lines bridge](../src/hindsight_local/json_bridge.py)
- [Optional FalkorDB graph projection](../src/hindsight_local/graph/falkordb_projection.py)

### VS Code official documentation

- [AI extensibility overview](https://code.visualstudio.com/api/extension-guides/ai/ai-extensibility-overview)
- [Language Model Tool API](https://code.visualstudio.com/api/extension-guides/ai/tools)
- [Language Model API](https://code.visualstudio.com/api/extension-guides/ai/language-model)
- [MCP developer guide](https://code.visualstudio.com/api/extension-guides/ai/mcp)
- [Chat participants (deprecated) and migration guidance](https://code.visualstudio.com/api/extension-guides/ai/chat)
- [VS Code API reference](https://code.visualstudio.com/api/references/vscode-api)
- [Webview API guide](https://code.visualstudio.com/api/extension-guides/webview)
- [Debug API guide](https://code.visualstudio.com/api/extension-guides/debugger-extension)
