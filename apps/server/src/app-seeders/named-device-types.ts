/** Named Device picklists, shared by the server seeder and the Setup screen so
 * the dropdown can never drift from what the server accepts. Pure constants:
 * no database imports, so the web build can use them too. */
export const POS_TERMINAL_TYPE='POS Terminal';
export const NAMED_DEVICE_PICKLISTS={
 'NamedDevice.DeviceType':['POS Terminal','Kiosk','Customer Display','Card Reader','Receipt Printer','Label Printer','Cash Drawer','Barcode Scanner','Scale','Other'],
 'NamedDevice.Connection':['Cloud API','USB','Bluetooth','Network','Serial'],
 'NamedDevice.BaudRate':['9600','19200','38400','57600','115200'],
 'IncomingWebhook.ProcessingStatus':['New','Processed','Failed']
} as const;
