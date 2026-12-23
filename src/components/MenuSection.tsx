import React, { useMemo } from 'react';
import { Search, AlertCircle, RotateCcw } from 'lucide-react';
import { FoodCategory, FoodItem } from '../types/restaurant';
import { FoodCard } from './FoodCard';
import { ScrollReveal } from './ScrollReveal';
import { useRestaurantStatus } from '../context/RestaurantStatusContext';
import { useLocation } from '../context/LocationContext';
import { LastOrderSummary } from '../utils/customerShortcuts';

interface MenuSectionProps {
  categories: FoodCategory[];
  foodItems: FoodItem[];
  selectedCategory: string;
  onSelectCategory: (categoryId: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  vegFilter: 'all' | 'veg' | 'non-veg';
  onVegFilterChange: (filter: 'all' | 'veg' | 'non-veg') => void;
  isLoading: boolean;
  lastOrder?: LastOrderSummary | null;
  onRepeatLastOrder?: (order: LastOrderSummary) => void;
}

export const MenuSection: React.FC<MenuSectionProps> = ({
  categories,
  foodItems,
  selectedCategory,
  onSelectCategory,
  searchQuery,
  onSearchChange: setSearchQuery,
  vegFilter,
  onVegFilterChange: setVegFilter,
  isLoading,
  lastOrder = null,
  onRepeatLastOrder,
}) => {
  const { isClosedToday } = useRestaurantStatus();
  const { canOrder, isLocationEnabled, maxRadiusKm } = useLocation();

  const filteredItems = useMemo(() => {
    const activeCategoryObj =
      selectedCategory !== 'all'
        ? categories.find(
            (c) =>
              c.id === selectedCategory ||
              c.name.trim().toLowerCase() === selectedCategory.trim().toLowerCase()
          )
        : null;

    return foodItems.filter((item) => {
      // Category filter
      if (selectedCategory !== 'all') {
        const matchesCatId = item.category_id === selectedCategory;
        const matchesCatName =
          activeCategoryObj &&
          (item.category_id === activeCategoryObj.id ||
            item.category_name.trim().toLowerCase() === activeCategoryObj.name.trim().toLowerCase());
        const matchesDirectName =
          item.category_name.trim().toLowerCase() === selectedCategory.trim().toLowerCase();

        if (!matchesCatId && !matchesCatName && !matchesDirectName) return false;
      }

      // Veg filter
      if (vegFilter === 'veg' && !item.is_veg) return false;
      if (vegFilter === 'non-veg' && item.is_veg) return false;

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesName = item.name.toLowerCase().includes(q);
        const matchesDesc = item.description.toLowerCase().includes(q);
        const matchesCat = item.category_name.toLowerCase().includes(q);
        if (!matchesName && !matchesDesc && !matchesCat) return false;
      }

      return true;
    }).sort((a, b) => {
      const priceDiff = (Number(b.price) || 0) - (Number(a.price) || 0);
      if (priceDiff !== 0) return priceDiff;
      return (a.display_order || 0) - (b.display_order || 0);
    });
  }, [foodItems, selectedCategory, vegFilter, searchQuery, categories]);

