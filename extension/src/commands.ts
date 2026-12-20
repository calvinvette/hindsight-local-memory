import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { Capabilities } from './bridge/client';
import { describeOutcome, exportAndImportChat, importChatFile, type ImportDeps, type ImportSummary } from './chatImport';
import {
  excludedPaths,
  executablePath,
  importOptions,
  memoryScopeChoice,
  policyInput,
  scopeInput,
} from './config';
import { isExcludedPath } from './exclusions';
import { checkCaptureCategory, checkWrite } from './policy';
import { resolveTargets, resolveWriteTarget, type Target } from './scope';
import type { BridgeCaller, MemoryService } from './service';

export type LiveBridge = BridgeCaller & { connect(): Promise<Capabilities> };

export interface Context {
  bridge: LiveBridge;
  service: MemoryService;
  log: (message: string) => void;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

async function guard(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    void vscode.window.showErrorMessage(`HLM: ${errorText(error)}`);
  }
}

function writeAllowed(): boolean {
  const gate = checkWrite(policyInput());
  if (!gate.ok) {
    void vscode.window.showWarningMessage(`HLM: ${gate.reason}`);
  }
  return gate.ok;
}

function categoryAllowed(category: 'editor' | 'workspace' | 'debugger'): boolean {
  const gate = checkCaptureCategory(policyInput(), category);
  if (!gate.ok) {
    void vscode.window.showWarningMessage(`HLM: ${gate.reason}`);
  }
  return gate.ok;
}

function readTarget(): Target[] {
  return resolveTargets(memoryScopeChoice(), scopeInput());
}

function workspaceId(): string {
  const folders = vscode.workspace.workspaceFolders?.map((folder) => folder.uri.toString()).join('|') ?? '';
  const workspaceFile = vscode.workspace.workspaceFile?.toString() ?? '';
  return `workspace-${createHash('sha256').update(`${workspaceFile}|${folders}`).digest('hex').slice(0, 16)}`;
}

function summaryDetail(summary: ImportSummary): string {
  const lines = [
    `${summary.new} new turn(s), ${summary.revised} revised, ${summary.unchanged} unchanged.`,
    summary.missing ? `${summary.missing} stored turn(s) are not in this export; they will be kept.` : '',
    summary.redactions ? `${summary.redactions} secret-like value(s) will be redacted.` : '',
    'The chat includes your prompts and the assistant\'s responses.',
  ];
  return lines.filter(Boolean).join('\n');
}

function importDeps(ctx: Context): ImportDeps {
  return {
    bridge: ctx.bridge,
    policy: policyInput,
    target: () => resolveWriteTarget(memoryScopeChoice(), scopeInput()),
    options: importOptions,
    makeTempDir: () => mkdtemp(join(tmpdir(), 'hlm-import-')),
    join,
    exportChat: async (path) => {
      await vscode.commands.executeCommand('workbench.action.chat.export', vscode.Uri.file(path));
    },
    copyFile,
    exists: async (path) => {
      try {
        return (await stat(path)).isFile();
      } catch {
        return false;
      }
    },
    removeDir: (path) => rm(path, { recursive: true, force: true }),
    confirm: async (summary) => {
      const choice = await vscode.window.showWarningMessage('Import this chat into HLM memory?', { modal: true, detail: summaryDetail(summary) }, 'Import');
      return choice === 'Import';
    },
  };
}

async function showStatus(ctx: Context): Promise<void> {
  const lines: string[] = [];
  try {
    const caps = await ctx.bridge.connect();
    lines.push(`HLM ${caps.package_version} (bridge ${caps.bridge_version})`, `Executable: ${executablePath()}`);
    for (const target of readTarget()) {
      const config = await ctx.bridge.call<{ db_path: string; memory_scope: string; db_permissions: { mode: string; private: boolean } | null }>(
        'memory.config',
        target.params,
      );
      const warn = config.db_permissions && !config.db_permissions.private ? ` WARNING: mode ${config.db_permissions.mode} is readable by other users` : '';
      lines.push(`${target.scope}: ${config.db_path}${warn}`);
    }
  } catch (error) {
    lines.push(`HLM is not available: ${errorText(error)}`);
  }
  const policy = policyInput();
  lines.push(
    `Capture: ${policy.captureEnabled ? 'on' : 'off'} | Editor: ${policy.editorCaptureEnabled ? 'on' : 'off'} | Workspace: ${policy.workspaceCaptureEnabled ? 'on' : 'off'} | Debugger: ${policy.debuggerCaptureEnabled ? 'on' : 'off'} | Chat import: ${policy.chatImportEnabled ? 'on' : 'off'} | Workspace trusted: ${policy.workspaceTrusted}`,
    `Policy-disabled features: ${policy.disabledFeatures.join(', ') || 'none'}`,
  );
  ctx.log(lines.join('\n'));
  void vscode.window.showInformationMessage(lines.join(' · '), { modal: false });
}

