import assert from 'node:assert/strict';
import { runCode, stopRunner } from '../apps/server/src/runner.ts';

function run(code, controller = new AbortController()) {
  return runCode(code, controller.signal);
}
try {
  const [normal, loop] = await Promise.all([
    run('const value:number=42; console.log(value)'),
    run('while(true){}'),
  ]);
  assert.deepEqual(normal, { status: 'Finished', output: '42\n' });
  assert.equal(loop.status, 'Time or memory limit');
  const overflow = await run("console.log('x'.repeat(40000))");
  assert.equal(overflow.status, 'Output limit');
  assert.equal(overflow.output.length, 32768);
  const stopped = new AbortController();
  const job = run('while(true){}', stopped);
  setTimeout(() => stopped.abort(), 1000);
  assert.equal((await job).status, 'Stopped');
  const isolation = await run(`import fs from 'node:fs';
    import os from 'node:os';
    console.log(process.getuid(), Object.keys(os.networkInterfaces()).join(','), !!process.env.DATABASE_URL);
    try {fs.writeFileSync('/tmp/codesync','x')} catch (e) {console.log(e.code)}`);
  assert.match(isolation.output, /1000 lo false\nEROFS/);
  console.log('Runner checks passed.');
} finally {
  stopRunner();
}
