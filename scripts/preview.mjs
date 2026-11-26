import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('../', import.meta.url))
const options = { absWorkingDir: project, bundle: true, target: 'es2022', write: false, legalComments: 'none' }

function mountPreview({ createHostBridge, mountToaster }, css) {
  const bridge = createHostBridge(window, {
    initialState: { status: 'idle', sessionId: 'demo', sessionTitle: '构建检查' },
  })
  mountToaster(window, bridge, css)
  document.getElementById('theme-sel').addEventListener('change', e => {
    document.body.dataset.dark = e.target.value
  })
  for (const btn of document.querySelectorAll('[data-sim]')) {
    btn.addEventListener('click', () => bridge.update({ status: btn.dataset.sim }))
  }
}

const [css, shell] = await Promise.all([
  build({ ...options, entryPoints: ['src/style.css'] }),
  readFile(new URL('preview-host.html', import.meta.url), 'utf8'),
])
const js = await build({
  ...options,
  stdin: {
    resolveDir: project,
    contents: `import { createHostBridge } from './src/host-bridge.js';
      import { mountToaster } from './src/toaster.js';
      (${mountPreview.toString()})({ createHostBridge, mountToaster }, ${JSON.stringify(css.outputFiles[0].text)});`,
  },
  format: 'iife',
})

const html = shell.replace('<!-- client-script -->', () => `<script>${js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script>`)
const outDir = new URL('../dist/', import.meta.url)
await mkdir(outDir, { recursive: true })
await writeFile(new URL('preview.html', outDir), html)
console.log('dist/preview.html built')
