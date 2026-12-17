import test from 'node:test';
import assert from 'node:assert/strict';
import {NAMED_DEVICE_PICKLISTS} from '../../server/src/app-seeders/core-named-devices';
import {NAMED_DEVICE_TYPES,NAMED_DEVICE_CONNECTIONS,isTerminalDeviceType,namedDeviceSaveValues}
 from '../src/core/integrations/NamedDevices/namedDeviceTypes';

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
