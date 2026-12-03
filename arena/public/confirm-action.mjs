export function confirmAction({title,description,accept,cancel='取消',danger=false}){
  if(document.querySelector('dialog.action-confirm[open]'))return Promise.resolve(false);
  const trigger=document.activeElement?.shadowRoot?.activeElement??document.activeElement;
  const dialog=document.createElement('dialog');
  dialog.className='action-confirm';
  dialog.setAttribute('aria-labelledby','actionConfirmTitle');
  dialog.setAttribute('aria-describedby','actionConfirmDescription');
  const heading=document.createElement('h2'),message=document.createElement('p'),actions=document.createElement('div');
  heading.id='actionConfirmTitle';heading.textContent=title;
  message.id='actionConfirmDescription';message.textContent=description;
  actions.className='action-group';
  const safe=document.createElement('button'),yes=document.createElement('button');
  safe.textContent=cancel;safe.autofocus=true;yes.textContent=accept;
  yes.className=danger?'danger-action':'primary';
  safe.onclick=()=>dialog.close();yes.onclick=()=>dialog.close('confirmed');
  actions.append(safe,yes);dialog.append(heading,message,actions);document.body.append(dialog);
  return new Promise(resolve=>{
    dialog.onclose=()=>{
      dialog.remove();if(trigger?.isConnected)trigger.focus({preventScroll:true});
      resolve(dialog.returnValue==='confirmed');
    };
    dialog.showModal();safe.focus();
  });
}
