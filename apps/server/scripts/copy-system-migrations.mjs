import {cpSync,mkdirSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=new URL('./',import.meta.url);
const input=fileURLToPath(new URL('../src/system-support/migrations/',root));
const output=fileURLToPath(new URL('../dist-system/system-support/migrations/',root));
mkdirSync(output,{recursive:true});
cpSync(input,output,{recursive:true,force:true});
// Include independently owned connector scripts when running the compiled server.
const connectors=fileURLToPath(new URL('../../connectors/',root));
const outputConnectors=fileURLToPath(new URL('../dist-system/connector-scripts/',root));
// The connector bundle is optional in deployments that contain only the core
// applications. Keep the runtime's explicit missing-script error for any
// connector that is actually requested, rather than failing the entire build.
if(existsSync(connectors)){
  mkdirSync(outputConnectors,{recursive:true});
  cpSync(connectors,outputConnectors,{recursive:true,force:true});
}

// Go converter core is plain ESM (.mjs + JSON catalogs) under src/, so tsc
// does not emit it; copy it beside the compiled server so runtime imports
// of ../go-converter/index.mjs resolve from dist-system/ as from src/.
const goConverter=fileURLToPath(new URL('../src/go-converter/',root));
const goConverterOutput=fileURLToPath(new URL('../dist-system/go-converter/',root));
mkdirSync(goConverterOutput,{recursive:true});
cpSync(goConverter,goConverterOutput,{recursive:true,force:true});

// GO Publish codegen is plain ESM too (publish-go-routes imports
// ../go-codegen/index.mjs and build.mjs at startup). Same copy, without the
// golden test fixtures.
const goCodegen=fileURLToPath(new URL('../src/go-codegen/',root));
const goCodegenOutput=fileURLToPath(new URL('../dist-system/go-codegen/',root));
mkdirSync(goCodegenOutput,{recursive:true});
cpSync(goCodegen,goCodegenOutput,{recursive:true,force:true,
  filter:(source)=>!source.includes('__golden__')});

// Package the standard-library Docker Mailserver IMAP/SMTP worker with releases.
const mailWorker=fileURLToPath(new URL('./mail-protocol.py',root));
const mailOutput=fileURLToPath(new URL('../dist-system/scripts/mail-protocol.py',root));
mkdirSync(fileURLToPath(new URL('../dist-system/scripts/',root)),{recursive:true});
cpSync(mailWorker,mailOutput,{force:true});
