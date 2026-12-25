import { Link } from 'react-router-dom';
import { ArrowRight, Clock, Minus, Plus } from 'lucide-react';
import { FoodImage, SiteMediaDisplay } from '../BrandLogo';
import { ChocolateTruffleCakeCard } from '../ChocolateTruffleCakeCard';
import { FssaiLicenceSection } from '../FssaiLicenceSection';
import { OrderStepsBar } from '../OrderStepsBar';
import { StockNoticeBanner } from '../StockNoticeBanner';
import { useApp } from '../../context/AppContext';
import {
  BENTO_CAKE_IMAGE_URL,
  CAKES_CELEBRATION_IMAGE_URL,
  CHOCOLATE_TRUFFLE_BENTO_CAKE_IMAGE_URL,
} from '../../data/catalog';
import { getInventoryStatusMeta, getRemainingAddableQuantity } from '../../lib/inventory';
import { formatPrepTimeLabel } from '../../lib/prepTime';
import { formatRupees } from '../../lib/pricing';
import type { CakeMenuItem } from '../../types';

interface MobileCakesViewProps {
  bentoCakes: CakeMenuItem[];
  truffleCakes: CakeMenuItem[];
  selectedFlavours: Record<string, string>;
  flavourErrors: Record<string, string>;
  onSelectFlavour: (cakeId: string, flavour: string) => void;
  onFlavourError: (cakeId: string, message: string) => void;
}

