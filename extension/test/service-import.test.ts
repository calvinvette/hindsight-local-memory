import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeOutcome, exportAndImportChat, importChatFile, type ImportDeps, type ImportSummary } from '../src/chatImport';
import { MemoryService, type BridgeCaller } from '../src/service';

type Call = { method: string; params: Record<string, unknown> };

function fakeBridge(responses: Record<string, (params: Record<string, unknown>) => unknown>, methods: string[] = Object.keys(responses)) {
  const calls: Call[] = [];
  const bridge: BridgeCaller = {
    async call<T>(method: string, params: Record<string, unknown> = {}) {
      calls.push({ method, params });
      const handler = responses[method];
      if (!handler) {
        throw new Error(`unexpected ${method}`);
      }
      return handler(params) as T;
    },
    async ready() {},
    hasMethod: (method) => methods.includes(method),
  };
  return { bridge, calls };
}

const summary = (over: Partial<ImportSummary> = {}): ImportSummary => ({ turns_total: 3, new: 3, unchanged: 0, revised: 0, missing: 0, redactions: 0, warnings: [], ...over });

test('service: searches project and global with natural mode and merges results', async () => {
  const { bridge, calls } = fakeBridge({
    'memory.search': (params) => ({
      hits: [{ chunk_id: params.memory_scope === 'project' ? 'p' : 'g', doc_id: 'd', text: 't', score: params.memory_scope === 'project' ? -1 : -2 }],
    }),
  });
  const service = new MemoryService(bridge, () => ({ scope: 'both', scopeInput: { projectRoot: '/p' }, topK: 5, maxCharacters: 1000, redact: true }));
  const { hits } = await service.search('foo(');
  assert.deepEqual(hits.map((h) => `${h.scope}:${h.chunk_id}`), ['global:g', 'project:p']);
  assert.ok(calls.every((c) => c.params.query_mode === 'natural'));
});

test('service: remember redacts first and sends only the redacted text', async () => {
  const { bridge, calls } = fakeBridge({
    'memory.redact': () => ({ text: 'token=[REDACTED]', redactions: 1 }),
    'memory.remember': () => ({ doc_id: 'doc1' }),
  });
  const service = new MemoryService(bridge, () => ({ scope: 'global', scopeInput: {}, topK: 5, maxCharacters: 1000, redact: true }));
  const saved = await service.remember('token=abc');
  assert.equal(saved.redactions, 1);
  assert.equal(calls.find((c) => c.method === 'memory.remember')!.params.text, 'token=[REDACTED]');
});

function importDeps(over: Partial<ImportDeps> & { bridge: BridgeCaller }) {
  const removed: string[] = [];
  const deps: ImportDeps = {
    policy: () => ({
      disabledFeatures: [],
      captureEnabled: true,
      chatImportEnabled: true,
      workspaceTrusted: true,
      editorCaptureEnabled: true,
      workspaceCaptureEnabled: true,
      debuggerCaptureEnabled: true,
    }),
    target: () => ({ scope: 'project', params: { memory_scope: 'project', project_root: '/p' } }),
    options: () => ({ includeReasoning: false, includeToolCalls: true, redact: true, previewBeforeImport: true }),
    makeTempDir: async () => '/tmp/hlm-test',
    join: (...parts) => parts.join('/'),
    exportChat: async () => {},
    copyFile: async () => {},
    exists: async () => true,
    removeDir: async (path) => {
      removed.push(path);
    },
    confirm: async () => true,
    ...over,
  };
  return { deps, removed };
}

const importResponses = (dry: ImportSummary, real: ImportSummary = dry) => ({
  'memory.import_chat_export': (params: Record<string, unknown>) => (params.dry_run ? dry : real),
});

