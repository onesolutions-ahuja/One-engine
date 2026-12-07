// Smart Scanner logic without React: which camera reader to use, de-duplicating repeat reads,
// and telling a hardware scanner (fast keys ending in Enter) from a person typing.
export const FORMATS=["qr_code","ean_13","ean_8","upc_a","upc_e","code_128","code_39","code_93","itf","codabar","data_matrix"];
/** The browser's own fast reader (Chrome on Android, Windows, Mac): barcodes and QR. */
export const nativeReader=()=>typeof globalThis.BarcodeDetector==="function";
/** Any camera at all (iPhone/iPad Safari: QR only, through the bundled jsQR reader). */
export const cameraSupported=()=>typeof navigator!=="undefined"&&!!navigator.mediaDevices?.getUserMedia;
/** The same code read again within `gapMs` is the same scan (the camera sees it many times a second). */
export function repeatGuard(gapMs=1500){
 let last="",at=0;
 return (code,now=Date.now())=>{
  if(code===last&&now-at<gapMs){at=now;return false;}
  last=code;at=now;return true;
 };
}
/** Hardware scanners type a whole code in well under 50 ms per key, then Enter. */
export function keyWedge(onCode,{maxGapMs=50,minLength=3}={}){
 let buffer="",lastAt=0;
 return (key,now=Date.now())=>{
  if(now-lastAt>maxGapMs)buffer="";
  lastAt=now;
  if(key==="Enter"){const code=buffer;buffer="";if(code.length>=minLength){onCode(code);return true;}return false;}
  if(key.length===1)buffer+=key;
  return false;
 };
}