async function search(ctx: Context): Promise<void> {
  const query = await vscode.window.showInputBox({ prompt: 'Search HLM memory', ignoreFocusOut: true });
  if (!query?.trim()) {
    return;
  }
  const { hits } = await ctx.service.search(query);
  if (hits.length === 0) {
    void vscode.window.showInformationMessage('HLM: no matching memory.');
    return;
  }
  const picked = await vscode.window.showQuickPick(
    hits.map((hit) => ({
      label: hit.title || hit.source_uri || hit.doc_id,
      description: `${hit.scope}${hit.created_at ? ` · ${hit.created_at.slice(0, 10)}` : ''}`,
      detail: hit.text.replace(/\s+/g, ' ').slice(0, 200),
      hit,
    })),
    { placeHolder: 'Select a result to open it', matchOnDetail: true },
  );
  if (picked) {
    const doc = await vscode.workspace.openTextDocument({ content: picked.hit.text, language: 'markdown' });
    await vscode.window.showTextDocument(doc, { preview: true });
  }
}

async function saveSelection(ctx: Context): Promise<void> {
  if (!categoryAllowed('editor')) {
    return;
  }
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.selection.isEmpty) {
    void vscode.window.showInformationMessage('HLM: select the text to save first.');
    return;
  }
  const uri = editor.document.uri;
  if (uri.scheme !== 'file') {
    void vscode.window.showInformationMessage('HLM: only saved local files can be captured.');
    return;
  }
  if (isExcludedPath(uri.fsPath, excludedPaths())) {
    void vscode.window.showWarningMessage('HLM: this file matches an excluded path and was not captured.');
    return;
  }
  const raw = editor.document.getText(editor.selection).slice(0, 100_000);
  const redacted = await ctx.service.redact(raw);
  const detail = `${redacted.text.length} characters from ${vscode.workspace.asRelativePath(uri)}${redacted.redactions ? `; ${redacted.redactions} secret-like value(s) redacted` : ''}.\n\n${redacted.text.slice(0, 500)}`;
  const choice = await vscode.window.showWarningMessage('Save this selection to HLM memory?', { modal: true, detail }, 'Save');
  if (choice !== 'Save') {
    return;
  }
  const target = resolveWriteTarget(memoryScopeChoice(), scopeInput());
  const sel = editor.selection;
  const range = {
    start_line: sel.start.line,
    start_character: sel.start.character,
    end_line: sel.end.line,
    end_character: sel.end.character,
  };
  const captureId = `editor-${createHash('sha256').update(`${uri.toString()}|${JSON.stringify(range)}|${redacted.text}`).digest('hex').slice(0, 32)}`;
  const result = await ctx.bridge.call<{ capture: { capture_id: string } }>('memory.capture_editor_state', {
    capture_id: captureId,
    captured_at: new Date().toISOString(),
    language_id: editor.document.languageId,
    document_uri: uri.toString().slice(0, 4096),
    workspace_id: workspaceId(),
    selection_range: range,
    selected_text: redacted.text,
    ...target.params,
  });
  void vscode.window.showInformationMessage(`HLM: saved to ${target.scope} memory (${result.capture.capture_id}).`);
}

  async function captureEditorContext(ctx: Context): Promise<void> {
    if (!categoryAllowed('editor')) {
      return;
    }
    if (!ctx.bridge.hasMethod('memory.capture_editor_state')) {
      void vscode.window.showWarningMessage('HLM: the installed bridge does not support editor snapshots.');
      return;
    }
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      void vscode.window.showInformationMessage('HLM: open an editor before capturing context.');
      return;
    }
    const uri = editor.document.uri;
    if (uri.scheme !== 'file') {
      void vscode.window.showInformationMessage('HLM: only saved local files can be captured.');
      return;
    }
    if (isExcludedPath(uri.fsPath, excludedPaths())) {
      void vscode.window.showWarningMessage('HLM: this file matches an excluded path and was not captured.');
      return;
    }
    const selection = editor.selection;
    const selectedText = selection.isEmpty ? undefined : await ctx.service.redact(editor.document.getText(selection).slice(0, 100_000));
    const range = {
      start_line: selection.start.line,
      start_character: selection.start.character,
      end_line: selection.end.line,
      end_character: selection.end.character,
    };
    const detail = [
      `File: ${vscode.workspace.asRelativePath(uri)}`,
      `Language: ${editor.document.languageId}`,
      `Selection: ${selection.isEmpty ? 'none' : `${selectedText?.text.length ?? 0} characters after redaction`}`,
      'No other file contents will be captured.',
    ].join('\n');
    const choice = await vscode.window.showWarningMessage('Capture this editor context?', { modal: true, detail }, 'Capture');
    if (choice !== 'Capture') {
      return;
    }
    const target = resolveWriteTarget(memoryScopeChoice(), scopeInput());
    const captureId = `editor-${createHash('sha256').update(`${uri.toString()}|${JSON.stringify(range)}|${selectedText?.text ?? ''}`).digest('hex').slice(0, 32)}`;
    const result = await ctx.bridge.call<{ capture: { capture_id: string } }>('memory.capture_editor_state', {
      capture_id: captureId,
      captured_at: new Date().toISOString(),
      language_id: editor.document.languageId,
      document_uri: uri.toString().slice(0, 4096),
      workspace_id: workspaceId(),
      selection_range: range,
      selected_text: selectedText?.text,
      ...target.params,
    });
    void vscode.window.showInformationMessage(`HLM: captured editor context in ${target.scope} memory (${result.capture.capture_id}).`);
  }

  async function captureWorkspace(ctx: Context): Promise<void> {
    if (!categoryAllowed('workspace')) {
      return;
    }
    if (!ctx.bridge.hasMethod('memory.capture_workspace_state')) {
      void vscode.window.showWarningMessage('HLM: the installed bridge does not support workspace snapshots.');
      return;
    }
    const folders = (vscode.workspace.workspaceFolders ?? []).map((folder) => ({
      name: folder.name.slice(0, 500),
      uri: folder.uri.toString().slice(0, 4096),
    }));
    const languageIds = [...new Set(vscode.window.visibleTextEditors.map((editor) => editor.document.languageId))].slice(0, 100);
    const workspaceFile = vscode.workspace.workspaceFile?.toString().slice(0, 4096);
    const detail = [
      `${folders.length} workspace folder(s)`,
      `Languages: ${languageIds.join(', ') || 'none'}`,
      `Workspace trust: ${vscode.workspace.isTrusted ? 'trusted' : 'untrusted'}`,
      'No file contents, settings values, environment values, or credentials will be captured.',
    ].join('\n');
    const choice = await vscode.window.showWarningMessage('Capture this workspace metadata?', { modal: true, detail }, 'Capture');
    if (choice !== 'Capture') {
      return;
    }
    const target = resolveWriteTarget(memoryScopeChoice(), scopeInput());
    const captureId = `workspace-${createHash('sha256').update(`${workspaceId()}|${JSON.stringify(folders)}|${JSON.stringify(languageIds)}|${workspaceFile ?? ''}`).digest('hex').slice(0, 32)}`;
    const result = await ctx.bridge.call<{ capture: { capture_id: string } }>('memory.capture_workspace_state', {
      capture_id: captureId,
      captured_at: new Date().toISOString(),
      workspace_id: workspaceId(),
      trusted: vscode.workspace.isTrusted,
      folders,
      workspace_file: workspaceFile,
      language_ids: languageIds,
      ...target.params,
    });
    void vscode.window.showInformationMessage(`HLM: captured workspace metadata in ${target.scope} memory (${result.capture.capture_id}).`);
  }

  type DebugCaptureState = 'started' | 'continued' | 'stopped' | 'terminated' | 'exception' | 'unknown';

  async function debugFrames(session: vscode.DebugSession): Promise<Array<{ name: string; source_uri?: string; line?: number; column?: number }>> {
    try {
      // The adapter's stackTrace request returns locations only; never request scopes or evaluate expressions.
      const response = await session.customRequest('stackTrace', { threadId: 1, startFrame: 0, levels: 100 });
      const frames = (response as { body?: { stackFrames?: Array<{ name?: string; line?: number; column?: number; source?: { path?: string; name?: string } }> } }).body?.stackFrames ?? [];
      return frames.slice(0, 100).flatMap((frame) => {
        if (!frame.name) {
          return [];
        }
        return [{
          name: frame.name.slice(0, 500),
          ...(frame.source?.path ? { source_uri: vscode.Uri.file(frame.source.path).toString().slice(0, 4096) } : {}),
          ...(typeof frame.line === 'number' && frame.line > 0 ? { line: frame.line - 1 } : {}),
          ...(typeof frame.column === 'number' && frame.column > 0 ? { column: frame.column - 1 } : {}),
        }];
      });
    } catch {
      return [];
    }
  }

  export async function captureDebuggerLifecycle(
    ctx: Context,
    state: DebugCaptureState,
    session: vscode.DebugSession,
    reason?: string,
    notify = false,
  ): Promise<void> {
    if (!checkCaptureCategory(policyInput(), 'debugger').ok || !ctx.bridge.hasMethod('memory.capture_debugger_state')) {
      return;
    }
    const stackFrames = await debugFrames(session);
    const target = resolveWriteTarget(memoryScopeChoice(), scopeInput());
    const capturedAt = new Date().toISOString();
    const captureId = `debugger-${createHash('sha256').update(`${session.id}|${state}|${reason ?? ''}|${JSON.stringify(stackFrames)}`).digest('hex').slice(0, 32)}`;
    const result = await ctx.bridge.call<{ capture: { capture_id: string } }>('memory.capture_debugger_state', {
      capture_id: captureId,
      captured_at: capturedAt,
      debug_type: session.type.slice(0, 200),
      state,
      session_name: session.name.slice(0, 500),
      reason: reason?.slice(0, 1000),
      workspace_id: workspaceId(),
      session_id: session.id.slice(0, 200),
      stack_frames: stackFrames,
      ...target.params,
    });
    if (notify) {
      void vscode.window.showInformationMessage(`HLM: captured debugger metadata in ${target.scope} memory (${result.capture.capture_id}).`);
    }
  }

  async function captureDebugSnapshot(ctx: Context): Promise<void> {
    if (!categoryAllowed('debugger')) {
      return;
    }
    const session = vscode.debug.activeDebugSession;
    if (!session) {
      void vscode.window.showInformationMessage('HLM: no active debug session.');
      return;
    }
    const choice = await vscode.window.showWarningMessage(
      'Capture this debug snapshot?',
      {
        modal: true,
        detail: `Session: ${session.name}\nType: ${session.type}\nOnly session metadata and bounded stack-frame locations are included. Variable values, expressions, source excerpts, and debug-console text are never captured.`,
      },
      'Capture',
    );
    if (choice === 'Capture') {
      await captureDebuggerLifecycle(ctx, 'stopped', session, 'manual snapshot', true);
    }
  }

