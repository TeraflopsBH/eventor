import assert from 'node:assert/strict';

/** Hold a genuine authorized200 across committed logout, then release it. */
export async function verifyStudioLateReplies({ login, open, contexts, title, templateId, organizationId, t, origin }) {
  for (const kind of ['library', 'detail', 'preview', 'test-review', 'test-history', 'save']) {
    const context = await login('preparer'), { page, panel } = await open(context);
    await panel.getByRole('button').filter({ hasText: title }).first().click();
    await panel.locator('xpath=self::*[@aria-busy="false"]').waitFor();
    const button = name => panel.getByRole('button', { name, exact: true });
    if (kind === 'save') {
      await button(t('Use this version as a new draft', 'Koristi ovu verziju za novi nacrt')).click();
      await panel.getByLabel(t('Autosave valid draft edits after a short pause', 'Automatski čuvaj valjane izmjene nacrta nakon kratke pauze'), { exact: true }).uncheck();
      await panel.getByLabel(t('Template name', 'Naziv predloška'), { exact: true }).fill(title + ' private late save');
      await panel.getByLabel(t('Reason for manual save or reviewed action', 'Razlog ručnog čuvanja ili pregledane radnje'), { exact: true }).fill('Synthetic late authorized save');
    }
    const matches = request => {
      const path = new URL(request.url()).pathname;
      if (!path.includes('/email-studio/')) return false;
      if (kind === 'library') return request.method() === 'GET' && path.endsWith('/templates');
      if (kind === 'detail') return request.method() === 'GET' && path.endsWith('/templates/' + templateId);
      if (kind === 'preview') return path.endsWith('/preview');
      if (kind === 'test-review') return path.endsWith('/self-test-review');
      if (kind === 'test-history') return request.method() === 'GET' && path.endsWith('/self-tests');
      return request.method() === 'POST' && path.endsWith('/commands') && request.postDataJSON()?.action === 'save';
    };
    let authorized, release, completed;
    const held = new Promise(resolve => { authorized = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    const delivered = new Promise(resolve => { completed = resolve; });
    let intercepted = false;
    await page.route('**/api/organizations/**/email-studio/**', async route => {
      if (intercepted || !matches(route.request())) return route.continue();
      intercepted = true;
      const response = await route.fetch();
      authorized({ status: response.status(), body: await response.text() });
      await gate;
      try { await route.fulfill({ response }); } finally { completed(); }
    });
    const response = page.waitForResponse(r => matches(r.request()));
    const operation = kind === 'detail' ? t('Load current saved version', 'Učitaj trenutnu sačuvanu verziju')
      : kind === 'preview' ? t('Synthetic preview', 'Sintetički pregled')
      : kind === 'test-review' ? t('Review published self-test', 'Pregledaj test objavljenog sadržaja')
      : kind === 'save' ? t('Save draft now', 'Sačuvaj nacrt sada')
      : t('Refresh library and test history', 'Osvježi biblioteku i historiju testova');
    await button(operation).click();
    let timer;
    const actual = await Promise.race([held, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('No authorized late ' + kind)), 15000); })]).finally(() => clearTimeout(timer));
    assert.equal(actual.status, 200, actual.body);
    const logout = page.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/session' && r.request().method() === 'DELETE');
    await page.getByRole('button', { name: t('Sign out', 'Odjava'), exact: true }).click();
    await page.locator('form.login-panel').waitFor();
    assert.equal((await logout).status(), 204);
    assert.equal(await page.getByTestId('email-studio-workspace').count(), 0);
    release(); await delivered; assert.equal((await response).status(), 200);
    // Flush the response body and scheduled component updates without a timing-only sleep.
    await (await response).finished(); await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.getByTestId('email-studio-workspace').count(), 0);
    assert.equal(await page.locator('iframe').count(), 0);
    assert.ok(!(await page.locator('body').innerText()).includes(title));
    assert.ok(!(await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))).includes(title));
    const fresh = await context.request.get(origin + '/api/organizations/' + organizationId + '/email-studio/context');
    assert.equal(fresh.status(), 401);
    await context.close(); contexts.splice(contexts.indexOf(context), 1);
    console.log('PASS committed logout clears private Studio state before and after authorized late200 ' + kind);
  }
}
