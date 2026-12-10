import type { Auth } from './auth.ts';
import type { ErrorRequestHandler } from 'express';
import express from 'express';

export function createApp(auth?: Auth) {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_request, response) => {
    response.set('Cache-Control', 'no-store');
    response.json({ status: 'ok', service: 'codesync-server' });
  });

  if (auth) app.use('/api/auth', express.json({ limit: '4kb' }), auth.router);

  app.use((_request, response) => {
    response.status(404).json({ error: 'Not found' });
  });

  const errors: ErrorRequestHandler = (error, _request, response, _next) => {
    const status = error.type === 'entity.too.large' ? 413 : error.type === 'entity.parse.failed' ? 400 : 503;
    response.status(status).json({ error: status === 503 ? 'Service unavailable. Try again.' : 'Invalid request body.' });
  };
  app.use(errors);
  return app;
}
