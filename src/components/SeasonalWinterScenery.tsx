import winterBackdrop from '../assets/images/winter_backdrop_1798039835790.jpg';
import winterFrostCrystals from '../assets/images/winter_frost_crystals_1798039916500.jpg';
import winterPineBottomLeft from '../assets/images/winter_pine_bottom_left_1798039838499.jpg';
import winterPineBottomRight from '../assets/images/winter_pine_bottom_right_1798039837135.jpg';
import winterPineTopLeft from '../assets/images/winter_pine_top_left_1798039835881.jpg';
import winterPineTopRight from '../assets/images/winter_pine_top_right_1798039835914.jpg';
import winterSnowDrift from '../assets/images/winter_snow_drift_1798039838287.jpg';

interface SeasonalWinterSceneryProps {
  variant: 'loading' | 'page';
}

/**
 * Photorealistic layered seasonal winter scenery (no Christmas motifs).
 * All decorative assets have pure #000000 backgrounds blended with `mix-blend-mode: screen`.
 * Rendered exclusively while `winterActive` is true (auto-expires 16 Jan 2027 00:00 IST).
 */
export function SeasonalWinterScenery({ variant }: SeasonalWinterSceneryProps) {
  if (variant === 'loading') {
    return (
      <div
        aria-hidden="true"
        data-testid="winter-loading-scenery"
        className="pointer-events-none select-none fixed inset-0 overflow-hidden z-0 bg-[#020a16]"
      >
        {/* Full-bleed midnight winter atmosphere with frosted window on the right */}
        <img
          src={winterBackdrop}
          alt=""
          decoding="async"
          loading="eager"
          className="absolute inset-0 w-full h-full object-cover object-[78%_center] sm:object-right opacity-95"
        />

        {/* Subtle atmospheric mist + depth vignette preserving frosted window glow */}
        <div
          className="zk-winter-mist-veil absolute inset-0"
          style={{
            background:
              'radial-gradient(680px 440px at 50% 48%, rgba(58, 162, 232, 0.2), transparent 68%), radial-gradient(520px 380px at 14% 76%, rgba(118, 198, 240, 0.16), transparent 68%), linear-gradient(180deg, rgba(2, 10, 22, 0.36) 0%, rgba(4, 16, 32, 0.18) 50%, rgba(2, 11, 24, 0.45) 100%)',
          }}
        />

        {/* Outer edge crystalline window frost */}
        <img
          src={winterFrostCrystals}
          alt=""
          decoding="async"
          loading="eager"
          className="absolute inset-0 w-full h-full object-fill mix-blend-screen opacity-42"
        />

        {/* Snow accumulation bank along the bottom edge showing the full wavy crest & mist */}
        <img
          src={winterSnowDrift}
          alt=""
          decoding="async"
          loading="eager"
          style={{
            WebkitMaskImage:
              'linear-gradient(to top, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 62%, rgba(0,0,0,0) 100%)',
            maskImage:
              'linear-gradient(to top, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 62%, rgba(0,0,0,0) 100%)',
          }}
          className="absolute bottom-0 inset-x-0 w-full h-[260px] sm:h-[320px] lg:h-[390px] object-cover object-bottom mix-blend-screen opacity-95"
        />

        {/* Four corner photorealistic frosted pine branches */}
        <img
          src={winterPineTopLeft}
          alt=""
          decoding="async"
          loading="eager"
          className="absolute top-0 left-0 w-44 sm:w-64 lg:w-80 xl:w-[360px] h-auto mix-blend-screen opacity-95"
        />
        <img
          src={winterPineTopRight}
          alt=""
          decoding="async"
          loading="eager"
          className="absolute top-0 right-0 w-40 sm:w-60 lg:w-72 xl:w-[320px] h-auto mix-blend-screen opacity-90"
        />
        <img
          src={winterPineBottomLeft}
          alt=""
          decoding="async"
          loading="eager"
          className="absolute bottom-[-8px] left-[-6px] w-40 sm:w-60 lg:w-72 xl:w-[320px] h-auto mix-blend-screen opacity-95"
        />
        <img
          src={winterPineBottomRight}
          alt=""
          decoding="async"
          loading="eager"
          className="absolute bottom-[-8px] right-[-6px] w-40 sm:w-60 lg:w-72 xl:w-[320px] h-auto mix-blend-screen opacity-95"
        />
      </div>
    );
  }

  return (
    <>
      {/* Fixed deep backdrop behind main content & translucent frosted glass cards */}
      <div
        aria-hidden="true"
        data-testid="winter-page-backdrop"
        className="pointer-events-none select-none fixed inset-0 overflow-hidden z-0 bg-[#020b18]"
      >
        <img
          src={winterBackdrop}
          alt=""
          decoding="async"
          loading="eager"
          className="absolute inset-0 w-full h-full object-cover object-[35%_center] md:object-right opacity-88"
        />
        {/* Readability gradient over backdrop so frosted glass & white typography stay crisp */}
        <div
          className="zk-winter-mist-veil absolute inset-0"
          style={{
            background:
              'radial-gradient(960px 560px at 18% 12%, rgba(56, 152, 226, 0.2), transparent 64%), radial-gradient(760px 480px at 88% 72%, rgba(124, 226, 255, 0.12), transparent 62%), linear-gradient(180deg, rgba(2, 11, 24, 0.56) 0%, rgba(4, 18, 36, 0.46) 46%, rgba(2, 11, 24, 0.66) 100%)',
          }}
        />
        {/* Subtle viewport-edge crystalline frost */}
        <img
          src={winterFrostCrystals}
          alt=""
          decoding="async"
          loading="eager"
          className="hidden sm:block absolute inset-0 w-full h-full object-fill mix-blend-screen opacity-22"
        />
      </div>

      {/* Framing snow-covered pine branches tucked cleanly into outer corners (zero text/button blocking) */}
      <img
        src={winterPineTopLeft}
        alt=""
        aria-hidden="true"
        decoding="async"
        loading="eager"
        className="pointer-events-none select-none fixed top-[50px] md:top-[58px] -left-3 sm:-left-2 md:-left-3 lg:-left-2 xl:left-0 w-20 sm:w-28 md:w-36 lg:w-44 xl:w-48 h-auto z-[30] mix-blend-screen opacity-55 sm:opacity-72 md:opacity-88"
      />
      <img
        src={winterPineTopRight}
        alt=""
        aria-hidden="true"
        decoding="async"
        loading="eager"
        className="pointer-events-none select-none fixed top-[50px] md:top-[58px] -right-3 sm:-right-2 md:-right-3 lg:-right-2 xl:right-0 w-20 sm:w-28 md:w-36 lg:w-44 xl:w-48 h-auto z-[30] mix-blend-screen opacity-55 sm:opacity-72 md:opacity-85"
      />
      <img
        src={winterPineBottomLeft}
        alt=""
        aria-hidden="true"
        decoding="async"
        loading="eager"
        className="pointer-events-none select-none fixed bottom-[58px] md:bottom-0 -left-3 sm:-left-2 md:-left-2 xl:left-0 w-20 sm:w-28 md:w-36 lg:w-44 xl:w-48 h-auto z-[30] mix-blend-screen opacity-50 sm:opacity-72 md:opacity-90"
      />
      <img
        src={winterPineBottomRight}
        alt=""
        aria-hidden="true"
        decoding="async"
        loading="eager"
        className="pointer-events-none select-none fixed bottom-[58px] md:bottom-0 -right-3 sm:-right-2 md:-right-2 xl:right-0 w-20 sm:w-28 md:w-36 lg:w-44 xl:w-48 h-auto z-[30] mix-blend-screen opacity-50 sm:opacity-72 md:opacity-90"
      />

      {/* Undulating white snow accumulation bank along the bottom desktop viewport edge */}
      <img
        src={winterSnowDrift}
        alt=""
        aria-hidden="true"
        decoding="async"
        loading="eager"
        style={{
          WebkitMaskImage:
            'linear-gradient(to top, rgba(0,0,0,1) 0%, rgba(0,0,0,0.82) 55%, rgba(0,0,0,0) 100%)',
          maskImage:
            'linear-gradient(to top, rgba(0,0,0,1) 0%, rgba(0,0,0,0.82) 55%, rgba(0,0,0,0) 100%)',
        }}
        className="hidden md:block pointer-events-none select-none fixed bottom-0 inset-x-0 w-full h-[90px] lg:h-[110px] object-cover object-[50%_72%] z-[29] mix-blend-screen opacity-65"
      />
    </>
  );
}

