/**
 * La versión que muestra el ERP (menú lateral y login) sale de package.json: cada publicación
 * del ERP sube el número ahí (Galaviz, 15/12: "estar aumentando de versión para saber que ya se
 * hicieron cambios"). CI exige el aumento en cada PR que toque apps/crm-web.
 */
const { version } = require("./package.json");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@hangar421/shared"],
  env: {
    NEXT_PUBLIC_APP_VERSION: version,
  },
};

module.exports = nextConfig;