async function captureText(ctx: Context): Promise<void> {
  if (!writeAllowed()) {
    return;
  }
  const text = await vscode.window.showInputBox({ prompt: 'Text to save to HLM memory', ignoreFocusOut: true });
  if (!text?.trim()) {
    return;
  }
  const redacted = await ctx.service.redact(text);
  const choice = await vscode.window.showWarningMessage(
    'Save this note to HLM memory?',
    { modal: true, detail: `${redacted.redactions ? `${redacted.redactions} secret-like value(s) redacted.\n\n` : ''}${redacted.text.slice(0, 500)}` },
    'Save',
  );
  if (choice === 'Save') {
    const saved = await ctx.service.remember(text, { sourceUri: 'vscode://hlm/manual' });
    void vscode.window.showInformationMessage(`HLM: saved to ${saved.target.scope} memory.`);
  }
}

async function chooseTarget(): Promise<Target | undefined> {
  const targets = readTarget();
  if (targets.length === 1) {
    return targets[0];
  }
  const picked = await vscode.window.showQuickPick(targets.map((t) => ({ label: t.scope, target: t })), { placeHolder: 'Which memory?' });
  return picked?.target;
}

async function showConversations(ctx: Context, remove: boolean): Promise<void> {
  const target = await chooseTarget();
  if (!target) {
    return;
  }
  const { conversations } = await ctx.bridge.call<{ conversations: { conversation_id: string; label: string | null; turns: number; last_imported_at: string | null }[] }>(
    'memory.list_chat_conversations',
    target.params,
  );
  if (conversations.length === 0) {
    void vscode.window.showInformationMessage('HLM: no imported conversations.');
    return;
  }
  const picked = await vscode.window.showQuickPick(
    conversations.map((c) => ({ label: c.label || c.conversation_id, description: `${c.turns} turn(s)`, detail: c.last_imported_at ?? '', id: c.conversation_id })),
    { placeHolder: remove ? 'Select a conversation to delete' : 'Imported conversations' },
  );
  if (!picked || !remove) {
    return;
  }
  const confirm = await vscode.window.showWarningMessage('Delete this imported conversation?', { modal: true, detail: 'Its turns are removed from search and the local sync log.' }, 'Delete');
  if (confirm === 'Delete') {
    await ctx.bridge.call('memory.delete_chat_conversation', { conversation_id: picked.id, reason: 'deleted from VS Code', ...target.params });
    void vscode.window.showInformationMessage('HLM: conversation deleted.');
  }
}

