// Visual + behavioural check of the public landing on the production build (vite preview).
// Usage: node landing-check.mjs <baseUrl> <outDir>
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const [base = 'http://localhost:4173', out = '.'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });

const FAKE_USER = { id: 'u1', email: 'marie@example.com', firstName: 'Marie', lastName: 'Tremblay', role: 'LEARNER', avatar: null };
const EXPECT = {
  fr: { lang: 'fr', signIn: 'Connexion', dashboard: 'Tableau de bord', price: '19 $ US', xof: '11 500', switch: 'English', switchHref: '/en', signInHref: '/auth/sign-in', dashboardHref: '/dashboard' },
  en: { lang: 'en', signIn: 'Sign in', dashboard: 'Dashboard', price: 'US$19', xof: '11,500', switch: 'Français', switchHref: '/', signInHref: '/auth/sign-in?lang=en', dashboardHref: '/dashboard?lang=en' },
};

// Mobile money offers as the API returns them to an eligible visitor (West Africa, no VPN).
const REGION_ELIGIBLE = {
  eligible: true,
  country: 'BJ',
  currency: 'XOF',
  offers: [
    { plan: 'STARTER', period: 'monthly', usdCents: 1900, xof: 11500 },
    { plan: 'STARTER', period: 'annual', usdCents: 19000, xof: 115000 },
    { plan: 'PRO', period: 'monthly', usdCents: 4900, xof: 29000 },
    { plan: 'PRO', period: 'annual', usdCents: 49000, xof: 290000 },
  ],
};
const REGION_ELSEWHERE = { eligible: false, country: 'CA', currency: null, offers: [] };

const results = [];
const browser = await chromium.launch();

