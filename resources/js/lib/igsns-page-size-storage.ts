export const IGSNS_PAGE_SIZE_STORAGE_KEY = 'ernie.igsns.page-size.v1';
export const IGSNS_PAGE_SIZE_COOKIE = 'igsns_page_size';
export const IGSNS_PAGE_SIZE_OPTIONS = [10, 100, 1000] as const;
const LEGACY_IGSNS_PAGE_SIZE_OPTIONS = [25, 50] as const;
const PAGE_SIZE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

export type IgsnsPageSize = (typeof IGSNS_PAGE_SIZE_OPTIONS)[number];

export function isIgsnsPageSize(value: unknown): value is IgsnsPageSize {
    return typeof value === 'number' && IGSNS_PAGE_SIZE_OPTIONS.some((option) => option === value);
}

function getLocalStorage(): Storage | null {
    if (typeof window === 'undefined') {
        return null;
    }

    try {
        return window.localStorage;
    } catch {
        return null;
    }
}

function readPageSizeCookie(): IgsnsPageSize | null {
    try {
        const prefix = `${IGSNS_PAGE_SIZE_COOKIE}=`;
        const cookie = document.cookie
            .split(';')
            .map((entry) => entry.trim())
            .find((entry) => entry.startsWith(prefix));
        return IGSNS_PAGE_SIZE_OPTIONS.find((option) => cookie === `${prefix}${option}`) ?? null;
    } catch {
        return null;
    }
}

function persistPageSizeCookie(pageSize: IgsnsPageSize): void {
    try {
        const secure = window.location.protocol === 'https:' ? '; Secure' : '';
        document.cookie = `${IGSNS_PAGE_SIZE_COOKIE}=${pageSize}; Path=/igsns; Max-Age=${PAGE_SIZE_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
    } catch {
        // Local storage can still preserve the preference when cookies are unavailable.
    }
}

export function readStoredIgsnsPageSize(): IgsnsPageSize | null {
    const cookieSize = readPageSizeCookie();
    if (cookieSize !== null) {
        return cookieSize;
    }

    const storage = getLocalStorage();
    if (!storage) {
        return null;
    }

    try {
        const storedValue = storage.getItem(IGSNS_PAGE_SIZE_STORAGE_KEY);
        if (storedValue === null) {
            return null;
        }

        const parsedValue: unknown = JSON.parse(storedValue);
        if (isIgsnsPageSize(parsedValue)) {
            persistPageSizeCookie(parsedValue);
            return parsedValue;
        }

        if (typeof parsedValue === 'number' && LEGACY_IGSNS_PAGE_SIZE_OPTIONS.some((option) => option === parsedValue)) {
            persistIgsnsPageSize(100);
            return 100;
        }

        storage.removeItem(IGSNS_PAGE_SIZE_STORAGE_KEY);
    } catch {
        try {
            storage.removeItem(IGSNS_PAGE_SIZE_STORAGE_KEY);
        } catch {
            // Storage may be unavailable in privacy-restricted browsers.
        }
    }

    return null;
}

export function persistIgsnsPageSize(pageSize: IgsnsPageSize): void {
    persistPageSizeCookie(pageSize);

    const storage = getLocalStorage();
    if (!storage) {
        return;
    }

    try {
        storage.setItem(IGSNS_PAGE_SIZE_STORAGE_KEY, JSON.stringify(pageSize));
    } catch {
        // A storage failure must never prevent pagination.
    }
}
