import * as vscode from 'vscode';
import { BridgeClient } from './bridge/client';
import { captureDebuggerLifecycle, registerCommands, type LiveBridge } from './commands';
import { executablePath, policyInput, serviceConfig } from './config';
import { MemoryService } from './service';
import { registerTools } from './tools';

let bridge: BridgeClient | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Hindsight Memory');
  // Payloads are never logged: only method names, outcomes, and timings.
  const log = (message: string): void => output.appendLine(`${new Date().toISOString()} ${message}`);

  const createBridge = (): BridgeClient =>
    new BridgeClient({
      executable: executablePath(),
      onEvent: (event) => log(`${event.method} ${event.ok ? 'ok' : `failed (${event.errorKind})`} ${event.durationMs}ms`),
    });
  bridge = createBridge();

  // Indirection so the bridge can be recreated when the executable path changes.
  const live: LiveBridge = {
    call: <T = unknown>(method: string, params?: Record<string, unknown>, options?: { signal?: AbortSignal; timeoutMs?: number }) =>
      bridge!.call<T>(method, params, options),
    ready: () => bridge!.ready(),
    hasMethod: (method: string) => bridge!.hasMethod(method),
    connect: () => bridge!.connect(),
  };
  const service = new MemoryService(live, serviceConfig);
  const commandContext = { bridge: live, service, log };

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50);
  status.command = 'hlm.showStatus';
  const refreshStatus = (): void => {
    const policy = policyInput();
    status.text = `$(database) HLM${policy.captureEnabled ? '' : ' (capture off)'}`;
    status.tooltip = 'Hindsight Local Memory: show status and active scope';
  };
  refreshStatus();
  status.show();

  context.subscriptions.push(
    output,
    status,
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('hlm.executablePath')) {
        bridge?.dispose();
        bridge = createBridge();
      }
      if (event.affectsConfiguration('hlm')) {
        refreshStatus();
      }
    }),
    vscode.workspace.onDidGrantWorkspaceTrust(refreshStatus),
    ...registerCommands(commandContext),
    ...registerTools(service, log),
    vscode.debug.onDidStartDebugSession((session) => {
      void captureDebuggerLifecycle(commandContext, 'started', session);
    }),
    vscode.debug.onDidTerminateDebugSession((session) => {
      void captureDebuggerLifecycle(commandContext, 'terminated', session);
    }),
    vscode.debug.onDidChangeActiveDebugSession((session) => {
      if (session) {
        void captureDebuggerLifecycle(commandContext, 'continued', session);
      }
    }),
    { dispose: () => bridge?.dispose() },
  );
  log('activated');
}

export function deactivate(): void {
  bridge?.dispose();
  bridge = undefined;
}
