// An HTTPS Web Push service for one disposable stack. Owns the subscription's
// test keys and opens the real payload with the standard content-encoding library.
import { execFileSync } from 'node:child_process';
import { createECDH, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { decrypt } from 'http_ece';

export async function startPushProvider(dir: string) {
  const caKey = join(dir, 'ca.key');
  const caCert = join(dir, 'ca.crt');
  const tlsKey = join(dir, 'provider.pem');
  const tlsCert = join(dir, 'provider.crt');
  const request = join(dir, 'provider.csr');
  const extensions = join(dir, 'provider.ext');
  const openssl = (...args: string[]) => execFileSync('openssl', args, { stdio: 'pipe' });
  openssl('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-noenc',
    '-days', '1', '-subj', '/CN=Disposable Web Push CA', '-addext', 'basicConstraints=critical,CA:TRUE',
    '-keyout', caKey, '-out', caCert);
  openssl('req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-noenc',
    '-subj', '/CN=127.0.0.1', '-keyout', tlsKey, '-out', request);
  writeFileSync(extensions, 'subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n');
  openssl('x509', '-req', '-days', '1', '-in', request, '-CA', caCert, '-CAkey', caKey,
    '-CAcreateserial', '-extfile', extensions, '-out', tlsCert);
  const receiver = createECDH('prime256v1');
  const receiverPublic = receiver.generateKeys();
  const authSecret = randomBytes(16);
  const vapid = createECDH('prime256v1');
  const vapidPublic = vapid.generateKeys().toString('base64url');
  const vapidKey = join(dir, 'vapid.key');
  const scalar = Buffer.alloc(32);
  const privateKey = vapid.getPrivateKey();
  privateKey.copy(scalar, scalar.length - privateKey.length);
  writeFileSync(vapidKey, scalar.toString('base64url'), { mode: 0o600 });

  const payloads: string[] = [];
  const provider = createServer({ key: readFileSync(tlsKey), cert: readFileSync(tlsCert) }, async (request, response) => {
    try {
      if (request.method !== 'POST' || request.url !== '/push' || request.headers['content-encoding'] !== 'aes128gcm') {
        response.writeHead(400).end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      payloads.push(decrypt(Buffer.concat(chunks), { version: 'aes128gcm', privateKey: receiver, authSecret }).toString());
      response.writeHead(201).end();
    } catch {
      response.writeHead(400).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    provider.once('error', reject);
    provider.listen(0, '127.0.0.1', resolve);
  });
  const origin = `https://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  return {
    payloads,
    close: () => new Promise<void>((resolve, reject) => provider.close(error => error ? reject(error) : resolve())),
    subscription: { endpoint: origin + '/push', keys: { p256dh: receiverPublic.toString('base64url'), auth: authSecret.toString('base64url') } },
    env: {
      ERL_AFLAGS: `-public_key cacerts_path '"${caCert}"'`,
      ATTENTION_SERVER_BROWSER_PUSH_VAPID_PUBLIC_KEY: vapidPublic,
      ATTENTION_SERVER_BROWSER_PUSH_VAPID_PRIVATE_KEY_PATH: vapidKey,
      ATTENTION_SERVER_BROWSER_PUSH_VAPID_SUBJECT: 'mailto:notifications@example.test',
      ATTENTION_SERVER_BROWSER_PUSH_PROVIDER_ORIGINS: origin,
    },
  };
}
