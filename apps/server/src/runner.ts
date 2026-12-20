import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

type Result = { status: string; output: string };
let worker: ChildProcessWithoutNullStreams | undefined;
const jobs = new Map<string, (result: Result) => void>();

function start() {
  const child = spawn('java', [fileURLToPath(new URL('../Runner.java', import.meta.url))], {
    windowsHide: true,
  });
  child.stderr.resume();
  const fail = () => {
    if (worker !== child) return;
    worker = undefined;
    for (const finish of jobs.values())
      finish({ status: 'Runner unavailable', output: 'Check Java 21 and Docker Desktop.' });
  };
  child.once('error', fail);
  child.once('close', fail);
  child.stdin.on('error', fail);
  createInterface({ input: child.stdout }).on('line', (line) => {
    const [id, status, payload] = line.split(' ');
    if (status && payload !== undefined)
      jobs.get(id)?.({
        status: status.replaceAll('_', ' '),
        output: Buffer.from(payload, 'base64').toString('utf8'),
      });
  });
  return child;
}

export function runCode(source: string, signal: AbortSignal): Promise<Result> {
  if (jobs.size >= 6) return Promise.resolve({ status: 'Queue full', output: 'Try again shortly.' });
  const child = (worker ??= start());
  const id = randomUUID();
  return new Promise((resolve) => {
    function finish(result: Result) {
      jobs.delete(id);
      clearTimeout(timeout);
      signal.removeEventListener('abort', stop);
      resolve(result);
    }
    function stop() {
      child.stdin.write(id + '\n');
      finish({ status: 'Stopped', output: '' });
    }
    const timeout = setTimeout(stop, 35000);
    signal.addEventListener('abort', stop);
    jobs.set(id, finish);
    child.stdin.write(id + ' ' + Buffer.from(source).toString('base64') + '\n');
  });
}

export function stopRunner() {
  worker?.stdin.end();
}
