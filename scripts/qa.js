'use strict';

/** QA nhanh: 4 người, kiểm tra lỗi console + vào lại sau khi tải lại trang. */

const { chromium, devices } = require('playwright');
const path = require('node:path');

const BASE = 'http://127.0.0.1:4321';
const OUT = path.join(__dirname, '..', 'shots');
const NAMES = ['Huy', 'Mai', 'Bảo', 'Linh'];
const errors = [];

(async () => {
  const browser = await chromium.launch();
  const pages = [];
  let code = '';

  for (let i = 0; i < NAMES.length; i++) {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`[${NAMES[i]}] console: ${m.text()}`);
    });
    page.on('pageerror', (e) => errors.push(`[${NAMES[i]}] crash: ${e.message}`));

    await page.goto(BASE);
    await page.fill('#nameInput', NAMES[i]);
    if (i === 0) {
      await page.click('#createBtn');
      await page.waitForSelector('#screen-lobby.active');
      code = (await page.textContent('#lobbyCode')).trim();
    } else {
      await page.fill('#codeInput', code);
      await page.click('#joinBtn');
      await page.waitForSelector('#screen-lobby.active');
    }
    pages.push(page);
  }

  await pages[0].screenshot({ path: path.join(OUT, '7-lobby-4.png') });
  await pages[0].click('#startBtn');
  await pages[0].waitForSelector('#screen-game.active');

  const step = async () => {
    for (const page of pages) {
      await page.evaluate(() => {
        const pick = document.querySelector('.tray-item.usable');
        if (pick) return pick.click();
        const draw = document.querySelector('#drawBtn:not([hidden])');
        if (draw && !draw.disabled) draw.click();
      });
    }
    await pages[0].waitForTimeout(450);
  };

  for (let i = 0; i < 14; i++) await step();
  await pages[0].screenshot({ path: path.join(OUT, '9-four-players.png') });

  // Người không phải lượt xem gì?
  const watcher = pages.find(async () => true);
  await pages[1].screenshot({ path: path.join(OUT, '10-watch.png'), fullPage: false });

  // Tải lại trang giữa ván: phải vào lại đúng ghế
  const before = await pages[2].textContent('#turnBadge');
  await pages[2].reload();
  await pages[2].waitForSelector('#screen-game.active', { timeout: 8000 }).catch(() => {});
  const backInGame = await pages[2].locator('#screen-game.active').count();
  const sameSeat = await pages[2].evaluate(() => document.querySelectorAll('.tray-item').length);
  console.log('Vào lại sau reload:', backInGame === 1, '| số thỏ trong khay:', sameSeat, '| badge trước:', before.trim());

  console.log(errors.length ? 'LỖI:\n' + errors.join('\n') : 'Không có lỗi console.');
  await browser.close();
})();
