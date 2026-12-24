/**
 * Formulas that were taken out of the engine. A page that still saves one gets a clear message
 * instead of a converted step that no longer does anything.
 */
export const REMOVED_FORMULAS:Readonly<Record<string,string>>={
 // A cash in/out was ONE CashLedger row written by a service. Apps write it themselves now,
 // with CREATERECORD, so the ledger follows the app's own permission and history rules.
 CASHMOVE:'CASHMOVE was removed: use CREATERECORD',
 // A value belongs to a component, so there is one place to look and it always refreshes.
 STATE:'STATE was removed: use @ThisPage.Name.Value = value',
};

/** The error for a formula name that was removed ('' when the name is still supported). */
export function removedFormulaError(name:string|undefined):string{
 if(typeof name!=='string')return '';
 return REMOVED_FORMULAS[name.trim().toUpperCase()]??'';
}
