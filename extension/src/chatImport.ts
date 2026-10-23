import { checkChatImport, type PolicyInput } from './policy';
import type { BridgeCaller } from './service';
import type { Target } from './scope';

export interface ImportOptions {
  includeReasoning: boolean;
  includeToolCalls: boolean;
  redact: boolean;
  previewBeforeImport: boolean;
}

export interface ImportSummary {
  conversation_id?: string;
  turns_total: number;
  new: number;
  unchanged: number;
  revised: number;
  missing: number;
  redactions: number;
  warnings: string[];
  import_id?: string;
}

export interface ImportDeps {
  bridge: BridgeCaller;
  policy: () => PolicyInput;
  target: () => Target;
  options: () => ImportOptions;
  /** Creates a private temp directory and returns its path. */
  makeTempDir: () => Promise<string>;
  join: (...parts: string[]) => string;
  /** Runs VS Code's export command, writing to the given path. */
  exportChat: (path: string) => Promise<void>;
  copyFile: (from: string, to: string) => Promise<void>;
  exists: (path: string) => Promise<boolean>;
  removeDir: (path: string) => Promise<void>;
  confirm: (summary: ImportSummary) => Promise<boolean>;
}

export type ImportOutcome =
  | { status: 'imported'; summary: ImportSummary }
  | { status: 'nothing-new'; summary: ImportSummary }
  | { status: 'cancelled'; summary?: ImportSummary }
  | { status: 'blocked'; reason: string }
  | { status: 'no-export'; reason: string };

const EXPORT_NAME = 'chat-export.json';

function importParams(deps: ImportDeps, path: string, dryRun: boolean): Record<string, unknown> {
  const options = deps.options();
  return {
    path,
    dry_run: dryRun,
    include_thinking: options.includeReasoning,
    include_tool_calls: options.includeToolCalls,
    redact: options.redact,
    ...deps.target().params,
  };
}

async function importPath(deps: ImportDeps, path: string): Promise<ImportOutcome> {
  await deps.bridge.ready();
  if (!deps.bridge.hasMethod('memory.import_chat_export')) {
    return { status: 'blocked', reason: 'The installed HLM is too old to import chats. Update HLM.' };
  }
  const options = deps.options();
  const dry = await deps.bridge.call<ImportSummary>('memory.import_chat_export', importParams(deps, path, true), { timeoutMs: 120_000 });
  if (dry.new === 0 && dry.revised === 0) {
    return { status: 'nothing-new', summary: dry };
  }
  if (options.previewBeforeImport && !(await deps.confirm(dry))) {
    return { status: 'cancelled', summary: dry };
  }
  const done = await deps.bridge.call<ImportSummary>('memory.import_chat_export', importParams(deps, path, false), { timeoutMs: 120_000 });
  return { status: 'imported', summary: done };
}

async function withTempDir<T>(deps: ImportDeps, run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await deps.makeTempDir();
  try {
    return await run(dir);
  } finally {
    await deps.removeDir(dir).catch(() => undefined);
  }
}

/**
 * Run "Chat: Export Chat..." into a private temp directory, then import the result.
 * The export command exports the last focused chat and returns nothing, so success
 * is judged by the file appearing.
 */
export async function exportAndImportChat(deps: ImportDeps): Promise<ImportOutcome> {
  const gate = checkChatImport(deps.policy());
  if (!gate.ok) {
    return { status: 'blocked', reason: gate.reason };
  }
  return withTempDir(deps, async (dir) => {
    const path = deps.join(dir, EXPORT_NAME);
    await deps.exportChat(path);
    if (!(await deps.exists(path))) {
      return {
        status: 'no-export',
        reason: 'No chat was exported. Focus the chat you want to save, then run the command again.',
      } satisfies ImportOutcome;
    }
    return importPath(deps, path);
  });
}

/** Import a user-chosen export file by staging a private copy in the approved temp directory. */
export async function importChatFile(deps: ImportDeps, sourcePath: string): Promise<ImportOutcome> {
  const gate = checkChatImport(deps.policy());
  if (!gate.ok) {
    return { status: 'blocked', reason: gate.reason };
  }
  return withTempDir(deps, async (dir) => {
    const staged = deps.join(dir, EXPORT_NAME);
    await deps.copyFile(sourcePath, staged);
    return importPath(deps, staged);
  });
}

export function describeOutcome(outcome: ImportOutcome): string {
  switch (outcome.status) {
    case 'imported': {
      const s = outcome.summary;
      const extra = [s.revised ? `${s.revised} revised` : '', s.missing ? `${s.missing} not in this export` : '', s.redactions ? `${s.redactions} redactions` : '']
        .filter(Boolean)
        .join(', ');
      return `Imported ${s.new} new turn(s); ${s.unchanged} unchanged${extra ? `; ${extra}` : ''}.`;
    }
    case 'nothing-new':
      return 'This chat is already up to date in memory; nothing new to import.';
    case 'cancelled':
      return 'Import cancelled; nothing was saved.';
    case 'blocked':
    case 'no-export':
      return outcome.reason;
  }
}
