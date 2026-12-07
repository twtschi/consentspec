import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

function runCli(cliPath, args) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [cliPath, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', rejectRun);
    child.on('close', (status) => resolveRun({ status, stdout, stderr }));
  });
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const cliPath = resolve(__dirname, '..', 'dist', 'cli.js');

const HELPER = `
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  function sendGa4(en, gcs, gcd, extra) {
    var q = extra ? '&' + extra : '';
    fetch('https://www.google-analytics.com/g/collect?v=2&tid=G-DEMO0001&en=' + encodeURIComponent(en) + '&gcs=' + gcs + '&gcd=' + gcd + q, { mode: 'no-cors' }).catch(function(){});
  }
  function sendMeta(ev) {
    fetch('https://www.facebook.com/tr/?id=9988776655&ev=' + encodeURIComponent(ev), { mode: 'no-cors' }).catch(function(){});
  }
</script>`;

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${HELPER}</head><body><h1>${title}</h1>${body}</body></html>`;
}

const server = createServer((req, res) => {
  const path = (req.url || '/').split('?')[0];
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });

  if (path === '/compliant') {
    res.end(page('Compliant Storefront Fixture', `
      <div id="cmp-banner">
        <button id="cmp-reject">Reject All</button>
        <button id="cmp-accept">Accept All</button>
      </div>
      <script>
        gtag('consent', 'default', {
          ad_storage: 'denied',
          analytics_storage: 'denied',
          ad_user_data: 'denied',
          ad_personalization: 'denied'
        });
        window.dataLayer.push({ event: 'gtm.js', 'gtm.start': Date.now() });
        sendGa4('page_view', 'G100', '13p3p3p3p5l1');
        document.getElementById('cmp-reject').addEventListener('click', function () {
          gtag('consent', 'update', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
          sendGa4('consent_rejected', 'G100', '13q3q3q3q5l1');
          document.getElementById('cmp-banner').style.display = 'none';
        });
        document.getElementById('cmp-accept').addEventListener('click', function () {
          gtag('consent', 'update', { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
          document.cookie = '_ga=GA1.1.111222.333444; path=/';
          sendGa4('page_view', 'G111', '13r3r3r3r5l1');
          sendMeta('PageView');
          document.getElementById('cmp-banner').style.display = 'none';
        });
      </script>
    `));
    return;
  }

  // Failing fixture: gtm.js fires before consent default + Meta Pixel & _fbp cookie leak pre-consent
  res.end(page('Broken Staging Fixture', `
    <div id="cmp-banner">
      <button id="cmp-reject">Reject All</button>
      <button id="cmp-accept">Accept All</button>
    </div>
    <script>
      window.dataLayer.push({ event: 'gtm.js', 'gtm.start': Date.now() });
      gtag('consent', 'default', {
        ad_storage: 'denied',
        analytics_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied'
      });
      document.cookie = '_fbp=fb.1.1700000000.999888; path=/';
      sendGa4('page_view', 'G100', '13p3p3p3p5l1');
      sendMeta('PageView');
      document.getElementById('cmp-reject').addEventListener('click', function () {
        sendMeta('PageView');
      });
      document.getElementById('cmp-accept').addEventListener('click', function () {
        gtag('consent', 'update', { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
        sendGa4('page_view', 'G111', '13r3r3r3r5l1');
      });
    </script>
  `));
});

await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
const port = server.address().port;
const origin = `http://127.0.0.1:${port}`;

try {
  console.log('=== 1) Compliant fixture (expected: PASS, exit 0) ===');
  const passRun = await runCli(cliPath, [
    'check', `${origin}/compliant`, '--accept', '#cmp-accept', '--reject', '#cmp-reject', '--format', 'text'
  ]);
  process.stdout.write(passRun.stdout || '');
  if (passRun.stderr) process.stderr.write(passRun.stderr);
  console.log(`Exit code: ${passRun.status}\n`);

  console.log('=== 2) Broken staging fixture (expected: FAIL, exit 1) ===');
  const failRun = await runCli(cliPath, [
    'check', `${origin}/broken`, '--accept', '#cmp-accept', '--reject', '#cmp-reject', '--format', 'text'
  ]);
  process.stdout.write(failRun.stdout || '');
  if (failRun.stderr) process.stderr.write(failRun.stderr);
  console.log(`Exit code: ${failRun.status}`);

  if (passRun.status !== 0 || failRun.status !== 1) {
    process.exitCode = 1;
  }
} finally {
  server.close();
}
