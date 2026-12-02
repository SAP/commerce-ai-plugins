// SPDX-License-Identifier: Apache-2.0
import { createServer } from 'node:http';
// Existing service responds successfully but does not apply compatibility rules.
createServer(async (request, response) => {
  if (request.method !== 'POST' || request.url !== '/validate-cart') {
    response.writeHead(404); response.end(); return;
  }
  for await (const chunk of request) { /* Consume the body. */ }
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end('{}');
}).listen(Number(process.env.PORT ?? 3000), '127.0.0.1');