async function showCaptures(ctx: Context, remove: boolean): Promise<void> {
  const target = await chooseTarget();
  if (!target) {
    return;
  }
  const { captures } = await ctx.bridge.call<{ captures: { capture_id: string; capture_type: string; captured_at: string; content: string | null }[] }>(
    'memory.list_captures',
    { limit: 50, max_chars: 200, ...target.params },
  );
  if (captures.length === 0) {
    void vscode.window.showInformationMessage('HLM: no captures.');
    return;
  }
  const picked = await vscode.window.showQuickPick(
    captures.map((c) => ({ label: c.capture_id, description: `${c.capture_type} · ${c.captured_at.slice(0, 19)}`, detail: (c.content ?? '').replace(/\s+/g, ' ').slice(0, 160), id: c.capture_id })),
    { placeHolder: remove ? 'Select a capture to delete' : 'Recent captures', matchOnDetail: true },
  );
  if (!picked || !remove) {
    return;
  }
  const confirm = await vscode.window.showWarningMessage('Delete this capture?', { modal: true, detail: picked.id }, 'Delete');
  if (confirm === 'Delete') {
    await ctx.bridge.call('memory.delete_capture', { capture_id: picked.id, reason: 'deleted from VS Code', ...target.params });
    void vscode.window.showInformationMessage('HLM: capture deleted.');
  }
}

