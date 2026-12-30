interface ImageSize {
    width: number;
    height: number;
}

interface DarkModeImageProps {
    lightSrc: string;
    darkSrc: string;
    alt: string;
    className?: string;
    /** Intrinsic sizes. The browser reserves the space before the image arrives. */
    lightSize?: ImageSize;
    darkSize?: ImageSize;
}

/**
 * Renders a `<picture>` element that switches between light and dark logo variants.
 *
 * The `<source media="(prefers-color-scheme: dark)">` is evaluated natively by the
 * browser based on the operating system's color scheme setting — it does not depend
 * on any JavaScript class toggling (e.g. the `.dark` utility class).
 */
export function DarkModeImage({ lightSrc, darkSrc, alt, className, lightSize, darkSize }: DarkModeImageProps) {
    return (
        <picture data-slot="dark-mode-image">
            <source srcSet={darkSrc} media="(prefers-color-scheme: dark)" {...darkSize} />
            <img src={lightSrc} alt={alt} className={className} {...lightSize} />
        </picture>
    );
}
