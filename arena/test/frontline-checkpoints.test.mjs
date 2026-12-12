import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {readFile} from 'node:fs/promises';
import {frontlineVersions} from '../src/frontline-versions.mjs';
import {simulate} from '../src/simulation.mjs';

// Saved after 12 s on forge-lock, seed 50211, roster entries 1 and 4.
// Compare uncompressed payloads to remain independent of the host zlib.
const samples={
  'frontline-v1':[
    'd4aae5ce05bb45746bf909634e118cf185e2f19172d258f3b6fbf2dbc2ba89c3',
    'abec219f2b519c85044f7b63b5c8c8c445320473bf4a122cbb3516dafb6925bc',
    'd5d4e87c9b3cdcfc4081f27842368bb399c7ea5afde6fe14f614366d0b0936d6'
  ],
  'frontline-v2':[
    '041ad727872c33db2c857bfe3563b8ad0f9b2a9d4d9e90780a9a2eed0cb20712',
    'd99b9c9c54e87689a2933e8d28a06a8eda21e11049884c8f0828cac57013f63d',
    '1605a8cdc91b118368a6c50708ab8ddfe95675ca6e1d7b843d0b70167082e759'
  ]
};
for(const [version,expected] of Object.entries(samples)){
  test(version+' resumes stored frames, private reviews and the score at the same tick',async()=>{
    const checkpoint=await readFile(new URL('./fixtures/'+version+'.gz',import.meta.url));
    const {teams}=JSON.parse(gunzipSync(checkpoint));
    const {chunk,progress}=await simulate(frontlineVersions[version].runner,{teams,checkpoint});
    assert.deepEqual([chunk.frames,...chunk.reviews].map(bytes=>createHash('sha256').update(gunzipSync(bytes)).digest('hex')),expected);
    assert.deepEqual(progress,{round:1,seconds:72,overtime:false,score:{'system-side-gate':0,'system-relay-watch':0}});
  });
}
