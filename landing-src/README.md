# Landing page animation source

`main.js` holds the 3D orb (Three.js with custom shaders) and the scroll animation (GSAP).
It is bundled into `landing/js/main.js`, which is what the site serves. To rebuild after a change:

```bash
mkdir -p /tmp/lb && cd /tmp/lb && npm i gsap@3.15.1 three@0.187.0 esbuild
cd - && NODE_PATH=/tmp/lb/node_modules /tmp/lb/node_modules/.bin/esbuild landing-src/main.js --bundle --minify --format=esm --target=es2020 --legal-comments=none --outfile=landing/js/main.js
```
