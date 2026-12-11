export function confirmAction({title,description,accept,cancel='取消',danger=false,discard=false}){
  if(document.querySelector('dialog.action-confirm[open]'))return Promise.resolve(false);
  const trigger=document.activeElement?.shadowRoot?.activeElement??document.activeElement;
  const dialog=document.createElement('dialog');
  dialog.className='action-confirm';
  dialog.setAttribute('aria-labelledby','actionConfirmTitle');
  dialog.setAttribute('aria-describedby','actionConfirmDescription');
  const heading=document.createElement('h2'),message=document.createElement('p'),actions=document.createElement('div');
  heading.id='actionConfirmTitle';heading.textContent=title;
  message.id='actionConfirmDescription';message.textContent=description;
  const body=document.createElement('div'),header=document.createElement('div'),mark=document.createElement('span');
  body.className='confirm-body';header.className='confirm-title';mark.className='confirm-mark';mark.setAttribute('aria-hidden','true');
  const path=discard?'M14 3H6v18h12V7z M14 3v5h4 M9 12h6 M9 16h4':
    danger?'M12 3l9 17H3z M12 9v5 M12 17h.01':'M12 3l8 3v6c0 5-4 8-8 10-4-2-8-5-8-10V6z M8.5 12l2.5 2.5 4.5-5';
  mark.innerHTML='<svg viewBox="0 0 24 24"><path d="'+path+'"/></svg>';
  header.append(mark,heading);body.append(header,message);
  actions.className='confirm-actions';
  const safe=document.createElement('button'),yes=document.createElement('button');
  safe.textContent=cancel;safe.autofocus=true;yes.textContent=accept;
  safe.className=discard?'confirm-button confirm-main':'confirm-button';
  yes.className='confirm-button'+(danger?' confirm-danger':discard?'':' confirm-main');
  safe.onclick=()=>dialog.close();yes.onclick=()=>dialog.close('confirmed');
  actions.append(safe,yes);dialog.append(body,actions);document.body.append(dialog);
  return new Promise(resolve=>{
    dialog.onclose=()=>{
      dialog.remove();if(trigger?.isConnected)trigger.focus({preventScroll:true});
      resolve(dialog.returnValue==='confirmed');
    };
    dialog.showModal();safe.focus();
  });
}
