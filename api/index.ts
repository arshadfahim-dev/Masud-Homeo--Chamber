import type { IncomingMessage, ServerResponse } from 'http';
import type express from 'express';
import { app } from '../server/app.ts';

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const rawUrl = req.url || '/api';
  try {
    const urlObj = new URL(rawUrl, 'http://localhost');
    const rewrittenPath = urlObj.searchParams.get('__vercel_path');
    if (rewrittenPath !== null) {
      urlObj.searchParams.delete('__vercel_path');
      const queryStr = urlObj.searchParams.toString();
      const targetPathname =
        urlObj.pathname === '/api/index' ||
        urlObj.pathname === '/api/index.ts' ||
        urlObj.pathname === '/'
          ? `/api/${rewrittenPath.replace(/^\/+/, '')}`.replace(/\/+$/, '') || '/api'
          : urlObj.pathname;
      req.url = `${targetPathname}${queryStr ? `?${queryStr}` : ''}`;
    }
  } catch {
    // Keep original req.url if URL parsing fails
  }

  return app(req as unknown as express.Request, res as unknown as express.Response);
}
