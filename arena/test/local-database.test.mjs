import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {setImmediate} from 'node:timers/promises';
import {stopLocalDatabase} from '../src/stop-local-database.mjs';

test('local postgres waits for every client socket after pool shutdown',async()=>{
  let stopped=false;
  const db={async stop(){stopped=true;}};
  const pool=Object.assign(new EventEmitter(),{totalCount:2,async end(){
    this.totalCount=0;
    this.emit('remove');
  }});
  const empty={totalCount:0,async end(){this.ended=true;}};
  const stopping=stopLocalDatabase(db,undefined,pool,empty);
  await setImmediate();
  assert.equal(empty.ended,true);
  assert.equal(stopped,false);
  pool.emit('remove');
  await stopping;
  assert.equal(stopped,true);
  assert.equal(pool.listenerCount('remove'),0);
});
