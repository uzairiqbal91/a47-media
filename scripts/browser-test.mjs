import { chromium } from 'playwright';

const CHROME_PATH = '/Users/andreteow/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const BASE_URL = 'http://localhost:3001';

const results = [];
function log(test, status, details = '') {
  const icon = status === 'PASS' ? '[PASS]' : status === 'FAIL' ? '[FAIL]' : '[WARN]';
  console.log(`${icon} ${test}${details ? ': ' + details : ''}`);
  results.push({ test, status, details });
}

function collectConsoleErrors(page) {
  const errors = [];
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', err => errors.push(err.message));
  return errors;
}

(async () => {
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });

  try {
    // ============ TEST 1: LOGIN ============
    console.log('\n=== TEST 1: Login ===');
    const loginPage = await context.newPage();
    const loginErrors = collectConsoleErrors(loginPage);

    await loginPage.goto(`${BASE_URL}/auth/login`, { waitUntil: 'networkidle', timeout: 30000 });
    console.log('Login page URL:', loginPage.url());
    await loginPage.screenshot({ path: '/tmp/test-01-login-page.png' });

    // Look for login form elements
    const emailInput = await loginPage.$('input[type="email"], input[name="email"], input[placeholder*="email" i]');
    const passwordInput = await loginPage.$('input[type="password"], input[name="password"]');

    if (emailInput && passwordInput) {
      log('Login page renders', 'PASS', 'Email and password fields found');

      await emailInput.fill('andreteow01@gmail.com');
      await passwordInput.fill('Test1234!');
      await loginPage.screenshot({ path: '/tmp/test-02-filled-form.png' });

      // Find and click submit
      const submitBtn = await loginPage.$('button[type="submit"]');
      if (submitBtn) {
        await submitBtn.click();
        // Wait for navigation after login
        try {
          await loginPage.waitForURL('**/dashboard/**', { timeout: 15000 });
        } catch (e) {
          // Also try workspace URL pattern
          try {
            await loginPage.waitForURL('**/w/**', { timeout: 5000 });
          } catch (e2) {
            await loginPage.waitForTimeout(3000);
          }
        }

        const afterLoginUrl = loginPage.url();
        console.log('URL after login:', afterLoginUrl);
        await loginPage.screenshot({ path: '/tmp/test-03-after-login.png' });

        if (afterLoginUrl.includes('/dashboard') || afterLoginUrl.includes('/w/') || afterLoginUrl.includes('/mission-control')) {
          log('Login succeeds', 'PASS', `Redirected to ${afterLoginUrl}`);
        } else {
          const errorEl = await loginPage.$('.text-destructive, .text-red-500, [role="alert"]');
          const errorText = errorEl ? await errorEl.textContent() : null;
          log('Login succeeds', 'FAIL', `Still at ${afterLoginUrl}${errorText ? ', error: ' + errorText : ''}`);
        }
      } else {
        log('Login form submit', 'FAIL', 'No submit button found');
      }
    } else {
      const bodyText = await loginPage.$eval('body', el => el.innerText.substring(0, 500));
      console.log('Login page body:', bodyText);
      log('Login page renders', 'FAIL', 'No email/password fields found');
    }

    if (loginErrors.length > 0) {
      log('Login page console errors', 'WARN', loginErrors.slice(0, 3).join('; '));
    } else {
      log('Login page console errors', 'PASS', 'No errors');
    }

    // ============ TEST 2: TEMPLATE LIBRARY ============
    console.log('\n=== TEST 2: Template Library ===');
    const templateErrors = collectConsoleErrors(loginPage);

    await loginPage.goto(`${BASE_URL}/dashboard/templates`, { waitUntil: 'networkidle', timeout: 30000 });
    await loginPage.waitForTimeout(3000);
    await loginPage.screenshot({ path: '/tmp/test-04-templates.png' });

    const templatesUrl = loginPage.url();
    console.log('Templates page URL:', templatesUrl);

    if (templatesUrl.includes('/templates')) {
      log('Templates page loads', 'PASS', `URL: ${templatesUrl}`);

      // Check body content
      const bodyText = await loginPage.$eval('body', el => el.innerText.substring(0, 2000));
      console.log('Templates page content (first 500 chars):', bodyText.substring(0, 500));

      // Check for template cards
      const templateCards = await loginPage.$$('[class*="card"], [class*="template"], [data-testid*="template"]');
      if (templateCards.length > 0) {
        log('Template cards render', 'PASS', `${templateCards.length} card-like elements found`);
      } else {
        if (bodyText.toLowerCase().includes('template') || bodyText.toLowerCase().includes('no template')) {
          log('Template cards render', 'WARN', 'Template text found but no card elements detected');
        } else {
          log('Template cards render', 'FAIL', 'No template content found');
        }
      }
    } else {
      log('Templates page loads', 'FAIL', `Redirected to ${templatesUrl}`);
    }

    // Check for error overlay
    const hasErrorOverlay = await loginPage.$('[data-nextjs-dialog], .nextjs-container-errors-header');
    if (hasErrorOverlay) {
      const errorText = await hasErrorOverlay.textContent();
      log('Templates page error overlay', 'FAIL', errorText.substring(0, 200));
    }

    if (templateErrors.length > 0) {
      log('Templates page console errors', 'WARN', templateErrors.slice(0, 3).join('; ').substring(0, 300));
    } else {
      log('Templates page console errors', 'PASS', 'No errors');
    }

    // ============ TEST 3: Extract cookies for API tests ============
    console.log('\n=== Extracting cookies for API tests ===');
    const cookies = await context.cookies();
    const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');
    console.log('Cookie names:', cookies.map(c => c.name).join(', '));
    const { writeFileSync } = await import('fs');
    writeFileSync('/tmp/test-cookies.txt', cookieHeader);

    // ============ TEST 4: Template Editor ============
    console.log('\n=== TEST 4: Template Editor ===');
    // Get template IDs from API
    const apiRes = await loginPage.evaluate(async () => {
      try {
        const res = await fetch('/api/figma/templates');
        const data = await res.json();
        return { status: res.status, data };
      } catch (e) {
        return { error: e.message };
      }
    });
    console.log('Templates API status:', apiRes.status, '| count:', Array.isArray(apiRes.data) ? apiRes.data.length : 'N/A');

    if (apiRes.data && Array.isArray(apiRes.data) && apiRes.data.length > 0) {
      log('GET /api/figma/templates', 'PASS', `${apiRes.data.length} templates returned`);

      const templateId = apiRes.data[0].id;
      const templateName = apiRes.data[0].name || apiRes.data[0].title || 'unknown';
      console.log(`Opening editor for template: ${templateId} (${templateName})`);

      const editorErrors = collectConsoleErrors(loginPage);
      await loginPage.goto(`${BASE_URL}/dashboard/templates/${templateId}`, { waitUntil: 'networkidle', timeout: 30000 });
      await loginPage.waitForTimeout(5000);
      await loginPage.screenshot({ path: '/tmp/test-05-editor.png' });

      const editorUrl = loginPage.url();
      console.log('Editor URL:', editorUrl);

      if (editorUrl.includes(`/templates/${templateId}`) || editorUrl.includes('/templates/')) {
        log('Template editor loads', 'PASS', `URL: ${editorUrl}`);
      } else {
        log('Template editor loads', 'FAIL', `Redirected to ${editorUrl}`);
      }

      // Check for canvas/preview/iframe
      const canvas = await loginPage.$('canvas, [class*="canvas"], [class*="preview"], [class*="Preview"], iframe, svg[width]');
      if (canvas) {
        const tagName = await canvas.evaluate(el => el.tagName);
        log('Editor canvas/preview', 'PASS', `Found <${tagName}> element`);
      } else {
        const editorBodyText = await loginPage.$eval('body', el => el.innerText.substring(0, 1000));
        console.log('Editor body:', editorBodyText.substring(0, 500));
        log('Editor canvas/preview', 'WARN', 'No canvas/preview element detected');
      }

      // Check for layers
      const layerElements = await loginPage.$$('[class*="layer" i], [data-testid*="layer"], li[class*="Layer"], [class*="sidebar"] li');
      if (layerElements.length > 0) {
        log('Editor layer list', 'PASS', `${layerElements.length} layer elements`);
      } else {
        log('Editor layer list', 'WARN', 'No layer elements found');
      }

      // Error overlay check
      const editorOverlay = await loginPage.$('[data-nextjs-dialog]');
      if (editorOverlay) {
        const text = await editorOverlay.textContent();
        log('Editor error overlay', 'FAIL', text.substring(0, 200));
      }

      if (editorErrors.length > 0) {
        log('Editor console errors', 'WARN', editorErrors.slice(0, 3).join('; ').substring(0, 300));
      } else {
        log('Editor console errors', 'PASS', 'No errors');
      }
    } else {
      log('GET /api/figma/templates', apiRes.status === 401 ? 'FAIL' : 'WARN',
        `Status ${apiRes.status}: ${JSON.stringify(apiRes.data || apiRes.error).substring(0, 200)}`);
    }

    await loginPage.close();

  } catch (err) {
    console.error('Test script error:', err);
    log('Test execution', 'FAIL', err.message);
  } finally {
    await browser.close();
  }

  // ============ SUMMARY ============
  console.log('\n========================================');
  console.log('         TEST SUMMARY');
  console.log('========================================');
  const passes = results.filter(r => r.status === 'PASS').length;
  const fails = results.filter(r => r.status === 'FAIL').length;
  const warns = results.filter(r => r.status === 'WARN').length;
  console.log(`Total: ${results.length} | PASS: ${passes} | FAIL: ${fails} | WARN: ${warns}\n`);
  results.forEach(r => {
    const icon = r.status === 'PASS' ? '[PASS]' : r.status === 'FAIL' ? '[FAIL]' : '[WARN]';
    console.log(`  ${icon} ${r.test}${r.details ? '\n       ' + r.details : ''}`);
  });
  console.log('========================================');
})();
