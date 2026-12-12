import path from 'node:path'
import { register } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const dir = path.dirname(fileURLToPath(import.meta.url))
register(pathToFileURL(path.join(dir, 'alias-hooks.mjs')).href)
