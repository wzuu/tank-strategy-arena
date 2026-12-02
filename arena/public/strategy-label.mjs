export function strategyLabel(file){
  const name=file.name.replace(/^【(?:进攻型|防守型|均衡型)】\s*/u,'');
  return '【'+(file.style??'均衡型')+'】'+name;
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
