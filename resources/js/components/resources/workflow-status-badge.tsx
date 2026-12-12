import { copyStatusUrl } from '@/lib/copy-status-url';
import { cn } from '@/lib/utils';

interface WorkflowStatusBadgeProps {
    status: string;
    doi?: string | null;
    previewUrl?: string | null;
    publicUrl?: string | null;
}

const colors: Record<string, string> = {
    published: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400',
    dead: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
    embargo: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-400',
    review: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
    draft: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
    curation: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300',
};

export function WorkflowStatusBadge({ status, doi, previewUrl, publicUrl }: WorkflowStatusBadgeProps) {
    const label = status.charAt(0).toUpperCase() + status.slice(1);
    const classes = cn(
        'inline-flex max-w-full items-center justify-center rounded-md px-2 py-0.5 text-sm font-medium',
        colors[status] ?? colors.curation,
    );
    let url: string | null | undefined;
    let target = 'preview page';
    let message = 'Preview URL copied to clipboard';
    if ((status === 'published' || status === 'dead') && doi) {
        url = 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/');
        target = 'DOI';
        message = 'DOI URL copied to clipboard';
    } else if (status === 'embargo' && publicUrl) {
        url = publicUrl;
        target = 'public landing page';
        message = 'Landing page URL copied to clipboard';
    } else if (status === 'review' || status === 'embargo') {
        url = previewUrl;
    }

    if (!url)
        return (
            <span className={classes} title={label}>
                {label}
            </span>
        );
    const href = url;
    const description = label + ' - Click to open ' + target + ' and copy URL to clipboard';

    return (
        <button
            type="button"
            className={cn(classes, 'cursor-pointer transition-colors hover:brightness-95')}
            aria-label={description}
            title={description}
            data-resource-row-action="true"
            onClick={() => {
                window.open(href, '_blank', 'noopener,noreferrer');
                void copyStatusUrl(href, message, target === 'preview page' ? 'URL with access token copied for sharing with reviewers' : href);
            }}
        >
            <span className="truncate">{label}</span>
        </button>
    );
}