  return (
    <section id="menu" className="py-10 sm:py-16 bg-transparent text-stone-900 scroll-mt-20">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 space-y-5 sm:space-y-8">
        {/* Prominent Closed Today Announcement on Menu */}
        {isClosedToday && (
          <div className="bg-amber-50 border-2 border-amber-500/80 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row items-center gap-3 sm:gap-4 text-center sm:text-left animate-fade-in">
            <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-amber-500 text-stone-950 flex items-center justify-center shrink-0 shadow-xs">
              <AlertCircle className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="flex-1">
              <div className="flex items-center justify-center sm:justify-start gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-ping inline-block" />
                <h3 className="text-base sm:text-lg font-bold font-serif text-stone-900">
                  Restaurant Will Be Closed Today
                </h3>
              </div>
              <p className="text-xs sm:text-sm text-stone-700 mt-1 font-medium">
                Sorry for the inconvenience. We are not accepting orders today. Please visit us again soon!
              </p>
            </div>
            <div className="shrink-0 bg-white border border-amber-300 rounded-lg px-3.5 py-2 text-xs font-bold text-amber-900 shadow-2xs">
              Ordering Paused for Today
            </div>
          </div>
        )}

        {/* One-Tap Repeat Last Order Bar */}
        {!isClosedToday && lastOrder && lastOrder.items.length > 0 && onRepeatLastOrder && (
          <div className="bg-white border border-[#DFCFC0] rounded-xl p-3.5 sm:px-5 sm:py-3.5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[#C8792C]">
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>Order Again</span>
                <span className="text-stone-400 font-mono font-semibold">
                  #{lastOrder.order_number}
                </span>
              </div>
              <p className="text-xs sm:text-sm font-semibold text-[#3D2D1F] truncate">
                {lastOrder.items
                  .slice(0, 3)
                  .map((it) => `${it.item_name} ×${it.quantity}`)
                  .join(', ')}
                {lastOrder.items.length > 3 ? ` +${lastOrder.items.length - 3} more` : ''}
              </p>
              <p className="text-[11px] text-[#725941] tabular-nums">
                {lastOrder.items.reduce((sum, it) => sum + Number(it.quantity || 1), 0)} items
                {lastOrder.final_total > 0 ? ` · Last paid ₹${lastOrder.final_total}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onRepeatLastOrder(lastOrder)}
              title={
                canOrder
                  ? 'Repeat your last order'
                  : isLocationEnabled
                  ? 'Delivery available at ₹7/km from Alair'
                  : 'Turn on location to order food'
              }
              className={`w-full sm:w-auto min-h-[40px] px-4 py-2 text-xs font-bold rounded-xl shadow-xs transition-all flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer active:scale-[0.98] ${
                canOrder
                  ? 'bg-[#C8792C] hover:bg-[#B46A21] text-white'
                  : 'bg-[#C8792C]/85 hover:bg-[#C8792C] text-white'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>1-Tap Repeat Order</span>
            </button>
          </div>
        )}

        {/* Interactive Category Segmented Tabs - Smooth Horizontal Scroll Container */}
        <ScrollReveal variant="fade-up" delayStep={0}>
          <div className="overflow-x-auto pb-1 scrollbar-none -mx-3 px-3 sm:mx-0 sm:px-0 snap-x snap-mandatory scroll-smooth scroll-px-3 sm:scroll-px-0">
          <div className="flex items-center gap-2 min-w-max py-1">
            <button
              onClick={(e) => {
                onSelectCategory('all');
                e.currentTarget.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
              }}
              className={`snap-start min-h-[40px] sm:min-h-[44px] px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer flex items-center gap-1.5 sm:gap-2 shadow-2xs ${
                selectedCategory === 'all'
                  ? 'bg-[#5B4632] text-[#F4D9A0] ring-2 ring-[#C8792C]/70 shadow-sm'
                  : 'bg-white border border-[#EFE8DF] text-[#5B4632] hover:bg-[#FAF7F2]'
              }`}
            >
              <span>All Categories</span>
              <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                selectedCategory === 'all' ? 'bg-[#3F3021] text-[#F4D9A0]' : 'bg-[#EFE8DF] text-[#5B4632]'
              }`}>
                {foodItems.length}
              </span>
            </button>
            {categories.map((cat) => {
              const count = foodItems.filter(
                (i) =>
                  i.category_id === cat.id ||
                  i.category_name.trim().toLowerCase() === cat.name.trim().toLowerCase()
              ).length;
              const isSelected =
                selectedCategory === cat.id ||
                selectedCategory.trim().toLowerCase() === cat.name.trim().toLowerCase();

              return (
                <button
                  key={cat.id}
                  onClick={(e) => {
                    onSelectCategory(cat.id);
                    e.currentTarget.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
                  }}
                  className={`snap-start min-h-[40px] sm:min-h-[44px] px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer flex items-center gap-1.5 sm:gap-2 shadow-2xs ${
                    isSelected
                      ? 'bg-[#5B4632] text-[#F4D9A0] ring-2 ring-[#C8792C]/70 shadow-sm'
                      : 'bg-white border border-[#EFE8DF] text-[#5B4632] hover:bg-[#FAF7F2]'
                  }`}
                >
                  <span>{cat.name}</span>
                  {count > 0 && (
                    <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono tabular-nums ${
                      isSelected ? 'bg-[#3F3021] text-[#F4D9A0]' : 'bg-[#EFE8DF] text-[#5B4632]'
                    }`}>
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          </div>
        </ScrollReveal>

        {/* Loading State */}
        {isLoading && (
          <div className="py-16 sm:py-20 flex flex-col items-center justify-center space-y-3">
            <div className="w-8 h-8 border-3 border-amber-600 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs text-stone-500 font-medium">Loading Sri Sathya Sai Mess menu...</p>
          </div>
        )}

        {/* Unified Menu Items Grid */}
        {!isLoading && filteredItems.length > 0 && (
          <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-5 lg:gap-6 items-stretch sr-menu-grid">
            {filteredItems.map((item) => (
              <ScrollReveal
                key={item.id}
                variant="card"
                delayStep={0}
                className="scroll-mt-24 h-full min-w-0"
              >
                <FoodCard item={item} />
              </ScrollReveal>
            ))}
          </div>
        )}

        {/* Empty Search Results */}
        {!isLoading && filteredItems.length === 0 && (
          <div className="py-12 sm:py-16 text-center bg-white rounded-xl border border-stone-200/80 px-4 sm:p-8 space-y-4">
            <div className="w-12 h-12 mx-auto rounded-full bg-stone-100 flex items-center justify-center text-stone-400">
              <Search className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-stone-800">No dishes match your filter</h3>
              <p className="text-xs text-stone-500 mt-1 max-w-sm mx-auto">
                Try searching for different keywords or reset the category and dietary filters.
              </p>
            </div>
            <button
              onClick={() => {
                setSearchQuery('');
                setVegFilter('all');
                onSelectCategory('all');
              }}
              className="px-4 py-2 bg-stone-900 text-stone-100 text-xs font-semibold rounded-lg hover:bg-stone-800 transition-colors cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        )}
      </div>
    </section>
  );
};
