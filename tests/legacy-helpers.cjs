'use strict';
const assert=require('node:assert/strict');

async function start(page) {
  await page.waitForSelector('#upgrading',{state:'hidden',timeout:5000});
  // A reduced-motion intro can finish between the visibility check and a tap.
  await page.locator('#opening').evaluate(el=>{if(!el.hidden) el.click();});
  assert.ok(await page.isHidden('#opening'));
  assert.ok(await page.isVisible('#printPage'));
  assert.equal(await page.getAttribute('[data-tab=print]','aria-current'),'page');
  assert.ok(await page.isHidden('#designer'));
}

async function saveBoard(page) {
  await page.locator('#save').click();
  assert.ok(await page.isVisible('#workspaceSave'));
  assert.ok(await page.isEnabled('#saveConfirm'));
  await page.locator('#saveConfirm').click();
  assert.ok(await page.isHidden('#backdrop'));
  assert.equal(await page.locator('#save.dirty').count(),0);
}

module.exports={start,saveBoard};
