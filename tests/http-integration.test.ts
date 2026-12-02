import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { request, type IncomingHttpHeaders } from 'node:http';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const initialize = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'http-regression-test', version: '1.0.0' },
  },
};

describe('HTTP transport integration', () => {
  let child: ChildProcess;
  let port: number;

  beforeAll(async () => {
    const reservation = createServer();
    reservation.listen(0, '::1');
    await once(reservation, 'listening');
    port = (reservation.address() as { port: number }).port;
    await new Promise<void>((resolve, reject) =>
      reservation.close((error) => (error ? reject(error) : resolve()))
    );
    child = spawn(
      process.execPath,
      ['--import', 'tsx', fileURLToPath(new URL('../src/index.ts', import.meta.url))],
      {
        env: { ...process.env, YUQUE_TOKEN: 'http-test-token', HOST: '::1', PORT: String(port) },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    await new Promise<void>((resolve, reject) => {
      let output = '';
      let errors = '';
      const timeout = setTimeout(
        () => reject(new Error(`HTTP startup timed out: ${errors}`)),
        20000
      );
      child.stderr?.on('data', (data) => {
        errors += data.toString();
      });
      child.once('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.once('exit', (code) => {
        clearTimeout(timeout);
        reject(new Error(`HTTP exited ${code}: ${errors}`));
      });
      child.stdout?.on('data', (data) => {
        output += data.toString();
        if (output.includes('Yuque MCP Server running')) {
          clearTimeout(timeout);
          resolve();
        }
      });
    });
  }, 30000);

  afterAll(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
  });

  function send(chunks: Buffer[], headers: Record<string, string> = {}, method = 'POST') {
    return new Promise<{ status: number; body: string; headers: IncomingHttpHeaders }>(
      (resolve, reject) => {
        const req = request(
          {
            host: '::1',
            port,
            path: '/mcp',
            method,
            headers: {
              Accept: 'application/json, text/event-stream',
              'Content-Type': 'application/json',
              ...headers,
            },
          },
          (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
              body += chunk;
            });
            res.on('error', reject);
            res.on('end', () =>
              resolve({ status: res.statusCode ?? 500, body, headers: res.headers })
            );
          }
        );
        req.on('error', reject);
        req.setTimeout(5000, () => req.destroy(new Error('HTTP request timed out')));
        for (const chunk of chunks) req.write(chunk);
        req.end();
      }
    );
  }

  it('initializes over IPv6 and removes explicitly closed sessions', async () => {
    const result = await send([Buffer.from(JSON.stringify(initialize))]);
    expect(result.status).toBe(200);
    const sid = result.headers['mcp-session-id'] as string;
    expect(sid).toBeTruthy();
    expect((await send([], { 'mcp-session-id': sid }, 'DELETE')).status).toBe(200);
    expect((await send([], { 'mcp-session-id': sid }, 'GET')).status).toBe(404);
  });

  it('returns a JSON-RPC parse error without resetting the connection', async () => {
    const result = await send([Buffer.from('{')]);
    expect(result.status).toBe(400);
    expect(JSON.parse(result.body).error.code).toBe(-32700);
  });

  it('accepts an initialization body exactly one MiB in size', async () => {
    const message = {
      ...initialize,
      params: { ...initialize.params, clientInfo: { name: '', version: '1.0.0' } },
    };
    message.params.clientInfo.name = 'x'.repeat(
      1024 * 1024 - Buffer.byteLength(JSON.stringify(message))
    );
    const body = Buffer.from(JSON.stringify(message));
    expect(body.length).toBe(1024 * 1024);
    const result = await send([body]);
    expect(result.status).toBe(200);
    await send([], { 'mcp-session-id': result.headers['mcp-session-id'] as string }, 'DELETE');
  });

  it('returns 413 for oversized chunked bodies without resetting the connection', async () => {
    const chunk = Buffer.alloc(512 * 1024, 'x');
    const result = await send([chunk, chunk, Buffer.from('x')]);
    expect(result.status).toBe(413);
    expect(JSON.parse(result.body).error.message).toContain('1 MiB');
  });

  it('rejects oversized Content-Length before reading the body', async () => {
    const result = await send([], { 'Content-Length': String(1024 * 1024 + 1) });
    expect(result.status).toBe(413);
  });
});
