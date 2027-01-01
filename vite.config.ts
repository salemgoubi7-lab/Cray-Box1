import {execFileSync} from 'child_process';
import fs from 'fs';
import path from 'path';
import {type Plugin, defineConfig} from 'vite';

let engineBundleBuilt = false;

// The launcher fetches the three.js/cannon.js engine as a standalone script
// (build/sketchbook.min.js), so it must be bundled before Vite copies public/.
function buildSketchbookEngine(): Plugin {
  const bundleScript = path.resolve(__dirname, 'scripts/build-sketchbook.mjs');
  const publicBuildDir = path.resolve(__dirname, 'public/build');

  const ensureBundleBuilt = (): void => {
    if (engineBundleBuilt && fs.existsSync(path.join(publicBuildDir, 'sketchbook.min.js'))) {
      return;
    }
    execFileSync(process.execPath, [bundleScript], {
      stdio: 'inherit',
    });
    engineBundleBuilt = true;
  };

  return {
    name: 'build-sketchbook-engine',
    async buildStart(): Promise<void> {
      ensureBundleBuilt();
    },
    configureServer(server): void {
      // Ensure the engine bundle exists and serve it directly so Vite's SPA
      // fallback never intercepts /build/sketchbook.min.js when watch is disabled.
      ensureBundleBuilt();
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url || '').split('?')[0];
        if (cleanUrl === '/build/sketchbook.min.js') {
          ensureBundleBuilt();
          const filePath = path.join(publicBuildDir, 'sketchbook.min.js');
          if (fs.existsSync(filePath)) {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
            fs.createReadStream(filePath).pipe(res);
            return;
          }
        }
        next();
      });
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      buildSketchbookEngine(),
      {
        name: 'copy-engine-bundle',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const publicBuild = path.resolve(__dirname, 'public/build');
          const distBuild = path.resolve(distDir, 'build');
          if (fs.existsSync(distDir) && fs.existsSync(publicBuild)) {
            fs.cpSync(publicBuild, distBuild, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
