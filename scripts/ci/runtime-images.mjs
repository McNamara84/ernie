import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const digest = '@sha256:[a-f0-9]{64}$';
const mysqlPin = new RegExp('^mysql:9\\.7\\.\\d+' + digest, 'u');
const redisPin = new RegExp('^redis:[\\w.-]+' + digest, 'u');

export function infrastructureImages(services) {
    const db = services?.db?.image;
    const redis = services?.redis?.image;
    if (!mysqlPin.test(db)) throw new Error('Expected a pinned MySQL 9.7 server from an approved repository.');
    if (!redisPin.test(redis)) throw new Error('Expected a pinned Redis server.');
    return { db, redis };
}

export function runtimeImages(services, overrides = {}, owner = 'mcnamara84') {
    if (!/^[a-z0-9-]+$/u.test(owner)) throw new Error('Invalid registry owner.');
    const images = infrastructureImages(services);
    for (const [service, kind] of Object.entries({ app: 'app', webserver: 'nginx', fuji: 'fuji' })) {
        // The deploy branches contain a Portainer override with an immutable default.
        const value = services[service]?.image ?? '';
        const fallback = value.match(/^\$\{ERNIE_(?:STAGE|PROD)_(APP|NGINX|FUJI)_IMAGE:-([^}]+)\}$/u);
        const image = overrides[kind] || (fallback?.[1] === kind.toUpperCase() ? fallback[2] : value);
        const prefix = 'ghcr.io/' + owner + '/ernie-' + kind;
        if (!image.startsWith(prefix + '@') || !/^@sha256:[a-f0-9]{64}$/u.test(image.slice(prefix.length))) throw new Error('Expected a pinned ' + kind + ' image.');
        images[kind] = image;
    }
    // Every worker must run the same application image as the web process.
    for (const [service, config] of Object.entries(services)) {
        if (!['webserver', 'db', 'redis', 'fuji'].includes(service) && config.image !== services.app.image) throw new Error('Unexpected application image for ' + service);
    }
    return images;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const services = JSON.parse(readFileSync(0, 'utf8')).services;
    const env = process.env;
    const images = process.argv[2] === 'infrastructure' ? infrastructureImages(services)
        : runtimeImages(services, { app: env.APP_IMAGE_REF, nginx: env.NGINX_IMAGE_REF, fuji: env.FUJI_IMAGE_REF }, env.GITHUB_REPOSITORY_OWNER?.toLowerCase());
    for (const [kind, image] of Object.entries(images)) console.log(kind + ' ' + image);
}
