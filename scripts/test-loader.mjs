import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL &&
      !path.extname(specifier)
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      for (const candidate of [`${specifier}.ts`, `${specifier}/index.ts`]) {
        const absPath = path.resolve(parentDir, candidate);
        if (fs.existsSync(absPath)) {
          return {
            url: pathToFileURL(absPath).href,
            shortCircuit: true,
          };
        }
      }
    }
    throw err;
  }
}