async function runImport(ctx: Context, run: () => ReturnType<typeof exportAndImportChat>): Promise<void> {
  const outcome = await run();
  const message = describeOutcome(outcome);
  ctx.log(`chat import: ${outcome.status}`);
  if (outcome.status === 'blocked' || outcome.status === 'no-export') {
    void vscode.window.showWarningMessage(`HLM: ${message}`);
  } else {
    void vscode.window.showInformationMessage(`HLM: ${message}`);
  }
}

export function registerCommands(ctx: Context): vscode.Disposable[] {
  const register = (id: string, handler: () => Promise<void>): vscode.Disposable =>
    vscode.commands.registerCommand(id, () => guard(handler));
  return [
    register('hlm.showStatus', () => showStatus(ctx)),
    register('hlm.search', () => search(ctx)),
    register('hlm.saveSelection', () => saveSelection(ctx)),
    register('hlm.captureEditorContext', () => captureEditorContext(ctx)),
    register('hlm.captureWorkspace', () => captureWorkspace(ctx)),
    register('hlm.captureDebugSnapshot', () => captureDebugSnapshot(ctx)),
    register('hlm.captureText', () => captureText(ctx)),
    register('hlm.exportAndImportChat', () => runImport(ctx, () => exportAndImportChat(importDeps(ctx)))),
    register('hlm.importChatFile', async () => {
      const picked = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Chat export': ['json'] }, openLabel: 'Import' });
      if (picked?.[0]) {
        await runImport(ctx, () => importChatFile(importDeps(ctx), picked[0]!.fsPath));
      }
    }),
    register('hlm.showConversations', () => showConversations(ctx, false)),
    register('hlm.deleteConversation', () => showConversations(ctx, true)),
    register('hlm.showCaptures', () => showCaptures(ctx, false)),
    register('hlm.deleteCapture', () => showCaptures(ctx, true)),
    register('hlm.toggleCapture', async () => {
      const config = vscode.workspace.getConfiguration('hlm');
      const next = !config.get<boolean>('capture.enabled', false);
      await config.update('capture.enabled', next, vscode.ConfigurationTarget.Global);
      void vscode.window.showInformationMessage(`HLM: capture ${next ? 'resumed' : 'paused'}.`);
    }),
  ];
}
