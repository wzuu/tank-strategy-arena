export function strategyError(errors) {
  // Each condition has one schema per field. Ignore mismatched field names if the
  // matching branch can identify a specific invalid operator or value instead.
  const error=errors.find(e=>e.keyword!=='oneOf' && !(e.keyword==='const' && e.instancePath.endsWith('/field'))) ?? errors[0];
  const {instancePath,keyword,params}=error;
  if (keyword==='mobilityTotal') return '策略字段 /mobility 的 forward、reverse、turn 三项须合计 300。';
  if (keyword==='maxItems' && instancePath==='/rules') return '策略字段 /rules 最多允许 '+params.limit+' 条规则。';
  const path=instancePath+(keyword==='required' ? '/'+params.missingProperty :
    keyword==='additionalProperties' ? '/'+params.additionalProperty : '');
  return '策略字段 '+(path || '/')+' 无效。';
}
