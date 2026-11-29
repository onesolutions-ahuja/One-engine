/** LOCATION: the device's position (browser geolocation). Small on its own: the page runtime
 * needs it without the action-plan compiler. */
export function readDeviceLocation(timeoutMs=15000):Promise<{Latitude:number;Longitude:number;Accuracy:number;CapturedAt:string}>{
 const geo=(globalThis as {navigator?:{geolocation?:{getCurrentPosition:(ok:(p:{coords:{latitude:number;longitude:number;accuracy:number};timestamp:number})=>void,
  fail:(e:{code:number})=>void,options:Record<string,unknown>)=>void}}}).navigator?.geolocation;
 if(!geo)return Promise.reject(Error('LOCATION is not available on this device or browser'));
 return new Promise((resolve,reject)=>geo.getCurrentPosition(
  position=>resolve({Latitude:position.coords.latitude,Longitude:position.coords.longitude,
   Accuracy:Math.round(position.coords.accuracy),CapturedAt:new Date(position.timestamp||Date.now()).toISOString()}),
  error=>reject(Error(error.code===1?'Location permission was denied':
   error.code===3?'Location request timed out':'Location is unavailable')),
  {enableHighAccuracy:true,timeout:timeoutMs,maximumAge:30000}));
}
