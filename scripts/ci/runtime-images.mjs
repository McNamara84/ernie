import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const digest = '@sha256:[a-f0-9]{64}$';
const legacyInfrastructure = {
    db: { pin: new RegExp('^mysql:9\\.7\\.\\d+' + digest, 'u'), name: 'MySQL 9.7' },
    redis: { pin: new RegExp('^redis:[\\w.-]+' + digest, 'u'), name: 'Redis' },
};

function registryImage(owner, kind) {
    if (!/^[a-z0-9-]+$/u.test(owner)) throw new Error('Invalid registry owner.');
    return `ghcr.io/${owner}/ernie-${kind}`;
}

function isPinnedRegistryImage(image, repository) {
    return typeof image === 'string' && image.startsWith(repository) && /^@sha256:[a-f0-9]{64}$/u.test(image.slice(repository.length));
}

export function infrastructureImages(services, overrides = {}, owner = 'mcnamara84') {
    return Object.fromEntries(Object.entries(legacyInfrastructure).map(([kind, { pin, name }]) => {
        const source = services?.[kind]?.image;
        const repository = registryImage(owner, kind);
        const override = overrides[kind];
        if (override) {
            if (source === `${repository}:deployment-template` && isPinnedRegistryImage(override, repository)) return [kind, override];
        } else if (pin.test(source) || isPinnedRegistryImage(source, repository)) {
            return [kind, source];
        }
        throw new Error(`Expected a pinned ${name} server from an approved repository.`);
    }));
}

export function pinInfrastructureImages(manifest, refs, owner) {
    for (const kind of Object.keys(legacyInfrastructure)) {
        const repository = registryImage(owner, kind);
        const template = `${repository}:deployment-template`;
        const parts = manifest.split(template);
        if (parts.length === 1 && !refs[kind]) continue;
        if (parts.length !== 2 || !isPinnedRegistryImage(refs[kind], repository)) {
            throw new Error(`Expected one ${kind} deployment template and its validated digest.`);
        }
        manifest = parts.join(refs[kind]);
    }
    return manifest;
}

export function runtimeImages(services, overrides = {}, owner = 'mcnamara84') {
    const images = infrastructureImages(services, overrides, owner);
    for (const [service, kind] of Object.entries({ app: 'app', webserver: 'nginx', fuji: 'fuji' })) {
        // The deploy branches contain a Portainer override with an immutable default.
        const value = services[service]?.image ?? '';
        const fallback = value.match(/^\$\{ERNIE_(?:STAGE|PROD)_(APP|NGINX|FUJI)_IMAGE:-([^}]+)\}$/u);
        const image = overrides[kind] || (fallback?.[1] === kind.toUpperCase() ? fallback[2] : value);
        if (!isPinnedRegistryImage(image, registryImage(owner, kind))) throw new Error('Expected a pinned ' + kind + ' image.');
        images[kind] = image;
    }
    // Every worker must run the same application image as the web process.
    for (const [service, config] of Object.entries(services)) {
        if (!['webserver', 'db', 'redis', 'fuji'].includes(service) && config.image !== services.app.image) throw new Error('Unexpected application image for ' + service);
    }
    return images;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const env = process.env;
    const owner = env.GITHUB_REPOSITORY_OWNER?.toLowerCase() ?? 'mcnamara84';
    const infrastructure = { db: env.DB_IMAGE_REF, redis: env.REDIS_IMAGE_REF };
    if (process.argv[2] === 'pin-infrastructure') {
        const path = process.argv[3];
        writeFileSync(path, pinInfrastructureImages(readFileSync(path, 'utf8'), infrastructure, owner));
    } else {
        const { services } = JSON.parse(readFileSync(0, 'utf8'));
        const images = runtimeImages(services, { ...infrastructure, app: env.APP_IMAGE_REF, nginx: env.NGINX_IMAGE_REF, fuji: env.FUJI_IMAGE_REF }, owner);
        for (const [kind, image] of Object.entries(images)) console.log(kind + ' ' + image);
    }
}
