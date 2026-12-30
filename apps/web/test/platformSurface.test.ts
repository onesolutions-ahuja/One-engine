import assert from 'node:assert/strict';
import test from 'node:test';
import {isPlatformPath} from '../src/core/authentication/Client/platformSurface.js';

test('Setup and app consents are the platform; app pages are not',()=>{
 for(const path of ['/','/login','/oauth/authorize','/une/setup','/une/setup/app-manager'])assert.equal(isPlatformPath(path),true,path);
 for(const path of ['/quidtill','/une/apps/quidtill/home','/une/apps/x/pages/Till','/une/o/Product/list','/guest/abc','/une/setups'])
  assert.equal(isPlatformPath(path),false,path);
});
