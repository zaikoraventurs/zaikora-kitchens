import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Clock, Minus, Plus, ShoppingBag } from 'lucide-react';
import { BrandLogo, FoodImage, SiteMediaDisplay } from '../components/BrandLogo';
import { ChocolateTruffleCakeCard } from '../components/ChocolateTruffleCakeCard';
import { FssaiLicenceSection } from '../components/FssaiLicenceSection';
import { OrderStepsBar } from '../components/OrderStepsBar';
import { StockNoticeBanner } from '../components/StockNoticeBanner';
import { MobileCakesView } from '../components/mobile/MobileCakesView';
import { useApp } from '../context/AppContext';
import {
  BENTO_CAKE_IMAGE_URL,
  BRAND_NAME,
  CAKES_CELEBRATION_IMAGE_URL,
  CHOCOLATE_TRUFFLE_BENTO_CAKE_IMAGE_URL,
  isDiscontinuedCakeItem,
} from '../data/catalog';
import { getInventoryStatusMeta, getRemainingAddableQuantity } from '../lib/inventory';
import { formatPrepTimeLabel } from '../lib/prepTime';
import { formatRupees } from '../lib/pricing';

export function CakesPage() {
  const {
    cakeMenu,
    cart,
    addToCart,
    updateCartQuantity,
    settings,
    resolveSectionMedia,
  } = useApp();

  // Require customers to explicitly select a flavor on the multi-flavor Bento Cake card
  const [selectedFlavours, setSelectedFlavours] = useState<Record<string, string>>({});
  const [flavourErrors, setFlavourErrors] = useState<Record<string, string>>({});

  const cakesHeroMedia = resolveSectionMedia('cakes_hero', CAKES_CELEBRATION_IMAGE_URL);

  // Active cakes menu: strictly the 3 approved cake cards
  const activeCakes = cakeMenu.filter((c) => !isDiscontinuedCakeItem(c)).slice(0, 3);
  const bentoCakes = activeCakes.filter((c) => c.cakeType === 'bento');
  const truffleCakes = activeCakes.filter((c) => c.cakeType === 'truffle');

  const getCartQty = (cartKey: string) =>
    cart.find((c) => c.cartKey === cartKey)?.quantity ?? 0;

  const handleSelectFlavour = (cakeId: string, flav: string) => {
    setSelectedFlavours((prev) => ({ ...prev, [cakeId]: flav }));
    setFlavourErrors((prev) => {
      if (!prev[cakeId]) return prev;
      const next = { ...prev };
      delete next[cakeId];
      return next;
    });
  };

  const handleFlavourError = (cakeId: string, message: string) => {
    setFlavourErrors((prev) => ({ ...prev, [cakeId]: message }));
  };

  return (
    <>
      <MobileCakesView
        bentoCakes={bentoCakes}
        truffleCakes={truffleCakes}
        selectedFlavours={selectedFlavours}
        flavourErrors={flavourErrors}
        onSelectFlavour={handleSelectFlavour}
        onFlavourError={handleFlavourError}
      />
      <div className="hidden md:block space-y-10 pb-12">
        {/* Cakes Header Banner */}
        <section className="bg-[#0A0A0B] text-white border-b border-zinc-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-4">
              <div className="flex items-center gap-3">
                <BrandLogo className="h-14 w-auto" />
              </div>
              <p className="text-xs font-medium tracking-widest text-[#E88D14]">
                {BRAND_NAME} · FRESH CAKES
              </p>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-balance">
                Fresh Bento Cakes &amp; Chocolate Truffle Cake
              </h1>
              <p className="text-sm sm:text-base text-zinc-300 max-w-2xl leading-relaxed">
                Handcrafted celebration cakes prepared fresh to order. Choose from our Frosting Bento Cake (₹250), Chocolate Truffle Bento Cake (₹350), or our signature Chocolate Truffle Cake (₹1,200 per kg).
              </p>
              <div className="pt-1 flex flex-wrap gap-x-6 gap-y-2 text-xs text-zinc-400">
                <span>Bento Cakes: minimum 1 hour notice</span>
                <span aria-hidden="true">·</span>
                <span>Chocolate Truffle Cake: pre-order at least 1 day in advance</span>
              </div>
            </div>
            <div className="lg:col-span-5">
              <div className="aspect-[4/3] rounded-xl overflow-hidden border border-zinc-800 bg-zinc-900">
                <SiteMediaDisplay
                  mediaUrl={cakesHeroMedia.mediaUrl}
                  derivativeUrl={cakesHeroMedia.derivativeUrl}
                  mediaType={cakesHeroMedia.mediaType}
                  alt="ZAIKORA KITCHENS Fresh Bento Cakes and Chocolate Truffle Cake"
                  className={
                    cakesHeroMedia.mediaType === 'video'
                      ? 'w-full h-full object-cover'
                      : 'w-full h-full object-contain'
                  }
                  priority="high"
                />
              </div>
            </div>
          </div>
        </section>

        <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
          <OrderStepsBar currentStep={1} />
          <StockNoticeBanner />

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-zinc-200 pb-3">
            <div>
              <h2 className="text-2xl font-bold text-zinc-900">Cakes Menu</h2>
              <p className="text-sm text-zinc-600 mt-1">
                Need a custom cake message or writing? Mention it in Additional Cooking Instructions at checkout.
              </p>
            </div>
            {cart.length > 0 && (
              <Link
                to="/cart"
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#0A0A0B] text-white text-sm font-semibold rounded-lg hover:bg-[#E88D14] hover:text-black transition-colors whitespace-nowrap"
              >
                <ShoppingBag className="w-4 h-4" />
                <span>Go to Cart</span>
              </Link>
            )}
          </div>

          {/* Exactly 3 Active Cake Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-7">
            {/* Bento Cake Cards (Bento Cake ₹250 & Chocolate Truffle Bento Cake ₹350) */}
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
                  data-testid={`cake-card-${cake.id}`}
                  className="bg-white border border-zinc-200 rounded-xl overflow-hidden flex flex-col justify-between"
                >
                  <div>
                    <div className="aspect-[4/3] bg-zinc-100 relative overflow-hidden">
                      <FoodImage
                        src={cake.imageUrl || fallbackImg}
                        derivativeSrc={cake.imageDerivativeUrl}
                        fallbackSrc={fallbackImg}
                        alt={cake.name}
                        className="w-full h-full object-cover"
                      />
                      {stockMeta.code !== 'AVAILABLE' && (
                        <span
                          className={`absolute top-2.5 left-2.5 px-2.5 py-1 rounded-md text-[11px] font-bold shadow-xs ${
                            stockMeta.code === 'SOLD_OUT'
                              ? 'bg-red-600 text-white'
                              : stockMeta.code === 'UNAVAILABLE'
                              ? 'bg-zinc-900 text-white'
                              : 'bg-amber-400 text-black'
                          }`}
                        >
                          {stockMeta.customerWarning || stockMeta.customerBadge}
                        </span>
                      )}
                    </div>
                    <div className="p-5 sm:p-6 space-y-4">
                      <div className="flex items-center justify-between text-xs text-zinc-500">
                        <span>{cake.quantityLabel}</span>
                        <span
                          className={`font-semibold ${
                            stockMeta.code === 'SOLD_OUT'
                              ? 'text-red-600'
                              : stockMeta.code === 'LOW_STOCK'
                              ? 'text-amber-700'
                              : stockMeta.code === 'UNAVAILABLE'
                              ? 'text-zinc-500'
                              : 'text-emerald-700'
                          }`}
                        >
                          {stockMeta.customerBadge} · 1 hr notice
                        </span>
                      </div>
                      <div>
                        <h3 className="text-lg sm:text-xl font-bold text-zinc-900">{cake.name}</h3>
                        {typeof cake.prepTimeMinutes === 'number' && cake.prepTimeMinutes > 0 && (
                          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 mt-1">
                            <Clock className="w-3.5 h-3.5 text-[#D97706]" />
                            <span>Prep time: {formatPrepTimeLabel(cake.prepTimeMinutes)}</span>
                          </p>
                        )}
                        <p className="text-sm text-zinc-600 mt-1.5 leading-relaxed">
                          {cake.description}
                        </p>
                      </div>

                      {/* Flavour Selector (required when multiple flavors exist) */}
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-zinc-800">
                          {needsSelection ? 'Select Flavor *' : 'Flavor'}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {flavours.map((flav) => {
                            const selected = activeFlavour === flav;
                            return (
                              <button
                                key={flav}
                                type="button"
                                disabled={!canOrder}
                                onClick={() => handleSelectFlavour(cake.id, flav)}
                                className={`px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                                  selected
                                    ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                                    : 'bg-zinc-50 text-zinc-800 border-zinc-300 hover:border-zinc-500'
                                } disabled:opacity-50 disabled:cursor-not-allowed`}
                              >
                                {flav}
                              </button>
                            );
                          })}
                        </div>
                        {flavourErr && (
                          <p className="text-xs font-semibold text-red-600">{flavourErr}</p>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="px-5 sm:px-6 py-4 bg-zinc-50 border-t border-zinc-200 flex items-center justify-between gap-4">
                    <div>
                      <span className="text-lg sm:text-xl font-bold font-mono tabular-nums text-zinc-900">
                        {formatRupees(cake.originalPrice)}
                      </span>
                      <p className="text-xs text-zinc-500">{cake.priceUnit || 'per cake'}</p>
                    </div>

                    {!canOrder ? (
                      <button
                        type="button"
                        disabled
                        className={`px-4 py-2.5 text-xs font-bold rounded-lg border cursor-not-allowed whitespace-nowrap ${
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
                              handleFlavourError(
                                cake.id,
                                `Please select a flavor (${flavours.join(', ')}) before adding to cart.`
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
                          className="px-5 py-2.5 bg-[#E88D14] text-black text-sm font-bold rounded-lg hover:bg-[#f39c25] transition-colors whitespace-nowrap"
                        >
                          {needsSelection
                            ? activeFlavour
                              ? `ADD (${activeFlavour})`
                              : 'ADD'
                            : 'ADD'}
                        </button>
                      )
                    ) : (
                      <div className="inline-flex items-center border border-zinc-300 rounded-lg bg-white">
                        <button
                          type="button"
                          onClick={() => updateCartQuantity(cartKey, qty - 1)}
                          className="p-2.5 text-zinc-700 hover:text-black"
                          aria-label={`Decrease ${cake.name}`}
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <span className="px-3 text-sm font-mono tabular-nums font-semibold">
                          {qty}
                        </span>
                        <button
                          type="button"
                          disabled={qty >= remainingForSelected}
                          onClick={() => updateCartQuantity(cartKey, qty + 1)}
                          className="p-2.5 text-zinc-700 hover:text-black disabled:opacity-35 disabled:cursor-not-allowed"
                          aria-label={`Increase ${cake.name}`}
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Chocolate Truffle Cake (₹1,200/kg, Pre-order Only) */}
            {truffleCakes.map((cake) => (
              <ChocolateTruffleCakeCard key={cake.id} cake={cake} variant="desktop" />
            ))}
          </div>

          {/* Link to Desserts in regular Food Menu (Brownie Bites, Choco Lava Cake, etc.) */}
          <div className="bg-zinc-50 border border-zinc-200 rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-sm text-zinc-700">
              Looking for <strong>Brownie Bites with Chocolate Dip</strong> or <strong>Choco Lava Cake</strong>? They are available in our regular Food Menu under Desserts.
            </p>
            <Link
              to="/menu"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#D97706] hover:text-[#b45309] whitespace-nowrap"
            >
              <span>Browse Desserts</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </section>

        {/* Dedicated Food Licence Section — Compact Black Logo & Number Only */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6">
          <FssaiLicenceSection
            id="food-licence"
            testId="fssai-licence-number"
          />
        </section>
      </div>
    </>
  );
}
