import {NAMED_DEVICE_PICKLISTS} from '../../../../../server/src/app-seeders/named-device-types.js';

/** Device types/connections come from the server picklist, so this dropdown can
 * never drift from what the server accepts (POS Terminal and Kiosk were missing). */
export const NAMED_DEVICE_TYPES:readonly string[]=NAMED_DEVICE_PICKLISTS['NamedDevice.DeviceType'];
export const NAMED_DEVICE_CONNECTIONS:readonly string[]=NAMED_DEVICE_PICKLISTS['NamedDevice.Connection'];

/** A till/kiosk is set up on the device itself; it has no printer link or connector. */
export const isTerminalDeviceType=(deviceType:string)=>deviceType==='POS Terminal'||deviceType==='Kiosk';

/** Only a POS Terminal can be set up on a device ("Which till is this?" lists
 * POS Terminals only — the server's till assignment rejects a Kiosk), so only
 * a POS Terminal must have a Code and Location. A Kiosk keeps those fields
 * for identification, but they are optional and no till setup follows. */
export const needsTillSetup=(deviceType:string)=>deviceType==='POS Terminal';

export type NamedDeviceDraft={Id?:string;Name:string;DeviceType:string;Connection:string;Connector:string;
 DeviceId:string;Address:string;BaudRate:string;Code:string;Location:string;
 IsDefault:boolean;Active:boolean;Notes:string};

/** An address on the shop's own network: 192.168.1.50, printer.local, with or without :port. */
export const isNetworkAddress=(address:string)=>{
 const port=/^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(?::(\d{1,5}))?$/.exec(address.trim());
 return !!port&&(port[1]===undefined||Number(port[1])>=1&&Number(port[1])<=65535);
};

/** Why this draft cannot save yet, or '' when it can. `locationsUnavailable`
 * means the Location list could not be loaded: editing a till then keeps its
 * current Location and must not be blocked by the failed fetch, while a new
 * till still needs one (it cannot be picked until the list loads). */
export function namedDeviceDraftError(draft:NamedDeviceDraft,
 options:{locationsUnavailable?:boolean}={}):string{
 if(!draft.Name.trim())return 'Enter a name';
 if(needsTillSetup(draft.DeviceType)){
  if(!draft.Code.trim())return 'Enter a code, like TILL2';
  if(!draft.Location&&!(options.locationsUnavailable&&draft.Id))
   return options.locationsUnavailable
    ?'Locations could not be loaded. Try again, then choose the store / location'
    :'Choose the store / location';
 }
 if(!isTerminalDeviceType(draft.DeviceType)&&draft.Connection==='Cloud API'
  &&(!draft.Connector||!draft.DeviceId))
  return 'Choose the connector and pair or type the Device ID';
 if(!isTerminalDeviceType(draft.DeviceType)&&draft.Connection==='Network'){
  if(draft.Address.trim()&&!isNetworkAddress(draft.Address))
   return 'Type the printer\'s address like 192.168.1.50 (or 192.168.1.50:9100)';
  if(!draft.DeviceId&&!draft.Address.trim())return 'Type the printer\'s address, or press Create printer link';
 }
 return '';
}

/** Fields sent to the Record API. A terminal sends its Code and Location and never
 * printer/connector fields, so editing a till cannot clear its device setup.
 * The Default tick is hidden for terminals, so its (possibly stale) value is
 * never sent as-is: saving a terminal always clears IsDefault, which is also
 * how a terminal that somehow became default is un-defaulted. */
export function namedDeviceSaveValues(draft:NamedDeviceDraft):Record<string,unknown>{
 const common={Name:draft.Name,DeviceType:draft.DeviceType,Active:draft.Active,Notes:draft.Notes};
 if(isTerminalDeviceType(draft.DeviceType))
  return {...common,IsDefault:false,Code:draft.Code.trim(),Location:draft.Location||null};
 return {...common,IsDefault:draft.IsDefault,Connection:draft.Connection,Connector:draft.Connector,
  DeviceId:draft.DeviceId,Address:draft.Address.trim(),BaudRate:draft.BaudRate};
}

/** Named Devices store 'StripeConnector'; operations are listed as 'Stripe.PairReader'. */
export const connectorHasOperation=(callouts:readonly {apiName:string}[],connector:string,operation:string)=>
 callouts.some(item=>item.apiName===connector.replace(/Connector$/,'')+'.'+operation);
