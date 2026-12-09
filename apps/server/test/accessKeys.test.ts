import test from 'node:test';
import assert from 'node:assert/strict';
import {ACCESS_KEY_PREFIX,hashAccessKey,isAccessKey,newAccessKey} from '../src/system-support/access-key-routes.js';

test('a new key is the prefix and 40 url-safe characters, and every key differs',()=>{
 const a=newAccessKey();
 assert.ok(a.startsWith(ACCESS_KEY_PREFIX));
 assert.match(a,/^une_pat_[A-Za-z0-9_-]{40}$/);
 assert.equal(a.length,ACCESS_KEY_PREFIX.length+40);
 assert.notEqual(a,newAccessKey());
 assert.equal(isAccessKey(a),true);
});

test('only a well-formed personal key is recognised',()=>{
 for(const value of ['','une_pat_','une_pat_short','bearer','xune_pat_'+'a'.repeat(40),
  'une_pat_'+'a'.repeat(39),'une_pat_'+'a'.repeat(41),'une_pat_'+'a'.repeat(39)+'!',
  'Bearer une_pat_'+'a'.repeat(40)])
  assert.equal(isAccessKey(value),false,String(value));
});

test('the stored hash is a stable sha256 hex digest that never contains the key',()=>{
 const key=newAccessKey(),hash=hashAccessKey(key);
 assert.match(hash,/^[a-f0-9]{64}$/);
 assert.equal(hash,hashAccessKey(key));
 assert.notEqual(hash,hashAccessKey(newAccessKey()));
 assert.ok(!hash.includes(key.slice(ACCESS_KEY_PREFIX.length)));
});
