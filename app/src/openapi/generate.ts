/**
 * Writes the generated OpenAPI document to openapi.json (repo-checked
 * artifact, Definition of Done for API changes). Run: `npm run openapi`.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildOpenApiDocument } from './openapi-document';

const out = join(__dirname, '..', '..', 'openapi.json');
writeFileSync(out, `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`);
console.log(`OpenAPI document written to ${out}`); // build script, not app runtime
