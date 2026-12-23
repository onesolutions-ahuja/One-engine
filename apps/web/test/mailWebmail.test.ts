/** Designed mail is shut in its own frame, and replies go to the right people. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {addressesIn,mailPage} from '../src/core/mail/mailText.js';
test('outside pictures load only when asked, scripts never',()=>{
 const rule=(html:string)=>/Content-Security-Policy" content="([^"]+)"/.exec(html)![1];
 assert.equal(rule(mailPage('<b>x</b>',false)),"default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:");
 assert.equal(rule(mailPage('<b>x</b>',true)),"default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: https:");
 // The rule comes before the mail itself, so the mail cannot place anything ahead of it.
 const page=mailPage('<meta http-equiv="refresh" content="0;url=https://x">',false);
 assert.ok(page.indexOf('Content-Security-Policy')<page.indexOf('refresh'));
});
test('addresses are taken out of a From, To or Cc line',()=>{
 assert.deepEqual(addressesIn('"Doe, Jo" <jo@x.com>, two@y.co.uk; Three <three+a@z.com>'),['jo@x.com','two@y.co.uk','three+a@z.com']);
 assert.deepEqual(addressesIn('nobody'),[]);
});
