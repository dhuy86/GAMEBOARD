'use strict';

/** 4 người chơi tới hết ván, chụp màn hình kết thúc: node scripts/shots-end.js */

const { chromium, devices } = require('playwright');
const path = require('node:path');

const BASE = process.env.BASE || 'http://127.0.0.1:4321';
const OUT = path.join(__dirname, '..', 'shots');
const NAMES = ['Huy', 'Mai', 'Bảo', 'Linh'];

(async () => {
  const browser = await chromium.launch();
  const pages = [];

  for (let i = 0; i < NAMES.length; i++) {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    const page = await ctx.newPage();
    await page.goto(BASE);
    await page.fill('#nameInput', NAMES[i]);

    if (i === 0) {
      await page.click('#createBtn');
      await page.waitForSelector('#screen-lobby.active');
      var code = (await page.textContent('#lobbyCode')).trim();
    } else {
      await page.fill('#codeInput', code);
      await page.click('#joinBtn');
      await page.waitForSelector('#screen-lobby.active');
    }
    pages.push(page);
  }

  await pages[0].waitForTimeout(400);
  await pages[0].screenshot({ path: path.join(OUT, '7-lobby-4.png') });

  await pages[0].click('#startBtn');
  await pages[0].waitForSelector('#screen-game.active');

  let over = false;
  for (let tick = 0; tick < 300 && !over; tick++) {
    for (const page of pages) {
      const done = await page.evaluate(() => !document.querySelector('#overlay').hidden);
      if (done) {
        over = true;
        break;
      }
      await page.evaluate(() => {
        const pick = document.querySelector('.tray-item.usable');
        if (pick) return pick.click();
        const draw = document.querySelector('#drawBtn:not([hidden])');
        if (draw && !draw.disabled) draw.click();
      });
    }
    await pages[0].waitForTimeout(420);
  }

  await pages[0].waitForTimeout(800);
  await pages[0].screenshot({ path: path.join(OUT, '8-game-over.png') });
  console.log('Xong, ván kết thúc:', over, 'phòng', code);
  await browser.close();
})();
