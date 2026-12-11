export function openTankRename({tank,cards,draft,shopUrl,onShop,save}){
  const dialog=document.getElementById('tankRenameDialog');
  if(dialog.open)return;
  const form=dialog.querySelector('form'),input=form.elements.nameInput;
  const cancel=form.elements.cancelButton,submit=form.elements.submitButton;
  const hint=dialog.querySelector('.rename-hint'),feedback=dialog.querySelector('[role=status]');
  const shop=dialog.querySelector('a'),fields=dialog.querySelector('.rename-fields');
  let pending=false;
  input.value=draft??tank.name;feedback.textContent='';fields.hidden=false;
  hint.textContent='持有改名卡 '+cards+' 张 · '+(tank.name_chosen?'本次改名消耗 1 张':'首次命名免费');
  shop.href=shopUrl;shop.hidden=cards>0;
  submit.textContent=tank.name_chosen?'使用 1 张改名卡':'保存新名称';
  cancel.textContent='取消';cancel.disabled=false;submit.hidden=false;input.disabled=false;
  function update(){
    const name=input.value.trim();
    submit.disabled=pending||!name||name===tank.name||(tank.name_chosen&&!cards);
  }
  input.oninput=()=>{feedback.textContent='';update();};update();
  cancel.onclick=()=>dialog.close();
  dialog.oncancel=e=>{if(pending)e.preventDefault();};
  shop.onclick=e=>{
    if(e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
    onShop(input.value);dialog.close();
  };
  form.onsubmit=async function submitRename(e){
    e.preventDefault();if(submit.disabled||submit.hidden)return;
    pending=true;input.disabled=true;cancel.disabled=true;shop.hidden=true;update();
    try{
      const next=input.value.trim();
      await save(next);
      if(!dialog.open||form.onsubmit!==submitRename)return;
      fields.hidden=true;submit.hidden=true;cancel.textContent='完成';
      feedback.textContent='坦克名称已改为「'+next+'」。';
    }catch(error){
      if(form.onsubmit===submitRename){
        feedback.textContent=error.message;shop.hidden=cards>0 && !error.message.includes('改名卡不足');
      }
    }
    finally{
      if(form.onsubmit===submitRename){
        pending=false;input.disabled=false;cancel.disabled=false;update();
        if(dialog.open)(submit.hidden?cancel:input).focus();
      }
    }
  };
  dialog.showModal();input.focus();input.select();
}
