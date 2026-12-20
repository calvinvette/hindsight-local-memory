import * as vscode from 'vscode';
import type { ImportOptions } from './chatImport';
import type { PolicyInput } from './policy';
import type { ScopeChoice, ScopeInput } from './scope';
import type { ServiceConfig } from './service';

function cfg(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration('hlm');
}

export function currentProjectRoot(): string | undefined {
  const active = vscode.window.activeTextEditor?.document.uri;
  const folder = (active && vscode.workspace.getWorkspaceFolder(active)) ?? vscode.workspace.workspaceFolders?.[0];
  return folder?.uri.scheme === 'file' ? folder.uri.fsPath : undefined;
}

export function scopeInput(): ScopeInput {
  const databasePath = cfg().get<string>('databasePath')?.trim();
  return { databasePath: databasePath || undefined, projectRoot: currentProjectRoot() };
}

export function executablePath(): string {
  return cfg().get<string>('executablePath')?.trim() || 'agent-mem';
}

export function serviceConfig(): ServiceConfig {
  const c = cfg();
  return {
    scope: c.get<ScopeChoice>('memoryScope', 'project'),
    scopeInput: scopeInput(),
    topK: c.get<number>('search.topK', 5),
    maxCharacters: c.get<number>('search.maxCharacters', 1200),
    redact: c.get<boolean>('redaction.enabled', true),
  };
}

export function policyInput(): PolicyInput {
  const c = cfg();
  return {
    disabledFeatures: c.get<string[]>('policy.disabledFeatures', []),
    captureEnabled: c.get<boolean>('capture.enabled', false),
    chatImportEnabled: c.get<boolean>('chatImport.enabled', false),
    workspaceTrusted: vscode.workspace.isTrusted,
    editorCaptureEnabled: c.get<boolean>('capture.editor.enabled', true),
    workspaceCaptureEnabled: c.get<boolean>('capture.workspace.enabled', false),
    debuggerCaptureEnabled: c.get<boolean>('capture.debugger.enabled', false),
  };
}

export function importOptions(): ImportOptions {
  const c = cfg();
  return {
    includeReasoning: c.get<boolean>('chatImport.includeReasoning', false),
    includeToolCalls: c.get<boolean>('chatImport.includeToolCalls', true),
    redact: c.get<boolean>('redaction.enabled', true),
    previewBeforeImport: c.get<boolean>('chatImport.previewBeforeImport', true),
  };
}

export function excludedPaths(): string[] {
  return cfg().get<string[]>('capture.excludedPaths', []);
}

export function requireSearchConfirmation(): boolean {
  return cfg().get<boolean>('search.requireConfirmation', false);
}

export function memoryScopeChoice(): ScopeChoice {
  return cfg().get<ScopeChoice>('memoryScope', 'project');
}
