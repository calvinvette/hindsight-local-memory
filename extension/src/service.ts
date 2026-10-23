import { mergeHits, type ScopedHit, type SearchHit } from './format';
import { resolveTargets, resolveWriteTarget, type ScopeChoice, type ScopeInput, type Target } from './scope';

export interface BridgeCaller {
  call<T = unknown>(method: string, params?: Record<string, unknown>, options?: { signal?: AbortSignal; timeoutMs?: number }): Promise<T>;
  /** Connect and learn the supported methods; `hasMethod` is only meaningful afterwards. */
  ready(): Promise<void>;
  hasMethod(method: string): boolean;
}

export interface ServiceConfig {
  scope: ScopeChoice;
  scopeInput: ScopeInput;
  topK: number;
  maxCharacters: number;
  redact: boolean;
}

export interface SearchResult {
  hits: ScopedHit[];
  searched: Target[];
}

export interface RememberResult {
  doc_id: string;
  target: Target;
  redactions: number;
}

export class MemoryService {
  constructor(
    private readonly bridge: BridgeCaller,
    private readonly config: () => ServiceConfig,
  ) {}

  async search(query: string, options: { limit?: number; scope?: ScopeChoice; signal?: AbortSignal } = {}): Promise<SearchResult> {
    const config = this.config();
    const limit = Math.min(Math.max(options.limit ?? config.topK, 1), 20);
    const targets = resolveTargets(options.scope ?? config.scope, config.scopeInput);
    const groups: ScopedHit[][] = [];
    for (const target of targets) {
      const result = await this.bridge.call<{ hits: SearchHit[] }>(
        'memory.search',
        { query, query_mode: 'natural', limit, max_chars: config.maxCharacters, ...target.params },
        { signal: options.signal },
      );
      groups.push(result.hits.map((hit) => ({ ...hit, scope: target.scope })));
    }
    return { hits: mergeHits(groups, limit), searched: targets };
  }

  /** Redaction runs in HLM so the rules stay in one place. */
  async redact(text: string, signal?: AbortSignal): Promise<{ text: string; redactions: number }> {
    if (!this.config().redact) {
      return { text, redactions: 0 };
    }
    return this.bridge.call('memory.redact', { text }, { signal });
  }

  async remember(
    text: string,
    options: { title?: string; scope?: ScopeChoice; sourceUri?: string; signal?: AbortSignal } = {},
  ): Promise<RememberResult> {
    const config = this.config();
    const target = resolveWriteTarget(options.scope ?? config.scope, config.scopeInput);
    const redacted = await this.redact(text, options.signal);
    const saved = await this.bridge.call<{ doc_id: string }>(
      'memory.remember',
      {
        text: redacted.text,
        title: options.title,
        source_uri: options.sourceUri ?? 'vscode://hlm/note',
        ...target.params,
      },
      { signal: options.signal },
    );
    return { doc_id: saved.doc_id, target, redactions: redacted.redactions };
  }
}
