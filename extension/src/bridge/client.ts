import { spawn as nodeSpawn } from 'node:child_process';
import type { EventEmitter } from 'node:events';
import type { Readable, Writable } from 'node:stream';

export const BRIDGE_VERSION = 'hindsight.json-bridge.v1';
export const MAX_LINE_CHARS = 16 * 1024 * 1024;
const DEFAULT_MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const SCOPE_ENV = ['HINDSIGHT_DB', 'HINDSIGHT_MEMORY_SCOPE', 'HINDSIGHT_PROJECT_ROOT'];

export type BridgeErrorKind = 'remote' | 'unavailable' | 'timeout' | 'aborted' | 'protocol';

export class BridgeError extends Error {
  constructor(
    message: string,
    readonly kind: BridgeErrorKind,
  ) {
    super(message);
    this.name = 'BridgeError';
  }
}

export interface ChildLike extends EventEmitter {
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  kill(signal?: NodeJS.Signals): boolean;
}

export type SpawnFn = (
  command: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv },
) => ChildLike;

export interface Capabilities {
  bridge_version: string;
  package_version: string;
  methods: string[];
  limits: Record<string, number>;
}

/** Event for logging. It deliberately carries no request parameters or results. */
export interface BridgeEvent {
  method: string;
  ok: boolean;
  durationMs: number;
  errorKind?: BridgeErrorKind;
}

export interface BridgeOptions {
  executable: string;
  spawn?: SpawnFn;
  env?: NodeJS.ProcessEnv;
  defaultTimeoutMs?: number;
  maxConsecutiveFailures?: number;
  onEvent?: (event: BridgeEvent) => void;
}

export interface CallOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

interface Pending {
  method: string;
  started: number;
  resolve: (value: unknown) => void;
  reject: (error: BridgeError) => void;
  cleanup: () => void;
}

/** Environment for the bridge: scope variables are removed so per-call scope always wins. */
export function bridgeEnvironment(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...base };
  for (const key of SCOPE_ENV) {
    delete env[key];
  }
  return env;
}

const defaultSpawn: SpawnFn = (command, args, options) =>
  nodeSpawn(command, args, {
    env: options.env,
    shell: false,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  }) as unknown as ChildLike;

export class BridgeClient {
  private child: ChildLike | undefined;
  private buffer = '';
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private capabilities: Capabilities | undefined;
  private connecting: Promise<Capabilities> | undefined;
  private failures = 0;
  private stderrTail = '';
  private disposed = false;

  constructor(private readonly options: BridgeOptions) {}

  get connected(): boolean {
    return this.child !== undefined && this.capabilities !== undefined;
  }

  hasMethod(method: string): boolean {
    return this.capabilities?.methods.includes(method) ?? false;
  }

  resetFailures(): void {
    this.failures = 0;
  }

  async connect(): Promise<Capabilities> {
    if (this.capabilities && this.child) {
      return this.capabilities;
    }
    this.connecting ??= this.handshake().finally(() => {
      this.connecting = undefined;
    });
    return this.connecting;
  }

  async ready(): Promise<void> {
    await this.connect();
  }

