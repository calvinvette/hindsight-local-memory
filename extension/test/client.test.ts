import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { BRIDGE_VERSION, BridgeClient, BridgeError, bridgeEnvironment, type BridgeEvent, type ChildLike } from '../src/bridge/client';

type Handler = (request: { id: number; method: string; params: Record<string, unknown> }, reply: (message: object) => void, child: FakeChild) => void;

class FakeChild extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  requests: { id: number; method: string; params: Record<string, unknown> }[] = [];
  constructor(handler: Handler) {
    super();
    let buffered = '';
    this.stdin.on('data', (chunk: Buffer) => {
      buffered += chunk.toString();
      let index = buffered.indexOf('\n');
      while (index >= 0) {
        const request = JSON.parse(buffered.slice(0, index));
        buffered = buffered.slice(index + 1);
        this.requests.push(request);
        handler(request, (message) => this.stdout.write(JSON.stringify(message) + '\n'), this);
        index = buffered.indexOf('\n');
      }
    });
  }
  kill(): boolean {
    this.killed = true;
    this.emit('exit', null, 'SIGTERM');
    return true;
  }
}

const caps = { bridge_version: BRIDGE_VERSION, package_version: '0.0.0', methods: ['memory.search'], limits: { max_request_bytes: 2_000_000 } };

const okHandler: Handler = (request, reply) => {
  if (request.method === 'memory.capabilities') {
    reply({ version: BRIDGE_VERSION, id: request.id, result: caps });
  } else if (request.method === 'memory.fail') {
    reply({ version: BRIDGE_VERSION, id: request.id, error: { message: 'boom' } });
  } else if (request.method === 'memory.echo') {
    reply({ version: BRIDGE_VERSION, id: request.id, result: request.params });
  }
};

function makeClient(handler: Handler, extra: Partial<ConstructorParameters<typeof BridgeClient>[0]> = {}) {
  const children: FakeChild[] = [];
  const events: BridgeEvent[] = [];
  const spawns: { command: string; args: string[]; env: NodeJS.ProcessEnv }[] = [];
  const client = new BridgeClient({
    executable: 'agent-mem',
    spawn: (command, args, options) => {
      spawns.push({ command, args, env: options.env });
      const child = new FakeChild(handler);
      children.push(child);
      return child as unknown as ChildLike;
    },
    onEvent: (event) => events.push(event),
    defaultTimeoutMs: 200,
    ...extra,
  });
  return { client, children, events, spawns };
}

test('handshakes, then calls, spawning `bridge` without a shell', async () => {
  const { client, spawns, children } = makeClient(okHandler);
  const result = await client.call('memory.echo', { a: 1 });
  assert.deepEqual(result, { a: 1 });
  assert.equal(spawns.length, 1);
  assert.deepEqual(spawns[0]!.args, ['bridge']);
  assert.equal(children[0]!.requests[0]!.method, 'memory.capabilities');
  assert.ok(client.hasMethod('memory.search'));
  client.dispose();
});

test('remote errors are surfaced without killing the bridge', async () => {
  const { client, spawns } = makeClient(okHandler);
  await assert.rejects(client.call('memory.fail'), (error: BridgeError) => error.kind === 'remote' && error.message === 'boom');
  await client.call('memory.echo', {});
  assert.equal(spawns.length, 1);
  client.dispose();
});

test('rejects an unsupported bridge version', async () => {
  const { client } = makeClient((request, reply) =>
    reply({ version: BRIDGE_VERSION, id: request.id, result: { ...caps, bridge_version: 'other' } }),
  );
  await assert.rejects(client.connect(), (error: BridgeError) => error.kind === 'protocol');
  client.dispose();
});

test('rejects responses with an unexpected version', async () => {
  const { client } = makeClient((request, reply) => reply({ version: 'nope', id: request.id, result: {} }));
  await assert.rejects(client.connect(), (error: BridgeError) => error.kind === 'protocol');
  client.dispose();
});