for (const locale of ['fr', 'en']) {
  for (const logged of [false, true]) {
    for (const [w, h, tag] of [[1280, 900, 'desktop'], [375, 812, 'mobile']]) {
      const reducedMotion = locale === 'en' && !logged && tag === 'mobile' ? 'reduce' : 'no-preference';
      const context = await browser.newContext({ viewport: { width: w, height: h }, locale: locale === 'fr' ? 'fr-CA' : 'en-CA', reducedMotion });
      // Stub the API: session restore returns a learner, everything else is unauthorised.
      // Playwright checks routes last-registered first: the broad 401 stub goes first, the user stub wins.
      await context.route('**/api/v1/**', (route) => route.fulfill({ status: 401, json: { message: 'stub' } }));
      await context.route('**/users/me', (route) => route.fulfill({ json: FAKE_USER }));
      // Prices are shown only where mobile money is offered: desktop runs as an eligible visitor, mobile as one elsewhere.
      const eligible = tag === 'desktop';
      await context.route('**/billing/region', (route) => route.fulfill({ json: eligible ? REGION_ELIGIBLE : REGION_ELSEWHERE }));
      await context.route('**/socket.io/**', (route) => route.abort());
      if (logged) await context.addInitScript(() => localStorage.setItem('sim360_access_token', 'fake.' + btoa(JSON.stringify({ exp: 4102444800 })) + '.sig'));

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${base}${locale === 'en' ? '/en' : '/'}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(600);

      const exp = EXPECT[locale];
      const nav = page.locator('header');
      const checks = {
        htmlLang: (await page.evaluate(() => document.documentElement.lang)) === exp.lang,
        title: (await page.title()).includes('Simex pro'),
        hreflang: (await page.locator('link[rel="alternate"][hreflang]').count()) === 3,
        canonical: (await page.locator('link[rel="canonical"]').getAttribute('href'))?.endsWith(locale === 'en' ? '/en' : '/') ?? false,
        switcher: (await nav.locator(`a[hreflang]:has-text("${exp.switch}")`).first().getAttribute('href')) === exp.switchHref,
        authCta: logged
          ? (await nav.locator(`a[href="${exp.dashboardHref}"]`, { hasText: exp.dashboard }).count()) >= 1 && (await nav.locator(`a[href="${exp.signInHref}"]`).count()) === 0
          : (await nav.locator(`a[href="${exp.signInHref}"]`, { hasText: exp.signIn }).count()) >= 1 && (await nav.locator(`a[href="${exp.dashboardHref}"]`).count()) === 0,
        price: eligible
          ? await page.locator('#tarifs').innerText().then((t) => t.replace(/\s/g, ' ')).then((t) => t.includes(exp.price) && t.includes(exp.xof))
          : (await page.locator('#tarifs').count()) === 0 && (await page.locator('a[href$="#tarifs"]').count()) === 0,
        pricingLinks: eligible ? (await page.locator('header a[href$="#tarifs"]').count()) >= 1 : true,
        noFakeProof: !/BOUYGUES|KPMG|12 ?000|650\+/.test(await page.locator('body').innerText()),
        noDeadLinks: (await page.locator('footer a[href="#"]').count()) === 0,
        noIa: !/(^|[^A-Za-zÀ-ÿ])IA([^A-Za-zÀ-ÿ]|$)/.test(await page.locator('body').innerText()),
        noPageErrors: errors.length === 0,
        // The landing is prerendered at build time: the raw HTML already contains the page (no JS needed to paint).
        prerendered: await page.request.get(`${base}${locale === 'en' ? '/en' : '/'}`).then((r) => r.text()).then((t) => /<h1[\s>]/.test(t) && t.includes(`lang="${exp.lang}"`)),
        // Every landing image must exist (a missing file is hidden by onError, invisible to the eye).
        // Lazy images below the fold never load in a static viewport, so check the files over HTTP.
        imagesLoad: await (async () => {
          const srcs = await page.evaluate(() => [...document.querySelectorAll('img')].map((i) => i.currentSrc || i.src));
          if (srcs.length === 0) return false;
          const statuses = await Promise.all(srcs.map((src) => page.request.get(src).then((r) => r.status()).catch(() => 0)));
          return statuses.every((st) => st === 200);
        })(),
      };
      // Mobile: open the burger menu to screenshot it once
      if (tag === 'mobile') {
        await nav.locator('button[aria-expanded]').click();
        await page.waitForTimeout(300);
        checks.mobileMenuAuth = logged
          ? (await nav.locator(`a[href="${exp.dashboardHref}"]`, { hasText: exp.dashboard }).count()) >= 1
          : (await nav.locator(`a[href="${exp.signInHref}"]`, { hasText: exp.signIn }).count()) >= 1;
        await page.screenshot({ path: `${out}/${locale}-${logged ? 'logged' : 'guest'}-${tag}-menu.png` });
        await nav.locator('button[aria-expanded]').click();
      }
      await page.screenshot({ path: `${out}/${locale}-${logged ? 'logged' : 'guest'}-${tag}.png` });
      // The document itself does not scroll (html/body are h-full): capture key sections by anchor.
      if (tag === 'desktop') {
        for (const id of ['pilote', 'tarifs', 'faq']) {
          await page.locator(`#${id}`).scrollIntoViewIfNeeded();
          await page.waitForTimeout(700);
          await page.screenshot({ path: `${out}/${locale}-${logged ? 'logged' : 'guest'}-${tag}-${id}.png` });
        }
        await page.locator('footer').scrollIntoViewIfNeeded();
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${out}/${locale}-${logged ? 'logged' : 'guest'}-${tag}-footer.png` });
      }
      const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
      results.push({ case: `${locale} ${logged ? 'logged' : 'guest'} ${tag}${eligible ? ' eligible' : ' no-prices'}${reducedMotion === 'reduce' ? ' reduced-motion' : ''}`, failed, errors: errors.slice(0, 2) });
      await context.close();
    }
  }
}
await browser.close();

for (const r of results) console.log(`${r.failed.length ? 'FAIL' : 'ok  '} ${r.case}${r.failed.length ? '  → ' + r.failed.join(', ') : ''}${r.errors.length ? '  errors: ' + r.errors.join(' | ') : ''}`);
process.exit(results.some((r) => r.failed.length) ? 1 : 0);
