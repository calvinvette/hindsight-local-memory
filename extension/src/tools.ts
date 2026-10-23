import * as vscode from 'vscode';
import { requireSearchConfirmation, policyInput, serviceConfig } from './config';
import { formatSearchResults } from './format';
import { checkWrite } from './policy';
import type { MemoryService } from './service';
import type { ScopeChoice } from './scope';

interface SearchInput {
  query: string;
  limit?: number;
  scope?: ScopeChoice;
}

interface RememberInput {
  text: string;
  title?: string;
  scope?: 'project' | 'global';
}

function toSignal(token: vscode.CancellationToken): AbortSignal {
  const controller = new AbortController();
  if (token.isCancellationRequested) {
    controller.abort();
  } else {
    token.onCancellationRequested(() => controller.abort());
  }
  return controller.signal;
}

function textResult(text: string): vscode.LanguageModelToolResult {
  return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(text)]);
}

function requireText(value: unknown, name: string, max: number): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`"${name}" must be a non-empty string.`);
  }
  if (value.length > max) {
    throw new Error(`"${name}" must be at most ${max} characters.`);
  }
  return value;
}

export function registerTools(service: MemoryService, log: (message: string) => void): vscode.Disposable[] {
  const search: vscode.LanguageModelTool<SearchInput> = {
    prepareInvocation(options) {
      const query = typeof options.input?.query === 'string' ? options.input.query.slice(0, 200) : '';
      return {
        invocationMessage: `Searching HLM memory for "${query}"`,
        ...(requireSearchConfirmation()
          ? {
              confirmationMessages: {
                title: 'Search HLM memory?',
                message: new vscode.MarkdownString().appendText(
                  `Search your local memory for "${query}". Matching excerpts will be sent to the selected Copilot model.`,
                ),
              },
            }
          : {}),
      };
    },
    async invoke(options, token) {
      const query = requireText(options.input?.query, 'query', 1000);
      const scope = options.input.scope;
      if (scope !== undefined && !['project', 'global', 'both'].includes(scope)) {
        throw new Error('"scope" must be project, global, or both.');
      }
      try {
        const { hits } = await service.search(query, { limit: options.input.limit, scope, signal: toSignal(token) });
        log(`hlm_memory_search: ${hits.length} result(s)`);
        return textResult(formatSearchResults(query, hits, serviceConfig().maxCharacters));
      } catch (error) {
        throw new Error(`HLM memory search failed: ${(error as Error).message}`);
      }
    },
  };

  const remember: vscode.LanguageModelTool<RememberInput> = {
    prepareInvocation(options) {
      const gate = checkWrite(policyInput());
      if (!gate.ok) {
        throw new Error(gate.reason);
      }
      const preview = typeof options.input?.text === 'string' ? options.input.text.slice(0, 600) : '';
      return {
        invocationMessage: 'Saving to HLM memory',
        confirmationMessages: {
          title: 'Save to HLM memory?',
          message: new vscode.MarkdownString().appendText(
            `Save this note to your local memory (${options.input?.scope ?? 'project'} scope). Common secret patterns are redacted first.\n\n${preview}`,
          ),
        },
      };
    },
    async invoke(options, token) {
      const gate = checkWrite(policyInput());
      if (!gate.ok) {
        throw new Error(gate.reason);
      }
      const text = requireText(options.input?.text, 'text', 20_000);
      const scope = options.input.scope;
      if (scope !== undefined && scope !== 'project' && scope !== 'global') {
        throw new Error('"scope" must be project or global.');
      }
      try {
        const saved = await service.remember(text, {
          title: typeof options.input.title === 'string' ? options.input.title.slice(0, 200) : undefined,
          scope,
          sourceUri: 'vscode://hlm/copilot-tool',
          signal: toSignal(token),
        });
        log(`hlm_memory_remember: saved to ${saved.target.scope} (${saved.redactions} redaction(s))`);
        return textResult(`Saved to ${saved.target.scope} memory as ${saved.doc_id}.`);
      } catch (error) {
        throw new Error(`HLM memory save failed: ${(error as Error).message}`);
      }
    },
  };

  return [
    vscode.lm.registerTool('hlm_memory_search', search),
    vscode.lm.registerTool('hlm_memory_remember', remember),
  ];
}
