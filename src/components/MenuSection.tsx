import React, { useMemo } from 'react';
import { Search, AlertCircle } from 'lucide-react';
import { FoodCategory, FoodItem } from '../types/restaurant';
import { FoodCard } from './FoodCard';
import { useRestaurantStatus } from '../context/RestaurantStatusContext';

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
}) => {
  const { isClosedToday } = useRestaurantStatus();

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
    });
  }, [foodItems, selectedCategory, vegFilter, searchQuery, categories]);

  // Group filtered items into ordered category containers for deliberate browsing
  const categoryGroups = useMemo(() => {
    const groups: { id: string; name: string; items: FoodItem[] }[] = [];
    const matchedIds = new Set<string>();

    for (const cat of categories) {
      const catNameLower = cat.name.trim().toLowerCase();
      const items = filteredItems.filter((item) => {
        if (matchedIds.has(item.id)) return false;
        return (
          item.category_id === cat.id ||
          item.category_name.trim().toLowerCase() === catNameLower
        );
      });

      if (items.length > 0) {
        items.forEach((i) => matchedIds.add(i.id));
        groups.push({ id: cat.id, name: cat.name, items });
      }
    }

    // Fallback for any item whose category wasn't in the categories list
    const remaining = filteredItems.filter((item) => !matchedIds.has(item.id));
    if (remaining.length > 0) {
      const fallbackMap = new Map<string, FoodItem[]>();
      for (const item of remaining) {
        const key = item.category_name?.trim() || 'Specialties';
        const arr = fallbackMap.get(key) || [];
        arr.push(item);
        fallbackMap.set(key, arr);
      }
      fallbackMap.forEach((items, name) => {
        groups.push({ id: `other-${name.toLowerCase().replace(/\s+/g, '-')}`, name, items });
      });
    }

    return groups;
  }, [categories, filteredItems]);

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

        {/* Interactive Category Segmented Tabs - Horizontal Scroll-Snap Container */}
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

        {/* Loading State */}
        {isLoading && (
          <div className="py-16 sm:py-20 flex flex-col items-center justify-center space-y-3">
            <div className="w-8 h-8 border-3 border-amber-600 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs text-stone-500 font-medium">Loading Sri Sathya Sai Mess menu...</p>
          </div>
        )}

        {/* Menu Category Containers with Scroll-Snap */}
        {!isLoading && categoryGroups.length > 0 && (
          <div className="space-y-8 sm:space-y-10">
            {categoryGroups.map((group) => (
              <div
                key={group.id}
                id={`menu-category-${group.id}`}
                className="snap-start scroll-mt-24 space-y-3 sm:space-y-4"
              >
                <div className="flex items-center justify-between border-b border-[#EFE8DF] pb-2">
                  <h3 className="text-base sm:text-xl font-serif font-bold text-[#5B4632] tracking-tight">
                    {group.name}
                  </h3>
                  <span className="text-[11px] sm:text-xs font-semibold text-[#7A5F45] bg-[#EFE8DF]/70 px-2.5 py-0.5 rounded-md tabular-nums">
                    {group.items.length} {group.items.length === 1 ? 'item' : 'items'}
                  </span>
                </div>

                {/* Items Grid - Two items in one frame / row on mobile */}
                <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-5 lg:gap-6 items-stretch">
                  {group.items.map((item) => (
                    <div key={item.id} className="snap-start scroll-mt-24 h-full min-w-0">
                      <FoodCard item={item} />
                    </div>
                  ))}
                </div>
              </div>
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
