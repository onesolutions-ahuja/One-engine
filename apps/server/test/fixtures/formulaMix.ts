/** Formulas made from every value formula of the dictionary, alone and inside each other. The same seed gives
 *  the same list. `i`, `c`, `n` and `p`
 * are Item records the action has read, @Item the tapped row. */
export function formulaMix(count:number,seed=7):string[]{
 let at=seed;
 const next=(size:number)=>{at=(at*1103515245+12345)%2147483648;return Math.floor(at/65536)%size;};
 const pick=<T>(list:readonly T[]):T=>list[next(list.length)]!;
 type Kind='n'|'t'|'b'|'d';
 const leaf:Record<Kind,readonly string[]>={
  n:['0','1','2.5','-3','7','0.005','1234.567','i.Price','i.Stock','c.Price','c.Stock','n.Stock','@Item.Price','(0 - 2.5)','1.005','0.1'],
  t:['"abc"','"Hello World"','""','" pad "','"12.50"','"£5"','i.Name','i.Kind','n.Kind','"a,b"','"Drink;Food"','"TRUE"','"0"','@Item.Name','@ThisPage.NameBox.Value','"élan"'],
  b:['TRUE','FALSE','i.Active','c.Active','n.Active','@Item.Active'],
  d:['TODAY()','DATE(2026, 1, 31)','DATE(2024, 2, 29)','DATEVALUE("2026-12-24")','i.Made','c.Made','n.Made','i.Sold','p.Made','p.Sold','@Item.Sold','DATEVALUE(c.Sold)','"2026-03-29T00:30:00Z"','"2026-10-25T01:30:00.000Z"']};
 const n='n',t='t',b='b',d='d';
 const shape:Record<Kind,ReadonlyArray<readonly [string,...Kind[]]>>={
  n:[['ROUND(#, 2)',n],['ROUND(#)',n],['ROUNDUP(#, 1)',n],['ROUNDDOWN(#, 1)',n],['ABS(#)',n],['INT(#)',n],['INT((0 - #))',n],['ROUND((0 - #), 1)',n],['ROUND(#, #)',n,n],['MOD((0 - #), 3)',n],['MOD(#, (0 - 4))',n],['(# % 3)',n],['FLOOR(#)',n],['CEILING(#)',n],
   ['MOD(#, 3)',n],['MOD(#, #)',n,n],['MIN(#, #)',n,n],['MAX(#, #, 4)',n,n],['SUM(#, #)',n,n],['VALUE(#)',t],['LEN(#)',t],['FIND(#, #)',t,t],['FIND("l", #, 4)',t],
   ['DAY(#)',d],['MONTH(#)',d],['YEAR(#)',d],['WEEKDAY(#)',d],['HOUR(#)',d],['MINUTE(#)',d],['SECOND(#)',d],['HOUR(TIMEVALUE("14:05:09"))'],['MINUTE("14:05")'],['HOUR(NOW())'],['MINUTE(NOW())'],['SECOND(NOW())'],['LEN(TIMENOW())'],['(HOUR(TIMENOW()) - HOUR(NOW()))'],['(RANDBETWEEN(ABS(#), 9999) >= 0)',n],['RANDBETWEEN(3, 3)'],['(RANDBETWEEN(1, 6) > 0)'],['SUM(COLLECTION("set", #, #))',n,n],['SUM(COLLECTION("set", #))',t],['SUM(COLLECTION("set", 1, 2), #)',n],['SUM(#)',n],['(# + #)',n,n],['(# - #)',n,n],['(# * #)',n,n],['(# / #)',n,n],['(-#)',n],['(# ^ 2)',n],
   ['IF(#, #, #)',b,n,n],['IFERROR(#, #)',n,n],['BLANKVALUE(#, #)',n,n],['NULLVALUE(#, #)',n,n],
   ['COUNTIFS(Item, Kind, #)',t],['SUMIFS(Item, Price, Active, #)',b],['AVERAGEIFS(Item, Price, Kind, "Food")'],['MINIFS(Item, Price, Kind, "Drink")'],['MAXIFS(Item, Stock, Kind, "Food")'],
   ['ROUND(DISTANCE(GEOLOCATION(51.5, -0.12), GEOLOCATION(48.85, 2.35), "km"), 1)'],['DISTANCE(GEOLOCATION(#, 0), GEOLOCATION(0, #), "mi")',n,n],['SUMIFS(Item, Price)'],['MINIFS(Item, Made, Kind, #)',t],['MAXIFS(Item, Sold, Kind, "Drink")'],['AVERAGEIFS(Item, Price, Active, TRUE)'],['COUNTIFS(Item, Made, #)',d],['COUNTIFS(Item, Name, "*tea*")'],['COUNTIFS(Item, Kind, #, Active, #)',t,b],['SUMIFS(Item, Stock, Name, #)',t],['(# - #)',d,d]],
  t:[['TEXT(#)',n],['TEXT(#)',b],['TEXT(#)',d],['TEXT(#, "0.00")',n],['FORMAT(#, "£0.00")',n],['FORMAT(#, "#,##0.0")',n],['FORMAT(#, "DD/MM/YYYY")',d],['FORMAT(#, "MMM D, YY")',d],
   ['UPPER(#)',t],['LOWER(#)',t],['PROPER(#)',t],['LEFT(#, 3)',t],['LEFT(#)',t],['RIGHT(#, 2)',t],['MID(#, 2, 3)',t],['LEFT(#, #)',t,n],['SUBSTITUTE(#, "l", #)',t,t],['TRIM(#)',t],
   ['LPAD(#, 8, "0")',n],['LPAD(#, 6)',t],['RPAD(#, 8, "-")',t],['CONCAT(#, #)',t,n],['CONCATENATE(#, "-", #)',t,d],['(# & #)',t,n],['(# & #)',b,t],['CHAR(65)'],
   ['IF(#, #, #)',b,t,t],['IFERROR(#, #)',t,t],['BLANKVALUE(#, #)',t,t],['NULLVALUE(#, #)',t,t],['TEXT(TIMEVALUE("14:05"))'],['TIMEVALUE(#)',d],['FORMAT(#, "DD/MM/YYYY HH:mm")',d],['FORMAT(#, "H:mm:ss")',d],['FORMAT(#, "0.0%")',n],['FORMAT(#, "000")',n],['FORMAT(#, #)',n,t],['TEXT(#, "DD-MM")',d],['RIGHT(#)',t],['RIGHT(#, #)',t,n],['CHAR(#)',n],['TEXT(MINIFS(Item, Made, Kind, "Drink"))'],['TEXT(MAXIFS(Item, Sold, Kind, #))',t],['RPAD(#, 3)',t],['LPAD(#, 3, #)',t,t],['UPPER(#)',b],['LEFT(#, 2)',b],['LEFT(NOW(), 16)'],['MID(#, #, 2)',t,n],['PROPER("o\'neil 2nd élan-x")'],['FORMAT(#, "DD/MM/YYYY")',t]],
  b:[['AND(#, #)',b,b],['OR(#, #)',b,b],['NOT(#)',b],['NOT(#)',n],['ISBLANK(#)',t],['ISBLANK(#)',n],['ISBLANK(#)',d],['ISNULL(#)',n],['ISNUMBER(#)',t],['ISNUMBER(#)',n],
   ['CONTAINS(#, #)',t,t],['BEGINS(#, #)',t,t],['ISPICKVAL(#, "Food")',t],['INCLUDES(#, "a")',t],['INCLUDES(#, "Food")',t],['CONTAINS(#, "TEA")',t],['BEGINS(#, "t")',t],['ISPICKVAL(#, "drink")',t],['CONNECTED("whatsapp")'],['VERIFYPIN(#)',t],['VERIFYPIN("4821")'],['ISBLANK(#)',b],['ISNULL(#)',t],['ISNULL(#)',d],['(# = "")',n],['(# = 0)',t],['(# = FALSE)',b],['(i.Name = "t*")'],['(i.Name <> "?ea")'],['(# = "*")',t],['(# < #)',b,n],['(# > #)',t,n],['(# >= MINIFS(Item, Made, Kind, "Drink"))',d],['(# = NOW())',d],['(# = #)',n,n],['(# <> #)',t,t],['(# = #)',t,t],['(# > #)',n,n],['(# <= #)',n,n],
   ['(# < #)',d,d],['(# = #)',d,d],['(# = #)',t,n],['(# = #)',b,b],['(# >= #)',t,t]],
  d:[['ADDDAYS(#, 10)',d],['ADDDAYS(#, #)',d,n],['ADDMONTHS(#, 1)',d],['ADDMONTHS(#, -13)',d],['DATEVALUE(#)',t],['IF(#, #, #)',b,d,d],['BLANKVALUE(#, #)',d,d],['(# + 1)',d],['(# - 3)',d],['(# + #)',d,n],['(2 + #)',d],['MINIFS(Item, Made)'],['MAXIFS(Item, Sold, Kind, #)',t],['ADDMONTHS(#, #)',d,n],['ADDDAYS(#, 180)',d],['ADDDAYS(#, 0.5)',d],['NULLVALUE(#, #)',d,d],['IFERROR(#, #)',d,d],['ADDDAYS(TODAY(), 1)'],['LEFT(TIMENOW(), 2)']]};
 const make=(kind:Kind,depth:number):string=>{
  if(depth<=0||next(6)===0)return pick(leaf[kind]);
  return fill(pick(shape[kind]),depth-1);
 };
 const fill=([text,...kinds]:readonly [string,...Kind[]],depth:number):string=>{
  let index=0;
  // "#,##0.0" is a number pattern, not places to fill.
  return text.replace(/#,##0\.0|#/g,part=>part==='#'&&index<kinds.length?make(kinds[index++]!,depth):part);
 };
 const list:string[]=[];
 for(const kind of ['n','t','b','d'] as const)for(const one of shape[kind])for(let turn=0;turn<3;turn++)list.push(fill(one,turn));
 while(list.length<count)list.push(make(pick(['n','t','b','d'] as const),4));
 return [...new Set(list)];
}
