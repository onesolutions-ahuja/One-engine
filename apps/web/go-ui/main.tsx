/**
 * A GO app: the live UI, with its address and its calls pointed at the Go server first. Each step
 * is a later import, so no file of the UI runs before the one it needs is done.
 */
import './address';
import {startCover} from './cover';

startCover();
void import('./requests').then(()=>import('../src/main'));
