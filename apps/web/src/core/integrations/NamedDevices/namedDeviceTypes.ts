import {NAMED_DEVICE_PICKLISTS} from '../../../../../server/src/app-seeders/named-device-types.js';

/** Device types/connections come from the server picklist, so this dropdown can
 * never drift from what the server accepts (POS Terminal and Kiosk were missing). */
export const NAMED_DEVICE_TYPES:readonly string[]=NAMED_DEVICE_PICKLISTS['NamedDevice.DeviceType'];
export const NAMED_DEVICE_CONNECTIONS:readonly string[]=NAMED_DEVICE_PICKLISTS['NamedDevice.Connection'];

/** A till/kiosk is set up on the device itself; it has no printer link or connector. */
export const isTerminalDeviceType=(deviceType:string)=>deviceType==='POS Terminal'||deviceType==='Kiosk';

export type NamedDeviceDraft={Id?:string;Name:string;DeviceType:string;Connection:string;Connector:string;
 DeviceId:string;Address:string;BaudRate:string;Code:string;Location:string;
 IsDefault:boolean;Active:boolean;Notes:string};

/** Fields sent to the Record API. A terminal sends its Code and Location and never
 * printer/connector fields, so editing a till cannot clear its device setup. */
export function namedDeviceSaveValues(draft:NamedDeviceDraft):Record<string,unknown>{
 const common={Name:draft.Name,DeviceType:draft.DeviceType,IsDefault:draft.IsDefault,
  Active:draft.Active,Notes:draft.Notes};
 if(isTerminalDeviceType(draft.DeviceType))
  return {...common,Code:draft.Code.trim(),Location:draft.Location||null};
 return {...common,Connection:draft.Connection,Connector:draft.Connector,DeviceId:draft.DeviceId,
  Address:draft.Address,BaudRate:draft.BaudRate};
}
