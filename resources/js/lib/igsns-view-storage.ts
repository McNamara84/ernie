export const IGSNS_VIEW_STORAGE_KEY = 'ernie.igsns.view.v1';

export type IgsnsView = 'list' | 'hierarchy';

export function readStoredIgsnsView(): IgsnsView | null {
    try {
        const view = window.localStorage.getItem(IGSNS_VIEW_STORAGE_KEY);
        return view === 'list' || view === 'hierarchy' ? view : null;
    } catch {
        return null;
    }
}

export function persistIgsnsView(view: IgsnsView): void {
    try {
        window.localStorage.setItem(IGSNS_VIEW_STORAGE_KEY, view);
    } catch {
        // Navigation also works when the browser restricts storage.
    }
}
