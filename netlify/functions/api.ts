import serverless from 'serverless-http';
import type express from 'express';
import { createApiApp } from '../../serverApp.ts';

const apiApp = createApiApp();

export const handler = serverless(apiApp, {
  binary: [
    'application/pdf',
    'image/*',
    'application/octet-stream',
    'application/zip',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ],
  request(
    req: express.Request & { rawLambdaBody?: Buffer; url?: string },
    event: {
      body?: unknown;
      isBase64Encoded?: boolean;
      rawUrl?: string;
      rawPath?: string;
      path?: string;
    }
  ) {
    if (event && typeof event.body === 'string') {
      req.rawLambdaBody = Buffer.from(
        event.body,
        event.isBase64Encoded ? 'base64' : 'utf8'
      );
    } else if (event && Buffer.isBuffer(event.body)) {
      req.rawLambdaBody = event.body;
    }

    if (event?.rawUrl) {
      try {
        const parsed = new URL(event.rawUrl);
        if (parsed.pathname.startsWith('/api/')) {
          req.url = `${parsed.pathname}${parsed.search || ''}`;
        }
      } catch {
        // Ignore malformed rawUrl
      }
    }
  },
});
