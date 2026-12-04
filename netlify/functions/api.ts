import serverless from 'serverless-http';
import type express from 'express';
import { createApiApp } from '../../server.ts';

const apiApp = createApiApp();

export const handler = serverless(apiApp, {
  request(req: express.Request & { rawLambdaBody?: Buffer }, event: { body?: unknown; isBase64Encoded?: boolean }) {
    if (event && typeof event.body === 'string') {
      req.rawLambdaBody = Buffer.from(
        event.body,
        event.isBase64Encoded ? 'base64' : 'utf8'
      );
    } else if (event && Buffer.isBuffer(event.body)) {
      req.rawLambdaBody = event.body;
    }
  },
});