test('times out when the bridge does not answer', async () => {
  const { client } = makeClient((request, reply) => {
    if (request.method === 'memory.capabilities') {
      reply({ version: BRIDGE_VERSION, id: request.id, result: caps });
    }
  });
  await assert.rejects(client.call('memory.search', {}, { timeoutMs: 30 }), (error: BridgeError) => error.kind === 'timeout');
  client.dispose();
});

test('abort signals cancel a pending call', async () => {
  const { client } = makeClient((request, reply) => {
    if (request.method === 'memory.capabilities') {
      reply({ version: BRIDGE_VERSION, id: request.id, result: caps });
    }
  });
  await client.connect();
  const controller = new AbortController();
  const pending = client.call('memory.search', {}, { signal: controller.signal, timeoutMs: 5000 });
  controller.abort();
  await assert.rejects(pending, (error: BridgeError) => error.kind === 'aborted');
  client.dispose();
});

test('a crashing bridge fails pending calls and stops respawning after repeated failures', async () => {
  const { client, spawns } = makeClient((_request, _reply, child) => child.emit('exit', 1, null), { maxConsecutiveFailures: 2 });
  await assert.rejects(client.connect(), (error: BridgeError) => error.kind === 'unavailable');
  await assert.rejects(client.connect(), (error: BridgeError) => error.kind === 'unavailable');
  await assert.rejects(client.connect(), /failed to start repeatedly/);
  assert.equal(spawns.length, 2);
  client.dispose();
});

test('a missing executable is reported with guidance', async () => {
  const { client } = makeClient((_request, _reply, child) => child.emit('error', new Error('spawn agent-mem ENOENT')));
  await assert.rejects(client.connect(), /hlm\.executablePath/);
  client.dispose();
});

test('oversized requests are refused locally', async () => {
  const { client, children } = makeClient(okHandler);
  await client.connect();
  const before = children[0]!.requests.length;
  await assert.rejects(client.call('memory.echo', { text: 'x'.repeat(2_100_000) }), (error: BridgeError) => error.kind === 'protocol');
  assert.equal(children[0]!.requests.length, before);
  client.dispose();
});

test('scope environment variables are stripped from the child environment', async () => {
  const { client, spawns } = makeClient(okHandler, {
    env: { PATH: '/bin', HINDSIGHT_DB: '/x.db', HINDSIGHT_MEMORY_SCOPE: 'global', HINDSIGHT_PROJECT_ROOT: '/p' },
  });
  await client.connect();
  assert.equal(spawns[0]!.env.PATH, '/bin');
  assert.equal(spawns[0]!.env.HINDSIGHT_DB, undefined);
  assert.equal(spawns[0]!.env.HINDSIGHT_MEMORY_SCOPE, undefined);
  assert.equal(spawns[0]!.env.HINDSIGHT_PROJECT_ROOT, undefined);
  assert.equal(bridgeEnvironment({ A: '1' }).A, '1');
  client.dispose();
});

test('events never contain request payloads or results', async () => {
  const { client, events } = makeClient(okHandler);
  await client.call('memory.echo', { secret: 'sk-very-secret-value' });
  const serialized = JSON.stringify(events);
  assert.ok(!serialized.includes('sk-very-secret-value'));
  assert.ok(events.some((event) => event.method === 'memory.echo' && event.ok));
  client.dispose();
});

test('dispose fails pending calls and kills the child', async () => {
  const { client, children } = makeClient((request, reply) => {
    if (request.method === 'memory.capabilities') {
      reply({ version: BRIDGE_VERSION, id: request.id, result: caps });
    }
  });
  await client.connect();
  const pending = client.call('memory.search', {}, { timeoutMs: 5000 });
  client.dispose();
  await assert.rejects(pending, (error: BridgeError) => error.kind === 'aborted');
  assert.ok(children[0]!.killed);
});
