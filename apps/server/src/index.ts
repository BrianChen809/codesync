import { createApp } from './app.ts';
import { attachCollaboration } from './collaboration.ts';

// Keep the unauthenticated prototype accessible only on this computer.
const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}
const server = createApp().listen(port, host, () => {
  console.log(JSON.stringify({ level: 'info', event: 'server_started', host, port }));
});
const collaboration = attachCollaboration(server);

server.on('error', (error) => {
  console.error(JSON.stringify({ level: 'error', event: 'server_error', message: error.message }));
  process.exitCode = 1;
});

function shutdown() {
  console.log(JSON.stringify({ level: 'info', event: 'server_stopping' }));
  collaboration.close();
  server.close();
  setTimeout(() => server.closeAllConnections(), 5000).unref();
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
