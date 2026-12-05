import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Route } from 'playwright';

export interface DualFixtureServer {
  mainOrigin: string;
  iframeOrigin: string;
  close: () => Promise<void>;
}

function sendHtml(res: ServerResponse, html: string): void {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

const HELPER_SCRIPT = `
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  function sendGa4(eventName, gcs, gcd, extraQuery) {
    const q = extraQuery ? '&' + extraQuery : '';
    fetch('https://www.google-analytics.com/g/collect?v=2&tid=G-TEST1234&en=' + encodeURIComponent(eventName) + '&gcs=' + gcs + '&gcd=' + gcd + q, { mode: 'no-cors' });
  }
  function sendMeta(ev, extraQuery) {
    const q = extraQuery ? '&' + extraQuery : '';
    fetch('https://www.facebook.com/tr/?id=9988776655&ev=' + encodeURIComponent(ev) + q, { mode: 'no-cors' });
  }
</script>
`;

function pageTemplate(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>${HELPER_SCRIPT}</head><body><h1>${title}</h1>${body}</body></html>`;
}

function makeMainHandler(getIframeOrigin: () => string) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const urlPath = (req.url ?? '/').split('?')[0];

    // 1. Compliant baseline
    if (urlPath === '/compliant') {
      return sendHtml(
        res,
        pageTemplate(
          'Compliant Baseline',
          `
          <div id="cmp-banner" style="padding:16px;border:1px solid #333;">
            <p>We use cookies to improve your experience.</p>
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

            document.getElementById('cmp-reject').addEventListener('click', () => {
              gtag('consent', 'update', {
                ad_storage: 'denied',
                analytics_storage: 'denied',
                ad_user_data: 'denied',
                ad_personalization: 'denied'
              });
              sendGa4('consent_rejected', 'G100', '13q3q3q3q5l1');
              document.getElementById('cmp-banner').style.display = 'none';
            });

            document.getElementById('cmp-accept').addEventListener('click', () => {
              gtag('consent', 'update', {
                ad_storage: 'granted',
                analytics_storage: 'granted',
                ad_user_data: 'granted',
                ad_personalization: 'granted'
              });
              document.cookie = '_ga=GA1.1.111222.333444; path=/';
              document.cookie = '_fbp=fb.1.1700000000.123456; path=/';
              sendGa4('page_view', 'G111', '13r3r3r3r5l1');
              sendGa4('add_to_cart', 'G111', '13r3r3r3r5l1', 'ep.currency=USD&epn.value=49.99');
              sendMeta('PageView', 'eid=evt_pv_1');
              window.dataLayer.push({
                event: 'add_to_cart',
                ecommerce: { currency: 'USD', value: 49.99, items: [{ item_id: 'SKU-1' }] }
              });
              document.getElementById('cmp-banner').style.display = 'none';
            });
          </script>`
        )
      );
    }

    // 2. Race condition: gtm.js fires BEFORE consent default
    if (urlPath === '/race-condition') {
      return sendHtml(
        res,
        pageTemplate(
          'Race Condition Site',
          `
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
            sendGa4('page_view', 'G100', '13p3p3p3p5l1');
            document.getElementById('cmp-accept').addEventListener('click', () => {
              gtag('consent', 'update', {
                ad_storage: 'granted',
                analytics_storage: 'granted',
                ad_user_data: 'granted',
                ad_personalization: 'granted'
              });
              sendGa4('page_view', 'G111', '13r3r3r3r5l1');
            });
          </script>`
        )
      );
    }

    // 3. Meta Pixel pre-consent and post-reject leak
    if (urlPath === '/meta-leak') {
      return sendHtml(
        res,
        pageTemplate(
          'Meta Pixel Leak Site',
          `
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
            window.dataLayer.push({ event: 'gtm.js' });
            document.cookie = '_fbp=fb.1.999999.888888; path=/';
            sendMeta('PageView');
            document.getElementById('cmp-reject').addEventListener('click', () => {
              sendMeta('PageView');
            });
            document.getElementById('cmp-accept').addEventListener('click', () => {
              gtag('consent', 'update', {
                ad_storage: 'granted',
                analytics_storage: 'granted',
                ad_user_data: 'granted',
                ad_personalization: 'granted'
              });
              sendGa4('page_view', 'G111', '13r3r3r3r5l1');
            });
          </script>`
        )
      );
    }

    // 4. Legacy Consent Mode v1 (missing ad_user_data & ad_personalization, wire gcd=13p3p3l3l5)
    if (urlPath === '/v1-legacy') {
      return sendHtml(
        res,
        pageTemplate(
          'Legacy Consent Mode v1',
          `
          <div id="cmp-banner">
            <button id="cmp-reject">Reject All</button>
            <button id="cmp-accept">Accept All</button>
          </div>
          <script>
            gtag('consent', 'default', {
              ad_storage: 'denied',
              analytics_storage: 'denied'
            });
            window.dataLayer.push({ event: 'gtm.js' });
            sendGa4('page_view', 'G100', '13p3p3l3l5');
            document.getElementById('cmp-accept').addEventListener('click', () => {
              gtag('consent', 'update', {
                ad_storage: 'granted',
                analytics_storage: 'granted'
              });
              sendGa4('page_view', 'G111', '13r3r3l3l5');
            });
          </script>`
        )
      );
    }

    // 5. DataLayer broken ecommerce schema (missing currency & value)
    if (urlPath === '/datalayer-broken') {
      return sendHtml(
        res,
        pageTemplate(
          'Broken DataLayer Schema',
          `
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
            window.dataLayer.push({ event: 'gtm.js' });
            sendGa4('page_view', 'G100', '13p3p3p3p5l1');
            document.getElementById('cmp-accept').addEventListener('click', () => {
              gtag('consent', 'update', {
                ad_storage: 'granted',
                analytics_storage: 'granted',
                ad_user_data: 'granted',
                ad_personalization: 'granted'
              });
              sendGa4('page_view', 'G111', '13r3r3r3r5l1');
              window.dataLayer.push({
                event: 'add_to_cart',
                ecommerce: { items: [{ item_id: 'SKU-1' }] }
              });
            });
          </script>`
        )
      );
    }

    // 6a. Cookiebot preset fixture
    if (urlPath === '/cookiebot') {
      return sendHtml(
        res,
        pageTemplate(
          'Cookiebot Fixture',
          `
          <div id="CybotCookiebotDialog">
            <button id="CybotCookiebotDialogBodyButtonDecline">Deny</button>
            <button id="CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll">Allow all</button>
          </div>
          <script>
            gtag('consent', 'default', {
              ad_storage: 'denied',
              analytics_storage: 'denied',
              ad_user_data: 'denied',
              ad_personalization: 'denied'
            });
            window.dataLayer.push({ event: 'gtm.js' });
            sendGa4('page_view', 'G100', '13p3p3p3p5l1');
            document.getElementById('CybotCookiebotDialogBodyButtonDecline').addEventListener('click', () => {
              gtag('consent', 'update', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
              sendGa4('consent_rejected', 'G100', '13q3q3q3q5l1');
            });
            document.getElementById('CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll').addEventListener('click', () => {
              gtag('consent', 'update', { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
              sendGa4('page_view', 'G111', '13r3r3r3r5l1');
            });
          </script>`
        )
      );
    }

    // 6b. OneTrust preset fixture
    if (urlPath === '/onetrust') {
      return sendHtml(
        res,
        pageTemplate(
          'OneTrust Fixture',
          `
          <div id="onetrust-banner-sdk">
            <button id="onetrust-reject-all-handler">Reject All</button>
            <button id="onetrust-accept-btn-handler">Accept All Cookies</button>
          </div>
          <script>
            gtag('consent', 'default', {
              ad_storage: 'denied',
              analytics_storage: 'denied',
              ad_user_data: 'denied',
              ad_personalization: 'denied'
            });
            window.dataLayer.push({ event: 'gtm.js' });
            sendGa4('page_view', 'G100', '13p3p3p3p5l1');
            document.getElementById('onetrust-reject-all-handler').addEventListener('click', () => {
              gtag('consent', 'update', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
              sendGa4('consent_rejected', 'G100', '13q3q3q3q5l1');
            });
            document.getElementById('onetrust-accept-btn-handler').addEventListener('click', () => {
              gtag('consent', 'update', { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
              sendGa4('page_view', 'G111', '13r3r3r3r5l1');
            });
          </script>`
        )
      );
    }

    // 7. Open Shadow DOM CMP fixture (Usercentrics v2 style)
    if (urlPath === '/shadow-dom-cmp') {
      return sendHtml(
        res,
        pageTemplate(
          'Open Shadow DOM CMP',
          `
          <div id="usercentrics-root"></div>
          <script>
            gtag('consent', 'default', {
              ad_storage: 'denied',
              analytics_storage: 'denied',
              ad_user_data: 'denied',
              ad_personalization: 'denied'
            });
            window.dataLayer.push({ event: 'gtm.js' });
            sendGa4('page_view', 'G100', '13p3p3p3p5l1');

            const host = document.getElementById('usercentrics-root');
            const shadow = host.attachShadow({ mode: 'open' });
            shadow.innerHTML = \`
              <div class="uc-banner" style="padding:12px;border:2px solid #0055aa;">
                <p>Privacy Settings (Shadow DOM)</p>
                <button data-testid="uc-deny-all-button">Deny</button>
                <button data-testid="uc-accept-all-button">Accept All</button>
              </div>
            \`;

            shadow.querySelector('[data-testid="uc-deny-all-button"]').addEventListener('click', () => {
              gtag('consent', 'update', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
              sendGa4('consent_rejected', 'G100', '13q3q3q3q5l1');
              shadow.querySelector('.uc-banner').style.display = 'none';
            });

            shadow.querySelector('[data-testid="uc-accept-all-button"]').addEventListener('click', () => {
              gtag('consent', 'update', { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
              sendGa4('page_view', 'G111', '13r3r3r3r5l1');
              shadow.querySelector('.uc-banner').style.display = 'none';
            });
          </script>`
        )
      );
    }

    // 8. Cross-Origin iframe CMP fixture (port1 main -> port2 iframe + postMessage)
    if (urlPath === '/cross-origin-iframe-cmp') {
      const iframeSrc = `${getIframeOrigin()}/iframe-banner`;
      return sendHtml(
        res,
        pageTemplate(
          'Cross-Origin iframe CMP',
          `
          <iframe id="sp-message-iframe" src="${iframeSrc}" width="500" height="200"></iframe>
          <script>
            gtag('consent', 'default', {
              ad_storage: 'denied',
              analytics_storage: 'denied',
              ad_user_data: 'denied',
              ad_personalization: 'denied'
            });
            window.dataLayer.push({ event: 'gtm.js' });
            sendGa4('page_view', 'G100', '13p3p3p3p5l1');

            window.addEventListener('message', (ev) => {
              if (!ev.data || ev.data.type !== 'CMP_DECISION') return;
              if (ev.data.choice === 'reject') {
                gtag('consent', 'update', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
                sendGa4('consent_rejected', 'G100', '13q3q3q3q5l1');
              } else if (ev.data.choice === 'accept') {
                gtag('consent', 'update', { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
                sendGa4('page_view', 'G111', '13r3r3r3r5l1');
              }
            });
          </script>`
        )
      );
    }

    // 9. Two-Layer Reject CMP fixture
    if (urlPath === '/two-layer-reject') {
      return sendHtml(
        res,
        pageTemplate(
          'Two-Layer Reject CMP',
          `
          <div id="layer1-banner" style="padding:16px;border:1px solid #444;">
            <p>Cookie Notice</p>
            <button id="cmp-manage-prefs">Manage Preferences</button>
            <button id="cmp-accept-btn">Accept All</button>
          </div>
          <div id="layer2-modal" style="display:none;padding:16px;border:2px solid #900;">
            <p>Preference Center</p>
            <button id="cmp-save-reject">Confirm Reject All</button>
          </div>
          <script>
            gtag('consent', 'default', {
              ad_storage: 'denied',
              analytics_storage: 'denied',
              ad_user_data: 'denied',
              ad_personalization: 'denied'
            });
            window.dataLayer.push({ event: 'gtm.js' });
            sendGa4('page_view', 'G100', '13p3p3p3p5l1');

            document.getElementById('cmp-manage-prefs').addEventListener('click', () => {
              document.getElementById('layer2-modal').style.display = 'block';
            });
            document.getElementById('cmp-save-reject').addEventListener('click', () => {
              gtag('consent', 'update', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
              sendGa4('consent_rejected', 'G100', '13q3q3q3q5l1');
              document.getElementById('layer2-modal').style.display = 'none';
              document.getElementById('layer1-banner').style.display = 'none';
            });
            document.getElementById('cmp-accept-btn').addEventListener('click', () => {
              gtag('consent', 'update', { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
              sendGa4('page_view', 'G111', '13r3r3r3r5l1');
              document.getElementById('layer1-banner').style.display = 'none';
            });
          </script>`
        )
      );
    }

    // Bonus multi-step ecommerce funnel fixture (PDP -> Checkout)
    if (urlPath === '/shop/item') {
      return sendHtml(
        res,
        pageTemplate(
          'Shop PDP',
          `
          <div id="CybotCookiebotDialog">
            <button id="CybotCookiebotDialogBodyButtonDecline">Deny</button>
            <button id="CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll">Allow all</button>
          </div>
          <button id="btn-atc">Add To Cart</button>
          <a id="link-checkout" href="/shop/checkout">Go to Checkout</a>
          <script>
            gtag('consent', 'default', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
            window.dataLayer.push({ event: 'gtm.js' });
            sendGa4('page_view', 'G100', '13p3p3p3p5l1');
            let granted = false;
            document.getElementById('CybotCookiebotDialogBodyButtonDecline').addEventListener('click', () => {
              gtag('consent', 'update', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
              sendGa4('consent_rejected', 'G100', '13q3q3q3q5l1');
              document.getElementById('CybotCookiebotDialog').style.display = 'none';
            });
            document.getElementById('CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll').addEventListener('click', () => {
              granted = true;
              localStorage.setItem('consent_granted', '1');
              gtag('consent', 'update', { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
              sendGa4('view_item', 'G111', '13r3r3r3r5l1', 'ep.currency=USD&epn.value=129.00');
              sendMeta('ViewContent', 'eid=evt_vc_1&cd[currency]=USD&cd[value]=129.00');
              document.getElementById('CybotCookiebotDialog').style.display = 'none';
            });
            document.getElementById('btn-atc').addEventListener('click', () => {
              if (!granted) return;
              sendGa4('add_to_cart', 'G111', '13r3r3r3r5l1', 'ep.currency=USD&epn.value=129.00&ep.event_id=evt_atc_1');
              sendMeta('AddToCart', 'eid=evt_atc_1&cd[currency]=USD&cd[value]=129.00');
              window.dataLayer.push({ event: 'add_to_cart', ecommerce: { currency: 'USD', value: 129.00 } });
            });
          </script>`
        )
      );
    }

    if (urlPath === '/shop/checkout') {
      return sendHtml(
        res,
        pageTemplate(
          'Shop Checkout',
          `
          <button id="btn-purchase">Complete Purchase</button>
          <script>
            const granted = localStorage.getItem('consent_granted') === '1';
            gtag('consent', 'default', { ad_storage: 'denied', analytics_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
            if (granted) {
              gtag('consent', 'update', { ad_storage: 'granted', analytics_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted' });
              sendGa4('begin_checkout', 'G111', '13r3r3r3r5l1', 'ep.currency=USD&epn.value=129.00');
            }
            document.getElementById('btn-purchase').addEventListener('click', () => {
              sendGa4('purchase', 'G111', '13r3r3r3r5l1', 'ep.currency=USD&epn.value=129.00&ep.event_id=evt_buy_1');
              sendMeta('Purchase', 'eid=evt_buy_1&cd[currency]=USD&cd[value]=129.00');
              window.dataLayer.push({ event: 'purchase', ecommerce: { transaction_id: 'TX-100', currency: 'USD', value: 129.00 } });
            });
          </script>`
        )
      );
    }

    res.writeHead(404);
    res.end('Not found');
  };
}

function iframeHandler(req: IncomingMessage, res: ServerResponse): void {
  const urlPath = (req.url ?? '/').split('?')[0];
  if (urlPath === '/iframe-banner') {
    return sendHtml(
      res,
      `<!doctype html><html><body>
        <div id="sp-banner">
          <p>Cross-Origin Consent Frame</p>
          <button id="iframe-reject-btn">Reject All</button>
          <button id="iframe-accept-btn">Accept All</button>
        </div>
        <script>
          document.getElementById('iframe-reject-btn').addEventListener('click', () => {
            window.parent.postMessage({ type: 'CMP_DECISION', choice: 'reject' }, '*');
          });
          document.getElementById('iframe-accept-btn').addEventListener('click', () => {
            window.parent.postMessage({ type: 'CMP_DECISION', choice: 'accept' }, '*');
          });
        </script>
      </body></html>`
    );
  }
  res.writeHead(404);
  res.end('Not found');
}

function listenOnRandomPort(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve(addr.port);
    });
  });
}

export async function startDualFixtureServer(): Promise<DualFixtureServer> {
  let iframeOrigin = '';
  const mainServer = createServer(makeMainHandler(() => iframeOrigin));
  const iframeServer = createServer(iframeHandler);

  const iframePort = await listenOnRandomPort(iframeServer);
  iframeOrigin = `http://127.0.0.1:${iframePort}`;
  const mainPort = await listenOnRandomPort(mainServer);
  const mainOrigin = `http://127.0.0.1:${mainPort}`;

  return {
    mainOrigin,
    iframeOrigin,
    close: async () => {
      await Promise.all([
        new Promise<void>((r) => mainServer.close(() => r())),
        new Promise<void>((r) => iframeServer.close(() => r()))
      ]);
    }
  };
}

export async function offlineTrackerRouteInterceptor(route: Route): Promise<boolean> {
  const url = route.request().url();
  if (
    url.includes('google-analytics.com') ||
    url.includes('googletagmanager.com') ||
    url.includes('facebook.com') ||
    url.includes('connect.facebook.net')
  ) {
    await route.fulfill({ status: 204, body: '' });
    return true;
  }
  return false;
}
