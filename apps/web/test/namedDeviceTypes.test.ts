import test from 'node:test';
import assert from 'node:assert/strict';
import {NAMED_DEVICE_PICKLISTS} from '../../server/src/app-seeders/core-named-devices';
import {NAMED_DEVICE_TYPES,NAMED_DEVICE_CONNECTIONS,isTerminalDeviceType,needsTillSetup,
 namedDeviceDraftError,namedDeviceSaveValues,connectorHasOperation,type NamedDeviceDraft}
 from '../src/core/integrations/NamedDevices/namedDeviceTypes';

const draft=(patch:Partial<NamedDeviceDraft>={}):NamedDeviceDraft=>({Name:'Till 2',
 DeviceType:'POS Terminal',Connection:'Cloud API',Connector:'',DeviceId:'',Address:'',
 BaudRate:'9600',Code:'TILL2',Location:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 IsDefault:false,Active:true,Notes:'',...patch});

test('Named Devices dropdown offers every server device type, POS Terminal first',()=>{
 assert.deepEqual([...NAMED_DEVICE_TYPES],[...NAMED_DEVICE_PICKLISTS['NamedDevice.DeviceType']]);
 assert.deepEqual([...NAMED_DEVICE_CONNECTIONS],[...NAMED_DEVICE_PICKLISTS['NamedDevice.Connection']]);
 assert.equal(NAMED_DEVICE_TYPES[0],'POS Terminal');
 assert.ok(NAMED_DEVICE_TYPES.includes('Kiosk'));
});

test('a till saves Code and Location, never printer or connector fields',()=>{
 const values=namedDeviceSaveValues({Name:'Till 2',DeviceType:'POS Terminal',Connection:'Network',
  Connector:'x',DeviceId:'printer-key',Address:'',BaudRate:'9600',Code:' TILL2 ',
  Location:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',IsDefault:false,Active:true,Notes:''});
 assert.equal(values.Code,'TILL2');
 assert.equal(values.Location,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
 assert.ok(!('Connection' in values)&&!('Connector' in values)&&!('DeviceId' in values));
 assert.ok(isTerminalDeviceType('POS Terminal')&&isTerminalDeviceType('Kiosk'));
 assert.ok(!isTerminalDeviceType('Receipt Printer'));
});

test('a terminal never sends its hidden Default tick, and saving un-defaults it',()=>{
 // Default is hidden for terminals: a stale tick (set before, or carried over
 // by switching type) must not be sent, and saving clears it for good.
 for(const deviceType of ['POS Terminal','Kiosk']){
  const values=namedDeviceSaveValues(draft({DeviceType:deviceType,IsDefault:true}));
  assert.equal(values.IsDefault,false,deviceType+' saves IsDefault:false');
 }
 const printer=namedDeviceSaveValues(draft({DeviceType:'Receipt Printer',IsDefault:true}));
 assert.equal(printer.IsDefault,true,'a printer keeps its visible Default tick');
});

test('a Kiosk does not require till setup; a POS Terminal still does',()=>{
 assert.ok(needsTillSetup('POS Terminal')&&!needsTillSetup('Kiosk'));
 // "Which till is this?" lists POS Terminals only, so a Kiosk must not be
 // sent there: Code and Location are optional for it.
 assert.equal(namedDeviceDraftError(draft({DeviceType:'Kiosk',Code:'',Location:''})),'');
 assert.match(namedDeviceDraftError(draft({Code:''})),/code/);
 assert.match(namedDeviceDraftError(draft({Location:''})),/location/);
});

test('a failed Location fetch does not block editing a till',()=>{
 const existing=draft({Id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',Location:''});
 assert.equal(namedDeviceDraftError(existing,{locationsUnavailable:true}),'',
  'editing keeps the current location and saves');
 assert.match(namedDeviceDraftError(existing),/location/,
  'with locations loaded, a till still needs one');
 assert.match(namedDeviceDraftError(draft({Location:''}),{locationsUnavailable:true}),
  /could not be loaded/,'a new till cannot pick a location until the list loads');
 // Keeping an existing location also saves when the list failed to load.
 assert.equal(namedDeviceDraftError(draft({Id:existing.Id}),{locationsUnavailable:true}),'');
});

test('a saved card reader finds its connector pairing operation',()=>{
 const callouts=[{apiName:'Stripe.PairReader'},{apiName:'Square.GetPairing'}];
 assert.equal(connectorHasOperation(callouts,'StripeConnector','PairReader'),true);
 assert.equal(connectorHasOperation(callouts,'StripeConnector','GetPairing'),false);
 assert.equal(connectorHasOperation(callouts,'SquareConnector','GetPairing'),true);
});

test('a network printer needs its address or a printer link',()=>{
 const printer=(patch:Partial<NamedDeviceDraft>)=>namedDeviceDraftError(draft({DeviceType:'Receipt Printer',Connection:'Network',DeviceId:'',Address:'',...patch}));
 assert.match(printer({}),/address/);
 for(const Address of ['192.168.1.50','192.168.1.50:9100',' printer.local '])assert.equal(printer({Address}),'',Address);
 for(const Address of ['usb:04b8:0202','http://192.168.1.50','192.168.1.50:99999','a b'])assert.match(printer({Address}),/like 192/,Address);
 assert.equal(printer({DeviceId:'k'.repeat(48)}),'');
 assert.equal(namedDeviceSaveValues(draft({DeviceType:'Receipt Printer',Connection:'Network',Address:' 192.168.1.50 '})).Address,'192.168.1.50');
});
