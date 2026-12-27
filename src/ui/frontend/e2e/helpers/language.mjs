// Tests that locate controls by their Russian labels must opt in on a fresh profile.
export async function ensureRu(page) {
  await page.waitForFunction(() => window.go?.main?.App?.GetSettings && window.runtime);
  const { language, theme } = await page.evaluate(() => window.go.main.App.GetSettings());
  await page.waitForFunction(([lang, mode]) =>
    document.documentElement.lang === lang && document.documentElement.dataset.theme === mode, [language, theme]);
  if (language === 'ru') return;
  await page.getByTestId('open-settings-btn').click();
  await page.getByTestId('settings-lang-ru').click();
  await page.locator('.settings-dialog footer button.primary').click();
  await page.waitForFunction(() => document.documentElement.lang === 'ru');
}
