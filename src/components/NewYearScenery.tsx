import nyBgLandscape from '../assets/images/ny2027_bg_landscape.webp';
import nyBandTop from '../assets/images/ny2027_band_top.webp';
import nyBandBottom from '../assets/images/ny2027_band_bottom.webp';

interface NewYearSceneryProps {
  variant: 'loading' | 'page';
}

/**
 * Optimized responsive New Year 2027 background scenery derived directly from
 * the reference image (WebP assets only; zero AI redrawing).
 * - Landscape: full-bleed 1:1 reference WebP (67 KB)
 * - Portrait: exact top (24 KB) & bottom (11 KB) reference bands seamlessly
 *   feathered over the matching midnight-blue sky gradient so pine branches,
 *   warm golden lights, all 5 fireworks, and bottom snow never crop at any width
 *   from 320px to 1920px.
 * Always pointer-events-none so browsing, forms, and payments remain unobstructed.
 */
export function NewYearScenery({ variant }: NewYearSceneryProps) {
  const isLoading = variant === 'loading';

  return (
    <div
      aria-hidden="true"
      data-testid={isLoading ? 'new-year-loading-scenery' : 'new-year-page-backdrop'}
      className="pointer-events-none select-none fixed inset-0 overflow-hidden z-0"
      style={{
        background:
          'linear-gradient(180deg, #011126 0%, #011b39 18%, #02264c 48%, #04264b 78%, #0f345c 100%)',
      }}
    >
      {/* Landscape: exact cleaned reference WebP matching desktop/laptop/iPad landscape */}
      <img
        src={nyBgLandscape}
        alt=""
        decoding="async"
        loading="eager"
        className={`hidden landscape:block w-full h-full object-cover object-center ${
          isLoading ? 'opacity-100' : 'opacity-95'
        }`}
      />

      {/* Portrait (320px–768px portrait & narrow tablets): zero-crop top & bottom reference bands */}
      <div className="block landscape:hidden absolute inset-0 overflow-hidden">
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(85% 48% at 50% 50%, rgba(12, 58, 112, 0.24), transparent 72%)',
          }}
        />
        <img
          src={nyBandTop}
          alt=""
          decoding="async"
          loading="eager"
          className={`absolute top-0 inset-x-0 w-full h-auto ${
            isLoading ? 'opacity-100' : 'opacity-95'
          }`}
        />
        <img
          src={nyBandBottom}
          alt=""
          decoding="async"
          loading="eager"
          className={`absolute bottom-0 inset-x-0 w-full h-auto ${
            isLoading ? 'opacity-100' : 'opacity-95'
          }`}
        />
      </div>

      {/* Light atmospheric readability veil preserving crisp fireworks, pine branches, lights & snow */}
      <div
        className="absolute inset-0"
        style={{
          background: isLoading
            ? 'radial-gradient(560px 380px at 50% 50%, rgba(2, 12, 28, 0.14), transparent 72%)'
            : 'radial-gradient(920px 560px at 50% 50%, rgba(2, 14, 34, 0.34), rgba(2, 12, 28, 0.12) 72%), linear-gradient(180deg, rgba(1, 10, 24, 0.16) 0%, rgba(2, 14, 34, 0.22) 50%, rgba(1, 12, 28, 0.24) 100%)',
        }}
      />
    </div>
  );
}
