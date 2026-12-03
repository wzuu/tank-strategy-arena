const stylePrefix=/^【(进攻型|防守型|均衡型)】\s*/u;

export function strategyLabel(file){
  const name=file.name.replace(stylePrefix,'');
  return '【'+(file.style??'均衡型')+'】'+name;
}

export function strategyIdentity(name,style){
  const prefix=stylePrefix.exec(name);
  const title=document.createElement('strong');
  title.textContent=prefix?name.slice(prefix[0].length):name;
  const label=style??prefix?.[1];
  if(!label)return [title];
  const badge=document.createElement('span');
  badge.className='strategy-style';badge.dataset.style=label;badge.textContent=label;
  return [badge,title];
}
export function nextStrategyName(files){
  const names=new Set(files.map(file=>file.name));
  let number=1;
  while(names.has('策略'+number))number++;
  return '策略'+number;
}

export function loadoutLabel(version){
  return version?.file_name?strategyLabel({name:version.file_name,style:version.style}):version?.version_name??'出战策略';
}
