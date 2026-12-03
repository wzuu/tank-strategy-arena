export function selectRoomTab(tab){
  for(const button of tab.parentElement.querySelectorAll('[role=tab]')){
    const active=button===tab;
    button.setAttribute('aria-selected',String(active));
    button.tabIndex=active?0:-1;
    document.getElementById(button.getAttribute('aria-controls')).hidden=!active;
  }
}

export function enableTabKeys(list){
  const tabs=[...list.querySelectorAll('[role=tab]')];
  list.addEventListener('keydown',event=>{
    const index=tabs.indexOf(event.target);
    if(index<0)return;
    let next;
    switch(event.key){
      case 'Home': next=tabs[0];break;
      case 'End': next=tabs.at(-1);break;
      case 'ArrowLeft': next=tabs.at(index-1);break;
      case 'ArrowRight': next=tabs[(index+1)%tabs.length];break;
      default:return;
    }
    event.preventDefault();
    if(next===event.target)return;
    next.click();
    if(next.getAttribute('aria-selected')==='true')next.focus();
  });
}
