import {createContext} from 'react';

/** The runtime of the page a component is on (CompiledPageRuntime). In a file of its own: a tab kept
 * out of sight (PageRuntime/keptTabs) holds the one it was drawn with until it opens. */
export const CompiledRuntimeContext=createContext<unknown>(null);
