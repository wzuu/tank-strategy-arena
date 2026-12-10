export async function openReplaySettings(page){
  const player=page.locator('#historyPlayer #practice[data-history-layout]');
  await player.waitFor();
  if(await player.locator('#replayControlsBar').getAttribute('data-expanded')!=='true'){
    await player.locator('#openBattleSettings:visible, #replayMore:visible').click();
  }
}
export async function recordsList(page){
  if(await page.locator('#backToRecords').isVisible())await page.locator('#backToRecords').click();
  if(await page.locator('#backToList').isVisible())await page.locator('#backToList').click();
}
export async function chooseRecord(page,button=page.locator('#history .record-choice').first()){
  await recordsList(page);await button.click();
  return page.locator('#recordReport');
}
