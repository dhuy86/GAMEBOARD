'use strict';

/** Chụp màn hình để kiểm tra giao diện: node scripts/shots.js */

const { chromium, devices } = require('playwright');
const path = require('node:path');

const BASE = process.env.BASE || 'http://127.0.0.1:4321';
const OUT = path.join(__dirname, '..', 'shots');

(async () => {
  const browser = await chromium.launch();
  const phoneA = await browser.newContext({ ...devices['iPhone 13'] });
  const phoneB = await browser.newContext({ ...devices['iPhone 13'] });

  const a = await phoneA.newPage();
  await a.goto(BASE);
  await a.waitForTimeout(400);
  await a.screenshot({ path: path.join(OUT, '1-entry.png') });

  await a.fill('#nameInput', 'Huy');
  await a.click('#createBtn');
  await a.waitForSelector('#screen-lobby.active');
  await a.waitForTimeout(600);
  const code = (await a.textContent('#lobbyCode')).trim();

  const b = await phoneB.newPage();
  await b.goto(BASE + '/?room=' + code);
  await b.fill('#nameInput', 'Mai');
  await b.click('#joinBtn');
  await b.waitForSelector('#screen-lobby.active');
  await a.waitForTimeout(500);
  await a.screenshot({ path: path.join(OUT, '2-lobby.png') });

  await a.click('#startBtn');
  await a.waitForSelector('#screen-game.active');
  await a.waitForTimeout(500);
  await a.screenshot({ path: path.join(OUT, '3-game-start.png') });

  // Chơi vài lượt cho bàn cờ có thỏ di chuyển
  let captured = false;
  for (let round = 0; round < 9; round++) {
    for (const page of [a, b]) {
      const draw = page.locator('#drawBtn');
      if (await draw.isVisible().catch(() => false)) {
        await draw.click().catch(() => {});
        await page.waitForTimeout(700);
        const pick = page.locator('.tray-item.usable').first();
        if (await pick.count()) {
          if (!captured) {
            captured = true;
            await page.screenshot({ path: path.join(OUT, '6-choose-rabbit.png') });
          }
          await pick.click().catch(() => {});
          await page.waitForTimeout(800);
        }
      }
    }
  }
  await a.waitForTimeout(400);
  await a.screenshot({ path: path.join(OUT, '4-game-mid.png') });
  await b.waitForTimeout(200);
  await b.screenshot({ path: path.join(OUT, '5-other-phone.png'), fullPage: true });

  console.log('Mã phòng:', code);
  await browser.close();
})();
