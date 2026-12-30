import test from 'node:test';
import assert from 'node:assert/strict';
import {numpadKeyAction,selectNumpad,selectedNumpad,onNumpadSelection,registerAlwaysNumpad,registerNumpad,takesKeys} from '../src/component-libraries/smart_numpad/numpadKeyboard.mjs';

test('keyboard keys map to numpad keys',()=>{
 assert.equal(numpadKeyAction('7','integer'),'7');
 assert.equal(numpadKeyAction('.','decimal'),'.');
 assert.equal(numpadKeyAction('.','integer'),null);
 assert.equal(numpadKeyAction('Backspace','integer'),'backspace');
 assert.equal(numpadKeyAction('Escape','integer'),'C');
 assert.equal(numpadKeyAction('Enter','integer'),'enter');
 assert.equal(numpadKeyAction('a','integer'),null);
});
test('only one numpad is selected at a time',()=>{
 const seen=[];const stop=onNumpadSelection(id=>seen.push(id));
 selectNumpad('numpad-1');selectNumpad('numpad-2');selectNumpad(null);stop();
 assert.deepEqual(seen,['numpad-1','numpad-2',null]);
 assert.equal(selectedNumpad(),null);
});

test('Keyboard without tap: the first live always-numpad takes keys until another numpad is tapped', () => {
 selectNumpad(null);
 let firstLive = false;
 const offA = registerAlwaysNumpad('a', () => firstLive);
 const offB = registerAlwaysNumpad('b', () => true);
 assert.equal(takesKeys('b'), true); // a is not on screen
 firstLive = true;
 assert.equal(takesKeys('a'), true);
 assert.equal(takesKeys('b'), false);
 selectNumpad('c');
 assert.equal(takesKeys('a'), false);
 assert.equal(takesKeys('c'), true);
 selectNumpad(null); offA(); offB();
 assert.equal(takesKeys('b'), false);
});

test('a tapped numpad that is now behind a popup no longer takes keys: the one in the popup does',()=>{
 let locked=false;
 const off=[registerNumpad('login',()=>!locked),registerAlwaysNumpad('login',()=>!locked),
  registerNumpad('lock',()=>locked),registerAlwaysNumpad('lock',()=>locked)];
 selectNumpad('login');
 assert.deepEqual([takesKeys('login'),takesKeys('lock')],[true,false]);
 locked=true;
 assert.deepEqual([takesKeys('login'),takesKeys('lock')],[false,true]);
 selectNumpad(null);off.forEach(stop=>stop());
});