export function MobileCakesView({
  bentoCakes,
  truffleCakes,
  selectedFlavours,
  flavourErrors,
  onSelectFlavour,
  onFlavourError,
}: MobileCakesViewProps) {
  const {
    cart,
    addToCart,
    updateCartQuantity,
    settings,
    resolveSectionMedia,
  } = useApp();
  const cakesHeroMedia = resolveSectionMedia('cakes_hero', CAKES_CELEBRATION_IMAGE_URL);

  const getCartQty = (cartKey: string) =>
    cart.find((c) => c.cartKey === cartKey)?.quantity ?? 0;

  return (
    <div className="md:hidden px-3.5 pt-3 pb-8 space-y-5">
      {/* Compact Hero Card */}
      <section className="bg-[#0A0A0B] text-white rounded-2xl overflow-hidden border border-zinc-800">
        {cakesHeroMedia.mediaType === 'video' ? (
          <>
            <div className="aspect-video bg-zinc-950 overflow-hidden">
              <SiteMediaDisplay
                mediaUrl={cakesHeroMedia.mediaUrl}
                derivativeUrl={cakesHeroMedia.derivativeUrl}
                mediaType="video"
                alt="ZAIKORA KITCHENS Fresh Bento Cakes and Chocolate Truffle Cake"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="px-4 pt-3">
              <p className="text-[11px] font-semibold tracking-widest text-[#E88D14]">
                FRESH CAKES
              </p>
              <h1 className="text-lg font-bold text-white leading-snug mt-0.5">
                Bento Cakes &amp; Chocolate Truffle Cake
              </h1>
            </div>
          </>
        ) : (
          <div className="relative h-36 bg-zinc-900 overflow-hidden">
            <FoodImage
              src={cakesHeroMedia.mediaUrl}
              derivativeSrc={cakesHeroMedia.derivativeUrl}
              alt="ZAIKORA KITCHENS Fresh Bento Cakes and Chocolate Truffle Cake"
              priority="high"
              loading="eager"
              className="w-full h-full object-contain"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0A0A0B] via-[#0A0A0B]/40 to-transparent" />
            <div className="absolute bottom-3 left-4 right-4">
              <p className="text-[11px] font-semibold tracking-widest text-[#E88D14]">
                FRESH CAKES
              </p>
              <h1 className="text-lg font-bold text-white leading-snug mt-0.5">
                Bento Cakes &amp; Chocolate Truffle Cake
              </h1>
            </div>
          </div>
        )}
        <div className="px-4 py-3 text-xs text-zinc-300 space-y-1">
          <p className="flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#E88D14] shrink-0" />
            <span>Bento Cakes: minimum 1 hour notice</span>
          </p>
          <p className="flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#E88D14] shrink-0" />
            <span>Chocolate Truffle Cake: pre-order at least 1 day in advance</span>
          </p>
        </div>
      </section>

      <OrderStepsBar currentStep={1} />
      <StockNoticeBanner compact />

      {/* Exactly 3 Active Cake Cards */}
      <section className="space-y-3">
        <div className="space-y-0.5">
          <h2 className="text-base font-bold text-zinc-900">Cakes Menu</h2>
          <p className="text-xs text-zinc-500">
            Add any cake message in Additional Cooking Instructions at checkout.
          </p>
        </div>

        {/* Bento Cakes (₹250 multi-flavor & ₹350 Chocolate Truffle Bento) */}
        {bentoCakes.map((cake) => {
          const isTruffleBento = cake.id === 'chocolate-truffle-bento-cake';
          const flavours =
            cake.flavours && cake.flavours.length > 0
              ? cake.flavours
              : isTruffleBento
              ? ['Chocolate Truffle']
              : ['Vanilla', 'Chocolate', 'Pineapple'];
          const needsSelection = flavours.length > 1;
          const activeFlavour = needsSelection
            ? selectedFlavours[cake.id] || ''
            : flavours[0];
          const cartKey = activeFlavour ? `cake:${cake.id}:${activeFlavour}` : '';
          const qty = cartKey ? getCartQty(cartKey) : 0;
          const stockMeta = getInventoryStatusMeta(cake, { isCake: true });
          const remainingForSelected = getRemainingAddableQuantity(
            cart,
            cake,
            'cake',
            cartKey || undefined
          );
          const canOrder = stockMeta.orderable && settings.isAcceptingOrders;
          const fallbackImg = isTruffleBento
            ? CHOCOLATE_TRUFFLE_BENTO_CAKE_IMAGE_URL
            : BENTO_CAKE_IMAGE_URL;
          const flavourErr = flavourErrors[cake.id];

          return (
            <div
              key={cake.id}
              data-testid={`mobile-cake-card-${cake.id}`}
              className="bg-white border border-zinc-200 rounded-xl p-3.5 space-y-3"
            >
              <div className="flex items-start gap-3">
                <div className="w-24 h-24 rounded-lg overflow-hidden bg-zinc-100 shrink-0 relative">
                  <FoodImage
                    src={cake.imageUrl || fallbackImg}
                    derivativeSrc={cake.imageDerivativeUrl}
                    fallbackSrc={fallbackImg}
                    alt={cake.name}
                    className="w-full h-full object-cover"
                  />
                  {stockMeta.code !== 'AVAILABLE' && (
                    <span
                      className={`absolute top-1 left-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        stockMeta.code === 'SOLD_OUT'
                          ? 'bg-red-600 text-white'
                          : stockMeta.code === 'UNAVAILABLE'
                          ? 'bg-zinc-900 text-white'
                          : 'bg-amber-400 text-black'
                      }`}
                    >
                      {stockMeta.code === 'SOLD_OUT' ? 'SOLD OUT' : stockMeta.customerBadge}
                    </span>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[11px] text-zinc-500">
                    {cake.quantityLabel} · 1 hr notice
                  </p>
                  <h3 className="text-base font-bold text-zinc-900 mt-0.5">{cake.name}</h3>
                  {typeof cake.prepTimeMinutes === 'number' && cake.prepTimeMinutes > 0 && (
                    <p className="inline-flex items-center gap-1 mt-0.5 text-[11px] font-semibold text-amber-800">
                      <Clock className="w-3 h-3 text-[#D97706]" />
                      <span>Prep time: {formatPrepTimeLabel(cake.prepTimeMinutes)}</span>
                    </p>
                  )}
                  {stockMeta.code !== 'AVAILABLE' && (
                    <p
                      className={`text-[11px] font-bold mt-0.5 ${
                        stockMeta.code === 'SOLD_OUT'
                          ? 'text-red-600'
                          : stockMeta.code === 'LOW_STOCK'
                          ? 'text-amber-700'
                          : 'text-zinc-500'
                      }`}
                    >
                      {stockMeta.customerWarning || stockMeta.customerBadge}
                    </p>
                  )}
                  <p className="text-xs text-zinc-600 mt-1">{cake.description}</p>
                  <p className="text-base font-bold font-mono tabular-nums text-zinc-900 mt-1.5">
                    {formatRupees(cake.originalPrice)}{' '}
                    <span className="text-[11px] font-sans font-normal text-zinc-500">
                      {cake.priceUnit || 'per cake'}
                    </span>
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-zinc-800">
                  {needsSelection ? 'Select Flavor *' : 'Flavor'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {flavours.map((flav) => (
                    <button
                      key={flav}
                      type="button"
                      disabled={!canOrder}
                      onClick={() => onSelectFlavour(cake.id, flav)}
                      className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                        activeFlavour === flav
                          ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                          : 'bg-zinc-50 text-zinc-800 border-zinc-300'
                      } disabled:opacity-50 disabled:cursor-not-allowed`}
                    >
                      {flav}
                    </button>
                  ))}
                </div>
                {flavourErr && (
                  <p className="text-xs font-semibold text-red-600">{flavourErr}</p>
                )}
              </div>

              <div className="pt-2 border-t border-zinc-100 flex items-center justify-between gap-3">
                <span className="text-xs text-zinc-500">
                  {activeFlavour ? `Flavor: ${activeFlavour}` : 'Choose a flavor'}
                </span>

                {!canOrder ? (
                  <button
                    type="button"
                    disabled
                    className={`min-h-[38px] px-3 text-xs font-bold rounded-lg border cursor-not-allowed ${
                      stockMeta.code === 'SOLD_OUT'
                        ? 'bg-red-50 text-red-700 border-red-200'
                        : 'bg-zinc-200 text-zinc-600 border-zinc-300'
                    }`}
                  >
                    {!settings.isAcceptingOrders ? 'CLOSED' : stockMeta.customerBadge}
                  </button>
                ) : qty === 0 ? (
                  remainingForSelected <= 0 ? (
                    <span className="text-xs font-semibold text-amber-800">
                      Max stock in cart
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (needsSelection && !activeFlavour) {
                          onFlavourError(
                            cake.id,
                            `Please select a flavor (${flavours.join(', ')}) before adding.`
                          );
                          return;
                        }
                        addToCart({
                          cartKey,
                          productId: cake.id,
                          productType: 'cake',
                          name: cake.name,
                          quantityLabel: cake.quantityLabel,
                          selectedFlavour: activeFlavour,
                          ...(typeof cake.prepTimeMinutes === 'number'
                            ? { prepTimeMinutes: cake.prepTimeMinutes }
                            : {}),
                          originalPrice: cake.originalPrice,
                          eligibleForAutoDiscount: cake.eligibleForAutoDiscount,
                          imageUrl: cake.imageUrl || fallbackImg,
                        });
                      }}
                      className="min-h-[42px] px-4 bg-[#E88D14] text-black text-xs font-bold rounded-lg active:bg-[#f39c25] whitespace-nowrap"
                    >
                      {needsSelection
                        ? activeFlavour
                          ? `ADD (${activeFlavour})`
                          : 'ADD'
                        : 'ADD'}
                    </button>
                  )
                ) : (
                  <div className="inline-flex items-center border border-zinc-300 rounded-lg bg-zinc-50">
                    <button
                      type="button"
                      onClick={() => updateCartQuantity(cartKey, qty - 1)}
                      className="min-w-[38px] min-h-[38px] flex items-center justify-center text-zinc-800"
                      aria-label={`Decrease ${cake.name}`}
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-2.5 text-xs font-mono tabular-nums font-bold">{qty}</span>
                    <button
                      type="button"
                      disabled={qty >= remainingForSelected}
                      onClick={() => updateCartQuantity(cartKey, qty + 1)}
                      className="min-w-[38px] min-h-[38px] flex items-center justify-center text-zinc-800 disabled:opacity-35"
                      aria-label={`Increase ${cake.name}`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {/* Chocolate Truffle Cake (₹1,200/kg Pre-order Only) */}
        {truffleCakes.map((cake) => (
          <ChocolateTruffleCakeCard key={cake.id} cake={cake} variant="mobile" />
        ))}
      </section>

      <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-3.5 flex items-center justify-between gap-3">
        <p className="text-xs text-zinc-700">
          Looking for <strong>Brownie Bites</strong> or <strong>Choco Lava Cake</strong>?
        </p>
        <Link
          to="/menu"
          className="inline-flex items-center gap-1 text-xs font-bold text-[#D97706] whitespace-nowrap"
        >
          <span>Desserts</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {/* Dedicated Food Licence Section — Compact Black Logo & Number Only */}
      <FssaiLicenceSection
        id="food-licence-mobile"
        testId="fssai-licence-number-mobile"
      />
    </div>
  );
}