  async call<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    options: CallOptions = {},
  ): Promise<T> {
    await this.connect();
    return (await this.send(method, params, options)) as T;
  }

  dispose(): void {
    this.disposed = true;
    this.failAll(new BridgeError('The HLM bridge was shut down.', 'aborted'));
    const child = this.child;
    this.child = undefined;
    if (child) {
      child.stdin.end();
      child.kill();
    }
  }

  private async handshake(): Promise<Capabilities> {
    const caps = (await this.send('memory.capabilities', {}, {})) as Capabilities;
    if (!caps || caps.bridge_version !== BRIDGE_VERSION || !Array.isArray(caps.methods)) {
      throw new BridgeError(
        `Unsupported HLM bridge version "${String(caps?.bridge_version)}"; this extension needs ${BRIDGE_VERSION}. Update HLM.`,
        'protocol',
      );
    }
    this.capabilities = caps;
    return caps;
  }

  private ensureChild(): ChildLike {
    if (this.disposed) {
      throw new BridgeError('The HLM bridge was shut down.', 'aborted');
    }
    if (this.child) {
      return this.child;
    }
    const limit = this.options.maxConsecutiveFailures ?? 3;
    if (this.failures >= limit) {
      throw new BridgeError(
        'The HLM bridge failed to start repeatedly. Check "hlm.executablePath", then run "HLM: Show Status and Active Scope".',
        'unavailable',
      );
    }
    const spawnFn = this.options.spawn ?? defaultSpawn;
    const env = bridgeEnvironment(this.options.env ?? process.env);
    const child = spawnFn(this.options.executable, ['bridge'], { env });
    this.child = child;
    this.buffer = '';
    this.stderrTail = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.onData(child, chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-2000);
    });
    child.stdin.on('error', () => undefined);
    child.once('error', (error: Error) => {
      this.onGone(child, `Could not start "${this.options.executable}": ${error.message}. Set "hlm.executablePath" to the installed agent-mem executable.`);
    });
    child.once('exit', (code: number | null, signal: string | null) => {
      const detail = this.stderrTail.trim() ? ` ${this.stderrTail.trim().slice(-300)}` : '';
      this.onGone(child, `The HLM bridge exited (code ${String(code)}${signal ? `, ${signal}` : ''}).${detail}`);
    });
    return child;
  }

  private send(method: string, params: Record<string, unknown>, options: CallOptions): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      let child: ChildLike;
      try {
        child = this.ensureChild();
      } catch (error) {
        reject(error as BridgeError);
        return;
      }
      const id = this.nextId++;
      const line = JSON.stringify({ id, version: BRIDGE_VERSION, method, params }) + '\n';
      const maxBytes = this.capabilities?.limits?.max_request_bytes ?? DEFAULT_MAX_REQUEST_BYTES;
      if (Buffer.byteLength(line) > maxBytes) {
        reject(new BridgeError(`The request is larger than the ${maxBytes} byte limit.`, 'protocol'));
        return;
      }
      if (options.signal?.aborted) {
        reject(new BridgeError('The request was cancelled.', 'aborted'));
        return;
      }
      const timeoutMs = options.timeoutMs ?? this.options.defaultTimeoutMs ?? 30_000;
      const timer = setTimeout(() => this.settle(id, new BridgeError(`${method} timed out after ${timeoutMs} ms.`, 'timeout')), timeoutMs);
      const onAbort = (): void => this.settle(id, new BridgeError('The request was cancelled.', 'aborted'));
      options.signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, {
        method,
        started: Date.now(),
        resolve,
        reject,
        cleanup: () => {
          clearTimeout(timer);
          options.signal?.removeEventListener('abort', onAbort);
        },
      });
      child.stdin.write(line, (error) => {
        if (error) {
          this.settle(id, new BridgeError(`Could not write to the HLM bridge: ${error.message}`, 'unavailable'));
        }
      });
    });
  }

  private onData(child: ChildLike, chunk: string): void {
    if (child !== this.child) {
      return;
    }
    this.buffer += chunk;
    let newline = this.buffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line) {
        this.onLine(line);
      }
      newline = this.buffer.indexOf('\n');
    }
    if (this.buffer.length > MAX_LINE_CHARS) {
      this.onGone(child, 'The HLM bridge sent a response larger than the allowed limit and was stopped.');
      child.kill();
    }
  }

  private onLine(line: string): void {
    let message: { id?: unknown; version?: unknown; result?: unknown; error?: { message?: unknown } };
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const id = typeof message.id === 'number' ? message.id : this.pending.keys().next().value;
    if (id === undefined || !this.pending.has(id)) {
      return;
    }
    if (message.version !== BRIDGE_VERSION) {
      this.settle(id, new BridgeError(`Unexpected bridge response version "${String(message.version)}".`, 'protocol'));
    } else if (message.error) {
      this.settle(id, new BridgeError(String(message.error.message ?? 'Unknown HLM error'), 'remote'));
    } else {
      this.failures = 0;
      this.settle(id, undefined, message.result);
    }
  }

  private settle(id: number, error?: BridgeError, value?: unknown): void {
    const entry = this.pending.get(id);
    if (!entry) {
      return;
    }
    this.pending.delete(id);
    entry.cleanup();
    this.options.onEvent?.({
      method: entry.method,
      ok: !error,
      durationMs: Date.now() - entry.started,
      errorKind: error?.kind,
    });
    if (error) {
      entry.reject(error);
    } else {
      entry.resolve(value);
    }
  }

  private onGone(child: ChildLike, message: string): void {
    if (child !== this.child) {
      return;
    }
    this.child = undefined;
    this.capabilities = undefined;
    if (!this.disposed) {
      this.failures++;
    }
    this.failAll(new BridgeError(message, 'unavailable'));
  }

  private failAll(error: BridgeError): void {
    for (const id of [...this.pending.keys()]) {
      this.settle(id, error);
    }
  }
}
