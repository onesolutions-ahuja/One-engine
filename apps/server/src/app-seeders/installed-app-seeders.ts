import type {PoolClient} from 'pg';

/** Shared AppExchange install hook. Each application owns its independent seeder.
 * This module is lazy-imported only during an actual tenant installation,
 * never during Core boot or by an uninstalled frontend.
 */
/** Run within the installer's existing SQL transaction and licence checks. */
export async function seedInstalledAppMetadata(
 client:PoolClient,tenantId:string,appApiName:string,installerUserId?:string
):Promise<void>{
 // AppExchange has already checked the tenant's licence and installation.
 const {isConnectorApp,installConnectorApp}=await import('./connector-apps.js');
 if(isConnectorApp(appApiName))await installConnectorApp(client,tenantId,appApiName);
 // An app that brings Invoice/Cart gets its numbering fields now, not at the next server start.
 const {seedTillNumberingMetadata}=await import('./core-till-numbering.js');
 await seedTillNumberingMetadata(client,tenantId);
 // A till app's PIN sign-in needs someone to pick: the installer becomes staff member "Owner".
 if(!isConnectorApp(appApiName)&&installerUserId){
  const {seedOwnerStaff}=await import('./owner-staff.js');
  await seedOwnerStaff(client,tenantId,installerUserId);
 }
 // A till app sells gift cards from day one: category + denomination products, once.
 // The seeder itself waits when the app brought no till catalogue fields.
 if(!isConnectorApp(appApiName)){
  const {seedGiftCardProducts}=await import('./gift-card-products.js');
  await seedGiftCardProducts(client,tenantId,installerUserId);
 }
}