/**
 * Crystalline hoarfrost corner texture rendered inside the LoadingScreen glass card.
 */
export function WinterLoadingCardDecor() {
  return (
    <img
      src={winterFrostCrystals}
      alt=""
      aria-hidden="true"
      decoding="async"
      loading="eager"
      className="pointer-events-none select-none absolute inset-0 w-full h-full object-fill rounded-[24px] mix-blend-screen opacity-75"
    />
  );
}

/**
 * Snow ridge perched along the top rim of the centered LoadingScreen glass card.
 * Rendered as a sibling of the card so mix-blend-mode: screen blends directly against the sky backdrop.
 */
export function WinterLoadingCardSnowCap() {
  return (
    <img
      src={winterSnowDrift}
      alt=""
      aria-hidden="true"
      decoding="async"
      loading="eager"
      style={{
        top: 'calc(50% - 178px)',
        WebkitMaskImage:
          'radial-gradient(ellipse 46% 78% at 50% 88%, rgba(0,0,0,1) 28%, rgba(0,0,0,0) 94%)',
        maskImage:
          'radial-gradient(ellipse 46% 78% at 50% 88%, rgba(0,0,0,1) 28%, rgba(0,0,0,0) 94%)',
      }}
      className="hidden sm:block pointer-events-none select-none fixed left-1/2 -translate-x-1/2 w-[min(86vw,438px)] h-[58px] object-cover object-[50%_70%] z-[11] mix-blend-screen opacity-95"
    />
  );
}

/**
 * Realistic horizontal snow accumulation & cold mist ridge perched across the top border of the footer.
 */
export function WinterFooterSnowCap() {
  return (
    <img
      src={winterSnowDrift}
      alt=""
      aria-hidden="true"
      decoding="async"
      loading="lazy"
      style={{
        WebkitMaskImage:
          'linear-gradient(to top, rgba(0,0,0,1) 0%, rgba(0,0,0,0.92) 55%, rgba(0,0,0,0) 100%)',
        maskImage:
          'linear-gradient(to top, rgba(0,0,0,1) 0%, rgba(0,0,0,0.92) 55%, rgba(0,0,0,0) 100%)',
      }}
      className="pointer-events-none select-none absolute top-[-36px] md:top-[-46px] inset-x-0 w-full h-[72px] md:h-[112px] object-cover object-[50%_68%] mix-blend-screen opacity-90"
    />
  );
}
