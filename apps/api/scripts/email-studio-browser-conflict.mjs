import assert from 'node:assert/strict';

export async function verifyStudioConflict({ login, open, t, write }) {
  const first = await open(await login('preparer'));
  const button = (view, name) => view.panel.getByRole('button', { name, exact: true });
  const title = 'Synthetic independent conflict source';
  const autosave = view => view.panel.getByLabel(t('Autosave valid draft edits after a short pause', 'Automatski čuvaj valjane izmjene nacrta nakon kratke pauze'), { exact: true });
  const name = view => view.panel.getByLabel(t('Template name', 'Naziv predloška'), { exact: true });
  const reason = view => view.panel.getByLabel(t('Reason for manual save or reviewed action', 'Razlog ručnog čuvanja ili pregledane radnje'), { exact: true });
  await autosave(first).uncheck();
  await name(first).fill(title);
  await first.panel.getByRole('textbox', { name: t('Subject', 'Predmet'), exact: true }).fill('Synthetic conflict subject');
  await reason(first).fill('Synthetic conflict base');
  await write(first, t('Save draft now', 'Sačuvaj nacrt sada'), p => p.endsWith('/commands'));
  const second = await open(await login('preparer'));
  await second.panel.getByRole('button').filter({ hasText: title }).first().click();
  await second.panel.locator('xpath=self::*[@aria-busy="false"]').waitFor();
  await autosave(second).uncheck();
  await name(second).fill(title + ' local retained');
  await reason(second).fill('Synthetic stale local edit');
  await name(first).fill(title + ' remote committed');
  await reason(first).fill('Synthetic current independent edit');
  await write(first, t('Save draft now', 'Sačuvaj nacrt sada'), p => p.endsWith('/commands'));
  const stale = second.page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/commands'));
  await button(second, t('Save draft now', 'Sačuvaj nacrt sada')).click();
  assert.equal((await stale).status(), 409);
  await second.panel.getByRole('heading', { name: t('Compare current saved source', 'Uporedite trenutno sačuvani sadržaj'), exact: true }).waitFor();
  assert.equal(await name(second).inputValue(), title + ' local retained');
  assert.match(await second.panel.locator('[role="alert"] pre').innerText(), /remote committed/);
  second.page.once('dialog', dialog => dialog.accept());
  await button(second, t('Reload current state', 'Učitaj trenutno stanje')).click();
  await second.panel.locator('xpath=self::*[@aria-busy="false"]').waitFor();
  assert.equal(await name(second).inputValue(), title + ' remote committed');
  console.log('PASS two real browser sessions: stale save409 retains local source and exact action, compares current remote source, explicit confirmed reload');
}
