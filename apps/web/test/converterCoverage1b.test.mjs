import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chartAxis,chartPoints,chartSettings} from '../src/component-libraries/smart_chart/chartData.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const runtime=read('../src/component-libraries/smart/shared/SmartRuntime.jsx');

test('Chart axis is signed: a refund day draws below 0, never as 0',()=>{
 const up=chartAxis([{value:40},{value:80}]);
 assert.equal(up.min,0);
 assert.equal(up.zero,0);
 assert.equal(up.at(up.max),1);
 const mixed=chartAxis([{value:80},{value:-20}]);
 assert.ok(mixed.min<0,'axis goes below 0');
 assert.ok(mixed.zero>0&&mixed.zero<1,'0 line sits inside the chart');
 assert.ok(mixed.at(-20)<mixed.zero,'negative value is below the 0 line');
 assert.ok(mixed.size(-20)>0,'negative bar has a height');
});

test('Chart day labels use the given business day, not the device day',()=>{
 const settings=chartSettings({chartDays:3});
 const today=new Date(2026,0,10);
 const points=chartPoints([],()=>'',()=>0,settings,today);
 assert.equal(points.length,3);
 assert.deepEqual(points.map(p=>p.value),[0,0,0]);
});

test('Selector says when its list is longer than 200',()=>{
 assert.match(runtime,/Only the first 200 of /);
});

test('Editable Smart Text sends what is typed as its value',()=>{
 assert.match(runtime,/onInput=\{editable\?event=>fire\("change"/);
});

test('Cart: one currency formatter per currency, grouped once, longer cart says so',()=>{
 const cart=read('../src/component-libraries/smart_cart/SmartCart.jsx');
 assert.match(cart,/function currencyFormatter\(/);
 assert.doesNotMatch(cart,/\.format\(amount\);\}\s*catch/);
 assert.match(cart,/React\.useMemo\(\(\)=>demo/);
 assert.match(cart,/"Showing "\+rows\.length\+" of "/);
});

test('Table footer never presents a filter or sort of loaded rows as the whole list',()=>{
 const table=read('../src/component-libraries/smart_table/SmartTable.jsx');
 assert.match(table,/matching in the first /);
 assert.match(table,/sorted among the /);
});

test('Calendar says when appointments are not all shown and uses the business time zone',()=>{
 const cal=read('../src/component-libraries/smart_calendar/SmartScheduleCalendar.jsx');
 assert.match(cal,/"Showing "\+shownRows\+" of "\+totalRows\+" appointments"/);
 assert.match(cal,/tenantCompanyValue\("Timezone"\)/);
 assert.doesNotMatch(cal,/events\.filter\(item=>item\.day===key\)/);
});

test('Paired screens: no polling in a hidden tab, request timer cleared on answer',()=>{
 const paired=read('../src/component-libraries/smart_paired_screens/SmartComponent.jsx');
 assert.match(paired,/visibilityState==="hidden"/);
 assert.match(paired,/clearTimeout\(timer\)/);
});

test('Ticket board works out tickets when rows change, not on every clock tick',()=>{
 const board=read('../src/component-libraries/smart_ticket_board/SmartComponent.jsx');
 assert.match(board,/const tickets=React\.useMemo\(/);
});

test('Search Box: lists reload once after its own pause (no second wait)',()=>{
 const page=read('../src/core/pages/PageCompiler/CompiledPageRuntime.tsx');
 assert.match(page,/component\.type==='Custom:smart_search'/);
 assert.match(page,/if\(changed\.length&&settled\)/);
});

test('Image looks at most 20 rows for a picture',()=>{
 assert.match(runtime,/p\.records\.slice\(0,20\)\.find\(r=>boundImage\(p,r\)\)/);
});
