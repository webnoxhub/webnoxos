// Local development server. On Vercel, public/** is served by the CDN and api/** runs as functions.
import express from 'express';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.disable('x-powered-by');

if (!process.env.VERCEL) {
  // Every file in api/ becomes a route, the same way Vercel does it: api/a/b.js -> /api/a/b.
  // No body parser here: the handlers read the request stream themselves.
  const apiDir = path.join(__dirname, 'api');
  for (const file of readdirSync(apiDir, { recursive: true })) {
    if (!file.endsWith('.js')) continue;
    const route = '/api/' + file.slice(0, -3).replaceAll('\\', '/');
    try {
      const { default: handler } = await import(pathToFileURL(path.join(apiDir, file)).href);
      app.all(route, (req, res) => handler(req, res));
    } catch (e) {
      console.warn(`Skipped ${route}: ${e.message}`);   // one broken file must not stop the server
    }
  }

  const pub = path.join(__dirname, 'public');
  app.get('/master-login', (_req, res) => res.sendFile(path.join(pub, 'master-signin.html')));
  app.get(['/master-signin', '/master-signin.html'], (_req, res) => res.redirect('/master-login'));
  app.use(express.static(pub));
  // A workspace address (/wh) opens that workspace's sign-in page. Real files and /api were answered above.
  app.get(/^\/([a-z0-9][a-z0-9-]{0,39})$/i, (_req, res) => res.sendFile(path.join(pub, 'login.html')));
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Webnox OS running on http://localhost:${port}`));
}

export default app;
