'use strict';
// Fabrique une version mono-fichier : serveur, modules et interface dans un seul .js,
// pour un depot sur le NAS sans arborescence de fichiers.
const fs = require('fs');
const path = require('path');

const publics = ['index.html', 'app.js', 'style.css'];
const assets = {};
for (const nom of publics) {
  assets['/' + nom] = fs.readFileSync(path.join(__dirname, 'public', nom), 'utf8');
}

const modules = {};
for (const nom of ['pmu', 'zeturf', 'selection', 'pastille']) {
  modules['./lib/' + nom] = fs.readFileSync(path.join(__dirname, 'lib', nom + '.js'), 'utf8');
}

let serveur = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
serveur = serveur.replace(/^'use strict';\n/, '');
for (const cle of Object.keys(modules)) {
  serveur = serveur.split(`require('${cle}')`).join(`__module('${cle}')`);
}

const entete = `'use strict';
// Version mono-fichier generee par build-single.js. Ne pas modifier a la main.
const __sources = ${JSON.stringify(modules)};
const __caches = {};
function __module(nom) {
  if (__caches[nom]) return __caches[nom].exports;
  const module = { exports: {} };
  __caches[nom] = module;
  new Function('module', 'exports', 'require', __sources[nom])(module, module.exports, () => {
    throw new Error('require inattendu dans ' + nom);
  });
  return module.exports;
}
global.__ASSETS__ = ${JSON.stringify(assets)};
`;

fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
const sortie = path.join(__dirname, 'dist', 'hippisme.js');
fs.writeFileSync(sortie, entete + serveur);
console.log('ecrit', sortie, fs.statSync(sortie).size, 'octets');
