import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Clock, Minus, Plus, Search, ShoppingBag } from 'lucide-react';
import { FoodImage } from '../components/BrandLogo';
import { ChocolateTruffleCakeCard } from '../components/ChocolateTruffleCakeCard';
import { FestiveOfferBanner } from '../components/FestiveOfferBanner';
import { FoodPortionCardControls } from '../components/FoodPortionCardControls';
import { FssaiLicenceSection } from '../components/FssaiLicenceSection';
import { NewArrivalBadge } from '../components/NewArrivalBadge';
import { OrderStepsBar } from '../components/OrderStepsBar';
import { StockNoticeBanner } from '../components/StockNoticeBanner';
import { VegBadge } from '../components/VegBadge';
import { MobileMenuView } from '../components/mobile/MobileMenuView';
import { useApp } from '../context/AppContext';
import {
  BRAND_NAME,
  getDishAuthenticDefaultImage,
  getProductCategories,
  productBelongsToCategory,
} from '../data/catalog';
import {
  getInventoryStatusMeta,
  getRemainingAddableQuantity,
  isPricePendingItem,
} from '../lib/inventory';
import { formatPrepTimeLabel } from '../lib/prepTime';
import { formatRupees } from '../lib/pricing';
import type { CakeMenuItem, FoodMenuItem } from '../types';

export type MenuDisplayEntry =
  | { kind: 'food'; item: FoodMenuItem }
  | { kind: 'cake'; item: CakeMenuItem };

const FRIENDLY_CATEGORY_ORDER = [
  'Biryani',
  'Chicken Specials',
  'Main Course',
  'Pizza',
  'Burgers',
  'Fries',
  'Pasta',
  'Snacks',
  'Desserts',
  'Cakes',
] as const;

function matchesFriendlyCategory(
  item: FoodMenuItem | CakeMenuItem,
  kind: 'food' | 'cake',
  selectedCategory: string
): boolean {
  if (selectedCategory === 'All') return true;
  const nameLower = item.name.toLowerCase();
  const cats =
    kind === 'food'
      ? getProductCategories(item as FoodMenuItem)
      : (item as CakeMenuItem).categories || [];
  const catsLower = cats.map((c) => c.toLowerCase());

  if (selectedCategory === 'Biryani') {
    return nameLower.includes('biryani') || catsLower.some((c) => c.includes('biryani'));
  }
  if (selectedCategory === 'Chicken Specials') {
    return (
      catsLower.some((c) => c === 'starters') ||
      (kind === 'food' &&
        (item as FoodMenuItem).isVeg === false &&
        (nameLower.includes('chicken') || nameLower.includes('tandoori') || nameLower.includes('kebab')))
    );
  }
  if (selectedCategory === 'Main Course') {
    return catsLower.some((c) => c.includes('main course') || c.includes('indian breads'));
  }
  if (selectedCategory === 'Pizza') {
    return catsLower.some((c) => c.includes('pizza')) || nameLower.includes('pizza');
  }
  if (selectedCategory === 'Burgers') {
    return catsLower.some((c) => c.includes('burger')) || nameLower.includes('burger');
  }
  if (selectedCategory === 'Fries') {
    return catsLower.some((c) => c.includes('fries')) || nameLower.includes('fries');
  }
  if (selectedCategory === 'Pasta') {
    return catsLower.some((c) => c.includes('pasta')) || nameLower.includes('pasta');
  }
  if (selectedCategory === 'Snacks') {
    return catsLower.some((c) => c.includes('additional snacks') || c === 'snacks');
  }
  if (selectedCategory === 'Desserts') {
    return catsLower.some((c) => c.includes('dessert'));
  }
  if (selectedCategory === 'Cakes') {
    return kind === 'cake' || catsLower.some((c) => c.includes('cake'));
  }
  return productBelongsToCategory(item, selectedCategory);
}

