const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

async function verify() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<div class="card"><button class="btn btn-primary">Salvar</button><button class="btn btn-danger">Excluir</button><span class="text-danger">Atrasada</span></div>');
    await page.addStyleTag({ path: path.resolve(__dirname, '../apps/web/app/globals.css') });
    await page.addStyleTag({ content: '* { transition: none !important }' });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      for (const theme of ['red', 'green', 'violet', 'light']) {
        await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
        const ratios = [];
        for (const selector of ['.btn-primary', '.btn-danger', '.text-danger']) {
          const element = page.locator(selector);
          await page.mouse.move(width - 1, 800);
          for (const state of selector === '.text-danger' ? ['normal'] : ['normal', 'focus', 'hover']) {
            if (state === 'hover') await element.hover();
            if (state === 'focus') await element.focus();
            const ratio = await element.evaluate(node => {
              function luminance(color) {
                return color.match(/\d+/g).slice(0, 3).reduce((sum, channel, index) => {
                  const x = Number(channel) / 255;
                  return sum + [0.2126, 0.7152, 0.0722][index] * (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
                }, 0);
              }
              const text = luminance(getComputedStyle(node).color);
              const fill = luminance(getComputedStyle(node.closest('button, .card')).backgroundColor);
              return (Math.max(text, fill) + 0.05) / (Math.min(text, fill) + 0.05);
            });
            assert.ok(ratio >= 4.5, [width, theme, selector, state, ratio].join(' '));
            ratios.push(ratio.toFixed(2));
          }
        }
        console.log(width, theme, ratios.join(' '));
      }
    }
  } finally { await browser.close(); }
}

verify().catch(error => { console.error(error); process.exitCode = 1; });
