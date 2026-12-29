import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {test} from 'node:test';
import sharp from 'sharp';
import {shrinkPicture} from '../src/system-support/media-shrink.js';
import {TenantMediaService} from '../src/system-files/tenant-media-service.js';
import {RecordFileService} from '../src/system-files/record-file-service.js';

/** Soft colours with a little noise, like a photo; a red block at the top left. */
async function photo(width:number,height:number,channels:3|4=3){
  const pixels=Buffer.alloc(width*height*channels),noise=randomBytes(width*height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const at=(y*width+x)*channels,shade=noise[y*width+x]!%12,red=x<width/4&&y<height/4;
    pixels[at]=red?230:Math.floor(200*x/width)+shade;pixels[at+1]=red?20:Math.floor(200*y/height)+shade;pixels[at+2]=red?20:120+shade;
    if(channels===4)pixels[at+3]=x<width/2?0:255;
  }
  return sharp(pixels,{raw:{width,height,channels}});
}
const psnr=async(a:Buffer,b:Buffer,width:number,height:number)=>{
  const raw=(data:Buffer)=>sharp(data).rotate().resize(width,height,{fit:'fill'}).removeAlpha().raw().toBuffer();
  const [one,two]=[await raw(a),await raw(b)];let sum=0;
  for(let i=0;i<one.length;i++)sum+=(one[i]!-two[i]!)**2;
  return sum?10*Math.log10(255**2/(sum/one.length)):Infinity;
};

test('a big photo becomes smaller, keeps its type, stands upright and looks the same',async()=>{
  for(const [orientation,width,height] of [[1,2560,1920],[6,1920,2560],[3,2560,1920]] as const){
    const from=await (await photo(3200,2400)).withMetadata({orientation}).jpeg({quality:95}).toBuffer();
    const small=await shrinkPicture('image/jpeg',from),meta=await sharp(small).metadata();
    assert.ok(small.length<from.length*0.7,`${from.length} became ${small.length}`);
    assert.deepEqual([meta.format,meta.width,meta.height,meta.orientation??1],['jpeg',width,height,1]);
    assert.ok(await psnr(from,small,width/4,height/4)>40);
    assert.equal(await shrinkPicture('image/jpeg',small),small,'a second time changes nothing');
  }
});

test('a picture within the size keeps its size and full colour detail, and is never enlarged',async()=>{
  const from=await (await photo(1400,1000)).jpeg({quality:100,chromaSubsampling:'4:4:4'}).toBuffer();
  const small=await shrinkPicture('image/jpeg',from),meta=await sharp(small).metadata();
  assert.ok(small.length<from.length);
  assert.deepEqual([meta.width,meta.height,meta.chromaSubsampling],[1400,1000,'4:4:4']);
  assert.ok(await psnr(from,small,1400,1000)>35);
});

test('colours of a wide-colour photo stay what they were',async()=>{
  const from=await (await photo(3000,2000)).withIccProfile('p3').jpeg({quality:95}).toBuffer();
  const small=await shrinkPicture('image/jpeg',from);
  assert.ok(small.length<from.length);
  assert.ok((await sharp(small).metadata()).icc,'the colour profile is kept');
  // sharp reads both through their profiles, as a browser does.
  assert.ok(await psnr(from,small,750,500)>40);
});

test('PNG and lossless WebP lose nothing; clear parts stay clear',async()=>{
  const drawing=await photo(700,500,4);
  for(const [type,from] of [['image/png',await drawing.clone().png({compressionLevel:0}).toBuffer()],
    ['image/webp',await drawing.clone().webp({lossless:true,effort:0}).toBuffer()]] as const){
    const small=await shrinkPicture(type,from);
    assert.ok(small.length<=from.length);
    const seen=async(data:Buffer)=>{const raw=await sharp(data).ensureAlpha().raw().toBuffer();
      for(let i=0;i<raw.length;i+=4)if(!raw[i+3])raw[i]=raw[i+1]=raw[i+2]=0;return raw;};
    assert.ok((await seen(small)).equals(await seen(from)),type);
    assert.equal((await sharp(small).metadata()).format,type.slice(6));
  }
  const wide=await shrinkPicture('image/png',await (await photo(3000,1000,4)).png({compressionLevel:0}).toBuffer());
  const {data,info}=await sharp(wide).raw().toBuffer({resolveWithObject:true});
  assert.deepEqual([info.width,info.height,info.channels,data[3]],[2560,853,4,0]);
  // What the PDF maker for print templates can read: 8 bits, not interlaced.
  assert.deepEqual([wide[24],wide[28]],[8,0]);
});

test('GIF, PDF, moving, 16-bit, CMYK, small and broken pictures stay as they came',async()=>{
  const base=await photo(600,400),jpeg=await (await photo(1200,900)).jpeg({quality:100}).toBuffer();
  const frames=Buffer.concat([await base.clone().raw().toBuffer(),await base.clone().negate().raw().toBuffer()]);
  const moving=await sharp(frames,{raw:{width:600,height:800,channels:3,pageHeight:400} as never}).webp({lossless:true,effort:0}).toBuffer();
  assert.equal((await sharp(moving,{animated:true} as never).metadata()).pages,2);
  const cases:Array<[string,Buffer]>=[
    ['image/gif',await base.clone().gif().toBuffer()],['application/pdf',Buffer.alloc(100_000,'x')],['image/webp',moving],
    ['image/png',await base.clone().toColourspace('rgb16').png({compressionLevel:0}).toBuffer()],
    ['image/jpeg',await base.clone().toColourspace('cmyk').jpeg({quality:100}).toBuffer()],
    ['image/png',await sharp({create:{width:20,height:20,channels:3,background:'red'}}).png().toBuffer()],
    ['image/jpeg',jpeg.subarray(0,jpeg.length>>1)],['image/png',jpeg],['image/jpeg',randomBytes(80_000)]
  ];
  for(const [type,content] of cases)assert.equal(await shrinkPicture(type,content),content,type+' '+content.length);
});

test('both upload services store the smaller picture with its own size and checksum',async()=>{
  const from=await (await photo(1200,800)).jpeg({quality:92}).toBuffer();
  assert.ok(from.length<1024*1024);
  let stored:unknown[]=[];
  const client={query:async(sql:string,values:unknown[])=>{
    if(!sql.includes('INSERT INTO'))return {rows:[{used_bytes:'0',field_count:'0'}]};
    stored=values;return {rows:[{id:'x'}]};
  }};
  const db={transaction:async(run:(c:unknown)=>unknown)=>run(client),query:async()=>({rows:[{data_type:'richtext'}]})} as never;
  const rbac={require:async()=>{},requireRecord:async()=>{}} as never;
  const file={name:'a.jpg',contentType:'image/jpeg',contentBase64:from.toString('base64')};
  const answers=[await new TenantMediaService(db,rbac).upload('t','u',file)];
  const media=stored;
  answers.push(await new RecordFileService(db,rbac).upload('t','u',{...file,objectApi:'Product',fieldApi:'Notes',
    recordId:'11111111-1111-4111-8111-111111111111'}) as never);
  const {createHash}=await import('node:crypto');
  for(const [index,values] of [media,stored].entries()){
    const content=values.find(Buffer.isBuffer) as Buffer;
    assert.ok(content.length<from.length);
    assert.equal(answers[index]!.size,content.length);
    assert.ok(values.includes(content.length)&&values.includes(createHash('sha256').update(content).digest('hex')));
  }
});
