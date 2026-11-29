import test from 'node:test';
import assert from 'node:assert/strict';
import {tokenize,PAGE_FORMULA_LIMITS} from '../src/expression-engine/FormulaTokenizer.js';
import {Parser} from '../src/expression-engine/FormulaParser.js';

const formula=(terms:number)=>'='+Array.from({length:terms},(_,i)=>String(i)).join(' + ');
/** Single-digit terms with no spaces: many tokens, few characters. */
const dense=(terms:number)=>'='+Array.from({length:terms},()=>'1').join('+');

test('page action formulas may use up to 4096 tokens',()=>{
 const source=dense(1500); // about 3000 tokens, 3000 characters
 assert.doesNotThrow(()=>new Parser(tokenize(source,PAGE_FORMULA_LIMITS),PAGE_FORMULA_LIMITS.tokens).parse());
});

test('SQL, flow and validation formulas keep the 512-token limit',()=>{
 assert.throws(()=>new Parser(tokenize(formula(300))).parse(),/512-token complexity limit/);
});

test('page formulas above 4096 tokens are refused with the right number',()=>{
 assert.throws(()=>tokenize(dense(2100),PAGE_FORMULA_LIMITS),/4096-token complexity limit/);
});

test('page formulas may be up to 8192 characters, like Excel',()=>{
 assert.equal(PAGE_FORMULA_LIMITS.characters,8192);
});
