// The API's home page: interactive documentation (Swagger UI, loaded from a CDN) for the OpenAPI spec the Worker serves
// at /api/v1/openapi.json. "Try it out" calls the live API from the browser (CORS is open).
import { KEY_FORM } from './api';
import { TERMS } from './terms';

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const DOCS_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>PIN code API (India)</title>
  <meta name="description" content="Free REST API for Indian PIN codes: look up a PIN code, list a city's PIN codes, check a PIN code against a city or state. Data: India Post, via data.gov.in, Government Open Data License - India.">
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/swagger-ui.css">
  <style>
    body { margin: 0; background: #fff; }
    .top { padding: 16px; font: 15px/1.5 system-ui, sans-serif; border-bottom: 1px solid #ddd; }
    .top b { font-size: 18px; }
    .top code { background: #f3f3f3; padding: 1px 4px; border-radius: 3px; }
    .top details { margin-top: 8px; }
    .top summary { cursor: pointer; font-weight: 600; }
    .top ol { margin: 6px 0 0; padding-left: 22px; max-width: 900px; }
  </style>
</head>
<body>
  <div class="top">
    <b>PIN code API (India)</b> - free, no sign-up. Base address: <code>https://pincode-api.pinlookup.workers.dev/api/v1</code><br>
    Data: India Post, via data.gov.in, <a href="https://www.data.gov.in/Godl">Government Open Data License - India</a>.
    Spec: <a href="/api/v1/openapi.json">openapi.json</a><br>
    No key needed (30 requests a minute). For 120 a minute: <a href="${KEY_FORM}"><b>get a free API key</b></a>, then send it in the <code>x-api-key</code> header.
    <details id="terms"><summary>Terms of use</summary>
      <ol>
${TERMS.map((t) => `        <li>${escape(t)}</li>`).join('\n')}
      </ol>
    </details>
  </div>
  <div id="docs"></div>
  <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/swagger-ui-bundle.js"></script>
  <script>
    if (location.hash === '#terms') document.getElementById('terms').open = true;
    SwaggerUIBundle({ url: '/api/v1/openapi.json', dom_id: '#docs', deepLinking: true, tryItOutEnabled: true });
  </script>
</body>
</html>
`;
