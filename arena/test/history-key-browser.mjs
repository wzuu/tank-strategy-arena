import assert from 'node:assert/strict';

export async function testHistoryKeyBrowser(page) {
  const access=page.locator('#historyAccess summary');
  const token=page.locator('#historyToken');
  async function openAccess() {
    await page.locator('#showHistory').click();
    await access.click();
    await page.locator('#issueHistoryKey:enabled').waitFor();
  }
  await openAccess();
  await page.locator('#issueHistoryKey').click();
  await token.waitFor();
  assert.equal(await token.getAttribute('type'),'password');
  const first=await token.inputValue();
  assert.ok(first.length>20);
  await page.locator('#showHistoryKey').click();
  assert.equal(await token.getAttribute('type'),'text');
  // Exercise the copy action without putting a test credential on the host clipboard.
  assert.equal(await page.evaluate(async()=>{
    const before=Object.getOwnPropertyDescriptor(navigator,'clipboard');
    let copied=false;
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      writeText:async value=>{copied=value===document.getElementById('historyToken').value;}
    }});
    try {
      document.getElementById('copyHistoryKey').click();
      await Promise.resolve();
      return copied;
    } finally {
      if (before) Object.defineProperty(navigator,'clipboard',before);
      else delete navigator.clipboard;
    }
  }),true);
  assert.equal(await page.evaluate(()=>{
    const raw=document.getElementById('historyToken').value;
    return [location.href,...Object.values(sessionStorage),...Object.values(localStorage)]
      .some(value=>value.includes(raw));
  }),false);
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.getElementById('historyToken').value);

  await openAccess();
  await page.getByRole('button',{name:'替换现有密钥',exact:true}).waitFor();
  assert.match(await page.locator('#keyMeta').textContent(),/签发时间/);
  assert.equal(await token.isVisible(),false);
  assert.equal(await token.inputValue(),'');
  await page.locator('#issueHistoryKey').click();
  await token.waitFor();
  assert.ok((await token.inputValue())!==first);
  await page.getByRole('button',{name:'撤销密钥',exact:true}).click();
  await page.getByText('密钥已撤销。',{exact:true}).waitFor();
  assert.equal(await token.inputValue(),'');
  await page.locator('#close-historyPanel').click();
}