export function MenuPage() {
  const {
    foodMenu,
    cakeMenu,
    cart,
    totalCartItems,
    addToCart,
    updateCartQuantity,
    settings,
    automaticOffer,
    resolveCategoryImage,
  } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialCategoryParam = searchParams.get('category') || 'All';
  const [selectedCategory, setSelectedCategory] = useState<string>(initialCategoryParam);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    const param = searchParams.get('category') || 'All';
    setSelectedCategory(param);
  }, [searchParams]);

  const handleSelectCategory = (cat: string) => {
    setSelectedCategory(cat);
    if (cat === 'All') {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ category: cat }, { replace: true });
    }
  };

  const menuEligibleCakes = useMemo(
    () => cakeMenu.filter((c) => Array.isArray(c.categories) && c.categories.length > 0),
    [cakeMenu]
  );

  const totalMenuCount = foodMenu.length + menuEligibleCakes.length;

  const categories = useMemo(() => {
    const presentFriendly = FRIENDLY_CATEGORY_ORDER.filter(
      (cat) =>
        foodMenu.some((item) => matchesFriendlyCategory(item, 'food', cat)) ||
        menuEligibleCakes.some((cake) => matchesFriendlyCategory(cake, 'cake', cat))
    );
    return ['All', ...presentFriendly];
  }, [foodMenu, menuEligibleCakes]);

  const groupedByCategory = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const groups: Record<string, MenuDisplayEntry[]> = {};

    const matchesFoodSearch = (item: FoodMenuItem) => {
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        getProductCategories(item).some((cat) => cat.toLowerCase().includes(q)) ||
        item.quantityLabel.toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q)
      );
    };

    const matchesCakeSearch = (cake: CakeMenuItem) => {
      if (!q) return true;
      return (
        cake.name.toLowerCase().includes(q) ||
        (cake.categories || []).some((cat) => cat.toLowerCase().includes(q)) ||
        (cake.description || '').toLowerCase().includes(q)
      );
    };

    if (selectedCategory === 'All') {
      for (const item of foodMenu) {
        if (!matchesFoodSearch(item)) continue;
        if (!groups[item.category]) groups[item.category] = [];
        groups[item.category].push({ kind: 'food', item });
      }
      for (const cake of menuEligibleCakes) {
        if (!matchesCakeSearch(cake)) continue;
        const primaryCat = cake.categories?.[0] || 'Cakes';
        if (!groups[primaryCat]) groups[primaryCat] = [];
        groups[primaryCat].push({ kind: 'cake', item: cake });
      }
    } else {
      const bucket: MenuDisplayEntry[] = [];
      for (const item of foodMenu) {
        if (!matchesFriendlyCategory(item, 'food', selectedCategory) || !matchesFoodSearch(item)) {
          continue;
        }
        bucket.push({ kind: 'food', item });
      }
      for (const cake of menuEligibleCakes) {
        if (!matchesFriendlyCategory(cake, 'cake', selectedCategory) || !matchesCakeSearch(cake)) {
          continue;
        }
        bucket.push({ kind: 'cake', item: cake });
      }
      if (bucket.length > 0) {
        groups[selectedCategory] = bucket;
      }
    }

    return groups;
  }, [foodMenu, menuEligibleCakes, selectedCategory, searchTerm]);

  const getCartQty = (productId: string) =>
    cart.find((c) => c.cartKey === `food:${productId}`)?.quantity ?? 0;

  return (
    <>
      <MobileMenuView
        categories={categories}
        selectedCategory={selectedCategory}
        onSelectCategory={handleSelectCategory}
        searchTerm={searchTerm}
        onSearchTermChange={setSearchTerm}
        groupedByCategory={groupedByCategory}
      />
      <div className="hidden md:block max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-6 border-b border-zinc-200">
        <div>
          <p className="text-xs font-medium tracking-widest text-[#D97706] mb-1">
            {BRAND_NAME} · {totalMenuCount} ACTIVE DISHES
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-zinc-900">
            Freshly Prepared Kitchen Menu
          </h1>
          <p className="text-sm text-zinc-600 mt-2 max-w-2xl">
            Freshly cooked to order from our kitchen menu. Looking for Bento Cakes, Chocolate Truffle Bento Cake, or Chocolate Truffle Cake?{' '}
            <Link to="/cakes" className="font-semibold text-[#D97706] hover:underline">
              Visit our dedicated Cakes page.
            </Link>
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search dishes, biryani, pizza..."
              aria-label="Search dishes, biryani, pizza..."
              className="w-full pl-10 pr-4 py-2.5 bg-white border border-zinc-300 rounded-lg text-sm focus:outline-none focus:border-[#E88D14]"
            />
          </div>
          {totalCartItems > 0 && (
            <Link
              to="/cart"
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#0A0A0B] text-white text-sm font-semibold rounded-lg hover:bg-[#E88D14] hover:text-black transition-colors whitespace-nowrap shrink-0"
            >
              <ShoppingBag className="w-4 h-4" />
              <span>View Cart ({totalCartItems})</span>
            </Link>
          )}
        </div>
      </div>

      <OrderStepsBar currentStep={1} />

      {/* Category Filter Bar */}
      <div className="flex items-center gap-2 overflow-x-auto pb-2">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => handleSelectCategory(cat)}
            className={`px-4 py-2.5 text-sm font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 border ${
              selectedCategory === cat
                ? 'bg-[#0A0A0B] text-white border-[#0A0A0B]'
                : 'bg-white text-zinc-800 border-zinc-200 hover:border-zinc-400'
            }`}
          >
            {cat === 'All' ? 'All Items' : cat}
          </button>
        ))}
      </div>

      {!settings.isAcceptingOrders && (
        <div className="p-4 bg-red-50 text-red-950 rounded-xl border border-red-300 text-sm font-medium">
          ZAIKORA KITCHENS is currently CLOSED. You can browse all dishes and prices, while ordering is disabled until we reopen.
        </div>
      )}

      <StockNoticeBanner />

      <FestiveOfferBanner offer={automaticOffer} />

      {/* Menu Sections */}
      {Object.keys(groupedByCategory).length === 0 ? (
        <div className="bg-white border border-zinc-200 rounded-xl p-12 text-center">
          <p className="text-base font-semibold text-zinc-900">No dishes match your search.</p>
          <button
            type="button"
            onClick={() => {
              setSelectedCategory('All');
              setSearchTerm('');
            }}
            className="mt-4 px-4 py-2 text-sm font-medium bg-zinc-100 rounded-lg hover:bg-zinc-200"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="space-y-12">
          {Object.entries(groupedByCategory).map(([categoryName, entries], groupIdx) => (
            <section key={categoryName} className="space-y-5">
              <div className="flex items-baseline justify-between border-b border-zinc-200 pb-2.5">
                <h2 className="text-xl sm:text-2xl font-bold text-zinc-900">
                  {categoryName === 'Desserts' ? 'Dessert Corner (Desserts)' : categoryName}
                </h2>
                <span className="text-xs font-mono tabular-nums text-zinc-500">
                  {entries.length} {entries.length === 1 ? 'item' : 'items'}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {entries.map((entry, itemIdx) => {
                  const isPriority = groupIdx === 0 && itemIdx < 3;
                  if (entry.kind === 'cake') {
                    return (
                      <ChocolateTruffleCakeCard
                        key={`cake:${entry.item.id}`}
                        cake={entry.item}
                        variant="desktop"
                        priority={isPriority ? 'high' : 'normal'}
                      />
                    );
                  }

                  const item = entry.item;
                  const qty = getCartQty(item.id);
                  const stockMeta = getInventoryStatusMeta(item);
                  const pricePending = isPricePendingItem(item);
                  const remainingAddable = getRemainingAddableQuantity(
                    cart,
                    item,
                    'food',
                    `food:${item.id}`
                  );
                  const canOrder = stockMeta.orderable && !pricePending && settings.isAcceptingOrders;
                  const catFallback = resolveCategoryImage(item.category);
                  const resolvedSrc = item.imageUrl || catFallback.src;
                  const resolvedDerivative =
                    item.imageDerivativeUrl ||
                    (!item.imageUrl ? catFallback.derivativeSrc : undefined);
                  return (
                    <div
                      key={item.id}
                      className="relative bg-white border border-zinc-200 rounded-xl overflow-hidden flex flex-col justify-between"
                    >
                      <div>
                        <div className="aspect-[4/3] bg-zinc-100 overflow-hidden relative">
                          <FoodImage
                            src={resolvedSrc}
                            derivativeSrc={resolvedDerivative}
                            fallbackSrc={
                              getDishAuthenticDefaultImage(item.id, item.name, item.category) ||
                              catFallback.src
                            }
                            alt={item.name}
                            priority={isPriority ? 'high' : 'normal'}
                            loading={isPriority ? 'eager' : 'lazy'}
                            className="w-full h-full object-contain"
                          />
                          {item.isNewArrival && (
                            <NewArrivalBadge className="absolute top-2.5 right-2.5 shadow-xs" />
                          )}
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
                        <div className="p-5">
                          <div className="flex items-center justify-between text-xs text-zinc-500 mb-1">
                            <span>{item.quantityLabel}</span>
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
                              {stockMeta.customerBadge}
                            </span>
                          </div>
                          <h3 className="text-lg font-semibold text-zinc-900 flex items-center gap-2">
                            {item.isVeg && <VegBadge size="md" />}
                            <span>{item.name}</span>
                          </h3>
                          {typeof item.prepTimeMinutes === 'number' && item.prepTimeMinutes > 0 && (
                            <p className="inline-flex items-center gap-1 mt-1 text-xs font-semibold text-amber-800">
                              <Clock className="w-3.5 h-3.5 text-[#D97706]" />
                              <span>Prep time: {formatPrepTimeLabel(item.prepTimeMinutes)}</span>
                            </p>
                          )}
                          {item.description && (
                            <p className="text-sm text-zinc-600 mt-1.5 line-clamp-3">
                              {item.description}
                            </p>
                          )}
                        </div>
                      </div>

                      {item.portionOptions && item.portionOptions.length > 0 ? (
                        <div className="px-5 pb-5 pt-3 border-t border-zinc-100">
                          <FoodPortionCardControls item={item} resolvedImageUrl={resolvedSrc} />
                        </div>
                      ) : (
                      <div className="px-5 pb-5 pt-3 border-t border-zinc-100 flex items-center justify-between gap-3">
                        <div>
                          <span className="text-lg font-bold font-mono tabular-nums text-zinc-900">
                            {pricePending ? 'Price TBA' : formatRupees(item.originalPrice)}
                          </span>
                          <p className="text-xs text-zinc-500">
                            {pricePending ? 'To be confirmed by owner' : item.quantityLabel}
                          </p>
                        </div>

                        {!canOrder ? (
                          <span
                            className={`text-xs font-bold whitespace-nowrap ${
                              !pricePending &&
                              (!settings.isAcceptingOrders || stockMeta.code === 'SOLD_OUT')
                                ? 'text-red-600'
                                : 'text-zinc-500'
                            }`}
                          >
                            {pricePending
                              ? 'Ordering Soon'
                              : !settings.isAcceptingOrders
                              ? 'Closed'
                              : stockMeta.customerBadge}
                          </span>
                        ) : qty === 0 ? (
                          <button
                            type="button"
                            onClick={() =>
                              addToCart({
                                cartKey: `food:${item.id}`,
                                productId: item.id,
                                productType: 'food',
                                name: item.name,
                                quantityLabel: item.quantityLabel,
                                ...(typeof item.prepTimeMinutes === 'number'
                                  ? { prepTimeMinutes: item.prepTimeMinutes }
                                  : {}),
                                originalPrice: item.originalPrice,
                                eligibleForAutoDiscount: true,
                                imageUrl: resolvedSrc,
                              })
                            }
                            className="px-5 py-2.5 bg-[#0A0A0B] text-white text-sm font-bold rounded-lg hover:bg-[#E88D14] hover:text-black transition-colors whitespace-nowrap"
                          >
                            ADD
                          </button>
                        ) : (
                          <div className="inline-flex items-center border border-zinc-300 rounded-lg bg-zinc-50">
                            <button
                              type="button"
                              onClick={() => updateCartQuantity(`food:${item.id}`, qty - 1)}
                              className="p-2 text-zinc-700 hover:text-black"
                              aria-label={`Decrease ${item.name}`}
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="px-2.5 text-sm font-mono tabular-nums font-semibold">
                              {qty}
                            </span>
                            <button
                              type="button"
                              disabled={qty >= remainingAddable}
                              onClick={() => updateCartQuantity(`food:${item.id}`, qty + 1)}
                              className="p-2 text-zinc-700 hover:text-black disabled:opacity-35 disabled:cursor-not-allowed"
                              aria-label={`Increase ${item.name}`}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <FssaiLicenceSection
        id="food-licence-menu"
        testId="fssai-licence-number-menu"
      />
      </div>
    </>
  );
}