test('chat import: blocked by policy before touching the filesystem or bridge', async () => {
  const { bridge, calls } = fakeBridge(importResponses(summary()));
  let exported = false;
  const { deps } = importDeps({
    bridge,
    policy: () => ({
      disabledFeatures: ['chatImport'],
      captureEnabled: true,
      chatImportEnabled: true,
      workspaceTrusted: true,
      editorCaptureEnabled: true,
      workspaceCaptureEnabled: true,
      debuggerCaptureEnabled: true,
    }),
    exportChat: async () => {
      exported = true;
    },
  });
  const outcome = await exportAndImportChat(deps);
  assert.equal(outcome.status, 'blocked');
  assert.equal(exported, false);
  assert.equal(calls.length, 0);
});

test('chat import: reports no-export when the command wrote nothing, and cleans up', async () => {
  const { bridge } = fakeBridge(importResponses(summary()));
  const { deps, removed } = importDeps({ bridge, exists: async () => false });
  assert.equal((await exportAndImportChat(deps)).status, 'no-export');
  assert.deepEqual(removed, ['/tmp/hlm-test']);
});

test('chat import: dry run, confirm, then real import', async () => {
  const { bridge, calls } = fakeBridge(importResponses(summary(), summary({ new: 3 })));
  const { deps, removed } = importDeps({ bridge });
  const outcome = await exportAndImportChat(deps);
  assert.equal(outcome.status, 'imported');
  assert.deepEqual(calls.filter((c) => c.method === 'memory.import_chat_export').map((c) => c.params.dry_run), [true, false]);
  assert.equal(calls[calls.length - 1]!.params.project_root, '/p');
  assert.deepEqual(removed, ['/tmp/hlm-test']);
});

test('chat import: cancelling at the preview stores nothing', async () => {
  const { bridge, calls } = fakeBridge(importResponses(summary()));
  const { deps } = importDeps({ bridge, confirm: async () => false });
  assert.equal((await exportAndImportChat(deps)).status, 'cancelled');
  assert.ok(calls.every((c) => c.params.dry_run === true));
});

test('chat import: nothing new skips the confirmation and the real import', async () => {
  const { bridge, calls } = fakeBridge(importResponses(summary({ new: 0, unchanged: 3 })));
  const { deps } = importDeps({
    bridge,
    confirm: async () => {
      throw new Error('should not prompt');
    },
  });
  assert.equal((await exportAndImportChat(deps)).status, 'nothing-new');
  assert.equal(calls.length, 1);
});

test('chat import: an old HLM without the method is reported, not silently ignored', async () => {
  const { bridge } = fakeBridge(importResponses(summary()), ['memory.search']);
  const { deps } = importDeps({ bridge });
  const outcome = await exportAndImportChat(deps);
  assert.equal(outcome.status, 'blocked');
});

test('chat import: temp directory is removed even when the bridge fails', async () => {
  const { bridge } = fakeBridge({
    'memory.import_chat_export': () => {
      throw new Error('bridge down');
    },
  });
  const { deps, removed } = importDeps({ bridge });
  await assert.rejects(exportAndImportChat(deps), /bridge down/);
  assert.deepEqual(removed, ['/tmp/hlm-test']);
});

test('chat import: a chosen file is staged by copy rather than read in place', async () => {
  const { bridge, calls } = fakeBridge(importResponses(summary(), summary()));
  const copies: string[][] = [];
  const { deps } = importDeps({ bridge, copyFile: async (from, to) => void copies.push([from, to]) });
  await importChatFile(deps, '/Users/me/export.json');
  assert.deepEqual(copies, [['/Users/me/export.json', '/tmp/hlm-test/chat-export.json']]);
  assert.equal(calls[0]!.params.path, '/tmp/hlm-test/chat-export.json');
});

test('chat import: outcomes are described for the user', () => {
  assert.match(describeOutcome({ status: 'imported', summary: summary({ new: 2, unchanged: 1, redactions: 1 }) }), /Imported 2 new.*1 redactions/);
  assert.match(describeOutcome({ status: 'nothing-new', summary: summary() }), /up to date/);
});
