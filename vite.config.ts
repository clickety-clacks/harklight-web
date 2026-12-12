import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';

const base = '/app/';

// The web app manifest that lets a phone add Harklight to its Home Screen.
// It and its icons go under assets/ with content hashes, so they ship in the
// archive and a self-hosted Server serves them with the rest of /app/assets/.
// That Server serves /app/ only to a signed-in browser, so the manifest is
// fetched with credentials.
// Scope is the whole origin and the app opens on /inbox: the pages live at
// /inbox and /settings, and sign-in and notification taps must stay inside
// the installed app.
function webAppManifest(): Plugin {
  const hashed = (name: string, ext: string, source: Buffer | string) =>
    `assets/${name}-${createHash('sha256').update(source).digest('hex').slice(0, 8)}.${ext}`;
  const icons = [192, 512].map(size => {
    const source = readFileSync(`src/brand/harklight-${size}.png`);
    return { size, source, fileName: hashed(`harklight-${size}`, 'png', source) };
  });
  const manifest = JSON.stringify({
    name: 'Harklight',
    short_name: 'Harklight',
    start_url: '/inbox',
    scope: '/',
    display: 'standalone',
    // Dark page background from the design tokens (--bg).
    background_color: '#341E37',
    theme_color: '#341E37',
    icons: icons.map(icon => ({ src: base + icon.fileName, sizes: `${icon.size}x${icon.size}`, type: 'image/png' })),
  }, null, 2);
  const manifestFile = hashed('manifest', 'webmanifest', manifest);
  const files = new Map<string, { source: Buffer | string; type: string }>([
    ...icons.map(icon => [icon.fileName, { source: icon.source, type: 'image/png' }] as const),
    [manifestFile, { source: manifest, type: 'application/manifest+json' }],
  ]);
  return {
    name: 'harklight-web-app-manifest',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = req.url?.startsWith(base) ? files.get(req.url.slice(base.length)) : undefined;
        if (!file) return next();
        res.setHeader('content-type', file.type);
        res.end(file.source);
      });
    },
    generateBundle() {
      for (const [fileName, file] of files) this.emitFile({ type: 'asset', fileName, source: file.source });
    },
    transformIndexHtml() {
      return [{ tag: 'link', attrs: { rel: 'manifest', href: base + manifestFile, crossorigin: 'use-credentials' }, injectTo: 'head' }];
    },
  };
}

// The web client is served from the hosted origin. Its files live under
// /app/ so they never mix with the hosted site's own static files; the
// deployment serves /app/index.html for /inbox and /settings. Every address
// is a path on that origin, so the build carries no host names.
export default defineConfig({
  base,
  plugins: [preact(), webAppManifest()],
  build: { outDir: 'dist', sourcemap: true },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.ts', 'tests/unit/**/*.test.tsx'],
  },
});
