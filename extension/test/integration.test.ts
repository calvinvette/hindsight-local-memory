import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { BridgeClient } from '../src/bridge/client';
import { exportAndImportChat, type ImportDeps } from '../src/chatImport';
import { MemoryService } from '../src/service';

// Runs against the real Python bridge when the repo virtualenv exists; skipped otherwise.
const executable = resolve(__dirname, '../../../.venv/bin/agent-mem');
const available = existsSync(executable);

const exportFixture = {
  requesterUsername: 'u',
  responderUsername: 'copilot',
  initialLocation: 'panel',
  requests: [
    {
      requestId: 'request_integration_1',
      message: { text: 'How do I rotate the zebrafish cache key?', parts: [] },
      response: [{ value: 'Run the rotation job and update the alias.' }],
      timestamp: 1_700_000_000_000,
    },
  ],
};

test('real bridge: remember, search, redact, and import a chat export', { skip: !available }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hlm-ext-it-'));
  const bridge = new BridgeClient({ executable, defaultTimeoutMs: 20_000 });
  try {
    const db = join(dir, 'memory.db');
    const service = new MemoryService(bridge, () => ({ scope: 'project', scopeInput: { databasePath: db }, topK: 5, maxCharacters: 1000, redact: true }));

    const caps = await bridge.connect();
    assert.ok(caps.methods.includes('memory.redact'));
    assert.ok(caps.methods.includes('memory.import_chat_export'));

    const saved = await service.remember('The quokka scheduler uses api_key=sk-abcdefghijklmnopqrstuvwxyz123456 for retries.');
    assert.ok(saved.redactions >= 1);

    const { hits } = await service.search('quokka scheduler (retries)');
    assert.equal(hits.length, 1);
    assert.ok(!hits[0]!.text.includes('sk-abcdefghijklmnopqrstuvwxyz123456'));
    assert.ok(hits[0]!.source_uri?.startsWith('vscode://hlm/'));

    const file = join(dir, 'chat-export.json');
    writeFileSync(file, JSON.stringify(exportFixture));
    const deps: ImportDeps = {
      bridge,
      policy: () => ({
        disabledFeatures: [],
        captureEnabled: true,
        chatImportEnabled: true,
        workspaceTrusted: true,
        editorCaptureEnabled: true,
        workspaceCaptureEnabled: true,
        debuggerCaptureEnabled: true,
      }),
      target: () => ({ scope: 'project', params: { db_path: db } }),
      options: () => ({ includeReasoning: false, includeToolCalls: true, redact: true, previewBeforeImport: true }),
      makeTempDir: async () => dir,
      join,
      exportChat: async () => {},
      copyFile: async () => {},
      exists: async () => true,
      removeDir: async () => {},
      confirm: async () => true,
    };
    // The importer only accepts files in the system temp dir; `dir` is under it.
    const first = await exportAndImportChat(deps);
    assert.equal(first.status, 'imported');
    const second = await exportAndImportChat(deps);
    assert.equal(second.status, 'nothing-new');

    const chat = await service.search('zebrafish rotation');
    assert.ok(chat.hits.length >= 1);
  } finally {
    bridge.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
